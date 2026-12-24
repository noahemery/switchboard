/**
 * Cloudflare Worker cron: POSTs to `${APP_URL}/api/tick` with the shared CRON_SECRET.
 * Typed minimally so it needs no Workers type package.
 */
export interface Env {
  APP_URL: string;
  CRON_SECRET: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export async function callTick(env: Env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.APP_URL || !env.CRON_SECRET) throw new Error("APP_URL and CRON_SECRET must be set.");
  const url = `${env.APP_URL.replace(/\/+$/, "")}/api/tick`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Tick failed with ${res.status}: ${text.slice(0, 200)}`);
  console.log(`Tick ok: ${text.slice(0, 200)}`);
  return res;
}

const worker = {
  async scheduled(_controller: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(callTick(env));
  },
};

export default worker;
