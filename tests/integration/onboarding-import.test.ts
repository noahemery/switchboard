/**
 * Onboarding (new user to first plan), the shutdown gap question, and the v4 import, on PGlite
 * with the mock calendar and LLM.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import v4 from "@fixtures/v4/student-export.json";
import { createMockCalendar } from "@/adapters/calendar/mock";
import { createMockLlm } from "@/adapters/llm/mock";
import type { Db } from "@/server/db/client";
import { generatePlan, loadContext, type DirectorDeps } from "@/server/director";
import { loadPendingCaptures } from "@/server/capture";
import { importV4, importV4Text } from "@/server/import";
import {
  answerGapQuestion,
  completeOnboarding,
  finishOnboarding,
  loadGapQuestion,
  loadOnboarding,
  needsOnboarding,
} from "@/server/onboarding";
import { getDay } from "@/server/repos/days";
import { listPlaces, listTravelTimes } from "@/server/repos/places";
import { getLatestPlan } from "@/server/repos/plans";
import { listResumeNotes } from "@/server/repos/resume-notes";
import { getSettings } from "@/server/repos/settings";
import { listAllTasks, listOpenTasks } from "@/server/repos/tasks";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

let t: TestDb;
let db: Db;
let userId: string;
const NOW = new Date("2026-10-05T13:00:00Z"); // 08:00 in Chicago

const deps = (): DirectorDeps => ({
  db,
  llm: createMockLlm(),
  calendar: createMockCalendar("demo-weekday"),
  now: () => NOW,
  limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
});

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = (await insertUser(db, "new@example.edu", "New Student")).id;
});
afterEach(async () => {
  await t.close();
});

describe("onboarding", () => {
  it("takes a new user from nothing to a plan", async () => {
    expect(await needsOnboarding(db, userId)).toBe(true);
    const saved = await finishOnboarding(
      { db, llm: createMockLlm(), now: () => NOW, limits: { dailyCap: 8, monthlyBudgetUsd: 20 } },
      userId,
      {
        tz: "America/Chicago",
        calendarIds: ["primary", "not-mine"],
        wake: "07:30",
        bedTarget: "23:30",
        areas: ["School", "Work", "Robotics Club"],
        homeName: "Apartment",
        places: [
          { name: "Campus", kind: "campus", minutesFromHome: 15 },
          { name: "Foodway", kind: "store", minutesFromHome: "" },
        ],
        drive: "ambitious",
        brainDump: "- Finish lab report\nEmail advisor; buy printer paper",
      },
      { knownCalendarIds: ["primary"] },
    );
    expect(saved.captureId).not.toBeNull();
    expect(saved.defaulted).toContain("day end");
    expect(await needsOnboarding(db, userId)).toBe(false);

    const s = await getSettings(db, userId);
    expect(s).toMatchObject({
      tz: "America/Chicago",
      wake: "07:30",
      bedTarget: "23:30",
      dayEnd: "23:00",
      drive: "ambitious",
      calendarIds: ["primary"],
    });
    expect(s?.areas.map((a) => a.key)).toEqual(["school", "work", "robotics-club"]);
    const placeRows = await listPlaces(db, userId);
    expect(placeRows.map((p) => `${p.kind}:${p.name}`)).toEqual([
      "home:Apartment",
      "campus:Campus",
      "store:Foodway",
    ]);
    expect(await listTravelTimes(db, userId)).toHaveLength(2);
    // The brain dump waits as a pending capture for a confirm on Today.
    const pending = await loadPendingCaptures(db, userId);
    expect(pending[0]?.source).toBe("onboarding");
    expect(pending[0]?.items.map((x) => x.title)).toEqual([
      "Finish lab report",
      "Email advisor",
      "Buy printer paper",
    ]);
    expect(await listOpenTasks(db, userId)).toEqual([]);

    // Re-running updates instead of duplicating.
    await completeOnboarding(db, userId, {
      tz: "America/Chicago",
      homeName: "Apartment",
      places: [{ name: "campus", kind: "campus", minutesFromHome: 20 }],
    });
    expect(await listPlaces(db, userId)).toHaveLength(3);
    const view = await loadOnboarding(db, userId);
    expect(view.places.find((p) => p.name === "Campus")?.minutesFromHome).toBe(20);

    const plan = await generatePlan(userId, "2026-10-05", {}, deps());
    expect(plan.version).toBe(1);
    expect(plan.plan.blocks.length).toBeGreaterThan(3);
  });

  it("uses defaults for everything skipped", async () => {
    const saved = await completeOnboarding(db, userId, {});
    expect(saved.defaulted).toEqual(
      expect.arrayContaining(["timezone", "wake time", "bedtime", "day end", "areas", "drive"]),
    );
    const s = await getSettings(db, userId);
    expect(s).toMatchObject({ tz: "UTC", wake: "07:00", bedTarget: "23:00", dayEnd: "22:30" });
    expect(s?.areas).toHaveLength(3);
    expect(await listPlaces(db, userId)).toEqual([]);
  });
});

describe("gap question", () => {
  it("asks one missing fact at a time and saves each answer where it belongs", async () => {
    await completeOnboarding(db, userId, {
      tz: "America/Chicago",
      homeName: "Home",
      places: [{ name: "Campus", kind: "campus" }],
    });
    let q = await loadGapQuestion(db, userId);
    expect(q?.question).toBe("About how many minutes does it take to get from Home to Campus?");
    expect((await answerGapQuestion(db, userId, q!.id, "soon")).ok).toBe(false);
    expect(await answerGapQuestion(db, userId, q!.id, "20 min")).toEqual({ ok: true });
    expect(await listTravelTimes(db, userId)).toHaveLength(2);

    q = await loadGapQuestion(db, userId);
    expect(q?.id).toBe("priorities");
    await answerGapQuestion(db, userId, "priorities", "Classes, then my job, then clubs");
    q = await loadGapQuestion(db, userId);
    expect(q?.id).toBe("meals");
    // Skipping is remembered too.
    await answerGapQuestion(db, userId, "meals", null);
    expect(await loadGapQuestion(db, userId)).toBeNull();
    const s = await getSettings(db, userId);
    expect(s?.priorities).toEqual(["Classes, then my job, then clubs"]);
    expect(s?.gapAsked).toEqual([expect.stringMatching(/^travel:/), "priorities", "meals"]);
    // A stale id is refused.
    expect((await answerGapQuestion(db, userId, "meals", "noon")).ok).toBe(false);
  });
});

describe("v4 import", () => {
  it("imports the v4 fixture cleanly and the Director sees it", async () => {
    const r = await importV4(db, userId, v4, NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.summary).toMatchObject({
      tasks: 4,
      skippedTasks: 0,
      plans: 2,
      skippedPlans: 0,
      resumeNotes: 2,
      areas: 4,
      rules: 3,
      warnings: [],
    });
    expect(await needsOnboarding(db, userId)).toBe(false);
    const s = await getSettings(db, userId);
    expect(s).toMatchObject({ wake: "06:00", bedTarget: "22:30", dayEnd: "23:00" });
    expect(s?.reading).toMatchObject({ kind: "bible", book: "James" });

    const tasks = await listAllTasks(db, userId);
    const hw = tasks.find((x) => x.title === "BIO 210 homework 4")!;
    expect(hw.area).toBe("school");
    expect(tasks.find((x) => x.title === "Call the dentist")?.area).toBe("school");
    expect(tasks.find((x) => x.title.startsWith("Internship"))?.doneAt).toBeInstanceOf(Date);

    const plan = await getLatestPlan(db, userId, "2026-09-28");
    expect(plan?.model).toBe("v4-import");
    expect(plan?.plan.blocks.find((b) => b.title === "BIO 210 homework 4")?.taskId).toBe(hw.id);
    const day = await getDay(db, userId, "2026-09-28");
    expect(day).toMatchObject({ energy: 3, bedtime: "23:10", notes: "Tired after the gym." });
    expect(Object.keys(day?.outcomes as object)).toHaveLength(4);
    expect((await getDay(db, userId, "2026-09-30"))?.planNote).toBe(
      "Career fair at 1, bring resumes.",
    );
    expect((await listResumeNotes(db, userId)).map((n) => n.area).sort()).toEqual([
      "acme",
      "school",
    ]);

    // The Director's history, rules, and notes come from the import.
    const { ctx } = await loadContext(
      { db, calendar: createMockCalendar("demo-weekday") },
      userId,
      "2026-09-30",
    );
    expect(ctx.settings.rules).toHaveLength(3);
    expect(ctx.history.map((h) => h.date)).toEqual(["2026-09-29", "2026-09-28"]);
    expect(ctx.history[1]?.wakeAt).toBe("06:04");
    expect(ctx.today?.shutdownNote).toBe("Career fair at 1, bring resumes.");
  });

  it("does not duplicate anything when imported twice", async () => {
    await importV4(db, userId, v4, NOW);
    const r = await importV4(db, userId, v4, NOW);
    if (!r.ok) throw new Error(r.error);
    expect(r.summary).toMatchObject({
      tasks: 0,
      skippedTasks: 4,
      plans: 0,
      skippedPlans: 2,
      areas: 0,
      rules: 0,
    });
    expect(await listAllTasks(db, userId)).toHaveLength(4);
  });

  it("rejects bad files with a plain message", async () => {
    expect(await importV4Text(db, userId, "{not json")).toMatchObject({ ok: false });
    expect(await importV4Text(db, userId, JSON.stringify({ schema: 5 }))).toEqual({
      ok: false,
      error: "Only Switchboard v4 exports (schema 4) can be imported.",
    });
  });
});
