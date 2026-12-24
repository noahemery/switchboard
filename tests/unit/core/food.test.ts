import { describe, expect, it } from "vitest";
import {
  barcodeCandidates,
  buildEstimatePrompt,
  canonicalBarcode,
  currentOfKind,
  estimateJsonSchema,
  expandUpcE,
  lineFor,
  mealLines,
  mealNameFor,
  normalizeOff,
  parseEstimate,
  parseLines,
  parseNutrients,
  rescaleLine,
  safeFoodImage,
  quickPicks,
  safeLineImage,
  ownImagePath,
  parseLabel,
  buildLabelPrompt,
  labelJsonSchema,
  timeAffinity,
  type PastEntry,
  safeImageUrl,
  scaleNutrients,
  servingGrams,
  sumNutrients,
  type FoodItem,
  type Meal,
} from "@/core/food";

const food = (id: string, over: Partial<FoodItem> = {}): FoodItem => ({
  id,
  name: id,
  brand: null,
  image: null,
  servingLabel: "1 serving",
  nutrients: { kcal: 100, protein: 10, carbs: 5, fat: 4 },
  kind: null,
  uses: 0,
  lastUsedAt: null,
  createdAt: "2026-10-01T12:00:00.000Z",
  ...over,
});

describe("nutrient math", () => {
  it("scales, rounds, and sums", () => {
    expect(scaleNutrients({ kcal: 140, protein: 12.33, carbs: 8, fat: 6.66 }, 1.5)).toEqual({
      kcal: 210,
      protein: 18.5,
      carbs: 12,
      fat: 10,
    });
    expect(
      sumNutrients([
        { kcal: 100.4, protein: 1.04, carbs: 0, fat: 0 },
        { kcal: 50.4, protein: 2.04, carbs: 1, fat: 1 },
      ]),
    ).toEqual({ kcal: 151, protein: 3.1, carbs: 1, fat: 1 });
    expect(sumNutrients([])).toEqual({ kcal: 0, protein: 0, carbs: 0, fat: 0 });
  });

  it("parses nutrients, needing kcal and clamping the rest", () => {
    expect(parseNutrients({ kcal: "250", protein: 20, fat: -3 })).toEqual({
      kcal: 250,
      protein: 20,
      carbs: 0,
      fat: 0,
    });
    expect(parseNutrients({ protein: 20 })).toBeNull();
    expect(parseNutrients({ kcal: 99999, protein: 5000 })).toMatchObject({
      kcal: 10000,
      protein: 1000,
    });
    expect(parseNutrients(null)).toBeNull();
  });
});

describe("canonicalBarcode", () => {
  it("accepts EAN-13, UPC-A (padded to 13), EAN-8, and GTIN-14 with a valid check digit", () => {
    expect(canonicalBarcode("4006381333931")).toBe("4006381333931");
    expect(canonicalBarcode("036000291452")).toBe("0036000291452");
    expect(canonicalBarcode(" 0360-0029 1452 ")).toBe("0036000291452");
    expect(canonicalBarcode("96385074")).toBe("96385074");
    expect(canonicalBarcode("10036000291459")).toBe("10036000291459");
  });

  it("expands UPC-E codes from small packages to UPC-A", () => {
    expect(expandUpcE("01234565")).toBe("012345000065");
    expect(expandUpcE("04252614")).toBe("042100005264");
    expect(expandUpcE("21234565")).toBeNull();
    // Not a valid EAN-8, so only UPC-E fits.
    expect(canonicalBarcode("04252614")).toBe("0042100005264");
    // Valid both ways: both keys unless the scanner said which.
    expect(barcodeCandidates("01234565")).toEqual(["01234565", "0012345000065"]);
    expect(barcodeCandidates("01234565", "upc_e")).toEqual(["0012345000065"]);
    expect(barcodeCandidates("01234565", "ean_8")).toEqual(["01234565"]);
  });

  it("rejects bad check digits, letters, and odd lengths", () => {
    expect(canonicalBarcode("4006381333932")).toBeNull();
    expect(canonicalBarcode("03600029145X")).toBeNull();
    expect(canonicalBarcode("12345")).toBeNull();
    expect(canonicalBarcode("")).toBeNull();
  });
});

