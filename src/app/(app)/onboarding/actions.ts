"use server";

import { z } from "zod";
import { listCalendars } from "@/adapters/calendar";
import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { defaultCaptureDeps } from "@/server/capture";
import { getEnv } from "@/server/env";
import { finishOnboarding } from "@/server/onboarding";

const time = z.string().max(5).optional();
const input = z.object({
  tz: z.string().max(64).optional(),
  calendarIds: z.array(z.string().min(1).max(512)).max(100).optional(),
  wake: time,
  bedTarget: time,
  dayEnd: time,
  areas: z.array(z.string().max(80)).max(30).optional(),
  homeName: z.string().max(120).optional(),
  places: z
    .array(
      z.object({
        name: z.string().max(120),
        kind: z.string().max(20),
        minutesFromHome: z
          .union([z.number(), z.string().max(10)])
          .nullable()
          .optional(),
      }),
    )
    .max(6)
    .optional(),
  drive: z.string().max(20).optional(),
  brainDump: z.string().max(4000).optional(),
});

export type FinishResult = { ok: true; captured: boolean } | { ok: false; error: string };

export async function finishOnboardingAction(raw: unknown): Promise<FinishResult> {
  const user = await requireUser();
  const p = input.safeParse(raw);
  if (!p.success) return { ok: false, error: "Something in the form was not valid." };
  if (!hasDatabase()) return { ok: false, error: "Setup needs a database. Set DATABASE_URL." };
  let known: string[] | undefined;
  try {
    known = (await listCalendars(user.id)).map((c) => c.id);
  } catch {
    // Calendars can be picked later in Settings; keep only the primary calendar for now.
    known = [];
  }
  try {
    const env = getEnv();
    const deps = defaultCaptureDeps(
      getDb(),
      { dailyCap: env.DAILY_PLAN_CAP, monthlyBudgetUsd: env.MONTHLY_LLM_BUDGET_USD },
      serverNow,
    );
    const r = await finishOnboarding(deps, user.id, p.data, { knownCalendarIds: known });
    return { ok: true, captured: r.captureId !== null };
  } catch (err) {
    console.error("Onboarding failed", err);
    return { ok: false, error: "Could not save your setup. Try again." };
  }
}
