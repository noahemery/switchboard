/**
 * v4 import: maps a v4 JSON export (schema 4, from v4's "Download All (JSON)", or a v5 export,
 * which keeps v4's keys) into v5 rows. Pure: the server writes the result.
 *
 * v4 shapes:
 *  - profile: { settings: { wakeTime, bedtimeTarget, dayEnd, readingBook, rules }, resume:
 *    { [areaLabel]: { note, at } }, lastVerseRef, shutdownNote: { for, text } }
 *  - tasks: [{ id, title, area (label), due, est, high, note, status, created, doneAt }]
 *  - plans: [{ id: date, headline, top3, blocks, headsUp, learned, verse, outcome: { [i]: { s,
 *    r, at } }, done: { [i]: true } }]
 *  - days: [{ id: date, wakeAt, bedAt, body, alarm, entries, energy, reflection, notes,
 *    experiment }]
 */
import { mergeBody } from "./body";
import { buildAreas } from "./onboarding";
import { remapOutcomes } from "./replan";
import { DATE_RE, isHHMM } from "./time";
import { parseOutcomes } from "./today";
import type {
  AlarmData,
  Area,
  BlockOutcome,
  BodyData,
  DirectorContext,
  DriveLevel,
  HHMM,
  Plan,
  ReadingSetting,
  Task,
  YMD,
} from "./types";
import { validatePlan } from "./validate";

export const MAX_IMPORT_BYTES = 5_000_000;
const MAX_TASKS = 2000;
const MAX_DAYS = 800;

export interface ImportTask {
  /** The id in the export, so plan blocks can be pointed at the new row. */
  sourceId: string | null;
  title: string;
  area: string | null;
  estimateMin: number | null;
  due: YMD | null;
  high: boolean;
  note: string | null;
  kind: "errand" | "work" | "personal";
  doneAt: string | null;
  createdAt: string | null;
}

export interface ImportPlan {
  date: YMD;
  /** The plan as exported (not validated yet; the server validates after task ids map). */
  raw: Record<string, unknown>;
  outcomes: Record<string, BlockOutcome>;
}

export interface ImportDay {
  date: YMD;
  gate: Record<string, unknown> | null;
  body: BodyData | null;
  energy: number | null;
  bedtime: HHMM | null;
  reflection: Record<string, string> | null;
  notes: string | null;
  experiment: string | null;
  entries: unknown[] | null;
  planNote: string | null;
  didntWork: unknown[] | null;
}

export interface ImportData {
  name: string | null;
  settings: {
    tz: string | null;
    wake: HHMM | null;
    bedTarget: HHMM | null;
    dayEnd: HHMM | null;
    drive: DriveLevel | null;
    rules: string[];
    priorities: string[];
    reading: ReadingSetting | null;
  };
  /** Areas the export uses (its own list, or labels from tasks, notes, and plans). */
  areas: Area[];
  tasks: ImportTask[];
  resumeNotes: Array<{ area: string; note: string; updatedAt: string | null }>;
  plans: ImportPlan[];
  days: ImportDay[];
}

export type ImportParse = { ok: true; data: ImportData } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
const strOrNull = (v: unknown, n: number) => {
  const s = str(v, n).trim();
  return s ? s : null;
};
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v)
    ? v
    : typeof v === "string" && v.trim() && Number.isFinite(Number(v))
      ? Number(v)
      : null;
const hm = (v: unknown): HHMM | null => (isHHMM(v) ? v : null);
const ymd = (v: unknown): YMD | null => (typeof v === "string" && DATE_RE.test(v) ? v : null);
const iso = (v: unknown): string | null =>
  typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;

/** v4 used "Inbox" as the catch-all; v5 puts those tasks in the first area. */
const INBOX = "inbox";

/** Area key for a v4 label (or a v5 key), via the import's area list. */
function areaFor(label: unknown, areas: Area[]): string | null {
  const l = str(label, 80).trim().toLowerCase();
  if (!l || l === INBOX) return null;
  return areas.find((a) => a.key === l || a.label.toLowerCase() === l)?.key ?? null;
}

function readingOf(
  st: Record<string, unknown>,
  profile: Record<string, unknown>,
): ReadingSetting | null {
  if (isObj(st.reading) && ["off", "bible", "quote"].includes(String(st.reading.kind)))
    return st.reading as unknown as ReadingSetting;
  const book = strOrNull(st.readingBook, 60);
  if (!book) return null;
  const lastRef = strOrNull(profile.lastVerseRef, 80);
  return { kind: "bible", book, ...(lastRef ? { lastRef } : {}) };
}

/** v4 outcome { [i]: { s, r, at } } plus done { [i]: true } -> v5 outcomes. */
function outcomesOf(p: Record<string, unknown>): Record<string, BlockOutcome> {
  const raw: Record<string, unknown> = {};
  if (isObj(p.done))
    for (const [i, v] of Object.entries(p.done)) if (v) raw[i] = { status: "done" };
  if (isObj(p.outcome))
    for (const [i, v] of Object.entries(p.outcome)) {
      if (!isObj(v)) continue;
      const s = v.s ?? v.status;
      raw[i] = { status: s, reason: v.r ?? v.reason, at: v.at };
    }
  return parseOutcomes(raw);
}

