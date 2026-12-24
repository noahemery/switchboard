import { and, asc, count, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { tasks } from "@/server/db/schema";

export type TaskInsert = typeof tasks.$inferInsert;
export type TaskRow = typeof tasks.$inferSelect;

/** Fields the Tasks tab edits. */
export type TaskPatch = Partial<
  Pick<TaskInsert, "title" | "area" | "estimateMin" | "due" | "high" | "note">
>;

export async function countTasks(db: Db, userId: string): Promise<number> {
  const rows = await db.select({ n: count() }).from(tasks).where(eq(tasks.userId, userId));
  return rows[0]?.n ?? 0;
}

export async function insertTasks(db: Db, rows: TaskInsert[]) {
  if (rows.length === 0) return;
  await db.insert(tasks).values(rows);
}

export async function insertTask(db: Db, row: TaskInsert): Promise<TaskRow> {
  const rows = await db.insert(tasks).values(row).returning();
  return rows[0]!;
}

export async function getTask(db: Db, userId: string, id: string): Promise<TaskRow | undefined> {
  const rows = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.userId, userId), eq(tasks.id, id)))
    .limit(1);
  return rows[0];
}

/** Updates a task the user owns. Returns the updated row, or undefined when not found. */
export async function updateTask(
  db: Db,
  userId: string,
  id: string,
  patch: TaskPatch,
): Promise<TaskRow | undefined> {
  const rows = await db
    .update(tasks)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(tasks.userId, userId), eq(tasks.id, id)))
    .returning();
  return rows[0];
}

/** Marks a task done (doneAt = now) or open again (doneAt = null). */
export async function setTaskDone(
  db: Db,
  userId: string,
  id: string,
  done: boolean,
  at: Date = new Date(),
): Promise<TaskRow | undefined> {
  const rows = await db
    .update(tasks)
    .set({ doneAt: done ? at : null, updatedAt: at })
    .where(and(eq(tasks.userId, userId), eq(tasks.id, id)))
    .returning();
  return rows[0];
}

/** Deletes a task the user owns (v4 deletes for good). Returns whether a row was deleted. */
export async function deleteTask(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(tasks)
    .where(and(eq(tasks.userId, userId), eq(tasks.id, id)))
    .returning({ id: tasks.id });
  return rows.length > 0;
}

/** Every task, open and done, oldest first (export). */
export async function listAllTasks(db: Db, userId: string) {
  return db.select().from(tasks).where(eq(tasks.userId, userId)).orderBy(asc(tasks.createdAt));
}

/** Tasks not marked done, oldest first. */
export async function listOpenTasks(db: Db, userId: string, area?: string) {
  return db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.userId, userId),
        isNull(tasks.doneAt),
        area === undefined ? undefined : eq(tasks.area, area),
      ),
    )
    .orderBy(asc(tasks.createdAt));
}

/** Finished tasks, most recently finished first. */
export async function listDoneTasks(db: Db, userId: string, area?: string, limit = 50) {
  return db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.userId, userId),
        isNotNull(tasks.doneAt),
        area === undefined ? undefined : eq(tasks.area, area),
      ),
    )
    .orderBy(desc(tasks.doneAt))
    .limit(limit);
}

/** Open task count per area key (null area counted under "other"). */
export async function countOpenByArea(db: Db, userId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({ area: tasks.area, n: count() })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), isNull(tasks.doneAt)))
    .groupBy(tasks.area);
  const out: Record<string, number> = {};
  for (const r of rows) out[r.area ?? "other"] = (out[r.area ?? "other"] ?? 0) + r.n;
  return out;
}

/** Sets the errand links of a task (dependency, place, fallbacks, window). */
export async function updateTaskLinks(
  db: Db,
  userId: string,
  id: string,
  patch: Partial<
    Pick<TaskInsert, "dependsOn" | "placeId" | "fallbackPlaceIds" | "windowStart" | "windowEnd">
  >,
) {
  await db
    .update(tasks)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(tasks.userId, userId), eq(tasks.id, id)));
}
