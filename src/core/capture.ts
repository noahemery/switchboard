/**
 * Brain dump capture (SPEC.md "Getting Info Out Of Their Head"): free text in, draft items out
 * for a quick confirm. Three kinds:
 *  - task: something to do, with place, estimate, order, depends_on, fallbacks, window
 *  - commitment: time-bound plans ("Lakeside for a couple hours this afternoon"), planned
 *    like calendar events, with an editable guessed duration
 *  - deadline: exams and due dates ("Chem exam Monday night"), which create study blocks
 *    spread across the days before
 * buildCapturePrompt / captureJsonSchema go to the model; parseCapture validates what comes
 * back. heuristicCapture is a rule-based parser for mock mode and for when the model fails. Pure.
 */
import { z } from "zod";
import { addDaysYmd, clockMinutes, hhmm, isHHMM, DATE_RE, dayLabel, localToInstant } from "./time";
import {
  WEEKDAYS,
  type Area,
  type CalEvent,
  type Commitment,
  type HHMM,
  type JsonSchema,
  type Place,
  type PromptPair,
  type YMD,
} from "./types";

export const CAPTURE_KINDS = ["task", "commitment", "deadline"] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

export const MAX_CAPTURE_TEXT = 4000;
export const MAX_CAPTURE_ITEMS = 20;

export interface PlaceRef {
  /** As the user said it. */
  name: string;
  /** Matched saved place, or null when it is new. */
  placeId: string | null;
}

/** One draft item. Fields that do not apply to its kind are null. */
export interface CaptureItem {
  kind: CaptureKind;
  title: string;
  /** Area key. */
  area: string | null;
  /* task */
  estimateMin: number | null;
  place: PlaceRef | null;
  fallbacks: PlaceRef[];
  /** Index of another task item in this capture that must happen first. */
  dependsOn: number | null;
  windowStart: HHMM | null;
  windowEnd: HHMM | null;
  due: YMD | null;
  /* commitment and deadline */
  date: YMD | null;
  start: HHMM | null;
  durationMin: number | null;
  /** True when the duration was a guess (shown as editable). */
  durationGuessed: boolean;
  /* deadline */
  studySessions: number | null;
  studyMinutes: number | null;
}

export interface CaptureContext {
  /** Today in the user's timezone. */
  date: YMD;
  /** Now, "HH:mm". */
  time: HHMM;
  places: Place[];
  areas: Area[];
  /** Open task titles, so the model can avoid duplicates. */
  taskTitles?: string[];
}

export interface CaptureResult {
  items: CaptureItem[];
  warnings: string[];
}

/* ---------- model prompt and schema ---------- */

const nul = <T extends z.ZodType>(t: T) => t.nullable().optional();
const rawItemSchema = z.object({
  kind: z.enum(CAPTURE_KINDS),
  title: z.string().max(200),
  area: nul(z.string().max(60)),
  estimateMin: nul(z.number()),
  place: nul(z.string().max(120)),
  fallbacks: nul(z.array(z.string().max(120)).max(5)),
  dependsOn: nul(z.number().int()),
  windowStart: nul(z.string().max(5)),
  windowEnd: nul(z.string().max(5)),
  due: nul(z.string().max(10)),
  date: nul(z.string().max(10)),
  start: nul(z.string().max(5)),
  durationMin: nul(z.number()),
  durationGuessed: nul(z.boolean()),
  studySessions: nul(z.number().int()),
  studyMinutes: nul(z.number()),
});
export const captureSchema = z.object({ items: z.array(rawItemSchema).max(MAX_CAPTURE_ITEMS) });

export function captureJsonSchema(): JsonSchema {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(captureSchema) as JsonSchema;
  void _ignored;
  return rest;
}

const DUMP_OPEN = "<<<BRAIN DUMP";
const DUMP_CLOSE = "BRAIN DUMP>>>";

