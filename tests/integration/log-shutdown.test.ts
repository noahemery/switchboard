/**
 * Log, Shutdown, and export server functions on PGlite with the mock calendar and LLM.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMockCalendar } from "@/adapters/calendar/mock";
import { createMockLlm } from "@/adapters/llm/mock";
import type { LlmAdapter } from "@/adapters/llm/types";
import { CSV_COLUMNS } from "@/core/export";
import { WHAT_WENT_WELL } from "@/core/log";
import type { Db } from "@/server/db/client";
import type { DirectorDeps } from "@/server/director";
import { buildExport } from "@/server/export";
import { loadLog, logUnplanned, removeUnplanned } from "@/server/log";
import { getDay } from "@/server/repos/days";
import { getLatestPlan } from "@/server/repos/plans";
import { seedDemoUser } from "@/server/seed";
import { loadShutdown, planTomorrow, saveShutdown } from "@/server/shutdown";
import { planToday, saveOutcome } from "@/server/today";
import { createTestDb, type TestDb } from "../helpers/db";

const DATE = "2026-10-05";
const TOMORROW = "2026-10-06";
const EVENING = new Date("2026-10-06T02:30:00Z"); // 21:30 on Oct 5 in Chicago

let t: TestDb;
let db: Db;
let userId: string;

const deps = (over: Partial<DirectorDeps> = {}): DirectorDeps => ({
  db,
  llm: createMockLlm(),
  calendar: createMockCalendar("demo-weekday"),
  now: () => EVENING,
  limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
  ...over,
});

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = (await seedDemoUser(db)).id;
});
afterEach(async () => {
  await t.close();
});

describe("Log", () => {
  it("logs and removes unplanned activity on today's record", async () => {
    const r = await logUnplanned(
      db,
      userId,
      { title: "Helped a friend move", area: "nope", start: "19:00", end: "18:00" },
      EVENING,
    );
    expect(r).toEqual({ ok: true });
    const day = await getDay(db, userId, DATE);
    expect(day?.entries).toEqual([
      expect.objectContaining({ title: "Helped a friend move", start: "18:00", end: "19:00" }),
    ]);
    const log = await loadLog(db, userId, EVENING);
    expect(log.date).toBe(DATE);
    expect(log.items.map((i) => i.title)).toContain("Helped a friend move");
    expect(log.entryDefaults).toEqual({ start: "21:00", end: "21:30" });
    expect(log.trends).toHaveLength(14);
    expect(log.week).toHaveLength(7);

    expect(await removeUnplanned(db, userId, 0, EVENING)).toEqual({ ok: true });
    expect((await getDay(db, userId, DATE))?.entries).toEqual([]);
    expect((await removeUnplanned(db, userId, 0, EVENING)).ok).toBe(false);
  });

  it("shows past days in trends and the table", async () => {
    await saveShutdown(db, userId, { energy: 3, bedtime: "23:10" }, EVENING);
    const nextEvening = new Date(EVENING.getTime() + 864e5);
    const log = await loadLog(db, userId, nextEvening);
    expect(log.week[0]).toMatchObject({ date: DATE, energy: 3, bed: "23:10" });
    expect(log.patterns.some((l) => l.includes("Energy average 3.0/5"))).toBe(true);
    expect(log.patternDays).toBeGreaterThan(0);
  });
});

describe("Shutdown", () => {
  it("saves energy, bedtime, reflection, notes, experiment, and tomorrow's note", async () => {
    const before = await loadShutdown(db, userId, EVENING);
    expect(before).toMatchObject({
      date: DATE,
      tomorrow: TOMORROW,
      energy: null,
      bedtimeSaved: false,
      questions: [WHAT_WENT_WELL],
      tomorrowPlan: null,
    });
    expect(before.resumeNotes.length).toBeGreaterThan(0);

    await saveShutdown(
      db,
      userId,
      {
        energy: 4,
        bedtime: "23:15",
        reflection: { [WHAT_WENT_WELL]: "Finished the lab" },
        notes: "Long day",
        experiment: "No phone in bed",
        planNote: "Dentist at 9",
      },
      EVENING,
    );
    // A partial save leaves the other fields alone.
    await saveShutdown(db, userId, { energy: 5 }, EVENING);

    const day = await getDay(db, userId, DATE);
    expect(day).toMatchObject({
      energy: 5,
      bedtime: "23:15",
      reflection: { [WHAT_WENT_WELL]: "Finished the lab" },
      notes: "Long day",
      experiment: "No phone in bed",
    });
    expect((await getDay(db, userId, TOMORROW))?.planNote).toBe("Dentist at 9");
    const after = await loadShutdown(db, userId, EVENING);
    expect(after).toMatchObject({ energy: 5, bedtime: "23:15", planNote: "Dentist at 9" });
  });

  it("asks about skipped blocks and counts unlogged ones", async () => {
    const morning = new Date("2026-10-05T13:00:00Z");
    expect((await planToday(deps({ now: () => morning }), userId, "generate")).ok).toBe(true);
    const plan = (await getLatestPlan(db, userId, DATE))!.plan;
    const i = plan.blocks.findIndex((b) => b.kind === "task" || b.kind === "routine");
    await saveOutcome(db, userId, DATE, i, { status: "skipped", reason: "Too tired" }, morning);
    const s = await loadShutdown(db, userId, EVENING);
    expect(s.hasPlan).toBe(true);
    expect(s.questions).toContain(`What got in the way of "${plan.blocks[i]!.title}"?`);
    expect(s.unlogged).toBeGreaterThan(0);
    expect(s.unloggedBlocks).toHaveLength(s.unlogged);
    expect(s.unloggedBlocks.map((b) => b.index)).not.toContain(i);
    const first = s.unloggedBlocks[0]!;
    expect(first.title).toBe(plan.blocks[first.index]!.title);
  });

  it("plans tomorrow with the note in the prompt", async () => {
    const prompts: string[] = [];
    const inner = createMockLlm();
    const llm: LlmAdapter = {
      completeJson: (p, schema) => {
        prompts.push(p.user);
        return inner.completeJson(p, schema);
      },
    };
    const r = await planTomorrow(deps({ llm }), userId, {
      energy: 3,
      bedtime: "23:00",
      planNote: "Leave work at 6:30",
    });
    expect(r).toEqual({ ok: true, version: 1 });
    expect(await getLatestPlan(db, userId, TOMORROW)).toBeDefined();
    expect(prompts[0]).toContain("Leave work at 6:30");
    expect(prompts[0]).toContain("Bedtime the night before: 23:00");
    const s = await loadShutdown(db, userId, EVENING);
    expect(s.tomorrowPlan?.blocks.length).toBeGreaterThan(0);
  });

  it("returns the cap error without planning", async () => {
    const r = await planTomorrow(deps({ limits: { dailyCap: 0, monthlyBudgetUsd: 20 } }), userId, {
      energy: 2,
    });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/plan generations/);
    expect(await getLatestPlan(db, userId, TOMORROW)).toBeUndefined();
    // The form was still saved.
    expect((await getDay(db, userId, DATE))?.energy).toBe(2);
  });
});

describe("Export", () => {
  it("exports the user's data as v4 JSON and CSV", async () => {
    await planTomorrow(deps(), userId, { energy: 4, notes: "a, b" });
    await logUnplanned(db, userId, { title: "Walk", start: "17:00", end: "17:30" }, EVENING);

    const json = await buildExport(db, userId, "json", EVENING);
    expect(json.filename).toBe(`switchboard-${DATE}.json`);
    expect(json.contentType).toMatch(/application\/json/);
    const data = JSON.parse(json.body);
    expect(Object.keys(data)).toEqual([
      "exportedAt",
      "schema",
      "profile",
      "tasks",
      "plans",
      "days",
      "food",
    ]);
    expect(data.schema).toBe(4);
    // The demo user's foods and saved meal (no food logged yet).
    expect(data.food.foods.map((f: { name: string }) => f.name)).toContain("Banana");
    expect(data.food.meals).toHaveLength(1);
    expect(data.food.log).toEqual([]);
    expect(data.profile.settings.rules.length).toBeGreaterThan(0);
    expect(Object.keys(data.profile.resume).length).toBeGreaterThan(0);
    expect(data.tasks.length).toBeGreaterThan(0);
    expect(data.tasks[0]).toEqual(
      expect.objectContaining({ status: "open", est: expect.any(Number) }),
    );
    expect(data.plans.map((p: { id: string }) => p.id)).toEqual([TOMORROW]);
    expect(data.days.map((d: { id: string }) => d.id)).toEqual([DATE]);
    expect(data.days[0]).toMatchObject({ energy: 4, notes: "a, b", entries: [{ title: "Walk" }] });

    const csv = await buildExport(db, userId, "csv", EVENING);
    expect(csv.filename).toBe(`switchboard-days-${DATE}.csv`);
    const lines = csv.body.split("\n");
    expect(lines[0]).toBe(CSV_COLUMNS.join(","));
    expect(lines[1]).toBe(`${DATE},,,,,,,,,4,0,0,0,0,0,,"a, b",`);
    expect(lines[2]!.startsWith(`${TOMORROW},`)).toBe(true);
  });
});
