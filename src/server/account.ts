/**
 * Delete Account: removes every row for the user, then revokes their Google grant. A revoke
 * failure is logged and never blocks deletion. Mock mode skips the revoke (no Google).
 */
import { decrypt } from "@/adapters/crypto";
import { GOOGLE_REVOKE_URL, type FetchLike } from "@/adapters/google-oauth";
import type { Db } from "@/server/db/client";
import { getGoogleAccount } from "@/server/repos/accounts";
import { deleteUserCascade } from "@/server/repos/users";

/** The word the user types to confirm. */
export const DELETE_CONFIRM_WORD = "DELETE";

export interface DeleteAccountDeps {
  db: Db;
  fetch: FetchLike;
  /** TOKEN_ENC_KEY, to decrypt the stored refresh token. */
  encKey: string | undefined;
  /** Skip the Google revoke (mock mode). */
  skipRevoke: boolean;
  log: (msg: string) => void;
}

export interface DeleteAccountResult {
  deleted: boolean;
  revoke: "revoked" | "skipped" | "no_token" | "failed";
}

/** The token to revoke: the decrypted refresh token, else the access token. */
function tokenToRevoke(
  acct: { refresh_token: string | null; access_token: string | null } | undefined,
  encKey: string | undefined,
  log: (msg: string) => void,
): string | null {
  if (!acct) return null;
  if (acct.refresh_token && encKey) {
    try {
      return decrypt(acct.refresh_token, encKey);
    } catch {
      log(
        "Delete account: stored refresh token could not be decrypted; revoking the access token.",
      );
    }
  }
  return acct.access_token ?? null;
}

/** POSTs the token to Google's revoke endpoint. Revoking a refresh token ends the whole grant. */
export async function revokeGoogleToken(token: string, fetchFn: FetchLike): Promise<boolean> {
  const res = await fetchFn(GOOGLE_REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok;
}

export async function deleteAccount(
  deps: DeleteAccountDeps,
  userId: string,
): Promise<DeleteAccountResult> {
  const { db, log } = deps;
  // Read the token before the rows are gone.
  const token = deps.skipRevoke
    ? null
    : tokenToRevoke(await getGoogleAccount(db, userId), deps.encKey, log);
  const deleted = await deleteUserCascade(db, userId);

  if (deps.skipRevoke) return { deleted, revoke: "skipped" };
  if (!token) return { deleted, revoke: "no_token" };
  try {
    if (await revokeGoogleToken(token, deps.fetch)) return { deleted, revoke: "revoked" };
    log("Delete account: Google token revoke returned an error status.");
  } catch (err) {
    log(`Delete account: Google token revoke failed: ${(err as Error).message}`);
  }
  return { deleted, revoke: "failed" };
}
