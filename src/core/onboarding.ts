/**
 * Five-minute setup: turns whatever the user filled in on the onboarding pages into settings,
 * places, and travel times, with sensible defaults for anything skipped. Also picks the single
 * most useful missing fact to ask about at shutdown (one gap question per day). Pure.
 */
import { clockMinutes, hhmm, isHHMM } from "./time";
import type { Area, DriveLevel, HHMM } from "./types";

/** Area chips offered on the first screen. The user can add custom ones. */
export const PRESET_AREAS: readonly Area[] = [
  { key: "school", label: "School" },
  { key: "work", label: "Work" },
  { key: "clubs", label: "Clubs" },
  { key: "fitness", label: "Fitness" },
  { key: "personal", label: "Personal" },
];

/** Used when the user picks no areas at all. */
export const DEFAULT_AREA_KEYS = ["school", "work", "personal"] as const;

export const PLACE_KINDS = ["home", "campus", "work", "store", "gym", "other"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const DRIVE_OPTIONS: ReadonlyArray<{ value: DriveLevel; label: string; blurb: string }> = [
  { value: "steady", label: "Steady", blurb: "A full day with breathing room between things." },
  { value: "ambitious", label: "Ambitious", blurb: "Most gaps get used, a little slack left." },
  { value: "all_out", label: "All-Out", blurb: "Every gap used. Sleep and meals still protected." },
];

export const ONBOARDING_DEFAULTS = {
  wake: "07:00",
  bedTarget: "23:00",
  dayEnd: "22:30",
  drive: "steady" as DriveLevel,
  tz: "UTC",
} as const;

export const MAX_AREAS = 12;
export const MAX_PLACES = 3;
export const MAX_AREA_LABEL = 40;
export const MAX_PLACE_NAME = 60;
export const MAX_TRAVEL_MIN = 240;
export const MAX_BRAIN_DUMP = 4000;

export interface OnboardingPlaceInput {
  name?: string | null;
  kind?: string | null;
  /** Rough one-way minutes from home. */
  minutesFromHome?: number | string | null;
}

export interface OnboardingInput {
  tz?: string | null;
  calendarIds?: string[] | null;
  wake?: string | null;
  bedTarget?: string | null;
  dayEnd?: string | null;
  /** Area labels, presets and custom, in the order picked. */
  areas?: string[] | null;
  homeName?: string | null;
  places?: OnboardingPlaceInput[] | null;
  drive?: string | null;
  brainDump?: string | null;
}

export interface OnboardingPlace {
  name: string;
  kind: PlaceKind;
  /** null when the user skipped it; the gap question asks later. */
  minutesFromHome: number | null;
}

export interface OnboardingResult {
  settings: {
    tz: string;
    wake: HHMM;
    bedTarget: HHMM;
    dayEnd: HHMM;
    drive: DriveLevel;
    areas: Area[];
    calendarIds: string[];
  };
  home: { name: string; kind: "home" } | null;
  places: OnboardingPlace[];
  brainDump: string | null;
  /** Which fields fell back to a default, for the summary line. */
  defaulted: string[];
}

const oneLine = (v: unknown, n: number) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

/** "Robotics Team" -> "robotics-team"; never empty. */
export function areaKey(label: string): string {
  const k = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 32)
    .replace(/^-+|-+$/g, "");
  return k || "area";
}

/** Areas from labels: presets keep their keys, custom labels get a slug; duplicates dropped. */
export function buildAreas(labels: string[] | null | undefined): Area[] {
  const out: Area[] = [];
  const keys = new Set<string>();
  for (const raw of labels ?? []) {
    const label = oneLine(raw, MAX_AREA_LABEL);
    if (!label) continue;
    const preset = PRESET_AREAS.find((p) => p.label.toLowerCase() === label.toLowerCase());
    let key = preset?.key ?? areaKey(label);
    if (keys.has(key)) {
      if (out.some((a) => a.label.toLowerCase() === label.toLowerCase())) continue;
      let n = 2;
      while (keys.has(`${key}-${n}`)) n++;
      key = `${key}-${n}`;
    }
    keys.add(key);
    out.push({ key, label: preset?.label ?? label });
    if (out.length >= MAX_AREAS) break;
  }
  return out;
}

