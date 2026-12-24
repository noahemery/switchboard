/**
 * The Director service: load context -> prompt -> model -> validatePlan (one retry with the
 * error list) -> save as the next plan version. Only validated plans are ever saved; when
 * planning fails, the last good plan stays in place.
 */
import { getCalendar, type CalendarAdapter } from "@/adapters/calendar";
import { getLlm, type LlmAdapter, type LlmResult } from "@/adapters/llm";
import { planJsonSchema } from "@/core/plan-schema";
import { buildPrompt, buildRetryPrompt } from "@/core/prompt";
import { toDayRecord } from "@/core/log";
import { mergeReplan, remapOutcomes } from "@/core/replan";
import { parseMisses, parseOutcomes } from "@/core/today";
import { commitmentEvent, parseCommitments } from "@/core/capture";
import { addDaysYmd, instantToLocal, localToInstant } from "@/core/time";
import type {
  BodyData,
  DayRecord,
  DirectorContext,
  HHMM,
  Place,
  Plan,
  ReadingSetting,
  Settings,
  YMD,
} from "@/core/types";
import { validatePlan } from "@/core/validate";
import { getDb, type Db } from "@/server/db/client";
import { serverNow } from "@/server/clock";
import { getEnv } from "@/server/env";
import { getDaysInRange, pruneOutcomes, updateDay } from "@/server/repos/days";
import {
  getLatestPlan,
  getLatestPlansInRange,
  insertNextPlanVersion,
  type SavedPlan,
} from "@/server/repos/plans";
import { listPlaces, listTravelTimes } from "@/server/repos/places";
import { listResumeNotes } from "@/server/repos/resume-notes";
import { getSettings } from "@/server/repos/settings";
import { listOpenTasks } from "@/server/repos/tasks";
import { getUserById } from "@/server/repos/users";
import { checkUsage, recordCall, recordGeneration, type UsageLimits } from "@/server/usage";

export type DirectorErrorCode = "cap_reached" | "budget_reached" | "planning_failed";

/** A generation that did not happen or did not produce a valid plan. Nothing was saved. */
export class DirectorError extends Error {
  constructor(
    readonly code: DirectorErrorCode,
    message: string,
    readonly details: string[] = [],
  ) {
    super(message);
    this.name = "DirectorError";
  }
}

export interface DirectorDeps {
  db: Db;
  llm: LlmAdapter;
  calendar: CalendarAdapter;
  now: () => Date;
  limits: UsageLimits;
}

export function defaultDirectorDeps(): DirectorDeps {
  const env = getEnv();
  return {
    db: getDb(),
    llm: getLlm(),
    calendar: getCalendar(),
    now: serverNow,
    limits: { dailyCap: env.DAILY_PLAN_CAP, monthlyBudgetUsd: env.MONTHLY_LLM_BUDGET_USD },
  };
}

const HISTORY_DAYS = 14;
const UPCOMING_DAYS = 14;

/** Used when a user has no settings row yet (same values as the schema defaults). */
const DEFAULT_SETTINGS: Settings = {
  tz: "UTC",
  wake: "07:00",
  bedTarget: "23:00",
  dayEnd: "22:30",
  drive: "steady",
  areas: [],
  rules: [],
  priorities: [],
  reading: { kind: "off" },
};

export interface LoadedContext {
  ctx: DirectorContext;
  /** Calendar problems to show as heads-ups (stale cache, reconnect needed). */
  warnings: string[];
}

