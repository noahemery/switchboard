/**
 * Open Food Facts product lookup by barcode (free, open data: ODbL, images CC BY-SA). Read
 * limit is 15 products a minute per server IP, so callers cache every answer in food_products.
 * Returns the raw JSON; src/core/food.ts normalizes it.
 */
const FIELDS = [
  "code",
  "product_name",
  "product_name_en",
  "generic_name",
  "brands",
  "image_front_url",
  "image_front_small_url",
  "image_url",
  "image_small_url",
  "serving_size",
  "serving_quantity",
  "nutriments",
].join(",");

export type ProductLookup = (barcode: string) => Promise<unknown>;

export class LookupUnavailable extends Error {}

export function createOffLookup(opts: {
  userAgent: string;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}): ProductLookup {
  const base = opts.baseUrl ?? "https://world.openfoodfacts.org";
  const doFetch = opts.fetchImpl ?? fetch;
  return async (barcode) => {
    let res: Response;
    try {
      res = await doFetch(`${base}/api/v2/product/${barcode}?fields=${FIELDS}`, {
        headers: { "User-Agent": opts.userAgent, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new LookupUnavailable(`Open Food Facts did not answer: ${String(err)}`);
    }
    // A missing product is a 404 with a JSON body that says so.
    if (res.status === 404) return res.json().catch(() => null);
    if (!res.ok) throw new LookupUnavailable(`Open Food Facts answered ${res.status}.`);
    return res.json();
  };
}
