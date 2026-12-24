"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { TIME_RE } from "@/core/time";
import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { defaultDirectorDeps } from "@/server/director";
import { answerGapQuestion } from "@/server/onboarding";
import { decideRuleSuggestion } from "@/server/learn";
import { planTomorrow, saveShutdown } from "@/server/shutdown";

const NO_DB = { ok: false, error: "Shutdown needs a database. Set DATABASE_URL." } as const;
const BAD = { ok: false, error: "That request was not valid." } as const;

const input = z.object({
  energy: z.number().int().min(1).max(5).nullable().optional(),
  bedtime: z.string().regex(TIME_RE).nullable().optional(),
  reflection: z
    .record(z.string().max(300), z.string().max(2000))
    .refine((r) => Object.keys(r).length <= 20)
    .optional(),
  notes: z.string().max(2000).optional(),
  experiment: z.string().max(200).optional(),
  planNote: z.string().max(400).optional(),
});

export async function saveShutdownAction(raw: unknown) {
  const user = await requireUser();
  const p = input.safeParse(raw);
  if (!p.success) return BAD;
  if (!hasDatabase()) return NO_DB;
  try {
    const r = await saveShutdown(getDb(), user.id, p.data, serverNow());
    revalidatePath("/shutdown");
    return r;
  } catch (err) {
    console.error("Shutdown save failed", err);
    return { ok: false as const, error: "Could not save that. Try again." };
  }
}

export async function planTomorrowAction(raw: unknown) {
  const user = await requireUser();
  const p = input.safeParse(raw);
  if (!p.success) return BAD;
  if (!hasDatabase()) return NO_DB;
  try {
    const r = await planTomorrow(defaultDirectorDeps(), user.id, p.data);
    revalidatePath("/shutdown");
    return r;
  } catch (err) {
    console.error("Plan tomorrow failed", err);
    return { ok: false as const, error: "Planning failed. Try again." };
  }
}

const gap = z.object({ id: z.string().min(1).max(120), answer: z.string().max(300).nullable() });

/** Answers or skips tonight's gap question. */
export async function answerGapAction(raw: unknown) {
  const user = await requireUser();
  const p = gap.safeParse(raw);
  if (!p.success) return BAD;
  if (!hasDatabase()) return NO_DB;
  try {
    const r = await answerGapQuestion(getDb(), user.id, p.data.id, p.data.answer);
    revalidatePath("/shutdown");
    return r;
  } catch (err) {
    console.error("Gap answer failed", err);
    return { ok: false as const, error: "Could not save that. Try again." };
  }
}

const decide = z.object({ id: z.string().uuid(), accept: z.boolean() });

/** Saves a suggested rule (it becomes a standing rule) or dismisses it for good. */
export async function decideSuggestionAction(raw: unknown) {
  const user = await requireUser();
  const p = decide.safeParse(raw);
  if (!p.success) return BAD;
  if (!hasDatabase()) return NO_DB;
  try {
    const r = await decideRuleSuggestion(getDb(), user.id, p.data.id, p.data.accept);
    revalidatePath("/shutdown");
    return r;
  } catch (err) {
    console.error("Suggestion failed", err);
    return { ok: false as const, error: "Could not save that. Try again." };
  }
}
