import { and, desc, eq, gt, sql } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { invites } from "@/server/db/schema";

export async function insertInvite(
  db: Db,
  input: { code: string; usesLeft: number; createdBy?: string | null },
) {
  const rows = await db
    .insert(invites)
    .values({ code: input.code, usesLeft: input.usesLeft, createdBy: input.createdBy ?? null })
    .onConflictDoNothing()
    .returning();
  return rows[0];
}

export async function listInvites(db: Db) {
  return db.select().from(invites).orderBy(desc(invites.createdAt)).limit(100);
}

export async function getInvite(db: Db, code: string) {
  const rows = await db.select().from(invites).where(eq(invites.code, code)).limit(1);
  return rows[0];
}

/** Atomically uses one redemption. Returns false when the code is unknown or used up. */
export async function redeemInvite(db: Db, code: string): Promise<boolean> {
  const rows = await db
    .update(invites)
    .set({ usesLeft: sql`${invites.usesLeft} - 1` })
    .where(and(eq(invites.code, code), gt(invites.usesLeft, 0)))
    .returning({ code: invites.code });
  return rows.length > 0;
}
