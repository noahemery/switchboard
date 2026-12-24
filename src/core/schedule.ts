/**
 * Which scheduled jobs are due for one user at an instant (T9). Pure: the tick service in
 * src/server/tick.ts loads settings and plans, asks this module what is due, and claims each
 * job in tick_log so it runs once.
 *
 * Jobs belong to a plan date D (the tick_log date):
 * - plan: wake minus 15 minutes on D (the previous evening when wake is just after midnight)
 * - wake: wake on D
 * - shutdown: bed target minus 60 minutes; a bed target before noon is after midnight (D+1)
 * - block:HH:mm: each block start on D, only when nudges are on
 * - meal:HH:mm: the end of each meal block on D, only when meal reminders are on; the tick
 *   skips it when food was logged since an hour before the meal
 *
 * A job is due from its time until LATE_LIMIT_MIN later (block nudges: BLOCK_LATE_LIMIT_MIN),
 * never before. All times are wall-clock times in the user's timezone, converted with the
 * DST-aware helpers in time.ts; a time skipped by spring forward maps to a nearby instant.
 */
import {
  addDaysYmd,
  bedMinutes,
  clockMinutes,
  fmt12,
  instantToLocal,
  localToInstant,
} from "./time";
import type { Block, HHMM, YMD } from "./types";

/** How late a run may still do a day job (plan, wake, shutdown). */
export const LATE_LIMIT_MIN = 60;
/** Block nudges are only useful near the block start: the 5-minute cron window plus slack. */
export const BLOCK_LATE_LIMIT_MIN = 10;
export const PLAN_LEAD_MIN = 15;
export const SHUTDOWN_LEAD_MIN = 60;
/** A meal reminder goes out at the meal block's end and is still useful for this long. */
export const MEAL_LATE_LIMIT_MIN = 45;
/** Food logged this long before a meal block starts counts as that meal. */
export const MEAL_LOGGED_LEAD_MIN = 60;

export interface ScheduleSettings {
  tz: string;
  wake: HHMM;
  bedTarget: HHMM;
  nudges: boolean;
  /** Reminders to log food after meal blocks. */
  mealNudges?: boolean;
}

export type DayJobKind = "plan" | "wake" | "shutdown";

export interface ScheduledJob {
  /** tick_log kind: "plan", "wake", "shutdown", or "block:HH:mm". */
  kind: string;
  date: YMD;
  dueAt: Date;
  lateLimitMin: number;
  /** Set for block nudges. */
  block?: { index: number; start: HHMM; end: HHMM; title: string };
}

const MIN = 60_000;

/** True when `now` is at or after the job's time and no more than its late limit after. */
export function isDue(job: ScheduledJob, now: Date): boolean {
  const late = now.getTime() - job.dueAt.getTime();
  return late >= 0 && late <= job.lateLimitMin * MIN;
}

/** Plan dates whose jobs could be due at `now`: the local date and the days on either side. */
export function candidateDates(now: Date, tz: string): YMD[] {
  const today = instantToLocal(now, tz).date;
  return [addDaysYmd(today, -1), today, addDaysYmd(today, 1)];
}

/** The plan, wake, and shutdown jobs for plan date `date`, in run order. */
export function dayJobs(date: YMD, s: ScheduleSettings): ScheduledJob[] {
  const wakeAt = localToInstant(date, s.wake, s.tz);
  const bed = bedMinutes(s.bedTarget) ?? clockMinutes(s.bedTarget);
  const bedDate = bed >= 1440 ? addDaysYmd(date, 1) : date;
  const bedAt = localToInstant(bedDate, s.bedTarget, s.tz);
  const job = (kind: DayJobKind, at: number): ScheduledJob => ({
    kind,
    date,
    dueAt: new Date(at),
    lateLimitMin: LATE_LIMIT_MIN,
  });
  return [
    job("plan", wakeAt.getTime() - PLAN_LEAD_MIN * MIN),
    job("wake", wakeAt.getTime()),
    job("shutdown", bedAt.getTime() - SHUTDOWN_LEAD_MIN * MIN),
  ];
}

/** Block-start nudge jobs for a plan's blocks on `date` (none when nudges are off). */
export function blockJobs(date: YMD, blocks: Block[], s: ScheduleSettings): ScheduledJob[] {
  if (!s.nudges) return [];
  const seen = new Set<string>();
  const jobs: ScheduledJob[] = [];
  blocks.forEach((b, index) => {
    const kind = `block:${b.start}`;
    if (seen.has(kind)) return;
    seen.add(kind);
    jobs.push({
      kind,
      date,
      dueAt: localToInstant(date, b.start, s.tz),
      lateLimitMin: BLOCK_LATE_LIMIT_MIN,
      block: { index, start: b.start, end: b.end, title: b.title },
    });
  });
  return jobs;
}