/** Builds the DirectorContext for one user and date from the database and calendar. */
export async function loadContext(
  deps: Pick<DirectorDeps, "db" | "calendar">,
  userId: string,
  date: YMD,
): Promise<LoadedContext> {
  const { db } = deps;
  const [user, row, taskRows, noteRows, placeRows, travelRows] = await Promise.all([
    getUserById(db, userId),
    getSettings(db, userId),
    listOpenTasks(db, userId),
    listResumeNotes(db, userId),
    listPlaces(db, userId),
    listTravelTimes(db, userId),
  ]);
  const settings: Settings = row
    ? {
        tz: row.tz,
        wake: row.wake,
        bedTarget: row.bedTarget,
        dayEnd: row.dayEnd,
        drive: row.drive,
        areas: row.areas,
        rules: row.rules,
        priorities: row.priorities,
        reading: row.reading as unknown as ReadingSetting,
      }
    : DEFAULT_SETTINGS;
  const { tz } = settings;

  const dayStart = localToInstant(date, "00:00", tz);
  const dayEnd = localToInstant(addDaysYmd(date, 1), "00:00", tz);
  const rangeEnd = localToInstant(addDaysYmd(date, 1 + UPCOMING_DAYS), "00:00", tz);
  let fetched;
  try {
    fetched = await deps.calendar.fetchEvents(userId, dayStart, rangeEnd);
  } catch {
    fetched = {
      events: [],
      warnings: ["Could not load your calendar, so calendar events are missing."],
    };
  }
  const touchesDay = (e: { start: string; end: string }) =>
    new Date(e.start) < dayEnd && new Date(e.end) > dayStart;

  const from = addDaysYmd(date, -HISTORY_DAYS);
  const [dayRows, pastPlans] = await Promise.all([
    getDaysInRange(db, userId, from, addDaysYmd(date, UPCOMING_DAYS)),
    getLatestPlansInRange(db, userId, from, addDaysYmd(date, -1)),
  ]);
  const byDate = new Map(dayRows.map((d) => [d.date, d]));
  const history: DayRecord[] = [];
  for (let i = 1; i <= HISTORY_DAYS; i++) {
    const d = addDaysYmd(date, -i);
    const dayRow = byDate.get(d);
    const saved = pastPlans.get(d);
    if (!dayRow && !saved) continue;
    history.push(toDayRecord(d, dayRow, saved?.plan ?? null));
  }
  const todayRow = byDate.get(date);
  const yesterday = byDate.get(addDaysYmd(date, -1));

  // Brain dump commitments plan like calendar events.
  const placeName = (id: string | null) => placeRows.find((p) => p.id === id)?.name ?? null;
  const committed = [];
  for (let i = 0; i <= UPCOMING_DAYS; i++) {
    const d = addDaysYmd(date, i);
    for (const c of parseCommitments(byDate.get(d)?.commitments))
      committed.push(commitmentEvent(d, c, tz, placeName(c.placeId)));
  }
  const events = [...fetched.events, ...committed];

  const ctx: DirectorContext = {
    date,
    user: { name: user?.name?.trim() || "the user" },
    settings,
    events: events.filter(touchesDay),
    upcoming: events.filter((e) => new Date(e.start) >= dayEnd),
    tasks: taskRows.map((t) => ({
      id: t.id,
      title: t.title,
      area: t.area ?? "other",
      estimateMin: t.estimateMin,
      due: t.due,
      high: t.high,
      note: t.note,
      kind: t.kind,
      placeId: t.placeId,
      dependsOn: t.dependsOn,
      fallbackPlaceIds: t.fallbackPlaceIds,
      windowStart: t.windowStart,
      windowEnd: t.windowEnd,
    })),
    resumeNotes: noteRows.map((n) => ({
      area: n.area,
      note: n.note,
      updatedAt: n.updatedAt.toISOString(),
    })),
    history,
    today: {
      body: (todayRow?.body ?? null) as BodyData | null,
      bedtimeLastNight: yesterday?.bedtime ?? null,
      shutdownNote: todayRow?.planNote ?? null,
      misses: parseMisses(todayRow?.didntWork),
    },
    places: placeRows.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      address: p.address,
      tags: p.tags,
      hours: (p.hours ?? null) as Place["hours"],
    })),
    travel: travelRows.map((t) => ({ from: t.fromPlace, to: t.toPlace, minutes: t.minutes })),
  };
  return { ctx, warnings: fetched.warnings };
}

export interface GenerateOptions {
  /** Replan from the current time in the user's timezone (only when `date` is today). */
  fromNow?: boolean;
  /** What changed, in the user's words. */
  note?: string;
  /**
   * Replan only: a block of the current plan that must stay (one just marked "Didn't Work"). If
   * it is running at now it is kept, cut short to now.
   */
  keepIndex?: number;
}

