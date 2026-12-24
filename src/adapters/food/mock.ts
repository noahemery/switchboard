/**
 * Mock product lookup for MOCK_MODE and tests: a few made-up products (Demo brands, valid
 * check digits) in Open Food Facts' response shape. Not real nutrition data.
 */
import type { ProductLookup } from "./openfoodfacts";

const product = (p: Record<string, unknown>) => ({ status: 1, product: p });

export const MOCK_PRODUCTS: Record<string, unknown> = {
  "0099900001019": product({
    product_name: "Greek Yogurt, Coconut",
    brands: "Demo Dairy",
    serving_size: "1 container (150 g)",
    serving_quantity: 150,
    nutriments: {
      "energy-kcal_serving": 140,
      proteins_serving: 12,
      carbohydrates_serving: 15,
      fat_serving: 3,
      "energy-kcal_100g": 93,
      proteins_100g: 8,
      carbohydrates_100g: 10,
      fat_100g: 2,
    },
  }),
  "0099900001026": product({
    product_name: "Ground Beef 93/7",
    brands: "Demo Market",
    serving_size: "4 oz (112 g)",
    serving_quantity: 112,
    nutriments: { "energy-kcal_100g": 152, proteins_100g: 21, carbohydrates_100g: 0, fat_100g: 7 },
  }),
  "0099900001033": product({
    product_name: "Ground Beef 80/20",
    brands: "Demo Market",
    serving_size: "4 oz (112 g)",
    serving_quantity: 112,
    nutriments: { "energy-kcal_100g": 254, proteins_100g: 17, carbohydrates_100g: 0, fat_100g: 20 },
  }),
  "0099900001040": product({
    product_name: "Flour Tortillas, Burrito Size",
    brands: "Demo Bakery",
    serving_size: "1 tortilla (71 g)",
    serving_quantity: 71,
    nutriments: {
      "energy-kcal_serving": 210,
      proteins_serving: 6,
      carbohydrates_serving: 36,
      fat_serving: 5,
    },
  }),
  "0099900001057": product({
    product_name: "Shredded Cheddar",
    brands: "Demo Dairy",
    serving_size: "1/4 cup (28 g)",
    serving_quantity: 28,
    nutriments: {
      "energy-kcal_serving": 110,
      proteins_serving: 7,
      carbohydrates_serving: 1,
      fat_serving: 9,
    },
  }),
};

export function createMockLookup(): ProductLookup {
  return async (barcode) =>
    MOCK_PRODUCTS[barcode] ?? { status: 0, status_verbose: "product not found" };
}
