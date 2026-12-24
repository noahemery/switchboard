/**
 * Server functions behind the Food tab (T12): barcode lookup through the shared product cache,
 * the user's foods and saved meals, the day's log, and estimates from a photo or a sentence.
 */
import { LookupUnavailable, type ProductLookup } from "@/adapters/food";
import type { LlmAdapter, LlmImage } from "@/adapters/llm";
import {
  barcodeCandidates,
  buildEstimatePrompt,
  FOOD_IMAGE_PATH,
  ownImagePath,
  buildLabelPrompt,
  labelJsonSchema,
  parseLabel,
  type LabelRead,
  canonicalBarcode,
  clampServings,
  currentOfKind,
  estimateJsonSchema,
  lineFor,
  mealLines,
  mealNameFor,
  normalizeOff,
  parseEstimate,
  parseLines,
  parseNutrients,
  quickPicks,
  rescaleLine,
  timeAffinity,
  safeFoodImage,
  scaleNutrients,
  sumNutrients,
  ZERO,
  type EstimateLine,
  type FoodItem,
  type LogLine,
  type Meal,
  type MealItem,
  type Nutrients,
  type Product,
  type QuickPick,
} from "@/core/food";
import {
  averageSteps,
  nutritionTargets,
  parseProfile,
  profileError,
  type Goal,
  type NutritionProfile,
  type Targets,
} from "@/core/nutrition";
import { addDaysYmd, DATE_RE, dayLabel, isHHMM, weekdayOf } from "@/core/time";
import type { Db } from "@/server/db/client";
import { userDay } from "@/server/log";
import { getDaysInRange, updateDay } from "@/server/repos/days";
import * as repo from "@/server/repos/food";
import { getSettings, setNutrition } from "@/server/repos/settings";
import { getUsageForDay } from "@/server/repos/llm-usage";
import { checkUsage, recordCall, type UsageLimits } from "@/server/usage";

export type FoodResult<T> = { ok: true; value: T } | { ok: false; error: string };

/* ---------- views ---------- */

export interface LogEntryView {
  id: string;
  time: string;
  title: string;
  lines: LogLine[];
  totals: Nutrients;
  source: string;
  image: string | null;
}

export interface MealView extends Meal {
  totals: Nutrients;
  lines: LogLine[];
}

export interface DayTotals {
  date: string;
  kcal: number;
  protein: number;
}

export interface FoodPageData {
  /** The day being shown (today unless the user went back). */
  date: string;
  /** Today in the user's time zone. */
  today: string;
  label: string;
  /** "HH:mm" now in the user's time zone, for default log times. */
  time: string;
  entries: LogEntryView[];
  totals: Nutrients;
  quick: QuickPick[];
  foods: FoodItem[];
  meals: MealView[];
  kinds: string[];
  /** Null until the user sets food goals. */
  targets: Targets | null;
  goal: Goal | null;
  /** The 7 days ending on `date`, and the average of finished days with food logged. */
  week: { days: DayTotals[]; avg: { kcal: number; protein: number } | null; logged: number };
}

/** Caps that keep one account from growing without bound. */
export const MAX_FOODS = 1000;
export const MAX_MEALS = 200;
export const MAX_ENTRIES_PER_DAY = 100;

/** How far back the user can look and log. */
export const PAST_DAYS = 60;
/** Days of history used to learn what the user eats at each time of day. */
const HISTORY_DAYS = 30;

/** The requested day if it is a real date from the last PAST_DAYS days, else today. */
export function viewDate(today: string, requested: unknown): string {
  if (typeof requested !== "string" || !DATE_RE.test(requested)) return today;
  if (requested > today || requested < addDaysYmd(today, -PAST_DAYS)) return today;
  return addDaysYmd(requested, 0) === requested ? requested : today;
}

