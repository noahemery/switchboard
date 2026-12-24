import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import calendarList from "@fixtures/google/calendar-list.json";
import calendarListPage2 from "@fixtures/google/calendar-list-page2.json";
import error401 from "@fixtures/google/error-401.json";
import error404 from "@fixtures/google/error-404.json";
import error429 from "@fixtures/google/error-429.json";
import errorInsufficientScope from "@fixtures/google/error-insufficient-scope.json";
import errorRateLimit from "@fixtures/google/error-rate-limit.json";
import eventsClubs from "@fixtures/google/events-clubs.json";
import eventsPrimary from "@fixtures/google/events-primary.json";
import eventsPrimaryPage2 from "@fixtures/google/events-primary-page2.json";
import tokenInvalidGrant from "@fixtures/google/token-invalid-grant.json";
import tokenRefresh from "@fixtures/google/token-refresh.json";
import { createGoogleCalendar, datesInRange, mapGoogleEvent } from "@/adapters/calendar/google";
import { decrypt, encrypt } from "@/adapters/crypto";
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_TOKEN_URL,
  ReauthRequiredError,
  refreshGoogleToken,
} from "@/adapters/google-oauth";
import type { Db } from "@/server/db/client";
import { accounts, settings } from "@/server/db/schema";
import { getGoogleAccount } from "@/server/repos/accounts";
import { readCalendarCache } from "@/server/repos/calendar-cache";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const KEY = randomBytes(32).toString("base64");
const NOW = new Date("2026-10-05T12:00:00Z");
const NOW_SEC = Math.floor(NOW.getTime() / 1000);
const TZ = "America/Chicago";
const CLUBS = "clubs.student@group.calendar.google.com";
// 2026-10-05 local day in Chicago (UTC-5).
const FROM = new Date("2026-10-05T05:00:00Z");
const TO = new Date("2026-10-06T05:00:00Z");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

interface Call {
  url: string;
  init?: RequestInit;
}
type Route = (url: URL, init?: RequestInit) => Response | Promise<Response> | undefined;

/** Fake fetch: each route may answer; unanswered requests fail the test. */
function fakeFetch(...routes: Route[]) {
  const calls: Call[] = [];
  const fetch = async (input: string, init?: RequestInit) => {
    calls.push({ url: input, init });
    const url = new URL(input);
    for (const r of routes) {
      const res = await r(url, init);
      if (res) return res;
    }
    throw new Error(`Unexpected request: ${input}`);
  };
  return { fetch, calls };
}

