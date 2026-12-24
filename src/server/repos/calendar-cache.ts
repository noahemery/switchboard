import { and, eq, inArray } from "drizzle-orm";
import type { CalEvent } from "@/core/types";
import type { Db } from "@/server/db/client";
import { calendarCache } from "@/server/db/schema";

export async function readCalendarCache(db: Db, userId: string, dates: string[]) {
  if (dates.length === 0) return [];
  const rows = await db
    .select()
    .from(calendarCache)
    .where(and(eq(calendarCache.userId, userId), inArray(calendarCache.date, dates)));
  return rows.map((r) => ({
    date: r.date,
    events: r.events as CalEvent[],
    fetchedAt: r.fetchedAt,
  }));
}

export async function writeCalendarCache(
  db: Db,
  userId: string,
  days: Array<{ date: string; events: CalEvent[] }>,
  fetchedAt: Date,
) {
  for (const d of days) {
    await db
      .insert(calendarCache)
      .values({ userId, date: d.date, events: d.events, fetchedAt })
      .onConflictDoUpdate({
        target: [calendarCache.userId, calendarCache.date],
        set: { events: d.events, fetchedAt },
      });
  }
}
