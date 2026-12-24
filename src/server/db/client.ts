import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getEnv } from "@/server/env";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;

let db: Db | undefined;
let sqlClient: ReturnType<typeof postgres> | undefined;

/** Where the mock-mode PGlite database lives (see src/server/db/mock-db.ts). */
const MOCK_DB_KEY = "__switchboardMockDb";
type MockGlobal = typeof globalThis & { [MOCK_DB_KEY]?: Db };

/** The in-process database started for MOCK_MODE=1 without DATABASE_URL, if it is running. */
export function mockDb(): Db | undefined {
  return (globalThis as MockGlobal)[MOCK_DB_KEY];
}

export function setMockDb(value: Db | undefined): void {
  (globalThis as MockGlobal)[MOCK_DB_KEY] = value;
}

/** True when getDb() will work: DATABASE_URL is set, or the mock database is running. */
export function hasDatabase(): boolean {
  return Boolean(getEnv().DATABASE_URL) || (getEnv().MOCK_MODE && mockDb() !== undefined);
}

/** Created on first use so builds and tests never need a live database. */
export function getDb(): Db {
  if (db) return db;
  const env = getEnv();
  const url = env.DATABASE_URL;
  if (!url) {
    const mock = env.MOCK_MODE ? mockDb() : undefined;
    if (mock) return mock;
    throw new Error("DATABASE_URL is not set. See .env.example.");
  }
  sqlClient = postgres(url, { max: 5, prepare: false });
  db = drizzle(sqlClient, { schema });
  return db;
}

export async function closeDb(): Promise<void> {
  await sqlClient?.end();
  sqlClient = undefined;
  db = undefined;
}
