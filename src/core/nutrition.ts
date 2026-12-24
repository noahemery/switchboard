/**
 * Daily calorie and macro targets (T13). Pure: the server passes in the profile, today's
 * weekday, an optional training-day override, and the user's recent step counts.
 *
 * Energy = BMR (Mifflin-St Jeor) x 1.2 for daily life, plus walking above a desk-day baseline
 * (from recent steps when the user sends them, else their activity choice), plus a training
 * bonus on training days, then the goal's adjustment. Protein is set by body weight, fat by a
 * share of calories with a floor, and carbs take the rest.
 */
import type { Nutrients } from "./food";

export const GOALS = ["lose", "recomp", "maintain", "gain"] as const;
export type Goal = (typeof GOALS)[number];
export const ACTIVITIES = ["desk", "some", "lots"] as const;
export type Activity = (typeof ACTIVITIES)[number];
export type Sex = "male" | "female" | "other";
export type Units = "us" | "metric";

export interface NutritionProfile {
  units: Units;
  sex: Sex;
  birthYear: number;
  heightCm: number;
  weightKg: number;
  goal: Goal;
  /** How much they move outside workouts, used when there is no step data. */
  activity: Activity;
  /** Weekdays they train, 0 = Sunday. */
  trainingDays: number[];
  /** Extra calories on a training day. */
  trainingKcal: number;
  /** Their own targets, which replace the computed base (training days still add). */
  custom: { kcal: number; protein: number } | null;
}

export interface Targets extends Nutrients {
  training: boolean;
  /** How the calories were built, for the "How this is figured" note. */
  parts: { bmr: number; daily: number; walking: number; training: number; goal: number };
  /** Average steps used, when there was step data. */
  steps: number | null;
}

/** Steps a desk day already includes in the 1.2 multiplier. */
const BASE_STEPS = 2500;
/** Typical steps per day for each activity choice. */
const ACTIVITY_STEPS: Record<Activity, number> = { desk: 4000, some: 7500, lots: 11000 };
const GOAL_ADJ: Record<Goal, number> = { lose: -0.2, recomp: -0.1, maintain: 0, gain: 0.1 };
/** Grams of protein per kg of body weight. */
const PROTEIN_PER_KG: Record<Goal, number> = { lose: 2.0, recomp: 2.0, maintain: 1.6, gain: 1.8 };
/** Protein is set from weight up to a BMI of 27, and is at most this share of calories. */
const PROTEIN_REF_BMI = 27;
const PROTEIN_MAX_SHARE = 0.35;
const FAT_SHARE = 0.27;
const FAT_MIN_PER_KG = 0.6;
export const MIN_KCAL = 1200;

export const LB_PER_KG = 2.20462;
export const CM_PER_IN = 2.54;

const round = (n: number, to: number) => Math.round(n / to) * to;

export function bmr(p: Pick<NutritionProfile, "sex" | "weightKg" | "heightCm">, age: number) {
  const s = p.sex === "male" ? 5 : p.sex === "female" ? -161 : -78;
  return 10 * p.weightKg + 6.25 * p.heightCm - 5 * age + s;
}

/** Calories for walking: about 0.00057 kcal per step per kg (0.04 at 70 kg). */
export const stepKcal = (steps: number, weightKg: number) =>
  Math.max(0, steps - BASE_STEPS) * 0.00057 * weightKg;

/** Mean of the step counts we have (non-zero), or null. Takes the last 7 by date order given. */
export function averageSteps(counts: Array<number | null | undefined>): number | null {
  const ok = counts.filter((c): c is number => typeof c === "number" && c > 0).slice(-7);
  if (ok.length < 2) return null;
  return Math.round(ok.reduce((a, b) => a + b, 0) / ok.length);
}

export function isTrainingDay(p: NutritionProfile, weekday: number, override: boolean | null) {
  return override ?? p.trainingDays.includes(weekday);
}

export function nutritionTargets(
  p: NutritionProfile,
  ctx: { year: number; weekday: number; training: boolean | null; steps: number | null },
): Targets {
  const age = Math.min(100, Math.max(13, ctx.year - p.birthYear));
  const training = isTrainingDay(p, ctx.weekday, ctx.training);
  const b = bmr(p, age);
  const daily = b * 1.2;
  const walking = stepKcal(ctx.steps ?? ACTIVITY_STEPS[p.activity], p.weightKg);
  const bonus = training ? p.trainingKcal : 0;
  const maintenance = daily + walking + bonus;
  const goal = maintenance * GOAL_ADJ[p.goal];
  let kcal = Math.max(MIN_KCAL, round(maintenance + goal, 10));
  const refKg = Math.min(p.weightKg, PROTEIN_REF_BMI * (p.heightCm / 100) ** 2);
  let protein = round(Math.min(refKg * PROTEIN_PER_KG[p.goal], (kcal * PROTEIN_MAX_SHARE) / 4), 5);
  if (p.custom) {
    kcal = Math.max(MIN_KCAL, round(p.custom.kcal + bonus, 10));
    protein = round(p.custom.protein, 5);
  }
  const fat = round(Math.max((kcal * FAT_SHARE) / 9, p.weightKg * FAT_MIN_PER_KG), 5);
  const carbs = Math.max(0, round((kcal - protein * 4 - fat * 9) / 4, 5));
  return {
    kcal,
    protein,
    carbs,
    fat,
    training,
    steps: ctx.steps,
    parts: {
      bmr: Math.round(b),
      daily: Math.round(daily - b),
      walking: Math.round(walking),
      training: bonus,
      goal: Math.round(goal),
    },
  };
}

