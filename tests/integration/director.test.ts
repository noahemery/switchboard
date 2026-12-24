/**
 * Director service in mock mode: PGlite database, mock calendar, mock or scripted LLM.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import demoPlan from "@fixtures/plans/demo-weekday.json";
import demoTasks from "@fixtures/tasks/demo-tasks.json";
import demoUser from "@fixtures/demo-user.json";
import { createMockCalendar } from "@/adapters/calendar/mock";
import type { CalendarAdapter } from "@/adapters/calendar";
import type { LlmAdapter, LlmResult } from "@/adapters/llm";
import { createMockLlm, MOCK_USAGE } from "@/adapters/llm/mock";
import type { PromptPair } from "@/core/types";
import type { Db } from "@/server/db/client";
import { days, llmUsage, plans } from "@/server/db/schema";
import { DirectorError, generatePlan, loadContext, type DirectorDeps } from "@/server/director";
import { getLatestPlan } from "@/server/repos/plans";
import { upsertResumeNote } from "@/server/repos/resume-notes";
import { upsertSettings } from "@/server/repos/settings";
import { insertTasks } from "@/server/repos/tasks";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const DATE = "2026-10-05"; // Monday; America/Chicago is UTC-5.
const MORNING = new Date("2026-10-05T11:00:00Z"); // 06:00 local
const AFTERNOON = new Date("2026-10-05T19:30:00Z"); // 14:30 local

/** An LLM that returns scripted responses in order and records every prompt. */
function scriptedLlm(responses: unknown[], model = "mock") {
  const prompts: PromptPair[] = [];
  const llm: LlmAdapter = {
    async completeJson(prompt): Promise<LlmResult> {
      prompts.push(prompt);
      const next = responses.length > 1 ? responses.shift() : responses[0];
      return { json: structuredClone(next), usage: { ...MOCK_USAGE }, model };
    },
  };
  return { llm, prompts };
}

/** Wraps an LLM to record prompts. */
function spy(inner: LlmAdapter) {
  const prompts: PromptPair[] = [];
  const llm: LlmAdapter = {
    completeJson(prompt, schema) {
      prompts.push(prompt);
      return inner.completeJson(prompt, schema);
    },
  };
  return { llm, prompts };
}

let t: TestDb;
let db: Db;
let userId: string;

function deps(over: Partial<DirectorDeps> = {}): DirectorDeps {
  return {
    db,
    llm: createMockLlm(),
    calendar: createMockCalendar("demo-weekday"),
    now: () => MORNING,
    limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
    ...over,
  };
}

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  const user = await insertUser(db, demoUser.user.email, demoUser.user.name);
  userId = user.id;
  const s = demoUser.settings;
  await upsertSettings(db, {
    userId,
    tz: s.tz,
    wake: s.wake,
    bedTarget: s.bedTarget,
    dayEnd: s.dayEnd,
    drive: "steady",
    areas: s.areas,
    rules: s.rules,
    priorities: s.priorities,
    reading: s.reading,
    nudges: s.nudges,
  });
  await insertTasks(
    db,
    demoTasks.map((x) => ({
      userId,
      title: x.title,
      area: x.area,
      estimateMin: x.estimateMin,
      high: x.high,
      kind: x.kind as "errand" | "work" | "personal",
    })),
  );
  await upsertResumeNote(db, {
    userId,
    area: "school",
    note: "Problem set 6: stopped at question 4.",
  });
});

afterEach(async () => {
  await t.close();
});

describe("loadContext", () => {
  it("builds the context from settings, calendar, tasks, notes, and history", async () => {
    await db.insert(plans).values({
      userId,
      date: "2026-10-04",
      version: 1,
      plan: demoPlan,
      model: "mock",
    });
    await db.insert(days).values({
      userId,
      date: "2026-10-04",
      outcomes: { "0": { status: "done" }, "1": { status: "skipped", reason: "Tired" } },
      bedtime: "23:40",
      energy: 3,
    });
    const { ctx, warnings } = await loadContext(deps(), userId, DATE);
    expect(ctx.user.name).toBe("Demo Student");
    expect(ctx.settings.tz).toBe("America/Chicago");
    expect(ctx.events.map((e) => e.title)).toContain("Calculus II");
    expect(ctx.events.every((e) => e.start < "2026-10-06T05:00:00.000Z")).toBe(true);
    expect(ctx.upcoming.length).toBeGreaterThan(0);
    expect(ctx.upcoming.every((e) => e.start >= "2026-10-06T05:00:00.000Z")).toBe(true);
    expect(ctx.tasks.map((x) => x.title)).toEqual(demoTasks.map((x) => x.title));
    expect(ctx.resumeNotes[0]?.note).toMatch(/question 4/);
    expect(ctx.history).toHaveLength(1);
    expect(ctx.history[0]).toMatchObject({ date: "2026-10-04", bedAt: "23:40", energy: 3 });
    expect(ctx.history[0]?.plan?.blocks.length).toBe(demoPlan.blocks.length);
    expect(ctx.today?.bedtimeLastNight).toBe("23:40");
    expect(warnings).toEqual([]);
  });
});

