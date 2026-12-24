/**
 * Server functions behind Shutdown (v4 ShutdownView + Reflect): energy, bedtime, reflection,
 * notes, one experiment, a note for tomorrow, and Plan Tomorrow through the Director.
 */
import {
  normalizeShutdown,
  parseReflection,
  questionsToShow,
  reflectionQuestions,
  toDayRecord,
  unloggedBlocks,
  unloggedCount,
  type ShutdownInput,
  type UnloggedBlock,
} from "@/core/log";
import { addDaysYmd, dayLabel } from "@/core/time";
import type { HHMM, Plan, YMD } from "@/core/types";
import type { Db } from "@/server/db/client";
import { DirectorError, generatePlan, type DirectorDeps } from "@/server/director";
import { loadDayRecords, userDay } from "@/server/log";
import { getDay, updateDay } from "@/server/repos/days";
import { getLatestPlan } from "@/server/repos/plans";
import { loadGapQuestion } from "@/server/onboarding";
import { refreshSuggestions, type SuggestionView } from "@/server/learn";
import { loadResumeNotes, type ResumeNoteView } from "@/server/tasks";
import type { GapQuestion } from "@/core/onboarding";

export interface ShutdownData {
  date: YMD;
  tomorrow: YMD;
  tomorrowLabel: string;
  hasPlan: boolean;
  unlogged: number;
  /** Today's task, routine, and errand blocks with no outcome yet, to log in place. */
  unloggedBlocks: UnloggedBlock[];
  energy: number | null;
  bedtime: HHMM;
  /** True when tonight's bedtime was saved (else `bedtime` is the bedtime target). */
  bedtimeSaved: boolean;
  questions: string[];
  answers: Record<string, string>;
  notes: string;
  experiment: string;
  planNote: string;
  resumeNotes: ResumeNoteView[];
  tomorrowPlan: Plan | null;
  /** The one gap-filling question for tonight, if anything useful is missing. */
  gapQuestion: GapQuestion | null;
  /** Rules learned from skips, failed stops, replan notes, and edits, waiting for a tap. */
  suggestions: SuggestionView[];
}

export async function loadShutdown(db: Db, userId: string, now: Date): Promise<ShutdownData> {
  const { wake, bedTarget, local } = await userDay(db, userId, now);
  const date = local.date;
  const tomorrow = addDaysYmd(date, 1);
  const [records, tomorrowRow, tomorrowPlan, resumeNotes, gapQuestion, suggestions] =
    await Promise.all([
      loadDayRecords(db, userId, addDaysYmd(date, -1), date),
      getDay(db, userId, tomorrow),
      getLatestPlan(db, userId, tomorrow),
      loadResumeNotes(db, userId),
      loadGapQuestion(db, userId),
      refreshSuggestions(db, userId, now),
    ]);
  const today = records.get(date) ?? toDayRecord(date, undefined, null);
  const answers = parseReflection(today.reflection);
  return {
    date,
    tomorrow,
    tomorrowLabel: dayLabel(tomorrow),
    hasPlan: !!today.plan,
    unlogged: unloggedCount(today),
    unloggedBlocks: unloggedBlocks(today),
    energy: today.energy ?? null,
    bedtime: today.bedAt ?? bedTarget,
    bedtimeSaved: !!today.bedAt,
    questions: questionsToShow(
      reflectionQuestions(today, records.get(addDaysYmd(date, -1)), wake),
      answers,
    ),
    answers,
    notes: today.notes ?? "",
    experiment: today.experiment ?? "",
    planNote: tomorrowRow?.planNote ?? "",
    resumeNotes,
    tomorrowPlan: tomorrowPlan?.plan ?? null,
    gapQuestion,
    suggestions,
  };
}

export type ShutdownResult = { ok: true } | { ok: false; error: string };

/**
 * Saves the shutdown form: energy, bedtime, reflection, notes, and experiment on today's record,
 * and the note for tomorrow on tomorrow's record (the Director reads it as that day's note).
 */
export async function saveShutdown(
  db: Db,
  userId: string,
  input: ShutdownInput,
  now: Date,
): Promise<ShutdownResult> {
  const { local } = await userDay(db, userId, now);
  await updateDay(db, userId, local.date, (row) => {
    const p = normalizeShutdown(input, parseReflection(row.reflection));
    // Only fields the form sent are written, so a partial save never clears the others.
    const has = (k: keyof ShutdownInput) => input[k] !== undefined;
    return {
      patch: {
        ...(has("energy") ? { energy: p.energy } : {}),
        ...(has("bedtime") ? { bedtime: p.bedtime } : {}),
        ...(has("reflection") ? { reflection: p.reflection } : {}),
        ...(has("notes") ? { notes: p.notes } : {}),
        ...(has("experiment") ? { experiment: p.experiment } : {}),
      },
      result: null,
    };
  });
  if (input.planNote !== undefined) {
    const { planNote } = normalizeShutdown({ planNote: input.planNote }, {});
    await updateDay(db, userId, addDaysYmd(local.date, 1), () => ({
      patch: { planNote },
      result: null,
    }));
  }
  return { ok: true };
}

export type PlanTomorrowResult = { ok: true; version: number } | { ok: false; error: string };

/** Saves the form, then generates tomorrow's plan (cap and budget errors come back as text). */
export async function planTomorrow(
  deps: DirectorDeps,
  userId: string,
  input: ShutdownInput,
): Promise<PlanTomorrowResult> {
  const now = deps.now();
  await saveShutdown(deps.db, userId, input, now);
  const { local } = await userDay(deps.db, userId, now);
  try {
    const r = await generatePlan(userId, addDaysYmd(local.date, 1), {}, deps);
    return { ok: true, version: r.version };
  } catch (err) {
    if (err instanceof DirectorError) return { ok: false, error: err.message };
    console.error("Planning tomorrow failed", err);
    return { ok: false, error: "Planning failed. Try again." };
  }
}
