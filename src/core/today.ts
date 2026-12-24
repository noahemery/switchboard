/**
 * Today view logic (ported from v4 Gate, NowCard, setOutcome): morning gate state, which block
 * is "Now" in the user's timezone, and block outcome updates. Pure.
 */
import { clockMinutes, fmt12, hhmm, isHHMM, localToInstant, elapsedMinutes } from "./time";
import { BLOCK_KINDS } from "./types";
import type {
  Block,
  BlockKind,
  BlockOutcome,
  HHMM,
  MissedBlock,
  OutcomeStatus,
  YMD,
} from "./types";

/* ---------- morning gate ---------- */

/** The two check-ins, in order (v4 wording). The body step comes after them. */
export const GATE_CHECKS = ["Feet on the floor", "Lights on"] as const;
export const GATE_BODY_STEP = GATE_CHECKS.length;
export const GATE_DONE_STEP = GATE_CHECKS.length + 1;

/** Stored in `days.gate`. */
export interface DayGate {
  /** Time each check-in was tapped, in order. */
  checks: HHMM[];
  /** How the body step ended. */
  body?: "saved" | "skipped";
  /** Time the gate was finished. */
  doneAt?: HHMM;
}

export function parseGate(raw: unknown): DayGate {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const checks = (Array.isArray(o.checks) ? o.checks : [])
    .filter(isHHMM)
    .slice(0, GATE_CHECKS.length);
  const gate: DayGate = { checks };
  if (o.body === "saved" || o.body === "skipped") gate.body = o.body;
  if (isHHMM(o.doneAt)) gate.doneAt = o.doneAt;
  return gate;
}

/** 0 and 1 are the check-ins, 2 is the body step, 3 means the gate is finished. */
export function gateStep(g: DayGate): number {
  if (g.checks.length < GATE_CHECKS.length) return g.checks.length;
  return g.body ? GATE_DONE_STEP : GATE_BODY_STEP;
}

export const gateComplete = (g: DayGate) => gateStep(g) === GATE_DONE_STEP;

/** Taps check-in `step`. Returns null when it is not the current step (double tap, stale UI). */
export function applyGateCheck(g: DayGate, step: number, time: HHMM): DayGate | null {
  if (step !== gateStep(g) || step >= GATE_CHECKS.length) return null;
  return { ...g, checks: [...g.checks, time] };
}

/** Ends the body step. Returns null unless the gate is on the body step. */
export function finishGate(g: DayGate, body: "saved" | "skipped", time: HHMM): DayGate | null {
  if (gateStep(g) !== GATE_BODY_STEP) return null;
  return { ...g, body, doneAt: time };
}

/**
 * After this time the gate no longer opens by itself. v4 used 10:00 for a 6:00 wake; this keeps
 * 10:00 as the floor and moves it later for late risers (wake + 3 hours).
 */
export function gateCutoff(wake: HHMM): HHMM {
  const base = isHHMM(wake) ? clockMinutes(wake) + 180 : 600;
  return hhmm(Math.min(Math.max(600, base), 23 * 60 + 59));
}

/** Whether Today opens on the gate: not finished, and either started or still morning. */
export function showGate(g: DayGate, now: HHMM, wake: HHMM): boolean {
  if (gateComplete(g)) return false;
  if (g.checks.length > 0) return true;
  return clockMinutes(now) < clockMinutes(gateCutoff(wake));
}

/* ---------- Now card ---------- */

export type NowState =
  | { kind: "current"; index: number; minsLeft: number; next: number | null }
  | { kind: "free"; next: number; minsUntil: number }
  | { kind: "done" };

/**
 * Which block is happening at `now` on the plan's date in tz (v4 NowCard). Uses real elapsed
 * minutes, so DST days and a `now` on another date work: before the date everything is ahead,
 * after it the day is done.
 */
export function nowState(blocks: Block[], date: YMD, tz: string, now: Date): NowState {
  const midnight = localToInstant(date, "00:00", tz).getTime();
  const m = Math.floor((now.getTime() - midnight) / 60000);
  const el = (t: HHMM) => elapsedMinutes(date, t, tz);
  const nextFrom = (min: number) => blocks.findIndex((b) => el(b.start) > min);
  const cur = blocks.findIndex((b) => el(b.start) <= m && el(b.end) > m);
  if (cur >= 0) {
    const n = nextFrom(m);
    return {
      kind: "current",
      index: cur,
      minsLeft: el(blocks[cur]!.end) - m,
      next: n >= 0 && n !== cur ? n : null,
    };
  }
  const n = nextFrom(m);
  if (n >= 0) return { kind: "free", next: n, minsUntil: el(blocks[n]!.start) - m };
  return { kind: "done" };
}

/** Where a block sits against now, for the timeline: finished, happening, or still ahead. */
export type BlockPhase = "past" | "current" | "future";

/** Real minutes from the plan date's local midnight to `now` (negative the day before). */
function minuteOfDay(date: YMD, tz: string, now: Date): number {
  return Math.floor((now.getTime() - localToInstant(date, "00:00", tz).getTime()) / 60000);
}

/**
 * The phase of every block at `now`, on the same clock as nowState: a block is past once its
 * end has come and current while it runs. A zero-length block is never current.
 */
export function blockPhases(blocks: Block[], date: YMD, tz: string, now: Date): BlockPhase[] {
  const m = minuteOfDay(date, tz, now);
  return blocks.map((b) => {
    if (elapsedMinutes(date, b.end, tz) <= m) return "past";
    if (elapsedMinutes(date, b.start, tz) <= m) return "current";
    return "future";
  });
}

