import { describe, expect, it } from "vitest";
import v4 from "@fixtures/v4/student-export.json";
import { parseV4Export, validateImportedPlan } from "@/core/import";

describe("parseV4Export", () => {
  it("rejects files that are not schema 4 exports", () => {
    expect(parseV4Export(null).ok).toBe(false);
    expect(parseV4Export({ schema: 3 })).toEqual({
      ok: false,
      error: "Only Switchboard v4 exports (schema 4) can be imported.",
    });
  });

  it("maps profile, settings.rules, tasks, plans, days, and resume notes", () => {
    const r = parseV4Export(v4);
    if (!r.ok) throw new Error(r.error);
    const d = r.data;
    expect(d.settings).toMatchObject({
      wake: "06:00",
      bedTarget: "22:30",
      dayEnd: "23:00",
      reading: { kind: "bible", book: "James", lastRef: "James 1:2-4" },
    });
    expect(d.settings.rules).toHaveLength(3);
    // Labels from tasks and resume notes become areas; Inbox does not.
    expect(d.areas.map((a) => a.label)).toEqual(["School", "Acme", "Internships", "Personal"]);
    expect(d.tasks.map((t) => t.title)).toEqual([
      "BIO 210 homework 4",
      "Acme dashboard filters",
      "Call the dentist",
      "Internship application: Northwind",
    ]);
    expect(d.tasks[0]).toMatchObject({
      area: "school",
      estimateMin: 90,
      due: "2026-10-01",
      high: true,
    });
    expect(d.tasks[2]).toMatchObject({ area: null, estimateMin: 15 });
    expect(d.tasks[3]?.doneAt).toBe("2026-09-28T19:00:00.000Z");
    // Empty resume notes are skipped.
    expect(d.resumeNotes.map((n) => n.area)).toEqual(["school", "acme"]);
    expect(d.plans.map((p) => p.date)).toEqual(["2026-09-28", "2026-09-29"]);
    expect(d.plans[0]?.outcomes).toEqual({
      "0": { status: "done" },
      "1": { status: "skipped", reason: "Too tired", at: "2026-09-28T12:00:00.000Z" },
      "3": { status: "partial" },
      "5": { status: "done" },
    });
    const day = d.days.find((x) => x.date === "2026-09-28")!;
    expect(day).toMatchObject({
      bedtime: "23:10",
      energy: 3,
      notes: "Tired after the gym.",
      experiment: "Gym at 7 instead of 6:30.",
      gate: { checks: ["06:04", "06:04"], body: "saved", doneAt: "06:04" },
    });
    expect(day.body).toMatchObject({
      sleepMin: 402,
      charge: 62,
      alarm: { up: "06:04", snoozes: 1 },
    });
    expect(day.body).not.toHaveProperty("raw");
    expect(d.days.find((x) => x.date === "2026-09-29")?.energy).toBe(4);
    // v4 kept the shutdown note on the profile; it becomes that day's note.
    expect(d.days.find((x) => x.date === "2026-09-30")?.planNote).toBe(
      "Career fair at 1, bring resumes.",
    );
  });
});

describe("validateImportedPlan", () => {
  const parsed = parseV4Export(v4);
  if (!parsed.ok) throw new Error("fixture");
  const { areas, plans } = parsed.data;

  it("repairs the plan, remaps task ids, and keeps outcomes on their blocks", () => {
    const ids = new Map([
      ["t1", "11111111-1111-4111-8111-111111111111"],
      ["t2", "22222222-2222-4222-8222-222222222222"],
    ]);
    const tasks = [...ids.values()].map((id) => ({ id, title: "x", area: "school" }));
    const r = validateImportedPlan(plans[0]!, ids, { tz: "America/New_York", areas, tasks });
    if (!r.ok) throw new Error(r.errors.join("; "));
    const titles = r.plan.blocks.map((b) => `${b.start} ${b.title}`);
    expect(titles[0]).toBe("06:00 Wake Up + Daily Verse");
    const hw = r.plan.blocks.findIndex((b) => b.title === "BIO 210 homework 4");
    expect(r.plan.blocks[hw]?.taskId).toBe(ids.get("t1"));
    // The overlapping lunch was moved; outcomes still point at the right blocks.
    expect(r.outcomes[String(hw)]?.status).toBe("partial");
    const acme = r.plan.blocks.findIndex((b) => b.title === "Acme dashboard filters");
    expect(r.outcomes[String(acme)]?.status).toBe("done");
    expect(r.plan.reading?.reference).toBe("James 1:2-4");
  });

  it("drops unknown task ids and fixes unknown kinds", () => {
    const r = validateImportedPlan(plans[1]!, new Map(), { tz: "UTC", areas, tasks: [] });
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(r.plan.blocks[1]).toMatchObject({ title: "Mystery", kind: "task", taskId: null });
    expect(r.outcomes).toEqual({ "0": { status: "done" } });
  });
});
