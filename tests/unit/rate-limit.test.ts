import { describe, expect, it } from "vitest";
import { createLimiter } from "@/server/rate-limit";

describe("createLimiter", () => {
  it("allows max uses per key in the window, then frees them as time passes", () => {
    const l = createLimiter(2, 1000);
    expect(l.take("a", 0)).toBe(true);
    expect(l.take("a", 10)).toBe(true);
    expect(l.take("a", 20)).toBe(false);
    expect(l.take("b", 20)).toBe(true);
    expect(l.take("a", 1001)).toBe(true);
    expect(l.take("a", 1005)).toBe(false);
  });
});
