// Generates PNG app icons (192/512/180) from the same geometry as public/icon.svg without extra deps.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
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

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const inRoundRect = (u, v, x, y, w, h, r) => {
  const cx = Math.min(Math.max(u, x + r), x + w - r),
    cy = Math.min(Math.max(v, y + r), y + h - r);
  return u >= x && u <= x + w && v >= y && v <= y + h && Math.hypot(u - cx, v - cy) <= r + 1e-9;
};
const nearPolyline = (u, v, pts, halfWidth) => {
  for (let i = 0; i < pts.length - 1; i++) if (distToSeg(u, v, ...pts[i], ...pts[i + 1]) <= halfWidth) return true;
  return false;
};
const inTriangle = (u, v, [a, b, c]) => {
  const s = (p, q) => (q[0] - p[0]) * (v - p[1]) - (q[1] - p[1]) * (u - p[0]);
  const d1 = s(a, b),
    d2 = s(b, c),
    d3 = s(c, a);
  return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
};
// Four-point sparkle: quadratic curves through the centre trace |x|^½ + |y|^½ = r^½.
const inSparkle = (u, v, cx, cy, r) => Math.sqrt(Math.abs(u - cx)) + Math.sqrt(Math.abs(v - cy)) <= Math.sqrt(r);

/** A candlestick centred on x: a 2-wide wick from wickTop to wickBottom and a 5-wide body. */
const candle = (u, v, x, wickTop, wickBottom, bodyTop, bodyBottom) =>
  inRoundRect(u, v, x - 1, wickTop, 2, wickBottom - wickTop, 0) || inRoundRect(u, v, x - 2.5, bodyTop, 5, bodyBottom - bodyTop, 1);

const ARROW = [
  [9, 45],
  [22, 33],
  [31, 38],
  [48, 17],
];
const HEAD = [
  [53, 10.8],
  [52.8, 22.2],
  [41.9, 13.4],
];
const RED = hex('#ef5350'),
  GREEN = hex('#26d07c'),
  GOLD = hex('#ffc83d'),
  INK = hex('#0e0b30'),
  WHITE = [255, 255, 255];
const BG0 = hex('#3550d8'),
  BG1 = hex('#170f45');

/** Layers drawn after the background, bottom to top, in icon.svg's 64-unit coordinates: [test, colour, opacity]. */
const LAYERS = [
  [(u, v) => inSparkle(u, v, 16, 16, 7), WHITE, 1],
  [(u, v) => inSparkle(u, v, 28, 11, 3.5), WHITE, 0.8],
  [(u, v) => candle(u, v, 15.5, 48, 57, 50, 55), RED, 1],
  [(u, v) => candle(u, v, 25.5, 45, 56, 47, 53), GREEN, 1],
  [(u, v) => candle(u, v, 36, 42, 55, 44, 52), GREEN, 1],
  [(u, v) => candle(u, v, 46, 31, 50, 34, 46), GREEN, 1],
  [(u, v) => nearPolyline(u, v, ARROW, 5.5) || inTriangle(u, v, HEAD) || nearPolyline(u, v, [...HEAD, HEAD[0]], 2.5), INK, 1],
  [(u, v) => nearPolyline(u, v, ARROW, 3) || inTriangle(u, v, HEAD), GOLD, 1],
];

/**
 * Rasterize the logo. `rounded` keeps the 14-unit corner radius; maskable icons fill the square and shrink the
 * artwork by `inset` so it stays inside the safe zone.
 */
function render(size, rounded, inset = 1) {
  const S = 4; // supersampling factor for anti-aliasing
  const scale = size / 64;
  const rgba = Buffer.alloc(size * size * 4);
  const r = rounded ? 14 : 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let n = 0;
      const sum = [0, 0, 0];
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const u = (x + (sx + 0.5) / S) / scale,
            v = (y + (sy + 0.5) / S) / scale;
          if (!inRoundRect(u, v, 0, 0, 64, 64, r)) continue;
          n++;
          let col = mix(BG0, BG1, Math.min(1, Math.max(0, (u + v) / 128)));
          const au = 32 + (u - 32) / inset,
            av = 32 + (v - 32) / inset;
          for (const [hit, c, a] of LAYERS) if (hit(au, av)) col = mix(col, c, a);
          for (let k = 0; k < 3; k++) sum[k] += col[k];
        }
      const i = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) rgba[i + k] = n ? Math.round(sum[k] / n) : 0;
      rgba[i + 3] = Math.round((255 * n) / (S * S));
    }
  }
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync('public/icon-192.png', render(192, true));
writeFileSync('public/icon-512.png', render(512, false, 0.86)); // "any maskable": keep the artwork in the safe zone
writeFileSync('public/apple-touch-icon.png', render(180, false));
console.log('icons written');
