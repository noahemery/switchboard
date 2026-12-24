import { describe, expect, it } from "vitest";
import {
  averageSteps,
  bmr,
  displayBody,
  MIN_KCAL,
  nutritionTargets,
  parseProfile,
  profileError,
  progress,
  stepKcal,
  type NutritionProfile,
} from "@/core/nutrition";

const base: NutritionProfile = {
  units: "us",
  sex: "male",
  birthYear: 2006,
  heightCm: 188,
  weightKg: 87,
  goal: "recomp",
  activity: "some",
  trainingDays: [1, 2, 4, 5],
  trainingKcal: 300,
  custom: null,
};
const MON = { year: 2026, weekday: 1, training: null, steps: 9000 };
const SUN = { ...MON, weekday: 0 };

describe("energy", () => {
  it("uses Mifflin-St Jeor, with the average of both formulas when sex is not given", () => {
    expect(bmr(base, 20)).toBe(1950);
    expect(bmr({ ...base, sex: "female" }, 20)).toBe(1784);
    expect(bmr({ ...base, sex: "other" }, 20)).toBe(1867);
  });

  it("counts only steps above a desk day", () => {
    expect(stepKcal(2000, 70)).toBe(0);
    expect(stepKcal(12500, 70)).toBeCloseTo(399, 0);
  });

  it("averages up to the last 7 real step counts and needs at least 2", () => {
    expect(averageSteps([5000])).toBeNull();
    expect(averageSteps([null, 0, 4000, 6000])).toBe(5000);
    expect(averageSteps([1, 1, 1, 7000, 7000, 7000, 7000, 7000, 7000, 7000])).toBe(7000);
  });
});

describe("targets", () => {
  it("adds the training bonus on training days and applies the goal", () => {
    const mon = nutritionTargets(base, MON);
    const sun = nutritionTargets(base, SUN);
    expect(mon).toMatchObject({ kcal: 2670, protein: 175, fat: 80, training: true });
    expect(sun.training).toBe(false);
    expect(mon.kcal - sun.kcal).toBe(270); // 300 less the 10% recomp cut
    expect(mon.parts).toMatchObject({ bmr: 1950, walking: 322, training: 300, goal: -296 });
    // Calories add up from the macros within rounding.
    expect(Math.abs(mon.protein * 4 + mon.carbs * 4 + mon.fat * 9 - mon.kcal)).toBeLessThan(25);
  });

  it("lets the user flip today to a training or rest day", () => {
    expect(nutritionTargets(base, { ...SUN, training: true }).training).toBe(true);
    expect(nutritionTargets(base, { ...MON, training: false }).training).toBe(false);
  });

  it("falls back to the activity choice without step data", () => {
    const desk = nutritionTargets({ ...base, activity: "desk" }, { ...SUN, steps: null });
    const lots = nutritionTargets({ ...base, activity: "lots" }, { ...SUN, steps: null });
    expect(lots.kcal).toBeGreaterThan(desk.kcal);
    expect(desk.steps).toBeNull();
  });

  it("uses custom targets, still adding the training bonus, and never goes below the floor", () => {
    const custom = { ...base, custom: { kcal: 2200, protein: 180 } };
    expect(nutritionTargets(custom, MON)).toMatchObject({ kcal: 2500, protein: 180 });
    expect(nutritionTargets(custom, SUN)).toMatchObject({ kcal: 2200 });
    const tiny = {
      ...base,
      weightKg: 40,
      heightCm: 140,
      sex: "female" as const,
      goal: "lose" as const,
    };
    expect(nutritionTargets(tiny, { ...SUN, steps: null }).kcal).toBe(MIN_KCAL);
  });

  it("never gives negative carbs", () => {
    const t = nutritionTargets({ ...base, custom: { kcal: 1200, protein: 300 } }, SUN);
    expect(t.carbs).toBe(0);
  });

  it("reports what is left and progress", () => {
    const p = progress(
      { kcal: 2000, protein: 150, carbs: 200, fat: 60 },
      { kcal: 2100, protein: 75, carbs: 50, fat: 0 },
    );
    expect(p.left).toEqual({ kcal: 0, protein: 75, carbs: 150, fat: 60 });
    expect(p.share.kcal).toBeCloseTo(1.05);
    expect(p.share.protein).toBe(0.5);
  });
});

