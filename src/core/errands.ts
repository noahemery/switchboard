/**
 * Errand routing (SPEC.md "Errands And Changing Plans"): orders stops to keep driving short
 * using the user's saved places and travel table, respecting opening hours, time windows, and
 * dependencies, and switching a stop to its fallback place once a place has failed. The
 * Director gets the route as a hint; validatePlan checks hours and dependencies. Pure.
 */
import { clockMinutes, fmt12, hhmm } from "./time";
import {
  WEEKDAYS,
  type HHMM,
  type Place,
  type TravelTime,
  type WeekHours,
  type Weekday,
  type YMD,
} from "./types";

/** Used when the travel table has no entry for a pair. */
export const DEFAULT_TRAVEL_MIN = 15;
/** A stop whose place closes within this many minutes of arrival goes first. */
const URGENT_SLACK_MIN = 60;

export interface Stop {
  taskId: string;
  title: string;
  /** First choice; null when the stop has no saved place. */
  placeId: string | null;
  fallbackPlaceIds: string[];
  dependsOn?: string | null;
  durationMin: number;
  windowStart?: HHMM | null;
  windowEnd?: HHMM | null;
}

export interface RouteInput {
  date: YMD;
  stops: Stop[];
  places: Place[];
  travel: TravelTime[];
  /** Where the user is now (home, or the stop that just failed). */
  startPlaceId: string | null;
  startTime: HHMM;
  /** Places already tried and failed, per task id. */
  failed?: Record<string, string[]>;
}

export interface RouteLeg {
  taskId: string;
  title: string;
  placeId: string;
  placeName: string;
  travelMin: number;
  /** True when the travel table had no time for this hop. */
  travelGuessed: boolean;
  arrive: HHMM;
  /** Time spent waiting for the place to open. */
  waitMin: number;
  start: HHMM;
  leave: HHMM;
  usedFallback: boolean;
  closes: HHMM | null;
}

export interface Route {
  legs: RouteLeg[];
  problems: string[];
}

export const weekdayOf = (date: YMD): Weekday =>
  WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]!;

