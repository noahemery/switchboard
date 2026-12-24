// Copies the barcode reader's WebAssembly file into public/vendor so it is served from this
// app instead of a CDN. Runs after npm install (postinstall); the copy is not committed.
// A failure only warns: the scanner then falls back to typing the barcode.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

try {
  const require = createRequire(import.meta.url);
  // The package hides package.json from its exports, so find dist/ from its main entry.
  const entry = require.resolve("zxing-wasm");
  const dist = entry.slice(0, entry.search(/[\\/]dist[\\/]/) + 6);
  mkdirSync("public/vendor", { recursive: true });
  copyFileSync(
    join(dist, "reader", "zxing_reader.wasm"),
    join("public", "vendor", "zxing_reader.wasm"),
  );
  console.log("Copied zxing_reader.wasm to public/vendor");
} catch (err) {
  console.warn(`Could not copy the barcode reader (scanning will not work): ${err}`);
}