export function buildCapturePrompt(text: string, ctx: CaptureContext): PromptPair {
  const system = `You turn a student's brain dump into a short list of items for their day planner. Return JSON only: {"items":[...]}.
Each item has a kind:
- "task": something to do with no fixed time. Fields: title, area, estimateMin, place (a saved place name, or the place as said if new), fallbacks (places to try if the first does not work, in order), dependsOn (index of another item in this list that must happen first, or null), windowStart/windowEnd ("HH:MM" if it must happen in a window), due ("YYYY-MM-DD" or null).
- "commitment": something at a time, like going somewhere for a while or an event tonight. Fields: title, area, date ("YYYY-MM-DD"), start ("HH:MM"), durationMin, durationGuessed (true unless they said how long), place.
- "deadline": an exam, test, quiz, or due date. Fields: title, area, date, start ("HH:MM" or null), durationMin, durationGuessed, studySessions (how many study blocks before it), studyMinutes (total study time).
Rules: keep titles short and in their words. Use the area keys given. Resolve relative days ("tonight", "Monday") against today's date. Morning is about 09:00, afternoon 14:00, evening 18:00, tonight 19:00. "A couple hours" is 120 minutes. Never invent places, times, or deadlines they did not mention. A clause like "if they don't have it, try Staples" adds a fallback to the item before it. Do not repeat open tasks they already have.`;
  const places =
    ctx.places
      .map((p) => `- ${p.name} | ${p.kind}${p.tags.length ? ` | tags: ${p.tags.join(", ")}` : ""}`)
      .join("\n") || "(none)";
  const areas = ctx.areas.map((a) => `${a.key} (${a.label})`).join(", ") || "(none)";
  const user = `Now: ${ctx.date} ${ctx.time} (${dayLabel(ctx.date)})
Area keys: ${areas}
Saved places:
${places}
Open tasks:
${
  (ctx.taskTitles ?? [])
    .slice(0, 60)
    .map((t) => `- ${t}`)
    .join("\n") || "(none)"
}

${DUMP_OPEN}
${text.slice(0, MAX_CAPTURE_TEXT)}
${DUMP_CLOSE}`;
  return { system, user };
}

/** The brain dump text from a capture prompt (the mock LLM reads it back). */
export function dumpFromPrompt(user: string): string {
  const a = user.indexOf(DUMP_OPEN);
  const b = user.lastIndexOf(DUMP_CLOSE);
  return a >= 0 && b > a ? user.slice(a + DUMP_OPEN.length, b).trim() : "";
}

/* ---------- validation ---------- */

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const oneLine = (v: unknown, n: number) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clampInt = (v: unknown, lo: number, hi: number): number | null => {
  const n = num(v);
  return n === null ? null : Math.min(hi, Math.max(lo, Math.round(n)));
};
const ymd = (v: unknown) => (typeof v === "string" && DATE_RE.test(v) ? v : null);
const hm = (v: unknown) => (isHHMM(v) ? v : null);
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "at",
  "with",
  "one",
  "that",
  "has",
  "store",
  "place",
]);

/**
 * The saved place a name refers to: exact name, then a place whose name contains it (or the
 * other way), then the most shared words. Words that match a place's tags ("fuel pumps") break
 * ties, so "a Foodway with fuel pumps" finds the Foodway tagged with fuel.
 */
export function matchPlace(name: string, places: Place[]): string | null {
  const n = norm(name);
  if (!n) return null;
  const exact = places.find((p) => norm(p.name) === n);
  if (exact) return exact.id;
  const words = n.split(" ").filter((w) => !STOP_WORDS.has(w));
  let best: { id: string; score: number } | null = null;
  for (const p of places) {
    const pn = norm(p.name);
    const nameWords = pn.split(" ");
    const tagWords = p.tags.flatMap((t) => norm(t).split(" "));
    const nameHits = words.filter((w) =>
      nameWords.some((x) => x === w || (w.length > 3 && x.startsWith(w))),
    ).length;
    if (!nameHits && !(pn.includes(n) || n.includes(pn))) continue;
    const tagHits = words.filter((w) => tagWords.some((x) => x.startsWith(w.slice(0, 4)))).length;
    const score = nameHits * 10 + tagHits * 3 + (n.includes(pn) ? 5 : 0);
    if (!best || score > best.score) best = { id: p.id, score };
  }
  return best?.id ?? null;
}

const placeRef = (v: unknown, places: Place[]): PlaceRef | null => {
  const name = oneLine(v, 80).replace(/^(a|an|the)\s+/i, "");
  if (!name) return null;
  const placeId = matchPlace(name, places);
  const p = places.find((x) => x.id === placeId);
  return { name: p?.name ?? name, placeId };
};