/** Open intervals in minutes for a place on a date; null means no hours saved (always open). */
export function openIntervals(place: Place | undefined, date: YMD): Array<[number, number]> | null {
  if (!place?.hours || Object.keys(place.hours).length === 0) return null;
  const day = place.hours[weekdayOf(date)] ?? [];
  return day
    .map(([a, b]) => [clockMinutes(a), clockMinutes(b) || 24 * 60] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
}

/** Whether the place is open for the whole of start..end on the date. */
export function isOpenFor(place: Place | undefined, date: YMD, start: HHMM, end: HHMM): boolean {
  const iv = openIntervals(place, date);
  if (!iv) return true;
  const s = clockMinutes(start);
  const e = clockMinutes(end);
  return iv.some(([a, b]) => a <= s && e <= b);
}

/** "9:00a to 5:00p" for the date, "closed", or "" when no hours are saved. */
export function hoursText(place: Place | undefined, date: YMD): string {
  const iv = openIntervals(place, date);
  if (!iv) return "";
  if (!iv.length) return "closed";
  return iv.map(([a, b]) => `${fmt12(hhmm(a))} to ${fmt12(hhmm(b % 1440))}`).join(", ");
}

/** One-way minutes between two places (either direction counts), or null when unknown. */
export function travelMinutes(
  travel: TravelTime[],
  a: string | null,
  b: string | null,
): number | null {
  if (!a || !b) return null;
  if (a === b) return 0;
  const hit = travel.find((t) => (t.from === a && t.to === b) || (t.from === b && t.to === a));
  return hit ? hit.minutes : null;
}

/** The place a stop should use now: the first of its place and fallbacks not yet failed. */
export function currentPlace(
  stop: Stop,
  failed: string[] = [],
): { placeId: string | null; usedFallback: boolean } {
  const options = [stop.placeId, ...stop.fallbackPlaceIds].filter((x): x is string => !!x);
  const left = options.find((p) => !failed.includes(p));
  return { placeId: left ?? null, usedFallback: !!left && left !== stop.placeId };
}

interface Candidate {
  stop: Stop;
  placeId: string;
  usedFallback: boolean;
  travelMin: number;
  travelGuessed: boolean;
  arrive: number;
  start: number;
  feasible: boolean;
  slack: number;
  closes: number | null;
}

/**
 * Orders stops greedily: from where the user is, among stops whose dependencies are done, go
 * first to any place that closes soon, otherwise to the nearest (travel plus waiting). Stops
 * with no saved place are left out (they can happen anywhere). Problems list stops that cannot
 * fit their hours or window, and stops whose places have all failed.
 */
export function orderStops(input: RouteInput): Route {
  const { date, places, travel } = input;
  const byId = new Map(places.map((p) => [p.id, p]));
  const problems: string[] = [];
  const remaining: Array<{ stop: Stop; placeId: string; usedFallback: boolean }> = [];
  for (const stop of input.stops) {
    const tried = input.failed?.[stop.taskId] ?? [];
    const { placeId, usedFallback } = currentPlace(stop, tried);
    if (placeId && byId.has(placeId)) remaining.push({ stop, placeId, usedFallback });
    else if (stop.placeId || stop.fallbackPlaceIds.length)
      problems.push(`"${stop.title}": every saved place for it has already failed today.`);
  }
  const ids = new Set(remaining.map((r) => r.stop.taskId));
  const legs: RouteLeg[] = [];
  let here = input.startPlaceId;
  let now = clockMinutes(input.startTime);

  while (remaining.length) {
    const doneIds = new Set(legs.map((l) => l.taskId));
    const ready = remaining.filter(
      (r) => !r.stop.dependsOn || !ids.has(r.stop.dependsOn) || doneIds.has(r.stop.dependsOn),
    );
    // A dependency cycle: take everything rather than loop forever.
    const pool = ready.length ? ready : remaining;
    const cands: Candidate[] = pool.map(({ stop, placeId, usedFallback }) => {
      const known = travelMinutes(travel, here, placeId);
      const travelMin = known ?? (here ? DEFAULT_TRAVEL_MIN : 0);
      const arrive = now + travelMin;
      let start = arrive;
      if (stop.windowStart) start = Math.max(start, clockMinutes(stop.windowStart));
      const latestEnd = stop.windowEnd ? clockMinutes(stop.windowEnd) : 24 * 60;
      const iv = openIntervals(byId.get(placeId), date);
      let feasible = true;
      let closes: number | null = null;
      if (iv) {
        const fit = iv.find(
          ([a, b]) => Math.max(start, a) + stop.durationMin <= Math.min(b, latestEnd),
        );
        if (fit) {
          start = Math.max(start, fit[0]);
          closes = fit[1];
        } else feasible = false;
      } else if (start + stop.durationMin > latestEnd) feasible = false;
      const limit = Math.min(closes ?? 24 * 60, latestEnd);
      return {
        stop,
        placeId,
        usedFallback,
        travelMin,
        travelGuessed: known === null && !!here,
        arrive,
        start,
        feasible,
        slack: limit - (start + stop.durationMin),
        closes,
      };
    });
    const score = (c: Candidate) =>
      (c.feasible ? 0 : 1e6) +
      (c.feasible && c.slack < URGENT_SLACK_MIN ? 0 : 1e4) +
      (c.start - now);
    cands.sort((a, b) => score(a) - score(b) || a.travelMin - b.travelMin);
    const pick = cands[0]!;
    const place = byId.get(pick.placeId)!;
    if (!pick.feasible)
      problems.push(
        `"${pick.stop.title}" does not fit ${place.name}'s hours${pick.stop.windowEnd ? " or its time window" : ""} today.`,
      );
    const leave = pick.start + pick.stop.durationMin;
    legs.push({
      taskId: pick.stop.taskId,
      title: pick.stop.title,
      placeId: pick.placeId,
      placeName: place.name,
      travelMin: pick.travelMin,
      travelGuessed: pick.travelGuessed,
      arrive: hhmm(Math.min(pick.arrive, 1439)),
      waitMin: pick.start - pick.arrive,
      start: hhmm(Math.min(pick.start, 1439)),
      leave: hhmm(Math.min(leave, 1439)),
      usedFallback: pick.usedFallback,
      closes: pick.closes !== null ? hhmm(pick.closes % 1440) : null,
    });
    remaining.splice(
      remaining.findIndex((r) => r.stop.taskId === pick.stop.taskId),
      1,
    );
    here = pick.placeId;
    now = leave;
  }
  return { legs, problems };
}

/** The route as prompt lines for the Director. */
export function routeLines(route: Route, startName: string, startTime: HHMM): string[] {
  if (!route.legs.length) return [];
  const lines = [`Suggested errand route, starting at ${startName} around ${fmt12(startTime)}:`];
  route.legs.forEach((l, i) => {
    const bits = [
      `${l.travelMin} min ${l.travelGuessed ? "(guessed) " : ""}travel`,
      l.waitMin ? `waits ${l.waitMin} min for opening` : "",
      l.closes ? `closes ${fmt12(l.closes)}` : "",
      l.usedFallback ? "fallback place, the first choice did not work" : "",
    ].filter(Boolean);
    lines.push(
      `${i + 1}) ${l.title} at ${l.placeName} (placeId=${l.placeId}, taskId=${l.taskId}), about ${fmt12(l.start)} to ${fmt12(l.leave)}; ${bits.join(", ")}`,
    );
  });
  route.problems.forEach((p) => lines.push(`Problem: ${p}`));
  return lines;
}

/* ---------- place editing ---------- */

export const MAX_TAGS = 8;

/** "pharmacy, fuel pumps" -> ["pharmacy", "fuel pumps"], trimmed, unique, up to MAX_TAGS. */
export function parseTags(raw: string | string[] | null | undefined): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw ?? "").split(",");
  const out: string[] = [];
  for (const p of parts) {
    const t = p.replace(/\s+/g, " ").trim().slice(0, 30);
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, MAX_TAGS);
}

