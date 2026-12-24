"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { saveResumeNote, type MutationResult } from "@/server/tasks";

const input = z.object({ area: z.string().min(1).max(100), note: z.string().max(10000) });

export async function saveResumeNoteAction(
  area: unknown,
  note: unknown,
): Promise<MutationResult<{ note: string; updated: string }>> {
  const user = await requireUser();
  const parsed = input.safeParse({ area, note });
  if (!parsed.success) return { ok: false, errors: ["That request was not valid."] };
  if (!hasDatabase())
    return { ok: false, errors: ["Saving notes needs a database. Set DATABASE_URL."] };
  try {
    const res = await saveResumeNote(getDb(), user.id, parsed.data.area, parsed.data.note);
    if (res.ok) revalidatePath("/notes");
    return res;
  } catch {
    return { ok: false, errors: ["Could not save that note. Try again."] };
  }
}
