import { describe, expect, it } from "vitest";
import { buildPrompt } from "@/core/prompt";
import { planJsonSchema, planSchema } from "@/core/plan-schema";
import { checkPlan, fixedSlots, validatePlan, type ValidateResult } from "@/core/validate";
import { createMockLlm } from "@/adapters/llm/mock";
import { directorFixtures, loadDirectorFixture } from "@fixtures/director";
import { block, event, makeCtx, rawPlan } from "./helpers";

function ok(r: ValidateResult) {
  if (!r.ok) throw new Error(`Expected a valid plan, got: ${r.errors.join("; ")}`);
  return r;
}
const times = (r: ValidateResult) => ok(r).plan.blocks.map((b) => `${b.start}-${b.end} ${b.title}`);

describe("validatePlan: shape", () => {
  it("rejects non-objects and missing blocks", () => {
    const ctx = makeCtx();
    expect(validatePlan(null, ctx)).toMatchObject({ ok: false });
    expect(validatePlan({ headline: "x" }, ctx)).toMatchObject({
      ok: false,
      errors: ["The plan must have a blocks array."],
    });
  });

  it("fails when no block is usable", () => {
    const r = validatePlan(
      rawPlan([block("9:00", "10:00", "Bad"), block("11:00", "10:00", "Back")]),
      makeCtx(),
    );
    expect(r).toMatchObject({ ok: false, errors: ["The plan has no usable blocks."] });
    expect(r.repairs).toHaveLength(2);
  });

  it("truncates fields, falls back unknown kinds to task, and normalizes area labels", () => {
    const r = ok(
      validatePlan(
        rawPlan(
          [
            block("08:00", "09:00", "x".repeat(300), {
              kind: "workout",
              area: "Personal",
              reason: "r".repeat(400),
            }),
          ],
          {
            top3: ["a", "b", "c", "d"],
            headsUp: Array.from({ length: 12 }, (_, i) => `h${i}`),
            learned: ["1", "2", "3", "4"],
            headline: "h".repeat(400),
          },
        ),
        makeCtx(),
      ),
    );
    const b = r.plan.blocks[0]!;
    expect(b.title).toHaveLength(120);
    expect(b.reason).toHaveLength(220);
    expect(b.kind).toBe("task");
    expect(b.area).toBe("personal");
    expect(r.plan.top3).toHaveLength(3);
    expect(r.plan.headsUp).toHaveLength(8);
    expect(r.plan.learned).toHaveLength(3);
    expect(r.plan.headline).toHaveLength(240);
    expect(r.repairs).toContain(
      'Changed kind of "' + "x".repeat(120) + '" from "workout" to task.',
    );
  });

  it("drops unknown taskIds but keeps the block, and keeps known ones", () => {
    const r = ok(
      validatePlan(
        rawPlan([
          block("08:00", "09:00", "Essay draft", { taskId: "t1" }),
          block("09:00", "10:00", "Mystery", { taskId: "nope" }),
        ]),
        makeCtx(),
      ),
    );
    expect(r.plan.blocks.map((b) => b.taskId)).toEqual(["t1", null]);
    expect(r.repairs).toEqual(['Removed unknown taskId "nope" from "Mystery".']);
  });

  it("drops the reading when reading is off, keeps it (and accepts the v4 verse key) when on", () => {
    const reading = { reference: "Prov 3:5", text: "Trust...", explanation: "Plainly." };
    const off = ok(validatePlan(rawPlan([block("08:00", "09:00", "A")], { reading }), makeCtx()));
    expect(off.plan.reading).toBeNull();
    const ctx = makeCtx();
    ctx.settings.reading = { kind: "bible", book: "Proverbs" };
    const on = ok(
      validatePlan(
        { ...rawPlan([block("08:00", "09:00", "A")]), reading: undefined, verse: reading },
        ctx,
      ),
    );
    expect(on.plan.reading).toEqual(reading);
  });
});

