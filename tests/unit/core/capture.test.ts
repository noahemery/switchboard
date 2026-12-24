import { describe, expect, it } from "vitest";
import fx from "@fixtures/errands/precheck.json";
import {
  buildCapturePrompt,
  captureJsonSchema,
  commitmentEvent,
  dumpFromPrompt,
  heuristicCapture,
  matchPlace,
  newPlaces,
  parseCapture,
  parseCommitments,
  studySessions,
  type CaptureContext,
} from "@/core/capture";
import { createMockLlm } from "@/adapters/llm/mock";
import type { Place } from "@/core/types";

const places = fx.places as Place[];
const ctx: CaptureContext = {
  date: "2026-10-08", // Thursday
  time: "09:10",
  places,
  areas: [
    { key: "school", label: "School" },
    { key: "personal", label: "Personal" },
  ],
};
const parse = (text: string) => parseCapture(heuristicCapture(text, ctx), ctx);

describe("brain dump: tasks", () => {
  it("reads the PreCheck dump into routed errand tasks with a fallback", () => {
    const { items } = parse(fx.brainDump);
    expect(
      items.map((i) => [i.kind, i.title, i.place?.name, i.fallbacks.map((f) => f.name)]),
    ).toEqual([
      ["task", "Get PreCheck", "UPS Store", ["Staples"]],
      ["task", "Pick up prescriptions", "Foodway Elm", []],
      ["task", "Get gas", "Foodway Oakwood", []],
    ]);
    expect(items.every((i) => i.place?.placeId)).toBe(true);
    expect(items[0]?.estimateMin).toBe(20);
  });

  it("matches a place by its tags and marks unknown places as new", () => {
    expect(matchPlace("a Foodway with fuel pumps", places)).toBe(places[4]!.id);
    expect(matchPlace("Foodway", places)).toBe(places[3]!.id);
    expect(matchPlace("Target", places)).toBeNull();
    const { items } = parse("return the jacket at Target");
    expect(items[0]?.place).toEqual({ name: "Target", placeId: null });
    expect(newPlaces(items)).toEqual(["Target"]);
  });
});

describe("brain dump: commitments", () => {
  it("plans time-bound items like events, in order, with editable guesses", () => {
    const { items } = parse(
      "Lakeside for a couple hours this afternoon, then watching the State game at a bar tonight",
    );
    expect(items).toMatchObject([
      {
        kind: "commitment",
        title: "Lakeside",
        date: "2026-10-08",
        start: "14:00",
        durationMin: 120,
        durationGuessed: false,
      },
      {
        kind: "commitment",
        title: "Watching the State game at a bar",
        start: "19:00",
        durationMin: 180,
        durationGuessed: true,
      },
    ]);
  });

  it("parses clock times and keeps a commitment inside the day", () => {
    const { items } = parse("dinner with Ana at 9:30pm for 4 hours");
    expect(items[0]).toMatchObject({ kind: "commitment", start: "21:30" });
    expect(items[0]!.durationMin).toBe(149);
  });
});

describe("brain dump: deadlines", () => {
  it("turns an exam into a deadline with study blocks spread before it", () => {
    const { items } = parse("BIO 210 exam Monday night");
    expect(items[0]).toMatchObject({
      kind: "deadline",
      title: "BIO 210 exam",
      area: "school",
      date: "2026-10-12",
      start: "19:00",
      studySessions: 3,
      studyMinutes: 180,
    });
    expect(
      studySessions(items[0]!, ctx.date).map((s) => [s.date, s.title, s.minutes, s.last]),
    ).toEqual([
      ["2026-10-08", "Study for BIO 210 exam (1 of 3)", 60, false],
      ["2026-10-10", "Study for BIO 210 exam (2 of 3)", 60, false],
      ["2026-10-11", "Study for BIO 210 exam (3 of 3)", 60, true],
    ]);
  });

  it("fits sessions to the days left, and studies today for a deadline today", () => {
    const tomorrow = parse("quiz tomorrow at 10am").items[0]!;
    expect(studySessions(tomorrow, ctx.date).map((s) => s.date)).toEqual(["2026-10-08"]);
    expect(studySessions(tomorrow, ctx.date)[0]?.minutes).toBe(60);
    const today = parse("essay due tonight").items[0]!;
    expect(today.kind).toBe("deadline");
    expect(studySessions(today, ctx.date).map((s) => s.date)).toEqual(["2026-10-08"]);
  });
});

describe("parseCapture", () => {
  it("cleans model output: kinds, dates, dependencies, and cycles", () => {
    const r = parseCapture(
      {
        items: [
          { kind: "chore", title: "A", dependsOn: 1 },
          { kind: "task", title: "B", dependsOn: 0 },
          { kind: "task", title: "C", dependsOn: 7 },
          { kind: "deadline", title: "Paper" },
          { kind: "commitment", title: "Old thing", date: "2020-01-01", start: "10:00" },
          { kind: "task", title: "  " },
        ],
      },
      ctx,
    );
    expect(r.items.map((i) => [i.kind, i.title, i.dependsOn])).toEqual([
      ["task", "A", null],
      ["task", "B", 0],
      ["task", "C", null],
      ["task", "Paper", null],
      ["commitment", "Old thing", null],
    ]);
    expect(r.items[4]?.date).toBe("2026-10-08");
    expect(r.warnings).toEqual([
      `"Paper" has no date, so it was added as a task.`,
      `Removed a circular "after" from "A".`,
    ]);
    expect(parseCapture("nope", ctx).items).toEqual([]);
  });

  it("gives a commitment with no time the next quarter hour today", () => {
    const r = parseCapture({ items: [{ kind: "commitment", title: "Call home" }] }, ctx);
    expect(r.items[0]).toMatchObject({ start: "09:15", durationMin: 60, durationGuessed: true });
  });
});

describe("capture prompt and mock", () => {
  it("round-trips the dump and the mock LLM parses it", async () => {
    const p = buildCapturePrompt("BIO 210 exam Monday night", ctx);
    expect(dumpFromPrompt(p.user)).toBe("BIO 210 exam Monday night");
    expect(p.user).toContain("Now: 2026-10-08 09:10");
    const res = await createMockLlm().completeJson(p, captureJsonSchema());
    const r = parseCapture(res.json, ctx);
    expect(r.items[0]).toMatchObject({ kind: "deadline", date: "2026-10-12" });
    const pre = await createMockLlm().completeJson(
      buildCapturePrompt(fx.brainDump, ctx),
      captureJsonSchema(),
    );
    expect(parseCapture(pre.json, ctx).items.map((i) => i.place?.placeId)).toEqual([
      places[1]!.id,
      places[3]!.id,
      places[4]!.id,
    ]);
  });
});

describe("commitments", () => {
  it("become fixed calendar events on their day", () => {
    const [c] = parseCommitments([
      {
        id: "c1",
        title: "Lakeside",
        start: "14:00",
        end: "16:00",
        allDay: false,
        area: null,
        placeId: null,
      },
      { id: 3 },
    ]);
    expect(commitmentEvent("2026-10-08", c!, "America/New_York", "Lakeside Race Course")).toEqual({
      id: "sb:c1",
      title: "Lakeside",
      start: "2026-10-08T18:00:00.000Z",
      end: "2026-10-08T20:00:00.000Z",
      allDay: false,
      calendarId: "Switchboard",
      location: "Lakeside Race Course",
    });
  });
});
