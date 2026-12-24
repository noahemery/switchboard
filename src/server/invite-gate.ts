/**
 * Invite-code gate for first sign-in. A new user (no users row yet) must redeem a valid code;
 * existing users and ADMIN_EMAILS bypass it. decideGate is pure; admitSignIn does the lookups
 * and the atomic redemption.
 */
import { randomInt } from "node:crypto";
import type { Db } from "@/server/db/client";
import { insertInvite, redeemInvite } from "@/server/repos/invites";
import { findUserByEmail } from "@/server/repos/users";

export const INVITE_COOKIE = "sb_invite";
export const INVITE_CODE_RE = /^[A-Z0-9-]{4,32}$/;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** "  ab12-cd34 " -> "AB12-CD34". Returns null for anything that cannot be a code. */
export function normalizeInviteCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").replace(/\s+/g, "").toUpperCase();
  return INVITE_CODE_RE.test(code) ? code : null;
}

/** "XXXX-XXXX" from an alphabet without look-alike characters. */
export function generateInviteCode(rand: (max: number) => number = randomInt): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[rand(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function isAdminEmail(email: string | null | undefined, adminEmails: string[]): boolean {
  if (!email) return false;
  return adminEmails.includes(email.trim().toLowerCase());
}

export type GateDecision =
  | { allow: true; via: "existing" | "admin" }
  | { allow: true; via: "invite"; redeem: string }
  | { allow: false; reason: "no_email" | "no_code" | "bad_code" };

export function decideGate(input: {
  email: string | null | undefined;
  isExistingUser: boolean;
  isAdmin: boolean;
  code: string | null | undefined;
}): GateDecision {
  if (!input.email) return { allow: false, reason: "no_email" };
  if (input.isExistingUser) return { allow: true, via: "existing" };
  if (input.isAdmin) return { allow: true, via: "admin" };
  if (!input.code || input.code.trim() === "") return { allow: false, reason: "no_code" };
  const code = normalizeInviteCode(input.code);
  if (!code) return { allow: false, reason: "bad_code" };
  return { allow: true, via: "invite", redeem: code };
}

export type AdmitResult =
  | { ok: true; via: "existing" | "admin" | "invite" }
  | { ok: false; reason: "no_email" | "no_code" | "bad_code" };

/** Runs the gate for a sign-in and redeems the code when one is needed. */
export async function admitSignIn(
  db: Db,
  input: {
    email: string | null | undefined;
    code: string | null | undefined;
    adminEmails: string[];
  },
): Promise<AdmitResult> {
  const email = input.email?.trim() || null;
  const existing = email ? await findUserByEmail(db, email) : undefined;
  const decision = decideGate({
    email,
    isExistingUser: Boolean(existing),
    isAdmin: isAdminEmail(email, input.adminEmails),
    code: input.code,
  });
  if (!decision.allow) return { ok: false, reason: decision.reason };
  if (decision.via === "invite") {
    const redeemed = await redeemInvite(db, decision.redeem);
    if (!redeemed) return { ok: false, reason: "bad_code" };
  }
  return { ok: true, via: decision.via };
}

/** Creates a code with a given number of uses. Retries on the rare collision. */
export async function createInviteCode(
  db: Db,
  input: { usesLeft: number; createdBy?: string | null; code?: string },
): Promise<string> {
  if (input.code) {
    const code = normalizeInviteCode(input.code);
    if (!code) throw new Error("Codes use letters, numbers, and dashes (4 to 32 characters).");
    const row = await insertInvite(db, {
      code,
      usesLeft: input.usesLeft,
      createdBy: input.createdBy,
    });
    if (!row) throw new Error("That code already exists.");
    return code;
  }
  for (let i = 0; i < 5; i++) {
    const code = generateInviteCode();
    const row = await insertInvite(db, {
      code,
      usesLeft: input.usesLeft,
      createdBy: input.createdBy,
    });
    if (row) return code;
  }
  throw new Error("Could not create a unique code. Try again.");
}

/** Message for /signin?error=... */
export function gateErrorMessage(reason: string | undefined): string | null {
  switch (reason) {
    case "no_code":
      return "Switchboard is invite only. Enter your invite code, then continue with Google.";
    case "bad_code":
      return "That invite code is not valid or has been used up.";
    case "no_email":
      return "Google did not share a verified email address.";
    case undefined:
      return null;
    default:
      return "Sign-in did not work. Try again.";
  }
}