describe("Open Food Facts", () => {
  const img =
    "https://images.openfoodfacts.org/images/products/400/638/133/3931/front_en.4.400.jpg";

  it("normalizes a v2 product with per-serving values", () => {
    const p = normalizeOff("4006381333931", {
      status: 1,
      product: {
        product_name: "  Greek  Yogurt, Coconut ",
        brands: "Demo Dairy, Demo Group",
        image_front_url: img,
        image_front_small_url: img.replace("400.jpg", "200.jpg"),
        serving_size: "1 container (150 g)",
        serving_quantity: "150",
        nutriments: {
          "energy-kcal_100g": 93.3,
          proteins_100g: 8,
          carbohydrates_100g: 10,
          fat_100g: 2,
          "energy-kcal_serving": 140,
          proteins_serving: 12,
          carbohydrates_serving: 15,
          fat_serving: 3,
        },
      },
    });
    expect(p).toEqual({
      barcode: "4006381333931",
      name: "Greek Yogurt, Coconut",
      brand: "Demo Dairy",
      imageUrl: img,
      imageSmallUrl: img.replace("400.jpg", "200.jpg"),
      servingLabel: "1 container (150 g)",
      servingG: 150,
      per100g: { kcal: 93, protein: 8, carbs: 10, fat: 2 },
      perServing: { kcal: 140, protein: 12, carbs: 15, fat: 3 },
    });
  });

  it("derives a serving from per-100 g values and converts kJ when kcal is missing", () => {
    const p = normalizeOff("96385074", {
      status: "success",
      product: {
        product_name: "Ground Beef 93/7",
        serving_size: "4 oz (112 g)",
        nutriments: { energy_100g: 640, proteins_100g: 21, fat_100g: 7 },
      },
    })!;
    expect(p.per100g).toEqual({ kcal: 153, protein: 21, carbs: 0, fat: 7 });
    expect(p.servingG).toBe(112);
    expect(p.perServing).toEqual({ kcal: 171, protein: 23.5, carbs: 0, fat: 7.8 });
    expect(p.imageUrl).toBeNull();
  });

  it("falls back to 100 g when there is no serving, and drops unsafe image hosts", () => {
    const p = normalizeOff("96385074", {
      status: 1,
      product: {
        product_name: "Oats",
        image_front_url: "https://evil.example/x.jpg",
        nutriments: { "energy-kcal_100g": 380, proteins_100g: 13 },
      },
    })!;
    expect(p).toMatchObject({ servingLabel: "100 g", servingG: 100, imageUrl: null });
    expect(p.perServing).toEqual(p.per100g);
  });

  it("returns null when the product is not found or empty", () => {
    expect(normalizeOff("1", { status: 0, status_verbose: "product not found" })).toBeNull();
    expect(normalizeOff("1", { status: 1, product: {} })).toBeNull();
    expect(normalizeOff("1", "nope")).toBeNull();
  });

  it("reads grams out of serving labels", () => {
    expect(servingGrams("1 cup (227g)")).toBe(227);
    expect(servingGrams("2 tbsp (30 g)")).toBe(30);
    expect(servingGrams("1,5 g")).toBe(1.5);
    expect(servingGrams("1 bar")).toBeNull();
  });

  it("only allows https images from Open Food Facts", () => {
    expect(safeImageUrl(img)).toBe(img);
    expect(safeImageUrl("http://images.openfoodfacts.org/a.jpg")).toBeNull();
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl(42)).toBeNull();
  });
});

