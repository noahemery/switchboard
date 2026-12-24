/**
 * Export shapes against v4's exportData: JSON schema 4 with
 * profile, tasks, plans, days; the days CSV with v4's columns.
 */
import { describe, expect, it } from "vitest";
import input from "@fixtures/export/input.json";
import {
  buildDaysCsv,
  buildJsonExport,
  CSV_COLUMNS,
  csvCell,
  EXPORT_SCHEMA,
  type ExportInput,
} from "@/core/export";

const fixture = input as unknown as ExportInput;
const AT = "2026-10-05T23:00:00.000Z";

describe("JSON export (v4 schema 4)", () => {
  const out = buildJsonExport(fixture, AT);

  it("has v4's top-level keys", () => {
    expect(Object.keys(out)).toEqual(["exportedAt", "schema", "profile", "tasks", "plans", "days"]);
    expect(out.schema).toBe(4);
    expect(EXPORT_SCHEMA).toBe(4);
    expect(out.exportedAt).toBe(AT);
  });

  it("adds food data after v4's keys, only when there is some", () => {
    const empty = { foods: [], meals: [], log: [] };
    expect(buildJsonExport({ ...fixture, food: empty }, AT)).not.toHaveProperty("food");
    const food = { ...empty, foods: [{ id: "f1", name: "Banana" }] };
    const withFood = buildJsonExport({ ...fixture, food }, AT);
    expect(Object.keys(withFood).at(-1)).toBe("food");
    expect(withFood.food).toEqual(food);
  });

  it("puts settings (with rules) and resume notes in the profile, keyed like v4", () => {
    expect(out.profile.schema).toBe(4);
    expect(out.profile.name).toBe("Demo Student");
    expect(out.profile.settings).toEqual({
      wakeTime: "07:00",
      bedtimeTarget: "23:00",
      dayEnd: "22:30",
      readingBook: "James",
      rules: ["Lunch at noon."],
      tz: "America/Chicago",
      drive: "steady",
      areas: fixture.settings!.areas,
      priorities: ["School first"],
      reading: { kind: "bible", book: "James" },
      nudges: false,
      calendarIds: ["primary"],
    });
    expect(out.profile.resume).toEqual({
      School: { note: "Next: intro paragraph", at: "2026-10-04T22:00:00.000Z" },
    });
  });

  it("writes tasks as v4 task docs", () => {
    expect(out.tasks).toEqual([
      {
        id: "t1",
        title: "Essay draft",
        area: "School",
        due: "2026-10-09",
        est: 60,
        high: true,
        note: "Outline first",
        status: "open",
        created: "2026-10-01T12:00:00.000Z",
        kind: "work",
      },
      {
        id: "t2",
        title: "Timesheet",
        area: "Work",
        due: "",
        est: 30,
        high: false,
        note: "",
        status: "done",
        created: "2026-10-02T12:00:00.000Z",
        doneAt: "2026-10-04T20:00:00.000Z",
        kind: "personal",
      },
    ]);
  });

  it("writes one plan doc per date with that day's outcomes in v4 form", () => {
    expect(out.plans.map((p) => p.id)).toEqual(["2026-10-04", "2026-10-05"]);
    const p = out.plans[0]!;
    expect(Object.keys(p)).toEqual([
      "id",
      "date",
      "generatedAt",
      "version",
      "model",
      "headline",
      "top3",
      "blocks",
      "headsUp",
      "learned",
      "verse",
      "done",
      "outcome",
    ]);
    expect(p.verse).toEqual({ reference: "James 1:1", text: "...", explanation: "..." });
    expect(p.done).toEqual({ "1": true });
    expect(p.outcome).toEqual({
      "1": { s: "done", r: "", at: "2026-10-04T15:00:00.000Z" },
      "2": { s: "partial", r: "" },
      "3": { s: "skipped", r: "Too tired" },
    });
    expect((p.blocks as unknown[]).length).toBe(4);
    expect(out.plans[1]).toMatchObject({ verse: null, done: {}, outcome: {} });
  });

  it("writes day docs with v4 keys and only what was set", () => {
    expect(out.days.map((d) => d.id)).toEqual(["2026-10-03", "2026-10-04", "2026-10-06"]);
    expect(out.days[0]).toEqual({
      id: "2026-10-03",
      body: { sleepMin: 395, charge: 55 },
      energy: 2,
      notes: 'Tired, "long" day',
    });
    expect(out.days[1]).toEqual({
      id: "2026-10-04",
      wakeAt: "06:40",
      bedAt: "23:30",
      body: {
        sleepMin: 412,
        bed: "00:14",
        wake: "06:05",
        steps: 8123,
        hrv: 48,
        rhr: 57,
        charge: 62,
      },
      alarm: { rang: "06:00", snoozes: 1 },
      entries: [
        {
          title: "Called home",
          start: "18:00",
          end: "18:30",
          area: "personal",
          at: "2026-10-04T23:30:00.000Z",
        },
      ],
      energy: 4,
      reflection: { "What went well today?": "Got the essay started" },
      notes: "Good focus, then a slump",
      experiment: "Phone in the kitchen",
      gate: { checks: ["06:40", "06:41"], body: "saved", doneAt: "06:45" },
    });
    expect(out.days[2]).toEqual({ id: "2026-10-06", planNote: "Leave work at 6:30" });
  });

  it("survives a JSON round trip unchanged", () => {
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  it("exports a user with nothing saved", () => {
    const empty = buildJsonExport(
      { user: { name: null }, settings: null, tasks: [], resumeNotes: [], plans: [], days: [] },
      AT,
    );
    expect(empty).toEqual({
      exportedAt: AT,
      schema: 4,
      profile: { schema: 4, name: null, settings: {}, resume: {} },
      tasks: [],
      plans: [],
      days: [],
    });
  });
});

describe("days CSV (v4 columns)", () => {
  it("uses v4's header", () => {
    expect(CSV_COLUMNS.join(",")).toBe(
      "date,wake,bed,sleep_h,biocharge,rhr,hrv,steps,snoozes,energy,planned,done,partial,skipped,unlogged,pct_done,notes,experiment",
    );
  });

  it("writes one row per date with a plan or a day record, oldest first", () => {
    expect(buildDaysCsv(fixture).split("\n")).toEqual([
      CSV_COLUMNS.join(","),
      '2026-10-03,,,6.6,55,,,,,2,0,0,0,0,0,,"Tired, ""long"" day",',
      '2026-10-04,06:40,23:30,6.9,62,57,48,8123,1,4,3,1,1,1,0,50,"Good focus, then a slump",Phone in the kitchen',
      "2026-10-05,,,,,,,,,,1,0,0,0,1,,,",
      "2026-10-06,,,,,,,,,,0,0,0,0,0,,,",
    ]);
  });

  it("escapes like v4", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(0)).toBe("0");
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
  });

  it("is just the header with no data", () => {
    expect(buildDaysCsv({ plans: [], days: [] })).toBe(CSV_COLUMNS.join(","));
  });
});
