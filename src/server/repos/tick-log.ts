import { and, eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { tickLog } from "@/server/db/schema";

/**
 * Claims a scheduled job for a user and plan date. Returns true only for the first caller;
 * the unique (user_id, kind, date) index makes double and concurrent runs no-ops.
 */
export async function claimTick(
  db: Db,
  userId: string,
  kind: string,
  date: string,
): Promise<boolean> {
  const rows = await db
    .insert(tickLog)
    .values({ userId, kind, date })
    .onConflictDoNothing()
    .returning({ id: tickLog.id });
  return rows.length > 0;
}

/** Undoes a claim so a later tick can retry the job. */
export async function releaseTick(db: Db, userId: string, kind: string, date: string) {
  await db
    .delete(tickLog)
    .where(and(eq(tickLog.userId, userId), eq(tickLog.kind, kind), eq(tickLog.date, date)));
}

export async function listTicks(db: Db, userId: string) {
  return db.select().from(tickLog).where(eq(tickLog.userId, userId));
}
