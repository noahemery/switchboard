/**
 * Food tab server functions on PGlite with the mock product lookup and mock LLM: barcode lookup
 * and caching, foods and kinds (the 93/7 swap), logging, editing, saved meals, and estimates.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMockLookup } from "@/adapters/food/mock";
import { LookupUnavailable, type ProductLookup } from "@/adapters/food/openfoodfacts";
import { createMockLlm } from "@/adapters/llm/mock";
import type { Db } from "@/server/db/client";
import { days, foodLog, foodProducts, foods, llmUsage } from "@/server/db/schema";
import {
  addProduct,
  editEntry,
  estimateMeal,
  loadFood,
  logEntry,
  lookupBarcode,
  quickLog,
  saveFood,
  saveMealFromEntry,
  makeFoodCurrent,
  saveGoals,
  setTrainingDay,
  viewDate,
  readLabel,
  DAILY_AI_CALLS,
} from "@/server/food";
import { seedDemoUser } from "@/server/seed";
import { createTestDb, type TestDb } from "../helpers/db";

const NOW = new Date("2026-10-15T16:30:00Z"); // 11:30 in Chicago
const YOGURT = "099900001019";
const BEEF_93 = "099900001026";

let t: TestDb;
let db: Db;
let userId: string;
let calls: string[];

const countingLookup = (inner: ProductLookup = createMockLookup()): ProductLookup => {
  return async (code) => {
    calls.push(code);
    return inner(code);
  };
};
const scanDeps = (lookup = countingLookup()) => ({ db, lookup, now: () => NOW });
const limits = { dailyCap: 8, monthlyBudgetUsd: 20 };

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = (await seedDemoUser(db)).id;
  calls = [];
});
afterEach(async () => {
  await t.close();
});

describe("barcode lookup", () => {
  it("finds a saved food by its barcode without asking Open Food Facts for it again", async () => {
    const first = await lookupBarcode(scanDeps(), userId, YOGURT);
    expect(first.ok && first.value.food?.name).toBe("Greek Yogurt, Coconut");
    expect(first.ok && first.value.product.perServing).toEqual({
      kcal: 140,
      protein: 12,
      carbs: 15,
      fat: 3,
    });
    await lookupBarcode(scanDeps(), userId, YOGURT);
    expect(calls).toEqual(["0099900001019"]);
  });

  it("caches new products and misses, and rejects bad codes", async () => {
    const beef = await lookupBarcode(scanDeps(), userId, BEEF_93);
    expect(beef.ok && beef.value).toMatchObject({
      food: null,
      product: { name: "Ground Beef 93/7", servingG: 112 },
    });
    const miss = await lookupBarcode(scanDeps(), userId, "4006381333931");
    expect(miss).toEqual({
      ok: false,
      error: "Not in the product database yet. Add it by hand from the label.",
    });
    await lookupBarcode(scanDeps(), userId, "4006381333931");
    expect(calls).toEqual(["0099900001026", "4006381333931"]);
    expect((await db.select().from(foodProducts)).length).toBe(2);
    expect((await lookupBarcode(scanDeps(), userId, "12345")).ok).toBe(false);
  });

  it("says so when the product database is down", async () => {
    const down: ProductLookup = async () => {
      throw new LookupUnavailable("down");
    };
    const r = await lookupBarcode(scanDeps(down), userId, BEEF_93);
    expect(r).toEqual({
      ok: false,
      error: "The product database is not answering. Try again soon.",
    });
  });
});

describe("foods, kinds, and the 93/7 swap", () => {
  it("swaps the burrito's beef for the newer one of the same kind", async () => {
    const scan = await lookupBarcode(scanDeps(), userId, BEEF_93);
    if (!scan.ok) throw new Error(scan.error);
    const later = new Date(NOW.getTime() + 60_000);
    const added = await addProduct(db, userId, scan.value.product, "Ground beef");
    expect(added.ok && added.value).toMatchObject({
      name: "Ground Beef 93/7",
      kind: "Ground beef",
      nutrients: { kcal: 170, protein: 23.5 },
    });
    const data = await loadFood(db, userId, later);
    const burrito = data.meals.find((m) => m.name === "Beef Burrito")!;
    expect(burrito.lines.map((l) => l.name)).toEqual(["Ground Beef 93/7", "Flour Tortilla"]);
    expect(burrito.totals.kcal).toBe(380);
    // 80/20 is hidden from quick picks while 93/7 is current.
    expect(data.quick.map((q) => q.name)).not.toContain("Ground Beef 80/20");
    expect(data.kinds).toEqual(["Ground beef"]);

    const logged = await quickLog(db, userId, later, { type: "meal", id: burrito.id });
    expect(logged.ok && logged.value).toMatchObject({
      title: "Beef Burrito",
      totals: { kcal: 380 },
      source: "meal",
    });

    // Back to 80/20: marking it current switches the meal again.
    const beef80 = data.foods.find((f) => f.name === "Ground Beef 80/20")!;
    await makeFoodCurrent(db, userId, beef80.id, new Date(later.getTime() + 60_000));
    const after = await loadFood(db, userId, new Date(later.getTime() + 120_000));
    expect(after.meals.find((m) => m.id === burrito.id)!.lines[0]!.name).toBe("Ground Beef 80/20");
  });

  it("updates the saved food when the same barcode is saved again", async () => {
    const r = await saveFood(db, userId, {
      name: "Coconut Yogurt",
      barcode: YOGURT,
      servingLabel: "1 cup",
      nutrients: { kcal: 150, protein: 13, carbs: 16, fat: 3 },
      image: "https://evil.example/x.jpg",
    });
    expect(r.ok && r.value).toMatchObject({ name: "Coconut Yogurt", image: null });
    const data = await loadFood(db, userId, NOW);
    expect(data.foods.filter((f) => f.name.includes("Yogurt"))).toHaveLength(1);
    expect(
      (
        await saveFood(db, userId, {
          name: " ",
          servingLabel: "x",
          nutrients: { kcal: 1, protein: 0, carbs: 0, fat: 0 },
        })
      ).ok,
    ).toBe(false);
  });
});

describe("logging", () => {
  it("uses the food's own numbers, keeps new items, and can save them as foods", async () => {
    const data = await loadFood(db, userId, NOW);
    const yogurt = data.foods.find((f) => f.name.startsWith("Greek"))!;
    const r = await logEntry(db, userId, NOW, {
      lines: [
        { foodId: yogurt.id, servings: 2, nutrients: { kcal: 1, protein: 0, carbs: 0, fat: 0 } },
        {
          name: "Granola",
          servings: 1,
          servingLabel: "1/2 cup",
          nutrients: { kcal: 200, protein: 5, carbs: 30, fat: 7 },
          save: true,
        },
        { name: "Honey", servings: 1, nutrients: { kcal: 60, protein: 0, carbs: 17, fat: 0 } },
        { name: "Broken", servings: 1 },
      ],
      source: "photo",
    });
    if (!r.ok) throw new Error(r.error);
    expect(r.value).toMatchObject({
      time: "11:30",
      title: "Lunch",
      totals: { kcal: 540, protein: 29, carbs: 77, fat: 13 },
    });
    expect(r.value.lines.map((l) => [l.name, !!l.foodId])).toEqual([
      ["Greek Yogurt, Coconut", true],
      ["Granola", true],
      ["Honey", false],
    ]);
    const after = await loadFood(db, userId, NOW);
    expect(after.totals.kcal).toBe(540);
    expect(after.foods.find((f) => f.name === "Granola")).toMatchObject({ uses: 1 });
    expect(after.foods.find((f) => f.id === yogurt.id)!.uses).toBe(yogurt.uses + 1);
    expect(after.entries).toHaveLength(1);
  });

  it("logs a food in one tap, edits servings, and deletes when nothing is left", async () => {
    const data = await loadFood(db, userId, NOW);
    const banana = data.quick.find((q) => q.name === "Banana")!;
    const r = await quickLog(db, userId, NOW, { type: "food", id: banana.id });
    if (!r.ok) throw new Error(r.error);
    expect(r.value).toMatchObject({ title: "Banana", totals: { kcal: 105 } });
    const edited = await editEntry(db, userId, r.value.id, [2]);
    expect(edited.ok && edited.value?.totals.kcal).toBe(210);
    expect(await editEntry(db, userId, r.value.id, [0])).toEqual({ ok: true, value: null });
    expect(await db.select().from(foodLog)).toHaveLength(0);
    expect((await quickLog(db, userId, NOW, { type: "food", id: crypto.randomUUID() })).ok).toBe(
      false,
    );
  });

  it("saves an entry as a meal, turning estimated items into foods", async () => {
    const r = await logEntry(db, userId, NOW, {
      lines: [
        {
          name: "Chicken bowl",
          servings: 1,
          nutrients: { kcal: 650, protein: 45, carbs: 60, fat: 20 },
        },
      ],
      source: "text",
    });
    if (!r.ok) throw new Error(r.error);
    const meal = await saveMealFromEntry(db, userId, r.value.id, "Work Bowl");
    expect(meal.ok && meal.value).toMatchObject({ name: "Work Bowl", items: [{ servings: 1 }] });
    const data = await loadFood(db, userId, NOW);
    expect(data.meals.find((m) => m.name === "Work Bowl")!.totals.kcal).toBe(650);
    expect(data.entries[0]!.lines[0]!.foodId).toBeTruthy();
  });
});

describe("estimates", () => {
  const deps = () => ({ db, llm: createMockLlm(), now: () => NOW, limits });

  it("matches a description to the user's foods and records the call", async () => {
    const r = await estimateMeal(deps(), userId, {
      description: "a banana and yogurt",
      photo: null,
    });
    expect(r.ok && r.value.map((l) => [l.name, l.nutrients.kcal, l.confidence])).toEqual([
      ["Greek Yogurt, Coconut", 140, "high"],
      ["Banana", 105, "high"],
    ]);
    expect((await db.select().from(llmUsage))[0]).toMatchObject({ calls: 1, generations: 0 });
  });

  it("expands a saved meal into its foods", async () => {
    const r = await estimateMeal(deps(), userId, {
      description: "beef burrito and a banana",
      photo: null,
    });
    expect(r.ok && r.value.map((l) => [l.name, l.servings])).toEqual([
      ["Ground Beef 80/20", 1],
      ["Flour Tortilla", 1],
      ["Banana", 1],
    ]);
  });

  it("estimates something new from words, reads a photo as a known food, and needs input", async () => {
    const r = await estimateMeal(deps(), userId, {
      description: "chipotle bowl double chicken",
      photo: null,
    });
    expect(r.ok && r.value[0]).toMatchObject({
      foodId: null,
      nutrients: { kcal: 650 },
      confidence: "low",
    });
    const photo = await estimateMeal(deps(), userId, {
      description: "",
      photo: { mediaType: "image/jpeg", data: "AAAA" },
    });
    expect(photo.ok && photo.value).toHaveLength(1);
    expect(await estimateMeal(deps(), userId, { description: " ", photo: null })).toEqual({
      ok: false,
      error: "Add a photo or say what it is.",
    });
  });

  it("stops when the monthly budget is spent", async () => {
    const r = await estimateMeal(
      { ...deps(), limits: { dailyCap: 8, monthlyBudgetUsd: 0 } },
      userId,
      { description: "banana", photo: null },
    );
    expect(r.ok).toBe(false);
  });
});

describe("targets and past days", () => {
  it("sets targets from goals, the training toggle, and recent steps", async () => {
    // The demo user trains Mon, Tue, Thu, Fri; NOW is a Thursday.
    const thu = await loadFood(db, userId, NOW);
    expect(thu.targets).toMatchObject({ training: true, steps: null });
    expect(thu.goal).toBe("recomp");

    await setTrainingDay(db, userId, NOW, null, false);
    const rest = await loadFood(db, userId, NOW);
    expect(rest.targets!.training).toBe(false);
    expect(thu.targets!.kcal - rest.targets!.kcal).toBe(270);

    await db.insert(days).values([
      { userId, date: "2026-10-13", body: { steps: 12000 } },
      { userId, date: "2026-10-14", body: { steps: 14000 } },
    ]);
    const walked = await loadFood(db, userId, NOW);
    expect(walked.targets!.steps).toBe(13000);
    expect(walked.targets!.kcal).toBeGreaterThan(rest.targets!.kcal);

    await setTrainingDay(db, userId, NOW, null, null);
    expect((await loadFood(db, userId, NOW)).targets!.training).toBe(true);
  });

  it("validates goals and turns targets off", async () => {
    expect((await saveGoals(db, userId, NOW, { units: "us", weightLb: 150 })).ok).toBe(false);
    const ok = await saveGoals(db, userId, NOW, {
      units: "metric",
      sex: "female",
      birthYear: 1995,
      heightCm: 165,
      weightKg: 60,
      goal: "maintain",
      activity: "desk",
      trainingDays: [],
      trainingKcal: 300,
      custom: null,
    });
    expect(ok.ok && ok.value).toMatchObject({ heightCm: 165, goal: "maintain" });
    expect((await loadFood(db, userId, NOW)).targets).toMatchObject({ training: false });
    await saveGoals(db, userId, NOW, null);
    expect((await loadFood(db, userId, NOW)).targets).toBeNull();
  });

  it("logs to a past day, shows the week, and never logs to the future", async () => {
    const food = (await loadFood(db, userId, NOW)).foods.find((f) => f.name === "Banana")!;
    const r = await logEntry(db, userId, NOW, {
      lines: [{ foodId: food.id, servings: 2 }],
      source: "food",
      date: "2026-10-13",
      time: "08:00",
    });
    expect(r.ok && r.value.time).toBe("08:00");
    const past = await loadFood(db, userId, NOW, "2026-10-13");
    expect(past).toMatchObject({ date: "2026-10-13", today: "2026-10-15" });
    expect(past.entries).toHaveLength(1);

    await logEntry(db, userId, NOW, { lines: [{ foodId: food.id, servings: 1 }], source: "food" });
    const today = await loadFood(db, userId, NOW);
    expect(today.week.days.map((d) => d.kcal)).toEqual([0, 0, 0, 0, 210, 0, 105]);
    // Today is not over, so only Tuesday counts toward the average.
    expect(today.week).toMatchObject({ avg: { kcal: 210 }, logged: 1 });

    const future = await logEntry(db, userId, NOW, {
      lines: [{ foodId: food.id, servings: 1 }],
      source: "food",
      date: "2026-10-20",
    });
    expect(future.ok).toBe(true);
    expect((await loadFood(db, userId, NOW)).entries).toHaveLength(2);
  });

  it("moves an entry's time", async () => {
    const food = (await loadFood(db, userId, NOW)).foods[0]!;
    const r = await logEntry(db, userId, NOW, {
      lines: [{ foodId: food.id, servings: 1 }],
      source: "food",
    });
    if (!r.ok) throw new Error(r.error);
    const moved = await editEntry(db, userId, r.value.id, [1], "07:45");
    expect(moved.ok && moved.value?.time).toBe("07:45");
    const kept = await editEntry(db, userId, r.value.id, [1], "nope");
    expect(kept.ok && kept.value?.time).toBe("07:45");
  });

  it("only shows real dates from the last 60 days", () => {
    expect(viewDate("2026-10-15", "2026-10-14")).toBe("2026-10-14");
    expect(viewDate("2026-10-15", "2026-08-16")).toBe("2026-08-16");
    expect(viewDate("2026-10-15", "2026-08-15")).toBe("2026-10-15");
    expect(viewDate("2026-10-15", "2026-10-16")).toBe("2026-10-15");
    expect(viewDate("2026-03-15", "2026-02-31")).toBe("2026-03-15");
    expect(viewDate("2026-10-15", undefined)).toBe("2026-10-15");
  });
});

describe("labels and limits", () => {
  const deps = () => ({ db, llm: createMockLlm(), now: () => NOW, limits });
  const photo = { mediaType: "image/jpeg" as const, data: "AAAA" };

  it("reads a label into a draft and records the call", async () => {
    const r = await readLabel(deps(), userId, photo);
    expect(r.ok && r.value).toMatchObject({
      name: "Protein Bar, Peanut Butter",
      servingLabel: "1 bar (60 g)",
      nutrients: { kcal: 230, protein: 20 },
    });
    expect((await db.select().from(llmUsage))[0]).toMatchObject({ calls: 1 });
  });

  it("stops photo and text help after the day's limit for one user", async () => {
    await db.insert(llmUsage).values({ userId, date: "2026-10-15", calls: DAILY_AI_CALLS });
    const label = await readLabel(deps(), userId, photo);
    expect(label.ok || label.error).toMatch(/all the photo and text help for today/);
    const est = await estimateMeal(deps(), userId, { description: "banana", photo: null });
    expect(est.ok).toBe(false);
  });
});

describe("limits on outside lookups and ownership", () => {
  it("says to wait when the lookup limit is reached, but still finds saved foods", async () => {
    const deps = { ...scanDeps(), allow: () => false };
    const r = await lookupBarcode(deps, userId, BEEF_93);
    expect(r.ok || r.error).toMatch(/Try again in a minute/);
    expect(calls).toEqual([]);
    const own = await lookupBarcode(deps, userId, YOGURT);
    expect(own.ok && own.value.food?.name).toBe("Greek Yogurt, Coconut");
  });

  it("links only the user's own saved meal to a log entry", async () => {
    const data = await loadFood(db, userId, NOW);
    const food = data.foods[0]!;
    const theirs = await logEntry(db, userId, NOW, {
      lines: [{ foodId: food.id, servings: 1 }],
      source: "meal",
      mealId: crypto.randomUUID(),
    });
    expect(theirs.ok).toBe(true);
    const rows = await db.select().from(foodLog);
    expect(rows[0]!.mealId).toBeNull();
  });
});

describe("review fixes", () => {
  it("serves photos by URL and keeps the photo when the form sends that URL back", async () => {
    const photo = "data:image/jpeg;base64,/9j/AAAA";
    const r = await saveFood(db, userId, {
      name: "Overnight oats",
      servingLabel: "1 jar",
      nutrients: { kcal: 350, protein: 20, carbs: 45, fat: 9 },
      image: photo,
    });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.image).toMatch(new RegExp(`^/api/food/image/${r.value.id}\\?v=\\d+$`));
    const again = await saveFood(db, userId, {
      id: r.value.id,
      name: "Overnight oats",
      servingLabel: "1 jar",
      nutrients: { kcal: 360, protein: 20, carbs: 45, fat: 9 },
      image: r.value.image,
    });
    expect(again.ok).toBe(true);
    expect(foodsWithPhoto(await db.select().from(foods))).toEqual([photo]);
    // Logging stores the short URL on the line, never the photo itself.
    const logged = await logEntry(db, userId, NOW, {
      lines: [{ foodId: r.value.id, servings: 1 }],
      source: "food",
    });
    expect(logged.ok && logged.value.lines[0]!.image).toMatch(/^\/api\/food\/image\//);
  });

  it("scales edits from the food's own numbers, so rounding never compounds", async () => {
    const r = await saveFood(db, userId, {
      name: "Mint",
      servingLabel: "1 piece",
      nutrients: { kcal: 15, protein: 0, carbs: 4, fat: 0 },
    });
    if (!r.ok) throw new Error(r.error);
    const e = await logEntry(db, userId, NOW, {
      lines: [{ foodId: r.value.id, servings: 0.1 }],
      source: "food",
    });
    if (!e.ok) throw new Error(e.error);
    const edited = await editEntry(db, userId, e.value.id, [20]);
    expect(edited.ok && edited.value?.totals.kcal).toBe(300);
  });
});

const foodsWithPhoto = (rows: Array<{ image: string | null }>) =>
  rows.flatMap((f) => (f.image?.startsWith("data:") ? [f.image] : []));
