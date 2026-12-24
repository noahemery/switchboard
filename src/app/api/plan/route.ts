import { z } from "zod";
import { DATE_RE } from "@/core/time";
import { DirectorError, generatePlan, getPlanForDate } from "@/server/director";
import { getSessionUser } from "@/server/auth";
import { hasDatabase } from "@/server/db/client";

export const dynamic = "force-dynamic";

const dateSchema = z.string().regex(DATE_RE, "date must be yyyy-MM-dd");

const postSchema = z.object({
  date: dateSchema,
  mode: z.enum(["generate", "replan"]),
  note: z.string().trim().max(300).optional(),
});

const STATUS: Record<DirectorError["code"], number> = {
  cap_reached: 429,
  budget_reached: 503,
  planning_failed: 422,
};

const error = (status: number, code: string, message: string, extra: object = {}) =>
  Response.json({ ok: false, error: code, message, ...extra }, { status });

function guard() {
  if (!hasDatabase())
    return error(503, "no_database", "Planning needs a database. Set DATABASE_URL.");
  return null;
}

/** Latest saved plan for ?date=yyyy-MM-dd, or plan: null when there is none. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return error(401, "unauthorized", "Sign in first.");
  const parsed = dateSchema.safeParse(new URL(req.url).searchParams.get("date"));
  if (!parsed.success) return error(400, "bad_request", "Pass ?date=yyyy-MM-dd.");
  const blocked = guard();
  if (blocked) return blocked;
  const saved = await getPlanForDate(user.id, parsed.data);
  return Response.json({
    ok: true,
    date: parsed.data,
    plan: saved?.plan ?? null,
    version: saved?.version ?? null,
    createdAt: saved?.createdAt.toISOString() ?? null,
  });
}

/** Generates a plan, or replans the rest of today from now. Saves it as the next version. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return error(401, "unauthorized", "Sign in first.");
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return error(400, "bad_request", "Send {date, mode: generate|replan, note?}.", {
      issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  const blocked = guard();
  if (blocked) return blocked;
  const { date, mode, note } = parsed.data;
  try {
    const r = await generatePlan(user.id, date, { fromNow: mode === "replan", note });
    return Response.json({
      ok: true,
      date,
      plan: r.plan,
      version: r.version,
      repairs: r.repairs,
      fromNow: r.fromNow ?? null,
    });
  } catch (err) {
    if (err instanceof DirectorError)
      return error(STATUS[err.code], err.code, err.message, { details: err.details });
    throw err;
  }
}
