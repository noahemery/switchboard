/**
 * Auth.js configuration, built per request so `npm run build` never needs secrets or a database.
 *
 * - Real mode: Google provider (calendar.readonly, offline access, consent prompt), Drizzle
 *   adapter, refresh tokens encrypted with TOKEN_ENC_KEY, invite gate on first sign-in.
 * - Mock mode (MOCK_MODE=1): a single "demo" credentials provider that signs in as the seeded
 *   demo user without Google. Never allowed on a Vercel production deployment.
 *
 * Sessions are JWTs (credentials sign-in requires it); tokens for Google stay in `accounts`.
 */
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import type { Adapter } from "next-auth/adapters";
import type { NextAuthConfig, User } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import demoUserFixture from "@fixtures/demo-user.json";
import { encrypt } from "@/adapters/crypto";
import { GOOGLE_SCOPES, hasCalendarScope } from "@/adapters/google-oauth";
import { mockDb, type Db } from "@/server/db/client";
import { accounts, sessions, users, verificationTokens } from "@/server/db/schema";
import type { Env } from "@/server/env";
import { admitSignIn } from "@/server/invite-gate";
import { saveSignInTokens } from "@/server/repos/accounts";
import { upsertUserByEmail } from "@/server/repos/users";

/** Dev-only signing secret used when MOCK_MODE=1 and AUTH_SECRET is unset. Not secret. */
export const MOCK_DEV_SECRET = "switchboard-mock-mode-dev-only-secret-not-for-production";
export const DEMO_PROVIDER_ID = "demo";
export const DEMO_USER_FALLBACK_ID = "demo-user";

export interface AuthDeps {
  env: Env;
  getDb: () => Db;
  /** Invite code the sign-in page stored before redirecting to Google. */
  readInviteCode: () => Promise<string | null>;
  clearInviteCode: () => Promise<void>;
  /** process.env.VERCEL_ENV */
  vercelEnv?: string;
}

export function assertSafeMode(env: Env, vercelEnv: string | undefined): void {
  if (env.MOCK_MODE && vercelEnv === "production") {
    throw new Error("MOCK_MODE must not be enabled on a production deployment.");
  }
}

export function resolveAuthSecret(env: Env, vercelEnv?: string): string | undefined {
  assertSafeMode(env, vercelEnv);
  if (env.AUTH_SECRET) return env.AUTH_SECRET;
  return env.MOCK_MODE ? MOCK_DEV_SECRET : undefined;
}

/**
 * The demo user for mock sign-in: the seeded row when a database is configured or the mock-mode
 * PGlite database is running.
 */
export async function resolveDemoUser(env: Env, getDb: () => Db, fresh = false): Promise<User> {
  const { name, email } = demoUserFixture.user;
  if (!env.DATABASE_URL && !mockDb()) return { id: DEMO_USER_FALLBACK_ID, name, email };
  // "Try As A New User": a brand-new account with no settings, so onboarding runs.
  const row = fresh
    ? await upsertUserByEmail(getDb(), {
        name: "New Student",
        email: `new-${crypto.randomUUID().slice(0, 8)}@example.com`,
      })
    : await upsertUserByEmail(getDb(), { name, email });
  return { id: row.id, name: row.name, email: row.email };
}

/** Drizzle adapter that encrypts the refresh token before it is first written. */
export function encryptingAdapter(db: Db, encKey: string): Adapter {
  const base = DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  });
  return {
    ...base,
    linkAccount: (account) =>
      base.linkAccount!({
        ...account,
        refresh_token: account.refresh_token ? encrypt(account.refresh_token, encKey) : undefined,
      }),
  };
}

export function buildAuthConfig(deps: AuthDeps): NextAuthConfig {
  const { env } = deps;
  const secret = resolveAuthSecret(env, deps.vercelEnv);

  const shared: NextAuthConfig = {
    secret,
    trustHost: true,
    session: { strategy: "jwt" },
    pages: { signIn: "/signin", error: "/signin" },
    providers: [],
    callbacks: {
      jwt({ token, user }) {
        if (user?.id) token.sub = user.id;
        return token;
      },
      session({ session, token }) {
        if (token.sub && session.user) session.user.id = token.sub;
        return session;
      },
    },
  };

  if (env.MOCK_MODE) {
    return {
      ...shared,
      providers: [
        Credentials({
          id: DEMO_PROVIDER_ID,
          name: "Demo",
          credentials: { fresh: {} },
          authorize: (c) => resolveDemoUser(env, deps.getDb, c?.fresh === "1"),
        }),
      ],
      callbacks: {
        ...shared.callbacks,
        signIn: ({ account }) => account?.provider === DEMO_PROVIDER_ID,
      },
    };
  }

  const encKey = env.TOKEN_ENC_KEY;
  if (!encKey) throw new Error("TOKEN_ENC_KEY is not set. See .env.example.");
  const db = deps.getDb();

  return {
    ...shared,
    adapter: encryptingAdapter(db, encKey),
    providers: [
      Google({
        clientId: env.AUTH_GOOGLE_ID,
        clientSecret: env.AUTH_GOOGLE_SECRET,
        authorization: {
          params: {
            scope: GOOGLE_SCOPES,
            access_type: "offline",
            prompt: "consent",
            include_granted_scopes: "true",
          },
        },
      }),
    ],
    callbacks: {
      ...shared.callbacks,
      async signIn({ user, account, profile }) {
        if (account?.provider !== "google") return false;
        if (profile && profile.email_verified === false) return "/signin?error=no_email";
        const result = await admitSignIn(db, {
          email: user.email,
          code: await deps.readInviteCode(),
          adminEmails: env.ADMIN_EMAILS,
        });
        if (!result.ok) return `/signin?error=${result.reason}`;
        await deps.clearInviteCode();
        return true;
      },
    },
    events: {
      // Runs after the user and account rows exist. Re-saves tokens on every sign-in so a
      // reconnect clears needs_reauth and picks up the new refresh token.
      async signIn({ account }) {
        if (account?.provider !== "google" || !account.providerAccountId) return;
        await saveSignInTokens(db, {
          providerAccountId: account.providerAccountId,
          accessToken: account.access_token,
          expiresAt: account.expires_at,
          encryptedRefreshToken: account.refresh_token
            ? encrypt(account.refresh_token, encKey)
            : undefined,
          scope: account.scope,
          needsReauth: !hasCalendarScope(account.scope),
        });
      },
    },
  };
}
