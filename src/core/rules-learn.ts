/**
 * Learn as you go (SPEC.md): candidate standing rules from what happened, for one-tap accept at
 * Shutdown. Sources:
 *  - didnt_work: an errand stop that failed at a saved place ("Foodway Elm: no fuel pumps.")
 *  - skip: the same block skipped 2+ times recently, worded around when it keeps getting skipped
 *  - replan: a replan note that states a pattern ("class always runs long on Tuesdays")
 *  - edit: a brain dump guess the user corrected by a lot (durations and estimates)
 * Pure; the server stores suggestions and never suggests the same text twice.
 */
import { loggedBlocks } from "./history";
import { clockMinutes } from "./time";
import type { DayRecord, Place, Task, YMD } from "./types";

export type SuggestionSource = "didnt_work" | "skip" | "replan" | "edit";

export interface RuleSuggestion {
  text: string;
  source: SuggestionSource;
}

export interface ReplanNote {
  date: YMD;
  note: string;
}

export interface CaptureEdit {
  title: string;
  field: "durationMin" | "estimateMin";
  from: number;
  to: number;
}

export interface LearnInput {
  /** Recent days, any order (today included). */
  days: DayRecord[];
  places: Place[];
  /** Tasks, open or done, to find where a failed stop was. */
  tasks: Task[];
  replanNotes: ReplanNote[];
  edits: CaptureEdit[];
  /** Rules and earlier suggestions (any status), so nothing is suggested twice. */
  known: string[];
}

export const MAX_SUGGESTIONS = 3;
const MIN_SKIPS = 2;
const PATTERN_RE =
  /\b(always|usually|every (day|week|time|morning|afternoon|evening|night)|never|each time|tends? to|on (mon|tues|wednes|thurs|fri|satur|sun)days|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|takes longer|runs? (long|late|over))\b/i;

const clean = (s: string, n = 200) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!\s]+$/, "")
    .slice(0, n);
const sentence = (s: string) => {
  const c = clean(s);
  return c ? `${c[0]!.toUpperCase()}${c.slice(1)}.` : "";
};
const keyOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const bucket = (t: string) => {
  const m = clockMinutes(t);
  return m < 720 ? "morning" : m < 1020 ? "afternoon" : "evening";
};

export function suggestRules(input: LearnInput): RuleSuggestion[] {
  const out: RuleSuggestion[] = [];
  const seen = new Set(input.known.map(keyOf));
  const add = (text: string, source: SuggestionSource) => {
    const k = keyOf(text);
    if (!text || !k || seen.has(k)) return;
    seen.add(k);
    out.push({ text, source });
  };
  const tasks = new Map(input.tasks.map((t) => [t.id, t]));
  const places = new Map(input.places.map((p) => [p.id, p]));
  const days = [...input.days].sort((a, b) => b.date.localeCompare(a.date));

  // 1. Failed errand stops at a saved place. The newest first.
  for (const d of days)
    for (const { block, outcome } of loggedBlocks(d)) {
      if (outcome?.status !== "didnt_work" || !outcome.reason) continue;
      const t = block.taskId ? tasks.get(block.taskId) : undefined;
      // The place in effect: the block's own, else the task's (a fallback if one already failed).
      const place = places.get(block.placeId ?? t?.placeId ?? "");
      if (!place || place.kind === "home") continue;
      add(`${place.name}: ${clean(outcome.reason)}.`, "didnt_work");
    }

  // 2. Blocks skipped again and again, with when and why.
  const skips = new Map<string, { title: string; times: string[]; reasons: string[] }>();
  for (const d of days)
    for (const { block, outcome } of loggedBlocks(d)) {
      if (outcome?.status !== "skipped") continue;
      const k = keyOf(block.title);
      const s = skips.get(k) ?? { title: block.title, times: [], reasons: [] };
      s.times.push(block.start);
      if (outcome.reason) s.reasons.push(outcome.reason);
      skips.set(k, s);
    }
  for (const s of [...skips.values()].sort((a, b) => b.times.length - a.times.length)) {
    if (s.times.length < MIN_SKIPS) continue;
    const buckets = new Set(s.times.map(bucket));
    const counts = s.reasons.reduce<Record<string, number>>(
      (m, r) => ((m[r] = (m[r] ?? 0) + 1), m),
      {},
    );
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    const why = top ? ` (usually "${clean(top, 60)}")` : "";
    add(
      buckets.size === 1
        ? `Do not schedule "${clean(s.title, 80)}" in the ${[...buckets][0]}; it was skipped there ${s.times.length} times recently${why}.`
        : `"${clean(s.title, 80)}" was skipped ${s.times.length} times recently${why}; make it shorter or move it.`,
      "skip",
    );
  }

  // 3. Replan notes that describe a pattern.
  for (const n of [...input.replanNotes].sort((a, b) => b.date.localeCompare(a.date)))
    if (PATTERN_RE.test(n.note)) add(sentence(n.note), "replan");

  // 4. Corrected guesses (25% and 15 minutes off or more).
  for (const e of input.edits) {
    if (Math.abs(e.to - e.from) < 15 || Math.abs(e.to - e.from) < e.from * 0.25) continue;
    add(`"${clean(e.title, 80)}" takes about ${e.to} minutes.`, "edit");
  }
  return out.slice(0, MAX_SUGGESTIONS);
}
