/**
 * Seeds the demo user ("Demo Student") with settings, tasks, and a resume note from tests/fixtures.
 * Idempotent: safe to run more than once. Needs DATABASE_URL and a migrated database.
 *
 *   npm run db:migrate && npm run db:seed
 */
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  // Imported after env load so getEnv() sees .env.local.
  const { getDb, closeDb } = await import("@/server/db/client");
  const { seedDemoUser } = await import("@/server/seed");
  const db = getDb();
  try {
    const user = await seedDemoUser(db);
    console.log(`Seeded ${user.name} <${user.email}> (id ${user.id}).`);
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