/**
 * Hours from the simple editor: the same open and close time on the picked days. No days
 * picked, or no times, means no hours saved (always open). A close at or before open is
 * refused.
 */
export function buildHours(
  days: string[],
  open: string | null | undefined,
  close: string | null | undefined,
): { ok: true; hours: WeekHours | null } | { ok: false; error: string } {
  const picked = WEEKDAYS.filter((d) => days.includes(d));
  if (!picked.length || !open || !close) return { ok: true, hours: null };
  if (!/^\d{2}:\d{2}$/.test(open) || !/^\d{2}:\d{2}$/.test(close))
    return { ok: false, error: "Hours must be times like 09:00." };
  if (clockMinutes(close) <= clockMinutes(open))
    return { ok: false, error: "Closing time must be after opening time." };
  const hours: WeekHours = {};
  for (const d of picked) hours[d] = [[open, close]];
  return { ok: true, hours };
}

const DAY_SHORT: Record<Weekday, string> = {
  sun: "Sun",
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
};

/** "Mon to Fri 9:00a to 5:00p", "Every day 8:00a to 9:00p", or "No hours saved". */
export function hoursSummary(hours: WeekHours | null | undefined): string {
  if (!hours || !Object.keys(hours).length) return "No hours saved";
  const groups = new Map<string, Weekday[]>();
  for (const d of WEEKDAYS) {
    const iv = hours[d];
    if (!iv?.length) continue;
    const k = iv.map(([a, b]) => `${fmt12(a)} to ${fmt12(b)}`).join(", ");
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  const parts = [...groups].map(([k, ds]) => {
    if (ds.length === 7) return `Every day ${k}`;
    const idx = ds.map((d) => WEEKDAYS.indexOf(d));
    const run = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
    const label =
      run && ds.length > 2
        ? `${DAY_SHORT[ds[0]!]} to ${DAY_SHORT[ds.at(-1)!]}`
        : ds.map((d) => DAY_SHORT[d]).join(", ");
    return `${label} ${k}`;
  });
  return parts.join("; ") || "Closed every day";
}