const areaKeyOf = (v: unknown, areas: Area[]): string | null => {
  const a = oneLine(v, 60).toLowerCase();
  if (!a) return null;
  return areas.find((x) => x.key === a || x.label.toLowerCase() === a)?.key ?? null;
};

/** End of a commitment as clock minutes, kept on the same day. */
const fitDuration = (start: HHMM, minutes: number) =>
  Math.max(5, Math.min(minutes, 24 * 60 - 1 - clockMinutes(start)));

/** Defaults for a deadline's study plan: one hour a session, up to 3 sessions. */
export function defaultStudy(daysBefore: number): { sessions: number; minutes: number } {
  const sessions = Math.max(1, Math.min(3, daysBefore));
  return { sessions, minutes: sessions * 60 };
}

/**
 * Validates model or edited output into clean items. Unknown kinds become tasks, missing
 * durations get guesses, places are matched to saved ones (unknown ones are marked new),
 * dependencies must point at another task item and never form a cycle, a deadline with no
 * date becomes a task, and dates in the past move to today.
 */
export function parseCapture(raw: unknown, ctx: CaptureContext): CaptureResult {
  const warnings: string[] = [];
  const list = isObj(raw) && Array.isArray(raw.items) ? raw.items : Array.isArray(raw) ? raw : null;
  if (!list) return { items: [], warnings: ["Nothing could be read from that."] };
  const items: CaptureItem[] = [];
  for (const r of list.slice(0, MAX_CAPTURE_ITEMS)) {
    if (!isObj(r)) continue;
    const title = oneLine(r.title, 120);
    if (!title) continue;
    let kind: CaptureKind = (CAPTURE_KINDS as readonly string[]).includes(String(r.kind))
      ? (r.kind as CaptureKind)
      : "task";
    let date = ymd(r.date);
    if (date && date < ctx.date) date = ctx.date;
    if (kind === "deadline" && !date) {
      kind = "task";
      warnings.push(`"${title}" has no date, so it was added as a task.`);
    }
    const item: CaptureItem = {
      kind,
      title,
      area: areaKeyOf(r.area, ctx.areas),
      estimateMin: null,
      place: null,
      fallbacks: [],
      dependsOn: null,
      windowStart: null,
      windowEnd: null,
      due: null,
      date: null,
      start: null,
      durationMin: null,
      durationGuessed: false,
      studySessions: null,
      studyMinutes: null,
    };
    if (kind === "task") {
      item.place = placeRef(r.place, ctx.places);
      item.estimateMin = clampInt(r.estimateMin, 5, 600) ?? (item.place ? 20 : 30);
      item.fallbacks = (Array.isArray(r.fallbacks) ? r.fallbacks : [])
        .map((f) => placeRef(f, ctx.places))
        .filter((f): f is PlaceRef => !!f && f.name !== item.place?.name)
        .slice(0, 3);
      item.dependsOn = clampInt(r.dependsOn, -1, 99);
      item.windowStart = hm(r.windowStart);
      item.windowEnd = hm(r.windowEnd);
      if (item.windowStart && item.windowEnd && item.windowEnd <= item.windowStart)
        item.windowEnd = null;
      item.due = ymd(r.due);
    } else {
      item.date = date ?? ctx.date;
      item.start = hm(r.start);
      if (kind === "commitment" && !item.start)
        item.start =
          item.date === ctx.date
            ? hhmm(Math.min(Math.ceil(clockMinutes(ctx.time) / 15) * 15, 23 * 60))
            : "09:00";
      const given = clampInt(r.durationMin, 5, 720);
      item.durationGuessed = given === null || r.durationGuessed === true;
      item.durationMin = given ?? (kind === "deadline" ? 120 : 60);
      if (item.start) item.durationMin = fitDuration(item.start, item.durationMin);
      item.place = placeRef(r.place, ctx.places);
      if (kind === "deadline") {
        const days = daysBetween(ctx.date, item.date);
        const d = defaultStudy(days);
        item.studySessions = clampInt(r.studySessions, 1, 7) ?? d.sessions;
        item.studyMinutes = clampInt(r.studyMinutes, 15, 1200) ?? d.minutes;
      }
    }
    items.push(item);
  }
  // Dependencies: indexes into this list, on another task, with no cycles.
  items.forEach((it, i) => {
    const d = it.dependsOn;
    if (d === null) return;
    if (d < 0 || d >= items.length || d === i || items[d]!.kind !== "task" || it.kind !== "task")
      it.dependsOn = null;
  });
  for (let i = 0; i < items.length; i++) {
    const seen = new Set<number>([i]);
    let j = items[i]!.dependsOn;
    while (j !== null) {
      if (seen.has(j)) {
        items[i]!.dependsOn = null;
        warnings.push(`Removed a circular "after" from "${items[i]!.title}".`);
        break;
      }
      seen.add(j);
      j = items[j]!.dependsOn;
    }
  }
  return { items, warnings };
}