function bodyOf(d: Record<string, unknown>): BodyData | null {
  const incoming: BodyData = {};
  const b = isObj(d.body) ? d.body : {};
  const n = (k: string) => num(b[k]);
  if (n("sleepMin") !== null) incoming.sleepMin = Math.round(n("sleepMin")!);
  if (hm(b.bed)) incoming.bed = b.bed as HHMM;
  if (hm(b.wake)) incoming.wake = b.wake as HHMM;
  for (const k of ["steps", "rhr", "hrv", "charge"] as const) {
    const v = n(k);
    if (v !== null) incoming[k] = Math.round(v);
  }
  const a = isObj(d.alarm) ? d.alarm : isObj(b.alarm) ? b.alarm : null;
  if (a) {
    const alarm: AlarmData = {};
    if (hm(a.rang)) alarm.rang = a.rang as HHMM;
    if (hm(a.up)) alarm.up = a.up as HHMM;
    if (typeof a.mission === "string" && a.mission) alarm.mission = a.mission.slice(0, 30);
    for (const k of ["reps", "snoozes", "sec"] as const) {
      const v = num(a[k]);
      if (v !== null) alarm[k] = Math.round(v);
    }
    if (Object.keys(alarm).length) incoming.alarm = alarm;
  }
  const { body } = mergeBody(null, incoming);
  return Object.keys(body).length ? body : null;
}

/** Parses an export. Rejects anything that is not a schema 4 Switchboard export. */
export function parseV4Export(raw: unknown): ImportParse {
  if (!isObj(raw)) return { ok: false, error: "That file is not a Switchboard export." };
  if (raw.schema !== 4)
    return { ok: false, error: "Only Switchboard v4 exports (schema 4) can be imported." };
  const profile = isObj(raw.profile) ? raw.profile : {};
  const st = isObj(profile.settings) ? profile.settings : {};
  const tasksIn = (Array.isArray(raw.tasks) ? raw.tasks : []).filter(isObj).slice(0, MAX_TASKS);
  const plansIn = (Array.isArray(raw.plans) ? raw.plans : []).filter(isObj).slice(0, MAX_DAYS);
  const daysIn = (Array.isArray(raw.days) ? raw.days : []).filter(isObj).slice(0, MAX_DAYS);
  const resume = isObj(profile.resume) ? profile.resume : {};

  // Areas: a v5 export lists them; for v4, collect the labels the data uses, in first-seen order.
  let areas: Area[];
  if (Array.isArray(st.areas) && st.areas.every((a) => isObj(a) && typeof a.label === "string")) {
    areas = buildAreas((st.areas as Array<{ label: string }>).map((a) => a.label));
    // Keep v5 keys when they were given.
    areas = areas.map((a, i) => {
      const k = (st.areas as Array<{ key?: unknown }>)[i]?.key;
      return typeof k === "string" && /^[\w-]{1,32}$/.test(k) ? { ...a, key: k } : a;
    });
  } else {
    const labels: string[] = [];
    const add = (l: unknown) => {
      const s = str(l, 40).trim();
      if (
        s &&
        s.toLowerCase() !== INBOX &&
        !labels.some((x) => x.toLowerCase() === s.toLowerCase())
      )
        labels.push(s);
    };
    tasksIn.forEach((t) => add(t.area));
    Object.keys(resume).forEach(add);
    areas = buildAreas(labels);
  }

  const tasks: ImportTask[] = [];
  for (const t of tasksIn) {
    const title = str(t.title, 200).replace(/\s+/g, " ").trim();
    if (!title) continue;
    const est = num(t.est ?? t.estimateMin);
    const done = t.status === "done" || !!t.doneAt;
    tasks.push({
      sourceId: typeof t.id === "string" ? t.id : null,
      title,
      area: areaFor(t.area, areas),
      estimateMin: est !== null && est >= 1 && est <= 1440 ? Math.round(est) : null,
      due: ymd(t.due),
      high: t.high === true,
      note: strOrNull(t.note, 500),
      kind: t.kind === "errand" || t.kind === "work" ? t.kind : "personal",
      doneAt: done ? (iso(t.doneAt) ?? iso(t.created) ?? new Date(0).toISOString()) : null,
      createdAt: iso(t.created),
    });
  }

  const resumeNotes: ImportData["resumeNotes"] = [];
  for (const [label, v] of Object.entries(resume)) {
    const area = areaFor(label, areas);
    const note = isObj(v) ? str(v.note, 2000).trim() : "";
    if (area && note) resumeNotes.push({ area, note, updatedAt: isObj(v) ? iso(v.at) : null });
  }

  const plans: ImportPlan[] = [];
  for (const p of plansIn) {
    const date = ymd(p.id ?? p.date);
    if (!date || !Array.isArray(p.blocks)) continue;
    plans.push({ date, raw: p, outcomes: outcomesOf(p) });
  }

  const shutdown = isObj(profile.shutdownNote) ? profile.shutdownNote : null;
  const shutdownFor = shutdown ? ymd(shutdown.for) : null;
  const days: ImportDay[] = [];
  const seen = new Set<string>();
  for (const d of daysIn) {
    const date = ymd(d.id ?? d.date);
    if (!date || seen.has(date)) continue;
    seen.add(date);
    const body = bodyOf(d);
    const wakeAt = hm(d.wakeAt);
    const gate = isObj(d.gate)
      ? d.gate
      : wakeAt
        ? { checks: [wakeAt, wakeAt], body: body ? "saved" : "skipped", doneAt: wakeAt }
        : null;
    const energy = num(d.energy);
    const reflection = isObj(d.reflection)
      ? Object.fromEntries(
          Object.entries(d.reflection)
            .filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1].trim())
            .map(([q, a]) => [q.slice(0, 300), a.slice(0, 2000)]),
        )
      : null;
    days.push({
      date,
      gate,
      body,
      energy: energy !== null && energy >= 1 && energy <= 5 ? Math.round(energy) : null,
      bedtime: hm(d.bedAt ?? d.bedtime),
      reflection: reflection && Object.keys(reflection).length ? reflection : null,
      notes: strOrNull(d.notes, 2000),
      experiment: strOrNull(d.experiment, 200),
      entries: Array.isArray(d.entries) ? d.entries.slice(0, 50) : null,
      planNote:
        strOrNull(d.planNote, 400) ??
        (shutdownFor === date ? strOrNull(shutdown!.text, 400) : null),
      didntWork: Array.isArray(d.didntWork) ? d.didntWork.slice(0, 30) : null,
    });
  }
  if (shutdownFor && !seen.has(shutdownFor) && strOrNull(shutdown!.text, 400))
    days.push({
      date: shutdownFor,
      gate: null,
      body: null,
      energy: null,
      bedtime: null,
      reflection: null,
      notes: null,
      experiment: null,
      entries: null,
      planNote: strOrNull(shutdown!.text, 400),
      didntWork: null,
    });

  const drive = ["steady", "ambitious", "all_out"].includes(String(st.drive))
    ? (st.drive as DriveLevel)
    : null;
  const list = (v: unknown, n: number) =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === "string" && !!x.trim())
          .map((x) => x.trim().slice(0, n))
          .slice(0, 50)
      : [];
  return {
    ok: true,
    data: {
      name: strOrNull(profile.name, 100),
      settings: {
        tz: typeof st.tz === "string" ? st.tz : null,
        wake: hm(st.wakeTime ?? st.wake),
        bedTarget: hm(st.bedtimeTarget ?? st.bedTarget),
        dayEnd: hm(st.dayEnd),
        drive,
        rules: list(st.rules, 1000),
        priorities: list(st.priorities, 300),
        reading: readingOf(st, profile),
      },
      areas,
      tasks,
      resumeNotes,
      plans,
      days,
    },
  };
}

