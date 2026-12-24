import { getEnv } from "@/server/env";

let offsetMs: number | undefined;

/**
 * The server's "now". In mock mode, MOCK_NOW sets the instant the clock starts from when the
 * process first asks; it then runs forward in real time. Outside mock mode it is the real time.
 */
export function serverNow(): Date {
  const env = getEnv();
  if (!env.MOCK_MODE || !env.MOCK_NOW) return new Date();
  offsetMs ??= Date.parse(env.MOCK_NOW) - Date.now();
  return new Date(Date.now() + offsetMs);
}
