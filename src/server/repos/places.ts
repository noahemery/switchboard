import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { places, travelTimes } from "@/server/db/schema";

export type PlaceRow = typeof places.$inferSelect;
export type PlaceInsert = typeof places.$inferInsert;
export type TravelRow = typeof travelTimes.$inferSelect;

export async function listPlaces(db: Db, userId: string): Promise<PlaceRow[]> {
  return db
    .select()
    .from(places)
    .where(eq(places.userId, userId))
    .orderBy(asc(places.createdAt), asc(places.name));
}

export async function getPlace(db: Db, userId: string, id: string): Promise<PlaceRow | undefined> {
  const rows = await db
    .select()
    .from(places)
    .where(and(eq(places.userId, userId), eq(places.id, id)))
    .limit(1);
  return rows[0];
}

export async function insertPlace(db: Db, row: PlaceInsert): Promise<PlaceRow> {
  const rows = await db.insert(places).values(row).returning();
  return rows[0]!;
}

export async function updatePlace(
  db: Db,
  userId: string,
  id: string,
  patch: Partial<Pick<PlaceInsert, "name" | "kind" | "address" | "tags" | "hours">>,
): Promise<PlaceRow | undefined> {
  const rows = await db
    .update(places)
    .set(patch)
    .where(and(eq(places.userId, userId), eq(places.id, id)))
    .returning();
  return rows[0];
}

export async function deletePlace(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(places)
    .where(and(eq(places.userId, userId), eq(places.id, id)))
    .returning({ id: places.id });
  return rows.length > 0;
}

export async function listTravelTimes(db: Db, userId: string): Promise<TravelRow[]> {
  return db.select().from(travelTimes).where(eq(travelTimes.userId, userId));
}

/**
 * Saves the travel time between two places in both directions (the table is a rough guide,
 * not a map). Replaces what was saved for that pair and mode.
 */
export async function setTravelTime(
  db: Db,
  userId: string,
  a: string,
  b: string,
  minutes: number,
  mode = "drive",
) {
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const)
    await db
      .insert(travelTimes)
      .values({ userId, fromPlace: from, toPlace: to, minutes, mode })
      .onConflictDoUpdate({
        target: [travelTimes.userId, travelTimes.fromPlace, travelTimes.toPlace, travelTimes.mode],
        set: { minutes },
      });
}

/** Removes the saved times between two places (both directions, every mode). */
export async function clearTravelTime(db: Db, userId: string, a: string, b: string) {
  await db
    .delete(travelTimes)
    .where(
      and(
        eq(travelTimes.userId, userId),
        or(
          and(eq(travelTimes.fromPlace, a), eq(travelTimes.toPlace, b)),
          and(eq(travelTimes.fromPlace, b), eq(travelTimes.toPlace, a)),
        ),
      ),
    );
}

/** Deletes every place in `ids` the user owns (their travel times cascade). */
export async function deletePlaces(db: Db, userId: string, ids: string[]) {
  if (!ids.length) return;
  await db.delete(places).where(and(eq(places.userId, userId), inArray(places.id, ids)));
}
