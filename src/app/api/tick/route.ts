import { handleTickRequest } from "@/server/tick";

export const dynamic = "force-dynamic";

/** Called every 5 minutes by the cron worker with `Authorization: Bearer ${CRON_SECRET}`. */
export function POST(req: Request) {
  return handleTickRequest(req);
}
