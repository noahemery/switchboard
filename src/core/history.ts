/**
 * History analytics, ported from v4 dayStats/scorecard/recentTruth.
 * History arrays are most recent first (index 0 is yesterday).
 */
import { alarmLine, bodyLine } from "./body";
import { bedMinutes, clockMinutes, fmtMinutes, TIME_RE } from "./time";
import type { Block, BlockKind, BlockOutcome, DayRecord } from "./types";

/** Block kinds that count toward completion stats. v4 counted task and routine; errand is new. */
const COUNTED: ReadonlySet<BlockKind> = new Set(["task", "routine", "errand"]);

const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const dur = (start: string, end: string) => Math.max(0, clockMinutes(end) - clockMinutes(start));

export function outcomeOf(day: DayRecord, i: number): BlockOutcome | null {
  return day.outcomes?.[String(i)] ?? null;
}

export interface LoggedBlock {
  block: Block;
  outcome: BlockOutcome | null;
}

/**
 * The day's plan blocks with their outcomes, plus "Didn't Work" blocks a replan took off the plan
 * (kept in `day.didntWork`). A stored miss that still matches a didn't-work block on the plan
 * (same title and start) is not counted twice. Sorted by start.
 */
export function loggedBlocks(day: DayRecord): LoggedBlock[] {
  const out: LoggedBlock[] = (day.plan?.blocks ?? []).map((block, i) => ({
    block,
    outcome: outcomeOf(day, i),
  }));
  const onPlan = new Set(
    out
      .filter((x) => x.outcome?.status === "didnt_work")
      .map((x) => `${x.block.start}|${x.block.title}`),
  );
  for (const m of day.didntWork ?? []) {
    if (onPlan.has(`${m.start}|${m.title}`)) continue;
    out.push({
      block: {
        start: m.start,
        end: m.end,
        title: m.title,
        area: m.area,
        kind: m.kind,
        taskId: m.taskId ?? null,
        reason: "",
        ...(m.placeId ? { placeId: m.placeId } : {}),
      },
      outcome: { status: "didnt_work", reason: m.note, ...(m.at ? { at: m.at } : {}) },
    });
  }
  return out.sort((a, b) => clockMinutes(a.block.start) - clockMinutes(b.block.start));
}

/** "Didn't work" counts as a skip in stats. */
const isSkip = (o: BlockOutcome) => o.status === "skipped" || o.status === "didnt_work";

export interface DayStats {
  planned: number;
  done: number;
  partial: number;
  skipped: number;
  unlogged: number;
  pct: number | null;
  byArea: Record<string, { planned: number; done: number; min: number }>;
}

export function dayStats(day: DayRecord): DayStats {
  const st: DayStats = {
    planned: 0,
    done: 0,
    partial: 0,
    skipped: 0,
    unlogged: 0,
    pct: null,
    byArea: {},
  };
  const areaOf = (a: string | undefined) =>
    (st.byArea[a || "Other"] ??= { planned: 0, done: 0, min: 0 });
  loggedBlocks(day).forEach(({ block: b, outcome: o }) => {
    if (!COUNTED.has(b.kind)) return;
    const d = dur(b.start, b.end);
    const a = areaOf(b.area);
    st.planned++;
    a.planned++;
    if (!o) st.unlogged++;
    else if (o.status === "done") {
      st.done++;
      a.done++;
      a.min += d;
    } else if (o.status === "partial") {
      st.partial++;
      a.done += 0.5;
      a.min += d / 2;
    } else st.skipped++;
  });
  (day.entries ?? []).forEach((e) => {
    areaOf(e.area).min += dur(e.start, e.end);
  });
  const logged = st.done + st.partial + st.skipped;
  if (logged) st.pct = Math.round((100 * (st.done + st.partial / 2)) / logged);
  return st;
}

const hasOutcomes = (h: DayRecord) =>
  (!!h.outcomes && Object.keys(h.outcomes).length > 0) || (h.didntWork ?? []).length > 0;

