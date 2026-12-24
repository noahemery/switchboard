/**
 * T11 end to end on PGlite: the PreCheck day (plan, Didn't Work on stop one, replan with the
 * fallback), a brain dump that becomes a confirmed and routed plan, commitments and deadlines,
 * the Siri capture endpoint, and rule suggestions.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fx from "@fixtures/errands/precheck.json";
import { createMockCalendar } from "@/adapters/calendar/mock";
import type { LlmAdapter } from "@/adapters/llm";
import { createMockLlm, MOCK_USAGE } from "@/adapters/llm/mock";
import type { Block, PromptPair } from "@/core/types";
import type { Db } from "@/server/db/client";
import {
  confirmCapture,
  createCapture,
  dismissCapture,
  handleCaptureIngest,
  loadPendingCaptures,
  type CaptureDeps,
} from "@/server/capture";
import { generatePlan, loadContext, type DirectorDeps } from "@/server/director";
import { rotateIngestToken } from "@/server/ingest";
import { decideRuleSuggestion, refreshSuggestions } from "@/server/learn";
import { getDay } from "@/server/repos/days";
import { insertPlace, listPlaces, setTravelTime } from "@/server/repos/places";
import { getSettings, upsertSettings } from "@/server/repos/settings";
import { insertTask, listOpenTasks } from "@/server/repos/tasks";
import { didntWork, loadToday, planToday } from "@/server/today";
import { createTestDb, insertUser, type TestDb } from "../helpers/db";

const DATE = fx.date; // Thursday, America/New_York (UTC-4)
const NOON = new Date("2026-10-08T16:20:00Z"); // 12:20 local
const AT_STOP_ONE = new Date("2026-10-08T17:05:00Z"); // 13:05 local, PreCheck is running

let t: TestDb;
let db: Db;
let userId: string;
let now = NOON;

function spy(inner: LlmAdapter) {
  const prompts: PromptPair[] = [];
  const llm: LlmAdapter = {
    completeJson(p, s) {
      prompts.push(p);
      return inner.completeJson(p, s);
    },
  };
  return { llm, prompts };
}

const deps = (llm: LlmAdapter = createMockLlm("precheck-day")): DirectorDeps => ({
  db,
  llm,
  calendar: createMockCalendar("precheck-day"),
  now: () => now,
  limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
});
const captureDeps = (): CaptureDeps => ({
  db,
  llm: createMockLlm(),
  now: () => now,
  limits: { dailyCap: 8, monthlyBudgetUsd: 20 },
});

async function seedPlaces(withTasks: boolean) {
  await upsertSettings(db, {
    userId,
    ...fx.settings,
    drive: "steady",
    onboardedAt: new Date(),
  });
  for (const p of fx.places)
    await insertPlace(db, {
      id: p.id,
      userId,
      name: p.name,
      kind: p.kind,
      tags: p.tags,
      hours: p.hours as Record<string, Array<[string, string]>> | null,
    });
  for (const [a, b, m] of fx.travel)
    await setTravelTime(db, userId, a as string, b as string, m as number);
  if (withTasks)
    for (const task of fx.tasks)
      await insertTask(db, { ...task, userId, kind: task.kind as "errand" | "work" });
}

beforeEach(async () => {
  t = await createTestDb();
  db = t.db;
  userId = (await insertUser(db, "sam@example.edu", "Sam")).id;
  now = NOON;
});
afterEach(async () => {
  await t.close();
});

describe("the PreCheck day", () => {
  it("plans the run in order, then replans from stop one with the Staples fallback", async () => {
    await seedPlaces(true);
    const first = spy(createMockLlm("precheck-day"));
    const v1 = await generatePlan(userId, DATE, {}, deps(first.llm));
    expect(v1.repairs).toEqual([]);
    expect(first.prompts[0]!.user).toContain(
      "Suggested errand route, starting at Home around 12:15p:",
    );
    const errands = v1.plan.blocks.filter((b) => b.kind === "errand").map((b) => b.title);
    expect(errands).toEqual(["Get PreCheck", "Pick up prescriptions", "Get gas"]);

    now = AT_STOP_ONE;
    const stopOne = v1.plan.blocks.findIndex((b) => b.title === "Get PreCheck");
    const second = spy(createMockLlm("precheck-replan"));
    const r = await didntWork(
      deps(second.llm),
      userId,
      DATE,
      stopOne,
      "They stopped doing PreCheck here",
    );
    expect(r).toEqual({ ok: true, version: 2 });
    const prompt = second.prompts[0]!.user;
    expect(prompt).toContain("It is now 13:05.");
    expect(prompt).toContain("Suggested errand route, starting at UPS Store around 1:05p:");
    expect(prompt).toMatch(/Get PreCheck at Staples .*fallback place/);

    const today = await loadToday(db, userId, now);
    const lines = today.plan!.blocks.map((b: Block) => `${b.start}-${b.end} ${b.title}`);
    expect(lines).toContain("12:55-13:05 Get PreCheck");
    expect(today.outcomes[String(stopOne)]).toMatchObject({ status: "didnt_work" });
    const staples = fx.places.find((p) => p.name === "Staples")!.id;
    expect(today.plan!.blocks.find((b: Block) => b.start === "13:40")).toMatchObject({
      title: "Get PreCheck",
      placeId: staples,
    });

    // At shutdown, the failed stop becomes a one-tap rule.
    const suggestions = await refreshSuggestions(db, userId, now);
    expect(suggestions.map((s) => s.text)).toContain(
      "UPS Store: They stopped doing PreCheck here.",
    );
    const s = suggestions.find((x) => x.source === "didnt_work")!;
    expect(await decideRuleSuggestion(db, userId, s.id, true)).toEqual({ ok: true });
    expect((await getSettings(db, userId))?.rules).toContain(s.text);
    expect((await decideRuleSuggestion(db, userId, s.id, false)).ok).toBe(false);
    // Never suggested again.
    expect((await refreshSuggestions(db, userId, now)).map((x) => x.text)).not.toContain(s.text);
  });
});

/** A stand-in Director that schedules the suggested route from the prompt, plus the events. */
function routeFollower(): LlmAdapter {
  const to24 = (t: string) => {
    const m = t.match(/(\d+):(\d{2})([ap])/)!;
    let h = Number(m[1]) % 12;
    if (m[3] === "p") h += 12;
    return `${String(h).padStart(2, "0")}:${m[2]}`;
  };
  return {
    async completeJson(prompt) {
      const blocks: Array<Record<string, unknown>> = [
        {
          start: "09:00",
          end: "10:15",
          title: "BIO 210",
          area: "school",
          kind: "fixed",
          taskId: null,
          reason: "",
        },
        {
          start: "11:00",
          end: "12:15",
          title: "CHE 230",
          area: "school",
          kind: "fixed",
          taskId: null,
          reason: "",
        },
      ];
      const re =
        /\d+\) (.+?) at (.+?) \(placeId=([\w-]+), taskId=([\w-]+)\), about (\S+) to (\S+);/g;
      for (const m of prompt.user.matchAll(re))
        blocks.push({
          start: to24(m[5]!),
          end: to24(m[6]!),
          title: m[1]!,
          area: "personal",
          kind: "errand",
          taskId: m[4]!,
          reason: `At ${m[2]}.`,
          ...{ placeId: m[3]! },
        });
      return {
        json: {
          headline: "Errands after class.",
          top3: [],
          blocks,
          headsUp: [],
          learned: [],
          reading: null,
        },
        usage: { ...MOCK_USAGE },
        model: "route-follower",
      };
    },
  };
}

