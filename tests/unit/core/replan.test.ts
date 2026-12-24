import { describe, expect, it } from "vitest";
import { LIMITS } from "@/core/plan-schema";
import { mergeReplan, remapOutcomes } from "@/core/replan";
import type { Block, Plan } from "@/core/types";
import { TZ } from "./helpers";

const DATE = "2026-10-05";
const b = (start: string, end: string, title: string): Block => ({
  start,
  end,
  title,
  area: "school",
  kind: "task",
  taskId: null,
  reason: "",
});
const plan = (blocks: Block[], over: Partial<Plan> = {}): Plan => ({
  headline: "h",
  top3: [],
  blocks,
  headsUp: [],
  learned: [],
  reading: null,
  ...over,
});

describe("mergeReplan", () => {
  const previous = plan(
    [
      b("07:00", "08:00", "A"),
      b("08:00", "09:00", "B"),
      b("09:00", "11:00", "C"),
      b("12:00", "13:00", "D"),
    ],
    { reading: { reference: "Ps 1:1", text: "t", explanation: "e" } },
  );

  it("keeps blocks that ended before now and appends the new ones", () => {
    const next = plan([b("10:00", "11:00", "New 1"), b("11:00", "12:00", "New 2")], {
      headline: "new",
    });
    const r = mergeReplan(previous, next, DATE, TZ, "10:00");
    expect(r.kept).toBe(2);
    expect(r.plan.blocks.map((x) => x.title)).toEqual(["A", "B", "New 1", "New 2"]);
    expect(r.plan.headline).toBe("new");
    // The day's reading does not change on a replan.
    expect(r.plan.reading?.reference).toBe("Ps 1:1");
  });

  it("drops a block that is still running at now", () => {
    const next = plan([b("10:00", "11:00", "New")]);
    const r = mergeReplan(previous, next, DATE, TZ, "09:30");
    expect(r.plan.blocks.map((x) => x.title)).toEqual(["A", "B", "New"]);
  });

  it("never keeps a past block that overlaps the first new block", () => {
    // A calendar event still running at now starts the new plan at 08:30.
    const next = plan([b("08:30", "10:30", "Event")]);
    const r = mergeReplan(previous, next, DATE, TZ, "10:00");
    expect(r.kept).toBe(1);
    expect(r.plan.blocks.map((x) => x.title)).toEqual(["A", "Event"]);
  });

  it("keeps only a prefix, so outcome indexes stay valid", () => {
    const odd = plan([
      b("07:00", "08:00", "A"),
      b("08:00", "12:00", "Long"),
      b("09:00", "09:30", "Short"),
    ]);
    const r = mergeReplan(odd, plan([b("10:00", "11:00", "New")]), DATE, TZ, "10:00");
    expect(r.kept).toBe(1);
  });

  it("returns the new plan as is when there is no previous plan", () => {
    const next = plan([b("10:00", "11:00", "New")]);
    expect(mergeReplan(null, next, DATE, TZ, "10:00")).toEqual({ plan: next, kept: 0 });
  });

  it("keeps everything that ended when the new plan is empty", () => {
    const r = mergeReplan(previous, plan([]), DATE, TZ, "23:00");
    expect(r.kept).toBe(4);
  });

  it("stays within the block limit", () => {
    const many = plan(
      Array.from({ length: 40 }, (_, i) =>
        b(
          `${String(7 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`,
          `${String(7 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15 + 10).padStart(2, "0")}`,
          `P${i}`,
        ),
      ),
    );
    const next = plan(
      Array.from({ length: 20 }, (_, i) =>
        b(
          `${18 + Math.floor(i / 6)}:${String((i % 6) * 10).padStart(2, "0")}`,
          `${18 + Math.floor(i / 6)}:${String((i % 6) * 10 + 5).padStart(2, "0")}`,
          `N${i}`,
        ),
      ),
    );
    const r = mergeReplan(many, next, DATE, TZ, "18:00");
    expect(r.kept).toBe(40);
    expect(r.plan.blocks).toHaveLength(LIMITS.blocks);
  });

  it("keeps a Didn't Work block that is running at now, cut short to now", () => {
    const next = plan([b("10:00", "11:00", "New")]);
    const r = mergeReplan(previous, next, DATE, TZ, "09:30", 2);
    expect(r.kept).toBe(3);
    expect(r.plan.blocks.map((x) => `${x.start}-${x.end} ${x.title}`)).toEqual([
      "07:00-08:00 A",
      "08:00-09:00 B",
      "09:00-09:30 C",
      "10:00-11:00 New",
    ]);
  });

  it("ends a kept Didn't Work block where the new plan starts when that is earlier", () => {
    const next = plan([b("09:15", "10:00", "Event")]);
    const r = mergeReplan(previous, next, DATE, TZ, "09:30", 2);
    expect(r.plan.blocks[2]).toMatchObject({ title: "C", start: "09:00", end: "09:15" });
    expect(r.plan.blocks[3]?.title).toBe("Event");
  });

  it("cannot keep a Didn't Work block that has not started yet", () => {
    const next = plan([b("10:00", "11:00", "New")]);
    const r = mergeReplan(previous, next, DATE, TZ, "08:30", 2);
    expect(r.kept).toBe(1);
    expect(r.plan.blocks.map((x) => x.title)).toEqual(["A", "New"]);
  });
});

describe("remapOutcomes", () => {
  it("moves outcomes to the block with the same title and start, dropping the rest", () => {
    const before = [b("07:00", "08:00", "A"), b("08:00", "09:00", "B"), b("09:00", "10:00", "C")];
    const after = [b("06:30", "07:00", "New"), b("07:00", "08:00", "A"), b("09:30", "10:00", "C")];
    expect(
      remapOutcomes(before, after, {
        "0": { status: "done" },
        "1": { status: "skipped", reason: "Forgot" },
        "2": { status: "partial" },
      }),
    ).toEqual({ "1": { status: "done" } });
  });
});
