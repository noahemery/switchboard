/**
 * Body and alarm data, ported from v4 parseBody/bodyLine/alarmLine. Same keys as v4:
 * sleepmin|sleepminutes, sleep|sleephours, bed|bedtime, wake|woke, steps, rhr|restinghr, hrv,
 * charge|biocharge, and alarm keys alarm, up|dismissed, mission, reps, snoozes, missionsec.
 */
import { fmt12, p2 } from "./time";
import type { AlarmData, BodyData } from "./types";

const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);

export function parseBody(text: string): BodyData {
  const b: BodyData = {};
  const re = /([a-zA-Z]+)\s*[=:]\s*(.*?)(?=\s*(?:;|\n|$|[a-zA-Z]+\s*[=:]))/g;
  const src = String(text ?? "");
  const alarm = (): AlarmData => (b.alarm ??= {});
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[0] === "") {
      re.lastIndex++;
      continue;
    }
    const key = (m[1] ?? "").toLowerCase();
    const raw = (m[2] ?? "").trim();
    const num = parseFloat(raw.replace(/,/g, "").replace(/^-/, ""));
    const tm = raw.match(/\b(\d{1,2}):(\d{2})\b/);
    const t = tm ? `${p2(Number(tm[1]))}:${tm[2]}` : null;
    const ok = !Number.isNaN(num);
    switch (key) {
      case "sleepmin":
      case "sleepminutes":
        if (ok) b.sleepMin = Math.round(num);
        break;
      case "sleep":
      case "sleephours":
        if (ok) b.sleepMin = Math.round(num < 24 ? num * 60 : num);
        break;
      case "bed":
      case "bedtime":
        if (t) b.bed = t;
        break;
      case "wake":
      case "woke":
        if (t) b.wake = t;
        break;
      case "steps":
        if (ok) b.steps = Math.round(num);
        break;
      case "rhr":
      case "restinghr":
        if (ok) b.rhr = Math.round(num);
        break;
      case "hrv":
        if (ok) b.hrv = Math.round(num);
        break;
      case "charge":
      case "biocharge":
        if (ok) b.charge = Math.max(0, Math.min(100, Math.round(num)));
        break;
      case "alarm":
        if (t) alarm().rang = t;
        break;
      case "up":
      case "dismissed":
        if (t) alarm().up = t;
        break;
      case "mission":
        alarm().mission = str(raw.replace(/[^\w -]/g, ""), 30);
        break;
      case "reps":
        if (ok) alarm().reps = Math.round(num);
        break;
      case "snoozes":
        if (ok) alarm().snoozes = Math.round(num);
        break;
      case "missionsec":
        if (ok) alarm().sec = Math.round(num);
        break;
    }
  }
  return b;
}

export const sleepHours = (b: BodyData | null | undefined) =>
  b && b.sleepMin ? Math.round(b.sleepMin / 6) / 10 : null;

/** "slept 6.9h (12:14a to 6:05a), BioCharge 62, ..." */
export function bodyLine(b: BodyData | null | undefined): string {
  if (!b) return "";
  const p: string[] = [];
  if (b.sleepMin)
    p.push(`slept ${sleepHours(b)}h${b.bed ? ` (${fmt12(b.bed)} to ${fmt12(b.wake ?? "")})` : ""}`);
  if (b.charge != null) p.push(`BioCharge ${b.charge}`);
  if (b.rhr) p.push(`resting HR ${b.rhr}`);
  if (b.hrv) p.push(`HRV ${b.hrv} ms`);
  if (b.steps) p.push(`${b.steps.toLocaleString("en-US")} steps in the last day`);
  return p.join(", ");
}

/** v4 Gate: a short night (under 6h) or BioCharge under 40 calls for a lighter rest of the day. */
export function isLowBody(b: BodyData | null | undefined): boolean {
  if (!b) return false;
  return (!!b.sleepMin && b.sleepMin < 360) || (b.charge != null && b.charge < 40);
}

/** Replan note after a low body check (v4 wording). */
export const bodyCheckNote = (b: BodyData) =>
  `Body check: ${bodyLine(b)}. Adjust the rest of the day for it.`;

/** Clamps a BioCharge entry to a whole number 0 to 100, or null when it is not a number. */
export function cleanCharge(v: unknown): number | null {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
}

/** "alarm rang 6:00a, mission done 6:04a (pushups x20), 1 snooze" */
export function alarmLine(a: AlarmData | null | undefined): string {
  if (!a) return "";
  const p: string[] = [];
  if (a.rang) p.push(`alarm rang ${fmt12(a.rang)}`);
  if (a.up)
    p.push(
      `mission done ${fmt12(a.up)}${a.mission ? ` (${a.mission}${a.reps ? ` x${a.reps}` : ""})` : ""}`,
    );
  if (a.snoozes != null) p.push(`${a.snoozes} snooze${a.snoozes === 1 ? "" : "s"}`);
  return p.join(", ");
}

