/**
 * Log and Shutdown logic, ported from v4 LogView, LogEntryForm, Bars, the 7-day table,
 * reflectionQs, and ShutdownView. Pure: callers pass plain day records.
 */
import { dayStats, loggedBlocks, outcomeOf } from "./history";
import { isLoggableKind, parseMisses } from "./today";
import { addDaysYmd, clockMinutes, hhmm, isHHMM, TIME_RE, shortDay } from "./time";
import type {
  Area,
  BlockOutcome,
  BodyData,
  DayRecord,
  HHMM,
  Plan,
  UnplannedEntry,
  YMD,
} from "./types";

const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);
const oneLine = (v: unknown, n: number) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

/** Hours of sleep to one decimal (v4 sleepH). */
export const sleepHours = (b: BodyData | null | undefined): number | null =>
  b?.sleepMin ? Math.round(b.sleepMin / 6) / 10 : null;

/**
 * When the user got up: the first morning gate check-in (v4 set wakeAt there), else the alarm's
 * mission time, else the wake time from body data.
 */
export function wakeAtOf(gate: unknown, body: BodyData | null | undefined): HHMM | null {
  const checks = (gate as { checks?: unknown } | null)?.checks;
  const first = Array.isArray(checks) ? checks[0] : undefined;
  if (isHHMM(first)) return first;
  if (isHHMM(body?.alarm?.up)) return body.alarm.up;
  if (isHHMM(body?.wake)) return body.wake;
  return null;
}

/* ---------- unplanned activity (v4 day.entries) ---------- */

export const MAX_ENTRIES = 50;
export const MAX_ENTRY_TITLE = 200;

export interface StoredEntry extends UnplannedEntry {
  /** ISO instant it was logged. */
  at?: string;
}

/** Entries from `days.entries`, keeping only well-formed ones. */
export function parseEntries(raw: unknown): StoredEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredEntry[] = [];
  for (const v of raw) {
    if (typeof v !== "object" || v === null) continue;
    const o = v as Record<string, unknown>;
    const title = oneLine(o.title, MAX_ENTRY_TITLE);
    if (!title || !isHHMM(o.start) || !isHHMM(o.end)) continue;
    const e: StoredEntry = { title, start: o.start, end: o.end };
    if (typeof o.area === "string" && o.area) e.area = o.area;
    if (typeof o.at === "string") e.at = o.at;
    out.push(e);
  }
  return out;
}

export interface EntryInput {
  title: string;
  area?: string | null;
  start?: string | null;
  end?: string | null;
}

export type EntryResult = { ok: true; entries: StoredEntry[] } | { ok: false; error: string };

/**
 * Appends an unplanned entry (v4 LogEntryForm submit): title required, area must be one of the
 * user's areas (else the first), times swapped when end is before start, a missing time falls
 * back to the other one or to now.
 */
export function addEntry(
  entries: StoredEntry[],
  input: EntryInput,
  areas: Area[],
  now: { time: HHMM; iso: string },
): EntryResult {
  const title = oneLine(input.title, MAX_ENTRY_TITLE);
  if (!title) return { ok: false, error: "Say what you did." };
  if (entries.length >= MAX_ENTRIES)
    return { ok: false, error: `A day holds up to ${MAX_ENTRIES} entries.` };
  let a = isHHMM(input.start) ? input.start : null;
  let b = isHHMM(input.end) ? input.end : null;
  if (a && b && b < a) [a, b] = [b, a];
  const start = a ?? b ?? now.time;
  const end = b ?? a ?? now.time;
  const area = input.area && areas.some((x) => x.key === input.area) ? input.area : areas[0]?.key;
  const e: StoredEntry = { title, start, end, at: now.iso };
  if (area) e.area = area;
  return { ok: true, entries: [...entries, e] };
}

export function removeEntry(entries: StoredEntry[], index: number): StoredEntry[] | null {
  if (!Number.isInteger(index) || index < 0 || index >= entries.length) return null;
  return entries.filter((_, i) => i !== index);
}

/** Default From/To for the log form: the last half hour, ending at now rounded down to 15. */
export function defaultEntryTimes(now: HHMM): { start: HHMM; end: HHMM } {
  const m = clockMinutes(now);
  const end = Math.floor(m / 15) * 15;
  return { start: hhmm(Math.max(0, end - 30)), end: hhmm(end) };
}

/* ---------- day records ---------- */

/** The columns of a `days` row this module reads, as plain data. */
export interface DayFields {
  date: YMD;
  gate?: unknown;
  body?: unknown;
  outcomes?: unknown;
  reflection?: unknown;
  energy?: number | null;
  bedtime?: string | null;
  notes?: string | null;
  experiment?: string | null;
  entries?: unknown;
  didntWork?: unknown;
}

const asOutcomes = (raw: unknown) =>
  raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, BlockOutcome>)
    : null;

