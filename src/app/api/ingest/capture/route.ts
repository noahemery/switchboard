import { getDb, hasDatabase } from "@/server/db/client";
import { serverNow } from "@/server/clock";
import { getEnv } from "@/server/env";
import { defaultCaptureDeps, handleCaptureIngest } from "@/server/capture";

export const dynamic = "force-dynamic";

/**
 * Brain dump from a Siri Shortcut ("Hey Siri, Switchboard"). Same token as body ingest:
 * `Authorization: Bearer <token>` or `X-Switchboard-Token`. Body: plain text or JSON `{ text }`.
 * The capture waits in the pending list until the user confirms it in the app.
 */
export function POST(req: Request) {
  if (!hasDatabase())
    return Response.json(
      { ok: false, error: "no_database", message: "Switchboard is not set up yet." },
      { status: 503 },
    );
  const env = getEnv();
  return handleCaptureIngest(req, {
    getDb,
    captureDeps: (db) =>
      defaultCaptureDeps(
        db,
        { dailyCap: env.DAILY_PLAN_CAP, monthlyBudgetUsd: env.MONTHLY_LLM_BUDGET_USD },
        serverNow,
      ),
  });
}
