/**
 * Five-minute onboarding and the shutdown gap question. Saves what `buildOnboarding` cleaned up
 * (settings, home and regular places with travel times from home, an optional first brain
 * dump) and answers the one gap question per shutdown.
 */
import {
  buildOnboarding,
  cleanMinutes,
  gapAnswerRule,
  ONBOARDING_DEFAULTS,
  pickGapQuestion,
  type GapQuestion,
  type OnboardingInput,
} from "@/core/onboarding";
import type { Area, DriveLevel, HHMM } from "@/core/types";
import type { Db } from "@/server/db/client";
import {
  insertPlace,
  listPlaces,
  listTravelTimes,
  setTravelTime,
  updatePlace,
} from "@/server/repos/places";
import { getSettings, upsertSettings } from "@/server/repos/settings";
import { createCapture, type CaptureDeps } from "@/server/capture";

export interface OnboardingView {
  done: boolean;
  tz: string | null;
  wake: HHMM;
  bedTarget: HHMM;
  dayEnd: HHMM;
  drive: DriveLevel;
  areas: Area[];
  calendarIds: string[];
  homeName: string;
  places: Array<{ name: string; kind: string; minutesFromHome: number | null }>;
}

/** Current values for the onboarding form (defaults for a new user). */
export async function loadOnboarding(db: Db, userId: string): Promise<OnboardingView> {
  const [s, placeRows, travel] = await Promise.all([
    getSettings(db, userId),
    listPlaces(db, userId),
    listTravelTimes(db, userId),
  ]);
  const home = placeRows.find((p) => p.kind === "home");
  const minutesFrom = (id: string) =>
    home
      ? (travel.find((t) => t.fromPlace === home.id && t.toPlace === id)?.minutes ?? null)
      : null;
  return {
    done: !!s?.onboardedAt,
    tz: s && s.tz !== "UTC" ? s.tz : null,
    wake: s?.wake ?? ONBOARDING_DEFAULTS.wake,
    bedTarget: s?.bedTarget ?? ONBOARDING_DEFAULTS.bedTarget,
    dayEnd: s?.dayEnd ?? ONBOARDING_DEFAULTS.dayEnd,
    drive: s?.drive ?? ONBOARDING_DEFAULTS.drive,
    areas: s?.areas ?? [],
    calendarIds: s?.calendarIds ?? [],
    homeName: home?.name ?? "",
    places: placeRows
      .filter((p) => p.kind !== "home")
      .slice(0, 3)
      .map((p) => ({ name: p.name, kind: p.kind, minutesFromHome: minutesFrom(p.id) })),
  };
}

/** Whether the user still needs onboarding (no settings row or never finished it). */
export async function needsOnboarding(db: Db, userId: string): Promise<boolean> {
  return !(await getSettings(db, userId))?.onboardedAt;
}

export interface OnboardingSaved {
  defaulted: string[];
  /** The first brain dump, if any; finishOnboarding turns it into a pending capture. */
  brainDump: string | null;
}

/**
 * Saves onboarding settings and places. Rules, priorities, reading, and nudges already saved are kept. Places are
 * matched by name (case-insensitive) so re-running setup updates them instead of adding copies.
 * `knownCalendarIds` filters the picked calendars to ones the user really has.
 */
