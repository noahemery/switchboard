import { z } from "zod";
import { requireUser } from "@/server/auth";
import { serverNow } from "@/server/clock";
import { getDb, hasDatabase } from "@/server/db/client";
import { buildExport } from "@/server/export";

export const dynamic = "force-dynamic";

const query = z.object({ format: z.enum(["json", "csv"]).default("json") });

/** GET /api/export?format=json|csv: downloads the signed-in user's data in v4's shapes. */
export async function GET(req: Request) {
  const user = await requireUser();
  const parsed = query.safeParse({
    format: new URL(req.url).searchParams.get("format") ?? undefined,
  });
  if (!parsed.success)
    return Response.json(
      { ok: false, error: "bad_format", message: "Use format=json or format=csv." },
      { status: 400 },
    );
  if (!hasDatabase())
    return Response.json(
      { ok: false, error: "no_database", message: "Export needs a database." },
      { status: 503 },
    );
  const file = await buildExport(getDb(), user.id, parsed.data.format, serverNow());
  return new Response(file.body, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "cache-control": "no-store",
    },
  });
}
