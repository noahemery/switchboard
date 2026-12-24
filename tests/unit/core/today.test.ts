import { describe, expect, it } from "vitest";
import { localToInstant } from "@/core/time";
import {
  applyGateCheck,
  blockPhases,
  blockProgress,
  didntWorkNote,
  finishGate,
  gateComplete,
  gateCutoff,
  gateStep,
  nowState,
  parseGate,
  parseOutcomes,
  setBlockOutcome,
  showGate,
} from "@/core/today";
import type { Block } from "@/core/types";
import { TZ } from "./helpers";

const DATE = "2026-10-05";
const b = (start: string, end: string, title = "Block"): Block => ({
  start,
  end,
  title,
  area: "school",
  kind: "task",
  taskId: null,
  reason: "",
});
const at = (t: string, date = DATE) => localToInstant(date, t, TZ);

describe("morning gate", () => {
  it("walks two check-ins, then the body step", () => {
    let g = parseGate(null);
    expect(gateStep(g)).toBe(0);
    g = applyGateCheck(g, 0, "07:01")!;
    expect(gateStep(g)).toBe(1);
    g = applyGateCheck(g, 1, "07:02")!;
    expect(gateStep(g)).toBe(2);
    expect(gateComplete(g)).toBe(false);
    g = finishGate(g, "skipped", "07:03")!;
    expect(gateComplete(g)).toBe(true);
    expect(g).toEqual({ checks: ["07:01", "07:02"], body: "skipped", doneAt: "07:03" });
  });

  it("ignores out-of-order or repeated taps", () => {
    const g = parseGate({ checks: ["07:00"] });
    expect(applyGateCheck(g, 0, "07:05")).toBeNull();
    expect(applyGateCheck(g, 2, "07:05")).toBeNull();
    expect(finishGate(g, "saved", "07:05")).toBeNull();
    const done = parseGate({ checks: ["07:00", "07:01"], body: "saved", doneAt: "07:02" });
    expect(finishGate(done, "skipped", "08:00")).toBeNull();
  });

  it("parses junk safely", () => {
    expect(parseGate({ checks: ["7am", "07:00", "07:01", "07:02"], body: "maybe" })).toEqual({
      checks: ["07:00", "07:01"],
    });
    expect(parseGate("nope")).toEqual({ checks: [] });
  });

  it("opens in the morning, stays open once started, never after finishing", () => {
    const fresh = parseGate(null);
    expect(gateCutoff("06:00")).toBe("10:00");
    expect(gateCutoff("09:30")).toBe("12:30");
    expect(gateCutoff("22:00")).toBe("23:59");
    expect(showGate(fresh, "08:30", "07:00")).toBe(true);
    expect(showGate(fresh, "10:00", "07:00")).toBe(false);
    expect(showGate(fresh, "11:00", "09:00")).toBe(true);
    expect(showGate(parseGate({ checks: ["09:59"] }), "15:00", "07:00")).toBe(true);
    const done = parseGate({ checks: ["07:00", "07:01"], body: "saved" });
    expect(showGate(done, "07:30", "07:00")).toBe(false);
  });
});