const BODY_KEYS = ["sleepMin", "bed", "wake", "steps", "rhr", "hrv", "charge"] as const;
const ALARM_KEYS = ["rang", "up", "mission", "reps", "snoozes", "sec"] as const;

/** A value worth keeping: not missing, not blank, not NaN. */
const filled = (v: unknown): boolean =>
  v !== undefined &&
  v !== null &&
  !(typeof v === "string" && v.trim() === "") &&
  !(typeof v === "number" && !Number.isFinite(v));

/** Keys of `b` that hold a usable value. Alarm keys are named "alarm.rang", "alarm.up", .... */
export function bodyKeys(b: BodyData | null | undefined): string[] {
  if (!b) return [];
  const keys: string[] = BODY_KEYS.filter((k) => filled(b[k]));
  for (const k of ALARM_KEYS) if (filled(b.alarm?.[k])) keys.push(`alarm.${k}`);
  return keys;
}

/**
 * Merges newly ingested body data into what is already saved for the day. New usable values
 * win; missing, blank, or NaN values never overwrite a saved value. Other saved fields are kept.
 * Returns the merged body and the keys taken from `incoming`.
 */
export function mergeBody(
  existing: BodyData | null | undefined,
  incoming: BodyData,
): { body: BodyData; stored: string[] } {
  const body: BodyData = { ...(existing ?? {}) };
  const stored: string[] = [];
  for (const k of BODY_KEYS) {
    const v = incoming[k];
    if (!filled(v)) continue;
    (body as Record<string, unknown>)[k] = v;
    stored.push(k);
  }
  const alarm: AlarmData = { ...(existing?.alarm ?? {}) };
  for (const k of ALARM_KEYS) {
    const v = incoming.alarm?.[k];
    if (!filled(v)) continue;
    (alarm as Record<string, unknown>)[k] = v;
    stored.push(`alarm.${k}`);
  }
  if (Object.keys(alarm).length) body.alarm = alarm;
  return { body, stored };
}

/** JSON alarm field names mapped to the v4 string keys parseBody reads. */
const JSON_ALARM_KEYS: Record<string, string> = {
  rang: "alarm",
  up: "up",
  mission: "mission",
  reps: "reps",
  snoozes: "snoozes",
  sec: "missionsec",
  missionsec: "missionsec",
};

/** One `key=value` pair. Separators and anything that reads as a key are blanked from the value. */
const pair = (k: string, v: unknown) =>
  typeof v === "string" || typeof v === "number"
    ? `${k}=${String(v)
        .replace(/[;\r\n=]/g, " ")
        .replace(/([a-zA-Z])\s*:/g, "$1 ")}`
    : "";

/**
 * Turns an ingest request body into the v4 string parseBody reads. Accepts the v4 string as is,
 * a JSON string, JSON `{ "text": "sleepmin=412;..." }`, or a JSON object of keys
 * (`{ "sleepmin": 412, "wake": "06:05", "alarm": { "rang": "06:00" } }`).
 */
export function bodyTextFromInput(raw: string): string {
  const src = String(raw ?? "").trim();
  if (!src.startsWith("{") && !src.startsWith('"')) return src;
  let json: unknown;
  try {
    json = JSON.parse(src);
  } catch {
    return src;
  }
  if (typeof json === "string") return json;
  if (!json || typeof json !== "object" || Array.isArray(json)) return "";
  const obj = json as Record<string, unknown>;
  if (typeof obj.text === "string") return obj.text;
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (!/^[a-zA-Z]+$/.test(k)) continue;
    if (k.toLowerCase() === "alarm" && v && typeof v === "object" && !Array.isArray(v)) {
      for (const [ak, av] of Object.entries(v as Record<string, unknown>)) {
        const key = JSON_ALARM_KEYS[ak.toLowerCase()];
        if (key) parts.push(pair(key, av));
      }
    } else parts.push(pair(k, v));
  }
  return parts.filter(Boolean).join(";");
}

/** Lowercased key names that appear in a v4 string, whether or not their values parsed. */
export function bodyKeysSeen(text: string): string[] {
  const seen = new Set<string>();
  for (const m of String(text ?? "").matchAll(/([a-zA-Z]+)\s*[=:]/g)) seen.add(m[1]!.toLowerCase());
  return [...seen];
}