/** Reflection answers keyed by question, strings only. */
export function parseReflection(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(
      (e): e is [string, string] => typeof e[1] === "string",
    ),
  );
}

/** A day row plus that date's latest plan as the DayRecord history functions read. */
export function toDayRecord(date: YMD, row: DayFields | undefined, plan: Plan | null): DayRecord {
  const body = (row?.body ?? null) as BodyData | null;
  return {
    date,
    plan,
    outcomes: asOutcomes(row?.outcomes),
    wakeAt: wakeAtOf(row?.gate, body),
    bedAt: row?.bedtime ?? null,
    energy: row?.energy ?? null,
    body,
    alarm: body?.alarm ?? null,
    entries: parseEntries(row?.entries),
    didntWork: parseMisses(row?.didntWork),
    reflection: row?.reflection ? parseReflection(row.reflection) : null,
    notes: row?.notes ?? null,
    experiment: row?.experiment ?? null,
  };
}

/* ---------- Log tab ---------- */

export interface LoggedItem {
  start: HHMM;
  end: HHMM;
  title: string;
  area?: string;
  tag: "wake" | "done" | "partial" | "unplanned";
  /** Index into the day's entries, for unplanned items (to remove). */
  entry?: number;
}

/** "What You Actually Did Today": wake-up, logged plan blocks that happened, and entries. */
export function loggedItems(day: DayRecord): LoggedItem[] {
  const items: LoggedItem[] = [];
  if (day.wakeAt) items.push({ start: day.wakeAt, end: day.wakeAt, title: "Woke up", tag: "wake" });
  (day.plan?.blocks ?? []).forEach((b, i) => {
    const o = day.outcomes?.[String(i)];
    if (o && (o.status === "done" || o.status === "partial"))
      items.push({ start: b.start, end: b.end, title: b.title, area: b.area, tag: o.status });
  });
  (day.entries ?? []).forEach((e, j) =>
    items.push({
      start: e.start,
      end: e.end,
      title: e.title,
      area: e.area,
      tag: "unplanned",
      entry: j,
    }),
  );
  return items.sort((a, b) => a.start.localeCompare(b.start));
}

/** Skipped and didn't-work blocks with their reasons. */
export function skippedItems(day: DayRecord): Array<{ title: string; reason?: string }> {
  return loggedBlocks(day).flatMap(({ block: b, outcome: o }) =>
    o && (o.status === "skipped" || o.status === "didnt_work")
      ? [{ title: b.title, ...(o.reason ? { reason: o.reason } : {}) }]
      : [],
  );
}

/** Minutes per area (done blocks, half of partial ones, and unplanned entries), largest first. */
export function timeByArea(day: DayRecord): Array<{ area: string; min: number }> {
  return Object.entries(dayStats(day).byArea)
    .filter(([, a]) => a.min > 0)
    .map(([area, a]) => ({ area, min: a.min }))
    .sort((a, b) => b.min - a.min);
}

const NARROW = ["S", "M", "T", "W", "T", "F", "S"];
const narrowDay = (date: YMD) => NARROW[new Date(`${date}T12:00:00Z`).getUTCDay()]!;

export interface TrendPoint {
  date: YMD;
  /** One-letter weekday (v4 Bars label). */
  label: string;
  sleepH: number | null;
  pct: number | null;
}

/**
 * The 14 days before `today`, oldest first (v4 "Trends, Last 14 Days"): hours slept and the
 * share of the logged plan that got done. Days with nothing are null.
 */
export function trends(history: DayRecord[], today: YMD, n = 14): TrendPoint[] {
  const byDate = new Map(history.map((h) => [h.date, h]));
  const out: TrendPoint[] = [];
  for (let i = n; i >= 1; i--) {
    const date = addDaysYmd(today, -i);
    const h = byDate.get(date);
    out.push({
      date,
      label: narrowDay(date),
      sleepH: h?.body?.sleepMin ? h.body.sleepMin / 60 : null,
      pct: h ? dayStats(h).pct : null,
    });
  }
  return out;
}

export interface WeekRow {
  date: YMD;
  /** "Tue 10/6" */
  day: string;
  wake: HHMM | null;
  bed: HHMM | null;
  sleepH: number | null;
  energy: number | null;
  pct: number | null;
}

/** The 7 days before `today`, most recent first (v4 "Last 7 Days" table). */
export function weekTable(history: DayRecord[], today: YMD, n = 7): WeekRow[] {
  const byDate = new Map(history.map((h) => [h.date, h]));
  const rows: WeekRow[] = [];
  for (let i = 1; i <= n; i++) {
    const date = addDaysYmd(today, -i);
    const h = byDate.get(date);
    rows.push({
      date,
      day: shortDay(date),
      wake: h?.wakeAt && TIME_RE.test(h.wakeAt) ? h.wakeAt : null,
      bed: h?.bedAt && TIME_RE.test(h.bedAt) ? h.bedAt : null,
      sleepH: sleepHours(h?.body),
      energy: h?.energy || null,
      pct: h ? dayStats(h).pct : null,
    });
  }
  return rows;
}