describe("nowState", () => {
  const blocks = [b("08:00", "09:00", "A"), b("09:00", "10:00", "B"), b("11:00", "12:00", "C")];

  it("finds the current block and the next one", () => {
    expect(nowState(blocks, DATE, TZ, at("08:20"))).toEqual({
      kind: "current",
      index: 0,
      minsLeft: 40,
      next: 1,
    });
    // At a boundary the later block is current.
    expect(nowState(blocks, DATE, TZ, at("09:00"))).toMatchObject({ kind: "current", index: 1 });
    expect(nowState(blocks, DATE, TZ, at("09:30"))).toMatchObject({ index: 1, next: 2 });
  });

  it("reports free time until the next block, and the end of the day", () => {
    expect(nowState(blocks, DATE, TZ, at("10:15"))).toEqual({
      kind: "free",
      next: 2,
      minsUntil: 45,
    });
    expect(nowState(blocks, DATE, TZ, at("06:00"))).toEqual({
      kind: "free",
      next: 0,
      minsUntil: 120,
    });
    expect(nowState(blocks, DATE, TZ, at("12:00"))).toEqual({ kind: "done" });
    expect(nowState([b("11:00", "12:00")], DATE, TZ, at("12:30"))).toEqual({ kind: "done" });
  });

  it("uses the plan's date: the day before is all ahead, the day after is done", () => {
    expect(nowState(blocks, DATE, TZ, at("23:00", "2026-10-04"))).toMatchObject({
      kind: "free",
      next: 0,
    });
    expect(nowState(blocks, DATE, TZ, at("08:30", "2026-10-06"))).toEqual({ kind: "done" });
  });

  it("is in the user's timezone, not the server's", () => {
    // 13:30 UTC is 08:30 in Chicago (CDT).
    expect(nowState(blocks, DATE, TZ, new Date("2026-10-05T13:30:00Z"))).toMatchObject({
      kind: "current",
      index: 0,
      minsLeft: 30,
    });
  });

  it("counts real minutes across a DST change", () => {
    // Nov 1, 2026: clocks fall back at 02:00 CDT, so 00:30 to 03:00 is 210 real minutes.
    const day = "2026-11-01";
    const night = [b("00:30", "03:00", "Night")];
    // 08:00 UTC is 02:00 CST, the second time 02:00 happens; 60 real minutes remain.
    expect(nowState(night, day, TZ, new Date("2026-11-01T08:00:00Z"))).toEqual({
      kind: "current",
      index: 0,
      minsLeft: 60,
      next: null,
    });
  });
});

describe("outcomes", () => {
  const now = "2026-10-05T14:00:00.000Z";

  it("sets, replaces, and clears an outcome by block index", () => {
    let r = setBlockOutcome({}, 1, 3, { status: "skipped", reason: " Too  tired " }, now);
    expect(r).toEqual({
      ok: true,
      outcomes: { "1": { status: "skipped", reason: "Too tired", at: now } },
    });
    if (!r.ok) throw new Error();
    r = setBlockOutcome(r.outcomes, 1, 3, { status: "done" }, now);
    expect(r.ok && r.outcomes["1"]).toEqual({ status: "done", at: now });
    if (!r.ok) throw new Error();
    r = setBlockOutcome(r.outcomes, 1, 3, null, now);
    expect(r).toEqual({ ok: true, outcomes: {} });
  });

  it("does not touch other blocks", () => {
    const r = setBlockOutcome({ "0": { status: "done" } }, 2, 3, { status: "partial" }, now);
    expect(r.ok && Object.keys(r.outcomes)).toEqual(["0", "2"]);
  });

  it("rejects an index outside the plan", () => {
    expect(setBlockOutcome({}, 3, 3, { status: "done" }, now).ok).toBe(false);
    expect(setBlockOutcome({}, -1, 3, { status: "done" }, now).ok).toBe(false);
    expect(setBlockOutcome({}, 0.5, 3, { status: "done" }, now).ok).toBe(false);
  });

  it("needs a note for didn't work and keeps it to one short line", () => {
    expect(setBlockOutcome({}, 0, 1, { status: "didnt_work", reason: "  " }, now).ok).toBe(false);
    const long = "x".repeat(500);
    const r = setBlockOutcome({}, 0, 1, { status: "didnt_work", reason: `a\nb ${long}` }, now);
    expect(r.ok && r.outcomes["0"]!.reason!.length).toBe(200);
    expect(r.ok && r.outcomes["0"]!.reason!.startsWith("a b ")).toBe(true);
  });

  it("parses stored outcomes and drops junk", () => {
    expect(
      parseOutcomes({
        "0": { status: "done", at: now },
        "1": { status: "nope" },
        x: { status: "done" },
        "2": { status: "skipped", reason: "Forgot" },
        "3": "done",
      }),
    ).toEqual({ "0": { status: "done", at: now }, "2": { status: "skipped", reason: "Forgot" } });
    expect(parseOutcomes(null)).toEqual({});
    expect(parseOutcomes([1])).toEqual({});
  });

  it("builds a replan note for a stop that didn't work", () => {
    const note = didntWorkNote(b("17:15", "17:45", "Pick up groceries"), " store closed ");
    expect(note).toBe(
      '"Pick up groceries" (5:15p) didn\'t work: store closed. Replan the rest of the day from there.',
    );
    expect(didntWorkNote(b("09:00", "10:00"), "y".repeat(400)).length).toBe(300);
  });
});

