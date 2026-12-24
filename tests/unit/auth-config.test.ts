import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { NextAuthConfig } from "next-auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decrypt } from "@/adapters/crypto";
import { GOOGLE_CALENDAR_SCOPE } from "@/adapters/google-oauth";
import {
  buildAuthConfig,
  DEMO_PROVIDER_ID,
  DEMO_USER_FALLBACK_ID,
  encryptingAdapter,
  MOCK_DEV_SECRET,
  resolveAuthSecret,
  resolveDemoUser,
  type AuthDeps,
} from "@/server/auth-config";
import type { Db } from "@/server/db/client";
import { accounts, users } from "@/server/db/schema";
import { parseEnv } from "@/server/env";
import { insertInvite, getInvite } from "@/server/repos/invites";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const KEY = randomBytes(32).toString("base64");

type Callbacks = NonNullable<NextAuthConfig["callbacks"]>;
type Events = NonNullable<NextAuthConfig["events"]>;
const signInCb = (c: NextAuthConfig, arg: Record<string, unknown>) =>
  (c.callbacks!.signIn as Callbacks["signIn"])!(arg as never);
const jwtCb = (c: NextAuthConfig, arg: Record<string, unknown>) =>
  (c.callbacks!.jwt as Callbacks["jwt"])!(arg as never);
const sessionCb = (c: NextAuthConfig, arg: Record<string, unknown>) =>
  (c.callbacks!.session as Callbacks["session"])!(arg as never);
const signInEvent = (c: NextAuthConfig, arg: Record<string, unknown>) =>
  (c.events!.signIn as Events["signIn"])!(arg as never);

interface ProviderLike {
  id: string;
  options?: { id?: string; authorization?: { params?: Record<string, string> } };
}
const providers = (c: NextAuthConfig) => c.providers as unknown as ProviderLike[];

function deps(env: Record<string, string>, over: Partial<AuthDeps> = {}): AuthDeps {
  return {
    env: parseEnv(env),
    getDb: () => {
      throw new Error("no database in this test");
    },
    readInviteCode: async () => null,
    clearInviteCode: async () => {},
    ...over,
  };
}

describe("auth config in mock mode", () => {
  it("offers only the demo provider and a dev-only secret", () => {
    const c = buildAuthConfig(deps({ MOCK_MODE: "1" }));
    // Auth.js merges options.id over the base id when it parses providers.
    expect(providers(c).map((p) => p.options?.id ?? p.id)).toEqual([DEMO_PROVIDER_ID]);
    expect(c.secret).toBe(MOCK_DEV_SECRET);
    expect(c.session?.strategy).toBe("jwt");
    expect(c.pages?.signIn).toBe("/signin");
    expect(c.adapter).toBeUndefined();
  });

  it("prefers AUTH_SECRET when set", () => {
    expect(resolveAuthSecret(parseEnv({ MOCK_MODE: "1", AUTH_SECRET: "real" }))).toBe("real");
    expect(resolveAuthSecret(parseEnv({}))).toBeUndefined();
  });

  it("refuses mock mode on a production deployment", () => {
    expect(() => buildAuthConfig(deps({ MOCK_MODE: "1" }, { vercelEnv: "production" }))).toThrow(
      /MOCK_MODE/,
    );
    expect(() => buildAuthConfig(deps({ MOCK_MODE: "1" }, { vercelEnv: "preview" }))).not.toThrow();
  });

  it("signs in as the demo user without a database", async () => {
    const user = await resolveDemoUser(parseEnv({ MOCK_MODE: "1" }), () => {
      throw new Error("unused");
    });
    expect(user).toEqual({
      id: DEMO_USER_FALLBACK_ID,
      name: "Demo Student",
      email: "demo@example.com",
    });
  });

  it("only accepts the demo provider and carries the user id into the session", async () => {
    const c = buildAuthConfig(deps({ MOCK_MODE: "1" }));
    expect(await signInCb(c, { user: {}, account: { provider: DEMO_PROVIDER_ID } })).toBe(true);
    expect(await signInCb(c, { user: {}, account: { provider: "google" } })).toBe(false);
    const token = await jwtCb(c, { token: {}, user: { id: "u1" } });
    expect(token).toMatchObject({ sub: "u1" });
    const session = await sessionCb(c, {
      session: { user: { email: "demo@example.com" }, expires: "" },
      token: { sub: "u1" },
    });
    expect(session).toMatchObject({ user: { id: "u1" } });
  });
});

