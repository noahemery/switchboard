/**
 * Learn as you go: turns recent days, replan notes, and corrected brain dump guesses into rule
 * suggestions (core/rules-learn.ts), shown at Shutdown for one-tap accept or dismiss. An
 * accepted suggestion becomes a standing rule the Director reads.
 */
import { suggestRules, type CaptureEdit, type ReplanNote } from "@/core/rules-learn";
import { addDaysYmd, instantToLocal } from "@/core/time";
import type { Place, YMD } from "@/core/types";
import type { Db } from "@/server/db/client";
import { loadDayRecords } from "@/server/log";
import { listConfirmedSince } from "@/server/repos/captures";
import { getDaysInRange, updateDay } from "@/server/repos/days";
import { listPlaces } from "@/server/repos/places";
import {
  decideSuggestion,
  insertSuggestions,
  listSuggestions,
} from "@/server/repos/rule-suggestions";
import { getSettings, upsertSettings } from "@/server/repos/settings";
import { listAllTasks } from "@/server/repos/tasks";

const WINDOW_DAYS = 14;
const MAX_NOTES = 20;

export interface SuggestionView {
  id: string;
  text: string;
  source: string;
}

/** Saves a replan note in the user's words on that day, for rule learning. */
export async function recordReplanNote(db: Db, userId: string, date: YMD, note: string, now: Date) {
  const n = note.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!n) return;
  await updateDay(db, userId, date, (row) => {
    const list = Array.isArray(row.replanNotes) ? (row.replanNotes as unknown[]) : [];
    return {
      patch: { replanNotes: [...list, { note: n, at: now.toISOString() }].slice(-MAX_NOTES) },
      result: null,
    };
  });
}

/**
 * Finds new suggestions from the last 14 days, saves them as pending, and returns every pending
 * one. Text already in the rules or suggested before (any status) is never suggested again.
 */
export async function refreshSuggestions(
  db: Db,
  userId: string,
  now: Date,
): Promise<SuggestionView[]> {
  const s = await getSettings(db, userId);
  const today = instantToLocal(now, s?.tz ?? "UTC").date;
  const from = addDaysYmd(today, -WINDOW_DAYS);
  const [records, rows, placeRows, taskRows, existing, captures] = await Promise.all([
    loadDayRecords(db, userId, from, today),
    getDaysInRange(db, userId, from, today),
    listPlaces(db, userId),
    listAllTasks(db, userId),
    listSuggestions(db, userId),
    listConfirmedSince(db, userId, new Date(now.getTime() - WINDOW_DAYS * 86400000)),
  ]);
  const replanNotes: ReplanNote[] = rows.flatMap((r) =>
    (Array.isArray(r.replanNotes) ? (r.replanNotes as Array<{ note?: unknown }>) : [])
      .filter((x) => typeof x?.note === "string")
      .map((x) => ({ date: r.date, note: x.note as string })),
  );
  const edits: CaptureEdit[] = captures.flatMap((c) => {
    const e = (c.parsed as { edits?: unknown } | null)?.edits;
    return Array.isArray(e) ? (e as CaptureEdit[]) : [];
  });
  const found = suggestRules({
    days: [...records.values()],
    places: placeRows.map((p): Place => ({ id: p.id, name: p.name, kind: p.kind, tags: p.tags })),
    tasks: taskRows.map((t) => ({
      id: t.id,
      title: t.title,
      area: t.area ?? "",
      placeId: t.placeId,
    })),
    replanNotes,
    edits,
    known: [...(s?.rules ?? []), ...existing.map((x) => x.text)],
  });
  await insertSuggestions(
    db,
    found.map((f) => ({ userId, text: f.text, source: f.source })),
  );
  return (await listSuggestions(db, userId))
    .filter((x) => x.status === "pending")
    .map((x) => ({ id: x.id, text: x.text, source: x.source }));
}

export type DecideResult = { ok: true } | { ok: false; error: string };

/** Accept adds the text to the standing rules; dismiss just hides it for good. */
export async function decideRuleSuggestion(
  db: Db,
  userId: string,
  id: string,
  accept: boolean,
): Promise<DecideResult> {
  const row = await decideSuggestion(db, userId, id, accept ? "accepted" : "dismissed");
  if (!row) return { ok: false, error: "That suggestion was already handled." };
  if (accept) {
    const s = await getSettings(db, userId);
    const rules = s?.rules ?? [];
    if (!rules.includes(row.text))
      await upsertSettings(db, { userId, rules: [...rules, row.text] });
  }
  return { ok: true };
}
