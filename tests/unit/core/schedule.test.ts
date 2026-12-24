import { describe, expect, it } from "vitest";
import {
  blockJobs,
  dayJobs,
  dueBlockJobs,
  dueDayJobs,
  dueMealJobs,
  isDue,
  mealJobs,
  mealLoggedSince,
  mealPayload,
  pushPayload,
  pushWire,
  type ScheduleSettings,
} from "@/core/schedule";
import { instantToLocal } from "@/core/time";
import type { Block } from "@/core/types";

const TZ = "America/Chicago";
const base: ScheduleSettings = { tz: TZ, wake: "06:00", bedTarget: "23:00", nudges: true };
const at = (iso: string) => new Date(iso);
const local = (d: Date) => instantToLocal(d, TZ);

const block = (start: string, end: string, title = "Deep Work"): Block => ({
  start,
  end,
  title,
  area: "work",
  kind: "task",
  taskId: null,
  reason: "",
});

/** Runs a 5-minute tick loop and records each (kind, date) the first time it is due. */
function simulate(s: ScheduleSettings, fromIso: string, hours: number) {
  const fired = new Map<string, Date>();
  const start = Date.parse(fromIso);
  for (let t = start; t <= start + hours * 3600_000; t += 5 * 60_000) {
    for (const job of dueDayJobs(new Date(t), s)) {
      const key = `${job.kind}@${job.date}`;
      if (!fired.has(key)) fired.set(key, new Date(t));
    }
  }
  return fired;
}

describe("dayJobs", () => {
  it("puts plan at wake minus 15, wake at wake, shutdown at bed target minus 60", () => {
    const [plan, wake, shutdown] = dayJobs("2026-10-06", base);
    expect(local(plan!.dueAt)).toEqual({ date: "2026-10-06", time: "05:45" });
    expect(local(wake!.dueAt)).toEqual({ date: "2026-10-06", time: "06:00" });
    expect(local(shutdown!.dueAt)).toEqual({ date: "2026-10-06", time: "22:00" });
    expect([plan!.kind, wake!.kind, shutdown!.kind]).toEqual(["plan", "wake", "shutdown"]);
  });

  it("plans the evening before when wake is just after midnight", () => {
    const [plan, wake] = dayJobs("2026-10-06", { ...base, wake: "00:10" });
    expect(local(plan!.dueAt)).toEqual({ date: "2026-10-05", time: "23:55" });
    expect(plan!.date).toBe("2026-10-06");
    expect(local(wake!.dueAt)).toEqual({ date: "2026-10-06", time: "00:10" });
  });

  it("treats a bed target after midnight as the next calendar day", () => {
    const [, , shutdown] = dayJobs("2026-10-06", { ...base, bedTarget: "00:30" });
    expect(local(shutdown!.dueAt)).toEqual({ date: "2026-10-06", time: "23:30" });
    const [, , early] = dayJobs("2026-10-06", { ...base, bedTarget: "01:30" });
    expect(local(early!.dueAt)).toEqual({ date: "2026-10-07", time: "00:30" });
    expect(early!.date).toBe("2026-10-06");
  });
});

describe("isDue and dueDayJobs", () => {
  const [plan] = dayJobs("2026-10-06", base); // 05:45 CDT = 10:45Z

  it("is never due early", () => {
    expect(isDue(plan!, at("2026-10-06T10:44:59Z"))).toBe(false);
    expect(dueDayJobs(at("2026-10-06T10:40:00Z"), base)).toEqual([]);
  });

  it("is due on time and up to 60 minutes late, not later", () => {
    expect(isDue(plan!, at("2026-10-06T10:45:00Z"))).toBe(true);
    expect(isDue(plan!, at("2026-10-06T11:45:00Z"))).toBe(true);
    expect(isDue(plan!, at("2026-10-06T11:45:01Z"))).toBe(false);
  });

  it("returns plan then wake when a late run catches both", () => {
    const due = dueDayJobs(at("2026-10-06T11:05:00Z"), base); // 06:05 local
    expect(due.map((j) => j.kind)).toEqual(["plan", "wake"]);
  });

  it("finds the next day's plan job before local midnight", () => {
    const s = { ...base, wake: "00:10" };
    const due = dueDayJobs(at("2026-10-06T04:57:00Z"), s); // 23:57 on Oct 5
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ kind: "plan", date: "2026-10-06" });
  });

  it("fires each job exactly once a day over two normal days", () => {
    const fired = simulate(base, "2026-10-06T00:00:00Z", 48);
    expect([...fired.keys()].sort()).toEqual([
      "plan@2026-10-06",
      "plan@2026-10-07",
      "shutdown@2026-10-05",
      "shutdown@2026-10-06",
      "wake@2026-10-06",
      "wake@2026-10-07",
    ]);
    expect(local(fired.get("plan@2026-10-07")!).time).toBe("05:45");
  });
});

describe("DST", () => {
  it("handles a wake time skipped by spring forward", () => {
    // 2026-03-08: Chicago clocks jump from 02:00 to 03:00.
    const s = { ...base, wake: "02:30" };
    const fired = simulate(s, "2026-03-07T12:00:00Z", 36);
    expect(fired.has("plan@2026-03-08")).toBe(true);
    expect(fired.has("wake@2026-03-08")).toBe(true);
    const [plan, wake] = dayJobs("2026-03-08", s);
    expect(wake!.dueAt.getTime() - plan!.dueAt.getTime()).toBe(15 * 60_000);
  });

  it("fires once when the wake time happens twice at fall back", () => {
    // 2026-11-01: Chicago clocks go from 02:00 back to 01:00, so 01:30 happens twice.
    const s = { ...base, wake: "01:30" };
    const [, wake] = dayJobs("2026-11-01", s);
    expect(local(wake!.dueAt)).toEqual({ date: "2026-11-01", time: "01:30" });
    const fired = simulate(s, "2026-10-31T12:00:00Z", 36);
    expect([...fired.keys()].filter((k) => k.startsWith("wake@2026-11-01"))).toHaveLength(1);
  });

  it("keeps the shutdown reminder 60 real minutes before bed on a DST day", () => {
    const [, , shutdown] = dayJobs("2026-11-01", base);
    expect(local(shutdown!.dueAt)).toEqual({ date: "2026-11-01", time: "22:00" });
  });
});

