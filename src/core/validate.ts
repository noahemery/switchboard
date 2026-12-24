/**
 * Plan validation. Ports v4 sanitizeBlocks (time checks, truncation, kind fallback, fixed wins
 * over flexible, 10-minute minimum) and adds what v4 lacked: every timed calendar event present
 * at its exact time, flexible blocks inside wake..dayEnd, unknown taskIds dropped, DST-aware math.
 */
import { hoursText, isOpenFor } from "./errands";
import { LIMITS, planSchema } from "./plan-schema";
import {
  clockMinutes,
  elapsedMinutes,
  elapsedToClock,
  instantToLocal,
  isHHMM,
  isRealLocalTime,
} from "./time";
import {
  BLOCK_KINDS,
  type Area,
  type Block,
  type BlockKind,
  type DirectorContext,
  type HHMM,
  type Plan,
  type Reading,
} from "./types";

/** Blocks shorter than this after trimming are dropped (v4 rule). */
export const MIN_BLOCK_MIN = 10;
/** Area used for reinserted calendar events when nothing better is known. */
export const FALLBACK_AREA = "other";

export interface ValidateOptions {
  /** "HH:mm": replanning from this time, so nothing may start before it. */
  fromNow?: HHMM;
}

export type ValidateResult =
  { ok: true; plan: Plan; repairs: string[] } | { ok: false; errors: string[]; repairs: string[] };

/** A timed calendar event as it must appear in the plan (local clock times, clipped to the day). */
export interface FixedSlot {
  title: string;
  start: HHMM;
  end: HHMM;
}

interface Work {
  block: Block;
  s: number;
  e: number;
  anchor: boolean;
}

const KINDS: ReadonlySet<string> = new Set(BLOCK_KINDS);
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, n: number) => (v == null ? "" : String(v)).slice(0, n);
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const strList = (v: unknown, max: number, n: number) =>
  (Array.isArray(v) ? v : [])
    .filter((x) => x != null && String(x).trim() !== "")
    .slice(0, max)
    .map((x) => str(x, n));

/** Maps an area to the user's area key when it matches a key or label; otherwise keeps it. */
export function normalizeArea(area: unknown, areas: Area[]): string {
  const a = str(area, 200).trim();
  if (!a) return FALLBACK_AREA;
  const hit = areas.find((x) => x.key === a) ?? areas.find((x) => norm(x.key) === norm(a));
  if (hit) return hit.key;
  const byLabel = areas.find((x) => norm(x.label) === norm(a));
  return byLabel ? byLabel.key : a.slice(0, LIMITS.area);
}

/** The area whose label or key appears in a title, else the fallback. */
export function guessArea(title: string, areas: Area[]): string {
  const t = norm(title);
  const hit = areas.find((a) => t.includes(norm(a.label)) || t.includes(norm(a.key)));
  return hit ? hit.key : FALLBACK_AREA;
}

/** Timed events on ctx.date in the user's timezone, clipped to the day, in start order. */
export function fixedSlots(ctx: DirectorContext, opts: ValidateOptions = {}): FixedSlot[] {
  const { tz } = ctx.settings;
  const slots: FixedSlot[] = [];
  for (const ev of ctx.events) {
    if (ev.allDay) continue;
    const s = instantToLocal(ev.start, tz);
    const e = instantToLocal(ev.end, tz);
    if (e.date < ctx.date || s.date > ctx.date) continue;
    const start = s.date < ctx.date ? "00:00" : s.time;
    const end = e.date > ctx.date ? "23:59" : e.time;
    if (clockMinutes(end) <= clockMinutes(start)) continue;
    if (opts.fromNow && clockMinutes(end) <= clockMinutes(opts.fromNow)) continue;
    slots.push({ title: str(ev.title || "(untitled)", LIMITS.title), start, end });
  }
  return slots.sort((a, b) => a.start.localeCompare(b.start));
}

function dayWindow(ctx: DirectorContext, opts: ValidateOptions) {
  const { wake, dayEnd } = ctx.settings;
  let start = wake;
  if (opts.fromNow && clockMinutes(opts.fromNow) > clockMinutes(wake)) start = opts.fromNow;
  const end = clockMinutes(dayEnd) > clockMinutes(start) ? dayEnd : "23:59";
  return { start, end };
}