export function daysBetween(a: YMD, b: YMD): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}

/** Places mentioned in the items that are not saved yet (the confirm screen offers a quick add). */
export function newPlaces(items: CaptureItem[]): string[] {
  const out: string[] = [];
  for (const it of items)
    for (const p of [it.place, ...it.fallbacks])
      if (p && !p.placeId && !out.some((x) => x.toLowerCase() === p.name.toLowerCase()))
        out.push(p.name);
  return out;
}

/* ---------- study blocks for deadlines ---------- */

export interface StudySession {
  date: YMD;
  title: string;
  minutes: number;
  /** The last session before the deadline. */
  last: boolean;
}

/**
 * Spreads a deadline's study time across the days before it, evenly from today through the
 * day before (v4: spread prep across the days before an exam, never cram the night before).
 * When the deadline is today, one session today.
 */
export function studySessions(item: CaptureItem, today: YMD): StudySession[] {
  if (item.kind !== "deadline" || !item.date) return [];
  const days = Math.max(0, daysBetween(today, item.date));
  const want = Math.max(1, item.studySessions ?? defaultStudy(days).sessions);
  const total = item.studyMinutes ?? want * 60;
  const available = Math.max(1, days);
  const n = Math.min(want, available);
  const per = Math.max(15, Math.round(total / n / 5) * 5);
  const out: StudySession[] = [];
  for (let i = 0; i < n; i++) {
    const offset = n === 1 ? available - 1 : Math.round((i * (available - 1)) / (n - 1));
    const date = days === 0 ? today : addDaysYmd(today, offset);
    out.push({
      date,
      title: `Study for ${item.title}${n > 1 ? ` (${i + 1} of ${n})` : ""}`,
      minutes: per,
      last: i === n - 1,
    });
  }
  return out;
}

/* ---------- rule-based parser (mock mode and fallback) ---------- */

