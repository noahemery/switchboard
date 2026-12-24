/**
 * POST /api/ingest/body against PGlite: the real route handler, with getDb pointed at the test
 * database and the clock faked.
 */
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db/client";
import { days, ingestTokens } from "@/server/db/schema";
import { upsertSettings } from "@/server/repos/settings";
import { authenticateIngestToken, hashIngestToken, rotateIngestToken } from "@/server/ingest";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const current = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/server/db/client", () => ({
  getDb: () => {
    if (!current.db) throw new Error("DATABASE_URL is not set.");
    return current.db;
  },
}));

const { POST } = await import("@/app/api/ingest/body/route");

let t: TestDb;
let db: Db;
let userId: string;
let token: string;

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  current.db = db;
  userId = (await insertUser(db, "a@example.com")).id;
  await upsertSettings(db, { userId, tz: "America/Chicago" });
  token = await rotateIngestToken(db, userId);
  vi.useFakeTimers({ toFake: ["Date"] });
  // 10:00 pm Oct 3 in Chicago, already Oct 4 in UTC.
  vi.setSystemTime(new Date("2026-10-04T03:00:00Z"));
});

afterEach(async () => {
  vi.useRealTimers();
  current.db = undefined;
  await t.close();
});

function post(body: string, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/ingest/body", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "text/plain", ...headers },
      body,
    }),
  );
}

async function savedBody(date = "2026-10-03") {
  const rows = await db
    .select({ body: days.body })
    .from(days)
    .where(and(eq(days.userId, userId), eq(days.date, date)));
  return rows[0]?.body ?? null;
}

describe("POST /api/ingest/body", () => {
  it("stores the v4 string for today in the user's timezone", async () => {
    const res = await post("sleepmin=412;bed=00:14;wake=06:05;steps=8123;hrv=48;rhr=57;charge=62");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      date: "2026-10-03",
      stored: ["sleepMin", "bed", "wake", "steps", "rhr", "hrv", "charge"],
    });
    expect(await savedBody()).toEqual({
      sleepMin: 412,
      bed: "00:14",
      wake: "06:05",
      steps: 8123,
      hrv: 48,
      rhr: 57,
      charge: 62,
    });
  });

  it("accepts JSON {text} and a JSON object, with X-Switchboard-Token", async () => {
    let res = await post(JSON.stringify({ text: "steps=100;alarm=06:00" }), {
      authorization: "",
      "x-switchboard-token": token,
      "content-type": "application/json",
    });
    expect(res.status).toBe(200);
    res = await post(JSON.stringify({ hrv: 51, alarm: { up: "06:04", snoozes: 1 } }), {
      "content-type": "application/json",
    });
    expect(res.status).toBe(200);
    expect((await res.json()).stored).toEqual(["hrv", "alarm.up", "alarm.snoozes"]);
    expect(await savedBody()).toEqual({
      steps: 100,
      hrv: 51,
      alarm: { rang: "06:00", up: "06:04", snoozes: 1 },
    });
  });

  it("merges partial input with what is already saved", async () => {
    await post("sleepmin=412;wake=06:05;steps=2000");
    const res = await post("steps=8123\ncharge=62");
    expect((await res.json()).stored).toEqual(["steps", "charge"]);
    expect(await savedBody()).toEqual({ sleepMin: 412, wake: "06:05", steps: 8123, charge: 62 });
  });

  it("never overwrites good values with empty or junk ones", async () => {
    await post("sleepmin=412;bed=00:14;hrv=48;mission=pushups");
    const res = await post(
      JSON.stringify({ sleepmin: "", bed: "late", hrv: null, mission: "", steps: 10 }),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).stored).toEqual(["steps"]);
    expect(await savedBody()).toEqual({
      sleepMin: 412,
      bed: "00:14",
      hrv: 48,
      steps: 10,
      alarm: { mission: "pushups" },
    });
  });

  it("returns 400 with the keys it saw when nothing is usable, and writes nothing", async () => {
    await post("steps=500");
    const res = await post("sleep=;bed=late;foo=bar");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: "nothing_usable",
      parsed: [],
      seen: ["sleep", "bed", "foo"],
    });
    expect(await savedBody()).toEqual({ steps: 500 });

    const junk = await post("{not json");
    expect(junk.status).toBe(400);
    expect((await post("")).status).toBe(400);
    expect(await savedBody()).toEqual({ steps: 500 });
  });

  it("rejects a missing or wrong token with 401", async () => {
    for (const headers of [
      { authorization: "" },
      { authorization: "Bearer sb_wrong" },
      { authorization: `Bearer sb_${"A".repeat(43)}` },
      { authorization: `Basic ${token}` },
    ]) {
      const res = await post("steps=1", headers);
      expect(res.status).toBe(401);
    }
    expect(await savedBody()).toBeNull();
  });

  it("revokes the old token on rotate", async () => {
    const old = token;
    const fresh = await rotateIngestToken(db, userId);
    expect(fresh).not.toBe(old);
    expect((await post("steps=1", { authorization: `Bearer ${old}` })).status).toBe(401);
    expect((await post("steps=2", { authorization: `Bearer ${fresh}` })).status).toBe(200);
    const rows = await db.select().from(ingestTokens).where(eq(ingestTokens.userId, userId));
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(1);
  });

  it("stores only a SHA-256 hash of the token", async () => {
    expect(token).toMatch(/^sb_[A-Za-z0-9_-]{43}$/);
    const rows = await db.select().from(ingestTokens);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hashIngestToken(token));
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(JSON.stringify(rows)).not.toContain(token.slice(3));
  });

  it("authenticateIngestToken returns the user id for a good token only", async () => {
    const h = (v: string) => new Headers({ authorization: v });
    expect(await authenticateIngestToken(db, h(`Bearer ${token}`))).toBe(userId);
    expect(await authenticateIngestToken(db, h(`bearer   ${token}`))).toBe(userId);
    expect(await authenticateIngestToken(db, new Headers())).toBeNull();
  });

  it("returns 503 without a database", async () => {
    current.db = undefined;
    const res = await post("steps=1");
    expect(res.status).toBe(503);
    current.db = db;
  });
});
