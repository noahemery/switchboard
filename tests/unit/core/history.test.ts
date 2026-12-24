import { describe, expect, it } from "vitest";
import { dayStats, recentTruth, scorecard } from "@/core/history";
import type { DayRecord, Plan } from "@/core/types";

const plan = (blocks: Array<[string, string, string, string, string]>): Plan => ({
  headline: "",
  top3: [],
  blocks: blocks.map(([start, end, title, area, kind]) => ({
    start,
    end,
    title,
    area,
    kind: kind as Plan["blocks"][number]["kind"],
    taskId: null,
    reason: "",
  })),
  headsUp: [],
  learned: [],
  reading: null,
});

const dayPlan = plan([
  ["07:00", "08:00", "Gym", "personal", "routine"],
  ["09:00", "10:00", "Class", "school", "fixed"],
  ["13:00", "14:30", "Essay", "school", "task"],
  ["19:00", "20:00", "Apps", "work", "task"],
]);

describe("scorecard", () => {
  it("says history is weak with under 3 logged days", () => {
    expect(scorecard([]).lines).toEqual(["Only 0 days logged so far, so treat patterns as weak."]);
    expect(scorecard([{ date: "2026-10-04", energy: 3 }]).lines[0]).toBe(
      "Only 1 day logged so far, so treat patterns as weak.",
    );
  });

  it("computes area, time-of-day, skip, sleep, and energy lines like v4", () => {
    const hist: DayRecord[] = [
      {
        date: "2026-10-04",
        plan: dayPlan,
        outcomes: {
          "0": { status: "done" },
          "2": { status: "partial" },
          "3": { status: "skipped", reason: "Too tired" },
        },
        wakeAt: "06:10",
        bedAt: "00:30",
        energy: 2,
        body: { sleepMin: 340, charge: 40 },
        alarm: { snoozes: 2 },
        entries: [{ start: "21:00", end: "22:30", title: "Video games", area: "personal" }],
      },
      {
        date: "2026-10-03",
        plan: dayPlan,
        outcomes: {
          "0": { status: "done" },
          "2": { status: "done" },
          "3": { status: "skipped", reason: "Too tired" },
        },
        wakeAt: "06:50",
        bedAt: "23:30",
        energy: 4,
        body: { sleepMin: 450, charge: 70 },
        alarm: { snoozes: 0 },
      },
      {
        date: "2026-10-02",
        plan: dayPlan,
        outcomes: { "0": { status: "didnt_work" } },
        body: { sleepMin: 360 },
      },
      {
        date: "2026-10-01",
        plan: dayPlan,
        outcomes: { "0": { status: "done" } },
        body: { sleepMin: 460 },
      },
    ];
    const { lines, days } = scorecard(hist);
    expect(days).toBe(4);
    expect(lines).toEqual([
      "personal: 75% of 4 planned blocks done, 1 skipped.",
      "school: 75% of 2 planned blocks done, 0 skipped.",
      "work: 0% of 2 planned blocks done, 2 skipped.",
      "Morning blocks: 75% done (4 logged).",
      "Afternoon blocks: 75% done (2 logged).",
      "Evening blocks: 0% done (2 logged).",
      "Skip reasons: Too tired (2), Didn't work (1).",
      'Repeatedly skipped: "Apps" x2.',
      "4 planned blocks were never logged.",
      "Average wake-up: 6:30a (latest 6:50a).",
      "Average bedtime: 12:00a.",
      "Average sleep: 6.7h over 4 nights (shortest 5.7h).",
      "Average BioCharge: 55.",
      "Average snoozes: 1.0.",
      "Plan completion after under 6.5h sleep: 25%, vs 84% after 6.5h or more.",
      "Energy average 3.0/5; last three nights: 2, 4, –.",
      "Unplanned time logged: personal 1.5h.",
    ]);
  });
});

describe("dayStats", () => {
  it("counts task, routine, and errand blocks only", () => {
    const st = dayStats({
      date: "2026-10-04",
      plan: dayPlan,
      outcomes: { "0": { status: "done" }, "1": { status: "done" }, "2": { status: "partial" } },
    });
    expect(st).toMatchObject({ planned: 3, done: 1, partial: 1, skipped: 0, unlogged: 1, pct: 75 });
    expect(st.byArea.school).toEqual({ planned: 1, done: 0.5, min: 45 });
  });
});

describe("recentTruth", () => {
  it("summarizes the last 3 days in v4's format", () => {
    const text = recentTruth([
      {
        date: "2026-10-04",
        plan: dayPlan,
        outcomes: { "0": { status: "done" }, "3": { status: "skipped", reason: "Out of time" } },
        wakeAt: "06:10",
        alarm: { rang: "06:00", up: "06:10", snoozes: 1 },
        body: { sleepMin: 412, charge: 62 },
        entries: [{ start: "21:00", end: "22:00", title: "Called home" }],
        energy: 3,
        reflection: { "What went well today?": "Finished the essay outline.", "Empty?": "" },
        notes: "Long day.",
        experiment: "Phone in another room after 10.",
      },
      { date: "2026-10-03" },
      { date: "2026-10-02", energy: 5 },
      { date: "2026-10-01", energy: 1 },
    ]);
    expect(text.split("\n")).toEqual([
      "2026-10-04: woke 06:10; alarm rang 6:00a, mission done 6:10a, 1 snooze; body: slept 6.9h, BioCharge 62; 07:00 Gym: done; 13:00 Essay: not logged; 19:00 Apps: skipped (Out of time); 21:00-22:00 unplanned: Called home; energy 3/5; Q: What went well today? A: Finished the essay outline.; notes: Long day.; planned experiment for next day: Phone in another room after 10.",
      "2026-10-03: nothing logged.",
      "2026-10-02: energy 5/5",
    ]);
  });
});

describe("didn't-work log", () => {
  const miss = {
    start: "13:00",
    end: "14:30",
    title: "Essay",
    area: "school",
    kind: "task" as const,
    note: "Library was closed",
  };

  it("counts a Didn't Work block a replan removed, in stats, scorecard, and recent truth", () => {
    const later = plan([["19:00", "20:00", "Apps", "work", "task"]]);
    const day: DayRecord = { date: "2026-10-04", plan: later, outcomes: {}, didntWork: [miss] };
    expect(dayStats(day)).toMatchObject({ planned: 2, skipped: 1, unlogged: 1 });
    expect(scorecard([day]).lines.join("\n")).toContain("Library was closed (1)");
    expect(recentTruth([day])).toContain("13:00 Essay: didnt_work (Library was closed)");
  });

  it("does not count a miss twice when its block is still on the plan", () => {
    const day: DayRecord = {
      date: "2026-10-04",
      plan: dayPlan,
      outcomes: { "2": { status: "didnt_work", reason: "Library was closed" } },
      didntWork: [miss],
    };
    expect(dayStats(day)).toMatchObject({ planned: 3, skipped: 1 });
  });
});
