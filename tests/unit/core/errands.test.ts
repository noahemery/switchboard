import { describe, expect, it } from "vitest";
import fx from "@fixtures/errands/precheck.json";
import calendar from "@fixtures/calendar/precheck-day.json";
import dayPlan from "@fixtures/plans/precheck-day.json";
import replanPlan from "@fixtures/plans/precheck-replan.json";
import { hoursText, isOpenFor, orderStops, type Stop } from "@/core/errands";
import { buildPrompt, errandStops, failedPlaces } from "@/core/prompt";
import { mergeReplan } from "@/core/replan";
import { localToInstant } from "@/core/time";
import type { DirectorContext, Place, Settings } from "@/core/types";
import { validatePlan } from "@/core/validate";

const [HOME, UPS, STAPLES, ELM, OAKWOOD] = fx.places.map((p) => p.id);
const places = fx.places as Place[];
const travel = fx.travel.map(([from, to, minutes]) => ({
  from: from as string,
  to: to as string,
  minutes: minutes as number,
}));

function ctx(over: Partial<DirectorContext> = {}): DirectorContext {
  const tz = fx.settings.tz;
  return {
    date: fx.date,
    user: { name: "Sam" },
    settings: fx.settings as Settings,
    events: calendar.events.map((e) => ({
      id: e.id,
      title: e.title,
      start: localToInstant(fx.date, e.start, tz).toISOString(),
      end: localToInstant(fx.date, e.end, tz).toISOString(),
      allDay: false,
    })),
    upcoming: [],
    tasks: fx.tasks.map((t) => ({ ...t, kind: t.kind as "errand" | "work" })),
    resumeNotes: [],
    history: [],
    places,
    travel,
    ...over,
  };
}

const stops = (c = ctx()): Stop[] => errandStops(c);

describe("orderStops on the PreCheck day", () => {
  it("routes PreCheck first, then the pharmacy, then the Foodway with fuel pumps", () => {
    const r = orderStops({
      date: fx.date,
      stops: stops(),
      places,
      travel,
      startPlaceId: HOME!,
      startTime: "12:45",
    });
    expect(r.problems).toEqual([]);
    expect(r.legs.map((l) => `${l.title} @ ${l.placeName}`)).toEqual([
      "Get PreCheck @ UPS Store",
      "Pick up prescriptions @ Foodway Elm",
      "Get gas @ Foodway Oakwood",
    ]);
    expect(r.legs[0]).toMatchObject({ travelMin: 6, arrive: "12:51", leave: "13:21" });
  });

  it("after stop one fails, uses the Staples fallback and starts from the failed place", () => {
    const r = orderStops({
      date: fx.date,
      stops: stops(),
      places,
      travel,
      startPlaceId: UPS!,
      startTime: "13:05",
      failed: { [fx.tasks[0]!.id]: [UPS!] },
    });
    expect(r.legs.map((l) => `${l.title} @ ${l.placeName}`)).toEqual([
      "Pick up prescriptions @ Foodway Elm",
      "Get PreCheck @ Staples",
      "Get gas @ Foodway Oakwood",
    ]);
    expect(r.legs[1]?.usedFallback).toBe(true);
  });

  it("waits for opening hours, goes first to a place that closes soon, and flags a closed stop", () => {
    const early = orderStops({
      date: fx.date,
      stops: stops(),
      places,
      travel,
      startPlaceId: HOME!,
      startTime: "07:00",
    });
    // Only the fuel stop is open at 7; the UPS Store and pharmacy open at 9.
    expect(early.legs[0]?.title).toBe("Get gas");
    const late = orderStops({
      date: fx.date,
      stops: stops(),
      places,
      travel,
      startPlaceId: HOME!,
      startTime: "18:30",
    });
    expect(late.legs[0]?.title).toBe("Pick up prescriptions");
    expect(late.problems).toEqual([`"Get PreCheck" does not fit UPS Store's hours today.`]);
  });

  it("keeps dependencies in order even when the dependent stop is closer", () => {
    const s = stops().map((x) =>
      x.title === "Get PreCheck" ? { ...x, dependsOn: fx.tasks[2]!.id } : x,
    );
    const r = orderStops({
      date: fx.date,
      stops: s,
      places,
      travel,
      startPlaceId: HOME!,
      startTime: "12:45",
    });
    const titles = r.legs.map((l) => l.title);
    expect(titles.indexOf("Get gas")).toBeLessThan(titles.indexOf("Get PreCheck"));
  });

  it("reports when every place for a stop has failed", () => {
    const r = orderStops({
      date: fx.date,
      stops: stops(),
      places,
      travel,
      startPlaceId: STAPLES!,
      startTime: "15:00",
      failed: { [fx.tasks[0]!.id]: [UPS!, STAPLES!] },
    });
    expect(r.problems[0]).toContain("every saved place for it has already failed");
    expect(r.legs).toHaveLength(2);
  });

  it("reads opening hours per weekday", () => {
    const ups = places.find((p) => p.id === UPS)!;
    expect(hoursText(ups, fx.date)).toBe("9:00a to 5:00p");
    expect(hoursText(ups, "2026-10-10")).toBe("closed");
    expect(isOpenFor(ups, fx.date, "16:40", "17:10")).toBe(false);
    expect(
      isOpenFor(
        places.find((p) => p.id === HOME),
        fx.date,
        "03:00",
        "04:00",
      ),
    ).toBe(true);
    expect(ELM && OAKWOOD).toBeTruthy();
  });
});

