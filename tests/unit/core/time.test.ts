import { describe, expect, it } from "vitest";
import {
  addDaysYmd,
  dayLabel,
  dayLengthMinutes,
  elapsedMinutes,
  elapsedToClock,
  fmt12,
  instantToLocal,
  isRealLocalTime,
  localToInstant,
  shortDay,
} from "@/core/time";

const CHI = "America/Chicago";

describe("time helpers", () => {
  it("formats like v4", () => {
    expect(fmt12("00:14")).toBe("12:14a");
    expect(fmt12("12:00")).toBe("12:00p");
    expect(fmt12("23:05")).toBe("11:05p");
    expect(fmt12("bad")).toBe("bad");
    expect(dayLabel("2026-10-06")).toBe("Tuesday, Oct 6");
    expect(shortDay("2026-10-06")).toBe("Tue 10/6");
    expect(addDaysYmd("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysYmd("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("converts local times to instants and back", () => {
    expect(localToInstant("2026-10-05", "09:00", CHI).toISOString()).toBe(
      "2026-10-05T14:00:00.000Z",
    );
    expect(localToInstant("2026-12-05", "09:00", CHI).toISOString()).toBe(
      "2026-12-05T15:00:00.000Z",
    );
    expect(instantToLocal("2026-10-05T04:30:00Z", CHI)).toEqual({
      date: "2026-10-04",
      time: "23:30",
    });
  });

  it("knows DST day lengths and skipped times", () => {
    expect(dayLengthMinutes("2026-03-08", CHI)).toBe(1380);
    expect(dayLengthMinutes("2026-11-01", CHI)).toBe(1500);
    expect(dayLengthMinutes("2026-10-05", CHI)).toBe(1440);
    expect(isRealLocalTime("2026-03-08", "02:30", CHI)).toBe(false);
    expect(isRealLocalTime("2026-03-08", "03:00", CHI)).toBe(true);
    expect(isRealLocalTime("2026-03-08", "02:30", "Europe/London")).toBe(true);
    expect(elapsedMinutes("2026-03-08", "03:00", CHI)).toBe(120);
    expect(elapsedMinutes("2026-11-01", "03:00", CHI)).toBe(240);
    expect(elapsedToClock("2026-11-01", 240, CHI)).toBe("03:00");
    expect(elapsedToClock("2026-03-08", 120, CHI)).toBe("03:00");
  });
});
