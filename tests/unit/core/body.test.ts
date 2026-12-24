import { describe, expect, it } from "vitest";
import {
  alarmLine,
  bodyKeys,
  bodyKeysSeen,
  bodyLine,
  bodyTextFromInput,
  mergeBody,
  parseBody,
} from "@/core/body";

describe("parseBody", () => {
  it("parses the v4 Shortcut string", () => {
    expect(
      parseBody("sleepmin=412;bed=00:14;wake=06:05;steps=8123;hrv=48;rhr=57;charge=62"),
    ).toEqual({
      sleepMin: 412,
      bed: "00:14",
      wake: "06:05",
      steps: 8123,
      hrv: 48,
      rhr: 57,
      charge: 62,
    });
  });

  it.each([
    ["sleepmin=400", { sleepMin: 400 }],
    ["sleepminutes: 401.4", { sleepMin: 401 }],
    ["sleep=6.5", { sleepMin: 390 }],
    ["sleephours=7", { sleepMin: 420 }],
    ["sleep=415", { sleepMin: 415 }],
    ["bed=23:40", { bed: "23:40" }],
    ["bedtime: 0:14", { bed: "00:14" }],
    ["wake=6:05", { wake: "06:05" }],
    ["woke=06:10", { wake: "06:10" }],
    ["steps=8,123 steps", { steps: 8123 }],
    ["steps: 12,345", { steps: 12345 }],
    ["rhr=57 bpm", { rhr: 57 }],
    ["restinghr=55.6", { rhr: 56 }],
    ["hrv=48 ms", { hrv: 48 }],
    ["charge=62%", { charge: 62 }],
    ["biocharge=140", { charge: 100 }],
    ["charge=-5", { charge: 5 }],
  ])("%s", (input, expected) => {
    expect(parseBody(input)).toEqual(expected);
  });

  it("parses every alarm key", () => {
    expect(
      parseBody("alarm=6:00;up=06:04;mission=push-ups!;reps=20 reps;snoozes=2;missionsec=95"),
    ).toEqual({
      alarm: { rang: "06:00", up: "06:04", mission: "push-ups", reps: 20, snoozes: 2, sec: 95 },
    });
    expect(parseBody("dismissed=6:07")).toEqual({ alarm: { up: "06:07" } });
  });

  it("accepts newlines, colons, mixed case, and ignores unknown keys and junk", () => {
    expect(parseBody("Steps: 8,123\nHRV: 51\nfoo=bar\nRHR=abc")).toEqual({ steps: 8123, hrv: 51 });
    expect(parseBody("")).toEqual({});
    expect(parseBody("no data here")).toEqual({});
  });

  it("skips keys whose value has no time when a time is needed", () => {
    expect(parseBody("bed=late;wake=early")).toEqual({});
  });
});

describe("bodyLine and alarmLine", () => {
  it("formats like v4", () => {
    expect(
      bodyLine({
        sleepMin: 412,
        bed: "00:14",
        wake: "06:05",
        charge: 62,
        rhr: 57,
        hrv: 48,
        steps: 8123,
      }),
    ).toBe(
      "slept 6.9h (12:14a to 6:05a), BioCharge 62, resting HR 57, HRV 48 ms, 8,123 steps in the last day",
    );
    expect(
      alarmLine({ rang: "06:00", up: "06:04", mission: "pushups", reps: 20, snoozes: 1 }),
    ).toBe("alarm rang 6:00a, mission done 6:04a (pushups x20), 1 snooze");
    expect(alarmLine({ snoozes: 0 })).toBe("0 snoozes");
    expect(bodyLine(null)).toBe("");
  });
});

describe("mergeBody", () => {
  it("takes new usable values and keeps saved ones that were not sent", () => {
    const r = mergeBody(
      { sleepMin: 400, wake: "06:00", steps: 5000, alarm: { rang: "06:00" } },
      { steps: 8123, hrv: 48, alarm: { up: "06:04" } },
    );
    expect(r.body).toEqual({
      sleepMin: 400,
      wake: "06:00",
      steps: 8123,
      hrv: 48,
      alarm: { rang: "06:00", up: "06:04" },
    });
    expect(r.stored).toEqual(["steps", "hrv", "alarm.up"]);
  });

  it("never overwrites good values with empty ones", () => {
    const saved = { sleepMin: 412, bed: "00:14", charge: 62, alarm: { mission: "pushups" } };
    const r = mergeBody(saved, {
      sleepMin: Number.NaN,
      bed: "",
      charge: undefined,
      alarm: { mission: " " },
    } as never);
    expect(r.body).toEqual(saved);
    expect(r.stored).toEqual([]);
  });

  it("starts from nothing and keeps unknown saved fields", () => {
    expect(mergeBody(null, { rhr: 57 })).toEqual({ body: { rhr: 57 }, stored: ["rhr"] });
    const extra = { raw: "x", steps: 1 } as never;
    expect(mergeBody(extra, { steps: 2 }).body).toEqual({ raw: "x", steps: 2 });
  });

  it("keeps a zero, which is a real value", () => {
    expect(mergeBody({ alarm: { snoozes: 2 } }, { alarm: { snoozes: 0 } }).body).toEqual({
      alarm: { snoozes: 0 },
    });
  });
});

describe("bodyTextFromInput", () => {
  it("passes the v4 string through", () => {
    expect(bodyTextFromInput(" sleepmin=412;wake=06:05 ")).toBe("sleepmin=412;wake=06:05");
  });

  it("reads JSON {text}, a JSON string, and a JSON object of keys", () => {
    expect(bodyTextFromInput('{"text":"steps=8123"}')).toBe("steps=8123");
    expect(bodyTextFromInput('"hrv=48"')).toBe("hrv=48");
    const text = bodyTextFromInput(
      JSON.stringify({
        sleepMin: 412,
        wake: "06:05",
        steps: "8,123",
        notes: { deep: 1 },
        "bad key": 1,
        alarm: { rang: "06:00", up: "06:04", sec: 95, other: 1 },
      }),
    );
    expect(parseBody(text)).toEqual({
      sleepMin: 412,
      wake: "06:05",
      steps: 8123,
      alarm: { rang: "06:00", up: "06:04", sec: 95 },
    });
  });

  it("does not let a value inject extra keys", () => {
    expect(
      parseBody(bodyTextFromInput('{"mission":"run;steps=99999","hrv":"x rhr: 50","rhr":"bad"}')),
    ).toEqual({ alarm: { mission: "run steps 99999" } });
  });

  it("returns broken JSON as is and ignores arrays", () => {
    expect(bodyTextFromInput("{steps=1")).toBe("{steps=1");
    expect(bodyTextFromInput("[1,2]")).toBe("[1,2]");
    expect(bodyTextFromInput('{"a":[1]}')).toBe("");
  });
});

describe("bodyKeys and bodyKeysSeen", () => {
  it("lists usable keys and seen keys", () => {
    expect(bodyKeys({ steps: 1, bed: "", alarm: { up: "06:00", mission: "" } })).toEqual([
      "steps",
      "alarm.up",
    ]);
    expect(bodyKeys(null)).toEqual([]);
    expect(bodyKeysSeen("Sleep=late;bed:00:14;wake=early")).toEqual(["sleep", "bed", "wake"]);
  });
});