describe("brain dump", () => {
  it("becomes a confirmed, routed plan", async () => {
    await seedPlaces(false);
    const r = await createCapture(captureDeps(), userId, fx.brainDump);
    if (!r.ok) throw new Error(r.error);
    expect(r.capture.items.map((i) => i.title)).toEqual([
      "Get PreCheck",
      "Pick up prescriptions",
      "Get gas",
    ]);
    expect(r.capture.newPlaces).toEqual([]);
    expect(await loadPendingCaptures(db, userId)).toHaveLength(1);

    // The user edits an estimate on the confirm screen.
    const edited = r.capture.items.map((i) =>
      i.title === "Get PreCheck" ? { ...i, estimateMin: 30 } : i,
    );
    const c = await confirmCapture(db, userId, r.capture.id, edited, [], now);
    expect(c).toEqual({
      ok: true,
      summary: { tasks: 3, commitments: 0, deadlines: 0, studyBlocks: 0, placesAdded: 0 },
    });
    expect((await confirmCapture(db, userId, r.capture.id, edited, [], now)).ok).toBe(false);
    const tasks = await listOpenTasks(db, userId);
    const pre = tasks.find((x) => x.title === "Get PreCheck")!;
    expect(pre).toMatchObject({ kind: "errand", estimateMin: 30 });
    expect(pre.fallbackPlaceIds).toEqual([fx.places.find((p) => p.name === "Staples")!.id]);

    const plan = await generatePlan(userId, DATE, {}, deps(routeFollower()));
    expect(plan.repairs).toEqual([]);
    const route = plan.plan.blocks.filter((b) => b.kind === "errand");
    expect(route.map((b) => b.title)).toEqual(["Get PreCheck", "Pick up prescriptions", "Get gas"]);
    expect(route.map((b) => b.taskId)).toEqual(
      ["Get PreCheck", "Pick up prescriptions", "Get gas"].map(
        (n) => tasks.find((x) => x.title === n)!.id,
      ),
    );
    expect(route[0]!.start >= "12:15").toBe(true);
  });

  it("adds commitments as fixed events and an exam as study blocks before it", async () => {
    await seedPlaces(false);
    const r = await createCapture(
      captureDeps(),
      userId,
      "Lakeside for a couple hours this afternoon, then watching the State game at a bar tonight. BIO 210 exam Monday night",
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.capture.items.map((i) => i.kind)).toEqual(["commitment", "commitment", "deadline"]);
    const items = r.capture.items.map((i) =>
      i.title === "Lakeside"
        ? { ...i, durationMin: 180, place: { name: "Lakeside", placeId: null } }
        : i,
    );
    const c = await confirmCapture(
      db,
      userId,
      r.capture.id,
      items,
      [{ name: "Lakeside", kind: "other", minutesFromHome: 15 }],
      now,
    );
    expect(c).toEqual({
      ok: true,
      summary: { tasks: 0, commitments: 2, deadlines: 1, studyBlocks: 3, placesAdded: 1 },
    });
    const day = await getDay(db, userId, DATE);
    expect(day?.commitments).toEqual([
      expect.objectContaining({ title: "Lakeside", start: "14:00", end: "17:00" }),
      expect.objectContaining({
        title: "Watching the State game at a bar",
        start: "19:00",
        end: "22:00",
      }),
    ]);
    expect((await getDay(db, userId, "2026-10-12"))?.commitments).toEqual([
      expect.objectContaining({ title: "BIO 210 exam", start: "19:00", end: "21:00" }),
    ]);
    const study = (await listOpenTasks(db, userId)).filter((x) => x.title.startsWith("Study for"));
    expect(study.map((x) => [x.due, x.high])).toEqual([
      ["2026-10-08", false],
      ["2026-10-10", false],
      ["2026-10-11", true],
    ]);
    expect((await listPlaces(db, userId)).some((p) => p.name === "Lakeside")).toBe(true);

    // The Director sees commitments as calendar events; a plan without them gets them reinserted.
    const { ctx } = await loadContext(
      { db, calendar: createMockCalendar("precheck-day") },
      userId,
      DATE,
    );
    expect(ctx.events.map((e) => e.title)).toContain("Lakeside");
    expect(ctx.upcoming.map((e) => e.title)).toContain("BIO 210 exam");
    const plan = await generatePlan(userId, DATE, {}, deps(createMockLlm("precheck-day")));
    expect(plan.plan.blocks.find((b) => b.title === "Lakeside")).toMatchObject({
      kind: "fixed",
      start: "14:00",
      end: "17:00",
    });

    // The corrected guess is a rule suggestion.
    const s = await refreshSuggestions(db, userId, now);
    expect(s.map((x) => x.text)).toContain(`"Lakeside" takes about 180 minutes.`);
  });

  it("can be dismissed, and an empty dump is refused", async () => {
    expect((await createCapture(captureDeps(), userId, "   ")).ok).toBe(false);
    const r = await createCapture(captureDeps(), userId, "call the dentist");
    if (!r.ok) throw new Error(r.error);
    expect(await dismissCapture(db, userId, r.capture.id)).toBe(true);
    expect(await loadPendingCaptures(db, userId)).toEqual([]);
  });

  it("falls back to the rule-based parser when the model fails", async () => {
    const broken: LlmAdapter = { completeJson: () => Promise.reject(new Error("down")) };
    const r = await createCapture(
      { ...captureDeps(), llm: broken },
      userId,
      "BIO 210 exam Monday night",
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.capture.items[0]).toMatchObject({ kind: "deadline" });
  });

  it("records typed replan notes for learning", async () => {
    await seedPlaces(true);
    await planToday(deps(), userId, "generate");
    now = AT_STOP_ONE;
    await planToday(
      deps(createMockLlm("precheck-replan")),
      userId,
      "replan",
      "Lab always runs long on Thursdays",
      {
        fromUser: true,
      },
    );
    expect((await getDay(db, userId, DATE))?.replanNotes).toEqual([
      expect.objectContaining({ note: "Lab always runs long on Thursdays" }),
    ]);
    expect((await refreshSuggestions(db, userId, now)).map((x) => x.text)).toContain(
      "Lab always runs long on Thursdays.",
    );
  });
});

