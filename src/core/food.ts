/**
 * Food logging logic (T12): nutrient math, barcode checks, the Open Food Facts normalizer, quick
 * picks, food kinds ("93/7 beef this week"), and the estimate prompt and parser. Pure.
 */
import type { JsonSchema, PromptPair } from "./types";

/* ---------- nutrients ---------- */

export interface Nutrients {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}

export const NUTRIENT_KEYS = ["kcal", "protein", "carbs", "fat"] as const;
export const ZERO: Nutrients = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

/** kcal to whole numbers, grams to one decimal. */
export function roundNutrients(n: Nutrients): Nutrients {
  const g = (v: number) => Math.round(v * 10) / 10;
  return { kcal: Math.round(n.kcal), protein: g(n.protein), carbs: g(n.carbs), fat: g(n.fat) };
}

export function scaleNutrients(n: Nutrients, factor: number): Nutrients {
  return roundNutrients({
    kcal: n.kcal * factor,
    protein: n.protein * factor,
    carbs: n.carbs * factor,
    fat: n.fat * factor,
  });
}

export function sumNutrients(list: readonly Nutrients[]): Nutrients {
  return roundNutrients(
    list.reduce(
      (a, n) => ({
        kcal: a.kcal + n.kcal,
        protein: a.protein + n.protein,
        carbs: a.carbs + n.carbs,
        fat: a.fat + n.fat,
      }),
      ZERO,
    ),
  );
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
};

/** Reads { kcal, protein, carbs, fat } with each value clamped to a sane range, or null. */
export function parseNutrients(raw: unknown): Nutrients | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kcal = num(r.kcal);
  if (kcal === null) return null;
  const g = (k: string) => Math.min(num(r[k]) ?? 0, 1000);
  return roundNutrients({
    kcal: Math.min(kcal, 10000),
    protein: g("protein"),
    carbs: g("carbs"),
    fat: g("fat"),
  });
}

/* ---------- barcodes ---------- */

/** GS1 check digit for the digits before it. */
function checkDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

/** The 12-digit UPC-A for a zero-suppressed 8-digit UPC-E code (number system 0 or 1). */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [ns, d1, d2, d3, d4, d5, d6, check] = code.split("");
  const last = Number(d6);
  const body =
    last <= 2
      ? `${d1}${d2}${d6}0000${d3}${d4}${d5}`
      : last === 3
        ? `${d1}${d2}${d3}00000${d4}${d5}`
        : last === 4
          ? `${d1}${d2}${d3}${d4}00000${d5}`
          : `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${ns}${body}${check}`;
}

const isValidGs1 = (d: string) => checkDigit(d.slice(0, -1)) === Number(d.at(-1));

/**
 * The keys a scanned or typed barcode could stand for, most likely first: EAN-8, UPC-E
 * (expanded), UPC-A, EAN-13, or GTIN-14, with UPC-A padded to 13 digits so one product has one
 * key. An 8-digit code can be valid as both EAN-8 and UPC-E; the scanner's `format` settles it,
 * otherwise both are returned. Empty for anything that is not a valid barcode.
 */
export function barcodeCandidates(raw: string, format?: string): string[] {
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return [];
  if (digits.length !== 8) {
    if (!isValidGs1(digits)) return [];
    return [digits.length === 12 ? `0${digits}` : digits];
  }
  const upcA = expandUpcE(digits);
  const asUpcE = upcA && isValidGs1(upcA) ? `0${upcA}` : null;
  if (format === "upc_e") return asUpcE ? [asUpcE] : [];
  return [isValidGs1(digits) ? digits : null, format === "ean_8" ? null : asUpcE].filter(
    (c): c is string => !!c,
  );
}

/** The most likely key for a barcode, or null when it is not a valid one. */
export function canonicalBarcode(raw: string, format?: string): string | null {
  return barcodeCandidates(raw, format)[0] ?? null;
}

/* ---------- Open Food Facts ---------- */

export interface Product {
  barcode: string;
  name: string;
  brand: string | null;
  /** Front-of-pack photo, full size and small, when Open Food Facts has one. */
  imageUrl: string | null;
  imageSmallUrl: string | null;
  servingLabel: string;
  servingG: number | null;
  per100g: Nutrients | null;
  perServing: Nutrients | null;
}

/** Images we show come only from these hosts (or are the user's own data: thumbnails). */
export const IMAGE_HOSTS = ["images.openfoodfacts.org", "static.openfoodfacts.org"];

