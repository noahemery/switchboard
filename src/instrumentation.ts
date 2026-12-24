/** Runs once when the Next.js server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const mock = process.env.MOCK_MODE === "1" || process.env.MOCK_MODE === "true";
  if (!mock || process.env.DATABASE_URL?.trim()) return;
  const { startMockDb } = await import("@/server/db/mock-db");
  await startMockDb();
}
