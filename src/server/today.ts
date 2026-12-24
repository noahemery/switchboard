/**
 * Server functions behind the Today view: load today's plan and day record, the morning gate,
 * block outcomes, and planning (Plan My Day, Replan, Didn't Work). Server actions call these.
 */
import { bodyCheckNote, bodyLine, cleanCharge, isLowBody } from "@/core/body";
import { instantToLocal } from "@/core/time";
import {
  applyGateCheck,
  didntWorkNote,
  finishGate,
  forgetMiss,
  parseGate,
  parseMisses,
  parseOutcomes,
  recordMiss,
  setBlockOutcome,
  type DayGate,
  type OutcomeInput,
} from "@/core/today";
import { loggedBlocks } from "@/core/history";
import { toDayRecord } from "@/core/log";
import type {
  Area,
  BlockOutcome,
  BodyData,
  HHMM,
  MissedBlock,
  Plan,
  ReadingSetting,
  YMD,
} from "@/core/types";
import type { Db } from "@/server/db/client";
import { DirectorError, generatePlan, type DirectorDeps } from "@/server/director";
import { ingestBodyText } from "@/server/ingest";
import { recordReplanNote } from "@/server/learn";
import { loadPendingCaptures, type CaptureView } from "@/server/capture";
import { listPlaces } from "@/server/repos/places";
import { listResumeNotes } from "@/server/repos/resume-notes";
import { getDay, updateDay } from "@/server/repos/days";
import { getLatestPlan } from "@/server/repos/plans";
import { getSettings } from "@/server/repos/settings";

export interface TodayData {
  date: YMD;
  tz: string;
  wake: HHMM;
  areas: Area[];
  readingOn: boolean;
  plan: Plan | null;
  version: number | null;
  gate: DayGate;
  body: BodyData | null;
  bodyLine: string;
  outcomes: Record<string, BlockOutcome>;
  /** Blocks marked Didn't Work today that a replan took off the plan. */
  misses: MissedBlock[];
  /** Brain dumps waiting for a confirm (from the app or Siri). */
  pending: CaptureView[];
  /** Saved places, for the confirm screen's place pickers. */
  places: Array<{ id: string; name: string; kind: string }>;
  /** Resume note per area key (non-empty only), shown when a block in that area is up. */
  resumeNotes: Record<string, string>;
}

async function userClock(db: Db, userId: string, now: Date) {
  const s = await getSettings(db, userId);
  const tz = s?.tz ?? "UTC";
  return { s, tz, local: instantToLocal(now, tz) };
}

/** Everything Today shows, for today in the user's timezone. */
export async function loadToday(db: Db, userId: string, now: Date): Promise<TodayData> {
  const { s, tz, local } = await userClock(db, userId, now);
  const [saved, day, pending, placeRows, notes] = await Promise.all([
    getLatestPlan(db, userId, local.date),
    getDay(db, userId, local.date),
    loadPendingCaptures(db, userId),
    listPlaces(db, userId),
    listResumeNotes(db, userId),
  ]);
  const reading = (s?.reading ?? { kind: "off" }) as unknown as ReadingSetting;
  const body = (day?.body ?? null) as BodyData | null;
  return {
    date: local.date,
    tz,
    wake: s?.wake ?? "07:00",
    areas: s?.areas ?? [],
    readingOn: reading.kind !== "off",
    plan: saved?.plan ?? null,
    version: saved?.version ?? null,
    gate: parseGate(day?.gate),
    body,
    bodyLine: bodyLine(body),
    outcomes: parseOutcomes(day?.outcomes),
    misses: offPlanMisses(local.date, day, saved?.plan ?? null),
    pending,
    places: placeRows.map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
    resumeNotes: Object.fromEntries(
      notes.filter((n) => n.note.trim()).map((n) => [n.area, n.note.trim()]),
    ),
  };
}

/**
 * Stored Didn't Work blocks whose outcome is not on the current plan (a replan replaced them),
 * so Today can still show them.
 */
function offPlanMisses(
  date: YMD,
  day: Parameters<typeof toDayRecord>[1],
  plan: Plan | null,
): MissedBlock[] {
  const rec = toDayRecord(date, day, plan);
  const onPlan = new Set(loggedBlocks({ ...rec, didntWork: [] }).map((x) => x.block));
  return loggedBlocks(rec)
    .filter((x) => x.outcome?.status === "didnt_work" && !onPlan.has(x.block))
    .map((x) => ({
      start: x.block.start,
      end: x.block.end,
      title: x.block.title,
      area: x.block.area,
      kind: x.block.kind,
      note: x.outcome?.reason ?? "",
    }));
}

export type ActionResult = { ok: true } | { ok: false; error: string };

/** Taps a gate check-in for today. Repeated or out-of-order taps are ignored. */
export async function tapGateCheck(
  db: Db,
  userId: string,
  step: number,
  now: Date,
): Promise<ActionResult> {
  const { local } = await userClock(db, userId, now);
  await updateDay(db, userId, local.date, (row) => {
    const next = applyGateCheck(parseGate(row.gate), step, local.time);
    return { patch: next ? { gate: next } : null, result: null };
  });
  return { ok: true };
}

export type GateBodyInput =
  | { kind: "paste"; text: string; charge?: number | string | null }
  | { kind: "keep"; charge?: number | string | null }
  | { kind: "skip" };

export type GateBodyResult =
  { ok: true; replanned?: number; replanError?: string } | { ok: false; error: string };

