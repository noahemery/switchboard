import demoWeekdayPlan from "@fixtures/plans/demo-weekday.json";
import lightFridayPlan from "@fixtures/plans/light-friday.json";
import studentWeekdayPlan from "@fixtures/plans/student-weekday.json";
import precheckDayPlan from "@fixtures/plans/precheck-day.json";
import precheckReplanPlan from "@fixtures/plans/precheck-replan.json";
import saturdayGameDayPlan from "@fixtures/plans/saturday-game-day.json";
import { dumpFromPrompt, heuristicCapture } from "@/core/capture";
import { ESTIMATE_SCHEMA_TITLE, LABEL_SCHEMA_TITLE } from "@/core/food";
import type { Area, Place, PromptPair } from "@/core/types";
import type { LlmAdapter, LlmUsage } from "./types";

/** What the mock "reads" from any nutrition label photo (a made-up product). */
export const MOCK_LABEL = {
  readable: true,
  name: "Protein Bar, Peanut Butter",
  brand: "Demo Foods",
  servingLabel: "1 bar (60 g)",
  servingG: 60,
  kcal: 230,
  protein: 20,
  carbs: 24,
  fat: 8,
};

/** Canned model responses, keyed by fixture name (same names as tests/fixtures/director). */
export const planFixtures: Record<string, unknown> = {
  "demo-weekday": demoWeekdayPlan,
  "student-weekday": studentWeekdayPlan,
  "light-friday": lightFridayPlan,
  "saturday-game-day": saturdayGameDayPlan,
  "precheck-day": precheckDayPlan,
  "precheck-replan": precheckReplanPlan,
};

/** Plausible fixed token counts so usage logging works in mock mode. */
export const MOCK_USAGE: LlmUsage = { inputTokens: 3200, outputTokens: 1400 };
export const MOCK_MODEL = "mock";

/**
 * Mock LLM: returns a fresh copy of the named fixture plan, ignoring the prompt.
 * Plans hold clock times only (no dates), so the default demo plan fits any date for the
 * seeded demo user, whose mock calendar repeats the same events every day.
 */
export function createMockLlm(fixtureName = "demo-weekday"): LlmAdapter {
  const fixture = planFixtures[fixtureName];
  if (fixture === undefined) throw new Error(`Unknown plan fixture: ${fixtureName}`);
  return {
    async completeJson(prompt, schema) {
      if (schema.title === ESTIMATE_SCHEMA_TITLE)
        return { json: mockEstimate(prompt), usage: { ...MOCK_CAPTURE_USAGE }, model: MOCK_MODEL };
      if (schema.title === LABEL_SCHEMA_TITLE)
        return { json: { ...MOCK_LABEL }, usage: { ...MOCK_CAPTURE_USAGE }, model: MOCK_MODEL };
      if (isCaptureSchema(schema))
        return { json: mockCapture(prompt), usage: { ...MOCK_CAPTURE_USAGE }, model: MOCK_MODEL };
      return { json: structuredClone(fixture), usage: { ...MOCK_USAGE }, model: MOCK_MODEL };
    },
  };
}

export const MOCK_CAPTURE_USAGE: LlmUsage = { inputTokens: 900, outputTokens: 300 };

/** Capture calls use a schema with `items`; plan calls use `blocks`. */
const isCaptureSchema = (schema: Record<string, unknown>) => {
  const props = schema.properties as Record<string, unknown> | undefined;
  return !!props && "items" in props && !("blocks" in props);
};

/**
 * Mock brain dump parsing: reads the dump, today's date and time, areas, and saved places back
 * out of the capture prompt and runs the rule-based parser.
 */
function mockCapture(prompt: PromptPair) {
  const u = prompt.user;
  const now = u.match(/^Now: (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/m);
  const areaLine = u.match(/^Area keys: (.*)$/m)?.[1] ?? "";
  const areas: Area[] = [...areaLine.matchAll(/([\w-]+) \(([^)]*)\)/g)].map((m) => ({
    key: m[1]!,
    label: m[2]!,
  }));
  const placeBlock =
    u.split("Saved places:\n")[1]?.split("\n\n")[0]?.split("\nOpen tasks:")[0] ?? "";
  const places: Place[] = placeBlock
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l, i) => {
      const [name, kind, tags] = l.slice(2).split(" | ");
      return {
        id: `p${i}`,
        name: name ?? "",
        kind: kind ?? "other",
        tags: tags?.startsWith("tags: ") ? tags.slice(6).split(", ") : [],
      };
    });
  return heuristicCapture(dumpFromPrompt(u), {
    date: now?.[1] ?? "2026-01-01",
    time: now?.[2] ?? "09:00",
    areas,
    places,
  });
}

/**
 * Mock food estimate: matches the description against the foods listed in the prompt by name;
 * an unmatched description becomes one new item; a photo with no description is read as the
 * first listed food. Deterministic, for tests and mock mode.
 */
function mockEstimate(prompt: PromptPair) {
  const u = prompt.user;
  const desc = (u.match(/^Their description: (.*)$/m)?.[1] ?? "").trim().toLowerCase();
  const said = desc === "(none)" ? "" : desc;
  const foods = [
    ...u.matchAll(
      /^- (\S+) \| ([^|(]+?)(?: \([^)]*\))? \| 1 serving = [^|]+\| (\d+(?:\.\d+)?) kcal, (\d+(?:\.\d+)?) g protein, (\d+(?:\.\d+)?) g carbs, (\d+(?:\.\d+)?) g fat$/gm,
    ),
  ].map((m) => ({ id: m[1]!, name: m[2]!.trim() }));
  // Saved meals ("* Beef Burrito = 1 × id, 1 × id") named in the description come back as parts.
  const meals = [...u.matchAll(/^\* (.+?) = (.+)$/gm)].map((m) => ({
    name: m[1]!.toLowerCase(),
    parts: [...m[2]!.matchAll(/(\d+(?:\.\d+)?) × (\S+?)(?:,|$)/g)].map((p) => ({
      id: p[2]!,
      servings: Number(p[1]),
    })),
  }));
  const ate = meals.filter((m) => said.includes(m.name));
  const rest = ate.reduce((d, m) => d.replace(m.name, " "), said);
  const words = (name: string) =>
    name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4);
  const fromMeals = ate.flatMap((m) =>
    m.parts.flatMap((p) => {
      const f = foods.find((x) => x.id === p.id);
      return f ? [{ ...f, servings: p.servings }] : [];
    }),
  );
  const matched = [
    ...fromMeals,
    ...foods
      .filter(
        (f) => rest.includes(f.name.toLowerCase()) || words(f.name).some((w) => rest.includes(w)),
      )
      .filter((f) => !fromMeals.some((x) => x.id === f.id))
      .map((f) => ({ ...f, servings: 1 })),
  ];
  const listed = (f: { id: string; name: string; servings?: number }) => ({
    foodId: f.id,
    name: f.name,
    servings: f.servings ?? 1,
    kcal: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    confidence: "high",
  });
  if (matched.length) return { items: matched.map(listed) };
  if (said)
    return {
      items: [
        {
          foodId: null,
          name: said.charAt(0).toUpperCase() + said.slice(1, 60),
          servings: 1,
          servingLabel: "1 portion",
          kcal: 650,
          protein: 40,
          carbs: 60,
          fat: 24,
          confidence: "low",
        },
      ],
    };
  return { items: foods.slice(0, 1).map((f) => ({ ...listed(f), confidence: "medium" })) };
}
