import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/server/db/client";
import {
  admitSignIn,
  createInviteCode,
  decideGate,
  gateErrorMessage,
  generateInviteCode,
  isAdminEmail,
  normalizeInviteCode,
} from "@/server/invite-gate";
import { getInvite, insertInvite, listInvites } from "@/server/repos/invites";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

describe("decideGate", () => {
  const base = { email: "new@example.edu", isExistingUser: false, isAdmin: false, code: null };

  it("lets existing users in without a code", () => {
    expect(decideGate({ ...base, isExistingUser: true })).toEqual({ allow: true, via: "existing" });
  });

  it("lets admins in without a code", () => {
    expect(decideGate({ ...base, isAdmin: true })).toEqual({ allow: true, via: "admin" });
  });

  it("asks new users for a code", () => {
    expect(decideGate(base)).toEqual({ allow: false, reason: "no_code" });
    expect(decideGate({ ...base, code: "   " })).toEqual({ allow: false, reason: "no_code" });
  });

  it("rejects malformed codes and normalizes good ones", () => {
    expect(decideGate({ ...base, code: "no!" })).toEqual({ allow: false, reason: "bad_code" });
    expect(decideGate({ ...base, code: " abcd-2345 " })).toEqual({
      allow: true,
      via: "invite",
      redeem: "ABCD-2345",
    });
  });

  it("refuses a sign-in without an email", () => {
    expect(decideGate({ ...base, email: null, isAdmin: true })).toEqual({
      allow: false,
      reason: "no_email",
    });
  });
});

describe("invite helpers", () => {
  it("normalizes codes", () => {
    expect(normalizeInviteCode(" ab cd-12 ")).toBe("ABCD-12");
    expect(normalizeInviteCode("abc")).toBeNull();
    expect(normalizeInviteCode(undefined)).toBeNull();
    expect(normalizeInviteCode("x".repeat(33))).toBeNull();
  });

  it("generates XXXX-XXXX codes without look-alike characters", () => {
    for (let i = 0; i < 50; i++) {
      const code = generateInviteCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      expect(normalizeInviteCode(code)).toBe(code);
    }
  });

  it("matches admin emails case-insensitively", () => {
    expect(isAdminEmail("Admin@Example.com", ["admin@example.com"])).toBe(true);
    expect(isAdminEmail("other@example.com", ["admin@example.com"])).toBe(false);
    expect(isAdminEmail(null, ["admin@example.com"])).toBe(false);
  });

  it("has plain messages for each gate error", () => {
    expect(gateErrorMessage("no_code")).toMatch(/invite only/);
    expect(gateErrorMessage("bad_code")).toMatch(/not valid/);
    expect(gateErrorMessage("AccessDenied")).toMatch(/did not work/);
    expect(gateErrorMessage(undefined)).toBeNull();
    for (const r of ["no_code", "bad_code", "no_email", "x"]) {
      expect(gateErrorMessage(r)).not.toContain("—");
    }
  });
});

describe("admitSignIn", () => {
  let t: TestDb;
  let db: Db;
  const admins = ["admin@example.com"];

  beforeEach(async () => {
    t = await createTestDb();
    db = t.db;
  });
  afterEach(async () => {
    await t.close();
  });

  it("redeems one use of a valid code for a new user", async () => {
    await insertInvite(db, { code: "WELCOME-1", usesLeft: 2 });
    const r = await admitSignIn(db, {
      email: "new@example.edu",
      code: "welcome-1",
      adminEmails: admins,
    });
    expect(r).toEqual({ ok: true, via: "invite" });
    expect((await getInvite(db, "WELCOME-1"))?.usesLeft).toBe(1);
  });

  it("rejects a used-up code without going negative", async () => {
    await insertInvite(db, { code: "ONCE-ONLY", usesLeft: 1 });
    const first = await admitSignIn(db, { email: "a@x.edu", code: "ONCE-ONLY", adminEmails: [] });
    const second = await admitSignIn(db, { email: "b@x.edu", code: "ONCE-ONLY", adminEmails: [] });
    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, reason: "bad_code" });
    expect((await getInvite(db, "ONCE-ONLY"))?.usesLeft).toBe(0);
  });

  it("rejects an unknown code and a missing code", async () => {
    expect(await admitSignIn(db, { email: "a@x.edu", code: "NOPE-NOPE", adminEmails: [] })).toEqual(
      { ok: false, reason: "bad_code" },
    );
    expect(await admitSignIn(db, { email: "a@x.edu", code: null, adminEmails: [] })).toEqual({
      ok: false,
      reason: "no_code",
    });
  });

  it("lets existing users and admins in without using a code", async () => {
    await insertUser(db, "returning@example.edu");
    await insertInvite(db, { code: "KEEP-MINE", usesLeft: 1 });
    expect(
      await admitSignIn(db, {
        email: "returning@example.edu",
        code: "KEEP-MINE",
        adminEmails: [],
      }),
    ).toEqual({ ok: true, via: "existing" });
    expect(
      await admitSignIn(db, { email: "Admin@Example.com", code: "KEEP-MINE", adminEmails: admins }),
    ).toEqual({ ok: true, via: "admin" });
    expect((await getInvite(db, "KEEP-MINE"))?.usesLeft).toBe(1);
  });

  it("creates random and custom codes and refuses duplicates", async () => {
    const admin = await insertUser(db, "admin@example.com");
    const random = await createInviteCode(db, { usesLeft: 3, createdBy: admin.id });
    expect(random).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const custom = await createInviteCode(db, { usesLeft: 1, code: "club fair" });
    expect(custom).toBe("CLUBFAIR");
    await expect(createInviteCode(db, { usesLeft: 1, code: "CLUBFAIR" })).rejects.toThrow(
      /already exists/,
    );
    await expect(createInviteCode(db, { usesLeft: 1, code: "!" })).rejects.toThrow(/letters/);
    const rows = await listInvites(db);
    expect(rows.map((r) => r.code).sort()).toEqual([custom, random].sort());
    expect(rows.find((r) => r.code === random)).toMatchObject({ usesLeft: 3, createdBy: admin.id });
  });
});
