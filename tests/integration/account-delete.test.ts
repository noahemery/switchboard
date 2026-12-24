/**
 * Delete Account on PGlite: seeds a row in every user-scoped table for two users, deletes one,
 * and checks nothing is left for that user, the other user is untouched, and the Google token
 * was revoked with the decrypted refresh token.
 */
import { randomBytes } from "node:crypto";
import { eq, getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encrypt } from "@/adapters/crypto";
import { GOOGLE_REVOKE_URL, type FetchLike } from "@/adapters/google-oauth";
import { deleteAccount, type DeleteAccountDeps } from "@/server/account";
import type { Db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const KEY = randomBytes(32).toString("base64");

let t: TestDb;
let db: Db;

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
});
afterEach(async () => {
  await t.close();
});

/** Every table with a user_id column. */
function userTables(): Array<{ name: string; table: PgTable }> {
  return (Object.values(schema) as unknown[])
    .filter((v): v is PgTable => is(v, PgTable))
    .filter((tbl) => "userId" in getTableColumns(tbl))
    .map((table) => ({ name: getTableName(table), table }));
}

/** One row in every user-scoped table for this user, plus an invite they created. */
async function seedEverything(userId: string, tag: string, refreshToken: string) {
  await db.insert(schema.accounts).values({
    userId,
    type: "oauth",
    provider: "google",
    providerAccountId: `g-${tag}`,
    refresh_token: encrypt(refreshToken, KEY),
    access_token: `access-${tag}`,
  });
  await db
    .insert(schema.sessions)
    .values({ sessionToken: `s-${tag}`, userId, expires: new Date(Date.now() + 864e5) });
  await db.insert(schema.settings).values({ userId, tz: "America/Chicago" });
  const [home] = await db.insert(schema.places).values({ userId, name: "Home" }).returning();
  const [store] = await db.insert(schema.places).values({ userId, name: "Store" }).returning();
  await db
    .insert(schema.travelTimes)
    .values({ userId, fromPlace: home!.id, toPlace: store!.id, minutes: 10 });
  await db.insert(schema.tasks).values({ userId, title: `Task ${tag}`, placeId: store!.id });
  await db.insert(schema.ruleSuggestions).values({ userId, text: "Rule", source: "skip" });
  await db.insert(schema.captures).values({ userId, rawText: "get gas" });
  await db.insert(schema.resumeNotes).values({ userId, area: "school", note: "Next" });
  await db
    .insert(schema.plans)
    .values({ userId, date: "2026-10-05", version: 1, plan: { blocks: [] } });
  await db.insert(schema.days).values({ userId, date: "2026-10-05", energy: 3 });
  await db
    .insert(schema.pushSubscriptions)
    .values({ userId, endpoint: `https://push.example/${tag}`, p256dh: "p", auth: "a" });
  await db.insert(schema.ingestTokens).values({ userId, tokenHash: `hash-${tag}` });
  await db.insert(schema.llmUsage).values({ userId, date: "2026-10-05", calls: 1 });
  await db.insert(schema.tickLog).values({ userId, kind: "preplan", date: "2026-10-05" });
  await db.insert(schema.calendarCache).values({ userId, date: "2026-10-05", events: [] });
  await db.insert(schema.invites).values({ code: `INV-${tag}`, createdBy: userId });
  const n = { kcal: 100, protein: 1, carbs: 1, fat: 1 };
  const [food] = await db
    .insert(schema.foods)
    .values({ userId, name: "Banana", servingLabel: "1", nutrients: n })
    .returning();
  const [meal] = await db
    .insert(schema.meals)
    .values({ userId, name: "Snack", items: [{ foodId: food!.id, servings: 1 }] })
    .returning();
  await db.insert(schema.foodLog).values({
    userId,
    date: "2026-10-05",
    time: "12:00",
    title: "Snack",
    items: [],
    totals: n,
    source: "meal",
    mealId: meal!.id,
  });
}

async function countFor(userId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const { name, table } of userTables()) {
    const col = getTableColumns(table).userId!;
    const rows = await db.select().from(table).where(eq(col, userId));
    out[name] = rows.length;
  }
  out.users = (await db.select().from(schema.users).where(eq(schema.users.id, userId))).length;
  return out;
}

function recordingFetch(status = 200) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response("{}", { status });
  };
  return { calls, fetch };
}

const deps = (over: Partial<DeleteAccountDeps>): DeleteAccountDeps => ({
  db,
  fetch: recordingFetch().fetch,
  encKey: KEY,
  skipRevoke: false,
  log: () => {},
  ...over,
});

