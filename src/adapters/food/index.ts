import { getEnv } from "@/server/env";
import { createMockLookup } from "./mock";
import { createOffLookup, type ProductLookup } from "./openfoodfacts";

export { LookupUnavailable, type ProductLookup } from "./openfoodfacts";

/** Mock products in MOCK_MODE; otherwise Open Food Facts, identified as their API asks. */
export function getProductLookup(): ProductLookup {
  const env = getEnv();
  if (env.MOCK_MODE) return createMockLookup();
  const contact = env.ADMIN_EMAILS[0] ?? "no-contact";
  return createOffLookup({ userAgent: `Switchboard/0.1 (${contact})` });
}
