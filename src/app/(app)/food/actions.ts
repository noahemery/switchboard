"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getProductLookup } from "@/adapters/food";
import { getLlm } from "@/adapters/llm";
import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { getEnv } from "@/server/env";
import { createLimiter } from "@/server/rate-limit";
import {
  addProduct,
  editEntry,
  estimateMeal,
  logEntry,
  lookupBarcode,
  quickLog,
  readLabel,
  saveFood,
  saveGoals,
  setTrainingDay,
  saveMealFromEntry,
  makeFoodCurrent,
  type FoodResult,
} from "@/server/food";
import { deleteFood, deleteMeal } from "@/server/repos/food";

/**
 * Open Food Facts allows about 15 product reads a minute from one server; each user gets 20 new
 * products per 10 minutes. Cached products and the user's own foods never count.
 */
const offServer = createLimiter(12, 60_000);
const offUser = createLimiter(20, 10 * 60_000);
const allowOff = (userId: string) => offUser.take(userId) && offServer.take("all");
/** Estimates and label reads: a burst guard per user, on top of the daily call count. */
const aiUser = createLimiter(6, 60_000);
/** Food answers are short; this caps what one call can cost. */
const FOOD_MAX_TOKENS = 2000;

const NO_DB = { ok: false, error: "Food needs a database. Set DATABASE_URL." } as const;
const BAD = { ok: false, error: "That request was not valid." } as const;

/** Runs a food action for the signed-in user. Read-only actions pass `changes: false`. */
async function run<T>(
  fn: (userId: string) => Promise<FoodResult<T>>,
  opts: { changes?: boolean; aiLimited?: boolean } = {},
): Promise<FoodResult<T>> {
  const user = await requireUser();
  if (!hasDatabase()) return NO_DB;
  if (opts.aiLimited && !aiUser.take(user.id))
    return { ok: false, error: "Slow down a little. Try again in a minute." };
  try {
    const r = await fn(user.id);
    if (r.ok && opts.changes !== false) revalidatePath("/food");
    return r;
  } catch (err) {
    console.error("Food action failed", err);
    return { ok: false, error: "Could not save that. Try again." };
  }
}

const id = z.uuid();
const nutrients = z.object({
  kcal: z.number().min(0).max(10_000),
  protein: z.number().min(0).max(1000),
  carbs: z.number().min(0).max(1000),
  fat: z.number().min(0).max(1000),
});
const servings = z.number().min(0).max(20);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const line = z.object({
  foodId: id.nullable().optional(),
  servings,
  name: z.string().max(80).optional(),
  servingLabel: z.string().max(60).optional(),
  nutrients: nutrients.optional(),
  save: z.boolean().optional(),
});
const product = z.object({
  barcode: z.string().max(14),
  name: z.string().max(100),
  brand: z.string().max(60).nullable(),
  imageUrl: z.string().max(500).nullable(),
  imageSmallUrl: z.string().max(500).nullable(),
  servingLabel: z.string().max(60),
  servingG: z.number().nullable(),
  per100g: nutrients.nullable(),
  perServing: nutrients.nullable(),
});
const food = z.object({
  id: id.nullable().optional(),
  name: z.string().max(80),
  brand: z.string().max(60).nullable().optional(),
  barcode: z.string().max(14).nullable().optional(),
  image: z.string().max(70_000).nullable().optional(),
  servingLabel: z.string().max(60),
  servingG: z.number().min(0).max(5000).nullable().optional(),
  nutrients,
  kind: z.string().max(40).nullable().optional(),
});
const photo = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  /** Base64 of a photo the browser already shrank to about 1024 px. */
  data: z
    .string()
    .max(900_000)
    .regex(/^[A-Za-z0-9+/=]+$/),
});

export async function lookupBarcodeAction(input: unknown) {
  const p = z
    .object({ code: z.string().max(40), format: z.string().max(20).optional() })
    .safeParse(input);
  if (!p.success) return BAD;
  return run(
    (userId) =>
      lookupBarcode(
        { db: getDb(), lookup: getProductLookup(), now: serverNow, allow: allowOff },
        userId,
        p.data.code,
        p.data.format,
      ),
    { changes: false },
  );
}

export async function addProductAction(input: unknown) {
  const p = z.object({ product, kind: z.string().max(40).nullable() }).safeParse(input);
  if (!p.success) return BAD;
  return run((userId) => addProduct(getDb(), userId, p.data.product, p.data.kind));
}

export async function saveFoodAction(input: unknown) {
  const p = food.safeParse(input);
  if (!p.success) return BAD;
  return run((userId) => saveFood(getDb(), userId, p.data));
}

