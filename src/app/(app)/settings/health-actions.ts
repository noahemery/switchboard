"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { bodyLine } from "@/core/body";
import { requireUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { serverNow } from "@/server/clock";
import { ingestBodyText, MAX_INGEST_BYTES, rotateIngestToken } from "@/server/ingest";
import type { MutationResult } from "@/server/tasks";

const NO_DB = "This needs a database. Set DATABASE_URL.";

/** Creates a new ingest token (revoking the old one) and returns it once. */
export async function rotateIngestTokenAction(): Promise<MutationResult<{ token: string }>> {
  const user = await requireUser();
  if (!hasDatabase()) return { ok: false, errors: [NO_DB] };
  try {
    const token = await rotateIngestToken(getDb(), user.id);
    revalidatePath("/settings");
    return { ok: true, value: { token } };
  } catch {
    return { ok: false, errors: ["Could not create a token. Try again."] };
  }
}

const pasteInput = z.string().max(MAX_INGEST_BYTES);

/** Manual paste: same parse and merge as the Shortcut endpoint, for today. */
export async function saveBodyPasteAction(
  text: unknown,
): Promise<MutationResult<{ stored: string[]; line: string }>> {
  const user = await requireUser();
  const parsed = pasteInput.safeParse(text);
  if (!parsed.success) return { ok: false, errors: ["That text is too long."] };
  if (!hasDatabase()) return { ok: false, errors: [NO_DB] };
  try {
    const r = await ingestBodyText(getDb(), user.id, parsed.data, serverNow());
    if (!r.ok)
      return {
        ok: false,
        errors: [
          r.seen.length
            ? `No usable values for: ${r.seen.join(", ")}. Check the format below.`
            : "No body data was recognized. Check the format below.",
        ],
      };
    revalidatePath("/settings");
    return { ok: true, value: { stored: r.stored, line: bodyLine(r.body) } };
  } catch {
    return { ok: false, errors: ["Could not save that. Try again."] };
  }
}