describe("foods of one kind", () => {
  const beef80 = food("beef80", { kind: "Ground beef", lastUsedAt: "2026-10-05T12:00:00.000Z" });
  const beef93 = food("beef93", { kind: "ground beef ", createdAt: "2026-10-10T12:00:00.000Z" });
  const tortilla = food("tortilla", { nutrients: { kcal: 140, protein: 4, carbs: 24, fat: 3.5 } });
  const all = [beef80, beef93, tortilla];

  it("uses the newest food of the same kind, ignoring case and spaces", () => {
    expect(currentOfKind(beef80, all).id).toBe("beef93");
    expect(currentOfKind(beef93, all).id).toBe("beef93");
    expect(currentOfKind(tortilla, all).id).toBe("tortilla");
    // Logging 80/20 again makes it current.
    const used = { ...beef80, lastUsedAt: "2026-10-12T12:00:00.000Z" };
    expect(currentOfKind(beef93, [used, beef93, tortilla]).id).toBe("beef80");
  });

  it("builds meal lines with the current kind and skips deleted foods", () => {
    const meal: Meal = {
      id: "m1",
      name: "Burrito",
      image: null,
      items: [
        { foodId: "beef80", servings: 1 },
        { foodId: "tortilla", servings: 2 },
        { foodId: "gone", servings: 1 },
      ],
      uses: 3,
      lastUsedAt: null,
    };
    const lines = mealLines(meal, all);
    expect(lines.map((l) => [l.foodId, l.servings, l.nutrients.kcal])).toEqual([
      ["beef93", 1, 100],
      ["tortilla", 2, 280],
    ]);
  });

  it("clamps servings on a line", () => {
    expect(lineFor(tortilla, 0).servings).toBe(0.1);
    expect(lineFor(tortilla, 99).servings).toBe(20);
    expect(lineFor(tortilla, Number.NaN).servings).toBe(1);
  });
});

describe("quickPicks", () => {
  const now = new Date("2026-10-15T12:00:00.000Z");

  it("ranks by uses that fade with time, then newest unused, and hides replaced kinds", () => {
    const foods = [
      food("yogurt", { uses: 10, lastUsedAt: "2026-10-14T12:00:00.000Z" }),
      food("oldfave", { uses: 20, lastUsedAt: "2026-08-01T12:00:00.000Z" }),
      food("new", { createdAt: "2026-10-14T00:00:00.000Z" }),
      food("beef80", { kind: "beef", uses: 5, lastUsedAt: "2026-10-01T12:00:00.000Z" }),
      food("beef93", { kind: "beef", createdAt: "2026-10-13T12:00:00.000Z" }),
    ];
    const meals: Meal[] = [
      {
        id: "burrito",
        name: "Burrito",
        image: null,
        items: [{ foodId: "beef80", servings: 1 }],
        uses: 6,
        lastUsedAt: "2026-10-15T00:00:00.000Z",
      },
    ];
    const picks = quickPicks(foods, meals, now);
    expect(picks.map((p) => p.id)).toEqual(["yogurt", "burrito", "oldfave", "new", "beef93"]);
    expect(picks.find((p) => p.id === "burrito")).toMatchObject({ type: "meal", kcal: 100 });
    expect(quickPicks(foods, meals, now, 2)).toHaveLength(2);
  });

  it("lifts what the user eats around this time of day", () => {
    const foods = [
      food("yogurt", { uses: 6, lastUsedAt: "2026-10-14T12:00:00.000Z" }),
      food("beef80", { kind: "beef", uses: 5, lastUsedAt: "2026-10-01T12:00:00.000Z" }),
      food("beef93", { kind: "beef", createdAt: "2026-10-13T12:00:00.000Z" }),
    ];
    const meals: Meal[] = [
      {
        id: "burrito",
        name: "Burrito",
        image: null,
        items: [{ foodId: "beef80", servings: 1 }],
        uses: 4,
        lastUsedAt: "2026-10-10T00:00:00.000Z",
      },
    ];
    const history: PastEntry[] = [
      { time: "07:40", foodIds: ["yogurt"], mealId: null },
      { time: "08:10", foodIds: ["yogurt", "yogurt"], mealId: null },
      { time: "11:15", foodIds: ["beef80"], mealId: "burrito" },
      { time: "11:20", foodIds: ["beef80"], mealId: "burrito" },
      { time: "11:30", foodIds: ["beef80"], mealId: "burrito" },
      { time: "12:00", foodIds: ["beef80"], mealId: null },
      { time: "bad", foodIds: ["yogurt"], mealId: null },
    ];
    const at = (time: string) =>
      quickPicks(foods, meals, now, 12, { time, history }).map((p) => p.id);
    expect(at("08:00")[0]).toBe("yogurt");
    expect(at("11:30").slice(0, 2)).toEqual(["burrito", "yogurt"]);
    // A meal counts for the meal; a plain 80/20 entry counts for the current beef, 93/7.
    const near = timeAffinity(history, "11:45", foods);
    expect(near.get("burrito")).toBe(3);
    expect(near.get("beef93")).toBe(1);
    expect(near.has("beef80")).toBe(false);
    // Around midnight the short way counts.
    expect(
      timeAffinity([{ time: "23:50", foodIds: ["yogurt"], mealId: null }], "00:20", foods).get(
        "yogurt",
      ),
    ).toBe(1);
  });
});

