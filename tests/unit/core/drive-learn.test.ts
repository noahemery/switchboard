import { describe, expect, it } from "vitest";
import { bufferMinutes, DRIVE, driveRules } from "@/core/drive";
import { buildPrompt } from "@/core/prompt";
import { suggestRules } from "@/core/rules-learn";
import type { Block, DayRecord, DirectorContext, Plan } from "@/core/types";
import { makeCtx } from "./helpers";

describe("drive", () => {
  it("maps each level to SPEC's buffer, stretch tasks, and push", () => {
    expect(Object.values(DRIVE).map((d) => [d.bufferPct, d.stretchTasks])).toEqual([
      [0.2, 0],
      [0.12, 1],
      [0.06, 2],
    ]);
    expect(driveRules("all_out")).toContain("Keep about 6% of free time");
    expect(driveRules("steady")).toContain("Never cut sleep or meals");
  });

  it("computes buffer minutes from free time and goes into the prompt", () => {
    const ctx: DirectorContext = { ...makeCtx(), events: [] };
    const steady = bufferMinutes(ctx);
    const allOut = bufferMinutes({ ...ctx, settings: { ...ctx.settings, drive: "all_out" } });
    expect(steady.free).toBeGreaterThan(0);
    expect(steady.buffer).toBeGreaterThan(allOut.buffer);
    expect(bufferMinutes(ctx, { fromNow: "20:00" }).free).toBeLessThan(steady.free);
    const p = buildPrompt({ ...ctx, settings: { ...ctx.settings, drive: "ambitious" } });
    expect(p.system).toContain("Drive level: Ambitious. Keep about 12%");
    expect(p.user).toMatch(/Keep about \d+ min of it as buffer/);
  });
});

const blk = (start: string, title: string, over: Partial<Block> = {}): Block => ({
  start,
  end: `${String(Number(start.slice(0, 2)) + 1).padStart(2, "0")}${start.slice(2)}`,
  title,
  area: "personal",
  kind: "task",
  taskId: null,
  reason: "",
  ...over,
});
const plan = (blocks: Block[]): Plan => ({
  headline: "",
  top3: [],
  blocks,
  headsUp: [],
  learned: [],
  reading: null,
});

describe("suggestRules", () => {
  const places = [{ id: "k", name: "Foodway Elm", kind: "store", tags: [] }];
  const tasks = [{ id: "t", title: "Get gas", area: "personal", placeId: "k" }];

  it("suggests a place rule from a failed stop, a skip pattern, and a replan pattern", () => {
    const days: DayRecord[] = [
      {
        date: "2026-10-08",
        plan: plan([blk("17:00", "Get gas", { kind: "errand", taskId: "t" }), blk("07:00", "Gym")]),
        outcomes: {
          "0": { status: "didnt_work", reason: "No fuel pumps here." },
          "1": { status: "skipped", reason: "Too tired" },
        },
      },
      {
        date: "2026-10-07",
        plan: plan([blk("06:30", "Gym")]),
        outcomes: { "0": { status: "skipped", reason: "Too tired" } },
      },
    ];
    const out = suggestRules({
      days,
      places,
      tasks,
      replanNotes: [
        { date: "2026-10-08", note: "lab always runs long on Thursdays" },
        { date: "2026-10-08", note: "felt sick" },
      ],
      edits: [],
      known: [],
    });
    expect(out).toEqual([
      { text: "Foodway Elm: No fuel pumps here.", source: "didnt_work" },
      {
        text: `Do not schedule "Gym" in the morning; it was skipped there 2 times recently (usually "Too tired").`,
        source: "skip",
      },
      { text: "Lab always runs long on Thursdays.", source: "replan" },
    ]);
  });

  it("uses didn't-work notes kept after a replan, skips known text, and learns from big edits", () => {
    const days: DayRecord[] = [
      {
        date: "2026-10-08",
        plan: plan([]),
        didntWork: [
          {
            start: "17:00",
            end: "17:10",
            title: "Get gas",
            area: "personal",
            kind: "errand",
            taskId: "t",
            note: "no fuel pumps",
          },
        ],
      },
    ];
    expect(
      suggestRules({
        days,
        places,
        tasks,
        replanNotes: [],
        edits: [
          { title: "Lakeside", field: "durationMin", from: 120, to: 240 },
          { title: "Call", field: "estimateMin", from: 30, to: 35 },
        ],
        known: ["foodway elm: no fuel pumps."],
      }),
    ).toEqual([{ text: `"Lakeside" takes about 240 minutes.`, source: "edit" }]);
  });
});
