import { describe, expect, it } from "vitest";
import { parseEnv } from "@/server/env";

describe("parseEnv", () => {
  it("works with nothing set and applies defaults", () => {
    const env = parseEnv({});
    expect(env.MOCK_MODE).toBe(false);
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.DIRECTOR_MODEL).toBe("claude-sonnet-5-5");
    expect(env.CHEAP_MODEL).toBe("claude-haiku-4-5-20251001");
    expect(env.MONTHLY_LLM_BUDGET_USD).toBe(20);
    expect(env.DAILY_PLAN_CAP).toBe(8);
    expect(env.ADMIN_EMAILS).toEqual([]);
  });

  it("reads MOCK_MODE=1 and treats blank strings as unset", () => {
    const env = parseEnv({ MOCK_MODE: "1", ANTHROPIC_API_KEY: "  ", DIRECTOR_MODEL: "" });
    expect(env.MOCK_MODE).toBe(true);
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.DIRECTOR_MODEL).toBe("claude-sonnet-5-5");
  });

  it("accepts an ISO MOCK_NOW and rejects junk", () => {
    expect(parseEnv({ MOCK_NOW: "2026-10-06T13:30:00Z" }).MOCK_NOW).toBe("2026-10-06T13:30:00Z");
    expect(parseEnv({ MOCK_NOW: "" }).MOCK_NOW).toBeUndefined();
    expect(() => parseEnv({ MOCK_NOW: "tomorrow" })).toThrow(/MOCK_NOW/);
  });

  it("splits and lowercases ADMIN_EMAILS", () => {
    const env = parseEnv({ ADMIN_EMAILS: " A@Example.com, b@example.com ,," });
    expect(env.ADMIN_EMAILS).toEqual(["a@example.com", "b@example.com"]);
  });

  it("rejects a bad budget", () => {
    expect(() => parseEnv({ MONTHLY_LLM_BUDGET_USD: "lots" })).toThrow(/MONTHLY_LLM_BUDGET_USD/);
    expect(() => parseEnv({ MONTHLY_LLM_BUDGET_USD: "-1" })).toThrow(/MONTHLY_LLM_BUDGET_USD/);
  });

  it("reads and checks DAILY_PLAN_CAP", () => {
    expect(parseEnv({ DAILY_PLAN_CAP: "3" }).DAILY_PLAN_CAP).toBe(3);
    expect(() => parseEnv({ DAILY_PLAN_CAP: "2.5" })).toThrow(/DAILY_PLAN_CAP/);
    expect(() => parseEnv({ DAILY_PLAN_CAP: "-1" })).toThrow(/DAILY_PLAN_CAP/);
  });
});