describe("validatePlan: overlap repair (v4 sanitizeBlocks)", () => {
  it("sorts blocks and pushes a later flexible block to start when the earlier one ends", () => {
    const r = validatePlan(
      rawPlan([block("09:30", "11:00", "Second"), block("08:00", "10:00", "First")]),
      makeCtx(),
    );
    expect(times(r)).toEqual(["08:00-10:00 First", "10:00-11:00 Second"]);
    expect(r.repairs).toEqual([
      'Moved "Second" from 09:30-11:00 to 10:00-11:00 to avoid overlapping "First".',
    ]);
  });

  it("drops a flexible block left with under 10 minutes", () => {
    const r = validatePlan(
      rawPlan([block("08:00", "10:00", "First"), block("09:00", "10:05", "Tiny")]),
      makeCtx(),
    );
    expect(times(r)).toEqual(["08:00-10:00 First"]);
    expect(r.repairs[0]).toMatch(/Dropped "Tiny".*no room left/);
  });

  it("handles a chain of overlaps that v4 could leave broken", () => {
    const r = validatePlan(
      rawPlan([
        block("08:00", "12:00", "A"),
        block("09:00", "13:00", "B"),
        block("10:00", "11:00", "Fixed thing", { kind: "fixed" }),
      ]),
      makeCtx(),
    );
    const res = ok(r);
    expect(checkPlan(res.plan, makeCtx())).toEqual([]);
    expect(times(r)).toEqual(["08:00-10:00 A", "10:00-11:00 Fixed thing", "11:00-13:00 B"]);
  });
});

