import NextAuth from "next-auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/server/db/client";
import { getEnv } from "@/server/env";
import { buildAuthConfig } from "@/server/auth-config";
import { INVITE_COOKIE, isAdminEmail } from "@/server/invite-gate";

export const { handlers, auth, signIn, signOut } = NextAuth(() =>
  buildAuthConfig({
    env: getEnv(),
    getDb,
    vercelEnv: process.env.VERCEL_ENV,
    readInviteCode: async () => (await cookies()).get(INVITE_COOKIE)?.value ?? null,
    clearInviteCode: async () => {
      try {
        (await cookies()).delete(INVITE_COOKIE);
      } catch {
        // Cookies are read-only outside route handlers and actions; the cookie expires anyway.
      }
    },
  }),
);

export interface SessionUser {
  id: string;
  email: string | null;
  name: string | null;
  isAdmin: boolean;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  const u = session?.user;
  if (!u?.id) return null;
  return {
    id: u.id,
    email: u.email ?? null,
    name: u.name ?? null,
    isAdmin: isAdminEmail(u.email, getEnv().ADMIN_EMAILS),
  };
}

/** For pages and actions behind sign-in. Redirects to /signin when signed out. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/signin");
  return user;
}
