/**
 * Tasks and resume notes for the Tasks and Notes tabs. Every write goes through the pure
 * rules in src/core/tasks.ts first; SQL stays in the repos.
 */
import {
  formatUpdatedAt,
  normalizeResumeNote,
  normalizeTaskInput,
  type TaskInput,
} from "@/core/tasks";
import { instantToLocal } from "@/core/time";
import type { Area, YMD } from "@/core/types";
import type { Db } from "@/server/db/client";
import { listResumeNotes, upsertResumeNote } from "@/server/repos/resume-notes";
import { getSettings } from "@/server/repos/settings";
import {
  countOpenByArea,
  deleteTask,
  insertTask,
  listDoneTasks,
  listOpenTasks,
  setTaskDone,
  updateTask,
  type TaskRow,
} from "@/server/repos/tasks";

export type MutationResult<T = undefined> =
  { ok: true; value: T } | { ok: false; errors: readonly string[] };

/** A task as the Tasks tab sees it (plain JSON, safe to pass to client components). */
export interface TaskView {
  id: string;
  title: string;
  area: string | null;
  estimateMin: number | null;
  due: YMD | null;
  high: boolean;
  note: string | null;
  done: boolean;
}

export function toTaskView(t: TaskRow): TaskView {
  return {
    id: t.id,
    title: t.title,
    area: t.area,
    estimateMin: t.estimateMin,
    due: t.due,
    high: t.high,
    note: t.note,
    done: t.doneAt !== null,
  };
}

async function userAreasAndTz(db: Db, userId: string): Promise<{ areas: Area[]; tz: string }> {
  const s = await getSettings(db, userId);
  return { areas: s?.areas ?? [], tz: s?.tz ?? "UTC" };
}

const notFound = { ok: false, errors: ["That task no longer exists."] } as const;

export async function createTask(
  db: Db,
  userId: string,
  input: TaskInput,
): Promise<MutationResult<TaskView>> {
  const { areas } = await userAreasAndTz(db, userId);
  const r = normalizeTaskInput(input, areas);
  if (!r.ok) return r;
  return { ok: true, value: toTaskView(await insertTask(db, { userId, ...r.value })) };
}

export async function editTask(
  db: Db,
  userId: string,
  id: string,
  input: TaskInput,
): Promise<MutationResult<TaskView>> {
  const { areas } = await userAreasAndTz(db, userId);
  const r = normalizeTaskInput(input, areas);
  if (!r.ok) return r;
  const row = await updateTask(db, userId, id, r.value);
  return row ? { ok: true, value: toTaskView(row) } : notFound;
}

/** Complete (done = true) or undo/reopen (done = false). */
export async function completeTask(
  db: Db,
  userId: string,
  id: string,
  done: boolean,
): Promise<MutationResult<TaskView>> {
  const row = await setTaskDone(db, userId, id, done);
  return row ? { ok: true, value: toTaskView(row) } : notFound;
}

export async function removeTask(db: Db, userId: string, id: string): Promise<MutationResult> {
  return (await deleteTask(db, userId, id)) ? { ok: true, value: undefined } : notFound;
}

export interface TasksPageData {
  areas: Area[];
  /** Area key being shown, or null for all. */
  filter: string | null;
  open: TaskView[];
  done: TaskView[];
  openByArea: Record<string, number>;
  /** The user's local date, for overdue labels. */
  today: YMD;
}

/** Data for the Tasks tab. An unknown filter shows all areas. */
export async function loadTasksPage(
  db: Db,
  userId: string,
  filter: string | null | undefined,
  now: Date = new Date(),
): Promise<TasksPageData> {
  const { areas, tz } = await userAreasAndTz(db, userId);
  const area = filter && areas.some((a) => a.key === filter) ? filter : undefined;
  const [open, done, openByArea] = await Promise.all([
    listOpenTasks(db, userId, area),
    listDoneTasks(db, userId, area),
    countOpenByArea(db, userId),
  ]);
  return {
    areas,
    filter: area ?? null,
    open: open.map(toTaskView),
    done: done.map(toTaskView),
    openByArea,
    today: instantToLocal(now, tz).date,
  };
}

export interface ResumeNoteView {
  area: string;
  label: string;
  color?: string;
  note: string;
  /** Preformatted in the user's timezone, or null when never saved. */
  updated: string | null;
}

/** One entry per area in settings order, with the saved note if any. */
export async function loadResumeNotes(db: Db, userId: string): Promise<ResumeNoteView[]> {
  const [{ areas, tz }, rows] = await Promise.all([
    userAreasAndTz(db, userId),
    listResumeNotes(db, userId),
  ]);
  const byArea = new Map(rows.map((r) => [r.area, r]));
  return areas.map((a) => {
    const r = byArea.get(a.key);
    return {
      area: a.key,
      label: a.label,
      color: a.color,
      note: r?.note ?? "",
      updated: r ? formatUpdatedAt(r.updatedAt, tz) : null,
    };
  });
}

/** Saves the note for one of the user's areas. Returns the formatted last-updated time. */
export async function saveResumeNote(
  db: Db,
  userId: string,
  area: string,
  note: unknown,
): Promise<MutationResult<{ note: string; updated: string }>> {
  const { areas, tz } = await userAreasAndTz(db, userId);
  if (!areas.some((a) => a.key === area))
    return { ok: false, errors: ["That area is not in your settings."] };
  const row = await upsertResumeNote(db, { userId, area, note: normalizeResumeNote(note) });
  return { ok: true, value: { note: row.note, updated: formatUpdatedAt(row.updatedAt, tz) } };
}