const TIME_OF_DAY: Array<[RegExp, HHMM]> = [
  [/\b(this )?morning\b/, "09:00"],
  [/\bnoon\b|\blunch ?time\b/, "12:00"],
  [/\b(this )?afternoon\b/, "14:00"],
  [/\b(this )?evening\b/, "18:00"],
  [/\btonight\b|\bnight\b/, "19:00"],
];
const DEADLINE_RE = /\b(exam|test|quiz|midterm|final|essay due|paper due|due|deadline)\b/i;
const FALLBACK_RE =
  /\b(backup|fallback|back ?up|otherwise|if (it|they|that) (does not|doesn't|don't|do not|didn't|did not)|might not have)\b/i;
const LEAD_RE =
  /^(and|then|also|plus|i need to|need to|i have to|have to|gotta|i should|should|i want to|want to|remember to|i'm|i am|we're|we are)\s+/i;

function cap(s: string): string {
  return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** "3pm", "3:30 pm", "15:30" after "at" or alone. */
function clockIn(s: string): HHMM | null {
  const m =
    s.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\b/i) ??
    s.match(/\bat\s+(\d{1,2}):(\d{2})\b/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = (m[3] ?? "").toLowerCase();
  if (ap.startsWith("p") && h < 12) h += 12;
  if (ap.startsWith("a") && h === 12) h = 0;
  if (!ap && h < 7) h += 12;
  return h < 24 && min < 60 ? hhmm(h * 60 + min) : null;
}

function durationIn(s: string): number | null {
  if (/\ba couple( of)? hours\b/.test(s)) return 120;
  if (/\ba few hours\b/.test(s)) return 180;
  if (/\b(an|one) hour\b/.test(s)) return 60;
  if (/\bhalf an hour\b/.test(s)) return 30;
  const h = s.match(/\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|h)\b/);
  if (h) return Math.round(Number(h[1]) * 60);
  const m = s.match(/\b(\d+)\s*(minutes?|mins?|m)\b/);
  return m ? Number(m[1]) : null;
}

function dayIn(s: string, today: YMD): YMD | null {
  if (/\btoday\b|\btonight\b|\bthis (morning|afternoon|evening)\b/.test(s)) return today;
  if (/\btomorrow\b/.test(s)) return addDaysYmd(today, 1);
  const names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const short = WEEKDAYS as readonly string[];
  const m = s.match(
    /\b(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\b/,
  );
  if (!m) return null;
  const word = m[2]!;
  const idx =
    names.findIndex((n) => n === word) >= 0 ? names.indexOf(word) : short.indexOf(word.slice(0, 3));
  const cur = new Date(`${today}T12:00:00Z`).getUTCDay();
  let diff = (idx - cur + 7) % 7;
  if (m[1] && diff === 0) diff = 7;
  return addDaysYmd(today, diff);
}

function guessArea(s: string, areas: Area[]): string | null {
  const has = (k: string) => areas.find((a) => a.key === k)?.key ?? null;
  if (/\b(exam|test|quiz|midterm|final|class|lecture|homework|study|lab|essay|paper|hw)\b/.test(s))
    return has("school") ?? areas[0]?.key ?? null;
  if (/\b(shift|work|meeting|boss|intern)/.test(s)) return has("work") ?? areas[0]?.key ?? null;
  if (/\b(gym|run|workout|lift|practice)\b/.test(s))
    return has("fitness") ?? has("personal") ?? areas[0]?.key ?? null;
  return has("personal") ?? areas[0]?.key ?? null;
}

/** Capitalized words after "at" ("at Foodway", "at a Foodway with fuel pumps"), or a saved place name in the clause. */
function placeIn(clause: string, places: Place[]): { name: string; rest: string } | null {
  const m = clause.match(
    /\s(?:at|from|to)\s+((?:a|an|the)\s+)?([A-Z][\w'&.-]*(?:\s+(?:[A-Z][\w'&.-]*|on|in|with|that has)(?:\s+[a-z]+){0,2})*)/,
  );
  if (m) {
    const name = m[2]!.trim();
    return { name, rest: clause.replace(m[0], "").trim() };
  }
  const lower = clause.toLowerCase();
  const p = places.find((x) => x.kind !== "home" && lower.includes(x.name.toLowerCase()));
  return p ? { name: p.name, rest: clause } : null;
}

/**
 * Rule-based brain dump parser. Splits on sentences, commas, and "then"; a clause with
 * backup/fallback wording adds fallbacks to the item before it; exam or due wording with a day
 * makes a deadline; a time of day or a duration makes a commitment; anything else is a task.
 * Returns raw items in the model's shape (feed them to parseCapture).
 */
export function heuristicCapture(
  text: string,
  ctx: CaptureContext,
): { items: Array<Record<string, unknown>> } {
  const clauses = text
    .replace(/[^\S\n]+/g, " ")
    .split(/[.;!?]+(?:\s|$)|\n+|,\s*(?:and\s+)?(?:then\s+)?|\s+(?:and\s+)?then\s+/i)
    .map((c) =>
      c
        .replace(/^[\s*\-•]+|^\d+[.)]\s+/, "")
        .trim()
        .replace(LEAD_RE, "")
        .trim(),
    )
    .filter((c) => c.length > 1);
  const items: Array<Record<string, unknown>> = [];
  let lastCommitEnd: number | null = null;
  for (const clause of clauses) {
    const lower = clause.toLowerCase();
    const prev = items.at(-1);
    if (FALLBACK_RE.test(lower) && prev?.kind === "task") {
      const names = [...clause.matchAll(/\b([A-Z][\w'&-]+(?:\s+[A-Z][\w'&-]+)*)/g)]
        .map((m) => m[1]!)
        .filter((n) => !/^(If|The|They|It|I|So|Otherwise|Backup)$/.test(n));
      prev.fallbacks = [...((prev.fallbacks as string[]) ?? []), ...names];
      continue;
    }
    const day = dayIn(lower, ctx.date);
    const tod = TIME_OF_DAY.find(([re]) => re.test(lower))?.[1] ?? null;
    const at = clockIn(clause);
    const dur = durationIn(lower);
    const area = guessArea(lower, ctx.areas);
    if (DEADLINE_RE.test(lower) && (day || at || tod)) {
      const title = cap(
        clause
          .replace(
            /\b(on\s+)?(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|tomorrow|today|tonight)\b/gi,
            "",
          )
          .replace(/\b(this\s+)?(morning|afternoon|evening|night)\b/gi, "")
          .replace(/\bat\s+\d{1,2}(:\d{2})?\s*(am|pm)?\b/gi, "")
          .replace(/\s+/g, " ")
          .trim(),
      );
      items.push({
        kind: "deadline",
        title,
        area,
        date: day ?? ctx.date,
        start: at ?? tod,
        durationMin: dur,
        durationGuessed: dur === null,
      });
      continue;
    }
    if (at || tod || dur) {
      let start: HHMM | null = at ?? tod ?? (lastCommitEnd !== null ? hhmm(lastCommitEnd) : null);
      if (
        start &&
        lastCommitEnd !== null &&
        (day ?? ctx.date) === ctx.date &&
        clockMinutes(start) < lastCommitEnd
      )
        start = hhmm(lastCommitEnd);
      const minutes = dur ?? (/\b(game|match|concert|movie|show)\b/.test(lower) ? 180 : 60);
      const title = cap(
        clause
          .replace(
            /\bfor\s+(a couple( of)?|a few|an|one|half an|\d+(\.\d+)?)\s*(hours?|hrs?|minutes?|mins?|h|m)\b/gi,
            "",
          )
          .replace(
            /\b(this\s+)?(morning|afternoon|evening)\b|\btonight\b|\btoday\b|\btomorrow\b/gi,
            "",
          )
          .replace(/\bat\s+\d{1,2}(:\d{2})?\s*(am|pm)?\b/gi, "")
          .replace(/\s+/g, " ")
          .trim(),
      );
      items.push({
        kind: "commitment",
        title,
        area,
        date: day ?? ctx.date,
        start,
        durationMin: minutes,
        durationGuessed: dur === null,
      });
      if (start) lastCommitEnd = clockMinutes(start) + minutes;
      continue;
    }
    const where = placeIn(clause, ctx.places);
    items.push({
      kind: "task",
      title: cap((where?.rest ?? clause).replace(/\s+/g, " ").trim()),
      area,
      place: where?.name ?? null,
      fallbacks: [],
      estimateMin: dur,
      due: day,
    });
  }
  return { items };
}

