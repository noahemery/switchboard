import { describe, expect, it } from "vitest";
import {
  captureArea,
  estimateLabel,
  formatUpdatedAt,
  groupTasksByArea,
  isYmd,
  normalizeResumeNote,
  normalizeTaskInput,
  resolveArea,
  taskMeta,
  TASK_LIMITS,
} from "@/core/tasks";
import type { Area } from "@/core/types";

const areas: Area[] = [
  { key: "school", label: "School" },
  { key: "work", label: "Work" },
];

describe("normalizeTaskInput", () => {
  it("accepts a full task and trims text", () => {
    const r = normalizeTaskInput(
      {
        title: "  Lab   report ",
        area: "work",
        estimateMin: "45",
        due: "2026-10-05",
        high: true,
        note: " cite 3 sources ",
      },
      areas,
    );
    expect(r).toEqual({
      ok: true,
      value: {
        title: "Lab report",
        area: "work",
        estimateMin: 45,
        due: "2026-10-05",
        high: true,
        note: "cite 3 sources",
      },
    });
  });

  it("allows a title-only task (quick capture) with defaults", () => {
    const r = normalizeTaskInput({ title: "Call mom" }, areas);
    expect(r).toEqual({
      ok: true,
      value: {
        title: "Call mom",
        area: "school",
        estimateMin: null,
        due: null,
        high: false,
        note: null,
      },
    });
  });

  it("rejects a blank title", () => {
    expect(normalizeTaskInput({ title: "   " }, areas).ok).toBe(false);
    expect(normalizeTaskInput({}, areas).ok).toBe(false);
  });

  it.each([0, -15, 12.5, "abc", "1e2x", Number.NaN, TASK_LIMITS.estimateMin + 1])(
    "rejects estimate %s",
    (estimateMin) => {
      expect(normalizeTaskInput({ title: "x", estimateMin }, areas).ok).toBe(false);
    },
  );

  it("treats an empty estimate as none", () => {
    const r = normalizeTaskInput({ title: "x", estimateMin: "" }, areas);
    expect(r.ok && r.value.estimateMin).toBe(null);
  });

  it.each(["2026-02-30", "2026-13-01", "10/05/2026", "2026-1-5", "tomorrow"])(
    "rejects due %s",
    (due) => {
      expect(normalizeTaskInput({ title: "x", due }, areas).ok).toBe(false);
    },
  );

  it("accepts a leap day and clears an empty due date", () => {
    expect(normalizeTaskInput({ title: "x", due: "2028-02-29" }, areas).ok).toBe(true);
    const r = normalizeTaskInput({ title: "x", due: "" }, areas);
    expect(r.ok && r.value.due).toBe(null);
  });

  it("falls back to the first area for an unknown area", () => {
    const r = normalizeTaskInput({ title: "x", area: "Robotics Team" }, areas);
    expect(r.ok && r.value.area).toBe("school");
  });

  it("uses a null area when the user has no areas", () => {
    const r = normalizeTaskInput({ title: "x", area: "school" }, []);
    expect(r.ok && r.value.area).toBe(null);
  });

  it("caps title and note length", () => {
    const r = normalizeTaskInput({ title: "a".repeat(300), note: "b".repeat(900) }, areas);
    expect(r.ok && r.value.title.length).toBe(TASK_LIMITS.title);
    expect(r.ok && r.value.note?.length).toBe(TASK_LIMITS.note);
  });

  it("reports every problem at once", () => {
    const r = normalizeTaskInput({ title: "", estimateMin: -1, due: "nope" }, areas);
    expect(r.ok ? [] : r.errors).toHaveLength(3);
  });
});

describe("areas", () => {
  it("resolveArea keeps known keys and falls back otherwise", () => {
    expect(resolveArea("work", areas)).toBe("work");
    expect(resolveArea(" work ", areas)).toBe("work");
    expect(resolveArea("Work", areas)).toBe("school");
    expect(resolveArea(undefined, areas)).toBe("school");
  });

  it("captureArea uses the current filter or the first area", () => {
    expect(captureArea("work", areas)).toBe("work");
    expect(captureArea(null, areas)).toBe("school");
    expect(captureArea(null, [])).toBe(null);
  });
});

describe("display helpers", () => {
  it("isYmd", () => {
    expect(isYmd("2026-10-05")).toBe(true);
    expect(isYmd("2026-04-31")).toBe(false);
    expect(isYmd(20261005)).toBe(false);
  });

  it("taskMeta shows estimate, due label, and overdue", () => {
    expect(taskMeta({ estimateMin: 60, due: "2026-10-01" }, "2026-10-03")).toEqual({
      meta: "60 min, due Oct 1",
      late: true,
    });
    expect(taskMeta({ due: "2026-10-01", done: true }, "2026-10-03").late).toBe(false);
    expect(taskMeta({ due: "2026-10-03" }, "2026-10-03").late).toBe(false);
    expect(taskMeta({}, "2026-10-03")).toEqual({ meta: "", late: false });
  });

  it("estimateLabel", () => {
    expect(estimateLabel(45)).toBe("45 min");
    expect(estimateLabel(90)).toBe("1.5 hr");
  });

  it("groupTasksByArea follows area order, then due date, then high first", () => {
    const g = groupTasksByArea(
      [
        { id: "a", area: "work", due: null, high: false },
        { id: "b", area: "school", due: "2026-10-09", high: false },
        { id: "c", area: "school", due: null, high: true },
        { id: "d", area: "school", due: "2026-10-09", high: true },
        { id: "e", area: null, due: null, high: false },
        { id: "f", area: "gone", due: null, high: false },
      ],
      areas,
    );
    expect(g.map((x) => x.area)).toEqual(["school", "work", "other", "gone"]);
    expect(g[0]!.tasks.map((t) => t.id)).toEqual(["d", "b", "c"]);
  });

  it("normalizeResumeNote trims and caps", () => {
    expect(normalizeResumeNote("  next: q4  ")).toBe("next: q4");
    expect(normalizeResumeNote(undefined)).toBe("");
    expect(normalizeResumeNote("x".repeat(3000))).toHaveLength(TASK_LIMITS.resumeNote);
  });

  it("formatUpdatedAt uses the user's timezone", () => {
    const s = formatUpdatedAt("2026-10-05T03:30:00Z", "America/Chicago");
    expect(s).toMatch(/Sun/);
    expect(s).toMatch(/Oct 4/);
    expect(s).toMatch(/10:30/);
  });
});
