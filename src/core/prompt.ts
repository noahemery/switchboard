/**
 * The Director prompt, ported from v4 BASE_RULES + buildPrompt and generalized: the user's name,
 * about line, areas, rules, priorities, wake/bed/day-end, and reading all come from the context.
 * system = stable per-user instructions (prompt-cached); user = everything about this date.
 */
import { alarmLine, bodyLine } from "./body";
import { bufferMinutes, driveRules } from "./drive";
import { hoursText, orderStops, routeLines, type Route, type Stop } from "./errands";
import { fixedSlots } from "./validate";
import { recentTruth, scorecard } from "./history";
import { addDaysYmd, clockMinutes, dayLabel, fmt12, instantToLocal, shortDay } from "./time";
import type { Area, CalEvent, DirectorContext, HHMM, PromptPair } from "./types";

export interface PromptOptions {
  /** "HH:mm": replan only from this time to the end of the day. */
  fromNow?: HHMM;
  /** What changed, in the user's words. */
  note?: string;
}

const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);

const areaLabel = (key: string, areas: Area[]) => areas.find((a) => a.key === key)?.label ?? key;

/** v4 evLine, in the user's timezone. */
export function eventLine(e: CalEvent, tz: string): string {
  const s = instantToLocal(e.start, tz);
  const en = instantToLocal(e.end, tz);
  let when: string;
  let span = "";
  if (e.allDay) {
    // All-day events end at midnight after the last day (exclusive).
    const last = en.time === "00:00" ? addDaysYmd(en.date, -1) : en.date;
    if (last > s.date) span = ` to ${shortDay(last)}`;
    when = "all day";
  } else when = `${s.time}-${en.time}`;
  return `${shortDay(s.date)}${span} ${when}${e.calendarId ? ` [${str(e.calendarId, 40)}]` : ""} ${str(e.title || "(untitled)", 140)}${e.location ? ` @ ${str(e.location, 80)}` : ""}`;
}

function baseRules(ctx: DirectorContext): string {
  const { name, about } = ctx.user;
  return `You are ${name}'s Director: you plan their day so they never have to stop and think about what to do next.${about ? ` About ${name}: ${str(about, 500)}` : ""}
Always:
- Calendar events with times are fixed and immovable; plan only in the gaps. All-day events are context (game days, deadlines, exam windows), not blocks.
- Study blocks 45-90 min with short breaks.
- ${driveRules(ctx.settings.drive)}
- Errands: use the saved places, travel times, and opening hours given. Add travel blocks between places. Never put a stop outside its place's hours or before a task it depends on. When a stop did not work, use its fallback place. Set placeId on errand blocks.
- Heads-up: flag exams, deadlines, and payments in the next 14 days, any event still marked TBA within 7 days, and overloaded days ahead.
- Use only the tasks and events given. Never invent deadlines. Refer to tasks by their exact title and include their id as taskId.
- Keep reasons to one short sentence. Plain, direct voice. No em dashes.`;
}

function readingRules(ctx: DirectorContext): string {
  const { name } = ctx.user;
  const r = ctx.settings.reading;
  if (r.kind === "bible")
    return `Daily reading: ${name} is reading through ${r.book ? str(r.book, 60) : "a book of the Bible"}. Quote 1 to 4 verses from the World English Bible (public domain) exactly, then a 2 to 3 sentence plain explanation.`;
  if (r.kind === "quote")
    return `Daily reading: give one short public-domain quote that fits the day, with its source as the reference, then a 2 to 3 sentence plain explanation.`;
  return `Daily reading is off: set "reading" to null.`;
}

function readingProgress(ctx: DirectorContext): string {
  const r = ctx.settings.reading;
  if (r.kind !== "bible") return "";
  if (r.lastRef)
    return `The last passage was ${str(r.lastRef, 60)}; give the next passage in order.`;
  return r.book
    ? `Start at the beginning of ${str(r.book, 60)}.`
    : "Pick a short book and start at its beginning.";
}

