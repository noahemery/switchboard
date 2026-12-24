import { describe, expect, it } from "vitest";
import {
  areaKey,
  buildAreas,
  buildOnboarding,
  cleanMinutes,
  gapAnswerRule,
  pickGapQuestion,
  type GapState,
} from "@/core/onboarding";

describe("buildOnboarding", () => {
  it("fills every skipped field with a default and says which", () => {
    const r = buildOnboarding({});
    expect(r.settings).toEqual({
      tz: "UTC",
      wake: "07:00",
      bedTarget: "23:00",
      dayEnd: "22:30",
      drive: "steady",
      areas: [
        { key: "school", label: "School" },
        { key: "work", label: "Work" },
        { key: "personal", label: "Personal" },
      ],
      calendarIds: [],
    });
    expect(r.home).toBeNull();
    expect(r.brainDump).toBeNull();
    expect(r.defaulted).toEqual([
      "timezone",
      "wake time",
      "bedtime",
      "day end",
      "areas",
      "drive",
      "calendars",
    ]);
  });

  it("rejects a bad timezone and bad times", () => {
    const r = buildOnboarding({ tz: "Mars/Olympus", wake: "7am", bedTarget: "25:00" });
    expect(r.settings).toMatchObject({ tz: "UTC", wake: "07:00", bedTarget: "23:00" });
  });

  it("keeps day end at or before bedtime, including bedtimes after midnight", () => {
    expect(buildOnboarding({ bedTarget: "23:00", dayEnd: "23:45" }).settings.dayEnd).toBe("23:00");
    expect(buildOnboarding({ bedTarget: "00:30" }).settings.dayEnd).toBe("23:59");
    expect(buildOnboarding({ bedTarget: "01:00", dayEnd: "00:15" }).settings.dayEnd).toBe("00:15");
    expect(buildOnboarding({ bedTarget: "22:00", dayEnd: "21:00" }).settings.dayEnd).toBe("21:00");
  });

  it("caps places at three, drops blanks and duplicates, and adds a home", () => {
    const r = buildOnboarding({
      places: [
        { name: "Campus", kind: "campus", minutesFromHome: 15 },
        { name: " campus ", kind: "campus" },
        { name: "", kind: "gym" },
        { name: "Gym", kind: "gym", minutesFromHome: "10 min" },
        { name: "Foodway", kind: "nonsense", minutesFromHome: 999 },
        { name: "Library", kind: "home" },
        { name: "Fourth" },
      ],
    });
    expect(r.home).toEqual({ name: "Home", kind: "home" });
    expect(r.places).toEqual([
      { name: "Campus", kind: "campus", minutesFromHome: 15 },
      { name: "Gym", kind: "gym", minutesFromHome: 10 },
      { name: "Foodway", kind: "other", minutesFromHome: null },
    ]);
  });
});

describe("areas", () => {
  it("keeps preset keys, slugs custom labels, and drops duplicates", () => {
    expect(buildAreas(["school", "Robotics Team", "School", "  ", "Café Shifts"])).toEqual([
      { key: "school", label: "School" },
      { key: "robotics-team", label: "Robotics Team" },
      { key: "cafe-shifts", label: "Café Shifts" },
    ]);
    expect(areaKey("!!!")).toBe("area");
    expect(buildAreas(["A+", "A-"]).map((a) => a.key)).toEqual(["a", "a-2"]);
  });

  it("cleans travel minutes", () => {
    expect(cleanMinutes("25 min")).toBe(25);
    expect(cleanMinutes(0)).toBeNull();
    expect(cleanMinutes("")).toBeNull();
    expect(cleanMinutes(241)).toBeNull();
  });
});

describe("pickGapQuestion", () => {
  const base: GapState = {
    places: [],
    travel: [],
    rules: [],
    priorities: [],
    areas: [],
    asked: [],
  };

  it("asks where home is first", () => {
    expect(pickGapQuestion(base)?.id).toBe("home");
  });

  it("then travel from home, then priorities, meals, place to place, workouts", () => {
    const s: GapState = {
      ...base,
      places: [
        { id: "h", name: "Home", kind: "home" },
        { id: "c", name: "Campus", kind: "campus" },
        { id: "g", name: "Gym", kind: "gym" },
      ],
      travel: [{ from: "g", to: "h" }],
      areas: [{ key: "fitness", label: "Fitness" }],
    };
    const order: string[] = [];
    let q = pickGapQuestion(s);
    while (q) {
      order.push(q.id);
      q = pickGapQuestion({ ...s, asked: order });
    }
    expect(order).toEqual(["travel:h:c", "priorities", "meals", "travel:c:g", "workout"]);
  });

  it("returns null when nothing useful is missing", () => {
    expect(
      pickGapQuestion({
        ...base,
        places: [{ id: "h", name: "Home", kind: "home" }],
        rules: ["Lunch at noon."],
        priorities: ["School first"],
      }),
    ).toBeNull();
  });

  it("treats rules that already cover a gap as answered", () => {
    expect(
      pickGapQuestion({
        ...base,
        places: [{ id: "h", name: "Home", kind: "home" }],
        rules: ["Priorities in order: school, work.", "Eat dinner by 7."],
      }),
    ).toBeNull();
  });

  it("turns text answers into rules", () => {
    const meals = { id: "meals", question: "", answer: "text" as const, placeholder: "" };
    expect(gapAnswerRule(meals, "  lunch at noon ")).toBe("Meals: lunch at noon");
    expect(gapAnswerRule(meals, " ")).toBeNull();
  });
});
