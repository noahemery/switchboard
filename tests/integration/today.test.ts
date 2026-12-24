/**
 * Today server functions on PGlite with the mock calendar and LLM: gate, body step, outcomes,
 * Plan My Day, Replan, Didn't Work.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMockCalendar } from "@/adapters/calendar/mock";
import { createMockLlm } from "@/adapters/llm/mock";
import type { Db } from "@/server/db/client";
import type { DirectorDeps } from "@/server/director";
import { getDay } from "@/server/repos/days";
import { upsertResumeNote } from "@/server/repos/resume-notes";
import { seedDemoUser } from "@/server/seed";
import {
  didntWork,
  finishGateBody,
  loadToday,
  planToday,
  saveOutcome,
  tapGateCheck,
} from "@/server/today";
import { createTestDb, type TestDb } from "../helpers/db";

const DATE = "2026-10-05";
const MORNING = new Date("2026-10-05T12:30:00Z"); // 07:30 in Chicago
const LATER = new Date("2026-10-05T15:10:00Z"); // 10:10 in Chicago

let t: TestDb;
let db: Db;
let userId: string;
let now = MORNING;

const deps = (over: Partial<DirectorDeps> = {}): DirectorDeps => ({
  db,
  llm: createMockLlm(),
  calendar: createMockCalendar("demo-weekday"),
  now: () => now,
  limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
  ...over,
});

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = (await seedDemoUser(db)).id;
  now = MORNING;
});
afterEach(async () => {
  await t.close();
});

describe("seedDemoUser", () => {
  it("is idempotent", async () => {
    const again = await seedDemoUser(db);
    expect(again.id).toBe(userId);
  });
});

describe("Today", () => {
  it("starts empty for today in the user's timezone", async () => {
    const d = await loadToday(db, userId, MORNING);
    expect(d).toMatchObject({ date: DATE, tz: "America/Chicago", plan: null, version: null });
    expect(d.gate).toEqual({ checks: [] });
    expect(d.readingOn).toBe(false);
  });

  it("carries non-empty resume notes by area for the Now card", async () => {
    await upsertResumeNote(db, { userId, area: "school", note: "  Next: problem 4 on the set  " });
    await upsertResumeNote(db, { userId, area: "work", note: "   " });
    const d = await loadToday(db, userId, MORNING);
    expect(d.resumeNotes).toEqual({ school: "Next: problem 4 on the set" });
  });

  it("walks the gate and saves pasted body data", async () => {
    await tapGateCheck(db, userId, 0, now);
    await tapGateCheck(db, userId, 0, now); // double tap is ignored
    await tapGateCheck(db, userId, 1, now);
    const bad = await finishGateBody(deps(), userId, { kind: "paste", text: "hello" });
    expect(bad.ok).toBe(false);
    const good = await finishGateBody(deps(), userId, {
      kind: "paste",
      text: "sleepmin=412;steps=8123",
    });
    expect(good.ok).toBe(true);
    const d = await loadToday(db, userId, now);
    expect(d.gate).toEqual({ checks: ["07:30", "07:30"], body: "saved", doneAt: "07:30" });
    expect(d.body).toMatchObject({ sleepMin: 412, steps: 8123 });
    expect(d.bodyLine).toContain("8,123 steps");
  });

  it("can skip the body step", async () => {
    await tapGateCheck(db, userId, 0, now);
    await tapGateCheck(db, userId, 1, now);
    await finishGateBody(deps(), userId, { kind: "skip" });
    expect((await loadToday(db, userId, now)).gate.body).toBe("skipped");
    expect((await getDay(db, userId, DATE))?.body).toBeNull();
  });

  it("plans, logs a skip with a reason, and replans to a new version", async () => {
    expect(await saveOutcome(db, userId, DATE, 0, { status: "done" }, now)).toMatchObject({
      ok: false,
    });
    const first = await planToday(deps(), userId, "generate");
    expect(first).toEqual({ ok: true, version: 1 });
    expect(
      await saveOutcome(db, userId, DATE, 0, { status: "skipped", reason: "Too tired" }, now),
    ).toEqual({ ok: true });
    expect((await saveOutcome(db, userId, DATE, 99, { status: "done" }, now)).ok).toBe(false);
    let d = await loadToday(db, userId, now);
    expect(d.outcomes["0"]).toMatchObject({ status: "skipped", reason: "Too tired" });

    now = LATER;
    const second = await planToday(deps(), userId, "replan", "Class got cancelled");
    expect(second).toEqual({ ok: true, version: 2 });
    d = await loadToday(db, userId, now);
    expect(d.version).toBe(2);
    // The first block ended before now, so it and its outcome are kept.
    expect(d.plan?.blocks[0]?.title).toBe("Wake up and breakfast");
    expect(d.outcomes["0"]?.status).toBe("skipped");
  });

  it("didn't work logs the note and replans with it", async () => {
    await planToday(deps(), userId, "generate");
    const prompts: string[] = [];
    const inner = createMockLlm();
    const llm = {
      completeJson: (p: { system: string; user: string }, s: Record<string, unknown>) => {
        prompts.push(p.user);
        return inner.completeJson(p, s);
      },
    };
    now = LATER;
    expect((await didntWork(deps({ llm }), userId, DATE, 3, "  ")).ok).toBe(false);
    const r = await didntWork(deps({ llm }), userId, DATE, 3, "Printer was broken");
    expect(r).toEqual({ ok: true, version: 2 });
    expect(prompts.at(-1)).toContain("Printer was broken");
    expect(prompts.at(-1)).toContain("Calculus problem set 6");
  });

  it("reports the daily cap plainly and keeps the last plan", async () => {
    await planToday(deps(), userId, "generate");
    const r = await planToday(
      deps({ limits: { dailyCap: 1, monthlyBudgetUsd: 20 } }),
      userId,
      "replan",
    );
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/plan generations/);
    expect((await loadToday(db, userId, now)).version).toBe(1);
  });

  it("keeps a Didn't Work outcome through its own replan and logs it on the day", async () => {
    await planToday(deps(), userId, "generate");
    now = LATER; // 10:10, block 3 (10:00 to 10:40) is running
    const r = await didntWork(deps(), userId, DATE, 3, "Printer was broken");
    expect(r).toEqual({ ok: true, version: 2 });
    const d = await loadToday(db, userId, now);
    expect(d.plan?.blocks[3]).toMatchObject({
      title: "Calculus problem set 6",
      start: "10:00",
      end: "10:10",
    });
    expect(d.outcomes["3"]).toMatchObject({ status: "didnt_work", reason: "Printer was broken" });
    expect(d.misses).toEqual([]);
    const row = await getDay(db, userId, DATE);
    expect(row?.didntWork).toEqual([
      expect.objectContaining({
        title: "Calculus problem set 6",
        start: "10:00",
        note: "Printer was broken",
      }),
    ]);
  });

  it("keeps a Didn't Work note for a block the replan removed", async () => {
    await planToday(deps(), userId, "generate");
    now = LATER;
    // Block 8 (groceries, 17:15) has not started, so the replan replaces it.
    const r = await didntWork(deps(), userId, DATE, 8, "Store is closed today");
    expect(r.ok).toBe(true);
    const d = await loadToday(db, userId, now);
    expect(d.outcomes["8"]).toBeUndefined();
    expect(d.misses).toEqual([
      expect.objectContaining({ title: "Pick up groceries", note: "Store is closed today" }),
    ]);
    // Clearing the outcome before a replan removes the logged miss too.
    await planToday(deps(), userId, "generate");
    await saveOutcome(db, userId, DATE, 9, { status: "didnt_work", reason: "x" }, now);
    await saveOutcome(db, userId, DATE, 9, null, now);
    expect((await getDay(db, userId, DATE))?.didntWork).toHaveLength(1);
  });

  it("Rebuild The Whole Day keeps outcomes on matching blocks", async () => {
    await planToday(deps(), userId, "generate");
    await saveOutcome(db, userId, DATE, 0, { status: "done" }, now);
    const r = await planToday(deps(), userId, "generate", "Start over");
    expect(r).toEqual({ ok: true, version: 2 });
    const d = await loadToday(db, userId, now);
    expect(d.outcomes["0"]?.status).toBe("done");
  });

  it("saves BioCharge at the gate and replans after a low body check", async () => {
    await planToday(deps(), userId, "generate");
    await tapGateCheck(db, userId, 0, now);
    await tapGateCheck(db, userId, 1, now);
    const prompts: string[] = [];
    const inner = createMockLlm();
    const llm = {
      completeJson: (p: { system: string; user: string }, sc: Record<string, unknown>) => {
        prompts.push(p.user);
        return inner.completeJson(p, sc);
      },
    };
    const r = await finishGateBody(deps({ llm }), userId, {
      kind: "paste",
      text: "sleepmin=430",
      charge: "35",
    });
    expect(r).toEqual({ ok: true, replanned: 2 });
    expect(prompts.at(-1)).toContain("Body check: slept 7.2h, BioCharge 35");
    const d = await loadToday(db, userId, now);
    expect(d.body).toMatchObject({ sleepMin: 430, charge: 35 });
    expect(d.gate.body).toBe("saved");
  });

  it("does not replan after a good body check, and BioCharge alone is enough", async () => {
    await planToday(deps(), userId, "generate");
    await tapGateCheck(db, userId, 0, now);
    await tapGateCheck(db, userId, 1, now);
    expect(await finishGateBody(deps(), userId, { kind: "keep", charge: 140 })).toEqual({
      ok: true,
    });
    const d = await loadToday(db, userId, now);
    expect(d.body?.charge).toBe(100);
    expect(d.version).toBe(1);
  });
});