describe("auth config with a database", () => {
  let t: TestDb;
  let db: Db;
  beforeEach(async () => {
    t = await createTestDb();
    db = t.db;
  });
  afterEach(async () => {
    await t.close();
  });

  it("signs in as the seeded demo user when DATABASE_URL is set", async () => {
    const env = parseEnv({ MOCK_MODE: "1", DATABASE_URL: "postgres://test" });
    const a = await resolveDemoUser(env, () => db);
    const b = await resolveDemoUser(env, () => db);
    expect(a.id).toBe(b.id);
    expect(a.id).not.toBe(DEMO_USER_FALLBACK_ID);
    const rows = await db.select().from(users).where(eq(users.email, "demo@example.com"));
    expect(rows).toHaveLength(1);
  });

  const realEnv = {
    AUTH_SECRET: "s",
    AUTH_GOOGLE_ID: "id",
    AUTH_GOOGLE_SECRET: "secret",
    TOKEN_ENC_KEY: KEY,
    ADMIN_EMAILS: "admin@example.com",
  };

  it("configures Google for calendar read access with offline consent", () => {
    const c = buildAuthConfig(deps(realEnv, { getDb: () => db }));
    const [google] = providers(c);
    expect(google?.id).toBe("google");
    expect(google?.options?.authorization?.params).toMatchObject({
      access_type: "offline",
      prompt: "consent",
      scope: `openid email profile ${GOOGLE_CALENDAR_SCOPE}`,
    });
    expect(c.adapter).toBeDefined();
  });

  it("requires TOKEN_ENC_KEY outside mock mode", () => {
    expect(() =>
      buildAuthConfig(deps({ ...realEnv, TOKEN_ENC_KEY: "" }, { getDb: () => db })),
    ).toThrow(/TOKEN_ENC_KEY/);
  });

  it("runs the invite gate on Google sign-in", async () => {
    await insertInvite(db, { code: "FIRST-ONE", usesLeft: 1 });
    const clear = vi.fn(async () => {});
    let code: string | null = null;
    const c = buildAuthConfig(
      deps(realEnv, { getDb: () => db, readInviteCode: async () => code, clearInviteCode: clear }),
    );
    const google = { provider: "google", providerAccountId: "g1", type: "oidc" };
    const newUser = { user: { email: "new@example.edu" }, account: google, profile: {} };

    expect(await signInCb(c, newUser)).toBe("/signin?error=no_code");
    code = "first-one";
    expect(await signInCb(c, newUser)).toBe(true);
    expect(clear).toHaveBeenCalledOnce();
    expect((await getInvite(db, "FIRST-ONE"))?.usesLeft).toBe(0);
    expect(await signInCb(c, { ...newUser, user: { email: "next@example.edu" } })).toBe(
      "/signin?error=bad_code",
    );

    await insertUser(db, "returning@example.edu");
    expect(await signInCb(c, { ...newUser, user: { email: "returning@example.edu" } })).toBe(true);
    expect(
      await signInCb(c, {
        ...newUser,
        user: { email: "x@example.edu" },
        profile: { email_verified: false },
      }),
    ).toBe("/signin?error=no_email");
    expect(await signInCb(c, { ...newUser, account: { provider: "demo" } })).toBe(false);
  });

  it("lets ADMIN_EMAILS in on first sign-in with no code, a used-up code, or a typo", async () => {
    await insertInvite(db, { code: "USED-UP", usesLeft: 0 });
    let code: string | null = null;
    const clear = vi.fn(async () => {});
    const c = buildAuthConfig(
      deps(realEnv, { getDb: () => db, readInviteCode: async () => code, clearInviteCode: clear }),
    );
    const admin = {
      user: { email: "Admin@Example.com" },
      account: { provider: "google", providerAccountId: "g-admin", type: "oidc" },
      profile: {},
    };
    for (const typed of [null, "USED-UP", "!!"]) {
      code = typed;
      expect(await signInCb(c, admin)).toBe(true);
    }
    expect(clear).toHaveBeenCalledTimes(3);
    expect((await getInvite(db, "USED-UP"))?.usesLeft).toBe(0);
    code = "!!";
    expect(await signInCb(c, { ...admin, user: { email: "new@example.edu" } })).toBe(
      "/signin?error=bad_code",
    );
  });

  it("encrypts the refresh token when the account is first linked", async () => {
    const adapter = encryptingAdapter(db, KEY);
    const user = await adapter.createUser!({
      id: "ignored",
      email: "new@example.edu",
      emailVerified: null,
      name: "New",
    });
    await adapter.linkAccount!({
      userId: user.id,
      type: "oidc",
      provider: "google",
      providerAccountId: "g-42",
      refresh_token: "1//plain-refresh",
      access_token: "ya29.a",
      expires_at: 2000000000,
    });
    const [row] = await db.select().from(accounts).where(eq(accounts.providerAccountId, "g-42"));
    expect(row?.refresh_token).not.toBe("1//plain-refresh");
    expect(decrypt(row!.refresh_token!, KEY)).toBe("1//plain-refresh");
  });

  it("re-saves tokens on each sign-in and flags a missing calendar scope", async () => {
    const user = await insertUser(db, "student@example.edu");
    await db.insert(accounts).values({
      userId: user.id,
      type: "oidc",
      provider: "google",
      providerAccountId: "g-7",
      needsReauth: true,
    });
    const c = buildAuthConfig(deps(realEnv, { getDb: () => db }));
    const account = {
      provider: "google",
      providerAccountId: "g-7",
      access_token: "ya29.new",
      expires_at: 2000000000,
      refresh_token: "1//new-refresh",
      scope: `openid email profile ${GOOGLE_CALENDAR_SCOPE}`,
    };
    await signInEvent(c, { user, account });
    let [row] = await db.select().from(accounts).where(eq(accounts.providerAccountId, "g-7"));
    expect(row).toMatchObject({
      access_token: "ya29.new",
      expires_at: 2000000000,
      needsReauth: false,
    });
    expect(decrypt(row!.refresh_token!, KEY)).toBe("1//new-refresh");

    await signInEvent(c, {
      user,
      account: { ...account, refresh_token: undefined, scope: "openid email profile" },
    });
    [row] = await db.select().from(accounts).where(eq(accounts.providerAccountId, "g-7"));
    expect(row?.needsReauth).toBe(true);
    // The stored refresh token is kept when Google does not send a new one.
    expect(decrypt(row!.refresh_token!, KEY)).toBe("1//new-refresh");
  });
});
