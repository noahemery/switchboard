/**
 * Drive level (SPEC.md): how tightly the Director packs the day. Steady / Ambitious / All-Out
 * keep about 20% / 12% / 6% of free time as buffer, pull in 0 / 1 / 2 stretch tasks, and push
 * skipped work gently to hard. Sleep floor and meals are never cut at any level. Pure.
 */
import { fixedSlots } from "./validate";
import { clockMinutes } from "./time";
import type { DirectorContext, DriveLevel } from "./types";

export interface DriveProfile {
  label: string;
  /** Share of free time left unscheduled. */
  bufferPct: number;
  /** Tasks beyond what is due or high priority to pull in when there is room. */
  stretchTasks: number;
  /** How the prompt describes pushing skipped work. */
  push: string;
}

export const DRIVE: Record<DriveLevel, DriveProfile> = {
  steady: {
    label: "Steady",
    bufferPct: 0.2,
    stretchTasks: 0,
    push: "Bring skipped work back gently: reschedule it once, and drop it from today if the day is already full.",
  },
  ambitious: {
    label: "Ambitious",
    bufferPct: 0.12,
    stretchTasks: 1,
    push: "Bring skipped work back firmly: reschedule it today when there is room and say so in the Top 3 if it was skipped twice.",
  },
  all_out: {
    label: "All-Out",
    bufferPct: 0.06,
    stretchTasks: 2,
    push: "Push skipped work hard: put it back on today's plan first thing in the next open slot and keep it in the Top 3 until it is done.",
  },
};

export const driveOf = (level: DriveLevel | undefined | null): DriveProfile =>
  DRIVE[level ?? "steady"] ?? DRIVE.steady;

/**
 * Free minutes in the planning window (wake, or now on a replan, to day end) minus timed
 * calendar events, and the buffer minutes the Drive level keeps out of it.
 */
export function bufferMinutes(
  ctx: DirectorContext,
  opts: { fromNow?: string } = {},
): { free: number; buffer: number } {
  const s = ctx.settings;
  let start = clockMinutes(s.wake);
  if (opts.fromNow && clockMinutes(opts.fromNow) > start) start = clockMinutes(opts.fromNow);
  const end = clockMinutes(s.dayEnd) > start ? clockMinutes(s.dayEnd) : 23 * 60 + 59;
  let busy = 0;
  for (const slot of fixedSlots(ctx, opts)) {
    const a = Math.max(start, clockMinutes(slot.start));
    const b = Math.min(end, clockMinutes(slot.end));
    if (b > a) busy += b - a;
  }
  const free = Math.max(0, end - start - busy);
  return { free, buffer: Math.round((free * driveOf(s.drive).bufferPct) / 5) * 5 };
}

/** The Drive lines for the system prompt. */
export function driveRules(level: DriveLevel | undefined | null): string {
  const d = driveOf(level);
  const stretch =
    d.stretchTasks === 0
      ? "Do not pull in extra tasks beyond what is due soon or marked high."
      : `When there is room, pull in up to ${d.stretchTasks} stretch task${d.stretchTasks === 1 ? "" : "s"} beyond what is due soon or marked high.`;
  return `Drive level: ${d.label}. Keep about ${Math.round(d.bufferPct * 100)}% of free time unscheduled as buffer. ${stretch} ${d.push} Never cut sleep or meals at any Drive level.`;
}