/**
 * Ends the gate's body step: save pasted body data and the BioCharge entry (through the same
 * ingest as the Shortcut), keep data that was already ingested today, or skip. Like v4, when
 * the body data says short sleep (under 6h) or BioCharge under 40 and today already has a
 * plan, it replans from now with a body-check note.
 */
export async function finishGateBody(
  deps: DirectorDeps,
  userId: string,
  input: GateBodyInput,
): Promise<GateBodyResult> {
  const { db } = deps;
  const now = deps.now();
  const { local } = await userClock(db, userId, now);
  let how: "saved" | "skipped" = "skipped";
  let body: BodyData | null = null;
  if (input.kind !== "skip") {
    const charge = cleanCharge(input.charge);
    const text = [
      input.kind === "paste" ? input.text : "",
      charge !== null ? `charge=${charge}` : "",
    ]
      .filter((x) => x.trim())
      .join("\n");
    if (text) {
      const r = await ingestBodyText(db, userId, text, now);
      if (!r.ok)
        return {
          ok: false,
          error: "No body data was recognized. Paste the line from your Shortcut, or skip.",
        };
      body = r.body;
    } else if (input.kind === "paste") {
      return { ok: false, error: "Paste the line from your Shortcut, add a BioCharge, or skip." };
    }
    how = "saved";
  }
  const finished = await updateDay(db, userId, local.date, (row) => {
    const next = finishGate(parseGate(row.gate), how, local.time);
    if (!body && how === "saved") body = (row.body ?? null) as BodyData | null;
    return { patch: next ? { gate: next } : null, result: Boolean(next) };
  });
  if (!finished || how === "skipped" || !isLowBody(body)) return { ok: true };
  if (!(await getLatestPlan(db, userId, local.date))) return { ok: true };
  const r = await planToday(deps, userId, "replan", bodyCheckNote(body!));
  return r.ok ? { ok: true, replanned: r.version } : { ok: true, replanError: r.error };
}

/** Sets or clears the outcome of one block of the latest plan for `date`. */
export async function saveOutcome(
  db: Db,
  userId: string,
  date: YMD,
  index: number,
  input: OutcomeInput,
  now: Date,
): Promise<ActionResult> {
  const saved = await getLatestPlan(db, userId, date);
  if (!saved) return { ok: false, error: "There is no plan for that day." };
  return updateDay<ActionResult>(db, userId, date, (row) => {
    const r = setBlockOutcome(
      parseOutcomes(row.outcomes),
      index,
      saved.plan.blocks.length,
      input,
      now.toISOString(),
    );
    if (!r.ok) return { patch: null, result: { ok: false, error: r.error } };
    // Didn't Work outcomes are also logged on the day, so the replan that replaces the block
    // cannot delete them. Changing or clearing the outcome removes that entry.
    const block = saved.plan.blocks[index]!;
    const misses = parseMisses(row.didntWork);
    const o = r.outcomes[String(index)];
    const didntWork =
      o?.status === "didnt_work"
        ? recordMiss(misses, block, o.reason ?? "", now.toISOString())
        : forgetMiss(misses, block);
    return { patch: { outcomes: r.outcomes, didntWork }, result: { ok: true } };
  });
}

export type PlanResult = { ok: true; version: number } | { ok: false; error: string };

/**
 * Plan My Day or Rebuild The Whole Day (generate) or Replan from now, for today in the user's
 * timezone.
 */
export async function planToday(
  deps: DirectorDeps,
  userId: string,
  mode: "generate" | "replan",
  note?: string,
  opts: { keepIndex?: number; fromUser?: boolean } = {},
): Promise<PlanResult> {
  const { local } = await userClock(deps.db, userId, deps.now());
  const keepIndex = opts.keepIndex;
  // Notes the user typed feed rule learning (automatic notes do not).
  if (opts.fromUser && note?.trim())
    await recordReplanNote(deps.db, userId, local.date, note, deps.now());
  try {
    const r = await generatePlan(
      userId,
      local.date,
      { fromNow: mode === "replan", note: note?.trim() || undefined, keepIndex },
      deps,
    );
    return { ok: true, version: r.version };
  } catch (err) {
    if (err instanceof DirectorError) return { ok: false, error: err.message };
    console.error("Planning failed", err);
    return { ok: false, error: "Planning failed. Your last good plan is still in place." };
  }
}

/**
 * "Didn't Work": logs the outcome with the user's note (on the block and in the day's
 * didn't-work log), then replans from now with the note and the stop's title. The block stays
 * on the plan, cut short to now, when it is running.
 */
export async function didntWork(
  deps: DirectorDeps,
  userId: string,
  date: YMD,
  index: number,
  note: string,
): Promise<PlanResult> {
  const saved = await getLatestPlan(deps.db, userId, date);
  const block = saved?.plan.blocks[index];
  if (!block) return { ok: false, error: "That block is not in today's plan anymore." };
  const logged = await saveOutcome(
    deps.db,
    userId,
    date,
    index,
    { status: "didnt_work", reason: note },
    deps.now(),
  );
  if (!logged.ok) return logged;
  return planToday(deps, userId, "replan", didntWorkNote(block, note), { keepIndex: index });
}

/**
 * After a brain dump is confirmed: replan the rest of today from now so the new items land in
 * the plan (or plan the day when there is no plan yet).
 */
export async function planAfterCapture(deps: DirectorDeps, userId: string): Promise<PlanResult> {
  const { local } = await userClock(deps.db, userId, deps.now());
  const has = await getLatestPlan(deps.db, userId, local.date);
  return planToday(deps, userId, has ? "replan" : "generate", "Added items from a brain dump.");
}
