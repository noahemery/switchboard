import { headers } from "next/headers";

/** The app's origin as the user reached it (behind a proxy, from x-forwarded-*). */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const first = (v: string | null) => v?.split(",")[0]?.trim() || null;
  const host = first(h.get("x-forwarded-host")) ?? first(h.get("host")) ?? "localhost:3000";
  const proto =
    first(h.get("x-forwarded-proto")) ??
    (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}
