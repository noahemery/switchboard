import { getEnv } from "@/server/env";
import { createAnthropicLlm } from "./anthropic";
import { createMockLlm } from "./mock";
import type { LlmAdapter } from "./types";

export type { LlmAdapter, LlmImage, LlmResult, LlmUsage } from "./types";

/**
 * Mock in MOCK_MODE or when no API key is set; tests never reach the real model.
 * `mockFixture` picks which canned plan the mock returns.
 */
export function getLlm(
  opts: { mockFixture?: string; cheap?: boolean; maxTokens?: number } = {},
): LlmAdapter {
  const env = getEnv();
  if (env.MOCK_MODE || !env.ANTHROPIC_API_KEY) return createMockLlm(opts.mockFixture);
  return createAnthropicLlm({
    apiKey: env.ANTHROPIC_API_KEY,
    // Brain dump parsing is a small job; it uses CHEAP_MODEL.
    model: opts.cheap ? env.CHEAP_MODEL : env.DIRECTOR_MODEL,
    ...(opts.cheap ? { maxTokens: 4000 } : {}),
    ...(opts.maxTokens ? { maxTokens: opts.maxTokens } : {}),
  });
}

/** True when getLlm() would return the real model. */
export function isRealLlm(): boolean {
  const env = getEnv();
  return !env.MOCK_MODE && !!env.ANTHROPIC_API_KEY;
}