/** A valid IANA zone, or null. */
export function cleanTimeZone(tz: string | null | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** Whole minutes 1 to MAX_TRAVEL_MIN, or null. */
export function cleanMinutes(v: unknown): number | null {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n)) return null;
  const m = Math.round(n);
  return m >= 1 && m <= MAX_TRAVEL_MIN ? m : null;
}

/**
 * Normalizes the onboarding form. Anything skipped or invalid gets a default: wake 07:00, bed
 * 23:00, day end 30 minutes before bed, Steady drive, three general areas, the primary
 * calendar. A day end after bedtime is moved to bedtime.
 */
export function buildOnboarding(input: OnboardingInput): OnboardingResult {
  const defaulted: string[] = [];
  const pick = (v: string | null | undefined, d: HHMM, name: string): HHMM => {
    if (isHHMM(v)) return v;
    defaulted.push(name);
    return d;
  };
  const tz = cleanTimeZone(input.tz) ?? (defaulted.push("timezone"), ONBOARDING_DEFAULTS.tz);
  const wake = pick(input.wake, ONBOARDING_DEFAULTS.wake, "wake time");
  const bedTarget = pick(input.bedTarget, ONBOARDING_DEFAULTS.bedTarget, "bedtime");
  // Bed targets before noon are after midnight (v4 bedM); day end defaults to 30 min before bed.
  const bedM =
    clockMinutes(bedTarget) < 720 ? clockMinutes(bedTarget) + 1440 : clockMinutes(bedTarget);
  const defaultEnd = hhmm(Math.min(bedM - 30, 1439) % 1440);
  let dayEnd = isHHMM(input.dayEnd) ? input.dayEnd : (defaulted.push("day end"), defaultEnd);
  const endM =
    clockMinutes(dayEnd) < clockMinutes(wake) ? clockMinutes(dayEnd) + 1440 : clockMinutes(dayEnd);
  if (endM > bedM) dayEnd = bedTarget;
  if (clockMinutes(dayEnd) === clockMinutes(wake)) dayEnd = defaultEnd;

  let areas = buildAreas(input.areas);
  if (!areas.length) {
    defaulted.push("areas");
    areas = PRESET_AREAS.filter((a) => (DEFAULT_AREA_KEYS as readonly string[]).includes(a.key));
  }
  const drive = DRIVE_OPTIONS.some((d) => d.value === input.drive)
    ? (input.drive as DriveLevel)
    : (defaulted.push("drive"), ONBOARDING_DEFAULTS.drive);

  const homeName = oneLine(input.homeName, MAX_PLACE_NAME);
  const places: OnboardingPlace[] = [];
  const seen = new Set<string>(homeName ? [homeName.toLowerCase()] : []);
  for (const p of input.places ?? []) {
    const name = oneLine(p.name, MAX_PLACE_NAME);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const kind = (PLACE_KINDS as readonly string[]).includes(String(p.kind))
      ? (p.kind as PlaceKind)
      : "other";
    places.push({
      name,
      kind: kind === "home" ? "other" : kind,
      minutesFromHome: cleanMinutes(p.minutesFromHome),
    });
    if (places.length >= MAX_PLACES) break;
  }
  const calendarIds = [
    ...new Set((input.calendarIds ?? []).filter((c) => typeof c === "string" && c)),
  ];
  if (!calendarIds.length) defaulted.push("calendars");
  const dump = String(input.brainDump ?? "")
    .trim()
    .slice(0, MAX_BRAIN_DUMP);

  return {
    settings: { tz, wake, bedTarget, dayEnd, drive, areas, calendarIds },
    home: homeName || places.length ? { name: homeName || "Home", kind: "home" } : null,
    places,
    brainDump: dump || null,
    defaulted,
  };
}