describe("block nudges", () => {
  const blocks = [
    block("09:00", "10:30"),
    block("10:30", "11:00", "Email"),
    block("09:00", "09:30"),
  ];

  it("are off when nudges are off", () => {
    expect(blockJobs("2026-10-06", blocks, { ...base, nudges: false })).toEqual([]);
  });

  it("key each block by its start and skip duplicate starts", () => {
    expect(blockJobs("2026-10-06", blocks, base).map((j) => j.kind)).toEqual([
      "block:09:00",
      "block:10:30",
    ]);
  });

  it("are due at the block start and only for a short window", () => {
    const map = new Map([["2026-10-06", blocks]]);
    expect(dueBlockJobs(at("2026-10-06T13:59:00Z"), base, map)).toEqual([]);
    expect(dueBlockJobs(at("2026-10-06T14:00:00Z"), base, map).map((j) => j.kind)).toEqual([
      "block:09:00",
    ]);
    expect(dueBlockJobs(at("2026-10-06T14:10:00Z"), base, map)).toHaveLength(1);
    expect(dueBlockJobs(at("2026-10-06T14:11:00Z"), base, map)).toEqual([]);
  });
});

describe("pushPayload", () => {
  it("writes wake, block, and shutdown notifications", () => {
    const [, wake, shutdown] = dayJobs("2026-10-06", base);
    expect(pushPayload(wake!, base, "A focused Tuesday")).toMatchObject({
      title: "Good Morning",
      body: "Your plan is ready: A focused Tuesday",
      url: "/today",
    });
    expect(pushPayload(wake!, base, null).body).toBe("Open Switchboard to start your day.");
    expect(pushPayload(shutdown!, base)).toMatchObject({
      title: "Time To Shut Down",
      url: "/shutdown",
    });
    expect(pushPayload(shutdown!, base).body).toContain("11:00p");
    const [b] = blockJobs("2026-10-06", [block("13:00", "14:30")], base);
    expect(pushPayload(b!, base)).toMatchObject({
      title: "Deep Work",
      body: "Starting now, 1:00p to 2:30p.",
    });
  });
});

describe("pushWire", () => {
  const p = { title: "Time To Shut Down", body: "Close out today.", url: "/shutdown", tag: "s-1" };

  it("wraps a payload in the Declarative Web Push format with an absolute link", () => {
    const w = pushWire(p, "https://switchboard.example");
    expect(w.web_push).toBe(8030);
    expect(w.notification).toMatchObject({
      title: "Time To Shut Down",
      body: "Close out today.",
      navigate: "https://switchboard.example/shutdown",
      tag: "s-1",
      silent: false,
    });
  });

  it("keeps the flat fields older service workers read", () => {
    expect(pushWire(p, "https://switchboard.example")).toMatchObject(p);
  });

  it("resolves against the origin even with a trailing slash or a path", () => {
    expect(pushWire(p, "https://a.example/").notification.navigate).toBe(
      "https://a.example/shutdown",
    );
    expect(pushWire({ ...p, url: "/today" }, "http://localhost:3000").notification.navigate).toBe(
      "http://localhost:3000/today",
    );
  });
});

describe("meal reminders", () => {
  const meal = (start: string, end: string, title: string): Block => ({
    ...block(start, end, title),
    kind: "meal",
    area: "meal",
  });
  const blocks = [
    block("09:00", "10:00"),
    meal("12:15", "13:00", "Lunch"),
    meal("18:00", "18:45", "Dinner"),
  ];
  const on = { ...base, nudges: false, mealNudges: true };

  it("are off unless turned on, and only for meal blocks", () => {
    expect(mealJobs("2026-10-06", blocks, base)).toEqual([]);
    const jobs = mealJobs("2026-10-06", blocks, on);
    expect(jobs.map((j) => [j.kind, local(j.dueAt).time, j.lateLimitMin])).toEqual([
      ["meal:12:15", "13:00", 45],
      ["meal:18:00", "18:45", 45],
    ]);
  });

  it("are due from the meal's end for 45 minutes", () => {
    const by = new Map([["2026-10-06", blocks]]);
    expect(dueMealJobs(at("2026-10-06T17:59:00Z"), on, by)).toEqual([]);
    expect(dueMealJobs(at("2026-10-06T18:30:00Z"), on, by).map((j) => j.kind)).toEqual([
      "meal:12:15",
    ]);
    expect(dueMealJobs(at("2026-10-06T18:46:00Z"), on, by)).toEqual([]);
  });

  it("count food logged from an hour before the meal, and suggest the usual", () => {
    const [lunch] = mealJobs("2026-10-06", blocks, on);
    expect(local(mealLoggedSince(lunch!, TZ)).time).toBe("11:15");
    expect(mealPayload(lunch!, "Beef Burrito")).toEqual({
      title: "Log Lunch",
      body: "Tap to log it. Around now you usually have Beef Burrito.",
      url: "/food",
      tag: "meal-2026-10-06-12:15",
    });
    expect(mealPayload(lunch!).body).toBe("Tap to log it in a few seconds while you remember.");
  });
});
