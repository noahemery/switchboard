import { describe, expect, it } from "vitest";
import {
  addEntry,
  defaultEntryTimes,
  LATE_WAKE_QUESTION,
  loggedItems,
  normalizeShutdown,
  parseEntries,
  questionsToShow,
  reflectionQuestions,
  removeEntry,
  skippedItems,
  timeByArea,
  toDayRecord,
  trends,
  unloggedBlocks,
  unloggedCount,
  wakeAtOf,
  weekTable,
  WHAT_WENT_WELL,
} from "@/core/log";
import type { Area, Block, DayRecord, Plan } from "@/core/types";

const areas: Area[] = [
  { key: "school", label: "School" },
  { key: "work", label: "Work" },
];
const now = { time: "14:10", iso: "2026-10-05T19:10:00.000Z" };

const block = (start: string, end: string, title: string, kind: Block["kind"] = "task"): Block => ({
  start,
  end,
  title,
  area: "school",
  kind,
  taskId: null,
  reason: "",
});
const plan = (blocks: Block[]): Plan => ({
  headline: "",
  top3: [],
  blocks,
  headsUp: [],
  learned: [],
  reading: null,
});

describe("unplanned entries", () => {
  it("adds an entry, swapping reversed times and keeping a known area", () => {
    const r = addEntry(
      [],
      { title: "  Applied to 2 internships ", area: "work", start: "15:00", end: "14:00" },
      areas,
      now,
    );
    expect(r).toEqual({
      ok: true,
      entries: [
        {
          title: "Applied to 2 internships",
          start: "14:00",
          end: "15:00",
          area: "work",
          at: now.iso,
        },
      ],
    });
  });

  it("falls back to the first area and fills a missing time", () => {
    const r = addEntry([], { title: "Read", area: "nope", start: "13:00", end: null }, areas, now);
    expect(r.ok && r.entries[0]).toMatchObject({ area: "school", start: "13:00", end: "13:00" });
    const r2 = addEntry([], { title: "Read", start: null, end: "bad" }, [], now);
    expect(r2.ok && r2.entries[0]).toEqual({
      title: "Read",
      start: "14:10",
      end: "14:10",
      at: now.iso,
    });
  });

  it("rejects an empty title and a full day", () => {
    expect(addEntry([], { title: "   " }, areas, now).ok).toBe(false);
    const full = Array.from({ length: 50 }, () => ({ title: "x", start: "10:00", end: "10:30" }));
    expect(addEntry(full, { title: "one more" }, areas, now).ok).toBe(false);
  });

  it("removes by index and ignores a stale index", () => {
    const e = parseEntries([
      { title: "a", start: "10:00", end: "10:30" },
      { title: "b", start: "11:00", end: "11:30" },
    ]);
    expect(removeEntry(e, 0)).toEqual([{ title: "b", start: "11:00", end: "11:30" }]);
    expect(removeEntry(e, 5)).toBeNull();
  });

  it("parses only well-formed stored entries", () => {
    expect(
      parseEntries([
        { title: "ok", start: "09:00", end: "09:15", area: "school", at: "x" },
        { title: "", start: "09:00", end: "09:15" },
        { title: "bad time", start: "9:00", end: "09:15" },
        null,
      ]),
    ).toEqual([{ title: "ok", start: "09:00", end: "09:15", area: "school", at: "x" }]);
    expect(parseEntries({})).toEqual([]);
  });

  it("defaults the form to the last half hour, rounded down to 15", () => {
    expect(defaultEntryTimes("14:10")).toEqual({ start: "13:30", end: "14:00" });
    expect(defaultEntryTimes("00:05")).toEqual({ start: "00:00", end: "00:00" });
  });
});

describe("day records", () => {
  it("takes wake time from the gate, then the alarm, then body data", () => {
    expect(wakeAtOf({ checks: ["06:10", "06:12"] }, { wake: "06:00" })).toBe("06:10");
    expect(wakeAtOf(null, { wake: "06:00", alarm: { up: "06:05" } })).toBe("06:05");
    expect(wakeAtOf({ checks: [] }, { wake: "06:00" })).toBe("06:00");
    expect(wakeAtOf(undefined, null)).toBeNull();
  });

  it("maps a day row into a DayRecord", () => {
    const r = toDayRecord(
      "2026-10-05",
      {
        date: "2026-10-05",
        body: { sleepMin: 400, alarm: { snoozes: 2 } },
        bedtime: "23:30",
        energy: 4,
        entries: [{ title: "Gym", start: "17:00", end: "18:00", area: "personal" }],
        reflection: { "What went well today?": "Shipped it", bad: 3 },
      },
      null,
    );
    expect(r).toMatchObject({
      wakeAt: null,
      bedAt: "23:30",
      energy: 4,
      alarm: { snoozes: 2 },
      entries: [{ title: "Gym" }],
      reflection: { "What went well today?": "Shipped it" },
    });
  });
});

