/**
 * Runs the Director on a fixture from the CLI:
 *
 *   npm run plan:demo -- --fixture student-weekday
 *   npm run plan:demo -- --fixture light-friday --json
 *   npm run plan:demo -- --fixture student-weekday --from-now 14:00 --note "Acme ran late"
 *
 * Flow: load fixture -> buildPrompt -> llm.completeJson -> validatePlan (one retry with the
 * error list if invalid) -> print. Uses the mock LLM unless ANTHROPIC_API_KEY is set and
 * MOCK_MODE is not 1. Exits non-zero when the plan is invalid.
 */
import nextEnv from "@next/env";
import { parseArgs } from "node:util";

nextEnv.loadEnvConfig(process.cwd());

async function main() {
  const { values } = parseArgs({
    options: {
      fixture: { type: "string", default: "student-weekday" },
      "from-now": { type: "string" },
      note: { type: "string" },
      json: { type: "boolean", default: false },
      "show-prompt": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const fixture = values.fixture ?? "student-weekday";

  // Imported after env load so getEnv() sees .env.local.
  const { loadDirectorFixture } = await import("../tests/fixtures/director");
  const { buildPrompt, buildRetryPrompt } = await import("@/core/prompt");
  const { validatePlan } = await import("@/core/validate");
  const { planJsonSchema } = await import("@/core/plan-schema");
  const { dayLabel, fmt12 } = await import("@/core/time");
  const { getLlm, isRealLlm } = await import("@/adapters/llm");

  let ctx;
  try {
    ctx = loadDirectorFixture(fixture);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
  const opts = { fromNow: values["from-now"], note: values.note };
  const real = isRealLlm();
  const llm = getLlm({ mockFixture: fixture });
  const schema = planJsonSchema();

  const prompt = buildPrompt(ctx, opts);
  if (values["show-prompt"])
    console.log(`--- system ---\n${prompt.system}\n--- user ---\n${prompt.user}\n`);

  const log = (s: string) => console.error(`[plan:demo] ${s}`);
  log(`Fixture ${fixture}, ${real ? "real model" : "mock LLM"}.`);
  let result = validatePlan((await llm.completeJson(prompt, schema)).json, ctx, opts);
  if (!result.ok) {
    log(`Plan invalid, retrying once:\n  - ${result.errors.join("\n  - ")}`);
    result = validatePlan(
      (await llm.completeJson(buildRetryPrompt(prompt, result.errors), schema)).json,
      ctx,
      opts,
    );
  }
  if (!result.ok) {
    console.error(`Planning failed:\n  - ${result.errors.join("\n  - ")}`);
    process.exit(1);
  }

  const { plan, repairs } = result;
  if (values.json) {
    console.log(JSON.stringify({ plan, repairs }, null, 2));
    return;
  }
  const out: string[] = [];
  out.push(`${ctx.user.name}, ${dayLabel(ctx.date)} (${ctx.date}, ${ctx.settings.tz})`);
  out.push(plan.headline, "");
  out.push("Top 3:", ...plan.top3.map((t, i) => `  ${i + 1}. ${t}`), "");
  out.push("Timeline:");
  for (const b of plan.blocks) {
    const when = `${fmt12(b.start).padStart(6)}-${fmt12(b.end).padEnd(6)}`;
    const tag = `[${b.kind}${b.area ? `, ${b.area}` : ""}${b.taskId ? `, ${b.taskId}` : ""}]`;
    out.push(`  ${when}  ${b.title} ${tag}${b.reason ? `\n                   ${b.reason}` : ""}`);
  }
  if (plan.headsUp.length) out.push("", "Heads Up:", ...plan.headsUp.map((h) => `  - ${h}`));
  if (plan.learned.length) out.push("", "What Changed:", ...plan.learned.map((h) => `  - ${h}`));
  if (plan.reading)
    out.push(
      "",
      `Reading: ${plan.reading.reference}`,
      `  ${plan.reading.text}`,
      `  ${plan.reading.explanation}`,
    );
  out.push(
    "",
    `Repairs (${repairs.length}):`,
    ...(repairs.length ? repairs : ["none"]).map((r) => `  - ${r}`),
  );
  out.push("", "Valid plan.");
  console.log(out.join("\n"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