function readingOf(raw: Record<string, unknown>): Reading | null {
  const r = raw.reading ?? raw.verse;
  if (!isObj(r) || !r.text || !r.reference) return null;
  return {
    reference: str(r.reference, LIMITS.reference),
    text: str(r.text, LIMITS.text),
    explanation: str(r.explanation, LIMITS.explanation),
  };
}

export function validatePlan(
  raw: unknown,
  ctx: DirectorContext,
  opts: ValidateOptions = {},
): ValidateResult {
  const repairs: string[] = [];
  const fail = (errors: string[]): ValidateResult => ({ ok: false, errors, repairs });
  if (!isObj(raw)) return fail(["The plan must be a JSON object."]);
  if (!Array.isArray(raw.blocks)) return fail(["The plan must have a blocks array."]);

  const { date } = ctx;
  const { tz, areas } = ctx.settings;
  const el = (t: HHMM) => elapsedMinutes(date, t, tz);
  const clock = (m: number) => elapsedToClock(date, m, tz);
  const taskIds = new Set(ctx.tasks.map((t) => t.id));

  // 1. Normalize each block (v4 sanitizeBlocks field rules).
  const items: Work[] = [];
  raw.blocks.forEach((rb: unknown, i) => {
    if (!isObj(rb)) {
      repairs.push(`Dropped block ${i + 1}: not an object.`);
      return;
    }
    const title = str(rb.title, LIMITS.title).trim() || "Untitled";
    const { start, end } = rb;
    if (!isHHMM(start) || !isHHMM(end)) {
      repairs.push(`Dropped "${title}": start and end must be HH:MM.`);
      return;
    }
    const bad = [start, end].find((t) => !isRealLocalTime(date, t, tz));
    if (bad) {
      repairs.push(`Dropped "${title}": ${bad} does not exist on ${date} (clocks change).`);
      return;
    }
    const s = el(start);
    const e = el(end);
    if (e <= s) {
      repairs.push(`Dropped "${title}": it ends before it starts.`);
      return;
    }
    let kind: BlockKind = "task";
    if (KINDS.has(String(rb.kind))) kind = rb.kind as BlockKind;
    else if (rb.kind)
      repairs.push(`Changed kind of "${title}" from "${str(rb.kind, 30)}" to task.`);
    let taskId: string | null = str(rb.taskId, LIMITS.taskId).trim() || null;
    if (taskId && !taskIds.has(taskId)) {
      repairs.push(`Removed unknown taskId "${taskId}" from "${title}".`);
      taskId = null;
    }
    // A place given by id or by name; unknown ones are dropped.
    const rawPlace = str(rb.placeId ?? rb.place, 120).trim();
    let placeId: string | null = null;
    if (rawPlace) {
      const p =
        (ctx.places ?? []).find((x) => x.id === rawPlace) ??
        (ctx.places ?? []).find((x) => norm(x.name) === norm(rawPlace));
      if (p) placeId = p.id;
      else repairs.push(`Removed unknown place "${rawPlace}" from "${title}".`);
    }
    items.push({
      block: {
        start,
        end,
        title,
        area: normalizeArea(rb.area, areas),
        kind,
        taskId,
        reason: str(rb.reason, LIMITS.reason),
        ...(placeId ? { placeId } : {}),
      },
      s,
      e,
      anchor: false,
    });
  });
  if (!items.length) return fail(["The plan has no usable blocks."]);

  // 2. Anchor every timed calendar event at its exact time.
  const slots = fixedSlots(ctx, opts);
  const anchors: Work[] = [];
  for (const slot of slots) {
    const sameTime = (w: Work) =>
      !w.anchor && w.block.start === slot.start && w.block.end === slot.end;
    const sameTitle = (w: Work) => !w.anchor && norm(w.block.title) === norm(slot.title);
    const hit =
      items.find((w) => sameTime(w) && sameTitle(w)) ??
      items.find((w) => sameTime(w) && w.block.kind === "fixed");
    if (hit) {
      hit.anchor = true;
      hit.block = { ...hit.block, kind: "fixed", taskId: null };
      anchors.push(hit);
      continue;
    }
    const moved = items.find(sameTitle);
    if (moved) {
      items.splice(items.indexOf(moved), 1);
      repairs.push(
        `Moved "${slot.title}" back to its calendar time ${slot.start}-${slot.end} (model had ${moved.block.start}-${moved.block.end}).`,
      );
    } else {
      repairs.push(
        `Reinserted missing calendar event "${slot.title}" at ${slot.start}-${slot.end}.`,
      );
    }
    const w: Work = {
      block: {
        start: slot.start,
        end: slot.end,
        title: slot.title,
        area: moved?.block.area ?? guessArea(slot.title, areas),
        kind: "fixed",
        taskId: null,
        reason: moved?.block.reason ?? "",
      },
      s: el(slot.start),
      e: el(slot.end),
      anchor: true,
    };
    items.push(w);
    anchors.push(w);
  }

  // 3. Clip flexible blocks to the window, then place them: anchors first, then model-fixed
  //    blocks, then everything else in start order. Overlaps are trimmed; tiny leftovers dropped.
  const win = dayWindow(ctx, opts);
  const winS = el(win.start);
  const winE = el(win.end);
  const placed: Work[] = [...anchors];
  const flexible = items
    .filter((w) => !w.anchor)
    .sort(
      (a, b) =>
        (a.block.kind === "fixed" ? 0 : 1) - (b.block.kind === "fixed" ? 0 : 1) || a.s - b.s,
    );
  for (const w of flexible) {
    const { title } = w.block;
    if (w.e <= winS || w.s >= winE) {
      repairs.push(
        `Dropped "${title}" (${w.block.start}-${w.block.end}): outside ${win.start}-${win.end}.`,
      );
      continue;
    }
    const s0 = Math.max(w.s, winS);
    const e0 = Math.min(w.e, winE);
    let pieces: Array<[number, number]> = [[s0, e0]];
    let blocker: Work | undefined;
    for (const p of placed) {
      if (p.s < e0 && p.e > s0) blocker ??= p;
      pieces = pieces.flatMap(([a, b]): Array<[number, number]> => {
        if (p.e <= a || p.s >= b) return [[a, b]];
        const out: Array<[number, number]> = [];
        if (p.s > a) out.push([a, p.s]);
        if (p.e < b) out.push([p.e, b]);
        return out;
      });
    }
    pieces.sort((x, y) => x[0] - y[0]);
    const piece = pieces.find(([a, b]) => b - a >= MIN_BLOCK_MIN);
    if (!piece) {
      repairs.push(
        `Dropped "${title}" (${w.block.start}-${w.block.end}): ${blocker ? `overlapped "${blocker.block.title}" with` : "had"} no room left.`,
      );
      continue;
    }
    const [ns, ne] = piece;
    if (ns !== w.s || ne !== w.e) {
      const start = clock(ns);
      const end = clock(ne);
      const why = blocker
        ? `to avoid overlapping "${blocker.block.title}"`
        : `to fit inside ${win.start}-${win.end}`;
      repairs.push(
        `Moved "${title}" from ${w.block.start}-${w.block.end} to ${start}-${end} ${why}.`,
      );
      w.block = { ...w.block, start, end };
    }
    w.s = ns;
    w.e = ne;
    placed.push(w);
  }

  placed.sort((a, b) => a.s - b.s || (a.anchor ? 0 : 1) - (b.anchor ? 0 : 1));
  while (placed.length > LIMITS.blocks) {
    const idx = placed.findLastIndex((w) => !w.anchor);
    if (idx < 0) break;
    repairs.push(`Dropped "${placed[idx]!.block.title}": more than ${LIMITS.blocks} blocks.`);
    placed.splice(idx, 1);
  }

  // Calendar double-bookings are kept (the calendar is the truth) and flagged.
  const conflicts: string[] = [];
  for (let i = 0; i < anchors.length; i++)
    for (let j = i + 1; j < anchors.length; j++) {
      const a = anchors[i]!;
      const b = anchors[j]!;
      if (a.s < b.e && b.s < a.e)
        conflicts.push(`"${a.block.title}" and "${b.block.title}" overlap on your calendar.`);
    }

  // 4. Header fields.
  let reading = readingOf(raw);
  if (ctx.settings.reading.kind === "off" && reading) {
    repairs.push("Removed the reading because daily reading is off.");
    reading = null;
  }
  const headsUp = strList(raw.headsUp, LIMITS.headsUp, LIMITS.headsUpItem);
  const plan: Plan = {
    headline: str(raw.headline, LIMITS.headline),
    top3: strList(raw.top3, LIMITS.top3, LIMITS.top3Item),
    blocks: placed.map((w) => w.block),
    headsUp: [...conflicts.filter((c) => !headsUp.includes(c)), ...headsUp].slice(
      0,
      LIMITS.headsUp,
    ),
    learned: strList(raw.learned, LIMITS.learned, LIMITS.learnedItem),
    reading,
  };

  // 5. Final strict checks. Anything failing here is a bug in the repair steps or unrepairable.
  const errors = checkPlan(plan, ctx, opts);
  return errors.length ? fail(errors) : { ok: true, plan, repairs };
}

