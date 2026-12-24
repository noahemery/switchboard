/**
 * Task and resume note input rules. Pure: used by the server before anything is saved.
 * Ported from v4 addTask / TaskSheet (title up to 200 chars, note up to 500, area fallback),
 * generalized so areas come from the user's settings.
 */
import { DATE_RE } from "./time";
import type { Area, YMD } from "./types";

export const TASK_LIMITS = {
  title: 200,
  note: 500,
  /** Longest single task estimate, in minutes (one full day). */
  estimateMin: 24 * 60,
  resumeNote: 2000,
} as const;

/** Estimate choices offered in the edit sheet (same as v4). */
export const ESTIMATE_CHOICES = [15, 30, 45, 60, 90, 120, 180, 240, 300] as const;

/** Raw task fields as they arrive from a form or API call. */
export interface TaskInput {
  title?: unknown;
  area?: unknown;
  estimateMin?: unknown;
  due?: unknown;
  high?: unknown;
  note?: unknown;
}

/** Task fields ready to save. `area` is null only when the user has no areas. */
export interface TaskFields {
  title: string;
  area: string | null;
  estimateMin: number | null;
  due: YMD | null;
  high: boolean;
  note: string | null;
}

export type TaskFieldsResult = { ok: true; value: TaskFields } | { ok: false; errors: string[] };

const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim());

/** A real calendar date in "yyyy-MM-dd" form. */
export function isYmd(v: unknown): v is YMD {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * The area key to save: `area` when it is one of the user's areas, else the first area,
 * else null (the Director treats a missing area as "other").
 */
export function resolveArea(area: unknown, areas: Area[]): string | null {
  if (typeof area === "string") {
    const key = area.trim();
    if (areas.some((a) => a.key === key)) return key;
  }
  return areas[0]?.key ?? null;
}

/** Validates and normalizes task fields. An unknown area falls back instead of failing. */
export function normalizeTaskInput(input: TaskInput, areas: Area[]): TaskFieldsResult {
  const errors: string[] = [];

  const title = typeof input.title === "string" ? input.title.trim().replace(/\s+/g, " ") : "";
  if (!title) errors.push("Give the task a title.");

  let estimateMin: number | null = null;
  if (!blank(input.estimateMin)) {
    const n =
      typeof input.estimateMin === "string" ? Number(input.estimateMin.trim()) : input.estimateMin;
    if (typeof n !== "number" || !Number.isInteger(n) || n <= 0)
      errors.push("Estimate must be a whole number of minutes above 0.");
    else if (n > TASK_LIMITS.estimateMin) errors.push("Estimate must be 24 hours or less.");
    else estimateMin = n;
  }

  let due: YMD | null = null;
  if (!blank(input.due)) {
    const d = typeof input.due === "string" ? input.due.trim() : input.due;
    if (!isYmd(d)) errors.push("Due date must be a real date like 2026-10-05.");
    else due = d;
  }

  const high = input.high === true || input.high === "true" || input.high === "on";
  const note =
    typeof input.note === "string" && input.note.trim()
      ? input.note.trim().slice(0, TASK_LIMITS.note)
      : null;

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title: title.slice(0, TASK_LIMITS.title),
      area: resolveArea(input.area, areas),
      estimateMin,
      due,
      high,
      note,
    },
  };
}

/** Area for a quick capture: the current filter when it is a real area, else the first area. */
export function captureArea(filter: string | null | undefined, areas: Area[]): string | null {
  return resolveArea(filter, areas);
}

/** Trims a resume note to its limit. An empty note is allowed (clears it). */
export function normalizeResumeNote(note: unknown): string {
  return typeof note === "string" ? note.trim().slice(0, TASK_LIMITS.resumeNote) : "";
}

/** "15 min", "1 hr", "1.5 hr" (v4 estimate labels). */
export function estimateLabel(min: number): string {
  return min < 60 ? `${min} min` : `${min / 60} hr`;
}

/** Second line of a task row: "60 min, due Oct 5", plus whether it is overdue on `today`. */
export function taskMeta(
  t: { estimateMin?: number | null; due?: YMD | null; done?: boolean },
  today: YMD,
): { meta: string; late: boolean } {
  const parts: string[] = [];
  if (t.estimateMin) parts.push(`${t.estimateMin} min`);
  if (t.due && isYmd(t.due)) {
    const [y, m, d] = t.due.split("-").map(Number) as [number, number, number];
    const label = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    parts.push(`due ${label}`);
  }
  return { meta: parts.join(", "), late: Boolean(!t.done && t.due && t.due < today) };
}

/**
 * Open tasks in v4 order: grouped by area in the user's area order (unknown areas last),
 * then by due date (none last), then high priority first.
 */
export function groupTasksByArea<
  T extends { area: string | null; due?: YMD | null; high?: boolean },
>(tasks: T[], areas: Area[]): Array<{ area: string; tasks: T[] }> {
  const groups = new Map<string, T[]>();
  for (const t of tasks) {
    const key = t.area ?? "other";
    const list = groups.get(key) ?? [];
    list.push(t);
    groups.set(key, list);
  }
  const order = [
    ...areas.map((a) => a.key).filter((k) => groups.has(k)),
    ...[...groups.keys()].filter((k) => !areas.some((a) => a.key === k)),
  ];
  return order.map((area) => ({
    area,
    tasks: [...groups.get(area)!].sort(
      (x, y) =>
        (x.due ?? "9").localeCompare(y.due ?? "9") ||
        Number(Boolean(y.high)) - Number(Boolean(x.high)),
    ),
  }));
}

/** "Updated Fri 3:04 PM" style time for resume notes, in the user's timezone. */
export function formatUpdatedAt(at: Date | string, tz: string): string {
  return new Date(at).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
  });
}