describe("generatePlan", () => {
  it("generates and saves v1, logging usage", async () => {
    const r = await generatePlan(userId, DATE, {}, deps());
    expect(r.version).toBe(1);
    expect(r.plan.blocks.find((b) => b.title === "Library Shift")).toMatchObject({
      start: "14:00",
      end: "17:00",
      kind: "fixed",
    });
    const saved = await getLatestPlan(db, userId, DATE);
    expect(saved?.version).toBe(1);
    expect(saved?.plan).toEqual(r.plan);
    expect(saved?.model).toBe("mock");

    const usage = await db.select().from(llmUsage);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      userId,
      date: DATE,
      generations: 1,
      calls: 1,
      inputTokens: MOCK_USAGE.inputTokens,
      outputTokens: MOCK_USAGE.outputTokens,
    });
  });

  it("logs estimated cost for a priced model", async () => {
    const { llm } = scriptedLlm([demoPlan], "claude-sonnet-5-5");
    await generatePlan(userId, DATE, {}, deps({ llm }));
    const [row] = await db.select().from(llmUsage);
    // 3200 in at $2/M + 1400 out at $10/M.
    expect(Number(row?.estCostUsd)).toBeCloseTo(0.0204, 4);
  });

  it("saves the next version on each generation", async () => {
    await generatePlan(userId, DATE, {}, deps());
    const r = await generatePlan(userId, DATE, {}, deps());
    expect(r.version).toBe(2);
  });

  it("works for an arbitrary date with the default mock plan", async () => {
    const r = await generatePlan(userId, "2027-03-14", {}, deps({ now: () => MORNING }));
    expect(r.version).toBe(1);
    // US DST starts 2027-03-14; events still land at their local times.
    expect(r.plan.blocks.find((b) => b.title === "Calculus II")?.start).toBe("09:00");
  });

  it("replans from now: v2 keeps past blocks and outcomes, passes the note", async () => {
    const v1 = await generatePlan(userId, DATE, {}, deps());
    await db.insert(days).values({
      userId,
      date: DATE,
      outcomes: {
        "0": { status: "done" },
        "1": { status: "partial" },
        "9": { status: "done" },
      },
    });
    const { llm, prompts } = spy(createMockLlm());
    const r = await generatePlan(
      userId,
      DATE,
      { fromNow: true, note: "Shift ran late" },
      deps({ llm, now: () => AFTERNOON }),
    );
    expect(r.version).toBe(2);
    expect(r.fromNow).toBe("14:30");
    expect(prompts[0]?.user).toContain("It is now 14:30.");
    expect(prompts[0]?.user).toContain("What changed: Shift ran late");

    // Library Shift (14:00-17:00) is still running, so everything that ended by 14:00 is kept.
    const past = v1.plan.blocks.filter((b) => b.end <= "14:00");
    expect(r.kept).toBe(past.length);
    expect(r.plan.blocks.slice(0, r.kept)).toEqual(past);
    const rest = r.plan.blocks.slice(r.kept);
    expect(rest[0]).toMatchObject({ title: "Library Shift", start: "14:00", kind: "fixed" });
    expect(rest.every((b) => b.start >= "14:00")).toBe(true);
    expect((await getLatestPlan(db, userId, DATE))?.version).toBe(2);

    // Outcomes for kept blocks stay; the one for a replaced block is dropped.
    const [day] = await db.select().from(days);
    expect(Object.keys(day?.outcomes as object).sort()).toEqual(["0", "1"]);
  });

  it("replan without an earlier plan saves only the rest of the day", async () => {
    const r = await generatePlan(userId, DATE, { fromNow: true }, deps({ now: () => AFTERNOON }));
    expect(r.version).toBe(1);
    expect(r.kept).toBe(0);
    expect(r.plan.blocks.every((b) => b.start >= "14:00")).toBe(true);
  });

  it("replan of a future date plans the whole day", async () => {
    const r = await generatePlan(userId, "2026-10-06", { fromNow: true }, deps());
    expect(r.fromNow).toBeUndefined();
    expect(r.plan.blocks[0]?.start).toBe("07:00");
  });

  it("retries once with the error list when the first plan is invalid", async () => {
    const { llm, prompts } = scriptedLlm([{ headline: "bad", blocks: "nope" }, demoPlan]);
    const r = await generatePlan(userId, DATE, {}, deps({ llm }));
    expect(r.version).toBe(1);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]?.user).toContain("Your previous plan was rejected for these reasons:");
    expect(prompts[1]?.user).toContain("The plan must have a blocks array.");
    const [row] = await db.select().from(llmUsage);
    expect(row).toMatchObject({ generations: 1, calls: 2 });
  });

  it("saves nothing and keeps the last good plan when both attempts are invalid", async () => {
    await generatePlan(userId, DATE, {}, deps());
    const { llm, prompts } = scriptedLlm([{ blocks: [] }]);
    const err = await generatePlan(userId, DATE, {}, deps({ llm })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DirectorError);
    expect((err as DirectorError).code).toBe("planning_failed");
    expect((err as DirectorError).details).toContain("The plan has no usable blocks.");
    expect(prompts).toHaveLength(2);
    expect(await db.select().from(plans)).toHaveLength(1);
    expect((await getLatestPlan(db, userId, DATE))?.version).toBe(1);
  });

  it("treats a failed model call like an invalid plan", async () => {
    let n = 0;
    const llm: LlmAdapter = {
      async completeJson(p, s) {
        if (n++ === 0) throw new Error("overloaded");
        return createMockLlm().completeJson(p, s);
      },
    };
    const r = await generatePlan(userId, DATE, {}, deps({ llm }));
    expect(r.version).toBe(1);
  });

  it("stops at the daily cap without calling the model", async () => {
    const limits = { dailyCap: 2, monthlyBudgetUsd: 20 };
    await generatePlan(userId, DATE, {}, deps({ limits }));
    await generatePlan(userId, DATE, {}, deps({ limits }));
    const { llm, prompts } = spy(createMockLlm());
    const err = await generatePlan(userId, DATE, {}, deps({ llm, limits })).catch(
      (e: unknown) => e,
    );
    expect((err as DirectorError).code).toBe("cap_reached");
    expect((err as DirectorError).message).toMatch(/all 2 plan generations/);
    expect(prompts).toHaveLength(0);
    expect((await getLatestPlan(db, userId, DATE))?.version).toBe(2);
  });

  it("counts the cap per local day", async () => {
    const limits = { dailyCap: 1, monthlyBudgetUsd: 20 };
    await generatePlan(userId, DATE, {}, deps({ limits }));
    const nextDay = new Date("2026-10-06T11:00:00Z");
    const r = await generatePlan(userId, DATE, {}, deps({ limits, now: () => nextDay }));
    expect(r.version).toBe(2);
  });

  it("fails closed when the monthly budget is used up", async () => {
    const other = await insertUser(db, "other@example.com");
    await db
      .insert(llmUsage)
      .values({ userId: other.id, date: "2026-10-01", calls: 900, estCostUsd: "20.0000" });
    const { llm, prompts } = spy(createMockLlm());
    const err = await generatePlan(userId, DATE, {}, deps({ llm })).catch((e: unknown) => e);
    expect((err as DirectorError).code).toBe("budget_reached");
    expect(prompts).toHaveLength(0);
    expect(await db.select().from(plans)).toHaveLength(0);
  });

  it("ignores last month's spend", async () => {
    await db
      .insert(llmUsage)
      .values({ userId, date: "2026-09-30", calls: 900, estCostUsd: "50.0000" });
    const r = await generatePlan(userId, DATE, {}, deps());
    expect(r.version).toBe(1);
  });

  it("blocks everything with a zero budget", async () => {
    const err = await generatePlan(
      userId,
      DATE,
      {},
      deps({ limits: { dailyCap: 8, monthlyBudgetUsd: 0 } }),
    ).catch((e: unknown) => e);
    expect((err as DirectorError).code).toBe("budget_reached");
  });

  it("surfaces calendar warnings as heads-ups", async () => {
    const mock = createMockCalendar("demo-weekday");
    const warning = "Google Calendar needs reconnecting. Using calendar events saved earlier.";
    const calendar: CalendarAdapter = {
      ...mock,
      async fetchEvents(u, from, to) {
        const r = await mock.fetchEvents(u, from, to);
        return { ...r, source: "cache", needsReauth: true, warnings: [warning] };
      },
    };
    const r = await generatePlan(userId, DATE, {}, deps({ calendar }));
    expect(r.plan.headsUp[0]).toBe(warning);
  });
});
