import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "node_modules/**",
    "drizzle/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
  ]),
  {
    // src/core must stay pure: no framework, server, adapter, or I/O imports.
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["next", "next/*", "react", "react/*", "react-dom", "react-dom/*"],
              message: "src/core is pure.",
            },
            {
              group: ["@/server/*", "@/adapters/*", "../server/*", "../adapters/*"],
              message: "src/core is pure.",
            },
            {
              group: [
                "fs",
                "node:*",
                "path",
                "http",
                "https",
                "postgres",
                "drizzle-orm",
                "drizzle-orm/*",
              ],
              message: "src/core has no I/O.",
            },
          ],
        },
      ],
    },
  },
]);
