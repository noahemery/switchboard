/**
 * Mock mode only (MOCK_MODE=1 with no DATABASE_URL): an in-memory PGlite Postgres for this
 * server process, with the migrations from drizzle/ applied and the demo user seeded. Loaded
 * lazily from src/instrumentation.ts, so production and builds never import PGlite.
 */
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { getEnv } from "@/server/env";
import { seedDemoUser } from "@/server/seed";
import { mockDb, setMockDb, type Db } from "./client";
import * as schema from "./schema";

let starting: Promise<Db> | undefined;

export function startMockDb(): Promise<Db> {
  const env = getEnv();
  if (!env.MOCK_MODE || env.DATABASE_URL)
    throw new Error("The PGlite database is only for MOCK_MODE=1 without DATABASE_URL.");
  const running = mockDb();
  if (running) return Promise.resolve(running);
  starting ??= (async () => {
    const client = new PGlite();
    const pg = drizzle(client, { schema });
    await migrate(pg, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    // Same query builder API as the postgres-js client the app uses.
    const db = pg as unknown as Db;
    await seedDemoUser(db);
    setMockDb(db);
    console.log("Mock mode: started an in-memory PGlite database with the demo user.");
    return db;
  })();
  return starting;
}