export function safeImageUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && IMAGE_HOSTS.includes(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

const KJ_PER_KCAL = 4.184;

function offNutrients(n: Record<string, unknown>, suffix: "_100g" | "_serving"): Nutrients | null {
  const kcal = num(n[`energy-kcal${suffix}`]) ?? (num(n[`energy${suffix}`]) ?? -1) / KJ_PER_KCAL;
  if (kcal < 0) return null;
  return roundNutrients({
    kcal,
    protein: num(n[`proteins${suffix}`]) ?? 0,
    carbs: num(n[`carbohydrates${suffix}`]) ?? 0,
    fat: num(n[`fat${suffix}`]) ?? 0,
  });
}

/** Grams in a serving label like "150 g", "1 cup (227g)", or "2 tbsp (30 g)". */
export function servingGrams(label: string): number | null {
  const m = label.match(/(\d+(?:[.,]\d+)?)\s*g\b/i);
  if (!m) return null;
  const g = Number(m[1]!.replace(",", "."));
  return g > 0 && g < 5000 ? g : null;
}

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";

/**
 * Normalizes an Open Food Facts product response (API v2 or v3) into a Product, or null when
 * the product is missing or has neither a name nor any calories.
 */
export function normalizeOff(barcode: string, json: unknown): Product | null {
  if (!json || typeof json !== "object") return null;
  const body = json as Record<string, unknown>;
  const p = body.product as Record<string, unknown> | undefined;
  const found =
    body.status === 1 || (typeof body.status === "string" && body.status.startsWith("success"));
  if (!p || typeof p !== "object" || !found) return null;
  const name =
    clean(p.product_name_en, 100) || clean(p.product_name, 100) || clean(p.generic_name, 100);
  const nutriments = (p.nutriments ?? {}) as Record<string, unknown>;
  const per100g = offNutrients(nutriments, "_100g");
  let perServing = offNutrients(nutriments, "_serving");
  if (!name && !per100g && !perServing) return null;
  const servingLabel = clean(p.serving_size, 60);
  const servingG =
    num(p.serving_quantity) && num(p.serving_quantity)! < 5000
      ? Math.round(num(p.serving_quantity)! * 10) / 10
      : servingLabel
        ? servingGrams(servingLabel)
        : null;
  if (!perServing && per100g && servingG) perServing = scaleNutrients(per100g, servingG / 100);
  return {
    barcode,
    name: name || "Unnamed product",
    brand: clean(p.brands, 60).split(",")[0]?.trim() || null,
    imageUrl: safeImageUrl(p.image_front_url) ?? safeImageUrl(p.image_url),
    imageSmallUrl: safeImageUrl(p.image_front_small_url) ?? safeImageUrl(p.image_small_url),
    servingLabel: servingLabel || (perServing ? "1 serving" : "100 g"),
    servingG: servingG ?? (perServing ? null : 100),
    per100g,
    perServing: perServing ?? per100g,
  };
}

/* ---------- the user's foods and meals ---------- */

export interface FoodItem {
  id: string;
  name: string;
  brand: string | null;
  image: string | null;
  servingLabel: string;
  /** Per serving. */
  nutrients: Nutrients;
  /** Foods of one kind stand in for each other ("Ground beef": 80/20 or 93/7). */
  kind: string | null;
  uses: number;
  /** ISO time it was last logged or marked as the current one of its kind. */
  lastUsedAt: string | null;
  createdAt: string;
}

export interface MealItem {
  foodId: string;
  servings: number;
}

export interface Meal {
  id: string;
  name: string;
  image: string | null;
  items: MealItem[];
  uses: number;
  lastUsedAt: string | null;
}

const latest = (f: FoodItem) => f.lastUsedAt ?? f.createdAt;

/**
 * The food to use in place of `food`: the most recently used or added food of the same kind,
 * so after scanning 93/7 beef, the burrito meal uses 93/7 until something newer comes along.
 */
export function currentOfKind(food: FoodItem, all: readonly FoodItem[]): FoodItem {
  const kind = food.kind?.trim().toLowerCase();
  if (!kind) return food;
  return all
    .filter((f) => f.kind?.trim().toLowerCase() === kind)
    .reduce((best, f) => (latest(f) > latest(best) ? f : best), food);
}

export interface LogLine {
  foodId: string | null;
  name: string;
  servings: number;
  servingLabel: string;
  image: string | null;
  /** Nutrients for this portion (servings already applied). */
  nutrients: Nutrients;
}

export const MAX_SERVINGS = 20;
export const clampServings = (s: number) =>
  Math.min(MAX_SERVINGS, Math.max(0.1, Math.round((Number.isFinite(s) ? s : 1) * 100) / 100));

export function lineFor(food: FoodItem, servings: number): LogLine {
  const s = clampServings(servings);
  return {
    foodId: food.id,
    name: food.name,
    servings: s,
    servingLabel: food.servingLabel,
    image: safeLineImage(food.image),
    nutrients: scaleNutrients(food.nutrients, s),
  };
}

/** The same line at a new number of servings (its nutrients scale with it). */
export function rescaleLine(line: LogLine, servings: number): LogLine {
  const s = clampServings(servings);
  const per = line.servings > 0 ? 1 / line.servings : 1;
  return { ...line, servings: s, nutrients: scaleNutrients(line.nutrients, per * s) };
}

/** Log lines as stored, read defensively (bad lines dropped). */
export function parseLines(raw: unknown): LogLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    const nutrients = parseNutrients(o.nutrients);
    const name = clean(o.name, 80);
    if (!nutrients || !name) return [];
    return [
      {
        foodId: typeof o.foodId === "string" ? o.foodId : null,
        name,
        servings: clampServings(num(o.servings) ?? 1),
        servingLabel: clean(o.servingLabel, 60) || "1 serving",
        image: safeLineImage(o.image),
        nutrients,
      },
    ];
  });
}