export function scorecard(history: DayRecord[]): { lines: string[]; days: number } {
  const used = history.filter(
    (h) => hasOutcomes(h) || h.wakeAt || h.energy || h.body || (h.entries ?? []).length,
  );
  const lines: string[] = [];
  if (used.length < 3)
    lines.push(
      `Only ${used.length} day${used.length === 1 ? "" : "s"} logged so far, so treat patterns as weak.`,
    );
  const area: Record<string, [number, number, number]> = {};
  const bucket: Record<"morning" | "afternoon" | "evening", [number, number]> = {
    morning: [0, 0],
    afternoon: [0, 0],
    evening: [0, 0],
  };
  const reasons: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  let unlogged = 0;
  history.forEach((h) => {
    loggedBlocks(h).forEach(({ block: b, outcome: o }) => {
      if (!COUNTED.has(b.kind)) return;
      if (!o) {
        unlogged++;
        return;
      }
      const a = (area[b.area || "Other"] ??= [0, 0, 0]);
      a[0]++;
      if (o.status === "done") a[1]++;
      if (o.status === "partial") a[1] += 0.5;
      if (isSkip(o)) a[2]++;
      const m = clockMinutes(b.start);
      const bk = m < 720 ? "morning" : m < 1020 ? "afternoon" : "evening";
      bucket[bk][0]++;
      if (!isSkip(o)) bucket[bk][1] += o.status === "done" ? 1 : 0.5;
      if (isSkip(o)) {
        const r = o.reason || (o.status === "didnt_work" ? "Didn't work" : "No reason");
        reasons[r] = (reasons[r] ?? 0) + 1;
        skipped[b.title] = (skipped[b.title] ?? 0) + 1;
      }
    });
  });
  Object.entries(area).forEach(([a, [n, d, sk]]) =>
    lines.push(`${a}: ${Math.round((100 * d) / n)}% of ${n} planned blocks done, ${sk} skipped.`),
  );
  Object.entries(bucket).forEach(([b, [n, d]]) => {
    if (n)
      lines.push(
        `${b[0]!.toUpperCase() + b.slice(1)} blocks: ${Math.round((100 * d) / n)}% done (${n} logged).`,
      );
  });
  const rs = Object.entries(reasons).sort((a, b) => b[1] - a[1]);
  if (rs.length) lines.push(`Skip reasons: ${rs.map(([r, c]) => `${r} (${c})`).join(", ")}.`);
  const rep = Object.entries(skipped)
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  if (rep.length)
    lines.push(`Repeatedly skipped: ${rep.map(([t, c]) => `"${t}" x${c}`).join("; ")}.`);
  if (unlogged) lines.push(`${unlogged} planned blocks were never logged.`);

  const w = history
    .map((h) => (h.wakeAt && TIME_RE.test(h.wakeAt) ? clockMinutes(h.wakeAt) : null))
    .filter((x): x is number => x != null);
  const bd = history.map((h) => bedMinutes(h.bedAt)).filter((x): x is number => x != null);
  const en = history.map((h) => h.energy).filter((x): x is number => !!x);
  const sl = history.map((h) => h.body?.sleepMin).filter((x): x is number => !!x);
  const ch = history.map((h) => h.body?.charge).filter((x): x is number => x != null);
  const sn = history
    .map((h) => (h.alarm ?? h.body?.alarm)?.snoozes)
    .filter((x): x is number => x != null);
  if (w.length)
    lines.push(`Average wake-up: ${fmtMinutes(avg(w))} (latest ${fmtMinutes(Math.max(...w))}).`);
  if (bd.length) lines.push(`Average bedtime: ${fmtMinutes(avg(bd))}.`);
  if (sl.length)
    lines.push(
      `Average sleep: ${Math.round(avg(sl)! / 6) / 10}h over ${sl.length} nights (shortest ${Math.round(Math.min(...sl) / 6) / 10}h).`,
    );
  if (ch.length) lines.push(`Average BioCharge: ${Math.round(avg(ch)!)}.`);
  if (sn.length) lines.push(`Average snoozes: ${avg(sn)!.toFixed(1)}.`);
  const ws = history
    .filter((h) => h.body?.sleepMin && h.plan)
    .map((h) => ({ s: h.body!.sleepMin!, p: dayStats(h).pct }))
    .filter((x): x is { s: number; p: number } => x.p !== null);
  const lo = ws.filter((x) => x.s < 390);
  const ok = ws.filter((x) => x.s >= 390);
  if (lo.length >= 2 && ok.length >= 2)
    lines.push(
      `Plan completion after under 6.5h sleep: ${Math.round(avg(lo.map((x) => x.p))!)}%, vs ${Math.round(avg(ok.map((x) => x.p))!)}% after 6.5h or more.`,
    );
  if (en.length)
    lines.push(
      `Energy average ${avg(en)!.toFixed(1)}/5; last three nights: ${history
        .slice(0, 3)
        .map((h) => h.energy || "–")
        .join(", ")}.`,
    );
  const un: Record<string, number> = {};
  history.forEach((h) =>
    (h.entries ?? []).forEach((e) => {
      un[e.area || "Other"] = (un[e.area || "Other"] ?? 0) + dur(e.start, e.end);
    }),
  );
  const us = Object.entries(un);
  if (us.length)
    lines.push(
      `Unplanned time logged: ${us.map(([a, m]) => `${a} ${Math.round(m / 6) / 10}h`).join(", ")}.`,
    );
  return { lines, days: used.length };
}

const isEmptyDay = (h: DayRecord) =>
  !h.plan &&
  !h.wakeAt &&
  !h.alarm &&
  !h.body &&
  !h.energy &&
  !h.notes &&
  !h.experiment &&
  !(h.entries ?? []).length &&
  !(h.didntWork ?? []).length &&
  !Object.values(h.reflection ?? {}).some(Boolean);

/** What actually happened the last 3 days, one line per day. */
export function recentTruth(history: DayRecord[]): string {
  return history
    .slice(0, 3)
    .map((h) => {
      if (isEmptyDay(h)) return `${h.date}: nothing logged.`;
      const parts: string[] = [];
      if (h.wakeAt) parts.push(`woke ${h.wakeAt}`);
      if (h.alarm) parts.push(alarmLine(h.alarm));
      if (h.body) parts.push(`body: ${bodyLine(h.body)}`);
      loggedBlocks(h).forEach(({ block: b, outcome: o }) => {
        if (!COUNTED.has(b.kind)) return;
        parts.push(
          `${b.start} ${b.title}: ${o ? o.status + (o.reason ? ` (${o.reason})` : "") : "not logged"}`,
        );
      });
      (h.entries ?? []).forEach((e) => parts.push(`${e.start}-${e.end} unplanned: ${e.title}`));
      if (h.energy) parts.push(`energy ${h.energy}/5`);
      Object.entries(h.reflection ?? {}).forEach(([q, a]) => {
        if (a) parts.push(`Q: ${q} A: ${str(a, 200)}`);
      });
      if (h.notes) parts.push(`notes: ${str(h.notes, 300)}`);
      if (h.experiment) parts.push(`planned experiment for next day: ${str(h.experiment, 160)}`);
      return `${h.date}: ${parts.join("; ")}`;
    })
    .join("\n");
}