function systemPrompt(ctx: DirectorContext): string {
  const { name } = ctx.user;
  const s = ctx.settings;
  const rules = [
    ...s.rules.map((r) => `- ${str(r, 500)}`),
    ...(s.priorities.length
      ? [
          `- Priorities in order: ${s.priorities.map((p, i) => `${i + 1}) ${str(p, 200)}`).join(", ")}.`,
        ]
      : []),
    `- Aim for lights out by ${fmt12(s.bedTarget)} on weeknights. Never schedule before ${fmt12(s.wake)} or after ${fmt12(s.dayEnd)}.`,
  ];
  const areaList = s.areas.map((a) => `${a.key} (${str(a.label, 40)})`).join(", ") || "(none)";
  const areaKeys = [...s.areas.map((a) => a.key), "meal", "travel", "other"].join("|");
  return `${baseRules(ctx)}
${name}'s standing rules:
${rules.join("\n")}

${name}'s areas (use the key as a block's area): ${areaList}. Use meal for meals, travel for travel, and other when nothing fits.

Use the history: move work they keep skipping into time slots where their completion is higher, split blocks that keep getting skipped, escalate anything skipped 2+ times into the Top 3 with a heads-up, plan around their real wake and bed times rather than the ideal, and go lighter after low-energy or short-sleep nights. If there is little history, say so and plan normally.

${readingRules(ctx)}

Respond with JSON only, no other text, in this shape:
{"headline":"one sentence on the shape of the day",
 "top3":["the three things that matter most today"],
 "blocks":[{"start":"HH:MM","end":"HH:MM","title":"...","area":"${areaKeys}","kind":"fixed|task|meal|travel|routine|break|errand|buffer","taskId":"id or null","reason":"short, only for scheduled tasks or changes"}],
 "headsUp":["short warnings, can be empty"],
 "learned":["what you changed today because of their history or body data, 0-3 short items"],
 "reading":{"reference":"...","text":"...","explanation":"..."} or null}
Blocks must include the fixed calendar events for this day in order at their exact times with kind "fixed", use 24-hour times, and must not overlap.`;
}

/** Place, fallbacks, dependency, and window for a task line. */
function taskExtras(t: DirectorContext["tasks"][number], ctx: DirectorContext): string {
  const place = (id: string | null | undefined) =>
    id ? ((ctx.places ?? []).find((p) => p.id === id)?.name ?? null) : null;
  const parts: string[] = [];
  const at = place(t.placeId);
  if (at) parts.push(`at ${str(at, 60)}`);
  const fb = (t.fallbackPlaceIds ?? []).map(place).filter(Boolean);
  if (fb.length) parts.push(`fallback ${fb.join(", then ")}`);
  const dep = t.dependsOn ? ctx.tasks.find((x) => x.id === t.dependsOn) : undefined;
  if (dep) parts.push(`after "${str(dep.title, 80)}"`);
  if (t.windowStart || t.windowEnd)
    parts.push(`between ${t.windowStart ?? "00:00"}-${t.windowEnd ?? "23:59"}`);
  return parts.length ? ` | ${parts.join(" | ")}` : "";
}

