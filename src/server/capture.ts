/**
 * Brain dump capture: parse free text into draft items (the model with CHEAP_MODEL, or the
 * rule-based parser in mock mode, when the budget is used up, or when the model fails), keep
 * them as a pending capture, and on confirm write tasks, commitments, and study blocks. Siri
 * captures arrive through /api/ingest/capture with the body-ingest token and wait in the same
 * pending list.
 */
import { getLlm, type LlmAdapter } from "@/adapters/llm";
import {
  buildCapturePrompt,
  captureJsonSchema,
  confirmPlan,
  heuristicCapture,
  MAX_CAPTURE_TEXT,
  newPlaces,
  parseCapture,
  parseCommitments,
  type CaptureContext,
  type CaptureItem,
} from "@/core/capture";
import { cleanMinutes, PLACE_KINDS } from "@/core/onboarding";
import { instantToLocal } from "@/core/time";
import type { Place } from "@/core/types";
import type { Db } from "@/server/db/client";
import { authenticateIngestToken } from "@/server/ingest";
import {
  finishCapture,
  getCapture,
  insertCapture,
  listPendingCaptures,
} from "@/server/repos/captures";
import { updateDay } from "@/server/repos/days";
import { insertPlace, listPlaces, setTravelTime } from "@/server/repos/places";
import { getSettings } from "@/server/repos/settings";
import { insertTask, listOpenTasks, updateTaskLinks } from "@/server/repos/tasks";
import { checkUsage, recordCall, type UsageLimits } from "@/server/usage";

export interface CaptureDeps {
  db: Db;
  llm: LlmAdapter;
  now: () => Date;
  limits: UsageLimits;
}

/** What the confirm screen shows. */
export interface CaptureView {
  id: string;
  rawText: string;
  source: string;
  createdAt: string;
  items: CaptureItem[];
  warnings: string[];
  /** Places mentioned that are not saved yet. */
  newPlaces: string[];
}

interface StoredParsed {
  items: CaptureItem[];
  warnings: string[];
  source: string;
  original?: CaptureItem[];
  edits?: unknown[];
}

const toPlace = (p: Awaited<ReturnType<typeof listPlaces>>[number]): Place => ({
  id: p.id,
  name: p.name,
  kind: p.kind,
  address: p.address,
  tags: p.tags,
  hours: (p.hours ?? null) as Place["hours"],
});

async function captureContext(
  db: Db,
  userId: string,
  now: Date,
): Promise<CaptureContext & { tz: string }> {
  const [s, placeRows, open] = await Promise.all([
    getSettings(db, userId),
    listPlaces(db, userId),
    listOpenTasks(db, userId),
  ]);
  const tz = s?.tz ?? "UTC";
  const local = instantToLocal(now, tz);
  return {
    tz,
    date: local.date,
    time: local.time,
    places: placeRows.map(toPlace),
    areas: s?.areas ?? [],
    taskTitles: open.map((t) => t.title),
  };
}

function toView(row: Awaited<ReturnType<typeof getCapture>> & object): CaptureView {
  const p = (row.parsed ?? { items: [], warnings: [], source: "app" }) as StoredParsed;
  return {
    id: row.id,
    rawText: row.rawText,
    source: p.source ?? "app",
    createdAt: row.createdAt.toISOString(),
    items: p.items ?? [],
    warnings: p.warnings ?? [],
    newPlaces: newPlaces(p.items ?? []),
  };
}

export type CaptureResult = { ok: true; capture: CaptureView } | { ok: false; error: string };

/**
 * Parses a brain dump and saves it as a pending capture. Uses the model unless the monthly
 * budget is used up (then, and on any model failure, the rule-based parser), so a dump is never
 * lost. Brain dumps do not count against the daily plan cap.
 */
