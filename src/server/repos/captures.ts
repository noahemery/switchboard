import { and, desc, eq, gte } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { captures } from "@/server/db/schema";

export type CaptureRow = typeof captures.$inferSelect;

export async function insertCapture(
  db: Db,
  row: { userId: string; rawText: string; parsed: unknown },
): Promise<CaptureRow> {
  const rows = await db.insert(captures).values(row).returning();
  return rows[0]!;
}

export async function getCapture(db: Db, userId: string, id: string) {
  const rows = await db
    .select()
    .from(captures)
    .where(and(eq(captures.userId, userId), eq(captures.id, id)))
    .limit(1);
  return rows[0];
}

/** Captures waiting for a confirm, newest first. */
export async function listPendingCaptures(db: Db, userId: string, limit = 10) {
  return db
    .select()
    .from(captures)
    .where(and(eq(captures.userId, userId), eq(captures.status, "pending")))
    .orderBy(desc(captures.createdAt))
    .limit(limit);
}

/** Confirmed captures since a time (their edits feed rule learning). */
export async function listConfirmedSince(db: Db, userId: string, since: Date) {
  return db
    .select()
    .from(captures)
    .where(
      and(
        eq(captures.userId, userId),
        eq(captures.status, "confirmed"),
        gte(captures.createdAt, since),
      ),
    );
}

/** Moves a pending capture to confirmed or dismissed. Returns false when it was not pending. */
export async function finishCapture(
  db: Db,
  userId: string,
  id: string,
  status: "confirmed" | "dismissed",
  parsed?: unknown,
): Promise<boolean> {
  const rows = await db
    .update(captures)
    .set({ status, ...(parsed !== undefined ? { parsed } : {}) })
    .where(and(eq(captures.userId, userId), eq(captures.id, id), eq(captures.status, "pending")))
    .returning({ id: captures.id });
  return rows.length > 0;
}