describe("Siri capture endpoint", () => {
  const post = (body: string, token?: string, type = "application/json") =>
    new Request("http://x/api/ingest/capture", {
      method: "POST",
      headers: { "content-type": type, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body,
    });
  const ingest = (req: Request) =>
    handleCaptureIngest(req, { getDb: () => db, captureDeps: () => captureDeps() });

  it("saves a pending capture with the body-ingest token and answers for Siri", async () => {
    await seedPlaces(false);
    const token = await rotateIngestToken(db, userId);
    const res = await ingest(post(JSON.stringify({ text: fx.brainDump }), token));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      items: 3,
      message: "Got it: 3 items. Open Switchboard to confirm.",
    });
    const pending = await loadPendingCaptures(db, userId);
    expect(pending[0]?.source).toBe("siri");
    const plain = await ingest(post("buy stamps", token, "text/plain"));
    expect((await plain.json()).items).toBe(1);
  });

  it("refuses bad tokens, empty text, and huge bodies", async () => {
    const token = await rotateIngestToken(db, userId);
    expect((await ingest(post("{}", "sb_wrong"))).status).toBe(401);
    expect((await ingest(post(JSON.stringify({ text: " " }), token))).status).toBe(400);
    expect((await ingest(post("x".repeat(10_001), token))).status).toBe(413);
  });
});
