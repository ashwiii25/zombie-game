/**
 * Zero-dependency procedural PNG generator for Dead Frequency SEO social cards & app icons.
 * Uses only built-in node:fs, node:path, and node:zlib — no external image libraries.
 *
 * Outputs:
 *   - public/og-image.png          (1200x630 Open Graph / Twitter large summary card)
 *   - public/apple-touch-icon.png  (180x180 Apple touch icon)
 *   - public/icon-512.png          (512x512 Web App Manifest icon)
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

// ---------------------------------------------------------------------------
// Standard IEEE 802.3 CRC32 + Pure-Node RGBA PNG Encoder
// ---------------------------------------------------------------------------
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // non-interlaced

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    const srcOff = y * stride;
    raw[rowOff] = 1; // Filter type 1 (Sub) — dramatically improves Deflate compression on gradients
    for (let x = 0; x < stride; x++) {
      const cur = rgba[srcOff + x];
      const left = x >= 4 ? rgba[srcOff + x - 4] : 0;
      raw[rowOff + 1 + x] = (cur - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Deterministic PRNG & Software 2D Anti-Aliased Drawing Primitives
// ---------------------------------------------------------------------------
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSurface(width, height) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 4;
    data[i + 1] = 3;
    data[i + 2] = 4;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function blendPixel(surf, x, y, r, g, b, alpha) {
  if (alpha <= 0.001 || x < 0 || y < 0 || x >= surf.width || y >= surf.height) return;
  const a = alpha > 1 ? 1 : alpha;
  const idx = (y * surf.width + x) * 4;
  const inv = 1 - a;
  surf.data[idx] = Math.round(r * a + surf.data[idx] * inv);
  surf.data[idx + 1] = Math.round(g * a + surf.data[idx + 1] * inv);
  surf.data[idx + 2] = Math.round(b * a + surf.data[idx + 2] * inv);
  surf.data[idx + 3] = 255;
}

function addGlowPixel(surf, x, y, r, g, b, alpha) {
  if (alpha <= 0.001 || x < 0 || y < 0 || x >= surf.width || y >= surf.height) return;
  const idx = (y * surf.width + x) * 4;
  surf.data[idx] = Math.min(255, Math.round(surf.data[idx] + r * alpha));
  surf.data[idx + 1] = Math.min(255, Math.round(surf.data[idx + 1] + g * alpha));
  surf.data[idx + 2] = Math.min(255, Math.round(surf.data[idx + 2] + b * alpha));
}

function fillRadialGlow(surf, cx, cy, rx, ry, r, g, b, maxAlpha, additive = false) {
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(surf.width - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(surf.height - 1, Math.ceil(cy + ry));
  const invRx = 1 / Math.max(1, rx);
  const invRy = 1 / Math.max(1, ry);

  for (let y = y0; y <= y1; y++) {
    const dy = (y - cy) * invRy;
    const dy2 = dy * dy;
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) * invRx;
      const d2 = dx * dx + dy2;
      if (d2 >= 1) continue;
      const falloff = (1 - Math.sqrt(d2)) ** 2;
      const a = maxAlpha * falloff;
      if (additive) addGlowPixel(surf, x, y, r, g, b, a);
      else blendPixel(surf, x, y, r, g, b, a);
    }
  }
}

function drawCapsule(surf, x0, y0, x1, y1, radius, r, g, b, alpha, additive = false) {
  const pad = Math.ceil(radius + 1.5);
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
  const maxX = Math.min(surf.width - 1, Math.ceil(Math.max(x0, x1) + pad));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
  const maxY = Math.min(surf.height - 1, Math.ceil(Math.max(y0, y1) + pad));

  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let t = 0;
      if (lenSq > 0.0001) {
        t = ((x - x0) * vx + (y - y0) * vy) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const px = x0 + t * vx;
      const py = y0 + t * vy;
      const dist = Math.hypot(x - px, y - py);
      if (dist >= radius + 1.1) continue;
      const cov = dist <= radius - 0.5 ? 1 : Math.max(0, Math.min(1, (radius + 0.8 - dist) / 1.3));
      const a = alpha * cov;
      if (additive) addGlowPixel(surf, x, y, r, g, b, a);
      else blendPixel(surf, x, y, r, g, b, a);
    }
  }
}

function fillRect(surf, x, y, w, h, r, g, b, alpha) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(surf.width - 1, Math.floor(x + w));
  const y1 = Math.min(surf.height - 1, Math.floor(y + h));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      blendPixel(surf, px, py, r, g, b, alpha);
    }
  }
}

// ---------------------------------------------------------------------------
// Crisp Architectural Vector Font (Normalized [0..1] x [0..1] Segment Glyphs)
// ---------------------------------------------------------------------------
const VECTOR_GLYPHS = {
  A: [
    [0.08, 1, 0.5, 0],
    [0.5, 0, 0.92, 1],
    [0.24, 0.65, 0.76, 0.65],
  ],
  B: [
    [0.12, 0, 0.12, 1],
    [0.12, 0, 0.72, 0],
    [0.72, 0, 0.88, 0.14],
    [0.88, 0.14, 0.88, 0.36],
    [0.88, 0.36, 0.7, 0.48],
    [0.12, 0.48, 0.74, 0.48],
    [0.74, 0.48, 0.92, 0.62],
    [0.92, 0.62, 0.92, 0.86],
    [0.92, 0.86, 0.74, 1],
    [0.74, 1, 0.12, 1],
  ],
  C: [
    [0.88, 0.14, 0.72, 0],
    [0.72, 0, 0.28, 0],
    [0.28, 0, 0.12, 0.16],
    [0.12, 0.16, 0.12, 0.84],
    [0.12, 0.84, 0.28, 1],
    [0.28, 1, 0.72, 1],
    [0.72, 1, 0.88, 0.86],
  ],
  D: [
    [0.12, 0, 0.12, 1],
    [0.12, 0, 0.64, 0],
    [0.64, 0, 0.9, 0.18],
    [0.9, 0.18, 0.9, 0.82],
    [0.9, 0.82, 0.64, 1],
    [0.64, 1, 0.12, 1],
  ],
  E: [
    [0.14, 0, 0.14, 1],
    [0.14, 0, 0.88, 0],
    [0.14, 0.49, 0.74, 0.49],
    [0.14, 1, 0.88, 1],
  ],
  F: [
    [0.14, 0, 0.14, 1],
    [0.14, 0, 0.88, 0],
    [0.14, 0.49, 0.74, 0.49],
  ],
  G: [
    [0.88, 0.15, 0.72, 0],
    [0.72, 0, 0.28, 0],
    [0.28, 0, 0.12, 0.16],
    [0.12, 0.16, 0.12, 0.84],
    [0.12, 0.84, 0.28, 1],
    [0.28, 1, 0.76, 1],
    [0.76, 1, 0.88, 0.86],
    [0.88, 0.86, 0.88, 0.54],
    [0.88, 0.54, 0.54, 0.54],
  ],
  H: [
    [0.14, 0, 0.14, 1],
    [0.86, 0, 0.86, 1],
    [0.14, 0.49, 0.86, 0.49],
  ],
  I: [
    [0.5, 0, 0.5, 1],
    [0.24, 0, 0.76, 0],
    [0.24, 1, 0.76, 1],
  ],
  J: [
    [0.24, 0, 0.84, 0],
    [0.68, 0, 0.68, 0.84],
    [0.68, 0.84, 0.52, 1],
    [0.52, 1, 0.24, 1],
    [0.24, 1, 0.14, 0.84],
  ],
  L: [
    [0.16, 0, 0.16, 1],
    [0.16, 1, 0.86, 1],
  ],
  M: [
    [0.1, 1, 0.1, 0],
    [0.1, 0, 0.5, 0.54],
    [0.5, 0.54, 0.9, 0],
    [0.9, 0, 0.9, 1],
  ],
  N: [
    [0.14, 1, 0.14, 0],
    [0.14, 0, 0.86, 1],
    [0.86, 1, 0.86, 0],
  ],
  O: [
    [0.28, 0, 0.72, 0],
    [0.72, 0, 0.88, 0.16],
    [0.88, 0.16, 0.88, 0.84],
    [0.88, 0.84, 0.72, 1],
    [0.72, 1, 0.28, 1],
    [0.28, 1, 0.12, 0.84],
    [0.12, 0.84, 0.12, 0.16],
    [0.12, 0.16, 0.28, 0],
  ],
  P: [
    [0.14, 0, 0.14, 1],
    [0.14, 0, 0.72, 0],
    [0.72, 0, 0.88, 0.14],
    [0.88, 0.14, 0.88, 0.4],
    [0.88, 0.4, 0.72, 0.54],
    [0.72, 0.54, 0.14, 0.54],
  ],
  Q: [
    [0.28, 0, 0.72, 0],
    [0.72, 0, 0.88, 0.16],
    [0.88, 0.16, 0.88, 0.82],
    [0.88, 0.82, 0.72, 0.96],
    [0.72, 0.96, 0.28, 0.96],
    [0.28, 0.96, 0.12, 0.82],
    [0.12, 0.82, 0.12, 0.16],
    [0.12, 0.16, 0.28, 0],
    [0.58, 0.72, 0.94, 1.04],
  ],
  R: [
    [0.14, 0, 0.14, 1],
    [0.14, 0, 0.72, 0],
    [0.72, 0, 0.88, 0.14],
    [0.88, 0.14, 0.88, 0.38],
    [0.88, 0.38, 0.72, 0.52],
    [0.72, 0.52, 0.14, 0.52],
    [0.56, 0.52, 0.9, 1],
  ],
  S: [
    [0.86, 0.14, 0.72, 0],
    [0.72, 0, 0.26, 0],
    [0.26, 0, 0.12, 0.14],
    [0.12, 0.14, 0.12, 0.36],
    [0.12, 0.36, 0.28, 0.48],
    [0.28, 0.48, 0.72, 0.54],
    [0.72, 0.54, 0.88, 0.68],
    [0.88, 0.68, 0.88, 0.86],
    [0.88, 0.86, 0.72, 1],
    [0.72, 1, 0.24, 1],
    [0.24, 1, 0.12, 0.86],
  ],
  T: [
    [0.08, 0, 0.92, 0],
    [0.5, 0, 0.5, 1],
  ],
  U: [
    [0.14, 0, 0.14, 0.82],
    [0.14, 0.82, 0.3, 1],
    [0.3, 1, 0.7, 1],
    [0.7, 1, 0.86, 0.82],
    [0.86, 0.82, 0.86, 0],
  ],
  V: [
    [0.1, 0, 0.5, 1],
    [0.5, 1, 0.9, 0],
  ],
  W: [
    [0.06, 0, 0.26, 1],
    [0.26, 1, 0.5, 0.42],
    [0.5, 0.42, 0.74, 1],
    [0.74, 1, 0.94, 0],
  ],
  Y: [
    [0.1, 0, 0.5, 0.48],
    [0.9, 0, 0.5, 0.48],
    [0.5, 0.48, 0.5, 1],
  ],
  Z: [
    [0.12, 0, 0.88, 0],
    [0.88, 0, 0.12, 1],
    [0.12, 1, 0.88, 1],
  ],
  '0': [
    [0.26, 0, 0.74, 0],
    [0.74, 0, 0.86, 0.16],
    [0.86, 0.16, 0.86, 0.84],
    [0.86, 0.84, 0.74, 1],
    [0.74, 1, 0.26, 1],
    [0.26, 1, 0.14, 0.84],
    [0.14, 0.84, 0.14, 0.16],
    [0.14, 0.16, 0.26, 0],
    [0.22, 0.82, 0.78, 0.18],
  ],
  '1': [
    [0.28, 0.18, 0.52, 0],
    [0.52, 0, 0.52, 1],
    [0.24, 1, 0.8, 1],
  ],
  '4': [
    [0.74, 1, 0.74, 0],
    [0.74, 0, 0.14, 0.66],
    [0.14, 0.66, 0.9, 0.66],
  ],
  '7': [
    [0.14, 0, 0.88, 0],
    [0.88, 0, 0.34, 1],
  ],
  '/': [[0.78, 0, 0.22, 1]],
  '-': [[0.18, 0.52, 0.82, 0.52]],
  '.': [[0.46, 0.92, 0.54, 0.92]],
  ' ': [],
};

function drawVectorText(
  surf,
  text,
  centerX,
  topY,
  charW,
  charH,
  tracking,
  strokeRadius,
  r,
  g,
  b,
  alpha,
  additive = false
) {
  const upper = text.toUpperCase();
  const totalW = upper.length * charW + Math.max(0, upper.length - 1) * tracking;
  let cursorX = centerX - totalW * 0.5;

  for (let i = 0; i < upper.length; i++) {
    const ch = upper[i];
    const segs = VECTOR_GLYPHS[ch];
    if (segs) {
      for (let s = 0; s < segs.length; s++) {
        const [x0, y0, x1, y1] = segs[s];
        drawCapsule(
          surf,
          cursorX + x0 * charW,
          topY + y0 * charH,
          cursorX + x1 * charW,
          topY + y1 * charH,
          strokeRadius,
          r,
          g,
          b,
          alpha,
          additive
        );
      }
    }
    cursorX += charW + tracking;
  }
}

// ---------------------------------------------------------------------------
// 1. Open Graph / Twitter Social Card (1200 x 630)
// ---------------------------------------------------------------------------
function generateOgImage() {
  const W = 1200;
  const H = 630;
  const surf = createSurface(W, H);
  const rand = createRng(10470413);

  // Bruised charcoal-black substrate gradient + darkroom radial vignette
  // Keep border noise minimal (2-px horizontal band coherence + low amplitude) for compact PNG compression
  for (let y = 0; y < H; y++) {
    const ny = (y / H - 0.48) * 1.45;
    const scan = y % 3 === 0 ? -2.4 : 0;
    let rowGrain = 0;
    for (let x = 0; x < W; x++) {
      const nx = (x / W - 0.5) * 1.35;
      const radial = Math.max(0, 1 - Math.hypot(nx, ny));
      if ((x & 3) === 0) {
        rowGrain = (rand() - 0.5) * (1.2 + radial * 3.8);
      }
      const r = Math.max(2, Math.min(255, Math.round(4 + radial * 14 + rowGrain + scan)));
      const g = Math.max(2, Math.min(255, Math.round(3 + radial * 7 + rowGrain * 0.85 + scan)));
      const b = Math.max(2, Math.min(255, Math.round(4 + radial * 8 + rowGrain * 0.9 + scan)));
      const idx = (y * W + x) * 4;
      surf.data[idx] = r;
      surf.data[idx + 1] = g;
      surf.data[idx + 2] = b;
      surf.data[idx + 3] = 255;
    }
  }

  // Dark arterial crimson corner blood-mist & wet spatter accents
  fillRadialGlow(surf, 78, 56, 290, 210, 92, 10, 14, 0.42);
  fillRadialGlow(surf, 1140, 88, 250, 190, 76, 9, 13, 0.34);
  fillRadialGlow(surf, 1110, 568, 310, 220, 86, 10, 14, 0.38);
  fillRadialGlow(surf, 96, 584, 240, 180, 68, 8, 12, 0.32);

  // Subtle clustered arterial blood droplets tucked near margins
  const marginDrops = [
    [82, 84, 18],
    [132, 62, 11],
    [164, 96, 6],
    [1088, 92, 15],
    [1134, 142, 9],
    [102, 514, 12],
    [1096, 512, 14],
  ];
  for (const [dx, dy, rad] of marginDrops) {
    fillRadialGlow(surf, dx, dy, rad * 1.4, rad * 1.4, 88, 11, 15, 0.65);
    fillRadialGlow(surf, dx, dy, rad * 0.72, rad * 0.72, 46, 5, 8, 0.78);
    // Faint vertical viscous drip trail from upper-edge droplets
    if (dy < 160) {
      drawCapsule(surf, dx, dy + rad * 0.4, dx + (rand() - 0.5) * 4, dy + rad * 4.5, 1.5, 88, 10, 14, 0.55);
    }
  }

  // Subtle horizontal VHS tracking distortion bars
  fillRect(surf, 0, 136, W, 3, 216, 212, 200, 0.045);
  fillRect(surf, 0, 398, W, 2, 130, 18, 24, 0.07);
  fillRect(surf, 0, 524, W, 1, 216, 212, 200, 0.08);

  // Subtle corner camcorder brackets & REC dot
  drawCapsule(surf, 46, 44, 78, 44, 1.1, 206, 200, 188, 0.38);
  drawCapsule(surf, 46, 44, 46, 76, 1.1, 206, 200, 188, 0.38);
  drawCapsule(surf, W - 46, 44, W - 78, 44, 1.1, 206, 200, 188, 0.38);
  drawCapsule(surf, W - 46, 44, W - 46, 76, 1.1, 206, 200, 188, 0.38);
  drawCapsule(surf, 46, H - 44, 78, H - 44, 1.1, 206, 200, 188, 0.38);
  drawCapsule(surf, 46, H - 44, 46, H - 76, 1.1, 206, 200, 188, 0.38);
  drawCapsule(surf, W - 46, H - 44, W - 78, H - 44, 1.1, 206, 200, 188, 0.38);
  drawCapsule(surf, W - 46, H - 44, W - 46, H - 76, 1.1, 206, 200, 188, 0.38);
  fillRadialGlow(surf, 76, 72, 10, 10, 168, 28, 34, 0.72, true);
  fillRadialGlow(surf, 76, 72, 4.5, 4.5, 208, 46, 50, 0.95);
  drawVectorText(surf, 'REC  CH-04', 158, 65, 9, 13, 4.5, 1.0, 212, 206, 194, 0.56);
  drawVectorText(surf, 'ST. JUDE // WARD 104', W - 182, 65, 8.5, 13, 4.2, 1.0, 212, 206, 194, 0.46);

  // Subtle dark center glow backing the title emblem
  fillRadialGlow(surf, W * 0.5, 250, 480, 175, 42, 8, 10, 0.38);

  // DEAD — Tall razor-cut architectural wordmark with red/cyan chromatic aberration ghosting
  drawVectorText(surf, 'DEAD', W * 0.5 - 4, 140, 88, 128, 46, 6.2, 148, 24, 30, 0.38);
  drawVectorText(surf, 'DEAD', W * 0.5 + 3.5, 140, 88, 128, 46, 6.2, 112, 168, 176, 0.24);
  drawVectorText(surf, 'DEAD', W * 0.5, 144, 88, 128, 46, 7.2, 4, 3, 4, 0.65);
  drawVectorText(surf, 'DEAD', W * 0.5, 140, 88, 128, 46, 6.2, 216, 212, 200, 0.96);

  // Subtle horizontal tape-fissure erosion slice through upper letters
  fillRect(surf, 270, 202, 660, 2, 6, 4, 5, 0.78);
  fillRect(surf, 310, 232, 580, 1, 6, 4, 5, 0.55);

  // Arterial-crimson ECG pulse-to-flatline trace slicing cleanly between DEAD and FREQUENCY
  const ecgY = 352;
  const ecgPoints = [
    [136, ecgY],
    [264, ecgY],
    [282, ecgY - 11],
    [298, ecgY],
    [312, ecgY + 13],
    [328, ecgY - 56],
    [344, ecgY + 26],
    [360, ecgY],
    [388, ecgY - 16],
    [414, ecgY],
    [496, ecgY],
    [514, ecgY - 12],
    [530, ecgY],
    [544, ecgY + 16],
    [562, ecgY - 70],
    [580, ecgY + 34],
    [598, ecgY - 22],
    [612, ecgY + 10],
    [628, ecgY],
    [1064, ecgY],
  ];

  for (let i = 0; i < ecgPoints.length - 1; i++) {
    const [x0, y0] = ecgPoints[i];
    const [x1, y1] = ecgPoints[i + 1];
    drawCapsule(surf, x0, y0, x1, y1, 7.5, 128, 18, 24, 0.16, true);
    drawCapsule(surf, x0, y0, x1, y1, 3.2, 162, 24, 30, 0.34, true);
    drawCapsule(surf, x0, y0, x1, y1, 1.5, 208, 42, 48, 0.94);
  }
  // Phosphor leading flatline dot at right tip
  fillRadialGlow(surf, 1064, ecgY, 16, 16, 210, 52, 56, 0.42, true);
  fillRadialGlow(surf, 1064, ecgY, 4.2, 4.2, 238, 218, 210, 0.95);

  // FREQUENCY — Slender wide-tracked clinical stenciled sub-wordmark
  drawVectorText(surf, 'FREQUENCY', W * 0.5 - 2.5, 418, 38, 56, 30, 3.1, 148, 24, 30, 0.32);
  drawVectorText(surf, 'FREQUENCY', W * 0.5 + 2, 418, 38, 56, 30, 3.1, 118, 166, 172, 0.2);
  drawVectorText(surf, 'FREQUENCY', W * 0.5, 418, 38, 56, 30, 3.1, 216, 212, 200, 0.9);

  // Clean bottom micro-strip
  drawVectorText(
    surf,
    '104.7 MHZ // FIRST-PERSON PSYCHOLOGICAL ZOMBIE SURVIVAL HORROR // PLAY IN BROWSER',
    W * 0.5,
    556,
    8.2,
    13.5,
    3.6,
    0.95,
    196,
    190,
    178,
    0.72
  );

  // Vertical cellulose film scratches
  fillRect(surf, 218, 0, 1, H, 212, 208, 196, 0.06);
  fillRect(surf, 944, 0, 1, H, 212, 208, 196, 0.05);

  return encodePng(W, H, surf.data);
}

// ---------------------------------------------------------------------------
// 2. Square Haunted App Icons (180x180 apple-touch-icon & 512x512 manifest icon)
// ---------------------------------------------------------------------------
function generateSquareIcon(size) {
  const surf = createSurface(size, size);
  const rand = createRng(104700 + size);
  const half = size * 0.5;
  const s = size / 512;

  // Deep bruised charcoal ground with subtle crimson darkroom core & fine coherent grain
  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    const scan = y % Math.max(2, Math.round(4 * s)) === 0 ? -2.5 : 0;
    let gNoise = 0;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const dist = Math.hypot(nx, ny);
      const core = Math.max(0, 1 - dist);
      if ((x & 3) === 0) {
        gNoise = (rand() - 0.5) * (1.2 + core * 3.0);
      }
      const idx = (y * size + x) * 4;
      surf.data[idx] = Math.max(2, Math.min(255, Math.round(4 + core * 22 + gNoise + scan)));
      surf.data[idx + 1] = Math.max(2, Math.min(255, Math.round(3 + core * 6 + gNoise * 0.8 + scan)));
      surf.data[idx + 2] = Math.max(2, Math.min(255, Math.round(4 + core * 7 + gNoise * 0.8 + scan)));
      surf.data[idx + 3] = 255;
    }
  }

  // Subtle dark crimson static ring
  const ringR = 204 * s;
  const ringThick = Math.max(2, 9 * s);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - half, y - half);
      const diff = Math.abs(d - ringR);
      if (diff < ringThick) {
        const ang = Math.atan2(y - half, x - half);
        // Distressed signal break notches on left & right sides
        if (Math.abs(Math.sin(ang)) < 0.17) continue;
        const cov = 1 - diff / ringThick;
        blendPixel(surf, x, y, 108, 14, 19, cov * 0.82);
      }
    }
  }

  // Razor-sharp oxidized ash-white broken corner brackets
  const bPad = 76 * s;
  const bLen = 64 * s;
  const bRad = Math.max(1.8, 5.5 * s);
  const brackets = [
    [bPad, bPad, bPad + bLen, bPad],
    [bPad, bPad, bPad, bPad + bLen],
    [size - bPad, bPad, size - bPad - bLen, bPad],
    [size - bPad, bPad, size - bPad, bPad + bLen],
    [bPad, size - bPad, bPad + bLen, size - bPad],
    [bPad, size - bPad, bPad, size - bPad - bLen],
    [size - bPad, size - bPad, size - bPad - bLen, size - bPad],
    [size - bPad, size - bPad, size - bPad, size - bPad - bLen],
  ];
  for (const [x0, y0, x1, y1] of brackets) {
    drawCapsule(surf, x0, y0, x1, y1, bRad, 216, 212, 200, 0.92);
  }

  // Jagged arterial-crimson ECG flatline spike slicing straight across center
  const cy = half + 8 * s;
  const pts = [
    [52 * s, cy],
    [154 * s, cy],
    [182 * s, cy + 44 * s],
    [224 * s, cy - 144 * s],
    [266 * s, cy + 92 * s],
    [304 * s, cy - 38 * s],
    [332 * s, cy],
    [460 * s, cy],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    drawCapsule(surf, x0, y0, x1, y1, Math.max(4, 22 * s), 132, 18, 24, 0.24, true);
    drawCapsule(surf, x0, y0, x1, y1, Math.max(2.5, 11 * s), 182, 26, 34, 0.52, true);
    drawCapsule(surf, x0, y0, x1, y1, Math.max(2, 6.2 * s), 222, 48, 54, 0.98);
  }
  fillRadialGlow(surf, 460 * s, cy, 24 * s, 24 * s, 224, 62, 66, 0.55, true);
  fillRadialGlow(surf, 460 * s, cy, 9 * s, 9 * s, 238, 224, 216, 0.96);

  return encodePng(size, size, surf.data);
}

// ---------------------------------------------------------------------------
// Write All Generated Assets into public/
// ---------------------------------------------------------------------------
fs.mkdirSync(PUBLIC_DIR, { recursive: true });

const targets = [
  { file: 'og-image.png', buf: generateOgImage(), dims: '1200x630' },
  { file: 'apple-touch-icon.png', buf: generateSquareIcon(180), dims: '180x180' },
  { file: 'icon-512.png', buf: generateSquareIcon(512), dims: '512x512' },
];

for (const { file, buf, dims } of targets) {
  const outPath = path.join(PUBLIC_DIR, file);
  fs.writeFileSync(outPath, buf);
  console.log(`[seo] generated public/${file} (${dims}, ${(buf.length / 1024).toFixed(1)} KB)`);
}
