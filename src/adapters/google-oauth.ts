/**
 * Google OAuth helpers shared by Auth.js and the calendar adapter.
 * fetch is injected so token refresh can be unit tested against recorded responses.
 */

export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
export const GOOGLE_SCOPES = `openid email profile ${GOOGLE_CALENDAR_SCOPE}`;
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The user must sign in with Google again (refresh token revoked, expired, or scope missing). */
export class ReauthRequiredError extends Error {
  constructor(message = "Google access needs to be reconnected.") {
    super(message);
    this.name = "ReauthRequiredError";
  }
}

/** Google is down, rate limiting, or unreachable. Safe to fall back to cached data. */
export class GoogleUnavailableError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GoogleUnavailableError";
  }
}

export interface RefreshedToken {
  accessToken: string;
  /** Unix seconds. */
  expiresAt: number;
  /** Google only returns this when it rotates the refresh token. */
  refreshToken?: string;
  scope?: string;
}

export async function refreshGoogleToken(opts: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetch: FetchLike;
  now: () => Date;
}): Promise<RefreshedToken> {
  let res: Response;
  try {
    res = await opts.fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: opts.clientId,
        client_secret: opts.clientSecret,
        grant_type: "refresh_token",
        refresh_token: opts.refreshToken,
      }).toString(),
    });
  } catch (err) {
    throw new GoogleUnavailableError(`Token refresh failed: ${(err as Error).message}`);
  }

  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const error = typeof body.error === "string" ? body.error : "";
    // invalid_grant: revoked, expired, or password changed. unauthorized_client: client changed.
    if (error === "invalid_grant" || error === "unauthorized_client" || res.status === 401) {
      throw new ReauthRequiredError(`Token refresh rejected: ${error || res.status}`);
    }
    throw new GoogleUnavailableError(`Token refresh failed: ${error || res.status}`, res.status);
  }

  const accessToken = body.access_token;
  const expiresIn = Number(body.expires_in ?? 3600);
  if (typeof accessToken !== "string") {
    throw new GoogleUnavailableError("Token refresh returned no access_token");
  }
  return {
    accessToken,
    expiresAt:
      Math.floor(opts.now().getTime() / 1000) + (Number.isFinite(expiresIn) ? expiresIn : 3600),
    ...(typeof body.refresh_token === "string" ? { refreshToken: body.refresh_token } : {}),
    ...(typeof body.scope === "string" ? { scope: body.scope } : {}),
  };
}

export function hasCalendarScope(scope: string | null | undefined): boolean {
  return (scope ?? "").split(/\s+/).includes(GOOGLE_CALENDAR_SCOPE);
}
