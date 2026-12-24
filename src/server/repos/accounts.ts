import { and, eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { accounts } from "@/server/db/schema";

export const GOOGLE = "google";

/** The user's Google account row. refresh_token is still encrypted. */
export async function getGoogleAccount(db: Db, userId: string) {
  const rows = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.provider, GOOGLE)))
    .limit(1);
  return rows[0];
}

/** Stores fresh tokens. Pass refreshToken already encrypted; omit it to keep the stored one. */
export async function updateGoogleTokens(
  db: Db,
  userId: string,
  input: {
    accessToken: string;
    expiresAt: number;
    encryptedRefreshToken?: string;
    scope?: string;
    needsReauth?: boolean;
  },
) {
  await db
    .update(accounts)
    .set({
      access_token: input.accessToken,
      expires_at: input.expiresAt,
      ...(input.encryptedRefreshToken ? { refresh_token: input.encryptedRefreshToken } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
      ...(input.needsReauth !== undefined ? { needsReauth: input.needsReauth } : {}),
    })
    .where(and(eq(accounts.userId, userId), eq(accounts.provider, GOOGLE)));
}

export async function setNeedsReauth(db: Db, userId: string, needsReauth: boolean) {
  await db
    .update(accounts)
    .set({ needsReauth })
    .where(and(eq(accounts.userId, userId), eq(accounts.provider, GOOGLE)));
}

/** Tokens from a fresh Google sign-in, keyed by the provider account id. */
export async function saveSignInTokens(
  db: Db,
  input: {
    providerAccountId: string;
    accessToken?: string;
    expiresAt?: number;
    encryptedRefreshToken?: string;
    scope?: string;
    needsReauth: boolean;
  },
) {
  await db
    .update(accounts)
    .set({
      ...(input.accessToken ? { access_token: input.accessToken } : {}),
      ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
      ...(input.encryptedRefreshToken ? { refresh_token: input.encryptedRefreshToken } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
      needsReauth: input.needsReauth,
    })
    .where(
      and(eq(accounts.provider, GOOGLE), eq(accounts.providerAccountId, input.providerAccountId)),
    );
}
