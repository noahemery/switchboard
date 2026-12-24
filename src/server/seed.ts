/**
 * Seeds the demo user ("Demo Student") with settings, tasks, and a resume note from
 * tests/fixtures. Idempotent. Used by `npm run db:seed` and the mock-mode database.
 */
import demoTasks from "@fixtures/tasks/demo-tasks.json";
import demoUser from "@fixtures/demo-user.json";
import type { Db } from "@/server/db/client";
import { insertFood, insertMeal, listFoods } from "@/server/repos/food";
import { upsertResumeNote } from "@/server/repos/resume-notes";
import { upsertSettings } from "@/server/repos/settings";
import { countTasks, insertTasks } from "@/server/repos/tasks";
import { upsertUserByEmail } from "@/server/repos/users";

export async function seedDemoUser(db: Db) {
  const user = await upsertUserByEmail(db, demoUser.user);
  const s = demoUser.settings;
  await upsertSettings(db, {
    userId: user.id,
    tz: s.tz,
    wake: s.wake,
    bedTarget: s.bedTarget,
    dayEnd: s.dayEnd,
    drive: s.drive as "steady" | "ambitious" | "all_out",
    areas: s.areas,
    rules: s.rules,
    priorities: s.priorities,
    reading: s.reading,
    nudges: s.nudges,
    nutrition: s.nutrition,
    onboardedAt: new Date(),
  });

  if ((await countTasks(db, user.id)) === 0) {
    await insertTasks(
      db,
      demoTasks.map((t) => ({
        userId: user.id,
        title: t.title,
        area: t.area,
        estimateMin: t.estimateMin,
        due: t.due,
        high: t.high,
        kind: t.kind as "errand" | "work" | "personal",
      })),
    );
  }

  for (const n of demoUser.resumeNotes) {
    await upsertResumeNote(db, { userId: user.id, area: n.area, note: n.note });
  }
  await seedDemoFoods(db, user.id);
  return user;
}

/**
 * A few made-up foods and a saved meal for the demo user (barcodes match the mock product
 * lookup), so the Food tab has something to tap. Only when the user has no foods yet.
 */
async function seedDemoFoods(db: Db, userId: string) {
  if ((await listFoods(db, userId)).length) return;
  const at = new Date("2026-10-01T12:00:00.000Z");
  const add = (row: Omit<Parameters<typeof insertFood>[1], "userId">) =>
    insertFood(db, { userId, createdAt: at, ...row });
  await add({
    name: "Greek Yogurt, Coconut",
    brand: "Demo Dairy",
    barcode: "0099900001019",
    servingLabel: "1 container (150 g)",
    servingG: "150",
    nutrients: { kcal: 140, protein: 12, carbs: 15, fat: 3 },
    uses: 6,
    lastUsedAt: at,
  });
  const beef = await add({
    name: "Ground Beef 80/20",
    brand: "Demo Market",
    barcode: "0099900001033",
    servingLabel: "4 oz (112 g)",
    servingG: "112",
    nutrients: { kcal: 284, protein: 19, carbs: 0, fat: 22.4 },
    kind: "Ground beef",
    uses: 4,
    lastUsedAt: at,
  });
  const tortilla = await add({
    name: "Flour Tortilla",
    brand: "Demo Bakery",
    barcode: "0099900001040",
    servingLabel: "1 tortilla (71 g)",
    servingG: "71",
    nutrients: { kcal: 210, protein: 6, carbs: 36, fat: 5 },
    uses: 4,
    lastUsedAt: at,
  });
  await add({
    name: "Banana",
    servingLabel: "1 medium",
    nutrients: { kcal: 105, protein: 1.3, carbs: 27, fat: 0.4 },
    uses: 5,
    lastUsedAt: at,
  });
  await insertMeal(db, {
    userId,
    name: "Beef Burrito",
    items: [
      { foodId: beef.id, servings: 1 },
      { foodId: tortilla.id, servings: 1 },
    ],
    uses: 5,
    lastUsedAt: at,
  });
}
