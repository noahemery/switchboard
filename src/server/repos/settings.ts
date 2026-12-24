import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { settings } from "@/server/db/schema";

export type SettingsInsert = typeof settings.$inferInsert;

export async function getSettings(db: Db, userId: string) {
  const rows = await db.select().from(settings).where(eq(settings.userId, userId)).limit(1);
  return rows[0];
}

/** Saves which Google calendars feed planning. Creates the settings row if missing. */
export async function setCalendarIds(db: Db, userId: string, calendarIds: string[]) {
  await db
    .insert(settings)
    .values({ userId, calendarIds })
    .onConflictDoUpdate({
      target: settings.userId,
      set: { calendarIds, updatedAt: new Date() },
    });
}

export async function upsertSettings(db: Db, values: SettingsInsert) {
  await db
    .insert(settings)
    .values(values)
    .onConflictDoUpdate({
      target: settings.userId,
      set: { ...values, userId: undefined, updatedAt: new Date() },
    });
}

/** Every user with a settings row: the users the scheduler works for. */
export async function listScheduleSettings(db: Db) {
  return db
    .select({
      userId: settings.userId,
      tz: settings.tz,
      wake: settings.wake,
      bedTarget: settings.bedTarget,
      nudges: settings.nudges,
      mealNudges: settings.mealNudges,
    })
    .from(settings);
}

/** Turns block-start nudges on or off. Creates the settings row if missing. */
export async function setNudges(db: Db, userId: string, nudges: boolean) {
  await db
    .insert(settings)
    .values({ userId, nudges })
    .onConflictDoUpdate({ target: settings.userId, set: { nudges, updatedAt: new Date() } });
}

/** Turns meal reminders on or off. Creates the settings row if missing. */
export async function setMealNudges(db: Db, userId: string, mealNudges: boolean) {
  await db
    .insert(settings)
    .values({ userId, mealNudges })
    .onConflictDoUpdate({ target: settings.userId, set: { mealNudges, updatedAt: new Date() } });
}

/** Saves the user's food goals (T13). Creates the settings row if missing. */
export async function setNutrition(db: Db, userId: string, nutrition: unknown) {
  await db
    .insert(settings)
    .values({ userId, nutrition })
    .onConflictDoUpdate({ target: settings.userId, set: { nutrition, updatedAt: new Date() } });
}