/** How far `now` is through a block, from 0 to 1, in real minutes (the Now card's meter). */
export function blockProgress(block: Block, date: YMD, tz: string, now: Date): number {
  const m = minuteOfDay(date, tz, now);
  const start = elapsedMinutes(date, block.start, tz);
  const len = elapsedMinutes(date, block.end, tz) - start;
  if (len <= 0) return m >= start ? 1 : 0;
  return Math.min(1, Math.max(0, (m - start) / len));
}

/** Blocks where v4 offered a one-tap Done on the Now card. */
export const isLoggableKind = (b: Block) =>
  b.kind === "task" || b.kind === "routine" || b.kind === "errand";

/* ---------- outcomes ---------- */

/** Skip reasons offered as chips (v4 REASONS). */
export const SKIP_REASONS = [
  "Out of time",
  "Too tired",
  "Didn't want to",
  "Plans changed",
  "Forgot",
] as const;

export const OUTCOME_STATUSES: readonly OutcomeStatus[] = [
  "done",
  "partial",
  "skipped",
  "didnt_work",
];
export const MAX_REASON = 200;

export const OUTCOME_LABEL: Record<OutcomeStatus, string> = {
  done: "Done",
  partial: "Partly done",
  skipped: "Skipped",
  didnt_work: "Didn't work",
};

const isStatus = (s: unknown): s is OutcomeStatus =>
  typeof s === "string" && (OUTCOME_STATUSES as readonly string[]).includes(s);

/** Outcomes from `days.outcomes`, keeping only well-formed entries with index keys. */
export function parseOutcomes(raw: unknown): Record<string, BlockOutcome> {
  const out: Record<string, BlockOutcome> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d+$/.test(k) || typeof v !== "object" || v === null) continue;
    const o = v as Record<string, unknown>;
    if (!isStatus(o.status)) continue;
    const entry: BlockOutcome = { status: o.status };
    if (typeof o.reason === "string" && o.reason.trim()) entry.reason = o.reason;
    if (typeof o.at === "string") entry.at = o.at;
    out[k] = entry;
  }
  return out;
}

export type OutcomeInput = { status: OutcomeStatus; reason?: string | null } | null;

export type OutcomeUpdate =
  { ok: true; outcomes: Record<string, BlockOutcome> } | { ok: false; error: string };

/**
 * Sets or clears (null) the outcome of block `index` (v4 setOutcome). The reason is trimmed to
 * one line; "Didn't work" needs one.
 */
export function setBlockOutcome(
  outcomes: Record<string, BlockOutcome>,
  index: number,
  blockCount: number,
  input: OutcomeInput,
  at: string,
): OutcomeUpdate {
  if (!Number.isInteger(index) || index < 0 || index >= blockCount)
    return { ok: false, error: "That block is not in today's plan anymore." };
  const next = { ...outcomes };
  const key = String(index);
  if (!input) {
    delete next[key];
    return { ok: true, outcomes: next };
  }
  const reason = (input.reason ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
  if (input.status === "didnt_work" && !reason)
    return { ok: false, error: "Say in a few words what happened." };
  next[key] = { status: input.status, ...(reason ? { reason } : {}), at };
  return { ok: true, outcomes: next };
}

/** Replan note for a "Didn't Work" stop, so the Director replans from that stop. */
export function didntWorkNote(block: Block, note: string, max = 300): string {
  const what = note.replace(/\s+/g, " ").trim();
  return `"${block.title}" (${fmt12(block.start)}) didn't work: ${what}. Replan the rest of the day from there.`.slice(
    0,
    max,
  );
}

/* ---------- didn't-work log (days.didnt_work) ---------- */

export const MAX_MISSES = 30;

/** Misses from `days.didnt_work`, keeping only well-formed ones. */
export function parseMisses(raw: unknown): MissedBlock[] {
  if (!Array.isArray(raw)) return [];
  const out: MissedBlock[] = [];
  for (const v of raw) {
    if (typeof v !== "object" || v === null) continue;
    const o = v as Record<string, unknown>;
    if (!isHHMM(o.start) || !isHHMM(o.end) || typeof o.title !== "string" || !o.title) continue;
    const kind = (BLOCK_KINDS as readonly string[]).includes(String(o.kind))
      ? (o.kind as BlockKind)
      : "task";
    const m: MissedBlock = {
      start: o.start,
      end: o.end,
      title: o.title.slice(0, 200),
      area: typeof o.area === "string" ? o.area : "other",
      kind,
      note: typeof o.note === "string" ? o.note.slice(0, MAX_REASON) : "",
    };
    if (typeof o.taskId === "string") m.taskId = o.taskId;
    if (typeof o.placeId === "string") m.placeId = o.placeId;
    if (typeof o.at === "string") m.at = o.at;
    out.push(m);
  }
  return out;
}

/**
 * Adds a "Didn't Work" block to the day's log. Marking the same block (title and start) again
 * replaces its note. Keeps the newest MAX_MISSES.
 */
export function recordMiss(
  misses: MissedBlock[],
  block: Block,
  note: string,
  at: string,
): MissedBlock[] {
  const clean = note.replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
  const m: MissedBlock = {
    start: block.start,
    end: block.end,
    title: block.title,
    area: block.area,
    kind: block.kind,
    ...(block.taskId ? { taskId: block.taskId } : {}),
    ...(block.placeId ? { placeId: block.placeId } : {}),
    note: clean,
    at,
  };
  const rest = misses.filter((x) => !(x.start === block.start && x.title === block.title));
  return [...rest, m].slice(-MAX_MISSES);
}

/** Drops the stored miss for a block (the user cleared or changed its outcome). */
export function forgetMiss(misses: MissedBlock[], block: Block): MissedBlock[] {
  return misses.filter((x) => !(x.start === block.start && x.title === block.title));
}