export function toFoodItem(r: repo.FoodRow): FoodItem {
  return {
    id: r.id,
    name: r.name,
    brand: r.brand,
    // The user's own photos are served by URL, so pages carry a short path, not the bytes.
    image: r.image?.startsWith("data:") ? ownImagePath(r.id, r.updatedAt.getTime()) : r.image,
    servingLabel: r.servingLabel,
    nutrients: parseNutrients(r.nutrients) ?? { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    kind: r.kind,
    uses: r.uses,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

function parseMealItems(raw: unknown): MealItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) =>
    r && typeof r === "object" && typeof (r as MealItem).foodId === "string"
      ? [
          {
            foodId: (r as MealItem).foodId,
            servings: clampServings(Number((r as MealItem).servings)),
          },
        ]
      : [],
  );
}

function toMeal(r: repo.MealRow): Meal {
  return {
    id: r.id,
    name: r.name,
    image: r.image,
    items: parseMealItems(r.items),
    uses: r.uses,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  };
}

function toEntry(r: repo.FoodLogRow): LogEntryView {
  const lines = parseLines(r.items);
  return {
    id: r.id,
    time: r.time,
    title: r.title,
    lines,
    totals: sumNutrients(lines.map((l) => l.nutrients)),
    source: r.source,
    image: lines.find((l) => l.image)?.image ?? null,
  };
}

/** Targets for one day: the user's goals, that day's training flag, and recent steps. */
export function targetsFor(
  profile: NutritionProfile | null,
  date: string,
  dayRows: Array<{ date: string; body: unknown; training: boolean | null }>,
): Targets | null {
  if (!profile) return null;
  const steps = averageSteps(
    dayRows
      .filter((d) => d.date <= date)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => (d.body as { steps?: number } | null)?.steps),
  );
  return nutritionTargets(profile, {
    year: Number(date.slice(0, 4)),
    weekday: weekdayOf(date),
    training: dayRows.find((d) => d.date === date)?.training ?? null,
    steps,
  });
}

export async function loadFood(
  db: Db,
  userId: string,
  now: Date,
  requested?: string,
): Promise<FoodPageData> {
  const { local } = await userDay(db, userId, now);
  const date = viewDate(local.date, requested);
  const weekFrom = addDaysYmd(date, -6);
  const histFrom = addDaysYmd(local.date, -HISTORY_DAYS);
  const [logRows, foodRows, mealRows, recent, s, dayRows] = await Promise.all([
    repo.listLog(db, userId, date),
    repo.listFoods(db, userId),
    repo.listMeals(db, userId),
    repo.listLogRange(db, userId, weekFrom < histFrom ? weekFrom : histFrom, local.date),
    getSettings(db, userId),
    getDaysInRange(db, userId, addDaysYmd(date, -7), date),
  ]);
  const foods = foodRows.map(toFoodItem);
  const entries = logRows.map(toEntry);
  const mealsList = mealRows.map(toMeal);
  const profile = parseProfile(s?.nutrition, Number(local.date.slice(0, 4)));

  const days: DayTotals[] = [];
  for (let d = weekFrom; d <= date; d = addDaysYmd(d, 1)) {
    const t = sumNutrients(
      recent.filter((r) => r.date === d).map((r) => parseNutrients(r.totals) ?? ZERO),
    );
    days.push({ date: d, kcal: t.kcal, protein: t.protein });
  }
  // Today is not over, so it stays out of the average.
  const done = days.filter((d) => d.date !== local.date && recent.some((r) => r.date === d.date));
  const avg = done.length
    ? {
        kcal: Math.round(done.reduce((a, d) => a + d.kcal, 0) / done.length),
        protein: Math.round(done.reduce((a, d) => a + d.protein, 0) / done.length),
      }
    : null;
  const history = recent
    .filter((r) => r.date >= histFrom && r.date < local.date)
    .map((r) => ({
      time: r.time,
      mealId: r.mealId,
      foodIds: parseLines(r.items).flatMap((l) => (l.foodId ? [l.foodId] : [])),
    }));

  return {
    date,
    today: local.date,
    label: dayLabel(date),
    time: local.time,
    entries,
    totals: sumNutrients(entries.map((e) => e.totals)),
    targets: targetsFor(profile, date, dayRows),
    goal: profile?.goal ?? null,
    week: { days, avg, logged: done.length },
    quick: quickPicks(foods, mealsList, now, 12, { time: local.time, history }),
    foods,
    meals: mealsList.map((m) => {
      const lines = mealLines(m, foods);
      return { ...m, lines, totals: sumNutrients(lines.map((l) => l.nutrients)) };
    }),
    kinds: [...new Set(foods.map((f) => f.kind?.trim()).filter((k): k is string => !!k))].sort(),
  };
}