/* ---------- gap question (one per shutdown) ---------- */

export interface GapPlace {
  id: string;
  name: string;
  kind: string;
}

export interface GapState {
  places: GapPlace[];
  /** Known travel times, either direction counts. */
  travel: Array<{ from: string; to: string }>;
  rules: string[];
  priorities: string[];
  areas: Area[];
  /** Gap ids already asked (answered or skipped). */
  asked: string[];
}

export type GapAnswerKind = "minutes" | "text";

export interface GapQuestion {
  id: string;
  question: string;
  answer: GapAnswerKind;
  placeholder: string;
  /** For travel questions: the two place ids. */
  from?: string;
  to?: string;
}

const mentions = (rules: string[], re: RegExp) => rules.some((r) => re.test(r));
const hasTravel = (s: GapState, a: string, b: string) =>
  s.travel.some((t) => (t.from === a && t.to === b) || (t.from === b && t.to === a));

/**
 * The single most useful missing fact, or null when nothing is missing. Order: where home is,
 * travel time from home to each place, what comes first when the day is full, meal timing,
 * travel between two non-home places, and a workout rule when the user has a Fitness area.
 * Each gap is asked at most once (answered or skipped).
 */
export function pickGapQuestion(s: GapState): GapQuestion | null {
  const asked = new Set(s.asked);
  const out: GapQuestion[] = [];
  const home = s.places.find((p) => p.kind === "home");
  if (!home)
    out.push({
      id: "home",
      question: "Where do you usually start and end your day? A name or rough address is fine.",
      answer: "text",
      placeholder: "e.g. apartment on Woodland Ave",
    });
  for (const p of s.places) {
    if (!home || p.id === home.id || hasTravel(s, home.id, p.id)) continue;
    out.push({
      id: `travel:${home.id}:${p.id}`,
      question: `About how many minutes does it take to get from ${home.name} to ${p.name}?`,
      answer: "minutes",
      placeholder: "Minutes",
      from: home.id,
      to: p.id,
    });
  }
  if (!s.priorities.length && !mentions(s.rules, /priorit|comes? first/i))
    out.push({
      id: "priorities",
      question: "When everything cannot fit in a day, what comes first, second, and third?",
      answer: "text",
      placeholder: "e.g. classes, then work shifts, then clubs",
    });
  if (!mentions(s.rules, /\b(lunch|dinner|breakfast|meal|eat)/i))
    out.push({
      id: "meals",
      question: "When do you usually eat, and is there a meal you tend to skip?",
      answer: "text",
      placeholder: "e.g. lunch around noon, dinner by 7",
    });
  const others = s.places.filter((p) => p.kind !== "home");
  for (let i = 0; i < others.length; i++)
    for (let j = i + 1; j < others.length; j++) {
      const a = others[i]!;
      const b = others[j]!;
      if (hasTravel(s, a.id, b.id)) continue;
      out.push({
        id: `travel:${a.id}:${b.id}`,
        question: `About how many minutes does it take to get from ${a.name} to ${b.name}?`,
        answer: "minutes",
        placeholder: "Minutes",
        from: a.id,
        to: b.id,
      });
    }
  if (
    s.areas.some((a) => a.key === "fitness") &&
    !mentions(s.rules, /\b(gym|workout|work out|run|lift|exercise|practice)/i)
  )
    out.push({
      id: "workout",
      question: "When do you like to work out, how long, and which workouts are okay to skip?",
      answer: "text",
      placeholder: "e.g. gym 6:30 to 7:30 weekdays, Friday is skippable",
    });
  return out.find((q) => !asked.has(q.id)) ?? null;
}

/** The rule saved from a text answer (priorities go to their own setting). */
export function gapAnswerRule(q: GapQuestion, answer: string): string | null {
  const a = oneLine(answer, 300);
  if (!a) return null;
  switch (q.id) {
    case "meals":
      return `Meals: ${a}`;
    case "workout":
      return `Workouts: ${a}`;
    default:
      return null;
  }
}