/* ---------- Shutdown ---------- */

export const WHAT_WENT_WELL = "What went well today?";
export const LATE_WAKE_QUESTION = "How did waking up go this morning? What got in the way?";
const MAX_QUESTIONS = 4;

/**
 * Reflection questions for a day (v4 reflectionQs): yesterday's experiment, a late wake-up
 * (30+ minutes after the wake setting), up to the question limit of skipped blocks, and what
 * went well. v4's gym question is generalized to the wake-up part only.
 */
export function reflectionQuestions(
  day: DayRecord,
  yesterday: DayRecord | null | undefined,
  wakeSetting: HHMM,
): string[] {
  const qs: string[] = [];
  if (yesterday?.experiment?.trim())
    qs.push(
      `Yesterday you planned to try: "${yesterday.experiment.trim()}". Did it work, and what would you change?`,
    );
  if (
    day.wakeAt &&
    isHHMM(day.wakeAt) &&
    isHHMM(wakeSetting) &&
    clockMinutes(day.wakeAt) > clockMinutes(wakeSetting) + 30
  )
    qs.push(LATE_WAKE_QUESTION);
  loggedBlocks(day).forEach(({ block: b, outcome: o }) => {
    if (o && (o.status === "skipped" || o.status === "didnt_work") && qs.length < MAX_QUESTIONS)
      qs.push(`What got in the way of "${b.title}"?`);
  });
  qs.push(WHAT_WENT_WELL);
  return qs;
}

/** Questions to show: today's, then any earlier answered ones that no longer come up. */
export function questionsToShow(questions: string[], answers: Record<string, string>): string[] {
  const extra = Object.entries(answers)
    .filter(([q, a]) => a.trim() && !questions.includes(q))
    .map(([q]) => q);
  return [...questions, ...extra];
}

/** Blocks on the plan that count toward stats and are not logged yet (v4 shutdown "left"). */
export function unloggedCount(day: DayRecord): number {
  return dayStats(day).unlogged;
}

export interface UnloggedBlock {
  /** Index on the day's plan, as outcome updates expect. */
  index: number;
  title: string;
  start: HHMM;
  end: HHMM;
  area: string;
}

/**
 * The plan's task, routine, and errand blocks with no outcome yet, in plan order: the same
 * blocks unloggedCount counts, so Shutdown can log them in place.
 */
export function unloggedBlocks(day: DayRecord): UnloggedBlock[] {
  return (day.plan?.blocks ?? []).flatMap((b, index) =>
    isLoggableKind(b) && !outcomeOf(day, index)
      ? [{ index, title: b.title, start: b.start, end: b.end, area: b.area }]
      : [],
  );
}

export const MAX_REFLECTION = 2000;
export const MAX_NOTES = 2000;
export const MAX_EXPERIMENT = 200;
export const MAX_PLAN_NOTE = 400;

export interface ShutdownInput {
  energy?: number | null;
  bedtime?: string | null;
  reflection?: Record<string, string>;
  notes?: string | null;
  experiment?: string | null;
  /** Note for the Director about tomorrow (v4 shutdownNote). */
  planNote?: string | null;
}

export interface ShutdownPatch {
  energy: number | null;
  bedtime: HHMM | null;
  reflection: Record<string, string>;
  notes: string | null;
  experiment: string | null;
  planNote: string | null;
}

const orNull = (s: string) => (s ? s : null);

/**
 * Cleans a shutdown form: energy is a whole number 1 to 5, bedtime "HH:mm", answers are merged
 * over the saved ones (an emptied answer is removed), text is trimmed to its limit.
 */
export function normalizeShutdown(
  input: ShutdownInput,
  saved: Record<string, string>,
): ShutdownPatch {
  const e = input.energy;
  const energy = typeof e === "number" && Number.isInteger(e) && e >= 1 && e <= 5 ? e : null;
  const reflection: Record<string, string> = { ...saved };
  for (const [q, a] of Object.entries(input.reflection ?? {})) {
    const key = str(q, 300);
    const v = str(a, MAX_REFLECTION).trim();
    if (v) reflection[key] = v;
    else delete reflection[key];
  }
  return {
    energy,
    bedtime: isHHMM(input.bedtime) ? input.bedtime : null,
    reflection,
    notes: orNull(str(input.notes, MAX_NOTES).trim()),
    experiment: orNull(oneLine(input.experiment, MAX_EXPERIMENT)),
    planNote: orNull(str(input.planNote, MAX_PLAN_NOTE).trim()),
  };
}
