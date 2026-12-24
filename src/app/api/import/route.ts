import { MAX_IMPORT_BYTES } from "@/core/import";
import { getSessionUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { importV4Text } from "@/server/import";

export const dynamic = "force-dynamic";

const error = (status: number, code: string, message: string) =>
  Response.json({ ok: false, error: code, message }, { status });

/** POST /api/import: body is a v4 JSON export (schema 4). Merges it into the signed-in user. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return error(401, "unauthorized", "Sign in first.");
  if (!hasDatabase()) return error(503, "no_database", "Import needs a database.");
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_IMPORT_BYTES) return error(413, "too_large", "That file is over 5 MB.");
  const text = await req.text();
  if (text.length > MAX_IMPORT_BYTES) return error(413, "too_large", "That file is over 5 MB.");
  const r = await importV4Text(getDb(), user.id, text, serverNow());
  if (!r.ok) return error(400, "bad_export", r.error);
  return Response.json({ ok: true, summary: r.summary });
}