/** Strict checks on an already-repaired plan. Returns a list of problems (empty when valid). */
export function checkPlan(plan: Plan, ctx: DirectorContext, opts: ValidateOptions = {}): string[] {
  const errors: string[] = [];
  const parsed = planSchema.safeParse(plan);
  if (!parsed.success)
    errors.push(...parsed.error.issues.map((i) => `${i.path.join(".") || "plan"}: ${i.message}`));
  const { date } = ctx;
  const { tz } = ctx.settings;
  const slots = fixedSlots(ctx, opts);
  const isAnchor = (b: Block) =>
    b.kind === "fixed" && slots.some((s) => s.start === b.start && s.end === b.end);
  for (const s of slots)
    if (!plan.blocks.some((b) => b.kind === "fixed" && b.start === s.start && b.end === s.end))
      errors.push(`Calendar event "${s.title}" (${s.start}-${s.end}) is missing.`);
  const win = dayWindow(ctx, opts);
  const taskIds = new Set(ctx.tasks.map((t) => t.id));
  const spans = plan.blocks.map((b) => ({
    b,
    s: elapsedMinutes(date, b.start, tz),
    e: elapsedMinutes(date, b.end, tz),
  }));
  spans.forEach(({ b, s, e }, i) => {
    if (e <= s) errors.push(`"${b.title}" ends before it starts.`);
    if (!isAnchor(b) && (b.start < win.start || b.end > win.end))
      errors.push(`"${b.title}" (${b.start}-${b.end}) is outside ${win.start}-${win.end}.`);
    if (b.taskId && !taskIds.has(b.taskId)) errors.push(`Unknown taskId "${b.taskId}".`);
    const prev = spans[i - 1];
    if (prev && prev.s > s) errors.push("Blocks are not in time order.");
    for (const o of spans.slice(0, i))
      if (o.s < e && s < o.e && !(isAnchor(o.b) && isAnchor(b)))
        errors.push(`"${o.b.title}" overlaps "${b.title}".`);
  });
  errors.push(...routeErrors(spans, ctx, opts));
  return errors;
}

