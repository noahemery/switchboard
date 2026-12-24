import { describe, expect, it } from "vitest";
import { estimateCostUsd, monthBounds, priceFor } from "@/server/usage";

describe("usage pricing", () => {
  it("prices known models and dated ids", () => {
    expect(priceFor("claude-sonnet-5-5")).toEqual({ input: 2, output: 10 });
    expect(priceFor("claude-haiku-4-5-20251001")).toEqual({ input: 1, output: 5 });
    expect(priceFor("mock")).toEqual({ input: 0, output: 0 });
  });

  it("prices unknown models at the highest listed rate", () => {
    expect(priceFor("some-new-model")).toEqual({ input: 4, output: 20 });
  });

  it("estimates cost with cache reads and writes", () => {
    expect(estimateCostUsd("claude-sonnet-5-5", { inputTokens: 3200, outputTokens: 1400 })).toBe(
      0.0204,
    );
    // 1000 plain + 1000 write (1.25x) + 1000 read (0.1x) at $2, no output.
    expect(
      estimateCostUsd("claude-sonnet-5-5", {
        inputTokens: 3000,
        outputTokens: 0,
        cacheWriteTokens: 1000,
        cacheReadTokens: 1000,
      }),
    ).toBe(0.0047);
  });

  it("gives UTC month bounds, including December", () => {
    expect(monthBounds(new Date("2026-10-03T12:00:00Z"))).toEqual({
      from: "2026-10-01",
      to: "2026-11-01",
    });
    expect(monthBounds(new Date("2026-12-31T23:00:00Z"))).toEqual({
      from: "2026-12-01",
      to: "2027-01-01",
    });
  });
});
