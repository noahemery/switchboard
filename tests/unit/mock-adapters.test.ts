import { describe, expect, it } from "vitest";
import { getCalendar } from "@/adapters/calendar";
import { createMockCalendar } from "@/adapters/calendar/mock";
import { getLlm } from "@/adapters/llm";
import { createMockLlm } from "@/adapters/llm/mock";

describe("mock calendar", () => {
  it("returns fixture events placed on the requested local day", async () => {
    const cal = createMockCalendar("demo-weekday");
    // 2026-10-05 is a Monday; America/Chicago is UTC-5 in October.
    const from = new Date("2026-10-05T05:00:00Z");
    const to = new Date("2026-10-06T05:00:00Z");
    const events = await cal.listEvents("demo", from, to);

    expect(events).toHaveLength(5);
    const calc = events.find((e) => e.title === "Calculus II");
    expect(calc).toMatchObject({
      start: "2026-10-05T14:00:00.000Z",
      end: "2026-10-05T14:50:00.000Z",
      allDay: false,
      location: "Math Building 110",
    });
    const allDay = events.find((e) => e.allDay);
    expect(allDay?.start).toBe("2026-10-05T05:00:00.000Z");
    expect(allDay?.end).toBe("2026-10-06T05:00:00.000Z");
    // Sorted by start time.
    expect(events.map((e) => e.start)).toEqual([...events.map((e) => e.start)].sort());
  });

  it("drops events outside the range", async () => {
    const cal = createMockCalendar("demo-weekday");
    const events = await cal.listEvents(
      "demo",
      new Date("2026-10-05T19:30:00Z"), // 14:30 Chicago
      new Date("2026-10-05T23:00:00Z"), // 18:00 Chicago
    );
    expect(events.map((e) => e.title)).toEqual(["Campus Spirit Day", "Library Shift"]);
  });

  it("handles a DST change day without shifting local times", async () => {
    // US DST ends 2026-11-01; Chicago goes from UTC-5 to UTC-6.
    const cal = createMockCalendar("demo-light-friday");
    const events = await cal.listEvents(
      "demo",
      new Date("2026-10-31T05:00:00Z"),
      new Date("2026-11-02T06:00:00Z"),
    );
    expect(events.map((e) => e.start)).toEqual([
      "2026-10-31T15:00:00.000Z",
      "2026-11-01T16:00:00.000Z",
    ]);
  });

  it("throws on an unknown fixture", () => {
    expect(() => createMockCalendar("nope")).toThrow(/Unknown calendar fixture/);
  });

  it("is selected when MOCK_MODE=1", async () => {
    const events = await getCalendar().listEvents(
      "demo",
      new Date("2026-10-05T05:00:00Z"),
      new Date("2026-10-06T05:00:00Z"),
    );
    expect(events.length).toBeGreaterThan(0);
  });
});

describe("mock llm", () => {
  it("returns a fresh copy of the fixture plan each call", async () => {
    const llm = createMockLlm();
    const a = (await llm.completeJson({ system: "s", user: "u" }, {})).json as {
      blocks: unknown[];
    };
    a.blocks.length = 0;
    const b = (await llm.completeJson({ system: "s", user: "u" }, {})).json as {
      headline: string;
      blocks: unknown[];
    };
    expect(b.blocks.length).toBeGreaterThan(0);
    expect(typeof b.headline).toBe("string");
  });

  it("is selected when MOCK_MODE=1", async () => {
    const res = await getLlm().completeJson({ system: "", user: "" }, {});
    expect(res.json).toHaveProperty("blocks");
    expect(res.model).toBe("mock");
    expect(res.usage.inputTokens).toBeGreaterThan(0);
    expect(res.usage.outputTokens).toBeGreaterThan(0);
  });
});
