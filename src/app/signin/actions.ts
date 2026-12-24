"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { signIn, signOut } from "@/server/auth";
import { isMockMode } from "@/server/env";
import { INVITE_COOKIE, normalizeInviteCode } from "@/server/invite-gate";

export async function demoSignInAction() {
  if (!isMockMode()) redirect("/signin");
  await signIn("demo", { redirectTo: "/today" });
}

/** Mock mode: signs in as a brand-new user so onboarding runs. */
export async function newDemoSignInAction() {
  if (!isMockMode()) redirect("/signin");
  await signIn("demo", { fresh: "1", redirectTo: "/onboarding" });
}

const googleInput = z.object({ code: z.string().max(64).optional() });

export async function googleSignInAction(formData: FormData) {
  const { code: raw } = googleInput.parse({ code: formData.get("code") ?? undefined });
  const jar = await cookies();
  // The code is checked after Google says who the user is, so admins (ADMIN_EMAILS) and
  // returning users get in even when the box holds a mistyped code.
  const typed = raw?.replace(/\s+/g, "").toUpperCase() ?? "";
  if (typed === "") jar.delete(INVITE_COOKIE);
  else {
    jar.set(INVITE_COOKIE, normalizeInviteCode(typed) ?? typed.slice(0, 64), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 15 * 60,
    });
  }
  await signIn("google", { redirectTo: "/today" });
}

export async function signOutAction() {
  await signOut({ redirectTo: "/signin" });
}
