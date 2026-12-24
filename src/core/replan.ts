/**
 * "Replan from now": keep the part of the current plan that is already over and append the
 * newly validated rest of the day. Pure.
 */
import { LIMITS } from "./plan-schema";
import { elapsedMinutes, elapsedToClock } from "./time";
import type { Block, BlockOutcome, HHMM, Plan, YMD } from "./types";

export interface MergeResult {
  plan: Plan;
  /**
   * How many leading blocks of the previous plan were kept. They keep their indexes, so
   * outcomes keyed by index below this number still point at the same blocks.
   */
  kept: number;
}

/**
 * Keeps the leading blocks of `previous` that end at or before both `fromNow` and the start of
 * the first new block, then appends `next` (already validated with `fromNow`). Header fields
 * come from `next`, except the day's reading, which stays as it was.
 *
 * `keepIndex` is a block that must not be replaced (one just marked "Didn't Work"): when it is
 * the block running at the cutoff, it stays, cut short to end at the cutoff, so its outcome keeps
 * pointing at it.
 */
export function mergeReplan(
  previous: Plan | null | undefined,
  next: Plan,
  date: YMD,
  tz: string,
  fromNow: HHMM,
  keepIndex?: number,
): MergeResult {
  if (!previous) return { plan: next, kept: 0 };
  const el = (t: HHMM) => elapsedMinutes(date, t, tz);
  const firstNew = next.blocks[0];
  const cutoff = Math.min(el(fromNow), firstNew ? el(firstNew.start) : Infinity);
  let kept = 0;
  while (kept < previous.blocks.length && el(previous.blocks[kept]!.end) <= cutoff) kept++;
  const head: Block[] = previous.blocks.slice(0, kept);
  const running = previous.blocks[kept];
  if (keepIndex === kept && running && el(running.start) < cutoff) {
    head.push({ ...running, end: elapsedToClock(date, cutoff, tz) });
    kept++;
  }
  // Never go over the block limit: the kept past wins over the tail of the new plan.
  kept = Math.min(kept, LIMITS.blocks);
  const room = LIMITS.blocks - kept;
  return {
    plan: {
      ...next,
      blocks: [...head.slice(0, kept), ...next.blocks.slice(0, room)],
      reading: previous.reading ?? next.reading,
    },
    kept,
  };
}

/**
 * Moves outcomes from `previous` block indexes to `next` (Rebuild The Whole Day): an outcome
 * follows a block with the same title and start. Outcomes with no match are dropped.
 */
export function remapOutcomes(
  previous: Block[],
  next: Block[],
  outcomes: Record<string, BlockOutcome>,
): Record<string, BlockOutcome> {
  const out: Record<string, BlockOutcome> = {};
  const used = new Set<number>();
  for (const [k, o] of Object.entries(outcomes)) {
    const b = previous[Number(k)];
    if (!b) continue;
    const j = next.findIndex((n, i) => !used.has(i) && n.title === b.title && n.start === b.start);
    if (j < 0) continue;
    used.add(j);
    out[String(j)] = o;
  }
  return out;
}