/** Max length of a stored data: thumbnail (a 160 px JPEG is about 8 to 15 KB). */
export const MAX_THUMB_CHARS = 60_000;

/** A picture we can store for a food: an Open Food Facts URL or a small data: JPEG/PNG/WebP. */
export function safeFoodImage(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v))
    return v.length <= MAX_THUMB_CHARS ? v : null;
  return safeImageUrl(v);
}

/** Where a food's own photo is served (src/app/api/food/image/[id]/route.ts). */
export const FOOD_IMAGE_PATH = "/api/food/image/";
const OWN_IMAGE = /^\/api\/food\/image\/[0-9a-f-]{36}(\?v=\d+)?$/;

/** The URL a food's stored photo is shown from; `version` changes when the photo does. */
export const ownImagePath = (foodId: string, version: number) =>
  `${FOOD_IMAGE_PATH}${foodId}?v=${version}`;

/** A picture for a log line or meal: Open Food Facts or a food's own photo URL, never raw data. */
export function safeLineImage(v: unknown): string | null {
  if (typeof v !== "string") return null;
  return OWN_IMAGE.test(v) ? v : safeImageUrl(v);
}

/** Lines for a meal, each food swapped for the current one of its kind; missing foods skipped. */
export function mealLines(meal: Meal, foods: readonly FoodItem[]): LogLine[] {
  const byId = new Map(foods.map((f) => [f.id, f]));
  return meal.items.flatMap((it) => {
    const f = byId.get(it.foodId);
    return f ? [lineFor(currentOfKind(f, foods), it.servings)] : [];
  });
}

export interface QuickPick {
  type: "food" | "meal";
  id: string;
  name: string;
  image: string | null;
  kcal: number;
  protein: number;
}

/** Uses, fading with time since last use (a week halves the weight). */
function score(uses: number, lastUsedAt: string | null, now: Date): number {
  if (!uses) return 0;
  const days = lastUsedAt ? (now.getTime() - Date.parse(lastUsedAt)) / 86_400_000 : 30;
  return uses / (1 + Math.max(0, days) / 7);
}

/** A past log entry, for learning what the user eats at this time of day. */
export interface PastEntry {
  time: string;
  foodIds: string[];
  mealId: string | null;
}

/** Minutes between two clock times, the short way around midnight. */
function clockGap(a: string, b: string): number {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const d = Math.abs(m(a) - m(b));
  return Math.min(d, 1440 - d);
}

/** Within this many minutes of now, a past entry counts toward "eaten around this time". */
export const TIME_WINDOW = 75;
const AFFINITY_WEIGHT = 1.2;

/**
 * How many past entries near this time of day had each meal or food. A meal entry counts for
 * the meal only; foods count as the current one of their kind (80/20 history helps 93/7).
 */
export function timeAffinity(
  history: readonly PastEntry[],
  time: string,
  foods: readonly FoodItem[],
): Map<string, number> {
  const byId = new Map(foods.map((f) => [f.id, f]));
  const out = new Map<string, number>();
  const bump = (id: string) => out.set(id, (out.get(id) ?? 0) + 1);
  for (const e of history) {
    if (!/^\d{2}:\d{2}$/.test(e.time) || clockGap(e.time, time) > TIME_WINDOW) continue;
    if (e.mealId) {
      bump(e.mealId);
      continue;
    }
    for (const id of new Set(e.foodIds)) {
      const f = byId.get(id);
      if (f) bump(currentOfKind(f, foods).id);
    }
  }
  return out;
}