/**
 * Errand checks (DESIGN.md "Route violates hours or a dependency"): a block at a saved place
 * must fit its opening hours, a task with a time window must stay inside it, and a task that
 * depends on another must come after it (on a full plan, the other task must be on the plan).
 */
function routeErrors(
  spans: Array<{ b: Block; s: number; e: number }>,
  ctx: DirectorContext,
  opts: ValidateOptions,
): string[] {
  const errors: string[] = [];
  const tasks = new Map(ctx.tasks.map((t) => [t.id, t]));
  const places = new Map((ctx.places ?? []).map((p) => [p.id, p]));
  for (const { b, s } of spans) {
    if (b.kind !== "errand" && b.kind !== "task" && b.kind !== "routine") continue;
    const t = b.taskId ? tasks.get(b.taskId) : undefined;
    const place = places.get(b.placeId ?? t?.placeId ?? "");
    if (place && !isOpenFor(place, ctx.date, b.start, b.end)) {
      const h = hoursText(place, ctx.date);
      errors.push(
        `"${b.title}" (${b.start}-${b.end}) is at ${place.name}, which is ${h === "closed" ? "closed that day" : `open ${h}`}.`,
      );
    }
    if (!t) continue;
    if ((t.windowStart && b.start < t.windowStart) || (t.windowEnd && b.end > t.windowEnd))
      errors.push(
        `"${b.title}" must happen between ${t.windowStart ?? "00:00"} and ${t.windowEnd ?? "23:59"}.`,
      );
    const dep = t.dependsOn ? tasks.get(t.dependsOn) : undefined;
    if (!dep) continue;
    const before = spans.find((x) => x.b.taskId === dep.id);
    if (before && before.e > s)
      errors.push(`"${b.title}" depends on "${dep.title}", so it must come after it.`);
    else if (!before && !opts.fromNow)
      errors.push(`"${b.title}" depends on "${dep.title}", which is not on the plan before it.`);
  }
  return errors;
}