/* ---------- barcodes ---------- */

export interface ScanResult {
  product: Product;
  /** Set when this barcode is already one of the user's foods. */
  food: FoodItem | null;
}

export interface LookupDeps {
  db: Db;
  lookup: ProductLookup;
  now: () => Date;
  /** Asked before each request to Open Food Facts; false means wait (rate limits). */
  allow?: (userId: string) => boolean;
}

/**
 * Looks a barcode up: the user's own foods first, then the shared product cache, then Open
 * Food Facts (the answer, found or not, is cached). Not-found products are re-checked after a
 * week, since people add products to Open Food Facts all the time. An 8-digit code that could
 * be EAN-8 or UPC-E tries both unless the scanner said which.
 */
export async function lookupBarcode(
  deps: LookupDeps,
  userId: string,
  raw: string,
  format?: string,
): Promise<FoodResult<ScanResult>> {
  const candidates = barcodeCandidates(raw, format);
  if (!candidates.length)
    return { ok: false, error: "That is not a full barcode. Check the digits." };
  let down = false;
  let busy = false;
  for (const barcode of candidates) {
    const r = await lookupOne(deps, userId, barcode);
    if (r === "down") down = true;
    else if (r === "busy") busy = true;
    else if (r) return { ok: true, value: r };
  }
  if (busy) return { ok: false, error: "Lots of new products at once. Try again in a minute." };
  return down
    ? { ok: false, error: "The product database is not answering. Try again soon." }
    : { ok: false, error: "Not in the product database yet. Add it by hand from the label." };
}

async function lookupOne(
  deps: LookupDeps,
  userId: string,
  barcode: string,
): Promise<ScanResult | "down" | "busy" | null> {
  const { db } = deps;
  const own = await repo.getFoodByBarcode(db, userId, barcode);
  const cached = await repo.getProduct(db, barcode);
  const weekOld = cached && deps.now().getTime() - cached.fetchedAt.getTime() > 7 * 86_400_000;
  let product = cached?.product ? (cached.product as Product) : null;
  let down = false;
  let busy = false;
  if (!cached || (!cached.product && weekOld)) {
    if (deps.allow && !deps.allow(userId)) busy = true;
    else
      try {
        product = normalizeOff(barcode, await deps.lookup(barcode));
        await repo.saveProduct(db, barcode, product, "off");
      } catch (err) {
        if (!(err instanceof LookupUnavailable)) throw err;
        down = true;
      }
  }
  if (own) {
    const food = toFoodItem(own);
    return {
      product: product ?? {
        barcode,
        name: food.name,
        brand: food.brand,
        imageUrl: null,
        imageSmallUrl: null,
        servingLabel: food.servingLabel,
        servingG: null,
        per100g: null,
        perServing: food.nutrients,
      },
      food,
    };
  }
  if (product) return { product, food: null };
  return busy ? "busy" : down ? "down" : null;
}

/* ---------- foods ---------- */

export interface FoodInput {
  id?: string | null;
  name: string;
  brand?: string | null;
  barcode?: string | null;
  image?: string | null;
  servingLabel: string;
  servingG?: number | null;
  nutrients: Nutrients;
  kind?: string | null;
}

const tidy = (v: string | null | undefined, max: number) =>
  v ? v.replace(/\s+/g, " ").trim().slice(0, max) || null : null;

