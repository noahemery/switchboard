/**
 * LLM usage guard: per-user daily cap on plan generations, a global monthly budget, and
 * token and cost logging in `llm_usage`. Both limits are checked before calling the model.
 * The budget fails closed: if spend cannot be read, nothing is generated.
 */
import type { LlmUsage } from "@/adapters/llm";
import type { Db } from "@/server/db/client";
import { addUsage, getTotalCostBetween, getUsageForDay } from "@/server/repos/llm-usage";

/**
 * USD per million tokens. The one place prices live. Check against current Anthropic pricing
 * (see DECISIONS.md). Cache writes cost 1.25x input, cache reads 0.1x input.
 */
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-haiku-4-5": { input: 1, output: 5 },
  mock: { input: 0, output: 0 },
};
/** Unknown models are priced like the most expensive listed model so the budget stays safe. */
const FALLBACK_PRICE = { input: 4, output: 20 };

export function priceFor(model: string) {
  if (MODEL_PRICES[model]) return MODEL_PRICES[model];
  // Dated ids ("claude-haiku-4-5-20251001") use their base model's price.
  const base = Object.keys(MODEL_PRICES)
    .sort((a, b) => b.length - a.length)
    .find((k) => model.startsWith(`${k}-`));
  return base ? MODEL_PRICES[base]! : FALLBACK_PRICE;
}

export function estimateCostUsd(model: string, usage: LlmUsage): number {
  const p = priceFor(model);
  const write = usage.cacheWriteTokens ?? 0;
  const read = usage.cacheReadTokens ?? 0;
  const plain = Math.max(0, usage.inputTokens - write - read);
  const dollars =
    (plain * p.input +
      write * p.input * 1.25 +
      read * p.input * 0.1 +
      usage.outputTokens * p.output) /
    1_000_000;
  return Math.round(dollars * 10000) / 10000;
}

export type UsageBlock = { kind: "cap"; cap: number; used: number } | { kind: "budget" };

export interface UsageLimits {
  dailyCap: number;
  monthlyBudgetUsd: number;
}

/** First and next month's first day ("yyyy-MM-01") for the UTC month of `now`. */
export function monthBounds(now: Date): { from: string; to: string } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const iso = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 1)).toISOString().slice(0, 10);
  return { from: iso(y, m), to: iso(y, m + 1) };
}

/**
 * Null when a generation may start, else why not. `localDate` is the user's date today
 * (the cap is per user per local day); the budget covers all users for the UTC month.
 */
export async function checkUsage(
  db: Db,
  userId: string,
  localDate: string,
  now: Date,
  limits: UsageLimits,
): Promise<UsageBlock | null> {
  const day = await getUsageForDay(db, userId, localDate);
  const used = day?.generations ?? 0;
  if (used >= limits.dailyCap) return { kind: "cap", cap: limits.dailyCap, used };
  const { from, to } = monthBounds(now);
  let spent: number;
  try {
    spent = await getTotalCostBetween(db, from, to);
  } catch {
    return { kind: "budget" };
  }
  if (!Number.isFinite(spent) || spent >= limits.monthlyBudgetUsd) return { kind: "budget" };
  return null;
}

/** Counts one generation against the daily cap. */
export function recordGeneration(db: Db, userId: string, localDate: string) {
  return addUsage(db, { userId, date: localDate, generations: 1 });
}

/** Logs one model call: tokens and estimated cost. */
export async function recordCall(
  db: Db,
  userId: string,
  localDate: string,
  model: string,
  usage: LlmUsage,
): Promise<number> {
  const costUsd = estimateCostUsd(model, usage);
  await addUsage(db, {
    userId,
    date: localDate,
    calls: 1,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costUsd,
  });
  return costUsd;
}