/* ---------- commitments (days.commitments) ---------- */

/** Commitments from `days.commitments`, keeping only well-formed ones. */
export function parseCommitments(raw: unknown): Commitment[] {
  if (!Array.isArray(raw)) return [];
  const out: Commitment[] = [];
  for (const v of raw) {
    if (!isObj(v) || typeof v.id !== "string" || typeof v.title !== "string" || !v.title) continue;
    const allDay = v.allDay === true || !isHHMM(v.start) || !isHHMM(v.end);
    out.push({
      id: v.id,
      title: v.title.slice(0, 120),
      start: allDay ? null : (v.start as HHMM),
      end: allDay ? null : (v.end as HHMM),
      allDay,
      area: typeof v.area === "string" ? v.area : null,
      placeId: typeof v.placeId === "string" ? v.placeId : null,
    });
  }
  return out;
}

/**
 * A commitment as a calendar event on its date, so the Director and validatePlan treat it as
 * fixed. Ids start with "sb:" so they never clash with Google event ids.
 */
export function commitmentEvent(
  date: YMD,
  c: Commitment,
  tz: string,
  placeName?: string | null,
): CalEvent {
  const start =
    c.allDay || !c.start ? localToInstant(date, "00:00", tz) : localToInstant(date, c.start, tz);
  const end =
    c.allDay || !c.end
      ? localToInstant(addDaysYmd(date, 1), "00:00", tz)
      : localToInstant(date, c.end, tz);
  return {
    id: `sb:${c.id}`,
    title: c.title,
    start: start.toISOString(),
    end: end.toISOString(),
    allDay: c.allDay,
    calendarId: "Switchboard",
    ...(placeName ? { location: placeName } : {}),
  };
}

