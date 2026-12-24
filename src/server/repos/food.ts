import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { foodLog, foodProducts, foods, meals } from "@/server/db/schema";

export type FoodRow = typeof foods.$inferSelect;
export type FoodInsert = typeof foods.$inferInsert;
export type MealRow = typeof meals.$inferSelect;
export type FoodLogRow = typeof foodLog.$inferSelect;
export type FoodLogInsert = typeof foodLog.$inferInsert;

/* ---------- shared product cache ---------- */

export async function getProduct(db: Db, barcode: string) {
  const rows = await db.select().from(foodProducts).where(eq(foodProducts.barcode, barcode));
  return rows[0];
}

export async function saveProduct(db: Db, barcode: string, product: unknown, source: string) {
  await db
    .insert(foodProducts)
    .values({ barcode, product, source })
    .onConflictDoUpdate({
      target: foodProducts.barcode,
      set: { product, source, fetchedAt: new Date() },
    });
}

/* ---------- the user's foods ---------- */

export async function listFoods(db: Db, userId: string): Promise<FoodRow[]> {
  return db.select().from(foods).where(eq(foods.userId, userId)).orderBy(asc(foods.name));
}

/** Row counts that keep one account from growing without bound. */
export async function countFoods(db: Db, userId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(foods)
    .where(eq(foods.userId, userId));
  return r?.n ?? 0;
}

export async function countMeals(db: Db, userId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(meals)
    .where(eq(meals.userId, userId));
  return r?.n ?? 0;
}

export async function countLogOn(db: Db, userId: string, date: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(foodLog)
    .where(and(eq(foodLog.userId, userId), eq(foodLog.date, date)));
  return r?.n ?? 0;
}

export async function getFood(db: Db, userId: string, id: string) {
  const rows = await db
    .select()
    .from(foods)
    .where(and(eq(foods.userId, userId), eq(foods.id, id)));
  return rows[0];
}

export async function getFoodByBarcode(db: Db, userId: string, barcode: string) {
  const rows = await db
    .select()
    .from(foods)
    .where(and(eq(foods.userId, userId), eq(foods.barcode, barcode)));
  return rows[0];
}

export async function insertFood(db: Db, row: FoodInsert): Promise<FoodRow> {
  const rows = await db.insert(foods).values(row).returning();
  return rows[0]!;
}

export async function updateFood(
  db: Db,
  userId: string,
  id: string,
  patch: Partial<Omit<FoodInsert, "id" | "userId">>,
): Promise<FoodRow | undefined> {
  const rows = await db
    .update(foods)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(foods.userId, userId), eq(foods.id, id)))
    .returning();
  return rows[0];
}

export async function deleteFood(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(foods)
    .where(and(eq(foods.userId, userId), eq(foods.id, id)))
    .returning({ id: foods.id });
  return rows.length > 0;
}

/** Counts a use of each food and marks it the current one of its kind. */
export async function touchFoods(db: Db, userId: string, ids: string[], at: Date) {
  if (!ids.length) return;
  await db
    .update(foods)
    .set({ uses: sql`${foods.uses} + 1`, lastUsedAt: at })
    .where(and(eq(foods.userId, userId), inArray(foods.id, ids)));
}

/* ---------- saved meals ---------- */

export async function listMeals(db: Db, userId: string): Promise<MealRow[]> {
  return db.select().from(meals).where(eq(meals.userId, userId)).orderBy(asc(meals.name));
}

export async function getMeal(db: Db, userId: string, id: string) {
  const rows = await db
    .select()
    .from(meals)
    .where(and(eq(meals.userId, userId), eq(meals.id, id)));
  return rows[0];
}

export async function insertMeal(db: Db, row: typeof meals.$inferInsert): Promise<MealRow> {
  const rows = await db.insert(meals).values(row).returning();
  return rows[0]!;
}

export async function deleteMeal(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(meals)
    .where(and(eq(meals.userId, userId), eq(meals.id, id)))
    .returning({ id: meals.id });
  return rows.length > 0;
}

export async function touchMeal(db: Db, userId: string, id: string, at: Date) {
  await db
    .update(meals)
    .set({ uses: sql`${meals.uses} + 1`, lastUsedAt: at })
    .where(and(eq(meals.userId, userId), eq(meals.id, id)));
}

/* ---------- the log ---------- */

export async function listLog(db: Db, userId: string, date: string): Promise<FoodLogRow[]> {
  return db
    .select()
    .from(foodLog)
    .where(and(eq(foodLog.userId, userId), eq(foodLog.date, date)))
    .orderBy(asc(foodLog.time), asc(foodLog.createdAt));
}

/**
 * True when the user logged food for `date` at or after `since` (by when it was logged), so
 * filling in yesterday does not count as today's lunch.
 */
export async function loggedSince(
  db: Db,
  userId: string,
  date: string,
  since: Date,
): Promise<boolean> {
  const rows = await db
    .select({ id: foodLog.id })
    .from(foodLog)
    .where(and(eq(foodLog.userId, userId), eq(foodLog.date, date), gte(foodLog.createdAt, since)))
    .limit(1);
  return rows.length > 0;
}

/** Log rows for dates in [from, to], oldest first. */
export async function listLogRange(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Promise<FoodLogRow[]> {
  return db
    .select()
    .from(foodLog)
    .where(and(eq(foodLog.userId, userId), gte(foodLog.date, from), lte(foodLog.date, to)))
    .orderBy(asc(foodLog.date), asc(foodLog.time));
}

export async function listAllLog(db: Db, userId: string): Promise<FoodLogRow[]> {
  return db
    .select()
    .from(foodLog)
    .where(eq(foodLog.userId, userId))
    .orderBy(desc(foodLog.date), asc(foodLog.time));
}

export async function getLogEntry(db: Db, userId: string, id: string) {
  const rows = await db
    .select()
    .from(foodLog)
    .where(and(eq(foodLog.userId, userId), eq(foodLog.id, id)));
  return rows[0];
}

export async function insertLogEntry(db: Db, row: FoodLogInsert): Promise<FoodLogRow> {
  const rows = await db.insert(foodLog).values(row).returning();
  return rows[0]!;
}

export async function updateLogEntry(
  db: Db,
  userId: string,
  id: string,
  patch: Pick<FoodLogInsert, "items" | "totals"> & Partial<Pick<FoodLogInsert, "title" | "time">>,
): Promise<FoodLogRow | undefined> {
  const rows = await db
    .update(foodLog)
    .set(patch)
    .where(and(eq(foodLog.userId, userId), eq(foodLog.id, id)))
    .returning();
  return rows[0];
}

export async function deleteLogEntry(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(foodLog)
    .where(and(eq(foodLog.userId, userId), eq(foodLog.id, id)))
    .returning({ id: foodLog.id });
  return rows.length > 0;
}
