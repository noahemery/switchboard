/**
 * Data export in v4's shapes, so a v4 import can
 * read a v5 export back. Pure: the server loads rows and passes them in as plain data.
 *
 * JSON: { exportedAt, schema: 4, profile, tasks, plans, days }
 *  - profile: { schema, name, settings: { wakeTime, bedtimeTarget, dayEnd, readingBook, rules,
 *    ...v5 extras }, resume: { [areaLabel]: { note, at } } }
 *  - tasks: v4 task docs ({ id, title, area, due, est, high, note, status, created, doneAt? })
 *  - plans: one doc per date, the latest version, with that day's outcomes (v4 kept them on the
 *    plan as `outcome` { [i]: { s, r, at } } and `done` { [i]: true })
 *  - days: one doc per date ({ id, wakeAt, bedAt, body, alarm, entries, energy, reflection,
 *    notes, experiment })
 *  - food (v5 only, left out when empty; v4 ignores it): { foods, meals, log }
 * CSV: v4's days CSV, same columns.
 */
import { dayStats } from "./history";
import { parseEntries, parseReflection, sleepHours, toDayRecord, type DayFields } from "./log";
import { parseOutcomes } from "./today";
import type { Area, BodyData, Plan, ReadingSetting, ResumeNote, Settings, YMD } from "./types";

export const EXPORT_SCHEMA = 4;

export interface ExportTaskRow {
  id: string;
  title: string;
  area: string | null;
  estimateMin: number | null;
  due: string | null;
  high: boolean;
  note: string | null;
  kind: string;
  doneAt: string | null;
  createdAt: string;
}

export interface ExportPlanRow {
  date: YMD;
  version: number;
  plan: Plan;
  model: string | null;
  createdAt: string;
}

export interface ExportDayRow extends DayFields {
  planNote?: string | null;
  /** The user's training or rest override for the day (T13). */
  training?: boolean | null;
}

/** The Food tab's data, as stored (v4 had none). */
export interface ExportFood {
  foods: Array<Record<string, unknown>>;
  meals: Array<Record<string, unknown>>;
  log: Array<Record<string, unknown>>;
}

export interface ExportInput {
  user: { name: string | null };
  settings:
    | (Settings & {
        nudges?: boolean;
        calendarIds?: string[];
        /** Food goals (T13). */
        nutrition?: unknown;
        mealNudges?: boolean;
      })
    | null;
  tasks: ExportTaskRow[];
  resumeNotes: ResumeNote[];
  /** Latest version per date. */
  plans: ExportPlanRow[];
  days: ExportDayRow[];
  food?: ExportFood;
}

export interface V4Outcome {
  s: string;
  r: string;
  at?: string;
}

export interface V4Export {
  exportedAt: string;
  schema: number;
  profile: {
    schema: number;
    name: string | null;
    settings: Record<string, unknown>;
    resume: Record<string, { note: string; at?: string }>;
  };
  tasks: Array<Record<string, unknown>>;
  plans: Array<Record<string, unknown>>;
  days: Array<Record<string, unknown>>;
  food?: ExportFood;
}

/** The label for an area key (v4 used labels everywhere), or the key when unknown. */
const labelOf = (key: string | null | undefined, areas: Area[]) =>
  key ? (areas.find((a) => a.key === key)?.label ?? key) : null;

/** Drops undefined and null values so docs only carry what was set (like v4's Firestore docs). */
function compact<T extends Record<string, unknown>>(o: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
}

function profileOf(input: ExportInput): V4Export["profile"] {
  const s = input.settings;
  const areas = s?.areas ?? [];
  const reading = (s?.reading ?? { kind: "off" }) as ReadingSetting;
  const settings: Record<string, unknown> = s
    ? {
        wakeTime: s.wake,
        bedtimeTarget: s.bedTarget,
        dayEnd: s.dayEnd,
        readingBook: reading.book ?? "",
        rules: s.rules,
        // v5 settings v4 did not have.
        tz: s.tz,
        drive: s.drive,
        areas,
        priorities: s.priorities,
        reading,
        ...(s.nudges !== undefined ? { nudges: s.nudges } : {}),
        ...(s.calendarIds !== undefined ? { calendarIds: s.calendarIds } : {}),
        ...(s.nutrition ? { nutrition: s.nutrition } : {}),
        ...(s.mealNudges !== undefined ? { mealNudges: s.mealNudges } : {}),
      }
    : {};
  const resume: V4Export["profile"]["resume"] = {};
  for (const n of input.resumeNotes) {
    resume[labelOf(n.area, areas)!] = { note: n.note, ...(n.updatedAt ? { at: n.updatedAt } : {}) };
  }
  return { schema: EXPORT_SCHEMA, name: input.user.name, settings, resume };
}

