/**
 * Google Calendar adapter (read only).
 *
 * - Tokens come from the user's `accounts` row; the refresh token is stored encrypted.
 * - Expired access tokens are refreshed against Google's token endpoint. A rejected refresh
 *   (invalid_grant) or a 401 after a fresh token marks `accounts.needs_reauth`.
 * - Every full local day fetched is saved to `calendar_cache`. On an outage, rate limit, or
 *   revoked access, fetchEvents falls back to the cached days and says so in `warnings`.
 */
import { decrypt, encrypt } from "@/adapters/crypto";
import {
  GoogleUnavailableError,
  ReauthRequiredError,
  refreshGoogleToken,
  type FetchLike,
} from "@/adapters/google-oauth";
import { addDaysYmd, fmt12, instantToLocal, isHHMM, localToInstant, DATE_RE } from "@/core/time";
import type { CalEvent } from "@/core/types";
import { getDb, type Db } from "@/server/db/client";
import { getEnv } from "@/server/env";
import { getGoogleAccount, setNeedsReauth, updateGoogleTokens } from "@/server/repos/accounts";
import { readCalendarCache, writeCalendarCache } from "@/server/repos/calendar-cache";
import { getSettings } from "@/server/repos/settings";
import type { CalendarAdapter, CalendarFetch, CalendarInfo } from "./types";

export const CALENDAR_API = "https://www.googleapis.com/calendar/v3";

export interface GoogleCalendarDeps {
  db: Db;
  fetch: FetchLike;
  now: () => Date;
  clientId: string;
  clientSecret: string;
  /** TOKEN_ENC_KEY */
  encKey: string;
}

class CalendarNotFoundError extends Error {}

/** Shapes of the Google Calendar API v3 fields we read. */
interface GDateTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}
export interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  eventType?: string;
  start?: GDateTime;
  end?: GDateTime;
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
}
interface GoogleCalendarListEntry {
  id: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  backgroundColor?: string;
  hidden?: boolean;
  deleted?: boolean;
}

/** Event types that are not real time commitments. */
const SKIP_EVENT_TYPES = new Set(["workingLocation", "birthday"]);
const REAUTH_REASONS = new Set([
  "insufficientPermissions",
  "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
  "authError",
  "PERMISSION_DENIED",
]);

/** Maps one Google event to a CalEvent in the user's timezone. Returns null for events to skip. */
export function mapGoogleEvent(e: GoogleEvent, calendarId: string, tz: string): CalEvent | null {
  if (e.status === "cancelled") return null;
  if (e.eventType && SKIP_EVENT_TYPES.has(e.eventType)) return null;
  if (e.attendees?.some((a) => a.self && a.responseStatus === "declined")) return null;

  let start: Date;
  let end: Date;
  let allDay = false;
  if (e.start?.date && DATE_RE.test(e.start.date)) {
    allDay = true;
    const endDate =
      e.end?.date && DATE_RE.test(e.end.date) ? e.end.date : addDaysYmd(e.start.date, 1);
    start = localToInstant(e.start.date, "00:00", tz);
    end = localToInstant(endDate, "00:00", tz);
  } else if (e.start?.dateTime && e.end?.dateTime) {
    start = new Date(e.start.dateTime);
    end = new Date(e.end.dateTime);
  } else {
    return null;
  }
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end <= start) end = new Date(start.getTime() + 60_000);

  return {
    id: e.id,
    title: e.summary?.trim() || "Busy",
    start: start.toISOString(),
    end: end.toISOString(),
    allDay,
    ...(e.location ? { location: e.location } : {}),
    calendarId,
  };
}

/** Local dates in tz that [from, to) touches, and which of them it fully covers. */
export function datesInRange(from: Date, to: Date, tz: string) {
  const touched: string[] = [];
  const full: string[] = [];
  const last = instantToLocal(new Date(Math.max(from.getTime(), to.getTime() - 1)), tz).date;
  let d = instantToLocal(from, tz).date;
  for (let i = 0; i < 400 && d <= last; i++, d = addDaysYmd(d, 1)) {
    touched.push(d);
    const dayStart = localToInstant(d, "00:00", tz);
    const dayEnd = localToInstant(addDaysYmd(d, 1), "00:00", tz);
    if (from <= dayStart && to >= dayEnd) full.push(d);
  }
  return { touched, full };
}

