// Generates the PWA icons in public/ (no dependencies). Run: npm run icons
// Design: a blue tile with three white plan bars and a dawn dot, matching public/icon.svg.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const BG = [0x00, 0x33, 0xa0];
const BAR = [0xff, 0xff, 0xff];
const DOT = [0xf2, 0xa5, 0x41];

// Shapes in a 0..100 unit box: rounded rects [x, y, w, h, r] and a circle.
const bars = [
  [26, 30, 48, 10, 5],
  [26, 45, 34, 10, 5],
  [26, 60, 42, 10, 5],
];
const dot = { cx: 72, cy: 50, r: 6 };

const inRound = (x, y, [rx, ry, w, h, r]) => {
  if (x < rx || y < ry || x > rx + w || y > ry + h) return false;
  const cx = Math.min(Math.max(x, rx + r), rx + w - r);
  const cy = Math.min(Math.max(y, ry + r), ry + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

/** RGBA pixel at unit coords; `scale` shrinks content toward the center (maskable safe zone). */
function sample(u, v, { rounded, scale }) {
  if (rounded && !inRound(u, v, [0, 0, 100, 100, 22])) return null;
  const x = 50 + (u - 50) / scale;
  const y = 50 + (v - 50) / scale;
  if ((x - dot.cx) ** 2 + (y - dot.cy) ** 2 <= dot.r ** 2) return DOT;
  if (bars.some((b) => inRound(x, y, b))) return BAR;
  return BG;
}

function render(size, opts) {
  const SS = 4;
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let sj = 0; sj < SS; sj++)
        for (let si = 0; si < SS; si++) {
          const c = sample(
            ((i + (si + 0.5) / SS) / size) * 100,
            ((j + (sj + 0.5) / SS) / size) * 100,
            opts,
          );
          if (!c) continue;
          r += c[0];
          g += c[1];
          b += c[2];
          a++;
        }
      const o = (j * size + i) * 4;
      if (a) {
        px[o] = Math.round(r / a);
        px[o + 1] = Math.round(g / a);
        px[o + 2] = Math.round(b / a);
      }
      px[o + 3] = Math.round((a / (SS * SS)) * 255);
    }
  return png(size, px);
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++)
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const out = (name, buf) => writeFileSync(new URL(`../public/${name}`, import.meta.url), buf);
out("icon-192.png", render(192, { rounded: true, scale: 1 }));
out("icon-512.png", render(512, { rounded: true, scale: 1 }));
out("icon-maskable-512.png", render(512, { rounded: false, scale: 0.8 }));
out("apple-touch-icon.png", render(180, { rounded: false, scale: 0.9 }));
console.log("Wrote icons to public/.");
