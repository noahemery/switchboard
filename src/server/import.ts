/**
 * v4 import: writes what `parseV4Export` mapped. Merges into what the user already has instead
 * of replacing it: settings from the export win (wake, bed, day end, rules, reading), areas and
 * rules are combined, tasks with a title the user already has are skipped, plans only fill
 * dates with no saved plan, day fields only fill what is empty, resume notes only fill empty
 * notes. Every imported plan passes validatePlan.
 */
import { parseV4Export, validateImportedPlan, type ImportData } from "@/core/import";
import { cleanTimeZone } from "@/core/onboarding";
import type { Area, Task } from "@/core/types";
import type { Db } from "@/server/db/client";
import { updateDay, type DayPatch } from "@/server/repos/days";
import { getLatestPlan, insertNextPlanVersion } from "@/server/repos/plans";
import { listResumeNotes, upsertResumeNote } from "@/server/repos/resume-notes";
import { getSettings, upsertSettings } from "@/server/repos/settings";
import { insertTask, listAllTasks } from "@/server/repos/tasks";

export interface ImportSummary {
  tasks: number;
  skippedTasks: number;
  plans: number;
  skippedPlans: number;
  days: number;
  resumeNotes: number;
  areas: number;
  rules: number;
  /** Plain-language notes about anything that could not be imported. */
  warnings: string[];
}

export type ImportResult = { ok: true; summary: ImportSummary } | { ok: false; error: string };

/** Areas the user has, then the export's areas whose label is new. */
function mergeAreas(current: Area[], incoming: Area[]): Area[] {
  const out = [...current];
  for (const a of incoming) {
    if (out.some((x) => x.label.toLowerCase() === a.label.toLowerCase())) continue;
    let key = a.key;
    let n = 2;
    while (out.some((x) => x.key === key)) key = `${a.key}-${n++}`;
    out.push({ ...a, key });
  }
  return out;
}