const overlaps = (e: CalEvent, from: Date, to: Date) =>
  new Date(e.end) > from && new Date(e.start) < to;

function dedupeSort(events: CalEvent[]): CalEvent[] {
  const seen = new Set<string>();
  const out: CalEvent[] = [];
  for (const e of events) {
    const key = `${e.id}|${e.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

function resolveDeps(o: Partial<GoogleCalendarDeps>): GoogleCalendarDeps {
  const env = () => getEnv();
  return {
    db: o.db ?? getDb(),
    fetch: o.fetch ?? ((input, init) => fetch(input, init)),
    now: o.now ?? (() => new Date()),
    clientId: o.clientId ?? env().AUTH_GOOGLE_ID ?? "",
    clientSecret: o.clientSecret ?? env().AUTH_GOOGLE_SECRET ?? "",
    encKey: o.encKey ?? env().TOKEN_ENC_KEY ?? "",
  };
}

export function createGoogleCalendar(overrides: Partial<GoogleCalendarDeps> = {}): CalendarAdapter {
  let resolved: GoogleCalendarDeps | undefined;
  // Resolved on first use so importing this module never needs env or a database.
  const deps = () => (resolved ??= resolveDeps(overrides));

  async function markReauth(userId: string, err: ReauthRequiredError): Promise<never> {
    await setNeedsReauth(deps().db, userId, true);
    throw err;
  }

  async function accessToken(userId: string, force: boolean): Promise<string> {
    const { db, now, encKey, clientId, clientSecret } = deps();
    const acct = await getGoogleAccount(db, userId);
    if (!acct) throw new ReauthRequiredError("No Google account is linked.");
    if (acct.needsReauth) throw new ReauthRequiredError();

    const nowSec = Math.floor(now().getTime() / 1000);
    if (!force && acct.access_token && (acct.expires_at ?? 0) - 60 > nowSec) {
      return acct.access_token;
    }
    if (!acct.refresh_token) {
      return markReauth(userId, new ReauthRequiredError("No refresh token is stored."));
    }
    if (!encKey || !clientId || !clientSecret) {
      throw new Error("TOKEN_ENC_KEY, AUTH_GOOGLE_ID, and AUTH_GOOGLE_SECRET must be set.");
    }
    let refreshToken: string;
    try {
      refreshToken = decrypt(acct.refresh_token, encKey);
    } catch {
      return markReauth(userId, new ReauthRequiredError("Stored refresh token is unreadable."));
    }

    try {
      const fresh = await refreshGoogleToken({
        refreshToken,
        clientId,
        clientSecret,
        fetch: deps().fetch,
        now,
      });
      await updateGoogleTokens(db, userId, {
        accessToken: fresh.accessToken,
        expiresAt: fresh.expiresAt,
        ...(fresh.refreshToken
          ? { encryptedRefreshToken: encrypt(fresh.refreshToken, encKey) }
          : {}),
        ...(fresh.scope ? { scope: fresh.scope } : {}),
      });
      return fresh.accessToken;
    } catch (err) {
      if (err instanceof ReauthRequiredError) return markReauth(userId, err);
      throw err;
    }
  }

  /** GET a Calendar API URL, refreshing the token once on a 401. */
  async function getJson(userId: string, url: string): Promise<Record<string, unknown>> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await accessToken(userId, attempt > 0);
      let res: Response;
      try {
        res = await deps().fetch(url, {
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        });
      } catch (err) {
        throw new GoogleUnavailableError(`Calendar request failed: ${(err as Error).message}`);
      }
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok) return body;

      const error = (body.error ?? {}) as {
        status?: string;
        errors?: Array<{ reason?: string }>;
      };
      const reason = error.errors?.[0]?.reason ?? error.status ?? "";
      if (res.status === 401) {
        if (attempt === 0) continue;
        return markReauth(userId, new ReauthRequiredError("Google rejected a fresh token."));
      }
      if (res.status === 403 && REAUTH_REASONS.has(reason)) {
        return markReauth(userId, new ReauthRequiredError(`Calendar access denied: ${reason}`));
      }
      if (res.status === 404) throw new CalendarNotFoundError(url);
      // 403 rateLimitExceeded / userRateLimitExceeded, 429, 5xx.
      throw new GoogleUnavailableError(
        `Calendar request failed: ${res.status} ${reason}`.trim(),
        res.status,
      );
    }
    throw new GoogleUnavailableError("Calendar request failed after retry.");
  }

  async function listCalendars(userId: string): Promise<CalendarInfo[]> {
    const out: CalendarInfo[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ maxResults: "250" });
      if (pageToken) q.set("pageToken", pageToken);
      const body = await getJson(userId, `${CALENDAR_API}/users/me/calendarList?${q}`);
      for (const c of (body.items ?? []) as GoogleCalendarListEntry[]) {
        if (c.deleted || c.hidden) continue;
        out.push({
          id: c.id,
          name: c.summaryOverride || c.summary || c.id,
          primary: c.primary === true,
          ...(c.backgroundColor ? { color: c.backgroundColor } : {}),
        });
      }
      pageToken = typeof body.nextPageToken === "string" ? body.nextPageToken : undefined;
      if (!pageToken) break;
    }
    return out.sort(
      (a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name),
    );
  }

  async function listCalendarEvents(
    userId: string,
    calendarId: string,
    from: Date,
    to: Date,
    tz: string,
  ): Promise<CalEvent[]> {
    const out: CalEvent[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "250",
      });
      if (pageToken) q.set("pageToken", pageToken);
      const url = `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${q}`;
      const body = await getJson(userId, url);
      for (const e of (body.items ?? []) as GoogleEvent[]) {
        const mapped = mapGoogleEvent(e, calendarId, tz);
        if (mapped && overlaps(mapped, from, to)) out.push(mapped);
      }
      pageToken = typeof body.nextPageToken === "string" ? body.nextPageToken : undefined;
      if (!pageToken) break;
    }
    return out;
  }

  async function fetchEvents(userId: string, from: Date, to: Date): Promise<CalendarFetch> {
    const { db, now } = deps();
    const s = await getSettings(db, userId);
    const tz = s?.tz ?? "UTC";
    const calendarIds = s?.calendarIds?.length ? s.calendarIds : ["primary"];
    const { touched, full } = datesInRange(from, to, tz);

    try {
      const events: CalEvent[] = [];
      const warnings: string[] = [];
      for (const id of calendarIds) {
        try {
          events.push(...(await listCalendarEvents(userId, id, from, to, tz)));
        } catch (err) {
          if (!(err instanceof CalendarNotFoundError)) throw err;
          warnings.push("One of your selected calendars is gone. Check calendars in Settings.");
        }
      }
      const all = dedupeSort(events);
      if (full.length > 0) {
        const days = full.map((date) => {
          const dayStart = localToInstant(date, "00:00", tz);
          const dayEnd = localToInstant(addDaysYmd(date, 1), "00:00", tz);
          return { date, events: all.filter((e) => overlaps(e, dayStart, dayEnd)) };
        });
        await writeCalendarCache(db, userId, days, now());
      }
      return { events: all, source: "live", needsReauth: false, warnings };
    } catch (err) {
      if (!(err instanceof ReauthRequiredError) && !(err instanceof GoogleUnavailableError)) {
        throw err;
      }
      const needsReauth = err instanceof ReauthRequiredError;
      const cached = await readCalendarCache(db, userId, touched);
      const events = dedupeSort(
        cached.flatMap((c) => c.events).filter((e) => overlaps(e, from, to)),
      );
      const lead = needsReauth
        ? "Google Calendar needs to be reconnected in Settings."
        : "Google Calendar did not respond.";
      if (cached.length === 0) {
        return {
          events: [],
          source: "none",
          needsReauth,
          warnings: [`${lead} No saved events for this day, so calendar events are missing.`],
        };
      }
      const oldest = cached.reduce(
        (a, c) => (c.fetchedAt < a ? c.fetchedAt : a),
        cached[0]!.fetchedAt,
      );
      const at = instantToLocal(oldest, tz);
      const when = isHHMM(at.time) ? `${at.date} ${fmt12(at.time)}` : at.date;
      return {
        events,
        source: "cache",
        needsReauth,
        warnings: [`${lead} Using calendar events saved ${when}; they may be out of date.`],
      };
    }
  }

  return {
    listCalendars,
    async listEvents(userId, from, to) {
      return (await fetchEvents(userId, from, to)).events;
    },
    fetchEvents,
  };
}
