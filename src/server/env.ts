import { z } from "zod";

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined));

export const envSchema = z.object({
  MOCK_MODE: z
    .string()
    .optional()
    .transform((v) => v === "1" || v === "true"),
  DATABASE_URL: optional,
  AUTH_SECRET: optional,
  AUTH_GOOGLE_ID: optional,
  AUTH_GOOGLE_SECRET: optional,
  ADMIN_EMAILS: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  TOKEN_ENC_KEY: optional,
  ANTHROPIC_API_KEY: optional,
  DIRECTOR_MODEL: optional.transform((v) => v ?? "claude-sonnet-5-5"),
  CHEAP_MODEL: optional.transform((v) => v ?? "claude-haiku-4-5-20251001"),
  MONTHLY_LLM_BUDGET_USD: optional.transform((v, ctx) => {
    if (v === undefined) return 20;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) {
      ctx.addIssue({
        code: "custom",
        message: "MONTHLY_LLM_BUDGET_USD must be a non-negative number",
      });
      return z.NEVER;
    }
    return n;
  }),
  DAILY_PLAN_CAP: optional.transform((v, ctx) => {
    if (v === undefined) return 8;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) {
      ctx.addIssue({ code: "custom", message: "DAILY_PLAN_CAP must be a whole number, 0 or more" });
      return z.NEVER;
    }
    return n;
  }),
  VAPID_PUBLIC_KEY: optional,
  VAPID_PRIVATE_KEY: optional,
  VAPID_SUBJECT: optional,
  CRON_SECRET: optional,
  /** Mock mode only: ISO instant the server clock starts from (e2e tests). */
  MOCK_NOW: optional.transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (Number.isNaN(Date.parse(v))) {
      ctx.addIssue({ code: "custom", message: "MOCK_NOW must be an ISO date-time" });
      return z.NEVER;
    }
    return v;
  }),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join("\n")}`);
  }
  return result.data;
}

let cached: Env | undefined;

/** Parsed lazily so builds never need real secrets. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

export function isMockMode(): boolean {
  return getEnv().MOCK_MODE;
}