export type ImportedPlan =
  | { ok: true; plan: Plan; outcomes: Record<string, BlockOutcome>; repairs: string[] }
  | { ok: false; errors: string[] };

/**
 * Runs an exported plan through validatePlan (every saved plan must pass it), with task ids
 * already pointed at the new rows and the window opened to the whole day so past plans are not
 * clipped. Outcomes follow their blocks by title and start when repairs move or drop blocks.
 */
export function validateImportedPlan(
  p: ImportPlan,
  taskIdMap: Map<string, string>,
  base: { tz: string; areas: Area[]; tasks: Task[] },
): ImportedPlan {
  const blocks = (p.raw.blocks as unknown[]).map((b) =>
    isObj(b)
      ? { ...b, taskId: typeof b.taskId === "string" ? (taskIdMap.get(b.taskId) ?? null) : null }
      : b,
  );
  const ctx: DirectorContext = {
    date: p.date,
    user: { name: "" },
    settings: {
      tz: base.tz,
      wake: "00:00",
      dayEnd: "23:59",
      bedTarget: "23:59",
      drive: "steady",
      areas: base.areas,
      rules: [],
      priorities: [],
      // Keep the day's verse or reading as it was.
      reading: { kind: "quote" },
    },
    events: [],
    upcoming: [],
    tasks: base.tasks,
    resumeNotes: [],
    history: [],
  };
  const r = validatePlan({ ...p.raw, blocks }, ctx);
  if (!r.ok) return r;
  const before = blocks.filter(isObj).map((b) => ({
    start: String(b.start ?? ""),
    end: String(b.end ?? ""),
    title: String(b.title ?? "").slice(0, 120),
    area: "",
    kind: "task" as const,
    taskId: null,
    reason: "",
  }));
  return {
    ok: true,
    plan: r.plan,
    outcomes: remapOutcomes(before, r.plan.blocks, p.outcomes),
    repairs: r.repairs,
  };
}
