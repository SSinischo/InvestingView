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

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Rasterize the logo. `rounded` keeps the 14px corner radius; maskable icons fill the square. */
function render(size, rounded) {
  const S = 4; // supersampling factor for anti-aliasing
  const scale = size / 64;
  const rgba = Buffer.alloc(size * size * 4);
  const pts = [
    [10, 44],
    [24, 30],
    [33, 37],
    [50, 18],
  ];
  const r = rounded ? 14 : 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0,
        fg = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const u = (x + (sx + 0.5) / S) / scale,
            v = (y + (sy + 0.5) / S) / scale;
          const cx = Math.min(Math.max(u, r), 64 - r),
            cy = Math.min(Math.max(v, r), 64 - r);
          if (Math.hypot(u - cx, v - cy) > r + 1e-9) continue;
          bg++;
          let d = Infinity;
          for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distToSeg(u, v, ...pts[i], ...pts[i + 1]));
          if (d <= 3 || Math.hypot(u - 50, v - 18) <= 4.5) fg++;
        }
      const a = bg / (S * S),
        f = bg ? fg / bg : 0;
      const i = (y * size + x) * 4;
      rgba[i] = Math.round(0x29 + (255 - 0x29) * f);
      rgba[i + 1] = Math.round(0x62 + (255 - 0x62) * f);
      rgba[i + 2] = Math.round(0xff + (255 - 0xff) * f);
      rgba[i + 3] = Math.round(255 * a);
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
writeFileSync('public/icon-512.png', render(512, false));
writeFileSync('public/apple-touch-icon.png', render(180, false));
console.log('icons written');