/** Imports a parsed export object (already JSON-parsed). */
export async function importV4(
  db: Db,
  userId: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<ImportResult> {
  const parsed = parseV4Export(raw);
  if (!parsed.ok) return parsed;
  const d: ImportData = parsed.data;
  const warnings: string[] = [];

  // Settings.
  const s = await getSettings(db, userId);
  const currentAreas = s?.areas ?? [];
  const areas = mergeAreas(currentAreas, d.areas);
  // Area keys in the export may have been renamed to avoid a clash; map label -> final key.
  const keyFor = new Map<string, string>();
  for (const a of d.areas) {
    const hit = areas.find((x) => x.label.toLowerCase() === a.label.toLowerCase());
    if (hit) keyFor.set(a.key, hit.key);
  }
  const mapArea = (k: string | null) => (k ? (keyFor.get(k) ?? k) : (areas[0]?.key ?? null));
  const rules = [...(s?.rules ?? [])];
  for (const r of d.settings.rules) if (!rules.includes(r)) rules.push(r);
  const tz = cleanTimeZone(d.settings.tz) ?? s?.tz ?? "UTC";
  await upsertSettings(db, {
    userId,
    tz,
    ...(d.settings.wake ? { wake: d.settings.wake } : {}),
    ...(d.settings.bedTarget ? { bedTarget: d.settings.bedTarget } : {}),
    ...(d.settings.dayEnd ? { dayEnd: d.settings.dayEnd } : {}),
    ...(d.settings.drive ? { drive: d.settings.drive } : {}),
    ...(d.settings.reading ? { reading: { ...d.settings.reading } } : {}),
    ...(d.settings.priorities.length && !(s?.priorities ?? []).length
      ? { priorities: d.settings.priorities }
      : {}),
    areas,
    rules,
    // An imported user has a working setup; onboarding stays available from Settings.
    onboardedAt: s?.onboardedAt ?? now,
  });

  // Tasks (ids remapped for plan blocks).
  const existing = await listAllTasks(db, userId);
  const titles = new Set(existing.map((t) => t.title.toLowerCase()));
  const idMap = new Map<string, string>();
  const taskList: Task[] = existing.map((t) => ({ id: t.id, title: t.title, area: t.area ?? "" }));
  let added = 0;
  let skippedTasks = 0;
  for (const t of d.tasks) {
    const key = t.title.toLowerCase();
    if (titles.has(key)) {
      skippedTasks++;
      const same = existing.find((e) => e.title.toLowerCase() === key);
      if (same && t.sourceId) idMap.set(t.sourceId, same.id);
      continue;
    }
    titles.add(key);
    const row = await insertTask(db, {
      userId,
      title: t.title,
      area: mapArea(t.area),
      estimateMin: t.estimateMin,
      due: t.due,
      high: t.high,
      note: t.note,
      kind: t.kind,
      doneAt: t.doneAt ? new Date(t.doneAt) : null,
      ...(t.createdAt ? { createdAt: new Date(t.createdAt) } : {}),
    });
    if (t.sourceId) idMap.set(t.sourceId, row.id);
    taskList.push({ id: row.id, title: row.title, area: row.area ?? "" });
    added++;
  }

  // Resume notes: fill empty ones only.
  const notes = await listResumeNotes(db, userId);
  let noteCount = 0;
  for (const n of d.resumeNotes) {
    const area = mapArea(n.area)!;
    if (notes.some((x) => x.area === area && x.note.trim())) continue;
    await upsertResumeNote(db, { userId, area, note: n.note });
    noteCount++;
  }

  // Plans: only dates without a saved plan, each through validatePlan.
  let planCount = 0;
  let skippedPlans = 0;
  const outcomesByDate = new Map<string, Record<string, unknown>>();
  for (const p of d.plans) {
    if (await getLatestPlan(db, userId, p.date)) {
      skippedPlans++;
      continue;
    }
    const remapped = {
      ...p,
      raw: {
        ...p.raw,
        blocks: (p.raw.blocks as unknown[]).map((b) =>
          b && typeof b === "object" && "area" in b
            ? {
                ...b,
                area:
                  keyFor.get(String((b as { area: unknown }).area)) ??
                  (b as { area: unknown }).area,
              }
            : b,
        ),
      },
    };
    const r = validateImportedPlan(remapped, idMap, { tz, areas, tasks: taskList });
    if (!r.ok) {
      skippedPlans++;
      warnings.push(`The plan for ${p.date} could not be imported: ${r.errors[0] ?? "invalid"}`);
      continue;
    }
    await insertNextPlanVersion(db, { userId, date: p.date, plan: r.plan, model: "v4-import" });
    if (Object.keys(r.outcomes).length) outcomesByDate.set(p.date, r.outcomes);
    planCount++;
  }

  // Days: fill empty fields only. Outcomes come from the imported plan for that date.
  const dates = new Set([...d.days.map((x) => x.date), ...outcomesByDate.keys()]);
  let dayCount = 0;
  for (const date of dates) {
    const day = d.days.find((x) => x.date === date);
    const outcomes = outcomesByDate.get(date);
    const changed = await updateDay(db, userId, date, (row) => {
      const patch: DayPatch & { body?: unknown } = {};
      const fill = <K extends keyof DayPatch>(k: K, v: DayPatch[K] | null | undefined) => {
        if (v === null || v === undefined) return;
        const cur = row[k as keyof typeof row];
        if (cur === null || cur === undefined) patch[k] = v;
      };
      if (day) {
        fill("gate", day.gate);
        fill("energy", day.energy);
        fill("bedtime", day.bedtime);
        fill("reflection", day.reflection);
        fill("notes", day.notes);
        fill("experiment", day.experiment);
        fill("entries", day.entries);
        fill("planNote", day.planNote);
        fill("didntWork", day.didntWork);
        if (day.body && row.body === null) patch.body = day.body;
      }
      if (outcomes && (row.outcomes === null || !Object.keys(row.outcomes as object).length))
        patch.outcomes = outcomes;
      return Object.keys(patch).length
        ? { patch: patch as DayPatch, result: true }
        : { patch: null, result: false };
    });
    if (changed) dayCount++;
  }

  return {
    ok: true,
    summary: {
      tasks: added,
      skippedTasks,
      plans: planCount,
      skippedPlans,
      days: dayCount,
      resumeNotes: noteCount,
      areas: areas.length - currentAreas.length,
      rules: rules.length - (s?.rules ?? []).length,
      warnings: warnings.slice(0, 10),
    },
  };
}

/** Parses the request body as JSON first (the route stays thin). */
export async function importV4Text(
  db: Db,
  userId: string,
  text: string,
  now?: Date,
): Promise<ImportResult> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "That file is not valid JSON. Pick the file from Download All (JSON).",
    };
  }
  return importV4(db, userId, raw, now);
}