describe("blockPhases", () => {
  const blocks = [b("08:00", "09:00", "A"), b("09:00", "10:00", "B"), b("11:00", "12:00", "C")];

  it("marks finished, running, and later blocks", () => {
    expect(blockPhases(blocks, DATE, TZ, at("09:30"))).toEqual(["past", "current", "future"]);
    // In a gap nothing is current.
    expect(blockPhases(blocks, DATE, TZ, at("10:30"))).toEqual(["past", "past", "future"]);
  });

  it("hands over at a shared boundary", () => {
    expect(blockPhases(blocks, DATE, TZ, at("09:00"))).toEqual(["past", "current", "future"]);
    expect(blockPhases(blocks, DATE, TZ, at("12:00"))).toEqual(["past", "past", "past"]);
  });

  it("uses the plan's date: the day before is all ahead, the day after all past", () => {
    expect(blockPhases(blocks, DATE, TZ, at("23:00", "2026-10-04"))).toEqual([
      "future",
      "future",
      "future",
    ]);
    expect(blockPhases(blocks, DATE, TZ, at("07:00", "2026-10-06"))).toEqual([
      "past",
      "past",
      "past",
    ]);
  });

  it("never treats a zero-length block as current, and handles no blocks", () => {
    expect(blockPhases([b("09:00", "09:00")], DATE, TZ, at("08:59"))).toEqual(["future"]);
    expect(blockPhases([b("09:00", "09:00")], DATE, TZ, at("09:00"))).toEqual(["past"]);
    expect(blockPhases([], DATE, TZ, at("09:00"))).toEqual([]);
  });
});

describe("blockProgress", () => {
  const blk = b("09:00", "10:00");

  it("runs from 0 at the start to 1 at the end, clamped outside", () => {
    expect(blockProgress(blk, DATE, TZ, at("08:30"))).toBe(0);
    expect(blockProgress(blk, DATE, TZ, at("09:00"))).toBe(0);
    expect(blockProgress(blk, DATE, TZ, at("09:15"))).toBe(0.25);
    expect(blockProgress(blk, DATE, TZ, at("10:00"))).toBe(1);
    expect(blockProgress(blk, DATE, TZ, at("11:00"))).toBe(1);
  });

  it("is all or nothing for a zero-length block", () => {
    expect(blockProgress(b("09:00", "09:00"), DATE, TZ, at("08:59"))).toBe(0);
    expect(blockProgress(b("09:00", "09:00"), DATE, TZ, at("09:00"))).toBe(1);
  });

  it("counts real minutes across a DST change", () => {
    // Nov 1 2026 in Chicago: 1:00 to 3:00 local is three real hours (1 a.m. repeats).
    const night = b("01:00", "03:00");
    // 06:00Z is 1:00 CDT, the start; 06:30Z is 30 of 180 real minutes in.
    expect(blockProgress(night, "2026-11-01", TZ, new Date("2026-11-01T06:00:00Z"))).toBe(0);
    expect(blockProgress(night, "2026-11-01", TZ, new Date("2026-11-01T06:30:00Z"))).toBeCloseTo(
      1 / 6,
    );
  });
});