describe("validatePlan errand checks", () => {
  it("accepts the PreCheck day plan", () => {
    const r = validatePlan(dayPlan, ctx());
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(r.plan.blocks.filter((b) => b.kind === "errand").map((b) => b.placeId)).toEqual([
      UPS,
      ELM,
      OAKWOOD,
    ]);
  });

  it("rejects a stop outside its place's hours", () => {
    const bad = structuredClone(dayPlan);
    const rx = bad.blocks.find((b) => b.title === "Pick up prescriptions")!;
    Object.assign(rx, { start: "19:15", end: "19:30" });
    const r = validatePlan(bad, ctx());
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.errors).toContain(
        `"Pick up prescriptions" (19:15-19:30) is at Foodway Elm, which is open 9:00a to 7:00p.`,
      );
  });

  it("rejects a stop scheduled before the task it depends on, or without it", () => {
    const c = ctx({
      tasks: ctx().tasks.map((t) =>
        t.title === "Get PreCheck" ? { ...t, dependsOn: fx.tasks[2]!.id } : t,
      ),
    });
    const r = validatePlan(dayPlan, c);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.errors).toContain(`"Get PreCheck" depends on "Get gas", so it must come after it.`);
    const noGas = structuredClone(dayPlan);
    noGas.blocks = noGas.blocks.filter((b) => b.title !== "Get gas");
    const r2 = validatePlan(noGas, c);
    expect(r2.ok).toBe(false);
  });

  it("drops an unknown place and keeps the block", () => {
    const odd = structuredClone(dayPlan);
    (odd.blocks[6] as Record<string, unknown>).placeId = "nowhere";
    const r = validatePlan(odd, ctx());
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(r.repairs).toContain(`Removed unknown place "nowhere" from "Get PreCheck".`);
  });
});

describe("the PreCheck replan after Didn't Work on stop one", () => {
  const miss = {
    start: "12:55",
    end: "13:25",
    title: "Get PreCheck",
    area: "personal",
    kind: "errand" as const,
    taskId: fx.tasks[0]!.id,
    placeId: UPS!,
    note: "They stopped doing PreCheck enrollment here",
  };
  const after = ctx({ today: { misses: [miss] } });

  it("tells the Director to start at the failed stop and use the fallback", () => {
    expect(failedPlaces(after)).toEqual({ [fx.tasks[0]!.id]: [UPS] });
    const p = buildPrompt(after, { fromNow: "13:05", note: "PreCheck didn't work" }).user;
    expect(p).toContain("Suggested errand route, starting at UPS Store around 1:05p:");
    expect(p).toMatch(/2\) Get PreCheck at Staples .*fallback place/);
    expect(p).toContain("Didn't work so far today:\n- 12:55 Get PreCheck: They stopped doing");
    expect(p).toContain("fallback Staples");
  });

  it("the full-day prompt routes from home in the first gap that fits", () => {
    const p = buildPrompt(ctx()).user;
    expect(p).toContain("Suggested errand route, starting at Home around 12:15p:");
    expect(p).toContain("hours today: 9:00a to 5:00p");
  });

  it("validates the replan and keeps the failed stop on the timeline", () => {
    const first = validatePlan(dayPlan, ctx());
    if (!first.ok) throw new Error("day plan");
    const r = validatePlan(replanPlan, after, { fromNow: "13:05" });
    if (!r.ok) throw new Error(r.errors.join("; "));
    const precheck = first.plan.blocks.findIndex((b) => b.title === "Get PreCheck");
    const merged = mergeReplan(first.plan, r.plan, fx.date, fx.settings.tz, "13:05", precheck);
    const lines = merged.plan.blocks.map((b) => `${b.start}-${b.end} ${b.title}`);
    expect(lines).toContain("12:55-13:05 Get PreCheck");
    expect(merged.plan.blocks.find((b) => b.start === "13:40")).toMatchObject({
      title: "Get PreCheck",
      placeId: STAPLES,
    });
    expect(merged.kept).toBe(precheck + 1);
  });
});

describe("place editing helpers", () => {
  it("parses tags and builds hours from the simple editor", async () => {
    const { buildHours, hoursSummary, parseTags } = await import("@/core/errands");
    expect(parseTags(" pharmacy, Fuel pumps ,fuel pumps,, ")).toEqual(["pharmacy", "Fuel pumps"]);
    const r = buildHours(["mon", "tue", "wed", "thu", "fri"], "09:00", "17:00");
    if (!r.ok) throw new Error(r.error);
    expect(hoursSummary(r.hours)).toBe("Mon to Fri 9:00a to 5:00p");
    const all = buildHours(["sun", "mon", "tue", "wed", "thu", "fri", "sat"], "08:00", "21:00");
    expect(all.ok && hoursSummary(all.hours)).toBe("Every day 8:00a to 9:00p");
    expect(buildHours(["sat", "sun"], "10:00", "16:00").ok).toBe(true);
    expect(buildHours([], "09:00", "17:00")).toEqual({ ok: true, hours: null });
    expect(buildHours(["mon"], "17:00", "09:00").ok).toBe(false);
    expect(hoursSummary(null)).toBe("No hours saved");
  });
});
