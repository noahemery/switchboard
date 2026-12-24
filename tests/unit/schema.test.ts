import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "@/server/db/schema";

describe("db schema", () => {
  it("defines every table from DESIGN.md", () => {
    const names = Object.values(schema)
      .filter((v) => is(v, PgTable))
      .map((t) => getTableName(t as PgTable))
      .sort();
    expect(names).toEqual(
      [
        "accounts",
        "calendar_cache",
        "captures",
        "days",
        "food_log",
        "food_products",
        "foods",
        "ingest_tokens",
        "invites",
        "llm_usage",
        "meals",
        "places",
        "plans",
        "push_subscriptions",
        "resume_notes",
        "rule_suggestions",
        "sessions",
        "settings",
        "tasks",
        "tick_log",
        "travel_times",
        "users",
        "verification_tokens",
      ].sort(),
    );
  });
});
