import Anthropic from "@anthropic-ai/sdk";
import type { LlmAdapter } from "./types";

const TOOL_NAME = "submit_plan";

/**
 * Anthropic adapter: the structured output arrives as the input of a single tool call.
 * Current models (Sonnet 5.5, Opus 5.5) reject a forced tool_choice, so the tool is offered
 * with tool_choice auto and the prompt asks for it; a plain JSON text reply is accepted too.
 * The static system prompt is marked for prompt caching.
 */
export function createAnthropicLlm(opts: {
  apiKey: string;
  model: string;
  maxTokens?: number;
}): LlmAdapter {
  const client = new Anthropic({ apiKey: opts.apiKey });
  return {
    async completeJson(prompt, schema, call) {
      const ask = `${prompt.user}\n\nSubmit your answer by calling the ${TOOL_NAME} tool.`;
      const images = call?.images ?? [];
      const res = await client.messages.create({
        model: opts.model,
        max_tokens: opts.maxTokens ?? 16000,
        system: [{ type: "text", text: prompt.system, cache_control: { type: "ephemeral" } }],
        messages: [
          {
            role: "user",
            content: images.length
              ? [
                  ...images.map((img) => ({
                    type: "image" as const,
                    source: { type: "base64" as const, media_type: img.mediaType, data: img.data },
                  })),
                  { type: "text" as const, text: ask },
                ]
              : ask,
          },
        ],
        tools: [
          {
            name: TOOL_NAME,
            description: "Submit the structured result.",
            input_schema: schema as Anthropic.Tool.InputSchema,
          },
        ],
        tool_choice: { type: "auto" },
      });
      const u = res.usage;
      const cacheWrite = u.cache_creation_input_tokens ?? 0;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const usage = {
        inputTokens: u.input_tokens + cacheWrite + cacheRead,
        outputTokens: u.output_tokens,
        cacheWriteTokens: cacheWrite,
        cacheReadTokens: cacheRead,
      };
      const out = { usage, model: res.model ?? opts.model };
      const tool = res.content.find((b) => b.type === "tool_use");
      if (tool && tool.type === "tool_use") return { ...out, json: tool.input };
      const text = res.content
        .filter((b) => b.type === "text")
        .map((b) => (b.type === "text" ? b.text : ""))
        .join("");
      const match = text.match(/\{[\s\S]*\}/);
      // Unparseable output goes back as a string so validation fails and the retry kicks in.
      if (!match) return { ...out, json: text };
      try {
        return { ...out, json: JSON.parse(match[0]) as unknown };
      } catch {
        return { ...out, json: text };
      }
    },
  };
}
