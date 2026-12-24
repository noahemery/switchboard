"use server";

import { z } from "zod";
import { signOut, requireUser } from "@/server/auth";
import { DELETE_CONFIRM_WORD, deleteAccount } from "@/server/account";
import { getDb, hasDatabase } from "@/server/db/client";
import { getEnv } from "@/server/env";

const input = z.object({ confirm: z.literal(DELETE_CONFIRM_WORD) });

/** Deletes every row for the signed-in user, revokes Google access, then signs out. */
export async function deleteAccountAction(confirm: unknown): Promise<{ ok: false; error: string }> {
  const user = await requireUser();
  if (!input.safeParse({ confirm }).success)
    return { ok: false, error: `Type ${DELETE_CONFIRM_WORD} to confirm.` };
  if (!hasDatabase()) return { ok: false, error: "Deleting needs a database." };
  const env = getEnv();
  try {
    await deleteAccount(
      {
        db: getDb(),
        fetch: (url, init) => fetch(url, init),
        encKey: env.TOKEN_ENC_KEY,
        skipRevoke: env.MOCK_MODE,
        log: (msg) => console.warn(msg),
      },
      user.id,
    );
  } catch (err) {
    console.error("Delete account failed", err);
    return { ok: false, error: "Could not delete your account. Try again." };
  }
  // Throws a redirect to the sign-in page.
  await signOut({ redirectTo: "/signin?deleted=1" });
  return { ok: false, error: "Your account was deleted." };
}
