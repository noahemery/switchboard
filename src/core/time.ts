/**
 * Timezone-safe date helpers. All scheduling math happens in the user's IANA timezone.
 * Clock strings ("HH:mm") are wall-clock times; "elapsed" minutes are real minutes since
 * local midnight, which differ from clock minutes on DST change days.
 */
import type { HHMM, YMD } from "./types";

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const p2 = (n: number) => String(n).padStart(2, "0");

export const isHHMM = (t: unknown): t is HHMM => typeof t === "string" && TIME_RE.test(t);

/** Clock minutes since midnight ("09:30" -> 570). Ignores DST. */
export function clockMinutes(t: HHMM): number {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Clock minutes to "HH:mm", wrapping at 24 hours. */
export function hhmm(min: number): HHMM {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
}

/** "13:05" -> "1:05p" (v4 format). Non-times pass through. */
export function fmt12(t: string | null | undefined): string {
  if (!t || !TIME_RE.test(t)) return t ?? "";
  const [h, m] = t.split(":").map(Number) as [number, number];
  return `${((h + 11) % 12) + 1}:${p2(m)}${h < 12 ? "a" : "p"}`;
}

/** Bedtime in minutes, with times before noon counted as after midnight (v4 bedM). */
export function bedMinutes(t: string | null | undefined): number | null {
  if (!t || !TIME_RE.test(t)) return null;
  const m = clockMinutes(t);
  return m < 720 ? m + 1440 : m;
}

/** Minutes to "h:mma" via fmt12; "–" for missing (v4 fmtM). */
export function fmtMinutes(m: number | null | undefined): string {
  if (m == null || Number.isNaN(m)) return "–";
  return fmt12(hhmm(Math.round(m) % 1440));
}

// Timezone math uses Intl directly. date-fns-tz's formatInTimeZone goes through the host's
// local time and mis-formats wall times that the host's own zone skips at DST.
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Wall-clock fields of an instant in tz. */
function wallParts(ms: number, tz: string) {
  const p: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(ms)))
    if (part.type !== "literal") p[part.type] = Number(part.value);
  return {
    y: p.year!,
    mo: p.month!,
    d: p.day!,
    h: p.hour! % 24,
    mi: p.minute!,
    s: p.second!,
  };
}

/** Offset of tz from UTC at an instant, in ms. */
function offsetMs(ms: number, tz: string): number {
  const w = wallParts(ms, tz);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

const ymdParts = (date: YMD) => date.split("-").map(Number) as [number, number, number];

/**
 * The instant a local wall-clock time on a date occurs in tz. For a time skipped by a
 * spring-forward change the result is some nearby instant; use isRealLocalTime to detect it.
 */
export function localToInstant(date: YMD, t: HHMM, tz: string): Date {
  const [y, mo, d] = ymdParts(date);
  const wall = Date.UTC(y, mo - 1, d, Math.floor(clockMinutes(t) / 60), clockMinutes(t) % 60);
  const first = wall - offsetMs(wall, tz);
  const second = wall - offsetMs(first, tz);
  return new Date(second);
}

/** An instant as local date and time in tz. */
export function instantToLocal(iso: string | Date, tz: string): { date: YMD; time: HHMM } {
  const ms = typeof iso === "string" ? new Date(iso).getTime() : iso.getTime();
  const w = wallParts(ms, tz);
  return { date: `${w.y}-${p2(w.mo)}-${p2(w.d)}`, time: `${p2(w.h)}:${p2(w.mi)}` };
}

/** False for wall-clock times skipped by a spring-forward change. */
export function isRealLocalTime(date: YMD, t: HHMM, tz: string): boolean {
  const back = instantToLocal(localToInstant(date, t, tz), tz);
  return back.date === date && back.time === t;
}

/** Real minutes from local midnight to t on date (DST aware). */
export function elapsedMinutes(date: YMD, t: HHMM, tz: string): number {
  const midnight = localToInstant(date, "00:00", tz).getTime();
  return Math.round((localToInstant(date, t, tz).getTime() - midnight) / 60000);
}

/** Inverse of elapsedMinutes: the wall-clock time `min` real minutes after local midnight. */
export function elapsedToClock(date: YMD, min: number, tz: string): HHMM {
  const midnight = localToInstant(date, "00:00", tz).getTime();
  return instantToLocal(new Date(midnight + min * 60000), tz).time;
}

/** Real length of the local day in minutes (1380, 1440, or 1500 around DST). */
export function dayLengthMinutes(date: YMD, tz: string): number {
  const start = localToInstant(date, "00:00", tz).getTime();
  const end = localToInstant(addDaysYmd(date, 1), "00:00", tz).getTime();
  return Math.round((end - start) / 60000);
}

const utcNoon = (date: YMD) => {
  const [y, m, d] = ymdParts(date);
  return new Date(Date.UTC(y, m - 1, d, 12));
};

export function addDaysYmd(date: YMD, n: number): YMD {
  const d = utcNoon(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 0 = Sunday. */
export const weekdayOf = (date: YMD): number => utcNoon(date).getUTCDay();

/** "Tuesday, Oct 6" */
export function dayLabel(date: YMD): string {
  const d = utcNoon(date);
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** "Tue 10/6" */
export function shortDay(date: YMD): string {
  const d = utcNoon(date);
  return `${WEEKDAYS[d.getUTCDay()]!.slice(0, 3)} ${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}