/** What is left today (never below zero) and how far along each one is, 0 to 1+. */
export function progress(t: Nutrients, eaten: Nutrients) {
  const left = (k: keyof Nutrients) => Math.max(0, Math.round(t[k] - eaten[k]));
  const part = (k: keyof Nutrients) => (t[k] > 0 ? eaten[k] / t[k] : 0);
  return {
    left: { kcal: left("kcal"), protein: left("protein"), carbs: left("carbs"), fat: left("fat") },
    share: { kcal: part("kcal"), protein: part("protein"), carbs: part("carbs"), fat: part("fat") },
  };
}

/* ---------- reading the form ---------- */

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Why a submitted profile cannot be used, in the user's words, or null when it is fine. */
export function profileError(raw: unknown, year: number): string | null {
  if (parseProfile(raw, year)) return null;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const c = r.custom as Record<string, unknown> | null | undefined;
  if (
    c &&
    (num(c.kcal) !== null || num(c.protein) !== null) &&
    parseProfile({ ...r, custom: null }, year)
  )
    return `For your own numbers, use ${MIN_KCAL} to 6,000 calories and 20 to 400 g of protein, with protein under 60% of calories.`;
  return "Check your height, weight, and birth year, then try again.";
}

/**
 * A profile from stored or submitted data, or null when something needed is missing or out
 * of range (including own numbers that were given but do not make sense). Imperial fields
 * (heightFt, heightIn, weightLb) win when units is "us".
 */
export function parseProfile(raw: unknown, year: number): NutritionProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const units: Units = r.units === "metric" ? "metric" : "us";
  const heightCm =
    units === "us" && (num(r.heightFt) !== null || num(r.heightIn) !== null)
      ? ((num(r.heightFt) ?? 0) * 12 + (num(r.heightIn) ?? 0)) * CM_PER_IN
      : num(r.heightCm);
  const weightKg =
    units === "us" && num(r.weightLb) !== null ? num(r.weightLb)! / LB_PER_KG : num(r.weightKg);
  const birthYear = num(r.birthYear);
  if (heightCm === null || heightCm < 120 || heightCm > 230) return null;
  if (weightKg === null || weightKg < 30 || weightKg > 300) return null;
  if (birthYear === null || year - birthYear < 13 || year - birthYear > 100) return null;
  const goal = GOALS.includes(r.goal as Goal) ? (r.goal as Goal) : "maintain";
  const activity = ACTIVITIES.includes(r.activity as Activity) ? (r.activity as Activity) : "some";
  const sex: Sex = r.sex === "male" || r.sex === "female" ? r.sex : "other";
  const days = Array.isArray(r.trainingDays) ? r.trainingDays : [];
  const trainingDays = [...new Set(days.map(num).filter((d): d is number => d !== null))]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort();
  const trainingKcal = Math.min(1500, Math.max(0, Math.round(num(r.trainingKcal) ?? 300)));
  const c = r.custom as Record<string, unknown> | null | undefined;
  const ck = num(c?.kcal);
  const cp = num(c?.protein);
  const customOk =
    ck !== null && ck >= MIN_KCAL && ck <= 6000 && cp !== null && cp >= 20 && cp <= 400;
  // Own numbers that were filled in but do not work are an error, not silently dropped.
  if ((ck !== null || cp !== null) && (!customOk || cp! * 4 > ck! * 0.6)) return null;
  const custom = customOk ? { kcal: Math.round(ck!), protein: Math.round(cp!) } : null;
  return {
    units,
    sex,
    birthYear: Math.round(birthYear),
    heightCm: Math.round(heightCm * 10) / 10,
    weightKg: Math.round(weightKg * 10) / 10,
    goal,
    activity,
    trainingDays,
    trainingKcal,
    custom,
  };
}

/** Height and weight in the user's units, for the form. */
export function displayBody(p: Pick<NutritionProfile, "units" | "heightCm" | "weightKg">) {
  const inches = p.heightCm / CM_PER_IN;
  let ft = Math.floor(inches / 12);
  let inch = Math.round(inches - ft * 12);
  if (inch === 12) {
    ft += 1;
    inch = 0;
  }
  return {
    heightFt: ft,
    heightIn: inch,
    weightLb: Math.round(p.weightKg * LB_PER_KG),
    heightCm: Math.round(p.heightCm),
    weightKg: Math.round(p.weightKg * 10) / 10,
  };
}