describe("the form", () => {
  it("reads US units and rounds trips back", () => {
    const p = parseProfile(
      {
        units: "us",
        sex: "male",
        birthYear: "2006",
        heightFt: "6",
        heightIn: "2",
        weightLb: "192",
        goal: "recomp",
        activity: "lots",
        trainingDays: [5, 1, "2", 9, 1],
        trainingKcal: "350",
        custom: { kcal: "", protein: "" },
      },
      2026,
    );
    expect(p).toMatchObject({
      heightCm: 188,
      weightKg: 87.1,
      trainingDays: [1, 2, 5],
      trainingKcal: 350,
      custom: null,
    });
    expect(displayBody(p!)).toMatchObject({ heightFt: 6, heightIn: 2, weightLb: 192 });
  });

  it("reads metric units and keeps valid custom targets", () => {
    const p = parseProfile(
      {
        units: "metric",
        birthYear: 1990,
        heightCm: 170,
        weightKg: 65,
        custom: { kcal: 2000, protein: 120 },
      },
      2026,
    );
    expect(p).toMatchObject({
      sex: "other",
      goal: "maintain",
      activity: "some",
      custom: { kcal: 2000 },
    });
  });

  it("rejects missing or impossible numbers", () => {
    expect(parseProfile(null, 2026)).toBeNull();
    expect(parseProfile({ units: "metric", birthYear: 1990, heightCm: 170 }, 2026)).toBeNull();
    expect(
      parseProfile({ units: "metric", birthYear: 2020, heightCm: 170, weightKg: 60 }, 2026),
    ).toBeNull();
    expect(
      parseProfile({ units: "us", birthYear: 1990, heightFt: 9, weightLb: 150 }, 2026),
    ).toBeNull();
  });

  it("shows 5 ft 11.9 in as 6 ft 0 in", () => {
    expect(displayBody({ units: "us", heightCm: 182.6, weightKg: 80 })).toMatchObject({
      heightFt: 6,
      heightIn: 0,
    });
  });
});

describe("review fixes", () => {
  it("bases protein on weight up to a BMI of 27 and keeps carbs positive", () => {
    const heavy: NutritionProfile = {
      ...base,
      sex: "female",
      birthYear: 1956,
      heightCm: 150,
      weightKg: 140,
      goal: "lose",
      activity: "desk",
    };
    const t = nutritionTargets(heavy, { ...SUN, steps: null });
    expect(t.protein).toBeLessThanOrEqual(Math.round((t.kcal * 0.35) / 4) + 5);
    expect(t.carbs).toBeGreaterThan(0);
    expect(Math.abs(t.protein * 4 + t.carbs * 4 + t.fat * 9 - t.kcal)).toBeLessThan(25);
  });

  it("refuses own numbers that do not work instead of dropping them", () => {
    const form = {
      units: "metric",
      birthYear: 1990,
      heightCm: 170,
      weightKg: 65,
    };
    expect(parseProfile({ ...form, custom: { kcal: 1100, protein: 100 } }, 2026)).toBeNull();
    expect(parseProfile({ ...form, custom: { kcal: 1200, protein: 300 } }, 2026)).toBeNull();
    expect(profileError({ ...form, custom: { kcal: 1100, protein: 100 } }, 2026)).toMatch(
      /own numbers/,
    );
    expect(profileError({ units: "metric" }, 2026)).toMatch(/height, weight, and birth year/);
    expect(profileError({ ...form, custom: { kcal: 2000, protein: 150 } }, 2026)).toBeNull();
  });
});
