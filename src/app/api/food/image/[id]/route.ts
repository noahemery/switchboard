import { getSessionUser } from "@/server/auth";
import { getDb, hasDatabase } from "@/server/db/client";
import { getFood } from "@/server/repos/food";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;

/**
 * GET /api/food/image/:id?v=<version>: the photo a user took for one of their foods. Photos are
 * stored as small data: URLs; serving them here keeps page data small and lets the browser
 * cache each one (the `v` query changes when the photo does). Only the owner can load it.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getSessionUser();
  const none = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  if (!user || !UUID.test(id) || !hasDatabase()) return none();
  const food = await getFood(getDb(), user.id, id);
  const m = food?.image ? DATA_URL.exec(food.image) : null;
  if (!m) return none();
  return new Response(Buffer.from(m[2]!, "base64"), {
    headers: {
      "content-type": m[1]!,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
