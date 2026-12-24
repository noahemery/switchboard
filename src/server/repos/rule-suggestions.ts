import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { ruleSuggestions } from "@/server/db/schema";

export type SuggestionRow = typeof ruleSuggestions.$inferSelect;

/** Every suggestion the user has had, any status (so none is suggested twice). */
export async function listSuggestions(db: Db, userId: string): Promise<SuggestionRow[]> {
  return db
    .select()
    .from(ruleSuggestions)
    .where(eq(ruleSuggestions.userId, userId))
    .orderBy(asc(ruleSuggestions.createdAt));
}

export async function insertSuggestions(
  db: Db,
  rows: Array<{ userId: string; text: string; source: string }>,
) {
  if (rows.length) await db.insert(ruleSuggestions).values(rows);
}

/** Accepts or dismisses a pending suggestion. Returns the row, or undefined if not pending. */
export async function decideSuggestion(
  db: Db,
  userId: string,
  id: string,
  status: "accepted" | "dismissed",
): Promise<SuggestionRow | undefined> {
  const rows = await db
    .update(ruleSuggestions)
    .set({ status })
    .where(
      and(
        eq(ruleSuggestions.userId, userId),
        eq(ruleSuggestions.id, id),
        eq(ruleSuggestions.status, "pending"),
      ),
    )
    .returning();
  return rows[0];
}
