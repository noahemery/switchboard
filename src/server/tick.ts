/**
 * Scheduled work for every user, run by an external cron every 5 minutes via POST /api/tick.
 * Which jobs are due comes from src/core/schedule.ts; each job is claimed in tick_log first, so
 * a double or overlapping run does nothing the second time. One user's failure never stops
 * the others.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { sendPush, type PushResult, type PushSubscriptionKeys } from "@/adapters/push";
import {
  candidateDates,
  dueBlockJobs,
  dueDayJobs,
  dueMealJobs,
  mealLoggedSince,
  mealPayload,
  pushPayload,
  pushWire,
  type PushPayload,
  type ScheduledJob,
  type ScheduleSettings,
} from "@/core/schedule";
import type { Block, YMD } from "@/core/types";
import type { Db } from "@/server/db/client";
import { serverNow } from "@/server/clock";
import { defaultDirectorDeps, DirectorError, generatePlan } from "@/server/director";
import { getEnv } from "@/server/env";
import { usualAt } from "@/server/food";
import { loggedSince } from "@/server/repos/food";
import { getLatestPlan } from "@/server/repos/plans";
import {
  deletePushSubscriptionById,
  listPushSubscriptions,
} from "@/server/repos/push-subscriptions";
import { listScheduleSettings } from "@/server/repos/settings";
import { claimTick, releaseTick } from "@/server/repos/tick-log";

export interface TickResult {
  planned: number;
  pushed: number;
  skipped: number;
}

export interface TickDeps {
  db: Db;
  /** Generates and saves the plan for a user and date (the Director). */
  generate: (userId: string, date: YMD) => Promise<unknown>;
  send: (sub: PushSubscriptionKeys, payload: PushPayload) => Promise<PushResult>;
}

/** `origin` is the app's public origin; with it, pushes go out in the declarative format. */
export function defaultTickDeps(now: Date, origin?: string): TickDeps {
  const director = { ...defaultDirectorDeps(), now: () => now };
  return {
    db: director.db,
    generate: (userId, date) => generatePlan(userId, date, {}, director),
    send: (sub, payload) => sendPush(sub, origin ? pushWire(payload, origin) : payload),
  };
}

type Sub = Awaited<ReturnType<typeof listPushSubscriptions>>[number];

/** Runs every due job for every user with settings. */
export async function runTick(
  now: Date,
  deps: TickDeps = defaultTickDeps(now),
): Promise<TickResult> {
  const result: TickResult = { planned: 0, pushed: 0, skipped: 0 };
  const users = await listScheduleSettings(deps.db);
  for (const u of users) {
    try {
      await tickUser(now, u, deps, result);
    } catch (err) {
      result.skipped++;
      console.error(`[tick] user ${u.userId} failed:`, err);
    }
  }
  return result;
}

async function tickUser(
  now: Date,
  s: ScheduleSettings & { userId: string },
  deps: TickDeps,
  result: TickResult,
): Promise<void> {
  const { db } = deps;
  const { userId } = s;
  let subs: Sub[] | undefined;
  const subscriptions = async () => (subs ??= await listPushSubscriptions(db, userId));

  const push = async (job: ScheduledJob, payload: () => Promise<PushPayload>) => {
    // No device to notify: leave the job unclaimed so nothing is recorded.
    if ((await subscriptions()).length === 0) return void result.skipped++;
    if (!(await claimTick(db, userId, job.kind, job.date))) return void result.skipped++;
    const body = await payload();
    let delivered = false;
    for (const sub of await subscriptions()) {
      const r = await deps.send(sub, body);
      if (r.ok) delivered = true;
      else if (r.gone) await deletePushSubscriptionById(db, sub.id);
      else console.warn(`[tick] push to user ${userId} failed: ${r.error}`);
    }
    subs = undefined;
    if (delivered) result.pushed++;
    else result.skipped++;
  };

  const headline = async (date: YMD) => (await getLatestPlan(db, userId, date))?.plan.headline;

  for (const job of dueDayJobs(now, s)) {
    if (job.kind === "plan") await planJob(job, userId, deps, result);
    else await push(job, async () => pushPayload(job, s, await headline(job.date)));
  }

  if (!s.nudges && !s.mealNudges) return;
  const blocksByDate = new Map<YMD, Block[]>();
  for (const date of candidateDates(now, s.tz)) {
    const saved = await getLatestPlan(db, userId, date);
    if (saved) blocksByDate.set(date, saved.plan.blocks);
  }
  for (const job of dueBlockJobs(now, s, blocksByDate)) {
    await push(job, async () => pushPayload(job, s));
  }
  for (const job of dueMealJobs(now, s, blocksByDate)) {
    // Already logged this meal: no reminder (and nothing claimed, so this stays quiet).
    if (await loggedSince(db, userId, job.date, mealLoggedSince(job, s.tz))) {
      result.skipped++;
      continue;
    }
    await push(job, async () => mealPayload(job, await usualAt(db, userId, now, job.block!.start)));
  }
}

/**
 * The pre-wake plan. Skipped when a plan already exists for the date (for example one made at
 * Shutdown with Plan Tomorrow). Cap, budget, and planning failures keep the claim so the tick
 * does not retry every 5 minutes; other errors release it so a later tick can retry.
 */
async function planJob(
  job: ScheduledJob,
  userId: string,
  deps: TickDeps,
  result: TickResult,
): Promise<void> {
  const { db } = deps;
  if (!(await claimTick(db, userId, job.kind, job.date))) return void result.skipped++;
  if (await getLatestPlan(db, userId, job.date)) return void result.skipped++;
  try {
    await deps.generate(userId, job.date);
    result.planned++;
  } catch (err) {
    result.skipped++;
    if (err instanceof DirectorError) {
      console.warn(`[tick] plan for user ${userId} on ${job.date}: ${err.code}`);
      return;
    }
    await releaseTick(db, userId, job.kind, job.date);
    throw err;
  }
}

/** Constant-time check of `Authorization: Bearer <CRON_SECRET>`. False when no secret is set. */
export function isCronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header?.startsWith("Bearer ")) return false;
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(header.slice("Bearer ".length)), digest(secret));
}

/** POST /api/tick: auth, run, and report counts. */
export async function handleTickRequest(
  req: Request,
  opts: {
    secret?: string;
    run?: (now: Date) => Promise<TickResult>;
    now?: () => Date;
  } = {},
): Promise<Response> {
  const secret = "secret" in opts ? opts.secret : getEnv().CRON_SECRET;
  if (!isCronAuthorized(req.headers.get("authorization"), secret))
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const now = (opts.now ?? serverNow)();
  try {
    const origin = new URL(req.url).origin;
    const r = await (opts.run ?? ((n: Date) => runTick(n, defaultTickDeps(n, origin))))(now);
    return Response.json({ ok: true, ...r });
  } catch (err) {
    console.error("[tick] failed:", err);
    return Response.json({ ok: false, error: "tick_failed" }, { status: 500 });
  }
}