/** Creates or updates one of the user's foods. A barcode already saved updates that food. */
export async function saveFood(
  db: Db,
  userId: string,
  input: FoodInput,
): Promise<FoodResult<FoodItem>> {
  const name = tidy(input.name, 80);
  if (!name) return { ok: false, error: "Give the food a name." };
  const nutrients = parseNutrients(input.nutrients);
  if (!nutrients) return { ok: false, error: "Add the calories for one serving." };
  const barcode = input.barcode ? canonicalBarcode(input.barcode) : null;
  const existing = input.id
    ? await repo.getFood(db, userId, input.id)
    : barcode
      ? await repo.getFoodByBarcode(db, userId, barcode)
      : undefined;
  // An edit that leaves out the barcode or serving weight keeps what the food had.
  const fields = {
    name,
    brand: tidy(input.brand, 60),
    barcode: input.barcode === undefined ? (existing?.barcode ?? null) : barcode,
    // The form sends back the photo's URL when it was not changed: keep the stored photo.
    image: input.image?.startsWith(FOOD_IMAGE_PATH)
      ? existing && input.image.startsWith(FOOD_IMAGE_PATH + existing.id)
        ? existing.image
        : null
      : safeFoodImage(input.image),
    servingLabel: tidy(input.servingLabel, 60) ?? "1 serving",
    servingG:
      input.servingG === undefined
        ? (existing?.servingG ?? null)
        : input.servingG && input.servingG > 0
          ? String(input.servingG)
          : null,
    nutrients,
    kind: tidy(input.kind, 40),
  };
  if (!existing && (await repo.countFoods(db, userId)) >= MAX_FOODS)
    return { ok: false, error: `You have ${MAX_FOODS} foods saved. Delete some to add more.` };
  const row = existing
    ? await repo.updateFood(db, userId, existing.id, fields)
    : await repo.insertFood(db, { userId, ...fields });
  if (!row) return { ok: false, error: "That food is gone." };
  return { ok: true, value: toFoodItem(row) };
}