describe("estimates", () => {
  const yogurt = food("f-yogurt", {
    name: "Greek yogurt",
    nutrients: { kcal: 140, protein: 12, carbs: 15, fat: 3 },
  });

  it("lists the user's foods in the prompt and asks for ids", () => {
    const p = buildEstimatePrompt({
      description: "yogurt and a banana",
      hasPhoto: true,
      foods: [yogurt],
    });
    expect(p.user).toContain("- f-yogurt | Greek yogurt | 1 serving = 1 serving | 140 kcal");
    expect(p.user).toContain("A photo of the meal is attached.");
    expect(p.system).toContain("use its id");
    expect(estimateJsonSchema().title).toBe("food_estimate");
    expect(p.user).not.toContain("saved meals");
    const withMeals = buildEstimatePrompt({
      description: "my bowl",
      hasPhoto: false,
      foods: [yogurt],
      meals: [
        {
          name: "Bowl",
          lines: [
            { foodId: "f-yogurt", servings: 1.5 },
            { foodId: null, servings: 1 },
          ],
        },
        { name: "Empty", lines: [] },
      ],
    });
    expect(withMeals.user).toContain(
      "Their saved meals (servings × food id):\n* Bowl = 1.5 × f-yogurt\n",
    );
    expect(withMeals.user).not.toContain("Empty");
  });

  it("uses the app's numbers for listed foods and the model's for new ones", () => {
    const lines = parseEstimate(
      {
        items: [
          {
            foodId: "f-yogurt",
            name: "x",
            servings: 2,
            kcal: 9999,
            protein: 0,
            carbs: 0,
            fat: 0,
            confidence: "high",
          },
          {
            foodId: null,
            name: " Banana ",
            servings: 3,
            servingLabel: "1 medium",
            kcal: 105,
            protein: 1.3,
            carbs: 27,
            fat: 0.4,
            confidence: "medium",
          },
          {
            foodId: "made-up",
            name: "Toast",
            servings: 1,
            kcal: 80,
            protein: 3,
            carbs: 15,
            fat: 1,
            confidence: "weird",
          },
          { name: "", kcal: 10 },
          { name: "No calories" },
          "junk",
        ],
      },
      [yogurt],
    );
    expect(lines).toEqual([
      {
        foodId: "f-yogurt",
        name: "Greek yogurt",
        servings: 2,
        servingLabel: "1 serving",
        image: null,
        nutrients: { kcal: 280, protein: 24, carbs: 30, fat: 6 },
        confidence: "high",
      },
      {
        foodId: null,
        name: "Banana",
        servings: 1,
        servingLabel: "1 medium",
        nutrients: { kcal: 105, protein: 1.3, carbs: 27, fat: 0.4 },
        confidence: "medium",
      },
      {
        foodId: null,
        name: "Toast",
        servings: 1,
        servingLabel: "1 portion",
        nutrients: { kcal: 80, protein: 3, carbs: 15, fat: 1 },
        confidence: "medium",
      },
    ]);
    expect(parseEstimate(null, [])).toEqual([]);
    expect(parseEstimate({ items: "nope" }, [])).toEqual([]);
  });

  it("names meals by time of day", () => {
    expect(mealNameFor("07:30")).toBe("Breakfast");
    expect(mealNameFor("11:15")).toBe("Lunch");
    expect(mealNameFor("15:30")).toBe("Snack");
    expect(mealNameFor("19:00")).toBe("Dinner");
    expect(mealNameFor("23:30")).toBe("Snack");
  });
});

