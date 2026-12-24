import { and, desc, eq, gte, lte } from "drizzle-orm";
import type { Plan } from "@/core/types";
import type { Db } from "@/server/db/client";
import { plans } from "@/server/db/schema";

export interface SavedPlan {
  date: string;
  version: number;
  plan: Plan;
  model: string | null;
  createdAt: Date;
}

const toSaved = (r: typeof plans.$inferSelect): SavedPlan => ({
  date: r.date,
  version: r.version,
  plan: r.plan as Plan,
  model: r.model,
  createdAt: r.createdAt,
});

export async function getLatestPlan(
  db: Db,
  userId: string,
  date: string,
): Promise<SavedPlan | undefined> {
  const rows = await db
    .select()
    .from(plans)
    .where(and(eq(plans.userId, userId), eq(plans.date, date)))
    .orderBy(desc(plans.version))
    .limit(1);
  return rows[0] ? toSaved(rows[0]) : undefined;
}

/** Latest version of each plan with a date in [from, to]. */
export async function getLatestPlansInRange(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Promise<Map<string, SavedPlan>> {
  const rows = await db
    .select()
    .from(plans)
    .where(and(eq(plans.userId, userId), gte(plans.date, from), lte(plans.date, to)))
    .orderBy(desc(plans.version));
  const out = new Map<string, SavedPlan>();
  for (const r of rows) if (!out.has(r.date)) out.set(r.date, toSaved(r));
  return out;
}

/** Latest version of every plan the user has, keyed by date (export). */
export async function listLatestPlans(db: Db, userId: string): Promise<Map<string, SavedPlan>> {
  const rows = await db
    .select()
    .from(plans)
    .where(eq(plans.userId, userId))
    .orderBy(desc(plans.version));
  const out = new Map<string, SavedPlan>();
  for (const r of rows) if (!out.has(r.date)) out.set(r.date, toSaved(r));
  return out;
}

const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
};

/**
 * Saves a plan as the next version for the date. Callers must pass a plan that passed
 * validatePlan. Retries when a concurrent save took the same version number.
 */
export async function insertNextPlanVersion(
  db: Db,
  input: { userId: string; date: string; plan: Plan; model: string | null },
): Promise<SavedPlan> {
  for (let attempt = 0; ; attempt++) {
    const latest = await getLatestPlan(db, input.userId, input.date);
    const version = (latest?.version ?? 0) + 1;
    try {
      const rows = await db
        .insert(plans)
        .values({ ...input, version })
        .returning();
      return toSaved(rows[0]!);
    } catch (err) {
      if (attempt < 3 && isUniqueViolation(err)) continue;
      throw err;
    }
  }
}
