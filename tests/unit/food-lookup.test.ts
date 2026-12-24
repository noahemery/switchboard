import { describe, expect, it } from "vitest";
import { createOffLookup, LookupUnavailable } from "@/adapters/food/openfoodfacts";

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Open Food Facts lookup", () => {
  it("asks for one product with the app's User-Agent and a field list", async () => {
    let seen: { url: string; ua: string | null } | null = null;
    const lookup = createOffLookup({
      userAgent: "Switchboard/0.1 (admin@example.com)",
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, ua: new Headers(init.headers).get("user-agent") };
        return reply(200, { status: 1, product: { product_name: "X" } });
      }) as unknown as typeof fetch,
    });
    expect(await lookup("0099900001019")).toEqual({ status: 1, product: { product_name: "X" } });
    expect(seen!.url).toMatch(
      /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/0099900001019\?fields=code,product_name,/,
    );
    expect(seen!.ua).toBe("Switchboard/0.1 (admin@example.com)");
  });

  it("returns the not-found body on 404 and throws when the service is down", async () => {
    const notFound = createOffLookup({
      userAgent: "t",
      fetchImpl: (async () => reply(404, { status: 0 })) as unknown as typeof fetch,
    });
    expect(await notFound("1")).toEqual({ status: 0 });
    const busy = createOffLookup({
      userAgent: "t",
      fetchImpl: (async () => reply(503, {})) as unknown as typeof fetch,
    });
    await expect(busy("1")).rejects.toBeInstanceOf(LookupUnavailable);
    const offline = createOffLookup({
      userAgent: "t",
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    await expect(offline("1")).rejects.toBeInstanceOf(LookupUnavailable);
  });
});
