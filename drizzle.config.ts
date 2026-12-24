import { loadEnvConfig } from "@next/env";
import { defineConfig } from "drizzle-kit";

loadEnvConfig(process.cwd());

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    // Generating migrations needs no database; only migrate and seed connect.
    url: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/switchboard",
  },
  strict: true,
  verbose: true,
});