/** Meal reminder jobs: one at the end of each meal block on `date` (none when off). */
export function mealJobs(date: YMD, blocks: Block[], s: ScheduleSettings): ScheduledJob[] {
  if (!s.mealNudges) return [];
  const seen = new Set<string>();
  return blocks.flatMap((b, index) => {
    const kind = `meal:${b.start}`;
    if (b.kind !== "meal" || seen.has(kind)) return [];
    seen.add(kind);
    return [
      {
        kind,
        date,
        dueAt: localToInstant(date, b.end, s.tz),
        lateLimitMin: MEAL_LATE_LIMIT_MIN,
        block: { index, start: b.start, end: b.end, title: b.title },
      },
    ];
  });
}

/** Meal reminders due at `now`, from the latest plan blocks per plan date. */
export function dueMealJobs(
  now: Date,
  s: ScheduleSettings,
  blocksByDate: ReadonlyMap<YMD, Block[]>,
): ScheduledJob[] {
  return sortDue(
    [...blocksByDate].flatMap(([date, blocks]) => mealJobs(date, blocks, s)),
    now,
  );
}

/** Food logged at or after this instant counts as having logged the meal. */
export function mealLoggedSince(job: ScheduledJob, tz: string): Date {
  const start = localToInstant(job.date, job.block?.start ?? "00:00", tz);
  return new Date(start.getTime() - MEAL_LOGGED_LEAD_MIN * MIN);
}

/** "Log Lunch": the reminder after a meal block, with what they usually eat then. */
export function mealPayload(job: ScheduledJob, usual?: string | null): PushPayload {
  const title = job.block?.title.trim() || "Your meal";
  return {
    title: `Log ${title}`,
    body: usual
      ? `Tap to log it. Around now you usually have ${usual}.`
      : "Tap to log it in a few seconds while you remember.",
    url: "/food",
    tag: `meal-${job.date}-${job.block?.start ?? ""}`,
  };
}

/** Day jobs due at `now` across the candidate dates, oldest first. */
export function dueDayJobs(now: Date, s: ScheduleSettings): ScheduledJob[] {
  return sortDue(
    candidateDates(now, s.tz).flatMap((d) => dayJobs(d, s)),
    now,
  );
}

/** Block nudges due at `now`, from the latest plan blocks per plan date. */
export function dueBlockJobs(
  now: Date,
  s: ScheduleSettings,
  blocksByDate: ReadonlyMap<YMD, Block[]>,
): ScheduledJob[] {
  const jobs = [...blocksByDate].flatMap(([date, blocks]) => blockJobs(date, blocks, s));
  return sortDue(jobs, now);
}

function sortDue(jobs: ScheduledJob[], now: Date): ScheduledJob[] {
  return jobs.filter((j) => isDue(j, now)).sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/**
 * The wire format for a push: Declarative Web Push (Safari 18.4+ on iPhone shows the
 * `notification` member itself if the service worker fails to), plus the flat fields older
 * service workers read. `origin` makes `navigate` absolute, as the format expects.
 */
export function pushWire(p: PushPayload, origin: string) {
  return {
    web_push: 8030,
    notification: {
      title: p.title,
      body: p.body,
      navigate: new URL(p.url, origin).href,
      tag: p.tag,
      lang: "en-US",
      dir: "ltr",
      silent: false,
    },
    ...p,
  };
}

/** Notification text for a job. `headline` is the day's plan headline, if there is a plan. */
export function pushPayload(
  job: ScheduledJob,
  s: Pick<ScheduleSettings, "bedTarget">,
  headline?: string | null,
): PushPayload {
  if (job.block) {
    return {
      title: job.block.title,
      body: `Starting now, ${fmt12(job.block.start)} to ${fmt12(job.block.end)}.`,
      url: "/today",
      tag: `block-${job.date}-${job.block.start}`,
    };
  }
  if (job.kind === "shutdown") {
    return {
      title: "Time To Shut Down",
      body: `Bedtime target is ${fmt12(s.bedTarget)}. Take five minutes to close out today.`,
      url: "/shutdown",
      tag: `shutdown-${job.date}`,
    };
  }
  return {
    title: "Good Morning",
    body: headline?.trim()
      ? `Your plan is ready: ${headline.trim()}`
      : "Open Switchboard to start your day.",
    url: "/today",
    tag: `wake-${job.date}`,
  };
}