export async function createCapture(
  deps: CaptureDeps,
  userId: string,
  text: string,
  source: "app" | "siri" | "onboarding" = "app",
): Promise<CaptureResult> {
  const clean = text.replace(/\r/g, "").trim().slice(0, MAX_CAPTURE_TEXT);
  if (!clean) return { ok: false, error: "Type or say what is on your mind first." };
  const { db } = deps;
  const now = deps.now();
  const ctx = await captureContext(db, userId, now);
  const warnings: string[] = [];
  let raw: unknown = null;
  const block = await checkUsage(db, userId, ctx.date, now, {
    ...deps.limits,
    dailyCap: Number.MAX_SAFE_INTEGER,
  });
  if (!block) {
    try {
      const res = await deps.llm.completeJson(buildCapturePrompt(clean, ctx), captureJsonSchema());
      await recordCall(db, userId, ctx.date, res.model, res.usage);
      raw = res.json;
    } catch (err) {
      console.warn("Capture model call failed; using the rule-based parser", err);
    }
  }
  let parsed = parseCapture(raw, ctx);
  if (!parsed.items.length) {
    parsed = parseCapture(heuristicCapture(clean, ctx), ctx);
    if (raw !== null) warnings.push("The quick parser read this one; check it over.");
  }
  if (!parsed.items.length)
    parsed = parseCapture({ items: [{ kind: "task", title: clean.slice(0, 120) }] }, ctx);
  const items = parsed.items;
  const row = await insertCapture(db, {
    userId,
    rawText: clean,
    parsed: {
      items,
      original: items,
      warnings: [...warnings, ...parsed.warnings],
      source,
    } satisfies StoredParsed,
  });
  return { ok: true, capture: toView(row) };
}

export async function loadPendingCaptures(db: Db, userId: string): Promise<CaptureView[]> {
  return (await listPendingCaptures(db, userId)).map(toView);
}

export interface NewPlaceInput {
  name: string;
  kind?: string;
  minutesFromHome?: number | string | null;
}

export interface ConfirmSummary {
  tasks: number;
  commitments: number;
  deadlines: number;
  studyBlocks: number;
  placesAdded: number;
}

export type ConfirmResult = { ok: true; summary: ConfirmSummary } | { ok: false; error: string };

/**
 * Confirms a pending capture with the user's edits. New places are added first (with a rough
 * travel time from home when given), then the edited items are re-validated against the saved
 * places and written: tasks with place, fallbacks, dependencies, and windows; commitments on
 * their day; deadlines as an event plus study tasks on the days before.
 */
export async function confirmCapture(
  db: Db,
  userId: string,
  id: string,
  edited: unknown[],
  places: NewPlaceInput[],
  now: Date,
): Promise<ConfirmResult> {
  const row = await getCapture(db, userId, id);
  if (!row || row.status !== "pending")
    return { ok: false, error: "That brain dump was already handled." };
  const stored = (row.parsed ?? {}) as StoredParsed;

  // Quick-add places the dump mentioned that are not saved yet.
  const existing = await listPlaces(db, userId);
  const home = existing.find((p) => p.kind === "home");
  let placesAdded = 0;
  for (const np of places.slice(0, 10)) {
    const name = np.name.replace(/\s+/g, " ").trim().slice(0, 60);
    if (!name || existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) continue;
    const kind = (PLACE_KINDS as readonly string[]).includes(String(np.kind)) ? np.kind! : "other";
    const p = await insertPlace(db, { userId, name, kind: kind === "home" ? "other" : kind });
    existing.push(p);
    placesAdded++;
    const m = cleanMinutes(np.minutesFromHome);
    if (home && m !== null) await setTravelTime(db, userId, home.id, p.id, m);
  }

  // Re-validate the edited items with place names matched against what is saved now.
  const ctx = await captureContext(db, userId, now);
  const raw = edited.map((e) => {
    const it = (typeof e === "object" && e !== null ? e : {}) as Partial<CaptureItem>;
    return {
      ...it,
      place: it.place?.name ?? null,
      fallbacks: (it.fallbacks ?? []).map((f) => f?.name).filter(Boolean),
    };
  });
  const { items } = parseCapture({ items: raw }, ctx);
  if (!items.length) return { ok: false, error: "There is nothing left to add." };
  const plan = confirmPlan(items, ctx.date, ctx.areas, stored.original ?? stored.items ?? []);

  // Claim the capture first so a double tap cannot write everything twice.
  const claimed = await finishCapture(db, userId, id, "confirmed", {
    ...stored,
    items,
    edits: plan.edits,
  });
  if (!claimed) return { ok: false, error: "That brain dump was already handled." };

  const ids: string[] = [];
  for (const t of plan.tasks) {
    const r = await insertTask(db, {
      userId,
      title: t.title.slice(0, 200),
      area: t.area,
      estimateMin: t.estimateMin,
      due: t.due,
      high: t.high,
      note: t.note,
      kind: t.kind,
      placeId: t.placeId,
      fallbackPlaceIds: t.fallbackPlaceIds,
      windowStart: t.windowStart,
      windowEnd: t.windowEnd,
    });
    ids.push(r.id);
  }
  for (let i = 0; i < plan.tasks.length; i++) {
    const d = plan.tasks[i]!.dependsOn;
    if (d !== null && ids[d]) await updateTaskLinks(db, userId, ids[i]!, { dependsOn: ids[d]! });
  }
  const byDate = new Map<string, typeof plan.commitments>();
  for (const c of plan.commitments) byDate.set(c.date, [...(byDate.get(c.date) ?? []), c]);
  for (const [date, list] of byDate)
    await updateDay(db, userId, date, (day) => ({
      patch: {
        commitments: [
          ...parseCommitments(day.commitments),
          ...list.map((c) => ({ id: crypto.randomUUID(), ...c.commitment })),
        ],
      },
      result: null,
    }));
  return { ok: true, summary: { ...plan.counts, placesAdded } };
}