describe("deleteAccount", () => {
  it("covers every user-scoped table in the schema", () => {
    expect(
      userTables()
        .map((x) => x.name)
        .sort(),
    ).toEqual(
      [
        "accounts",
        "calendar_cache",
        "captures",
        "days",
        "food_log",
        "foods",
        "ingest_tokens",
        "llm_usage",
        "meals",
        "places",
        "plans",
        "push_subscriptions",
        "resume_notes",
        "rule_suggestions",
        "sessions",
        "settings",
        "tasks",
        "tick_log",
        "travel_times",
      ].sort(),
    );
  });

  it("removes every row for the user, keeps the other user's, and revokes the token", async () => {
    const a = await insertUser(db, "a@example.com", "A");
    const b = await insertUser(db, "b@example.com", "B");
    await seedEverything(a.id, "a", "refresh-token-a");
    await seedEverything(b.id, "b", "refresh-token-b");
    await db
      .insert(schema.verificationTokens)
      .values({ identifier: "a@example.com", token: "v", expires: new Date() });

    const before = await countFor(a.id);
    // The seed really did put a row in every table, so the zero check below means something.
    for (const [name, n] of Object.entries(before)) expect(n, name).toBeGreaterThan(0);
    const otherBefore = await countFor(b.id);

    const { calls, fetch } = recordingFetch();
    const res = await deleteAccount(deps({ fetch }), a.id);
    expect(res).toEqual({ deleted: true, revoke: "revoked" });

    const after = await countFor(a.id);
    for (const [name, n] of Object.entries(after)) expect(n, name).toBe(0);
    expect(await countFor(b.id)).toEqual(otherBefore);
    expect(await db.select().from(schema.verificationTokens)).toEqual([]);

    // The invite stays (it is not the user's data) but no longer points at them.
    const invites = await db.select().from(schema.invites);
    expect(invites.find((i) => i.code === "INV-a")?.createdBy).toBeNull();
    expect(invites.find((i) => i.code === "INV-b")?.createdBy).toBe(b.id);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(GOOGLE_REVOKE_URL);
    expect(calls[0]!.init?.method).toBe("POST");
    expect(new URLSearchParams(String(calls[0]!.init?.body)).get("token")).toBe("refresh-token-a");
  });

  it("still deletes when the revoke fails, and logs it", async () => {
    const a = await insertUser(db, "a@example.com");
    await seedEverything(a.id, "a", "refresh-token-a");
    const logs: string[] = [];
    const failing: FetchLike = async () => {
      throw new Error("network down");
    };
    const res = await deleteAccount(deps({ fetch: failing, log: (m) => logs.push(m) }), a.id);
    expect(res).toEqual({ deleted: true, revoke: "failed" });
    expect(Object.values(await countFor(a.id)).every((n) => n === 0)).toBe(true);
    expect(logs.join("\n")).toMatch(/network down/);

    const b = await insertUser(db, "b@example.com");
    await seedEverything(b.id, "b", "refresh-token-b");
    const res2 = await deleteAccount(deps({ fetch: recordingFetch(400).fetch }), b.id);
    expect(res2).toEqual({ deleted: true, revoke: "failed" });
  });

  it("skips the revoke in mock mode and when there is no Google account", async () => {
    const a = await insertUser(db, "a@example.com");
    await seedEverything(a.id, "a", "refresh-token-a");
    const rec = recordingFetch();
    expect(await deleteAccount(deps({ fetch: rec.fetch, skipRevoke: true }), a.id)).toEqual({
      deleted: true,
      revoke: "skipped",
    });
    const b = await insertUser(db, "b@example.com");
    expect(await deleteAccount(deps({ fetch: rec.fetch }), b.id)).toEqual({
      deleted: true,
      revoke: "no_token",
    });
    expect(rec.calls).toHaveLength(0);
  });

  it("falls back to the access token when the refresh token cannot be decrypted", async () => {
    const a = await insertUser(db, "a@example.com");
    await seedEverything(a.id, "a", "refresh-token-a");
    const rec = recordingFetch();
    const res = await deleteAccount(
      deps({ fetch: rec.fetch, encKey: randomBytes(32).toString("base64") }),
      a.id,
    );
    expect(res.revoke).toBe("revoked");
    expect(new URLSearchParams(String(rec.calls[0]!.init?.body)).get("token")).toBe("access-a");
  });
});