describe("validatePlan: calendar events", () => {
  const ctx = makeCtx({
    events: [event("Calc II", "09:00", "09:50"), event("Shift", "14:00", "17:00")],
  });

  it("fixed event wins over an overlapping task (task trimmed before, or moved after)", () => {
    const r = validatePlan(
      rawPlan([
        block("08:00", "09:30", "Essay draft", { taskId: "t1" }),
        block("09:00", "09:50", "Calc II", { kind: "fixed" }),
        block("13:30", "15:00", "Laundry", { taskId: "t2" }),
        block("14:00", "17:00", "Shift", { kind: "fixed", area: "Work" }),
        block("16:30", "18:00", "Reading"),
      ]),
      ctx,
    );
    expect(times(r)).toEqual([
      "08:00-09:00 Essay draft",
      "09:00-09:50 Calc II",
      "13:30-14:00 Laundry",
      "14:00-17:00 Shift",
      "17:00-18:00 Reading",
    ]);
    expect(ok(r).plan.blocks[3]).toMatchObject({ kind: "fixed", area: "work" });
  });

  it("a task the model put on top of a fixed event never displaces it, even if listed as fixed first", () => {
    const r = validatePlan(
      rawPlan([block("09:00", "09:50", "Essay draft", { kind: "fixed", taskId: "t1" })]),
      makeCtx({ events: [event("Calc II", "09:00", "09:50")] }),
    );
    // Same time, kind fixed: treated as the event's block (anchored).
    expect(ok(r).plan.blocks).toHaveLength(1);
    expect(ok(r).plan.blocks[0]).toMatchObject({ start: "09:00", kind: "fixed", taskId: null });
  });

  it("reinserts a missing fixed event at its exact time and trims what was in the way", () => {
    const r = validatePlan(
      rawPlan([block("08:00", "12:00", "Essay draft", { taskId: "t1" })]),
      ctx,
    );
    expect(times(r)).toEqual([
      "08:00-09:00 Essay draft",
      "09:00-09:50 Calc II",
      "14:00-17:00 Shift",
    ]);
    expect(r.repairs).toEqual(
      expect.arrayContaining([
        'Reinserted missing calendar event "Calc II" at 09:00-09:50.',
        'Reinserted missing calendar event "Shift" at 14:00-17:00.',
      ]),
    );
  });

  it("moves a fixed event the model put at the wrong time back to its calendar time", () => {
    const r = validatePlan(
      rawPlan([
        block("10:00", "10:50", "Calc II", { kind: "fixed", area: "school" }),
        block("14:00", "17:00", "Shift", { kind: "fixed" }),
      ]),
      ctx,
    );
    expect(times(r)).toEqual(["09:00-09:50 Calc II", "14:00-17:00 Shift"]);
    expect(r.repairs[0]).toMatch(/Moved "Calc II" back to its calendar time 09:00-09:50/);
  });

  it("fails when no usable blocks come back, even though events could be reinserted", () => {
    expect(validatePlan(rawPlan([]), ctx)).toMatchObject({ ok: false });
  });

  it("keeps fixed events outside wake..dayEnd and clips flexible blocks to the window", () => {
    const early = makeCtx({ events: [event("Early lab", "06:00", "06:50")] });
    const r = validatePlan(
      rawPlan([
        block("06:00", "06:50", "Early lab", { kind: "fixed" }),
        block("06:30", "08:00", "Breakfast", { kind: "meal" }),
        block("21:30", "23:00", "Reading"),
        block("22:30", "23:30", "Too late"),
      ]),
      early,
    );
    expect(times(r)).toEqual([
      "06:00-06:50 Early lab",
      "07:00-08:00 Breakfast",
      "21:30-22:00 Reading",
    ]);
    expect(r.repairs).toContain('Dropped "Too late" (22:30-23:30): outside 07:00-22:00.');
  });

  it("ignores all-day events and keeps calendar double-bookings with a heads-up", () => {
    const c = makeCtx({
      events: [
        event("Club A", "18:00", "19:00"),
        event("Club B", "18:30", "19:30"),
        {
          id: "x",
          title: "Spirit Day",
          start: "2026-10-05T05:00:00.000Z",
          end: "2026-10-06T05:00:00.000Z",
          allDay: true,
        },
      ],
    });
    const r = ok(validatePlan(rawPlan([block("08:00", "09:00", "Essay draft")]), c));
    expect(r.plan.blocks.map((b) => b.title)).toEqual(["Essay draft", "Club A", "Club B"]);
    expect(r.plan.headsUp[0]).toBe('"Club A" and "Club B" overlap on your calendar.');
  });

  it("clips events that cross midnight to the day", () => {
    const c = makeCtx({
      events: [
        {
          id: "n",
          title: "Night shift",
          start: event("x", "22:00", "23:00").start,
          end: event("x", "02:00", "03:00", "2026-10-06").start,
          allDay: false,
        },
      ],
    });
    expect(fixedSlots(c)).toEqual([{ title: "Night shift", start: "22:00", end: "23:59" }]);
  });

  it("replanning from now drops past blocks and past events", () => {
    const r = validatePlan(
      rawPlan([
        block("08:00", "09:00", "Past"),
        block("12:30", "14:00", "Essay draft"),
        block("14:00", "17:00", "Shift", { kind: "fixed" }),
      ]),
      ctx,
      { fromNow: "13:00" },
    );
    expect(times(r)).toEqual(["13:00-14:00 Essay draft", "14:00-17:00 Shift"]);
  });
});

