/**
 * Plan schema: zod for strict validation, plus a JSON Schema export used as the LLM tool input.
 * Same shape as v4 (with "verse" renamed to "reading").
 */
import { z } from "zod";
import { TIME_RE } from "./time";
import { BLOCK_KINDS, type JsonSchema, type Plan } from "./types";

export const LIMITS = {
  headline: 240,
  top3: 3,
  top3Item: 160,
  blocks: 48,
  title: 120,
  area: 40,
  taskId: 80,
  reason: 220,
  headsUp: 8,
  headsUpItem: 240,
  learned: 3,
  learnedItem: 240,
  reference: 60,
  text: 900,
  explanation: 700,
} as const;

const hhmm = z.string().regex(TIME_RE, "must be HH:MM (24-hour)");

export const blockSchema = z.object({
  start: hhmm,
  end: hhmm,
  title: z.string().min(1).max(LIMITS.title),
  area: z.string().max(LIMITS.area),
  kind: z.enum(BLOCK_KINDS),
  taskId: z.string().min(1).max(LIMITS.taskId).nullable(),
  reason: z.string().max(LIMITS.reason),
  placeId: z.string().min(1).max(LIMITS.taskId).nullable().optional(),
});

export const readingSchema = z.object({
  reference: z.string().min(1).max(LIMITS.reference),
  text: z.string().min(1).max(LIMITS.text),
  explanation: z.string().max(LIMITS.explanation),
});

export const planSchema = z.object({
  headline: z.string().max(LIMITS.headline),
  top3: z.array(z.string().max(LIMITS.top3Item)).max(LIMITS.top3),
  blocks: z.array(blockSchema).min(1).max(LIMITS.blocks),
  headsUp: z.array(z.string().max(LIMITS.headsUpItem)).max(LIMITS.headsUp),
  learned: z.array(z.string().max(LIMITS.learnedItem)).max(LIMITS.learned),
  reading: readingSchema.nullable(),
});

// Compile-time check that the schema and the Plan type agree.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const planTypeMatches: Same<z.infer<typeof planSchema>, Plan> = true;
void planTypeMatches;

/** JSON Schema for the LLM tool input. */
export function planJsonSchema(): JsonSchema {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(planSchema) as JsonSchema;
  void _ignored;
  return rest;
}