describe("log lines", () => {
  const line = {
    foodId: "f1",
    name: "Tortilla",
    servings: 2,
    servingLabel: "1 tortilla",
    image: null,
    nutrients: { kcal: 280, protein: 8, carbs: 48, fat: 7 },
  };

  it("rescales a line from its own per-serving numbers", () => {
    expect(rescaleLine(line, 3)).toEqual({
      ...line,
      servings: 3,
      nutrients: { kcal: 420, protein: 12, carbs: 72, fat: 10.5 },
    });
    expect(rescaleLine(line, 0.5).nutrients.kcal).toBe(70);
  });

  it("reads stored lines and drops broken ones", () => {
    expect(parseLines([line, { name: "No nutrients" }, null, { nutrients: { kcal: 1 } }])).toEqual([
      line,
    ]);
    expect(parseLines("nope")).toEqual([]);
  });

  it("accepts small data thumbnails and Open Food Facts URLs only", () => {
    expect(safeFoodImage("data:image/jpeg;base64,/9j/4AAQ")).toBe(
      "data:image/jpeg;base64,/9j/4AAQ",
    );
    expect(safeFoodImage(`data:image/jpeg;base64,${"A".repeat(70_000)}`)).toBeNull();
    expect(safeFoodImage("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(safeFoodImage("https://images.openfoodfacts.org/x.jpg")).toBe(
      "https://images.openfoodfacts.org/x.jpg",
    );
    expect(safeFoodImage("https://example.com/x.jpg")).toBeNull();
  });
});

describe("nutrition labels", () => {
  it("reads per-serving values and drops what it cannot use", () => {
    expect(
      parseLabel({
        readable: true,
        name: "  Granola  ",
        brand: "",
        servingLabel: "2/3 cup (55 g)",
        servingG: 55,
        kcal: 240,
        protein: 6,
        carbs: "37",
        fat: 9,
      }),
    ).toEqual({
      name: "Granola",
      brand: null,
      servingLabel: "2/3 cup (55 g)",
      servingG: 55,
      nutrients: { kcal: 240, protein: 6, carbs: 37, fat: 9 },
    });
    expect(parseLabel({ readable: false, kcal: 100 })).toBeNull();
    expect(parseLabel({ readable: true, servingLabel: "" })).toBeNull();
    expect(parseLabel({ readable: true, kcal: 50, servingG: -3 })).toMatchObject({
      servingLabel: "1 serving",
      servingG: null,
    });
    expect(parseLabel("junk")).toBeNull();
  });

  it("asks for values per serving as printed", () => {
    expect(buildLabelPrompt().system).toContain("per serving exactly as printed");
    expect(labelJsonSchema().title).toBe("nutrition_label");
  });
});

describe("images on log lines", () => {
  const id = "0b4e7f7e-1f2a-4c3b-9d8e-123456789abc";
  it("keeps Open Food Facts and the app's own photo URLs, never raw data", () => {
    expect(safeLineImage(ownImagePath(id, 123))).toBe(`/api/food/image/${id}?v=123`);
    expect(safeLineImage("https://images.openfoodfacts.org/images/products/1.jpg")).toBe(
      "https://images.openfoodfacts.org/images/products/1.jpg",
    );
    expect(safeLineImage("data:image/jpeg;base64,AAAA")).toBeNull();
    expect(safeLineImage("javascript:alert(1)")).toBeNull();
    expect(safeLineImage(`/api/food/image/${id}/../../x`)).toBeNull();
    const tortilla = food("t", { image: "data:image/jpeg;base64,AAAA" });
    expect(lineFor(tortilla, 1).image).toBeNull();
    expect(
      parseLines([{ name: "x", nutrients: { kcal: 1 }, image: "javascript:x" }])[0]!.image,
    ).toBeNull();
  });
});
