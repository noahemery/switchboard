/**
 * Data export (JSON and CSV in v4's shapes). Loads every row for the user and hands plain data to
 * the pure shapers in src/core/export.ts.
 */
import { buildDaysCsv, buildJsonExport, type ExportInput, type ExportPlanRow } from "@/core/export";
import { instantToLocal } from "@/core/time";
import type { ReadingSetting } from "@/core/types";
import type { Db } from "@/server/db/client";
import { listDays } from "@/server/repos/days";
import { listAllLog, listFoods, listMeals } from "@/server/repos/food";
import { listLatestPlans } from "@/server/repos/plans";
import { listResumeNotes } from "@/server/repos/resume-notes";
import { getSettings } from "@/server/repos/settings";
import { listAllTasks } from "@/server/repos/tasks";
import { getUserById } from "@/server/repos/users";

export async function loadExportInput(db: Db, userId: string): Promise<ExportInput> {
  const [user, s, tasks, notes, plans, days, foods, meals, log] = await Promise.all([
    getUserById(db, userId),
    getSettings(db, userId),
    listAllTasks(db, userId),
    listResumeNotes(db, userId),
    listLatestPlans(db, userId),
    listDays(db, userId),
    listFoods(db, userId),
    listMeals(db, userId),
    listAllLog(db, userId),
  ]);
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  const planRows: ExportPlanRow[] = [...plans.values()].map((p) => ({
    date: p.date,
    version: p.version,
    plan: p.plan,
    model: p.model,
    createdAt: p.createdAt.toISOString(),
  }));
  return {
    user: { name: user?.name ?? null },
    settings: s
      ? {
          tz: s.tz,
          wake: s.wake,
          bedTarget: s.bedTarget,
          dayEnd: s.dayEnd,
          drive: s.drive,
          areas: s.areas,
          rules: s.rules,
          priorities: s.priorities,
          reading: s.reading as unknown as ReadingSetting,
          nudges: s.nudges,
          calendarIds: s.calendarIds,
          nutrition: s.nutrition,
          mealNudges: s.mealNudges,
        }
      : null,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      area: t.area,
      estimateMin: t.estimateMin,
      due: t.due,
      high: t.high,
      note: t.note,
      kind: t.kind,
      doneAt: t.doneAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
    })),
    resumeNotes: notes.map((n) => ({
      area: n.area,
      note: n.note,
      updatedAt: n.updatedAt.toISOString(),
    })),
    plans: planRows,
    days: days.map((d) => ({
      date: d.date,
      gate: d.gate,
      body: d.body,
      outcomes: d.outcomes,
      reflection: d.reflection,
      energy: d.energy,
      bedtime: d.bedtime,
      notes: d.notes,
      experiment: d.experiment,
      entries: d.entries,
      planNote: d.planNote,
      didntWork: d.didntWork,
      training: d.training,
    })),
    food: {
      foods: foods.map((f) => ({
        id: f.id,
        name: f.name,
        brand: f.brand,
        barcode: f.barcode,
        image: f.image,
        servingLabel: f.servingLabel,
        servingG: f.servingG === null ? null : Number(f.servingG),
        nutrients: f.nutrients,
        kind: f.kind,
        uses: f.uses,
        lastUsedAt: iso(f.lastUsedAt),
        createdAt: f.createdAt.toISOString(),
      })),
      meals: meals.map((m) => ({
        id: m.id,
        name: m.name,
        image: m.image,
        items: m.items,
        uses: m.uses,
        lastUsedAt: iso(m.lastUsedAt),
      })),
      log: [...log].reverse().map((e) => ({
        id: e.id,
        date: e.date,
        time: e.time,
        title: e.title,
        items: e.items,
        totals: e.totals,
        source: e.source,
      })),
    },
  };
}

export type ExportFormat = "json" | "csv";

export interface ExportFile {
  filename: string;
  contentType: string;
  body: string;
}

/** The download for one format. Filenames match v4 (switchboard-<date>.json, -days-<date>.csv). */
export async function buildExport(
  db: Db,
  userId: string,
  format: ExportFormat,
  now: Date,
): Promise<ExportFile> {
  const input = await loadExportInput(db, userId);
  const tz = input.settings?.tz ?? "UTC";
  const date = instantToLocal(now, tz).date;
  if (format === "csv")
    return {
      filename: `switchboard-days-${date}.csv`,
      contentType: "text/csv; charset=utf-8",
      body: buildDaysCsv(input),
    };
  return {
    filename: `switchboard-${date}.json`,
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify(buildJsonExport(input, now.toISOString()), null, 2),
  };
}