function userPrompt(ctx: DirectorContext, opts: PromptOptions): string {
  const { name } = ctx.user;
  const { tz, areas } = ctx.settings;
  const k = ctx.date;
  const dayEv = ctx.events.map((e) => eventLine(e, tz)).join("\n") || "(none)";
  const up =
    ctx.upcoming
      .filter((e) => instantToLocal(e.start, tz).date > k)
      .slice(0, 120)
      .map((e) => eventLine(e, tz))
      .join("\n") || "(none)";
  const open =
    ctx.tasks
      .slice(0, 80)
      .map(
        (t) =>
          `- id=${t.id} | ${str(t.title, 160)} | area ${areaLabel(t.area, areas)} | est ${t.estimateMin || 30} min | due ${t.due || "none"}${t.high ? " | HIGH" : ""}${taskExtras(t, ctx)}${t.note ? ` | ${str(t.note, 160)}` : ""}`,
      )
      .join("\n") || "(no open tasks)";
  const rn =
    ctx.resumeNotes
      .filter((n) => n.note)
      .map((n) => `- ${areaLabel(n.area, areas)}: ${str(n.note, 200)}`)
      .join("\n") || "(none)";
  const today = ctx.today ?? {};
  const bed = today.bedtimeLastNight
    ? `Bedtime the night before: ${today.bedtimeLastNight}.`
    : "Bedtime the night before: unknown.";
  const start = opts.fromNow
    ? `It is now ${opts.fromNow}. Replan only from now until the end of the day.`
    : "Plan the whole day.";
  const pd = ctx.history.find((h) => h.date === addDaysYmd(k, -1));
  const body = bodyLine(today.body);
  const alarm = alarmLine(today.alarm ?? today.body?.alarm);
  const extra = [
    body
      ? `Body today (from their wearable): ${body}. If sleep was under 6h or BioCharge is under 40, plan a lighter day: shorter workouts, hardest work in their best-completion window, earlier bedtime tonight. Mention it.`
      : "",
    alarm ? `Alarm this morning: ${alarm}.` : "",
    pd?.experiment
      ? `Experiment ${name} is trying today: ${str(pd.experiment, 160)}. Build the plan to support it and mention it.`
      : "",
    pd?.notes ? `Their notes from the day before: ${str(pd.notes, 300)}` : "",
    today.shutdownNote ? `${name}'s note for this day: ${str(today.shutdownNote, 300)}` : "",
    opts.note ? `What changed: ${str(opts.note, 300)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const score = scorecard(ctx.history);
  const progress = readingProgress(ctx);
  const { free, buffer } = bufferMinutes(ctx, { fromNow: opts.fromNow });
  const places = placesSection(ctx, opts);
  const misses = (today.misses ?? [])
    .map((m) => `- ${m.start} ${str(m.title, 120)}: ${str(m.note, 200)}`)
    .join("\n");
  return `Date: ${dayLabel(k)} (${k}). ${start}
${bed}${extra ? `\n${extra}` : ""}

Calendar for this day:
${dayEv}

Free time in the planning window: about ${free} min. Keep about ${buffer} min of it as buffer.${misses ? `\n\nDidn't work so far today:\n${misses}` : ""}${places ? `\n\n${places}` : ""}

Next 14 days (for heads-up and deadline pressure):
${up}

Open tasks:
${open}

Resume notes (where they left off in each area):
${rn}

History scorecard, last 14 days:
${ctx.history.length ? score.lines.join("\n") : "(no history yet)"}

What actually happened the last 3 days:
${ctx.history.length ? recentTruth(ctx.history) : "(no history yet)"}${progress ? `\n\nDaily reading: ${progress}` : ""}`;
}

export function buildPrompt(ctx: DirectorContext, opts: PromptOptions = {}): PromptPair {
  return { system: systemPrompt(ctx), user: userPrompt(ctx, opts) };
}

/** Places tried and failed today, per task: one more of the task's options per miss. */
export function failedPlaces(ctx: DirectorContext): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const counts: Record<string, number> = {};
  for (const m of ctx.today?.misses ?? [])
    if (m.taskId) counts[m.taskId] = (counts[m.taskId] ?? 0) + 1;
  for (const t of ctx.tasks) {
    const n = counts[t.id];
    if (!n) continue;
    out[t.id] = [t.placeId, ...(t.fallbackPlaceIds ?? [])]
      .filter((x): x is string => !!x)
      .slice(0, n);
  }
  return out;
}

/** Open tasks with a saved place, as route stops. */
export function errandStops(ctx: DirectorContext): Stop[] {
  return ctx.tasks
    .filter((t) => t.placeId || (t.fallbackPlaceIds ?? []).length)
    .slice(0, 12)
    .map((t) => ({
      taskId: t.id,
      title: t.title,
      placeId: t.placeId ?? null,
      fallbackPlaceIds: t.fallbackPlaceIds ?? [],
      dependsOn: t.dependsOn ?? null,
      durationMin: t.estimateMin || 20,
      windowStart: t.windowStart ?? null,
      windowEnd: t.windowEnd ?? null,
    }));
}

/**
 * The errand route from the first free gap it fits in: the planning window's start or the end
 * of a calendar event, whichever comes first with no hours problems and room before the next
 * event. Falls back to the window's start.
 */
export function bestRoute(
  ctx: DirectorContext,
  opts: PromptOptions,
  run: (start: HHMM) => Route,
): { start: HHMM; route: Route } {
  const s = ctx.settings;
  const winStart =
    opts.fromNow && clockMinutes(opts.fromNow) > clockMinutes(s.wake) ? opts.fromNow : s.wake;
  const slots = fixedSlots(ctx, { fromNow: opts.fromNow });
  const busyAt = (m: number) =>
    slots.find((x) => clockMinutes(x.start) <= m && clockMinutes(x.end) > m);
  const candidates = [winStart, ...slots.map((x) => x.end)]
    .filter((t) => clockMinutes(t) >= clockMinutes(winStart) && !busyAt(clockMinutes(t)))
    .sort((a, b) => clockMinutes(a) - clockMinutes(b));
  for (const start of [...new Set(candidates)]) {
    const route = run(start);
    const end = route.legs.at(-1)?.leave;
    const next = slots.find((x) => clockMinutes(x.start) >= clockMinutes(start));
    const fits = !end || !next || clockMinutes(end) <= clockMinutes(next.start);
    if (!route.problems.length && fits) return { start, route };
  }
  return { start: winStart, route: run(winStart) };
}

/** Places, travel table, and the suggested errand route, as prompt text. */
function placesSection(ctx: DirectorContext, opts: PromptOptions): string {
  const places = ctx.places ?? [];
  if (!places.length) return "";
  const name = (id: string) => places.find((p) => p.id === id)?.name ?? id;
  const lines = places.map((p) => {
    const h = hoursText(p, ctx.date);
    return `- id=${p.id} | ${str(p.name, 60)} | ${p.kind}${p.tags.length ? ` | tags: ${p.tags.map((t) => str(t, 30)).join(", ")}` : ""}${h ? ` | hours today: ${h}` : ""}`;
  });
  const travel = (ctx.travel ?? [])
    .filter(
      (t) => t.from < t.to || !(ctx.travel ?? []).some((x) => x.from === t.to && x.to === t.from),
    )
    .slice(0, 60)
    .map((t) => `- ${str(name(t.from), 60)} to ${str(name(t.to), 60)}: ${t.minutes} min`);
  const failed = failedPlaces(ctx);
  const lastMiss = (ctx.today?.misses ?? []).filter((m) => m.taskId).at(-1);
  const missTask = lastMiss ? ctx.tasks.find((t) => t.id === lastMiss.taskId) : undefined;
  const missPlace = missTask ? failed[missTask.id]?.at(-1) : undefined;
  const home = places.find((p) => p.kind === "home");
  const startPlace = opts.fromNow && missPlace ? missPlace : (home?.id ?? null);
  const stops = errandStops(ctx);
  let route: string[] = [];
  if (stops.length) {
    const r = bestRoute(ctx, opts, (startTime) =>
      orderStops({
        date: ctx.date,
        stops,
        places,
        travel: ctx.travel ?? [],
        startPlaceId: startPlace,
        startTime,
        failed,
      }),
    );
    route = routeLines(r.route, startPlace ? name(startPlace) : "their current location", r.start);
  }
  return `Saved places:
${lines.join("\n")}

Travel times (one way, either direction):
${travel.join("\n") || "(none saved; guess about 15 min)"}${route.length ? `\n\n${route.join("\n")}` : ""}`;
}

/** The retry prompt after a plan failed validation: same prompt plus the error list. */
export function buildRetryPrompt(prompt: PromptPair, errors: string[]): PromptPair {
  return {
    system: prompt.system,
    user: `${prompt.user}

Your previous plan was rejected for these reasons:
${errors.map((e) => `- ${e}`).join("\n")}
Fix every one of them and respond again with the full plan.`,
  };
}