/**
 * What to offer for one-tap logging: saved meals and foods by how often and how recently they
 * were used, lifted by what the user has eaten around this time of day lately, then anything
 * never used, newest first. Foods replaced by a newer one of the same kind are left out.
 */
export function quickPicks(
  foods: readonly FoodItem[],
  meals: readonly Meal[],
  now: Date,
  limit = 12,
  context?: { time: string; history: readonly PastEntry[] },
): QuickPick[] {
  const near = context ? timeAffinity(context.history, context.time, foods) : new Map();
  const lift = (id: string) => AFFINITY_WEIGHT * (near.get(id) ?? 0);
  const current = foods.filter((f) => currentOfKind(f, foods).id === f.id);
  const items = [
    ...meals.map((m) => {
      const t = sumNutrients(mealLines(m, foods).map((l) => l.nutrients));
      const firstImage = mealLines(m, foods).find((l) => l.image)?.image ?? null;
      return {
        pick: {
          type: "meal" as const,
          id: m.id,
          name: m.name,
          image: m.image ?? firstImage,
          kcal: t.kcal,
          protein: t.protein,
        },
        s: score(m.uses, m.lastUsedAt, now) + lift(m.id),
        at: m.lastUsedAt ?? "",
      };
    }),
    ...current.map((f) => ({
      pick: {
        type: "food" as const,
        id: f.id,
        name: f.name,
        image: f.image,
        kcal: f.nutrients.kcal,
        protein: f.nutrients.protein,
      },
      s: score(f.uses, f.lastUsedAt, now) + lift(f.id),
      at: f.lastUsedAt ?? f.createdAt,
    })),
  ];
  return items
    .sort((a, b) => b.s - a.s || b.at.localeCompare(a.at))
    .slice(0, limit)
    .map((x) => x.pick);
}

/* ---------- estimates from a photo or a description ---------- */

export interface EstimateLine {
  /** A food from the user's list, or null for something new. */
  foodId: string | null;
  name: string;
  servings: number;
  servingLabel: string;
  nutrients: Nutrients;
  confidence: "high" | "medium" | "low";
}

export const MAX_ESTIMATE_ITEMS = 12;
export const MAX_DESCRIPTION = 300;

export const ESTIMATE_SCHEMA_TITLE = "food_estimate";

export function estimateJsonSchema(): JsonSchema {
  const n = { type: "number", minimum: 0 };
  return {
    title: ESTIMATE_SCHEMA_TITLE,
    type: "object",
    properties: {
      items: {
        type: "array",
        maxItems: MAX_ESTIMATE_ITEMS,
        items: {
          type: "object",
          properties: {
            foodId: { type: ["string", "null"], description: "id from the list, or null" },
            name: { type: "string" },
            servings: { ...n, description: "servings of the listed food, or 1 for new items" },
            servingLabel: { type: "string", description: "what one serving is" },
            kcal: { ...n, description: "for the whole portion" },
            protein: n,
            carbs: n,
            fat: n,
            confidence: { type: "string", enum: ["high", "medium", "low"] },
          },
          required: ["name", "servings", "kcal", "protein", "carbs", "fat", "confidence"],
        },
      },
    },
    required: ["items"],
  };
}

export function buildEstimatePrompt(input: {
  description: string;
  hasPhoto: boolean;
  foods: readonly FoodItem[];
  /** Saved meals as their foods today, so "my burrito" comes back as its parts. */
  meals?: readonly {
    name: string;
    lines: readonly { foodId: string | null; servings: number }[];
  }[];
}): PromptPair {
  const meals = (input.meals ?? [])
    .map((m) => ({ name: m.name, parts: m.lines.filter((l) => l.foodId) }))
    .filter((m) => m.parts.length)
    .slice(0, 30)
    .map((m) => `* ${m.name} = ${m.parts.map((l) => `${l.servings} × ${l.foodId}`).join(", ")}`);
  const list = input.foods.length
    ? input.foods
        .slice(0, 80)
        .map(
          (f) =>
            `- ${f.id} | ${f.name}${f.brand ? ` (${f.brand})` : ""} | 1 serving = ${f.servingLabel} | ${f.nutrients.kcal} kcal, ${f.nutrients.protein} g protein, ${f.nutrients.carbs} g carbs, ${f.nutrients.fat} g fat`,
        )
        .join("\n")
    : "(none yet)";
  return {
    system: [
      "You estimate what someone is eating and its nutrition, for a food log.",
      "List each distinct item once. When an item matches a food from their list, use its id and give servings in that food's serving; the app uses its own numbers for listed foods.",
      "For anything else, set foodId to null, servings to 1, and estimate kcal and grams of protein, carbs, and fat for the whole portion. For a named restaurant chain, use its published nutrition when you know it.",
      "Estimate portions from plate size, utensils, and packaging in the photo. Say low confidence when you are guessing.",
      "When they ate one of their saved meals, list that meal's foods as separate items with the meal's servings.",
      "Never invent items you cannot see or that were not described.",
    ].join("\n"),
    user: [
      `Their foods:\n${list}`,
      ...(meals.length ? [`Their saved meals (servings × food id):\n${meals.join("\n")}`] : []),
      input.hasPhoto ? "A photo of the meal is attached." : "No photo.",
      `Their description: ${input.description.trim() || "(none)"}`,
      "Return the items.",
    ].join("\n\n"),
  };
}