export async function completeOnboarding(
  db: Db,
  userId: string,
  input: OnboardingInput,
  opts: { now?: Date; knownCalendarIds?: string[] } = {},
): Promise<OnboardingSaved> {
  const r = buildOnboarding(input);
  const known = opts.knownCalendarIds ? new Set(opts.knownCalendarIds) : null;
  const calendarIds = known
    ? r.settings.calendarIds.filter((id) => known.has(id))
    : r.settings.calendarIds;
  const existing = await getSettings(db, userId);
  await upsertSettings(db, {
    userId,
    ...r.settings,
    calendarIds,
    onboardedAt: existing?.onboardedAt ?? opts.now ?? new Date(),
  });

  const rows = await listPlaces(db, userId);
  const byName = (name: string) => rows.find((p) => p.name.toLowerCase() === name.toLowerCase());
  let homeId: string | null = null;
  if (r.home) {
    const current = rows.find((p) => p.kind === "home");
    if (current) {
      if (current.name !== r.home.name)
        await updatePlace(db, userId, current.id, { name: r.home.name });
      homeId = current.id;
    } else {
      homeId = (await insertPlace(db, { userId, name: r.home.name, kind: "home" })).id;
    }
  }
  for (const p of r.places) {
    const found = byName(p.name);
    const id = found
      ? (await updatePlace(db, userId, found.id, { kind: p.kind }))!.id
      : (await insertPlace(db, { userId, name: p.name, kind: p.kind })).id;
    if (homeId && p.minutesFromHome !== null)
      await setTravelTime(db, userId, homeId, id, p.minutesFromHome);
  }

  return { defaulted: r.defaulted, brainDump: r.brainDump };
}

/**
 * Saves onboarding, then reads the optional first brain dump into a pending capture, which
 * Today shows for a quick confirm.
 */
export async function finishOnboarding(
  deps: CaptureDeps,
  userId: string,
  input: OnboardingInput,
  opts: { knownCalendarIds?: string[] } = {},
): Promise<OnboardingSaved & { captureId: string | null }> {
  const saved = await completeOnboarding(deps.db, userId, input, { now: deps.now(), ...opts });
  if (!saved.brainDump) return { ...saved, captureId: null };
  const c = await createCapture(deps, userId, saved.brainDump, "onboarding");
  return { ...saved, captureId: c.ok ? c.capture.id : null };
}

/* ---------- gap question ---------- */

async function gapState(db: Db, userId: string) {
  const [s, placeRows, travel] = await Promise.all([
    getSettings(db, userId),
    listPlaces(db, userId),
    listTravelTimes(db, userId),
  ]);
  return {
    s,
    state: {
      places: placeRows.map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
      travel: travel.map((t) => ({ from: t.fromPlace, to: t.toPlace })),
      rules: s?.rules ?? [],
      priorities: s?.priorities ?? [],
      areas: s?.areas ?? [],
      asked: s?.gapAsked ?? [],
    },
  };
}

/** Tonight's one gap question, or null when nothing useful is missing. */
export async function loadGapQuestion(db: Db, userId: string): Promise<GapQuestion | null> {
  return pickGapQuestion((await gapState(db, userId)).state);
}

export type GapResult = { ok: true } | { ok: false; error: string };

/**
 * Answers (or, with a null answer, skips) the current gap question. Travel answers go to the
 * travel table, home creates the home place, priorities go to settings, other answers become a
 * rule. Either way the question is not asked again.
 */
export async function answerGapQuestion(
  db: Db,
  userId: string,
  id: string,
  answer: string | null,
): Promise<GapResult> {
  const { s, state } = await gapState(db, userId);
  const q = pickGapQuestion(state);
  if (!q || q.id !== id) return { ok: false, error: "That question was already answered." };
  const text = (answer ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  let rules = s?.rules ?? [];
  let priorities = s?.priorities ?? [];
  if (answer !== null) {
    if (q.answer === "minutes") {
      const m = cleanMinutes(answer);
      if (m === null) return { ok: false, error: "Enter minutes as a number from 1 to 240." };
      await setTravelTime(db, userId, q.from!, q.to!, m);
    } else if (!text) {
      return { ok: false, error: "Type an answer, or skip." };
    } else if (q.id === "home") {
      await insertPlace(db, { userId, name: "Home", kind: "home", address: text });
    } else if (q.id === "priorities") {
      priorities = [text];
    } else {
      const rule = gapAnswerRule(q, text);
      if (rule) rules = [...rules, rule];
    }
  }
  await upsertSettings(db, {
    userId,
    rules,
    priorities,
    gapAsked: [...new Set([...(s?.gapAsked ?? []), q.id])],
  });
  return { ok: true };
}