describe("validatePlan: DST", () => {
  it("fall back (2026-11-01, Chicago): events keep their local times and blocks across the change work", () => {
    const date = "2026-11-01";
    const c = makeCtx({
      date,
      settings: { ...makeCtx().settings, wake: "00:00" },
      events: [
        // 00:30 CDT (05:30Z) to 03:00 CST (09:00Z): 3.5 real hours.
        {
          id: "a",
          title: "Overnight lab",
          start: "2026-11-01T05:30:00.000Z",
          end: "2026-11-01T09:00:00.000Z",
          allDay: false,
        },
        // 09:00 CST is 15:00Z (it would be 14:00Z before the change).
        event("Volunteering", "09:00", "10:00", date),
      ],
    });
    expect(fixedSlots(c)).toEqual([
      { title: "Overnight lab", start: "00:30", end: "03:00" },
      { title: "Volunteering", start: "09:00", end: "10:00" },
    ]);
    const r = validatePlan(
      rawPlan([
        block("00:30", "03:00", "Overnight lab", { kind: "fixed" }),
        block("02:30", "04:00", "Sleep in", { kind: "routine" }),
        block("08:00", "09:30", "Breakfast", { kind: "meal" }),
        block("09:00", "10:00", "Volunteering", { kind: "fixed" }),
      ]),
      c,
    );
    expect(times(r)).toEqual([
      "00:30-03:00 Overnight lab",
      "03:00-04:00 Sleep in",
      "08:00-09:00 Breakfast",
      "09:00-10:00 Volunteering",
    ]);
  });

  it("spring forward (2026-03-08, Chicago): skipped wall-clock times are dropped, and spans count real minutes", () => {
    const date = "2026-03-08";
    const c = makeCtx({
      date,
      settings: { ...makeCtx().settings, wake: "00:00" },
      events: [event("Gym", "08:00", "09:00", date)],
    });
    expect(c.events[0]!.start).toBe("2026-03-08T13:00:00.000Z"); // CDT, UTC-5
    const r = validatePlan(
      rawPlan([
        block("01:30", "03:05", "Late study"), // 01:30 CST to 03:05 CDT is 35 real minutes
        block("02:15", "02:45", "Ghost block"), // does not exist
        block("03:00", "03:20", "Tail"), // overlaps Late study; 15 real minutes left
        block("08:00", "09:00", "Gym", { kind: "fixed" }),
      ]),
      c,
    );
    expect(times(r)).toEqual(["01:30-03:05 Late study", "03:05-03:20 Tail", "08:00-09:00 Gym"]);
    expect(r.repairs).toContain(
      'Dropped "Ghost block": 02:15 does not exist on 2026-03-08 (clocks change).',
    );
  });

  it("an event at 02:30 on spring-forward day in another tz is unaffected (tz comes from settings)", () => {
    const c = makeCtx({
      date: "2026-03-08",
      settings: { ...makeCtx().settings, tz: "Europe/London", wake: "00:00" },
      events: [event("Early call", "02:30", "03:00", "2026-03-08", "Europe/London")],
    });
    expect(fixedSlots(c)).toEqual([{ title: "Early call", start: "02:30", end: "03:00" }]);
  });
});

describe("plan schema", () => {
  it("exports a JSON schema with the plan fields and no $schema key", () => {
    const s = planJsonSchema();
    expect(s.$schema).toBeUndefined();
    expect(s.type).toBe("object");
    expect(Object.keys(s.properties as object)).toEqual([
      "headline",
      "top3",
      "blocks",
      "headsUp",
      "learned",
      "reading",
    ]);
  });
});

describe("fixtures through the mock LLM", () => {
  it.each(Object.keys(directorFixtures))("%s produces a valid plan", async (name) => {
    const ctx = loadDirectorFixture(name);
    const raw = (await createMockLlm(name).completeJson(buildPrompt(ctx), planJsonSchema())).json;
    const r = ok(validatePlan(raw, ctx));
    expect(planSchema.safeParse(r.plan).success).toBe(true);
    expect(checkPlan(r.plan, ctx)).toEqual([]);
    for (const slot of fixedSlots(ctx))
      expect(r.plan.blocks).toContainEqual(
        expect.objectContaining({ start: slot.start, end: slot.end, kind: "fixed" }),
      );
  });

  it("student-weekday needs repairs (overlap, unknown taskId, missing event)", async () => {
    const ctx = loadDirectorFixture("student-weekday");
    const r = ok(
      validatePlan(
        (await createMockLlm("student-weekday").completeJson(buildPrompt(ctx), {})).json,
        ctx,
      ),
    );
    expect(r.repairs).toEqual([
      'Removed unknown taskId "t-walk" from "Walk to Engineering".',
      'Reinserted missing calendar event "Robotics Team meeting" at 19:00-20:00.',
      'Moved "Walk to Science Hall" from 09:10-09:30 to 09:20-09:30 to avoid overlapping "BIO 210 homework 5".',
    ]);
    expect(r.plan.blocks.find((b) => b.title === "Robotics Team meeting")?.area).toBe(
      "robotics-team",
    );
  });
});
