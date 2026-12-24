import { and, eq, gte, lt, sql, sum } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { llmUsage } from "@/server/db/schema";

export async function getUsageForDay(db: Db, userId: string, date: string) {
  const rows = await db
    .select()
    .from(llmUsage)
    .where(and(eq(llmUsage.userId, userId), eq(llmUsage.date, date)))
    .limit(1);
  return rows[0];
}

/** Estimated spend across all users for dates in [from, to). */
export async function getTotalCostBetween(db: Db, from: string, to: string): Promise<number> {
  const rows = await db
    .select({ total: sum(llmUsage.estCostUsd) })
    .from(llmUsage)
    .where(and(gte(llmUsage.date, from), lt(llmUsage.date, to)));
  return Number(rows[0]?.total ?? 0);
}

/** Adds to the user's usage row for the date, creating it when missing. */
export async function addUsage(
  db: Db,
  input: {
    userId: string;
    date: string;
    generations?: number;
    calls?: number;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  },
) {
  const v = {
    generations: input.generations ?? 0,
    calls: input.calls ?? 0,
    inputTokens: input.inputTokens ?? 0,
    outputTokens: input.outputTokens ?? 0,
    estCostUsd: (input.costUsd ?? 0).toFixed(4),
  };
  await db
    .insert(llmUsage)
    .values({ userId: input.userId, date: input.date, ...v })
    .onConflictDoUpdate({
      target: [llmUsage.userId, llmUsage.date],
      set: {
        generations: sql`${llmUsage.generations} + ${v.generations}`,
        calls: sql`${llmUsage.calls} + ${v.calls}`,
        inputTokens: sql`${llmUsage.inputTokens} + ${v.inputTokens}`,
        outputTokens: sql`${llmUsage.outputTokens} + ${v.outputTokens}`,
        estCostUsd: sql`${llmUsage.estCostUsd} + ${v.estCostUsd}`,
      },
    });
}