function taskDoc(t: ExportTaskRow, areas: Area[]): Record<string, unknown> {
  return {
    id: t.id,
    title: t.title,
    area: labelOf(t.area, areas) ?? "Inbox",
    due: t.due ?? "",
    est: t.estimateMin ?? 30,
    high: t.high,
    note: t.note ?? "",
    status: t.doneAt ? "done" : "open",
    created: t.createdAt,
    ...(t.doneAt ? { doneAt: t.doneAt } : {}),
    kind: t.kind,
  };
}

function v4Outcomes(raw: unknown): {
  outcome: Record<string, V4Outcome>;
  done: Record<string, true>;
} {
  const outcome: Record<string, V4Outcome> = {};
  const done: Record<string, true> = {};
  for (const [i, o] of Object.entries(parseOutcomes(raw))) {
    outcome[i] = { s: o.status, r: o.reason ?? "", ...(o.at ? { at: o.at } : {}) };
    if (o.status === "done") done[i] = true;
  }
  return { outcome, done };
}

function planDoc(p: ExportPlanRow, day: ExportDayRow | undefined): Record<string, unknown> {
  const { outcome, done } = v4Outcomes(day?.outcomes);
  return {
    id: p.date,
    date: p.date,
    generatedAt: p.createdAt,
    version: p.version,
    model: p.model,
    headline: p.plan.headline,
    top3: p.plan.top3,
    blocks: p.plan.blocks,
    headsUp: p.plan.headsUp,
    learned: p.plan.learned,
    verse: p.plan.reading,
    done,
    outcome,
  };
}

function dayDoc(d: ExportDayRow): Record<string, unknown> {
  const rec = toDayRecord(d.date, d, null);
  let body: BodyData | null = null;
  if (rec.body) {
    const { alarm: _alarm, ...rest } = rec.body;
    void _alarm;
    body = Object.keys(rest).length ? rest : null;
  }
  const entries = parseEntries(d.entries);
  const reflection = d.reflection ? parseReflection(d.reflection) : null;
  return {
    id: d.date,
    ...compact({
      wakeAt: rec.wakeAt,
      bedAt: rec.bedAt,
      body,
      alarm: rec.alarm,
      entries: entries.length ? entries : null,
      energy: rec.energy,
      reflection: reflection && Object.keys(reflection).length ? reflection : null,
      notes: rec.notes,
      experiment: rec.experiment,
      gate: d.gate,
      planNote: d.planNote,
      didntWork: rec.didntWork?.length ? rec.didntWork : null,
      training: d.training ?? null,
    }),
  };
}

/** The full export (v4 "Download All (JSON)"). */
export function buildJsonExport(input: ExportInput, exportedAt: string): V4Export {
  const areas = input.settings?.areas ?? [];
  const dayByDate = new Map(input.days.map((d) => [d.date, d]));
  const f = input.food;
  return {
    exportedAt,
    schema: EXPORT_SCHEMA,
    profile: profileOf(input),
    tasks: input.tasks.map((t) => taskDoc(t, areas)),
    plans: [...input.plans]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((p) => planDoc(p, dayByDate.get(p.date))),
    days: [...input.days].sort((a, b) => a.date.localeCompare(b.date)).map(dayDoc),
    ...(f && (f.foods.length || f.meals.length || f.log.length) ? { food: f } : {}),
  };
}

/** v4's CSV columns, in order. */
export const CSV_COLUMNS = [
  "date",
  "wake",
  "bed",
  "sleep_h",
  "biocharge",
  "rhr",
  "hrv",
  "steps",
  "snoozes",
  "energy",
  "planned",
  "done",
  "partial",
  "skipped",
  "unlogged",
  "pct_done",
  "notes",
  "experiment",
] as const;

/** v4 esc: quote values with a comma, quote, or newline; null and undefined are empty. */
export function csvCell(v: unknown): string {
  const t = v == null ? "" : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

/** One row per date that has a plan or a day record, oldest first (v4 "Download Days (CSV)"). */
export function buildDaysCsv(input: Pick<ExportInput, "plans" | "days">): string {
  const plans = new Map(input.plans.map((p) => [p.date, p]));
  const days = new Map(input.days.map((d) => [d.date, d]));
  const dates = [...new Set([...plans.keys(), ...days.keys()])].sort();
  const rows: unknown[][] = [[...CSV_COLUMNS]];
  for (const date of dates) {
    const rec = toDayRecord(date, days.get(date), plans.get(date)?.plan ?? null);
    const b = rec.body ?? {};
    const st = dayStats(rec);
    rows.push([
      date,
      rec.wakeAt,
      rec.bedAt,
      sleepHours(rec.body),
      b.charge,
      b.rhr,
      b.hrv,
      b.steps,
      rec.alarm?.snoozes,
      rec.energy,
      st.planned,
      st.done,
      st.partial,
      st.skipped,
      st.unlogged,
      st.pct,
      rec.notes,
      rec.experiment,
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}
