import { z } from "zod";
import { MAX_CAPTURE_TEXT } from "@/core/capture";
import { getSessionUser } from "@/server/auth";
import { createCapture, defaultCaptureDeps } from "@/server/capture";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { getEnv } from "@/server/env";

export const dynamic = "force-dynamic";

const body = z.object({ text: z.string().max(MAX_CAPTURE_TEXT * 2) });

/**
 * POST /api/capture { text }: parses a brain dump into draft items (tasks, commitments,
 * deadlines) and saves them as a pending capture for the confirm screen.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user)
    return Response.json(
      { ok: false, error: "unauthorized", message: "Sign in first." },
      { status: 401 },
    );
  if (!hasDatabase())
    return Response.json(
      { ok: false, error: "no_database", message: "Brain dumps need a database." },
      { status: 503 },
    );
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json(
      { ok: false, error: "bad_request", message: "Send { text }." },
      { status: 400 },
    );
  const env = getEnv();
  const r = await createCapture(
    defaultCaptureDeps(
      getDb(),
      { dailyCap: env.DAILY_PLAN_CAP, monthlyBudgetUsd: env.MONTHLY_LLM_BUDGET_USD },
      serverNow,
    ),
    user.id,
    parsed.data.text,
  );
  if (!r.ok) return Response.json({ ok: false, error: "empty", message: r.error }, { status: 400 });
  return Response.json({ ok: true, capture: r.capture });
}