/** Validates the model's estimate: known ids only, clamped numbers, listed foods use their own numbers. */
export function parseEstimate(raw: unknown, foods: readonly FoodItem[]): EstimateLine[] {
  if (!raw || typeof raw !== "object") return [];
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const byId = new Map(foods.map((f) => [f.id, f]));
  const out: EstimateLine[] = [];
  for (const it of items.slice(0, MAX_ESTIMATE_ITEMS)) {
    if (!it || typeof it !== "object") continue;
    const r = it as Record<string, unknown>;
    const conf = r.confidence === "high" || r.confidence === "low" ? r.confidence : "medium";
    const servings = clampServings(num(r.servings) ?? 1);
    const food = typeof r.foodId === "string" ? byId.get(r.foodId) : undefined;
    if (food) {
      const line = lineFor(food, servings);
      out.push({ ...line, foodId: food.id, confidence: conf });
      continue;
    }
    const name = clean(r.name, 80);
    const nutrients = parseNutrients(r);
    if (!name || !nutrients) continue;
    // New items come back as the whole portion, so they are one serving of themselves.
    out.push({
      foodId: null,
      name,
      servings: 1,
      servingLabel: clean(r.servingLabel, 60) || "1 portion",
      nutrients,
      confidence: conf,
    });
  }
  return out;
}

/** "Breakfast", "Lunch", "Dinner", or "Snack" for a log time, for default titles. */
export function mealNameFor(time: string): string {
  const h = Number(time.slice(0, 2));
  if (h >= 4 && h < 11) return "Breakfast";
  if (h >= 11 && h < 15) return "Lunch";
  if (h >= 17 && h < 22) return "Dinner";
  return "Snack";
}

/* ---------- nutrition labels ---------- */

export const LABEL_SCHEMA_TITLE = "nutrition_label";

export interface LabelRead {
  name: string;
  brand: string | null;
  servingLabel: string;
  servingG: number | null;
  /** Per serving. */
  nutrients: Nutrients;
}

export function labelJsonSchema(): JsonSchema {
  const n = { type: "number", minimum: 0 };
  return {
    title: LABEL_SCHEMA_TITLE,
    type: "object",
    properties: {
      readable: { type: "boolean", description: "false if no nutrition panel can be read" },
      name: { type: "string", description: "product name if visible, else empty" },
      brand: { type: "string", description: "brand if visible, else empty" },
      servingLabel: {
        type: "string",
        description: 'serving size as printed, like "2/3 cup (55 g)"',
      },
      servingG: { type: ["number", "null"], description: "grams in one serving, if printed" },
      kcal: { ...n, description: "calories per serving (kcal)" },
      protein: n,
      carbs: { ...n, description: "total carbohydrate" },
      fat: { ...n, description: "total fat" },
    },
    required: ["readable", "servingLabel", "kcal", "protein", "carbs", "fat"],
  };
}

export function buildLabelPrompt(): PromptPair {
  return {
    system: [
      "You read Nutrition Facts panels from photos for a food log.",
      "Give the values per serving exactly as printed. If only per 100 g is printed, use a 100 g serving.",
      "Calories are kcal; if only kJ is printed, divide by 4.184.",
      "Use total carbohydrate and total fat. Set readable to false if the panel is not in the photo or too blurry to read.",
    ].join("\n"),
    user: "Read the nutrition panel in the attached photo.",
  };
}

/** The label's values, or null when the model could not read it or the numbers are not usable. */
export function parseLabel(raw: unknown): LabelRead | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.readable === false) return null;
  const nutrients = parseNutrients(r);
  if (!nutrients) return null;
  const g = num(r.servingG);
  return {
    name: clean(r.name, 80),
    brand: clean(r.brand, 60) || null,
    servingLabel: clean(r.servingLabel, 60) || "1 serving",
    servingG: g !== null && g > 0 && g <= 5000 ? Math.round(g * 10) / 10 : null,
    nutrients,
  };
}
