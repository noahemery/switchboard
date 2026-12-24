import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { users, verificationTokens } from "@/server/db/schema";

export async function findUserByEmail(db: Db, email: string) {
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return rows[0];
}

export async function upsertUserByEmail(db: Db, input: { email: string; name: string }) {
  const rows = await db
    .insert(users)
    .values({ email: input.email, name: input.name })
    .onConflictDoUpdate({ target: users.email, set: { name: input.name } })
    .returning();
  const row = rows[0];
  if (!row) throw new Error(`Failed to upsert user ${input.email}`);
  return row;
}

export async function getUserById(db: Db, id: string) {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0];
}

/**
 * Deletes the user. Every user-scoped table references users.id with ON DELETE CASCADE, so this
 * removes all of the user's rows; invites they created keep existing with created_by set to null.
 * Returns false when no such user exists.
 */
export async function deleteUserCascade(db: Db, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx.select({ email: users.email }).from(users).where(eq(users.id, id));
    const email = rows[0]?.email;
    if (rows.length === 0) return false;
    if (email) await tx.delete(verificationTokens).where(eq(verificationTokens.identifier, email));
    await tx.delete(users).where(eq(users.id, id));
    return true;
  });
}