/** Saves a scanned product as one of the user's foods (or returns it if already saved). */
export async function addProduct(
  db: Db,
  userId: string,
  product: Product,
  kind: string | null,
): Promise<FoodResult<FoodItem>> {
  return saveFood(db, userId, {
    name: product.name,
    brand: product.brand,
    barcode: product.barcode,
    image: product.imageSmallUrl ?? product.imageUrl,
    servingLabel: product.servingLabel,
    servingG: product.servingG,
    nutrients: product.perServing ?? product.per100g ?? { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    kind,
  });
}

/** Makes a food the current one of its kind ("I'm using the 93/7 now"). */
export async function makeFoodCurrent(db: Db, userId: string, id: string, now: Date) {
  const row = await repo.updateFood(db, userId, id, { lastUsedAt: now });
  return row
    ? { ok: true as const, value: toFoodItem(row) }
    : { ok: false as const, error: "That food is gone." };
}

/* ---------- logging ---------- */

export interface LineInput {
  foodId?: string | null;
  servings: number;
  /** For lines that are not one of the user's foods (estimates). */
  name?: string;
  servingLabel?: string;
  nutrients?: Nutrients;
  /** Save this new item as one of the user's foods. */
  save?: boolean;
}

/**
 * Logs one entry. Lines that point at the user's foods use the food's own numbers (never the
 * client's); other lines are checked and kept as given, or saved as new foods when asked.
 */
export async function logEntry(
  db: Db,
  userId: string,
  now: Date,
  input: {
    lines: LineInput[];
    title?: string | null;
    time?: string | null;
    /** A past day to log to (see viewDate); today when missing. */
    date?: string | null;
    source: string;
    mealId?: string | null;
  },
): Promise<FoodResult<LogEntryView>> {
  if (!input.lines.length) return { ok: false, error: "Nothing to log." };
  const { local } = await userDay(db, userId, now);
  const date = viewDate(local.date, input.date);
  const foods = (await repo.listFoods(db, userId)).map(toFoodItem);
  const byId = new Map(foods.map((f) => [f.id, f]));
  const lines: LogLine[] = [];
  for (const l of input.lines.slice(0, 20)) {
    const food = l.foodId ? byId.get(l.foodId) : undefined;
    if (food) {
      lines.push(lineFor(food, l.servings));
      continue;
    }
    const nutrients = parseNutrients(l.nutrients);
    const name = tidy(l.name, 80);
    if (!nutrients || !name) continue;
    const servings = clampServings(l.servings);
    if (l.save) {
      const saved = await saveFood(db, userId, {
        name,
        servingLabel: l.servingLabel ?? "1 portion",
        nutrients: scaleNutrients(nutrients, 1 / servings),
      });
      if (saved.ok) {
        byId.set(saved.value.id, saved.value);
        lines.push(lineFor(saved.value, servings));
        continue;
      }
    }
    lines.push({
      foodId: null,
      name,
      servings,
      servingLabel: tidy(l.servingLabel, 60) ?? "1 portion",
      image: null,
      nutrients,
    });
  }
  if (!lines.length) return { ok: false, error: "Nothing to log." };
  if ((await repo.countLogOn(db, userId, date)) >= MAX_ENTRIES_PER_DAY)
    return { ok: false, error: "That day is full. Combine or delete some entries first." };
  const time = input.time && isHHMM(input.time) ? input.time : local.time;
  // Only link the user's own saved meal.
  const mealId =
    input.mealId && (await repo.getMeal(db, userId, input.mealId)) ? input.mealId : null;
  const row = await repo.insertLogEntry(db, {
    userId,
    date,
    time,
    title: tidy(input.title, 80) ?? (lines.length === 1 ? lines[0]!.name : mealNameFor(time)),
    items: lines,
    totals: sumNutrients(lines.map((l) => l.nutrients)),
    source: input.source,
    mealId,
  });
  await repo.touchFoods(
    db,
    userId,
    lines.flatMap((l) => (l.foodId ? [l.foodId] : [])),
    now,
  );
  if (mealId) await repo.touchMeal(db, userId, mealId, now);
  return { ok: true, value: toEntry(row) };
}

/** One tap from the quick row: a food at one serving, or a saved meal as it stands today. */
export async function quickLog(
  db: Db,
  userId: string,
  now: Date,
  pick: { type: "food" | "meal"; id: string; date?: string | null },
): Promise<FoodResult<LogEntryView>> {
  const foods = (await repo.listFoods(db, userId)).map(toFoodItem);
  if (pick.type === "food") {
    const food = foods.find((f) => f.id === pick.id);
    if (!food) return { ok: false, error: "That food is gone." };
    const current = currentOfKind(food, foods);
    return logEntry(db, userId, now, {
      lines: [{ foodId: current.id, servings: 1 }],
      source: "food",
      date: pick.date,
    });
  }
  const row = await repo.getMeal(db, userId, pick.id);
  if (!row) return { ok: false, error: "That meal is gone." };
  const meal = toMeal(row);
  const lines = mealLines(meal, foods);
  if (!lines.length) return { ok: false, error: "That meal has no foods left. Edit it first." };
  return logEntry(db, userId, now, {
    lines: lines.map((l) => ({ foodId: l.foodId, servings: l.servings })),
    title: meal.name,
    source: "meal",
    mealId: meal.id,
    date: pick.date,
  });
}

/** Changes servings on a logged entry's lines (0 removes a line; no lines left deletes it). */
export async function editEntry(
  db: Db,
  userId: string,
  id: string,
  servings: number[],
  time?: string | null,
): Promise<FoodResult<LogEntryView | null>> {
  const row = await repo.getLogEntry(db, userId, id);
  if (!row) return { ok: false, error: "That entry is gone." };
  const foods = new Map((await repo.listFoods(db, userId)).map((f) => [f.id, toFoodItem(f)]));
  const lines = parseLines(row.items).flatMap((l, i) => {
    const s = servings[i] ?? l.servings;
    if (s <= 0) return [];
    if (s === l.servings) return [l];
    // Scale from the food's own numbers when it still exists, so rounding never compounds.
    const food = l.foodId ? foods.get(l.foodId) : undefined;
    return [food ? lineFor(food, s) : rescaleLine(l, s)];
  });
  if (!lines.length) {
    await repo.deleteLogEntry(db, userId, id);
    return { ok: true, value: null };
  }
  const updated = await repo.updateLogEntry(db, userId, id, {
    items: lines,
    totals: sumNutrients(lines.map((l) => l.nutrients)),
    ...(time && isHHMM(time) ? { time } : {}),
  });
  return updated
    ? { ok: true, value: toEntry(updated) }
    : { ok: false, error: "That entry is gone." };
}

/** Saves a logged entry as a meal to log again in one tap. New items become foods first. */
export async function saveMealFromEntry(
  db: Db,
  userId: string,
  entryId: string,
  name: string,
): Promise<FoodResult<Meal>> {
  const row = await repo.getLogEntry(db, userId, entryId);
  if (!row) return { ok: false, error: "That entry is gone." };
  const title = tidy(name, 60) ?? row.title;
  const items: MealItem[] = [];
  const lines = parseLines(row.items);
  for (const l of lines) {
    let foodId = l.foodId && (await repo.getFood(db, userId, l.foodId)) ? l.foodId : null;
    if (!foodId) {
      const saved = await saveFood(db, userId, {
        name: l.name,
        servingLabel: l.servingLabel,
        nutrients: scaleNutrients(l.nutrients, 1 / l.servings),
        image: l.image,
      });
      if (!saved.ok) continue;
      foodId = saved.value.id;
    }
    items.push({ foodId, servings: l.servings });
  }
  if (!items.length) return { ok: false, error: "Nothing in that entry to save." };
  if ((await repo.countMeals(db, userId)) >= MAX_MEALS)
    return { ok: false, error: `You have ${MAX_MEALS} saved meals. Delete some to add more.` };
  const meal = await repo.insertMeal(db, {
    userId,
    name: title,
    image: lines.find((l) => l.image)?.image ?? null,
    items,
  });
  // Re-point the entry at its new foods, so editing the meal later lines up.
  await repo.updateLogEntry(db, userId, entryId, {
    items: lines.map((l, i) => ({ ...l, foodId: items[i]?.foodId ?? l.foodId })),
    totals: sumNutrients(lines.map((l) => l.nutrients)),
  });
  return { ok: true, value: toMeal(meal) };
}

/* ---------- estimates ---------- */

export interface EstimateDeps {
  db: Db;
  llm: LlmAdapter;
  now: () => Date;
  limits: UsageLimits;
}

/**
 * Model calls one user can make in a local day, across plans, brain dumps, estimates, and
 * labels. Plans have their own, lower cap; this keeps one account from spending the month's
 * budget for everyone.
 */
export const DAILY_AI_CALLS = 40;
/** The share of the monthly AI budget that estimates and labels may use. */
export const FOOD_BUDGET_SHARE = 0.8;

/** Why photo or text help is off right now, or null when it may run. */
async function aiBlocked(
  deps: EstimateDeps,
  userId: string,
  localDate: string,
  now: Date,
): Promise<string | null> {
  const day = await getUsageForDay(deps.db, userId, localDate);
  if ((day?.calls ?? 0) >= DAILY_AI_CALLS)
    return "That is all the photo and text help for today. Pick from your foods or add one by hand.";
  // Food help stops at 80% of the monthly budget so there is always money left for plans.
  const block = await checkUsage(deps.db, userId, localDate, now, {
    dailyCap: Number.MAX_SAFE_INTEGER,
    monthlyBudgetUsd: deps.limits.monthlyBudgetUsd * FOOD_BUDGET_SHARE,
  });
  return block
    ? "Photo and text help is paused for this month. Pick from your foods or add one by hand."
    : null;
}

/**
 * Estimates a meal from a photo and/or a sentence, matched against the user's foods first.
 * Nothing is saved: the user confirms the lines, then logEntry logs them. Counts against the
 * monthly AI budget, not the daily plan cap.
 */
export async function estimateMeal(
  deps: EstimateDeps,
  userId: string,
  input: { description: string; photo: LlmImage | null },
): Promise<FoodResult<EstimateLine[]>> {
  const description = input.description.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!description && !input.photo) return { ok: false, error: "Add a photo or say what it is." };
  const { db } = deps;
  const now = deps.now();
  const { local } = await userDay(db, userId, now);
  const blocked = await aiBlocked(deps, userId, local.date, now);
  if (blocked) return { ok: false, error: blocked };
  const foods = (await repo.listFoods(db, userId)).map(toFoodItem);
  // Offer the current one of each kind, most used first, so the model prefers what they eat.
  const offered = foods
    .filter((f) => currentOfKind(f, foods).id === f.id)
    .sort((a, b) => b.uses - a.uses);
  try {
    const res = await deps.llm.completeJson(
      buildEstimatePrompt({
        description,
        hasPhoto: !!input.photo,
        foods: offered,
        meals: (await repo.listMeals(db, userId))
          .map(toMeal)
          .map((m) => ({ name: m.name, lines: mealLines(m, foods) })),
      }),
      estimateJsonSchema(),
      input.photo ? { images: [input.photo] } : undefined,
    );
    await recordCall(db, userId, local.date, res.model, res.usage);
    const lines = parseEstimate(res.json, offered);
    if (!lines.length)
      return {
        ok: false,
        error: "Could not tell what that is. Try a clearer photo or a few words.",
      };
    return { ok: true, value: lines };
  } catch (err) {
    console.warn("Food estimate failed", err);
    return { ok: false, error: "The estimate did not work. Try again." };
  }
}

