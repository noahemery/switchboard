"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DATE_RE } from "@/core/time";
import { OUTCOME_STATUSES } from "@/core/today";
import type { OutcomeStatus } from "@/core/types";
import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { defaultDirectorDeps } from "@/server/director";
import {
  confirmCapture,
  createCapture,
  defaultCaptureDeps,
  dismissCapture,
  type CaptureView,
  type ConfirmSummary,
} from "@/server/capture";
import { getEnv } from "@/server/env";
import {
  didntWork,
  planAfterCapture,
  finishGateBody,
  planToday,
  saveOutcome,
  tapGateCheck,
  type ActionResult,
  type GateBodyResult,
  type PlanResult,
} from "@/server/today";

const NO_DB = { ok: false, error: "Today needs a database. Set DATABASE_URL." } as const;
const BAD = { ok: false, error: "That request was not valid." } as const;

const date = z.string().regex(DATE_RE);
const index = z.number().int().min(0).max(100);
const status = z.enum(OUTCOME_STATUSES as [OutcomeStatus, ...OutcomeStatus[]]);

const charge = z
  .union([z.number(), z.string().max(10)])
  .nullable()
  .optional();
const gateBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("paste"), text: z.string().max(10_000), charge }),
  z.object({ kind: z.literal("keep"), charge }),
  z.object({ kind: z.literal("skip") }),
]);
const outcome = z.object({
  date,
  index,
  status: status.nullable(),
  reason: z.string().max(1000).optional(),
});
const plan = z.object({
  mode: z.enum(["generate", "replan"]),
  note: z.string().max(300).optional(),
});
const didnt = z.object({ date, index, note: z.string().max(1000) });

async function run<T extends ActionResult | PlanResult | GateBodyResult>(
  fn: (userId: string) => Promise<T>,
): Promise<T | { ok: false; error: string }> {
  const user = await requireUser();
  if (!hasDatabase()) return NO_DB;
  try {
    const res = await fn(user.id);
    revalidatePath("/today");
    return res;
  } catch (err) {
    console.error("Today action failed", err);
    return { ok: false, error: "Could not save that. Try again." };
  }
}

export async function gateCheckAction(step: unknown) {
  const p = z.number().int().min(0).max(1).safeParse(step);
  if (!p.success) return BAD;
  return run((userId) => tapGateCheck(getDb(), userId, p.data, serverNow()));
}

export async function gateBodyAction(input: unknown) {
  const p = gateBody.safeParse(input);
  if (!p.success) return BAD;
  return run((userId) => finishGateBody(defaultDirectorDeps(), userId, p.data));
}

export async function outcomeAction(input: unknown) {
  const p = outcome.safeParse(input);
  if (!p.success) return BAD;
  const { status: s, reason } = p.data;
  return run((userId) =>
    saveOutcome(
      getDb(),
      userId,
      p.data.date,
      p.data.index,
      s ? { status: s, reason } : null,
      serverNow(),
    ),
  );
}

export async function planAction(input: unknown) {
  const p = plan.safeParse(input);
  if (!p.success) return BAD;
  return run((userId) =>
    planToday(defaultDirectorDeps(), userId, p.data.mode, p.data.note, { fromUser: true }),
  );
}

export async function didntWorkAction(input: unknown) {
  const p = didnt.safeParse(input);
  if (!p.success) return BAD;
  return run((userId) =>
    didntWork(defaultDirectorDeps(), userId, p.data.date, p.data.index, p.data.note),
  );
}

const captureInput = z.object({ text: z.string().max(8000) });
const confirmInput = z.object({
  id: z.string().uuid(),
  items: z.array(z.record(z.string(), z.unknown())).max(20),
  places: z
    .array(
      z.object({
        name: z.string().max(80),
        kind: z.string().max(20).optional(),
        minutesFromHome: z
          .union([z.number(), z.string().max(10)])
          .nullable()
          .optional(),
      }),
    )
    .max(10),
});

export type CaptureActionResult = { ok: true; capture: CaptureView } | { ok: false; error: string };

/** Brain Dump: parse the text into a pending capture for the confirm screen. */
export async function captureAction(input: unknown): Promise<CaptureActionResult> {
  const p = captureInput.safeParse(input);
  if (!p.success) return BAD;
  const user = await requireUser();
  if (!hasDatabase()) return NO_DB;
  const env = getEnv();
  try {
    return await createCapture(
      defaultCaptureDeps(
        getDb(),
        { dailyCap: env.DAILY_PLAN_CAP, monthlyBudgetUsd: env.MONTHLY_LLM_BUDGET_USD },
        serverNow,
      ),
      user.id,
      p.data.text,
    );
  } catch (err) {
    console.error("Capture failed", err);
    return { ok: false, error: "Could not read that. Try again." };
  }
}

export type ConfirmActionResult =
  | { ok: true; summary: ConfirmSummary; version?: number; planError?: string }
  | { ok: false; error: string };

/** Confirms a brain dump with edits, then replans from now. */
export async function confirmCaptureAction(input: unknown): Promise<ConfirmActionResult> {
  const p = confirmInput.safeParse(input);
  if (!p.success) return BAD;
  const user = await requireUser();
  if (!hasDatabase()) return NO_DB;
  try {
    const r = await confirmCapture(
      getDb(),
      user.id,
      p.data.id,
      p.data.items,
      p.data.places,
      serverNow(),
    );
    if (!r.ok) return r;
    const plan = await planAfterCapture(defaultDirectorDeps(), user.id);
    revalidatePath("/today");
    revalidatePath("/tasks");
    return plan.ok
      ? { ok: true, summary: r.summary, version: plan.version }
      : { ok: true, summary: r.summary, planError: plan.error };
  } catch (err) {
    console.error("Confirm failed", err);
    return { ok: false, error: "Could not save that. Try again." };
  }
}

export async function dismissCaptureAction(id: unknown) {
  const p = z.string().uuid().safeParse(id);
  if (!p.success) return BAD;
  return run(async (userId) =>
    (await dismissCapture(getDb(), userId, p.data))
      ? { ok: true as const }
      : { ok: false as const, error: "That brain dump was already handled." },
  );
}
