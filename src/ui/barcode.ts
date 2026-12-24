/**
 * Barcode reading in the browser. iPhone Safari has no BarcodeDetector, so this uses the
 * ZXing WebAssembly polyfill, served from this app (scripts/copy-wasm.mjs), loaded on first use.
 */
export interface FoundCode {
  code: string;
  format: string;
}

type Detector = {
  detect(source: ImageBitmapSource): Promise<{ rawValue: string; format: string }[]>;
};

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;
let detector: Promise<Detector> | null = null;

export function getDetector(): Promise<Detector> {
  detector ??= import("barcode-detector/ponyfill").then(
    ({ BarcodeDetector, prepareZXingModule }) => {
      prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) =>
            path.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : prefix + path,
        },
      });
      return new BarcodeDetector({ formats: [...FORMATS] }) as unknown as Detector;
    },
  );
  return detector;
}

/** The first product barcode in an image, video frame, or photo, or null. */
export async function readCode(source: ImageBitmapSource): Promise<FoundCode | null> {
  const found = await (await getDetector()).detect(source);
  const hit = found.find((f) => /^\d{8,14}$/.test(f.rawValue));
  return hit ? { code: hit.rawValue, format: hit.format } : null;
}