/**
 * Reads a nutrition label from a photo into a food draft (nothing is saved). Same limits as
 * estimates.
 */
export async function readLabel(
  deps: EstimateDeps,
  userId: string,
  photo: LlmImage,
): Promise<FoodResult<LabelRead>> {
  const now = deps.now();
  const { local } = await userDay(deps.db, userId, now);
  const blocked = await aiBlocked(deps, userId, local.date, now);
  if (blocked) return { ok: false, error: blocked };
  try {
    const res = await deps.llm.completeJson(buildLabelPrompt(), labelJsonSchema(), {
      images: [photo],
    });
    await recordCall(deps.db, userId, local.date, res.model, res.usage);
    const label = parseLabel(res.json);
    return label
      ? { ok: true, value: label }
      : {
          ok: false,
          error: "Could not read that label. Get the whole panel in the photo, flat and sharp.",
        };
  } catch (err) {
    console.warn("Label read failed", err);
    return { ok: false, error: "Reading the label did not work. Try again." };
  }
}

export { mealNameFor };

/**
 * What the user usually eats around `time` (for a meal reminder), or null when no single
 * food or meal stands out: it needs at least two past entries near that time.
 */
export async function usualAt(
  db: Db,
  userId: string,
  now: Date,
  time: string,
): Promise<string | null> {
  const { local } = await userDay(db, userId, now);
  const from = addDaysYmd(local.date, -HISTORY_DAYS);
  const [foodRows, mealRows, recent] = await Promise.all([
    repo.listFoods(db, userId),
    repo.listMeals(db, userId),
    repo.listLogRange(db, userId, from, addDaysYmd(local.date, -1)),
  ]);
  const foods = foodRows.map(toFoodItem);
  const history = recent.map((r) => ({
    time: r.time,
    mealId: r.mealId,
    foodIds: parseLines(r.items).flatMap((l) => (l.foodId ? [l.foodId] : [])),
  }));
  const near = timeAffinity(history, time, foods);
  const top = quickPicks(foods, mealRows.map(toMeal), now, 1, { time, history })[0];
  return top && (near.get(top.id) ?? 0) >= 2 ? top.name : null;
}

/* ---------- goals ---------- */

/** Saves food goals from the form, or clears them with null. */
export async function saveGoals(
  db: Db,
  userId: string,
  now: Date,
  raw: unknown,
): Promise<FoodResult<NutritionProfile | null>> {
  if (raw === null) {
    await setNutrition(db, userId, null);
    return { ok: true, value: null };
  }
  const { local } = await userDay(db, userId, now);
  const year = Number(local.date.slice(0, 4));
  const profile = parseProfile(raw, year);
  if (!profile) return { ok: false, error: profileError(raw, year) ?? "Check your goals." };
  await setNutrition(db, userId, profile);
  return { ok: true, value: profile };
}

/** Marks a day as a training day, a rest day, or back to their usual week (null). */
export async function setTrainingDay(
  db: Db,
  userId: string,
  now: Date,
  requested: string | null,
  training: boolean | null,
): Promise<FoodResult<null>> {
  const { local } = await userDay(db, userId, now);
  const date = viewDate(local.date, requested);
  await updateDay(db, userId, date, () => ({ patch: { training }, result: null }));
  return { ok: true, value: null };
}
