/**
 * Server functions behind the Log tab: today's log, unplanned activity, 14-day trends, patterns,
 * and the 7-day table. The math lives in src/core/log.ts and src/core/history.ts.
 */
import { bodyLine } from "@/core/body";
import { dayStats, scorecard } from "@/core/history";
import {
  addEntry,
  defaultEntryTimes,
  loggedItems,
  parseEntries,
  removeEntry,
  skippedItems,
  sleepHours,
  timeByArea,
  toDayRecord,
  trends,
  weekTable,
  type EntryInput,
  type LoggedItem,
  type StoredEntry,
  type TrendPoint,
  type WeekRow,
} from "@/core/log";
import { addDaysYmd, dayLabel, instantToLocal } from "@/core/time";
import type { Area, DayRecord, HHMM, YMD } from "@/core/types";
import type { Db } from "@/server/db/client";
import { getDaysInRange, updateDay } from "@/server/repos/days";
import { getLatestPlansInRange } from "@/server/repos/plans";
import { getSettings } from "@/server/repos/settings";

export const HISTORY_DAYS = 14;

/** The user's timezone, areas, and wake setting, plus "now" in that timezone. */
export async function userDay(db: Db, userId: string, now: Date) {
  const s = await getSettings(db, userId);
  const tz = s?.tz ?? "UTC";
  return {
    tz,
    areas: (s?.areas ?? []) as Area[],
    wake: s?.wake ?? "07:00",
    bedTarget: s?.bedTarget ?? "23:00",
    local: instantToLocal(now, tz),
  };
}

/** Day records (day row plus that date's latest plan) for every date in [from, to] with data. */
export async function loadDayRecords(
  db: Db,
  userId: string,
  from: YMD,
  to: YMD,
): Promise<Map<YMD, DayRecord>> {
  const [rows, plans] = await Promise.all([
    getDaysInRange(db, userId, from, to),
    getLatestPlansInRange(db, userId, from, to),
  ]);
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const dates = new Set([...byDate.keys(), ...plans.keys()]);
  const out = new Map<YMD, DayRecord>();
  for (const d of dates) out.set(d, toDayRecord(d, byDate.get(d), plans.get(d)?.plan ?? null));
  return out;
}

export interface LogData {
  date: YMD;
  label: string;
  areas: Area[];
  wakeAt: HHMM | null;
  pct: number | null;
  sleepH: number | null;
  bodyLine: string;
  items: LoggedItem[];
  skipped: Array<{ title: string; reason?: string }>;
  byArea: Array<{ area: string; min: number }>;
  entryDefaults: { start: HHMM; end: HHMM };
  trends: TrendPoint[];
  patterns: string[];
  /** Days of history behind the patterns; 0 means there is nothing to read yet. */
  patternDays: number;
  week: WeekRow[];
}

export async function loadLog(db: Db, userId: string, now: Date): Promise<LogData> {
  const { areas, local } = await userDay(db, userId, now);
  const records = await loadDayRecords(
    db,
    userId,
    addDaysYmd(local.date, -HISTORY_DAYS),
    local.date,
  );
  const today = records.get(local.date) ?? toDayRecord(local.date, undefined, null);
  // Most recent first, yesterday at index 0 (the shape scorecard expects).
  const history = [...records.values()]
    .filter((r) => r.date < local.date)
    .sort((a, b) => b.date.localeCompare(a.date));
  const card = scorecard(history);
  return {
    date: local.date,
    label: dayLabel(local.date),
    areas,
    wakeAt: today.wakeAt ?? null,
    pct: dayStats(today).pct,
    sleepH: sleepHours(today.body),
    bodyLine: bodyLine(today.body ?? null),
    items: loggedItems(today),
    skipped: skippedItems(today),
    byArea: timeByArea(today),
    entryDefaults: defaultEntryTimes(local.time),
    trends: trends(history, local.date, HISTORY_DAYS),
    patterns: card.lines,
    patternDays: card.days,
    week: weekTable(history, local.date),
  };
}

export type LogResult = { ok: true } | { ok: false; error: string };

/** Logs unplanned activity on today's record. */
export async function logUnplanned(
  db: Db,
  userId: string,
  input: EntryInput,
  now: Date,
): Promise<LogResult> {
  const { areas, local } = await userDay(db, userId, now);
  return updateDay<LogResult>(db, userId, local.date, (row) => {
    const r = addEntry(parseEntries(row.entries), input, areas, {
      time: local.time,
      iso: now.toISOString(),
    });
    return r.ok
      ? { patch: { entries: r.entries }, result: { ok: true } }
      : { patch: null, result: r };
  });
}

/** Removes one of today's unplanned entries by its index. */
export async function removeUnplanned(
  db: Db,
  userId: string,
  index: number,
  now: Date,
): Promise<LogResult> {
  const { local } = await userDay(db, userId, now);
  return updateDay<LogResult>(db, userId, local.date, (row) => {
    const next: StoredEntry[] | null = removeEntry(parseEntries(row.entries), index);
    return next
      ? { patch: { entries: next }, result: { ok: true } }
      : { patch: null, result: { ok: false, error: "That entry is already gone." } };
  });
}