export interface GenerateResult {
  plan: Plan;
  version: number;
  repairs: string[];
  model: string;
  /** "HH:mm" the replan started from, when it was a replan of today. */
  fromNow?: HHMM;
  /** Blocks kept from the previous version (replan only). */
  kept: number;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Calendar warnings go into the raw plan's heads-ups so they pass through validation. */
function withWarnings(raw: unknown, warnings: string[]): unknown {
  if (!warnings.length || !isObj(raw)) return raw;
  const existing = Array.isArray(raw.headsUp) ? raw.headsUp : [];
  return { ...raw, headsUp: [...warnings, ...existing.filter((h) => !warnings.includes(h))] };
}

/**
 * Generates and saves a plan for `date`. Throws DirectorError when the cap or budget is hit
 * (no model call) or when the plan is still invalid after one retry (nothing saved).
 */
export async function generatePlan(
  userId: string,
  date: YMD,
  opts: GenerateOptions = {},
  deps: DirectorDeps = defaultDirectorDeps(),
): Promise<GenerateResult> {
  const { db, llm } = deps;
  const now = deps.now();
  const { ctx, warnings } = await loadContext(deps, userId, date);
  const local = instantToLocal(now, ctx.settings.tz);

  const block = await checkUsage(db, userId, local.date, now, deps.limits);
  if (block?.kind === "cap")
    throw new DirectorError(
      "cap_reached",
      `You have used all ${block.cap} plan generations for today. Your current plan stays in place; try again tomorrow.`,
    );
  if (block?.kind === "budget")
    throw new DirectorError(
      "budget_reached",
      "Planning is paused because this month's AI budget is used up. Your current plan stays in place.",
    );
  await recordGeneration(db, userId, local.date);

  const fromNow = opts.fromNow && local.date === date ? local.time : undefined;
  const vopts = { fromNow };
  const prompt = buildPrompt(ctx, { fromNow, note: opts.note?.trim() || undefined });
  const schema = planJsonSchema();

  const call = async (p: typeof prompt): Promise<LlmResult | { error: string }> => {
    try {
      const res = await llm.completeJson(p, schema);
      await recordCall(db, userId, local.date, res.model, res.usage);
      return res;
    } catch (err) {
      return { error: `The model call failed: ${(err as Error).message}` };
    }
  };
  const attempt = async (p: typeof prompt) => {
    const res = await call(p);
    if ("error" in res) return { result: { ok: false as const, errors: [res.error] }, model: "" };
    return { result: validatePlan(withWarnings(res.json, warnings), ctx, vopts), model: res.model };
  };

  let { result, model } = await attempt(prompt);
  if (!result.ok) ({ result, model } = await attempt(buildRetryPrompt(prompt, result.errors)));
  if (!result.ok)
    throw new DirectorError(
      "planning_failed",
      "Planning failed. Your last good plan is still in place.",
      result.errors,
    );

  let plan = result.plan;
  let kept = 0;
  const previous = await getLatestPlan(db, userId, date);
  if (fromNow)
    ({ plan, kept } = mergeReplan(
      previous?.plan,
      plan,
      date,
      ctx.settings.tz,
      fromNow,
      opts.keepIndex,
    ));
  const saved = await insertNextPlanVersion(db, { userId, date, plan, model });
  // Outcomes are keyed by block index. A replan drops the ones for blocks it replaced (Didn't
  // Work notes also live in days.didnt_work, so they survive); a full rebuild moves each outcome
  // to the same block (title and start) in the new plan.
  if (fromNow) await pruneOutcomes(db, userId, date, kept);
  else if (previous)
    await updateDay(db, userId, date, (row) => {
      const before = parseOutcomes(row.outcomes);
      if (!Object.keys(before).length) return { patch: null, result: null };
      return {
        patch: { outcomes: remapOutcomes(previous.plan.blocks, saved.plan.blocks, before) },
        result: null,
      };
    });
  return {
    plan: saved.plan,
    version: saved.version,
    repairs: result.repairs,
    model,
    kept,
    ...(fromNow ? { fromNow } : {}),
  };
}

/** The latest saved plan for a date, if any. */
export async function getPlanForDate(
  userId: string,
  date: YMD,
  db: Db = getDb(),
): Promise<SavedPlan | undefined> {
  return getLatestPlan(db, userId, date);
}
