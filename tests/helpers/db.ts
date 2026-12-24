/**
 * In-process Postgres (PGlite) with the real migrations from drizzle/ applied.
 * Use for repo and adapter tests; no live database needed.
 */
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "@/server/db/client";
import * as schema from "@/server/db/schema";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

export interface TestDb {
  db: Db;
  close: () => Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const client = new PGlite();
  const pg = drizzle(client, { schema });
  await migrate(pg, { migrationsFolder });
  // Same query builder API as the postgres-js client the app uses.
  return { db: pg as unknown as Db, close: () => client.close() };
}

export async function insertUser(db: Db, email: string, name = "Test User") {
  const rows = await db.insert(schema.users).values({ email, name }).returning();
  return rows[0]!;
}