export async function deleteFoodAction(foodId: unknown) {
  const p = id.safeParse(foodId);
  if (!p.success) return BAD;
  return run(async (userId) =>
    (await deleteFood(getDb(), userId, p.data))
      ? { ok: true, value: null }
      : { ok: false, error: "That food is gone." },
  );
}

export async function makeFoodCurrentAction(foodId: unknown) {
  const p = id.safeParse(foodId);
  if (!p.success) return BAD;
  return run((userId) => makeFoodCurrent(getDb(), userId, p.data, serverNow()));
}

export async function logEntryAction(input: unknown) {
  const p = z
    .object({
      lines: z.array(line).min(1).max(20),
      title: z.string().max(80).nullable().optional(),
      source: z.enum(["barcode", "food", "meal", "photo", "text", "manual"]),
      mealId: id.nullable().optional(),
      date: ymd.nullable().optional(),
    })
    .safeParse(input);
  if (!p.success) return BAD;
  return run((userId) => logEntry(getDb(), userId, serverNow(), p.data));
}

export async function quickLogAction(input: unknown) {
  const p = z
    .object({ type: z.enum(["food", "meal"]), id, date: ymd.nullable().optional() })
    .safeParse(input);
  if (!p.success) return BAD;
  return run((userId) => quickLog(getDb(), userId, serverNow(), p.data));
}

export async function editEntryAction(input: unknown) {
  const p = z
    .object({ id, servings: z.array(servings).max(20), time: hhmm.nullable().optional() })
    .safeParse(input);
  if (!p.success) return BAD;
  return run((userId) => editEntry(getDb(), userId, p.data.id, p.data.servings, p.data.time));
}

export async function saveMealAction(input: unknown) {
  const p = z.object({ entryId: id, name: z.string().max(60) }).safeParse(input);
  if (!p.success) return BAD;
  return run((userId) => saveMealFromEntry(getDb(), userId, p.data.entryId, p.data.name));
}

export async function deleteMealAction(mealId: unknown) {
  const p = id.safeParse(mealId);
  if (!p.success) return BAD;
  return run(async (userId) =>
    (await deleteMeal(getDb(), userId, p.data))
      ? { ok: true, value: null }
      : { ok: false, error: "That meal is gone." },
  );
}

export async function estimateAction(input: unknown) {
  const p = z
    .object({ description: z.string().max(300), photo: photo.nullable() })
    .safeParse(input);
  if (!p.success) return BAD;
  const env = getEnv();
  return run(
    (userId) =>
      estimateMeal(
        {
          db: getDb(),
          llm: getLlm({ maxTokens: FOOD_MAX_TOKENS }),
          now: serverNow,
          limits: { dailyCap: env.DAILY_PLAN_CAP, monthlyBudgetUsd: env.MONTHLY_LLM_BUDGET_USD },
        },
        userId,
        p.data,
      ),
    { changes: false, aiLimited: true },
  );
}

const numOrText = z
  .union([z.number(), z.string().max(12)])
  .nullable()
  .optional();

export async function saveGoalsAction(input: unknown) {
  const p = z
    .object({
      units: z.enum(["us", "metric"]),
      sex: z.enum(["male", "female", "other"]),
      birthYear: numOrText,
      heightFt: numOrText,
      heightIn: numOrText,
      heightCm: numOrText,
      weightLb: numOrText,
      weightKg: numOrText,
      goal: z.enum(["lose", "recomp", "maintain", "gain"]),
      activity: z.enum(["desk", "some", "lots"]),
      trainingDays: z.array(z.number().int().min(0).max(6)).max(7),
      trainingKcal: numOrText,
      custom: z.object({ kcal: numOrText, protein: numOrText }).nullable(),
    })
    .nullable()
    .safeParse(input);
  if (!p.success) return BAD;
  const r = await run((userId) => saveGoals(getDb(), userId, serverNow(), p.data));
  if (r.ok) revalidatePath("/settings");
  return r;
}

export async function setTrainingAction(input: unknown) {
  const p = z.object({ date: ymd.nullable(), training: z.boolean().nullable() }).safeParse(input);
  if (!p.success) return BAD;
  return run((userId) =>
    setTrainingDay(getDb(), userId, serverNow(), p.data.date, p.data.training),
  );
}

export async function readLabelAction(input: unknown) {
  const p = photo.safeParse(input);
  if (!p.success) return BAD;
  const env = getEnv();
  return run(
    (userId) =>
      readLabel(
        {
          db: getDb(),
          llm: getLlm({ maxTokens: FOOD_MAX_TOKENS }),
          now: serverNow,
          limits: { dailyCap: env.DAILY_PLAN_CAP, monthlyBudgetUsd: env.MONTHLY_LLM_BUDGET_USD },
        },
        userId,
        p.data,
      ),
    { changes: false, aiLimited: true },
  );
}
