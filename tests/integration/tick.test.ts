/**
 * runTick with a fake clock: PGlite database, mock calendar, mock LLM, and a fake push sender.
 * Demo user: America/Chicago (UTC-5 in October), wake 07:00, bed target 23:00.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demoUser from "@fixtures/demo-user.json";
import type { PushResult, PushSubscriptionKeys } from "@/adapters/push";
import { createMockCalendar } from "@/adapters/calendar/mock";
import { createMockLlm } from "@/adapters/llm/mock";
import type { PushPayload } from "@/core/schedule";
import type { Db } from "@/server/db/client";
import { foodLog, plans, pushSubscriptions, tickLog } from "@/server/db/schema";
import { DirectorError, generatePlan } from "@/server/director";
import { getLatestPlan } from "@/server/repos/plans";
import { listPushSubscriptions, upsertPushSubscription } from "@/server/repos/push-subscriptions";
import { setMealNudges, setNudges, upsertSettings } from "@/server/repos/settings";
import { listTicks } from "@/server/repos/tick-log";
import { runTick, type TickDeps } from "@/server/tick";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const DATE = "2026-10-06";
const z = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00Z`);
// Local times on Oct 6 in UTC: 06:45 plan = 11:45Z, 07:00 wake = 12:00Z, 22:00 shutdown = 03:00Z Oct 7.
const PLAN_AT = z("11:45");
const WAKE_AT = z("12:00");
const SHUTDOWN_AT = z("03:00", "2026-10-07");

let t: TestDb;
let db: Db;

interface Sent {
  endpoint: string;
  payload: PushPayload;
}

function fakeSender(results: Record<string, PushResult> = {}) {
  const sent: Sent[] = [];
  const send = async (sub: PushSubscriptionKeys, payload: PushPayload): Promise<PushResult> => {
    sent.push({ endpoint: sub.endpoint, payload });
    return results[sub.endpoint] ?? { ok: true };
  };
  return { sent, send };
}

async function addUser(email: string, over: { wake?: string; nudges?: boolean } = {}) {
  const user = await insertUser(db, email);
  const s = demoUser.settings;
  await upsertSettings(db, {
    userId: user.id,
    tz: s.tz,
    wake: over.wake ?? s.wake,
    bedTarget: s.bedTarget,
    dayEnd: s.dayEnd,
    drive: "steady",
    areas: s.areas,
    rules: s.rules,
    priorities: s.priorities,
    reading: s.reading,
    nudges: over.nudges ?? false,
  });
  return user.id;
}

async function subscribe(userId: string, endpoint = `https://push.example/${userId}`) {
  await upsertPushSubscription(db, userId, { endpoint, p256dh: "p256", auth: "auth" });
  return endpoint;
}

function deps(
  now: Date,
  sender = fakeSender(),
  generate?: TickDeps["generate"],
): TickDeps & { sent: Sent[] } {
  const director = {
    db,
    llm: createMockLlm(),
    calendar: createMockCalendar("demo-weekday"),
    now: () => now,
    limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
  };
  return {
    db,
    generate: generate ?? ((userId, date) => generatePlan(userId, date, {}, director)),
    send: sender.send,
    sent: sender.sent,
  };
}

const tick = (now: Date, d = deps(now)) => runTick(now, d);

let userId: string;

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = await addUser("demo@example.com");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await t.close();
});

describe("plan job", () => {
  it("does not run before wake minus 15", async () => {
    const r = await tick(z("11:40"));
    expect(r).toEqual({ planned: 0, pushed: 0, skipped: 0 });
    expect(await getLatestPlan(db, userId, DATE)).toBeUndefined();
  });

  it("generates today's plan at wake minus 15", async () => {
    const r = await tick(PLAN_AT);
    expect(r.planned).toBe(1);
    expect((await getLatestPlan(db, userId, DATE))?.version).toBe(1);
    expect((await listTicks(db, userId)).map((x) => [x.kind, x.date])).toEqual([["plan", DATE]]);
  });

  it("does nothing on a second run", async () => {
    await tick(PLAN_AT);
    const r = await tick(z("11:46"));
    expect(r).toEqual({ planned: 0, pushed: 0, skipped: 1 });
    expect((await getLatestPlan(db, userId, DATE))?.version).toBe(1);
  });

  it("still runs up to 60 minutes late, but not later", async () => {
    expect((await tick(z("12:45"))).planned).toBe(1);

    const other = await addUser("late@example.com", { wake: "07:30" }); // plan job at 12:15Z
    expect(await getLatestPlan(db, other, DATE)).toBeUndefined();
    const r = await tick(z("13:16"), deps(z("13:16")));
    expect(r.planned).toBe(0);
    expect(await getLatestPlan(db, other, DATE)).toBeUndefined();
  });

  it("skips when a plan already exists for the day", async () => {
    await db.insert(plans).values({
      userId,
      date: DATE,
      version: 1,
      plan: (await import("@fixtures/plans/demo-weekday.json")).default,
      model: "mock",
    });
    const generate = vi.fn(async () => undefined);
    const r = await tick(PLAN_AT, deps(PLAN_AT, fakeSender(), generate));
    expect(generate).not.toHaveBeenCalled();
    expect(r).toEqual({ planned: 0, pushed: 0, skipped: 1 });
  });

  it("keeps the claim when the cap or budget stops planning", async () => {
    const generate = vi.fn(async () => {
      throw new DirectorError("cap_reached", "cap");
    });
    expect(await tick(PLAN_AT, deps(PLAN_AT, fakeSender(), generate))).toEqual({
      planned: 0,
      pushed: 0,
      skipped: 1,
    });
    await tick(z("11:50"), deps(z("11:50"), fakeSender(), generate));
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("one user's failure does not stop the others, and the failed job can retry", async () => {
    const other = await addUser("other@example.com");
    const generate = vi.fn(async (uid: string, date: string) => {
      if (uid === userId) throw new Error("database hiccup");
      return generatePlan(
        uid,
        date,
        {},
        {
          db,
          llm: createMockLlm(),
          calendar: createMockCalendar("demo-weekday"),
          now: () => PLAN_AT,
          limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
        },
      );
    });
    const r = await tick(PLAN_AT, deps(PLAN_AT, fakeSender(), generate));
    expect(r.planned).toBe(1);
    expect(await getLatestPlan(db, other, DATE)).toBeDefined();
    expect(await getLatestPlan(db, userId, DATE)).toBeUndefined();
    // The failed claim was released, so the next tick retries it.
    expect(await listTicks(db, userId)).toEqual([]);
    const retry = await tick(z("11:50"));
    expect(retry.planned).toBe(1);
  });
});

describe("wake push", () => {
  it("pushes at wake with the plan headline, once", async () => {
    const endpoint = await subscribe(userId);
    await tick(PLAN_AT);
    const d = deps(WAKE_AT);
    expect(await tick(z("11:59"), deps(z("11:59")))).toMatchObject({ pushed: 0 });
    // The plan job is still in its window but already done, so it counts as skipped.
    expect(await tick(WAKE_AT, d)).toEqual({ planned: 0, pushed: 1, skipped: 1 });
    expect(d.sent).toHaveLength(1);
    expect(d.sent[0]!.endpoint).toBe(endpoint);
    expect(d.sent[0]!.payload).toMatchObject({ title: "Good Morning", url: "/today" });
    expect(d.sent[0]!.payload.body).toMatch(/^Your plan is ready: /);

    const again = deps(z("12:05"));
    expect(await tick(z("12:05"), again)).toEqual({ planned: 0, pushed: 0, skipped: 2 });
    expect(again.sent).toEqual([]);
  });

  it("a late first run plans and then pushes in the same tick", async () => {
    await subscribe(userId);
    const d = deps(z("12:30"));
    expect(await tick(z("12:30"), d)).toEqual({ planned: 1, pushed: 1, skipped: 0 });
    expect(d.sent[0]!.payload.body).toMatch(/^Your plan is ready/);
  });

  it("is not sent more than 60 minutes late", async () => {
    await subscribe(userId);
    const d = deps(z("13:01"));
    await tick(z("13:01"), d);
    expect(d.sent).toEqual([]);
  });

  it("records nothing for a user with no subscriptions", async () => {
    await tick(PLAN_AT);
    const r = await tick(WAKE_AT);
    expect(r).toEqual({ planned: 0, pushed: 0, skipped: 2 });
    expect((await listTicks(db, userId)).map((x) => x.kind)).toEqual(["plan"]);
  });

  it("removes a subscription the push service says is gone", async () => {
    const good = await subscribe(userId, "https://push.example/good");
    const gone = await subscribe(userId, "https://push.example/gone");
    const sender = fakeSender({ [gone]: { ok: false, gone: true, error: "410" } });
    const r = await tick(WAKE_AT, deps(WAKE_AT, sender));
    expect(r.pushed).toBe(1);
    expect(sender.sent.map((s) => s.endpoint).sort()).toEqual([good, gone].sort());
    const left = await listPushSubscriptions(db, userId);
    expect(left.map((s) => s.endpoint)).toEqual([good]);
  });

  it("counts a push with every device gone as skipped", async () => {
    const gone = await subscribe(userId);
    const sender = fakeSender({ [gone]: { ok: false, gone: true, error: "404" } });
    expect(await tick(WAKE_AT, deps(WAKE_AT, sender))).toMatchObject({ pushed: 0, skipped: 1 });
    expect(await db.select().from(pushSubscriptions)).toEqual([]);
  });
});

describe("block nudges", () => {
  it("send nothing when nudges are off", async () => {
    await subscribe(userId);
    await tick(PLAN_AT);
    await tick(WAKE_AT);
    const d = deps(z("13:00")); // 08:00 local, a block start (the wake job is already done)
    expect(await tick(z("13:00"), d)).toEqual({ planned: 0, pushed: 0, skipped: 1 });
    expect(d.sent).toEqual([]);
  });

  it("push once at each block start when nudges are on", async () => {
    await setNudges(db, userId, true);
    await subscribe(userId);
    await tick(PLAN_AT);
    const wake = deps(WAKE_AT);
    await tick(WAKE_AT, wake);
    // Wake push plus the 07:00 block.
    expect(wake.sent.map((s) => s.payload.title)).toEqual([
      "Good Morning",
      "Wake up and breakfast",
    ]);

    expect((await tick(z("12:55"), deps(z("12:55")))).pushed).toBe(0);
    const d = deps(z("13:00"));
    expect(await tick(z("13:00"), d)).toMatchObject({ planned: 0, pushed: 1 });
    expect(d.sent[0]!.payload).toMatchObject({
      title: "Calculus problem set 6",
      body: "Starting now, 8:00a to 8:50a.",
    });
    const again = deps(z("13:05"));
    await tick(z("13:05"), again);
    expect(again.sent).toEqual([]);
    expect((await listTicks(db, userId)).map((x) => x.kind)).toContain("block:08:00");
  });

  it("skip a block start missed by more than the nudge window", async () => {
    await setNudges(db, userId, true);
    await subscribe(userId);
    await tick(PLAN_AT);
    const d = deps(z("14:11")); // 09:11 local: the 09:00 block started 11 minutes ago
    expect(await tick(z("14:11"), d)).toEqual({ planned: 0, pushed: 0, skipped: 0 });
    expect(d.sent).toEqual([]);
  });
});

describe("shutdown reminder", () => {
  it("pushes 60 minutes before the bed target, once", async () => {
    await subscribe(userId);
    expect((await tick(z("02:55", "2026-10-07"))).pushed).toBe(0);
    const d = deps(SHUTDOWN_AT);
    expect(await tick(SHUTDOWN_AT, d)).toEqual({ planned: 0, pushed: 1, skipped: 0 });
    expect(d.sent[0]!.payload).toMatchObject({ title: "Time To Shut Down", url: "/shutdown" });
    expect((await listTicks(db, userId)).map((x) => [x.kind, x.date])).toEqual([
      ["shutdown", DATE],
    ]);
    expect(await tick(z("03:30", "2026-10-07"))).toEqual({ planned: 0, pushed: 0, skipped: 1 });
  });

  it("still sends 60 minutes late, not 65", async () => {
    await subscribe(userId);
    expect((await tick(z("04:00", "2026-10-07"))).pushed).toBe(1);
    await t.close();
    t = await createTestDb();
    db = t.db;
    userId = await addUser("demo@example.com");
    await subscribe(userId);
    expect((await tick(z("04:05", "2026-10-07"))).pushed).toBe(0);
  });
});

describe("meal reminders", () => {
  // Lunch is 12:15 to 13:00 local: the reminder is due at 18:00Z.
  const LUNCH_END = z("18:00");
  const logAt = (createdAt: Date) =>
    db.insert(foodLog).values({
      userId,
      date: DATE,
      time: "12:20",
      title: "Lunch",
      items: [],
      totals: { kcal: 500, protein: 30, carbs: 50, fat: 15 },
      source: "food",
      createdAt,
    });

  it("asks to log lunch once after the meal block when nothing was logged", async () => {
    await setMealNudges(db, userId, true);
    await subscribe(userId);
    await tick(PLAN_AT);
    await logAt(z("10:00")); // breakfast, long before lunch: does not count
    const d = deps(LUNCH_END);
    expect(await tick(LUNCH_END, d)).toMatchObject({ pushed: 1 });
    expect(d.sent[0]!.payload).toMatchObject({ title: "Log Lunch", url: "/food" });
    const again = deps(z("18:05"));
    await tick(z("18:05"), again);
    expect(again.sent).toEqual([]);
  });

  it("stays quiet when lunch was already logged, or when reminders are off", async () => {
    await subscribe(userId);
    await tick(PLAN_AT);
    const off = deps(LUNCH_END);
    await tick(LUNCH_END, off);
    expect(off.sent).toEqual([]);

    await setMealNudges(db, userId, true);
    // Filling in yesterday during lunch does not count as having logged lunch.
    await db.insert(foodLog).values({
      userId,
      date: "2026-10-05",
      time: "19:00",
      title: "Dinner",
      items: [],
      totals: { kcal: 700, protein: 40, carbs: 70, fat: 25 },
      source: "food",
      createdAt: z("17:20"),
    });
    const backfill = deps(z("18:01"));
    expect(await tick(z("18:01"), backfill)).toMatchObject({ pushed: 1 });
    await db.delete(tickLog);
    await logAt(z("17:25"));
    const d = deps(z("18:10"));
    expect(await tick(z("18:10"), d)).toMatchObject({ pushed: 0 });
    expect(d.sent).toEqual([]);
  });
});