const isEvents = (url: URL, calendarId: string) =>
  url.pathname === `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;

/** Healthy Google: primary (two pages) and clubs. */
const healthy: Route = (url) => {
  if (isEvents(url, "primary")) {
    return json(url.searchParams.get("pageToken") ? eventsPrimaryPage2 : eventsPrimary);
  }
  if (isEvents(url, CLUBS)) return json(eventsClubs);
  if (url.pathname === "/calendar/v3/users/me/calendarList") {
    return json(url.searchParams.get("pageToken") ? calendarListPage2 : calendarList);
  }
  return undefined;
};

const tokenOk: Route = (url) => (url.href === GOOGLE_TOKEN_URL ? json(tokenRefresh) : undefined);

let t: TestDb;
let db: Db;
let userId: string;

async function seedAccount(over: Partial<typeof accounts.$inferInsert> = {}) {
  await db.insert(accounts).values({
    userId,
    type: "oidc",
    provider: "google",
    providerAccountId: "1098765432101234567890",
    refresh_token: encrypt("1//0g-original-refresh", KEY),
    access_token: "ya29.valid",
    expires_at: NOW_SEC + 3000,
    scope: `openid email profile ${GOOGLE_CALENDAR_SCOPE}`,
    ...over,
  });
}

function adapter(fetch: ReturnType<typeof fakeFetch>["fetch"]) {
  return createGoogleCalendar({
    db,
    fetch,
    now: () => NOW,
    clientId: "client-id.apps.googleusercontent.com",
    clientSecret: "client-secret",
    encKey: KEY,
  });
}

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = (await insertUser(db, "student@example.edu")).id;
  await db.insert(settings).values({ userId, tz: TZ, calendarIds: ["primary", CLUBS] });
});

afterEach(async () => {
  await t.close();
});

describe("mapGoogleEvent", () => {
  it("maps all-day events to local midnights, including a DST change day", () => {
    const e = mapGoogleEvent(
      { id: "x", summary: "Fall Back", start: { date: "2026-11-01" }, end: { date: "2026-11-02" } },
      "primary",
      TZ,
    );
    // 25-hour day: CDT midnight to CST midnight.
    expect(e).toMatchObject({
      allDay: true,
      start: "2026-11-01T05:00:00.000Z",
      end: "2026-11-02T06:00:00.000Z",
    });
  });

  it("skips cancelled, declined, and working-location events; untitled events are Busy", () => {
    const items = eventsPrimary.items as Parameters<typeof mapGoogleEvent>[0][];
    const mapped = items.map((e) => mapGoogleEvent(e, "primary", TZ)?.title ?? null);
    expect(mapped).toEqual([
      "Midterm Week",
      null,
      "Fall Career Fair",
      "Calculus II",
      null,
      null,
      "Busy",
    ]);
  });

  it("defaults a missing all-day end to one day and fixes zero-length events", () => {
    expect(mapGoogleEvent({ id: "a", start: { date: "2026-10-05" } }, "p", TZ)?.end).toBe(
      "2026-10-06T05:00:00.000Z",
    );
    const zero = mapGoogleEvent(
      {
        id: "b",
        start: { dateTime: "2026-10-05T10:00:00Z" },
        end: { dateTime: "2026-10-05T10:00:00Z" },
      },
      "p",
      TZ,
    );
    expect(zero?.end).toBe("2026-10-05T10:01:00.000Z");
  });
});

describe("datesInRange", () => {
  it("lists touched dates and only fully covered ones as full", () => {
    expect(datesInRange(FROM, TO, TZ)).toEqual({ touched: ["2026-10-05"], full: ["2026-10-05"] });
    const partial = datesInRange(new Date("2026-10-05T17:00:00Z"), TO, TZ);
    expect(partial).toEqual({ touched: ["2026-10-05"], full: [] });
  });
});

describe("refreshGoogleToken", () => {
  it("posts the refresh grant and returns the new token and expiry", async () => {
    const { fetch, calls } = fakeFetch(tokenOk);
    const r = await refreshGoogleToken({
      refreshToken: "rt",
      clientId: "id",
      clientSecret: "secret",
      fetch,
      now: () => NOW,
    });
    expect(r).toMatchObject({ accessToken: tokenRefresh.access_token, expiresAt: NOW_SEC + 3599 });
    const body = new URLSearchParams(String(calls[0]!.init!.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("rt");
    expect(calls[0]!.init!.method).toBe("POST");
  });

  it("throws ReauthRequiredError on invalid_grant", async () => {
    const { fetch } = fakeFetch(() => json(tokenInvalidGrant, 400));
    await expect(
      refreshGoogleToken({
        refreshToken: "rt",
        clientId: "id",
        clientSecret: "s",
        fetch,
        now: () => NOW,
      }),
    ).rejects.toBeInstanceOf(ReauthRequiredError);
  });
});

describe("google calendar adapter", () => {
  it("lists visible calendars across pages, primary first", async () => {
    await seedAccount();
    const { fetch, calls } = fakeFetch(healthy);
    const cals = await adapter(fetch).listCalendars(userId);
    expect(cals).toEqual([
      { id: "student@example.edu", name: "student@example.edu", primary: true, color: "#4285f4" },
      { id: CLUBS, name: "Clubs", primary: false, color: "#0b8043" },
      {
        id: "en.usa#holiday@group.v.calendar.google.com",
        name: "Holidays in United States",
        primary: false,
        color: "#16a765",
      },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.init!.headers).toMatchObject({ authorization: "Bearer ya29.valid" });
  });

  it("lists events across selected calendars and caches the day", async () => {
    await seedAccount();
    const { fetch, calls } = fakeFetch(healthy);
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);

    expect(res.source).toBe("live");
    expect(res.needsReauth).toBe(false);
    expect(res.warnings).toEqual([]);
    expect(res.events.map((e) => [e.title, e.start, e.end, e.allDay, e.calendarId])).toEqual([
      ["Midterm Week", "2026-10-04T05:00:00.000Z", "2026-10-09T05:00:00.000Z", true, "primary"],
      ["Fall Career Fair", "2026-10-05T05:00:00.000Z", "2026-10-06T05:00:00.000Z", true, "primary"],
      ["Calculus II", "2026-10-05T14:00:00.000Z", "2026-10-05T14:50:00.000Z", false, "primary"],
      ["Busy", "2026-10-05T19:00:00.000Z", "2026-10-05T20:00:00.000Z", false, "primary"],
      ["Library Shift", "2026-10-05T20:00:00.000Z", "2026-10-05T23:00:00.000Z", false, "primary"],
      ["Robotics Club", "2026-10-05T23:30:00.000Z", "2026-10-06T01:00:00.000Z", false, CLUBS],
    ]);
    expect(res.events.find((e) => e.title === "Calculus II")?.location).toBe("Math Building 110");

    const first = new URL(calls[0]!.url);
    expect(first.searchParams.get("timeMin")).toBe(FROM.toISOString());
    expect(first.searchParams.get("timeMax")).toBe(TO.toISOString());
    expect(first.searchParams.get("singleEvents")).toBe("true");
    expect(calls).toHaveLength(3); // primary page 1, page 2, clubs

    const cache = await readCalendarCache(db, userId, ["2026-10-05"]);
    expect(cache).toHaveLength(1);
    expect(cache[0]!.events).toHaveLength(6);
    expect(cache[0]!.fetchedAt.toISOString()).toBe(NOW.toISOString());
  });

  it("uses the primary calendar when none are selected", async () => {
    await seedAccount();
    await db.update(settings).set({ calendarIds: [] });
    const { fetch, calls } = fakeFetch(healthy);
    const events = await adapter(fetch).listEvents(userId, FROM, TO);
    expect(events.every((e) => e.calendarId === "primary")).toBe(true);
    expect(calls.every((c) => isEvents(new URL(c.url), "primary"))).toBe(true);
  });

  it("does not cache a partial day", async () => {
    await seedAccount();
    const { fetch } = fakeFetch(healthy);
    await adapter(fetch).fetchEvents(userId, new Date("2026-10-05T17:00:00Z"), TO);
    expect(await readCalendarCache(db, userId, ["2026-10-05"])).toEqual([]);
  });

  it("refreshes an expired access token and saves it", async () => {
    await seedAccount({ access_token: "ya29.expired", expires_at: NOW_SEC - 10 });
    const { fetch, calls } = fakeFetch(tokenOk, healthy);
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res.source).toBe("live");

    expect(calls[0]!.url).toBe(GOOGLE_TOKEN_URL);
    const body = new URLSearchParams(String(calls[0]!.init!.body));
    expect(body.get("refresh_token")).toBe("1//0g-original-refresh");
    expect(calls[1]!.init!.headers).toMatchObject({
      authorization: `Bearer ${tokenRefresh.access_token}`,
    });
    // Later calls reuse the new token without refreshing again.
    expect(calls.filter((c) => c.url === GOOGLE_TOKEN_URL)).toHaveLength(1);

    const acct = await getGoogleAccount(db, userId);
    expect(acct?.access_token).toBe(tokenRefresh.access_token);
    expect(acct?.expires_at).toBe(NOW_SEC + 3599);
    expect(decrypt(acct!.refresh_token!, KEY)).toBe("1//0g-original-refresh");
  });

  it("stores a rotated refresh token encrypted", async () => {
    await seedAccount({ expires_at: NOW_SEC - 10 });
    const rotated: Route = (url) =>
      url.href === GOOGLE_TOKEN_URL
        ? json({ ...tokenRefresh, refresh_token: "1//0g-rotated" })
        : undefined;
    const { fetch } = fakeFetch(rotated, healthy);
    await adapter(fetch).fetchEvents(userId, FROM, TO);
    const acct = await getGoogleAccount(db, userId);
    expect(acct?.refresh_token).not.toContain("rotated");
    expect(decrypt(acct!.refresh_token!, KEY)).toBe("1//0g-rotated");
  });

  it("retries once with a fresh token after a 401", async () => {
    await seedAccount();
    let rejected = false;
    const firstCall401: Route = () => {
      if (rejected) return undefined;
      rejected = true;
      return json(error401, 401);
    };
    const { fetch, calls } = fakeFetch(tokenOk, firstCall401, healthy);
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res.source).toBe("live");
    expect(res.events).toHaveLength(6);
    expect(calls.map((c) => (c.url === GOOGLE_TOKEN_URL ? "token" : "api"))).toEqual([
      "api",
      "token",
      "api",
      "api",
      "api",
    ]);
    expect((await getGoogleAccount(db, userId))?.needsReauth).toBe(false);
  });

  it("marks needs_reauth when a fresh token still gets a 401", async () => {
    await seedAccount();
    const { fetch } = fakeFetch(tokenOk, () => json(error401, 401));
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res).toMatchObject({ source: "none", needsReauth: true, events: [] });
    expect((await getGoogleAccount(db, userId))?.needsReauth).toBe(true);
  });

  it("marks needs_reauth on invalid_grant and falls back to the cached day", async () => {
    await seedAccount();
    // Fill the cache with a healthy fetch first.
    await adapter(fakeFetch(healthy).fetch).fetchEvents(userId, FROM, TO);
    await db.update(accounts).set({ expires_at: NOW_SEC - 10 });

    const { fetch } = fakeFetch((url) =>
      url.href === GOOGLE_TOKEN_URL ? json(tokenInvalidGrant, 400) : undefined,
    );
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res.source).toBe("cache");
    expect(res.needsReauth).toBe(true);
    expect(res.events).toHaveLength(6);
    expect(res.warnings[0]).toMatch(/reconnected in Settings/);
    expect((await getGoogleAccount(db, userId))?.needsReauth).toBe(true);
  });

  it("does not call Google at all while needs_reauth is set", async () => {
    await seedAccount({ needsReauth: true });
    const { fetch, calls } = fakeFetch(healthy);
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(calls).toHaveLength(0);
    expect(res).toMatchObject({ source: "none", needsReauth: true });
    await expect(adapter(fetch).listCalendars(userId)).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("marks needs_reauth when the calendar scope was not granted", async () => {
    await seedAccount();
    const { fetch } = fakeFetch(() => json(errorInsufficientScope, 403));
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res.needsReauth).toBe(true);
    expect((await getGoogleAccount(db, userId))?.needsReauth).toBe(true);
  });

  it.each([
    ["403 rate limit", () => json(errorRateLimit, 403)],
    ["429", () => json(error429, 429)],
    ["500", () => json({ error: { code: 500, message: "Backend Error" } }, 500)],
    [
      "network error",
      () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("falls back to the cache on %s without needing reauth", async (_name, failing) => {
    await seedAccount();
    await adapter(fakeFetch(healthy).fetch).fetchEvents(userId, FROM, TO);

    const { fetch } = fakeFetch(failing as Route);
    // Only the afternoon: cached events are filtered to the range.
    const res = await adapter(fetch).fetchEvents(userId, new Date("2026-10-05T19:30:00Z"), TO);
    expect(res.source).toBe("cache");
    expect(res.needsReauth).toBe(false);
    expect(res.events.map((e) => e.title)).toEqual([
      "Midterm Week",
      "Fall Career Fair",
      "Busy",
      "Library Shift",
      "Robotics Club",
    ]);
    expect(res.warnings[0]).toMatch(/did not respond.*saved 2026-10-05 7:00a/);
    expect((await getGoogleAccount(db, userId))?.needsReauth).toBe(false);
  });

  it("returns no events with a warning on an outage with nothing cached", async () => {
    await seedAccount();
    const { fetch } = fakeFetch(() => json(error429, 429));
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res).toMatchObject({ source: "none", needsReauth: false, events: [] });
    expect(res.warnings[0]).toMatch(/No saved events/);
  });

  it("skips a selected calendar that no longer exists", async () => {
    await seedAccount();
    const { fetch } = fakeFetch(
      (url) => (isEvents(url, CLUBS) ? json(error404, 404) : undefined),
      healthy,
    );
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res.source).toBe("live");
    expect(res.events.map((e) => e.calendarId)).not.toContain(CLUBS);
    expect(res.warnings).toHaveLength(1);
  });

  it("treats a user with no Google account as needing reauth", async () => {
    const { fetch, calls } = fakeFetch(healthy);
    const res = await adapter(fetch).fetchEvents(userId, FROM, TO);
    expect(res.needsReauth).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