/* ---------- confirm: items to rows ---------- */

export interface TaskDraft {
  /** Index of the capture item it came from. */
  item: number;
  title: string;
  area: string | null;
  estimateMin: number | null;
  due: YMD | null;
  high: boolean;
  note: string | null;
  kind: "errand" | "work" | "personal";
  placeId: string | null;
  fallbackPlaceIds: string[];
  /** Index into the drafts list. */
  dependsOn: number | null;
  windowStart: HHMM | null;
  windowEnd: HHMM | null;
}

export interface CommitmentDraft {
  date: YMD;
  commitment: Omit<Commitment, "id">;
}

export interface ConfirmPlan {
  tasks: TaskDraft[];
  commitments: CommitmentDraft[];
  /** Guesses the user corrected (feeds rule learning). */
  edits: Array<{ title: string; field: "durationMin" | "estimateMin"; from: number; to: number }>;
  counts: { tasks: number; commitments: number; deadlines: number; studyBlocks: number };
}

/**
 * What confirming writes: tasks (errands when they have a place), commitments as fixed events
 * on their day, and for each deadline its event plus study tasks due on the days before.
 * Places must already be matched (unknown ones added first). `original` is what the parser
 * proposed, to record corrected guesses.
 */
export function confirmPlan(
  items: CaptureItem[],
  today: YMD,
  areas: Area[],
  original: CaptureItem[] = [],
): ConfirmPlan {
  const fallbackArea = areas[0]?.key ?? null;
  const tasks: TaskDraft[] = [];
  const commitments: CommitmentDraft[] = [];
  const counts = { tasks: 0, commitments: 0, deadlines: 0, studyBlocks: 0 };
  const draftOfItem = new Map<number, number>();
  const end = (start: HHMM, min: number) => hhmm(clockMinutes(start) + fitDuration(start, min));
  items.forEach((it, i) => {
    const area = it.area ?? fallbackArea;
    if (it.kind === "task") {
      const placeId = it.place?.placeId ?? null;
      const fallbackPlaceIds = it.fallbacks.map((f) => f.placeId).filter((x): x is string => !!x);
      draftOfItem.set(i, tasks.length);
      tasks.push({
        item: i,
        title: it.title,
        area,
        estimateMin: it.estimateMin,
        due: it.due,
        high: false,
        note: null,
        kind: placeId || fallbackPlaceIds.length ? "errand" : "personal",
        placeId,
        fallbackPlaceIds,
        dependsOn: null,
        windowStart: it.windowStart,
        windowEnd: it.windowEnd,
      });
      counts.tasks++;
      return;
    }
    const date = it.date ?? today;
    const timed = !!it.start;
    commitments.push({
      date,
      commitment: {
        title: it.title,
        start: timed ? it.start : null,
        end: timed ? end(it.start!, it.durationMin ?? 60) : null,
        allDay: !timed,
        area,
        placeId: it.place?.placeId ?? null,
      },
    });
    if (it.kind === "commitment") {
      counts.commitments++;
      return;
    }
    counts.deadlines++;
    for (const s of studySessions(it, today)) {
      tasks.push({
        item: i,
        title: s.title,
        area,
        estimateMin: s.minutes,
        due: s.date,
        high: s.last,
        note: `For ${it.title} on ${dayLabel(date)}${it.start ? ` at ${it.start}` : ""}.`,
        kind: "work",
        placeId: null,
        fallbackPlaceIds: [],
        dependsOn: null,
        windowStart: null,
        windowEnd: null,
      });
      counts.studyBlocks++;
    }
  });
  // Dependencies point at item indexes; map them to draft indexes.
  tasks.forEach((t) => {
    const d = items[t.item]?.dependsOn;
    if (d !== null && d !== undefined && items[t.item]?.kind === "task")
      t.dependsOn = draftOfItem.get(d) ?? null;
  });
  const edits: ConfirmPlan["edits"] = [];
  items.forEach((it, i) => {
    const o = original[i];
    if (!o || o.title !== it.title || o.kind !== it.kind) return;
    for (const field of ["durationMin", "estimateMin"] as const) {
      const from = o[field];
      const to = it[field];
      if (from !== null && to !== null && from !== to)
        edits.push({ title: it.title, field, from, to });
    }
  });
  return { tasks, commitments, edits, counts };
}
