import { and, eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { resumeNotes } from "@/server/db/schema";

export type ResumeNoteRow = typeof resumeNotes.$inferSelect;

export async function listResumeNotes(db: Db, userId: string) {
  return db.select().from(resumeNotes).where(eq(resumeNotes.userId, userId));
}

export async function getResumeNote(db: Db, userId: string, area: string) {
  const rows = await db
    .select()
    .from(resumeNotes)
    .where(and(eq(resumeNotes.userId, userId), eq(resumeNotes.area, area)))
    .limit(1);
  return rows[0];
}

/** One note per user and area; saving again replaces the note and bumps updated_at. */
export async function upsertResumeNote(
  db: Db,
  input: { userId: string; area: string; note: string },
  at: Date = new Date(),
): Promise<ResumeNoteRow> {
  const rows = await db
    .insert(resumeNotes)
    .values({ ...input, updatedAt: at })
    .onConflictDoUpdate({
      target: [resumeNotes.userId, resumeNotes.area],
      set: { note: input.note, updatedAt: at },
    })
    .returning();
  return rows[0]!;
}
