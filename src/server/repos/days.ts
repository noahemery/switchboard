import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { days } from "@/server/db/schema";

export type DayRow = typeof days.$inferSelect;

export async function getDaysInRange(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Promise<DayRow[]> {
  return db
    .select()
    .from(days)
    .where(and(eq(days.userId, userId), gte(days.date, from), lte(days.date, to)));
}

/** Every day row for a user, oldest first (export). */
export async function listDays(db: Db, userId: string): Promise<DayRow[]> {
  return db.select().from(days).where(eq(days.userId, userId)).orderBy(asc(days.date));
}

/**
 * Drops outcomes for block indexes at or above `keepBelow`, so outcomes keyed by index never
 * point at blocks a replan replaced.
 */
export async function pruneOutcomes(db: Db, userId: string, date: string, keepBelow: number) {
  const rows = await db
    .select({ outcomes: days.outcomes })
    .from(days)
    .where(and(eq(days.userId, userId), eq(days.date, date)))
    .limit(1);
  const outcomes = rows[0]?.outcomes as Record<string, unknown> | null | undefined;
  if (!outcomes) return;
  const kept = Object.fromEntries(Object.entries(outcomes).filter(([k]) => Number(k) < keepBelow));
  if (Object.keys(kept).length === Object.keys(outcomes).length) return;
  await db
    .update(days)
    .set({ outcomes: kept, updatedAt: new Date() })
    .where(and(eq(days.userId, userId), eq(days.date, date)));
}

export async function getDayBody(db: Db, userId: string, date: string): Promise<unknown> {
  const rows = await db
    .select({ body: days.body })
    .from(days)
    .where(and(eq(days.userId, userId), eq(days.date, date)))
    .limit(1);
  return rows[0]?.body ?? null;
}

/**
 * Read-modify-write of `days.body` for one date, with the day row locked so two ingests at
 * once cannot drop each other's values. Creates the day row if needed.
 */
export async function updateDayBody<T>(
  db: Db,
  userId: string,
  date: string,
  update: (current: unknown) => { body: unknown; result: T },
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.insert(days).values({ userId, date }).onConflictDoNothing();
    const rows = await tx
      .select({ body: days.body })
      .from(days)
      .where(and(eq(days.userId, userId), eq(days.date, date)))
      .for("update");
    const { body, result } = update(rows[0]?.body ?? null);
    await tx
      .update(days)
      .set({ body, updatedAt: new Date() })
      .where(and(eq(days.userId, userId), eq(days.date, date)));
    return result;
  });
}

export async function getDay(db: Db, userId: string, date: string): Promise<DayRow | undefined> {
  const rows = await db
    .select()
    .from(days)
    .where(and(eq(days.userId, userId), eq(days.date, date)))
    .limit(1);
  return rows[0];
}

export type DayPatch = Partial<
  Pick<
    DayRow,
    | "gate"
    | "outcomes"
    | "energy"
    | "bedtime"
    | "reflection"
    | "notes"
    | "experiment"
    | "entries"
    | "planNote"
    | "didntWork"
    | "commitments"
    | "replanNotes"
    | "training"
  >
>;

/**
 * Read-modify-write of one day row (gate, outcomes, shutdown fields, entries) with the row locked, so two quick taps
 * cannot drop each other's changes. Creates the row if needed. A null patch writes nothing.
 */
export async function updateDay<T>(
  db: Db,
  userId: string,
  date: string,
  update: (row: DayRow) => { patch: DayPatch | null; result: T },
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.insert(days).values({ userId, date }).onConflictDoNothing();
    const rows = await tx
      .select()
      .from(days)
      .where(and(eq(days.userId, userId), eq(days.date, date)))
      .for("update");
    const { patch, result } = update(rows[0]!);
    if (patch)
      await tx
        .update(days)
        .set({ ...patch, updatedAt: new Date() })
        .where(and(eq(days.userId, userId), eq(days.date, date)));
    return result;
  });
}
