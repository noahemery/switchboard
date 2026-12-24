import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { ingestTokens } from "@/server/db/schema";

/** The user id for an active (not revoked) token hash, or null. */
export async function findActiveTokenUser(db: Db, tokenHash: string): Promise<string | null> {
  const rows = await db
    .select({ userId: ingestTokens.userId })
    .from(ingestTokens)
    .where(and(eq(ingestTokens.tokenHash, tokenHash), isNull(ingestTokens.revokedAt)))
    .limit(1);
  return rows[0]?.userId ?? null;
}

export async function getActiveToken(db: Db, userId: string) {
  const rows = await db
    .select({ id: ingestTokens.id, createdAt: ingestTokens.createdAt })
    .from(ingestTokens)
    .where(and(eq(ingestTokens.userId, userId), isNull(ingestTokens.revokedAt)))
    .orderBy(desc(ingestTokens.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

/** Revokes every active token for the user and saves the new hash, in one transaction. */
export async function replaceToken(db: Db, userId: string, tokenHash: string, now: Date) {
  await db.transaction(async (tx) => {
    await tx
      .update(ingestTokens)
      .set({ revokedAt: now })
      .where(and(eq(ingestTokens.userId, userId), isNull(ingestTokens.revokedAt)));
    await tx.insert(ingestTokens).values({ userId, tokenHash, createdAt: now });
  });
}
