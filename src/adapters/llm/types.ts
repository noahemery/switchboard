import type { JsonSchema, PromptPair } from "@/core/types";

/** Token counts for one model call. inputTokens includes cached and cache-write tokens. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  /** Part of inputTokens written to the prompt cache. */
  cacheWriteTokens?: number;
  /** Part of inputTokens read from the prompt cache. */
  cacheReadTokens?: number;
}

export interface LlmResult {
  /** The model's structured output as raw JSON. Callers must validate it. */
  json: unknown;
  usage: LlmUsage;
  /** Model id that served the call ("mock" for the mock adapter). */
  model: string;
}

/** A photo sent with the prompt (base64, no data: prefix). */
export interface LlmImage {
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  data: string;
}

export interface LlmAdapter {
  completeJson(
    prompt: PromptPair,
    schema: JsonSchema,
    opts?: { images?: LlmImage[] },
  ): Promise<LlmResult>;
}