describe("log tab", () => {
  const day: DayRecord = {
    date: "2026-10-05",
    wakeAt: "06:30",
    plan: plan([
      block("09:00", "10:00", "Essay"),
      block("10:00", "11:00", "Reading"),
      block("11:00", "12:00", "Problem set"),
      block("12:00", "12:30", "Lunch", "meal"),
      block("13:00", "14:00", "Errands", "errand"),
    ]),
    outcomes: {
      "0": { status: "done" },
      "1": { status: "partial" },
      "2": { status: "skipped", reason: "Too tired" },
    },
    entries: [{ title: "Called home", start: "08:00", end: "08:30", area: "personal" }],
  };

  it("lists what happened in time order, without skipped blocks", () => {
    expect(loggedItems(day).map((i) => [i.start, i.title, i.tag])).toEqual([
      ["06:30", "Woke up", "wake"],
      ["08:00", "Called home", "unplanned"],
      ["09:00", "Essay", "done"],
      ["10:00", "Reading", "partial"],
    ]);
    expect(loggedItems(day)[1]!.entry).toBe(0);
  });

  it("lists skips, time by area, and unlogged blocks", () => {
    expect(skippedItems(day)).toEqual([{ title: "Problem set", reason: "Too tired" }]);
    expect(timeByArea(day)).toEqual([
      { area: "school", min: 90 },
      { area: "personal", min: 30 },
    ]);
    expect(unloggedCount(day)).toBe(1);
  });

  it("lists the unlogged blocks Shutdown can log, with their plan index", () => {
    // The meal is never counted; the errand at index 4 is the one left.
    expect(unloggedBlocks(day)).toEqual([
      { index: 4, title: "Errands", start: "13:00", end: "14:00", area: "school" },
    ]);
    expect(unloggedBlocks(day)).toHaveLength(unloggedCount(day));
    const routine = { ...day, plan: plan([block("07:00", "07:30", "Stretch", "routine")]) };
    expect(unloggedBlocks({ ...routine, outcomes: {} }).map((b) => b.index)).toEqual([0]);
    expect(unloggedBlocks({ date: "2026-10-05" })).toEqual([]);
  });

  it("builds 14 days of trends, oldest first, with gaps as null", () => {
    const history: DayRecord[] = [
      { ...day, date: "2026-10-04", body: { sleepMin: 450 } },
      { date: "2026-09-21", body: { sleepMin: 360 } },
    ];
    const t = trends(history, "2026-10-05");
    expect(t).toHaveLength(14);
    expect(t[0]).toEqual({ date: "2026-09-21", label: "M", sleepH: 6, pct: null });
    expect(t[13]).toEqual({ date: "2026-10-04", label: "S", sleepH: 7.5, pct: 50 });
    expect(t[5]).toMatchObject({ sleepH: null, pct: null });
  });

  it("builds the 7-day table, most recent first", () => {
    const history: DayRecord[] = [
      { ...day, date: "2026-10-04", bedAt: "23:40", energy: 3, body: { sleepMin: 412 } },
      { date: "2026-09-27", energy: 5 },
    ];
    const rows = weekTable(history, "2026-10-05");
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({
      date: "2026-10-04",
      day: "Sun 10/4",
      wake: "06:30",
      bed: "23:40",
      sleepH: 6.9,
      energy: 3,
      pct: 50,
    });
    expect(rows[6]).toMatchObject({ date: "2026-09-28", wake: null, energy: null, pct: null });
    expect(rows.find((r) => r.date === "2026-09-27")).toBeUndefined();
  });
});

describe("shutdown", () => {
  it("asks about yesterday's experiment, a late wake, skips (up to four), and what went well", () => {
    const skips = ["A", "B", "C", "D", "E"].map((t, i) => block(`1${i}:00`, `1${i}:30`, t));
    const today: DayRecord = {
      date: "2026-10-05",
      wakeAt: "07:45",
      plan: plan(skips),
      outcomes: Object.fromEntries(
        skips.map((_, i) => [String(i), { status: "skipped" as const }]),
      ),
    };
    const qs = reflectionQuestions(
      today,
      { date: "2026-10-04", experiment: "No phone in bed" },
      "07:00",
    );
    expect(qs).toEqual([
      'Yesterday you planned to try: "No phone in bed". Did it work, and what would you change?',
      LATE_WAKE_QUESTION,
      'What got in the way of "A"?',
      'What got in the way of "B"?',
      WHAT_WENT_WELL,
    ]);
  });

  it("asks only what went well on a quiet day, and keeps old answered questions", () => {
    const qs = reflectionQuestions({ date: "2026-10-05", wakeAt: "07:20" }, null, "07:00");
    expect(qs).toEqual([WHAT_WENT_WELL]);
    expect(questionsToShow(qs, { "Old?": "yes", "Empty?": " " })).toEqual([WHAT_WENT_WELL, "Old?"]);
  });

  it("normalizes the form", () => {
    const p = normalizeShutdown(
      {
        energy: 6,
        bedtime: "25:00",
        reflection: { [WHAT_WENT_WELL]: "  Gym  ", "Old?": "" },
        notes: "  ",
        experiment: " Phone\nin the kitchen ",
        planNote: "Leave at 8",
      },
      { "Old?": "was here", "Kept?": "stays" },
    );
    expect(p).toEqual({
      energy: null,
      bedtime: null,
      reflection: { "Kept?": "stays", [WHAT_WENT_WELL]: "Gym" },
      notes: null,
      experiment: "Phone in the kitchen",
      planNote: "Leave at 8",
    });
    expect(normalizeShutdown({ energy: 3, bedtime: "23:15" }, {})).toMatchObject({
      energy: 3,
      bedtime: "23:15",
    });
  });
});
