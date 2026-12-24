import { getDb } from "@/server/db/client";
import { serverNow } from "@/server/clock";
import { handleBodyIngest } from "@/server/ingest";

export const dynamic = "force-dynamic";

/**
 * Body data from an iOS Shortcut. Auth: `Authorization: Bearer <token>` or
 * `X-Switchboard-Token`. Body: the v4 string (text/plain), JSON `{ text }`, or a JSON object.
 */
export function POST(req: Request) {
  return handleBodyIngest(req, { getDb, now: serverNow });
}