export async function dismissCapture(db: Db, userId: string, id: string): Promise<boolean> {
  return finishCapture(db, userId, id, "dismissed");
}

/* ---------- Siri Shortcut endpoint ---------- */

export const MAX_CAPTURE_BYTES = 10_000;
const json = (status: number, payload: object) => Response.json(payload, { status });

/** Text from a Shortcut body: plain text, a JSON string, or { text }. */
export function captureTextFromBody(body: string, contentType: string | null): string {
  const t = body.trim();
  if (contentType?.includes("json") || t.startsWith("{") || t.startsWith('"')) {
    try {
      const v = JSON.parse(t) as unknown;
      if (typeof v === "string") return v;
      if (v && typeof v === "object" && typeof (v as { text?: unknown }).text === "string")
        return (v as { text: string }).text;
    } catch {
      // Not JSON: treat as text.
    }
  }
  return t;
}

export interface CaptureIngestDeps {
  getDb: () => Db;
  captureDeps: (db: Db) => CaptureDeps;
}

/**
 * POST /api/ingest/capture: same token as body ingest. Saves a pending capture and answers with
 * a short `message` Siri can speak.
 */
export async function handleCaptureIngest(
  req: Request,
  deps: CaptureIngestDeps,
): Promise<Response> {
  const body = await req.text();
  if (body.length > MAX_CAPTURE_BYTES)
    return json(413, { ok: false, error: "too_large", message: "That is too long to save." });
  const db = deps.getDb();
  const userId = await authenticateIngestToken(db, req.headers);
  if (!userId)
    return json(401, {
      ok: false,
      error: "unauthorized",
      message: "Switchboard did not recognize this Shortcut. Paste a new token from Settings.",
    });
  const text = captureTextFromBody(body, req.headers.get("content-type"));
  const r = await createCapture(deps.captureDeps(db), userId, text, "siri");
  if (!r.ok) return json(400, { ok: false, error: "empty", message: r.error });
  const n = r.capture.items.length;
  return json(200, {
    ok: true,
    id: r.capture.id,
    items: n,
    message: `Got it: ${n} item${n === 1 ? "" : "s"}. Open Switchboard to confirm.`,
  });
}

export function defaultCaptureDeps(db: Db, limits: UsageLimits, now: () => Date): CaptureDeps {
  return { db, llm: getLlm({ cheap: true }), now, limits };
}
