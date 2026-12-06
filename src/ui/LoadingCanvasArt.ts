/**
 * Procedural offscreen analog-horror artwork generator for the Dead Frequency loading screen.
 * 100% HTML5 2D Canvas — zero external image URLs. All returned canvases are sized cleanly
 * and disposed (resized to 0x0 and nulled) when the loading overlay tears down.
 */

export interface DripOrigin {
  x: number;
  y: number;
  width: number;
  maxLength: number;
}

export interface SplatterBundle {
  canvas: HTMLCanvasElement;
  dripOrigins: DripOrigin[];
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function disposeCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Generates a tileable 128x128 high-ISO analog film grain & dust tile.
 * Stamped with shifting offsets each frame so zero pixel allocations happen per frame.
 */
export function createGrainTile(): HTMLCanvasElement {
  const size = 128;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rand = createRng(104704);
  for (let i = 0; i < data.length; i += 4) {
    const v = rand();
    const lum = v > 0.985 ? 210 : v < 0.02 ? 12 : Math.floor(38 + v * 115);
    data[i] = lum;
    data[i + 1] = Math.max(0, lum - 3);
    data[i + 2] = Math.max(0, lum - 6);
    data[i + 3] = v > 0.985 ? 46 : Math.floor(14 + rand() * 24);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Draws an organic multi-lobed arterial blood droplet with dark coagulated center
 * and pale wet specular highlight crescent.
 */
function drawWetArterialDrop(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rand: () => number
): void {
  const lobes = 7 + Math.floor(rand() * 5);
  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  for (let i = 0; i <= lobes; i++) {
    const ang = (i / lobes) * Math.PI * 2;
    const r = radius * (0.72 + rand() * 0.44);
    const px = Math.cos(ang) * r;
    const py = Math.sin(ang) * r * (0.9 + rand() * 0.28);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.quadraticCurveTo(px * 0.92, py * 0.92, px, py);
  }
  ctx.closePath();

  const grad = ctx.createRadialGradient(-radius * 0.2, -radius * 0.2, radius * 0.1, 0, 0, radius * 1.25);
  grad.addColorStop(0, '#6e0e13');
  grad.addColorStop(0.55, '#4c070a');
  grad.addColorStop(0.88, '#260305');
  grad.addColorStop(1, 'rgba(30, 4, 6, 0)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle pale wet glass specular crescent on upper-left rim
  if (radius >= 4.5) {
    ctx.beginPath();
    ctx.arc(-radius * 0.26, -radius * 0.26, radius * 0.34, Math.PI * 0.95, Math.PI * 1.65);
    ctx.strokeStyle = 'rgba(224, 198, 192, 0.22)';
    ctx.lineWidth = Math.max(0.8, radius * 0.11);
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Pre-renders dark coagulated corner crusts, directional arterial edge spray streaks,
 * and clustered wet impact droplets. Returns anchor coordinates for live creeping drips.
 */
export function createBloodSplatterLayer(width: number, height: number, seed: number): SplatterBundle {
  const c = makeCanvas(width, height);
  const ctx = c.getContext('2d');
  const dripOrigins: DripOrigin[] = [];
  if (!ctx) return { canvas: c, dripOrigins };

  const rand = createRng(seed);
  const minDim = Math.min(width, height);

  // 1. Dried dark rust-brown & coagulated blood crusts tucked into screen corners & top lens rim
  const cornerBlots = [
    { x: width * 0.04, y: height * 0.03, r: minDim * 0.28, a: 0.78 },
    { x: width * 0.18, y: height * 0.01, r: minDim * 0.19, a: 0.56 },
    { x: width * 0.96, y: height * 0.04, r: minDim * 0.24, a: 0.72 },
    { x: width * 0.93, y: height * 0.94, r: minDim * 0.26, a: 0.62 },
    { x: width * 0.05, y: height * 0.95, r: minDim * 0.22, a: 0.58 },
  ];
  for (let i = 0; i < cornerBlots.length; i++) {
    const b = cornerBlots[i];
    const g = ctx.createRadialGradient(b.x, b.y, b.r * 0.08, b.x, b.y, b.r);
    g.addColorStop(0, `rgba(38, 6, 8, ${b.a})`);
    g.addColorStop(0.45, `rgba(68, 10, 12, ${b.a * 0.58})`);
    g.addColorStop(0.75, `rgba(52, 16, 11, ${b.a * 0.28})`);
    g.addColorStop(1, 'rgba(24, 4, 6, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
  }

  // 2. Directional arterial spray streaks sweeping inward from upper-left & right-middle edges
  const sprays = [
    { ox: width * 0.03, oy: height * 0.14, baseAng: 0.34, spread: 0.42, reach: minDim * 0.44, count: 44 },
    { ox: width * 0.97, oy: height * 0.22, baseAng: Math.PI - 0.38, spread: 0.38, reach: minDim * 0.36, count: 34 },
    { ox: width * 0.26, oy: height * 0.01, baseAng: Math.PI * 0.48, spread: 0.48, reach: minDim * 0.28, count: 28 },
  ];
  for (let s = 0; s < sprays.length; s++) {
    const sp = sprays[s];
    for (let i = 0; i < sp.count; i++) {
      const t = Math.pow(rand(), 1.35);
      const ang = sp.baseAng + (rand() - 0.5) * sp.spread;
      const dist = t * sp.reach;
      const px = sp.ox + Math.cos(ang) * dist;
      const py = sp.oy + Math.sin(ang) * dist;
      const len = (1 - t * 0.55) * (6 + rand() * 24);
      const wid = Math.max(0.9, (1 - t * 0.65) * (1.8 + rand() * 4.4));

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.ellipse(0, 0, len * 0.5, wid * 0.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = rand() > 0.35 ? 'rgba(92, 10, 14, 0.72)' : 'rgba(54, 6, 9, 0.84)';
      ctx.fill();
      if (wid > 3.1) {
        ctx.beginPath();
        ctx.ellipse(-len * 0.14, -wid * 0.15, len * 0.2, wid * 0.14, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(220, 192, 186, 0.18)';
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 3. Clustered wet impact droplets along edges & upper third (keeping center ECG clean)
  const impactAnchors = [
    { x: width * 0.09, y: height * 0.12, r: minDim * 0.036 },
    { x: width * 0.17, y: height * 0.06, r: minDim * 0.028 },
    { x: width * 0.29, y: height * 0.04, r: minDim * 0.022 },
    { x: width * 0.88, y: height * 0.11, r: minDim * 0.032 },
    { x: width * 0.78, y: height * 0.05, r: minDim * 0.024 },
    { x: width * 0.12, y: height * 0.34, r: minDim * 0.02 },
    { x: width * 0.91, y: height * 0.54, r: minDim * 0.025 },
  ];

  for (let i = 0; i < impactAnchors.length; i++) {
    const a = impactAnchors[i];
    drawWetArterialDrop(ctx, a.x, a.y, a.r, rand);

    // Satellite spatter droplets around each impact
    const satellites = 8 + Math.floor(rand() * 8);
    for (let j = 0; j < satellites; j++) {
      const ang = rand() * Math.PI * 2;
      const d = a.r * (1.2 + rand() * 2.8);
      drawWetArterialDrop(ctx, a.x + Math.cos(ang) * d, a.y + Math.sin(ang) * d, 1.5 + rand() * (a.r * 0.35), rand);
    }

    if (a.y < height * 0.42) {
      dripOrigins.push({
        x: a.x + (rand() - 0.5) * a.r * 0.6,
        y: a.y + a.r * 0.55,
        width: 1.6 + rand() * 2.2,
        maxLength: height * (0.24 + rand() * 0.38),
      });
    }
  }

  // Additional top-bezel oozing drip origins so 12 viscous crimson trails creep down the glass
  while (dripOrigins.length < 12) {
    const sideBias = rand() < 0.5 ? rand() * 0.34 : 0.64 + rand() * 0.34;
    const x = width * (0.04 + sideBias * 0.92);
    const y = height * (0.005 + rand() * 0.07);
    drawWetArterialDrop(ctx, x, y, 4 + rand() * 7, rand);
    dripOrigins.push({
      x,
      y: y + 3,
      width: 1.3 + rand() * 1.9,
      maxLength: height * (0.18 + rand() * 0.42),
    });
  }

  return { canvas: c, dripOrigins };
}

/**
 * Generates a partial smeared dark-crimson bloody handprint (palm heel + dragged fingers)
 * streaking downward off-center in dark negative space, as if sliding down camera glass.
 */
export function createBloodyHandprintLayer(width: number, height: number, seed: number): HTMLCanvasElement {
  const c = makeCanvas(width, height);
  const ctx = c.getContext('2d');
  if (!ctx) return c;

  const rand = createRng(seed ^ 0x51a7);
  const scale = Math.min(width, height) / 720;
  const cx = width * 0.74;
  const cy = height * 0.35;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.18);

  // Subtle ragged downward slide smears behind palm & fingertips
  const drawSmear = (sx: number, sy: number, w: number, len: number, alpha: number) => {
    const strands = 3 + Math.floor(rand() * 3);
    for (let k = 0; k < strands; k++) {
      const ox = (k - (strands - 1) * 0.5) * (w * 0.28);
      const slen = len * (0.65 + rand() * 0.5);
      const sw = Math.max(1.2, w * (0.22 + rand() * 0.22));
      const g = ctx.createLinearGradient(sx + ox, sy, sx + ox + 4 * scale, sy + slen);
      g.addColorStop(0, `rgba(96, 11, 15, ${alpha})`);
      g.addColorStop(0.45, `rgba(66, 7, 10, ${alpha * 0.62})`);
      g.addColorStop(0.85, `rgba(38, 5, 7, ${alpha * 0.22})`);
      g.addColorStop(1, 'rgba(30, 4, 6, 0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = sw;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx + ox, sy);
      ctx.bezierCurveTo(
        sx + ox + (rand() - 0.5) * 6 * scale,
        sy + slen * 0.35,
        sx + ox + 3 * scale + (rand() - 0.5) * 6 * scale,
        sy + slen * 0.72,
        sx + ox + 6 * scale,
        sy + slen
      );
      ctx.stroke();
    }
  };

  // Palm heel & hypothenar pad (partial imperfect contact)
  const palmPads = [
    { x: -16 * scale, y: 18 * scale, rx: 24 * scale, ry: 30 * scale, rot: 0.14, a: 0.72 },
    { x: 18 * scale, y: 12 * scale, rx: 22 * scale, ry: 27 * scale, rot: -0.18, a: 0.66 },
    { x: 2 * scale, y: -12 * scale, rx: 32 * scale, ry: 18 * scale, rot: -0.05, a: 0.54 },
    { x: -34 * scale, y: 2 * scale, rx: 14 * scale, ry: 24 * scale, rot: 0.42, a: 0.58 },
  ];

  drawSmear(-14 * scale, 22 * scale, 34 * scale, 138 * scale, 0.52);
  drawSmear(18 * scale, 16 * scale, 28 * scale, 118 * scale, 0.46);

  for (let i = 0; i < palmPads.length; i++) {
    const p = palmPads[i];
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, Math.max(p.rx, p.ry));
    g.addColorStop(0, `rgba(92, 10, 14, ${p.a})`);
    g.addColorStop(0.65, `rgba(58, 7, 9, ${p.a * 0.74})`);
    g.addColorStop(1, 'rgba(34, 4, 6, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, p.rx, p.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Four splayed fingers + thumb with natural knuckle gaps & long downward slide streaks
  const fingers = [
    { x: -46 * scale, y: -18 * scale, ang: -0.58, len: 46 * scale, w: 12 * scale, smear: 94 * scale }, // thumb
    { x: -24 * scale, y: -56 * scale, ang: -0.16, len: 64 * scale, w: 11 * scale, smear: 146 * scale }, // index
    { x: -2 * scale, y: -66 * scale, ang: -0.02, len: 74 * scale, w: 11.5 * scale, smear: 168 * scale }, // middle
    { x: 20 * scale, y: -60 * scale, ang: 0.1, len: 66 * scale, w: 10.5 * scale, smear: 152 * scale }, // ring
    { x: 38 * scale, y: -44 * scale, ang: 0.26, len: 50 * scale, w: 9.2 * scale, smear: 112 * scale }, // pinky
  ];

  for (let i = 0; i < fingers.length; i++) {
    const f = fingers[i];
    drawSmear(f.x, f.y + f.len * 0.15, f.w * 1.1, f.smear, 0.56);

    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.ang);

    // Three phalange blotches per finger with dry-skin gaps
    for (let seg = 0; seg < 3; seg++) {
      const sy = seg * (f.len * 0.34) - f.len * 0.25;
      const rw = f.w * (0.48 - seg * 0.04);
      const rh = f.len * (0.16 + (seg === 0 ? 0.03 : 0));
      const g = ctx.createRadialGradient(0, sy, 1, 0, sy, Math.max(rw, rh) * 1.3);
      g.addColorStop(0, seg === 0 ? 'rgba(116, 16, 20, 0.84)' : 'rgba(84, 9, 13, 0.68)');
      g.addColorStop(0.7, 'rgba(46, 5, 7, 0.42)');
      g.addColorStop(1, 'rgba(30, 4, 6, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, sy, rw, rh, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Subtle wet highlights caught on thickest blood smears
  ctx.strokeStyle = 'rgba(215, 186, 180, 0.11)';
  ctx.lineWidth = Math.max(1, 1.3 * scale);
  ctx.beginPath();
  ctx.moveTo(-2 * scale, -58 * scale);
  ctx.lineTo(1 * scale, 18 * scale);
  ctx.moveTo(20 * scale, -52 * scale);
  ctx.lineTo(22 * scale, 12 * scale);
  ctx.stroke();

  ctx.restore();
  return c;
}

/**
 * Pre-renders 3 compact (640x360) high-contrast clinical horror subliminal micro-cut frames:
 *   0: Distorted hospital chest X-ray ribcage with creeping biological lung rot
 *   1: Stark silhouette of unhinged jaw & elongated Stalker fingers pressing through static
 *   2: Corrupted redacted institutional stamps (PATIENT 04 — EXPIRED / DO NOT ANSWER THE RADIO)
 */
export function createFlashFrames(): HTMLCanvasElement[] {
  return [buildXrayFlashFrame(), buildStalkerFlashFrame(), buildRedactedStampsFrame()];
}

function buildXrayFlashFrame(): HTMLCanvasElement {
  const w = 640;
  const h = 360;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const rand = createRng(9041);

  ctx.fillStyle = '#05080a';
  ctx.fillRect(0, 0, w, h);

  // Faint clinical X-ray lightbox wash
  const wash = ctx.createRadialGradient(w * 0.5, h * 0.48, 22, w * 0.5, h * 0.48, 270);
  wash.addColorStop(0, 'rgba(182, 198, 194, 0.22)');
  wash.addColorStop(0.65, 'rgba(92, 110, 108, 0.08)');
  wash.addColorStop(1, 'rgba(4, 6, 8, 0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);

  // Vertebral column
  const cx = w * 0.5;
  for (let i = 0; i < 12; i++) {
    const vy = 48 + i * 24;
    ctx.fillStyle = `rgba(218, 224, 218, ${0.42 + (i % 2) * 0.12})`;
    ctx.fillRect(cx - 11, vy, 22, 17);
    ctx.fillStyle = 'rgba(14, 18, 20, 0.55)';
    ctx.fillRect(cx - 8, vy + 14, 16, 4);
  }

  // Clavicles
  ctx.strokeStyle = 'rgba(222, 226, 218, 0.62)';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 8, 66);
  ctx.quadraticCurveTo(cx - 72, 48, cx - 142, 76);
  ctx.moveTo(cx + 8, 66);
  ctx.quadraticCurveTo(cx + 72, 48, cx + 142, 76);
  ctx.stroke();

  // 8 pairs of curved luminous ribs (slightly warped / fractured on right side)
  for (let r = 0; r < 8; r++) {
    const y0 = 76 + r * 28;
    const span = 112 + Math.sin((r / 7) * Math.PI) * 58;
    const drop = 24 + r * 3.4;
    ctx.strokeStyle = `rgba(216, 222, 214, ${0.58 - r * 0.035})`;
    ctx.lineWidth = 8.5 - r * 0.35;

    // Left rib
    ctx.beginPath();
    ctx.moveTo(cx - 10, y0);
    ctx.bezierCurveTo(cx - span * 0.72, y0 - 8, cx - span, y0 + drop * 0.7, cx - span * 0.56, y0 + drop + 8);
    ctx.stroke();

    // Right rib (jagged fracture gap on rib 4 & 5)
    ctx.beginPath();
    ctx.moveTo(cx + 10, y0);
    if (r === 4 || r === 5) {
      ctx.bezierCurveTo(cx + span * 0.44, y0 - 6, cx + span * 0.68, y0 + 12, cx + span * 0.74, y0 + 20);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx + span * 0.82, y0 + 28);
      ctx.lineTo(cx + span * 0.52, y0 + drop + 12);
      ctx.stroke();
    } else {
      ctx.bezierCurveTo(cx + span * 0.72, y0 - 8, cx + span, y0 + drop * 0.7, cx + span * 0.56, y0 + drop + 8);
      ctx.stroke();
    }
  }

  // Dark creeping necrotic rot consuming the right lung cavity
  for (let k = 0; k < 28; k++) {
    const rx = cx + 42 + (rand() - 0.38) * 115;
    const ry = 148 + (rand() - 0.45) * 124;
    const rad = 12 + rand() * 34;
    const rotGrad = ctx.createRadialGradient(rx, ry, 2, rx, ry, rad);
    rotGrad.addColorStop(0, 'rgba(6, 2, 3, 0.92)');
    rotGrad.addColorStop(0.55, 'rgba(72, 10, 12, 0.54)');
    rotGrad.addColorStop(1, 'rgba(8, 2, 3, 0)');
    ctx.fillStyle = rotGrad;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Clinical film corner stamp
  ctx.fillStyle = 'rgba(218, 220, 210, 0.65)';
  ctx.font = '12px "Share Tech Mono", monospace';
  ctx.fillText('ST. JUDE // RAD-04  [THORAX]', 28, 34);
  ctx.fillText('ANOMALY: PULMONARY NECROSIS', 28, h - 22);
  ctx.fillText('L', w - 42, 38);

  return c;
}

function buildStalkerFlashFrame(): HTMLCanvasElement {
  const w = 640;
  const h = 360;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const rand = createRng(7719);

  // Harsh analog static wash
  ctx.fillStyle = '#09090a';
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 3) {
    const v = rand();
    ctx.fillStyle = v > 0.78 ? 'rgba(205, 198, 186, 0.16)' : 'rgba(130, 126, 118, 0.06)';
    ctx.fillRect(0, y, w, 1 + Math.floor(rand() * 2));
  }

  // Sickly back-lit phosphor halo behind gaunt skull silhouette
  const halo = ctx.createRadialGradient(w * 0.44, h * 0.48, 28, w * 0.44, h * 0.48, 220);
  halo.addColorStop(0, 'rgba(210, 202, 188, 0.42)');
  halo.addColorStop(0.5, 'rgba(116, 18, 22, 0.22)');
  halo.addColorStop(1, 'rgba(4, 3, 4, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  // Gaunt tilted cranium & impossibly unhinged jaw silhouette
  ctx.save();
  ctx.translate(w * 0.43, h * 0.46);
  ctx.rotate(0.11);
  ctx.fillStyle = '#040304';
  ctx.beginPath();
  ctx.ellipse(0, -34, 62, 74, 0, 0, Math.PI * 2);
  ctx.fill();

  // Elongated sagging jawbone
  ctx.beginPath();
  ctx.moveTo(-48, -10);
  ctx.bezierCurveTo(-52, 62, -34, 134, 0, 144);
  ctx.bezierCurveTo(36, 134, 54, 62, 48, -10);
  ctx.closePath();
  ctx.fill();

  // Gaping dark-crimson throat cavity & faint crooked teeth hints
  const maw = ctx.createRadialGradient(0, 56, 4, 0, 56, 54);
  maw.addColorStop(0, 'rgba(118, 16, 20, 0.78)');
  maw.addColorStop(0.55, 'rgba(32, 4, 6, 0.94)');
  maw.addColorStop(1, 'rgba(4, 3, 4, 1)');
  ctx.fillStyle = maw;
  ctx.beginPath();
  ctx.ellipse(0, 54, 28, 62, 0, 0, Math.PI * 2);
  ctx.fill();

  // Faintly lit sunken orbital sockets
  ctx.fillStyle = 'rgba(212, 206, 194, 0.36)';
  ctx.beginPath();
  ctx.ellipse(-24, -26, 13, 8, -0.14, 0, Math.PI * 2);
  ctx.ellipse(24, -24, 14, 9, 0.16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#040304';
  ctx.beginPath();
  ctx.arc(-23, -26, 4.5, 0, Math.PI * 2);
  ctx.arc(23, -24, 4.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Elongated crooked Stalker fingers pressing from the right edge
  ctx.strokeStyle = '#030203';
  ctx.lineCap = 'round';
  const fingerPaths = [
    [w + 18, 52, w - 76, 86, w - 148, 94],
    [w + 22, 114, w - 92, 138, w - 184, 132],
    [w + 20, 182, w - 98, 196, w - 178, 186],
    [w + 16, 250, w - 82, 248, w - 146, 232],
    [w + 12, 312, w - 58, 294, w - 112, 274],
  ];
  for (let i = 0; i < fingerPaths.length; i++) {
    const p = fingerPaths[i];
    // Rim back-glow
    ctx.strokeStyle = 'rgba(202, 194, 182, 0.24)';
    ctx.lineWidth = 17;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.quadraticCurveTo(p[2], p[3], p[4], p[5]);
    ctx.stroke();

    // Solid black spindly finger
    ctx.strokeStyle = '#040304';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.quadraticCurveTo(p[2], p[3], p[4], p[5]);
    ctx.stroke();
  }

  return c;
}

function buildRedactedStampsFrame(): HTMLCanvasElement {
  const w = 640;
  const h = 360;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const rand = createRng(4049);

  ctx.fillStyle = '#0b0a09';
  ctx.fillRect(0, 0, w, h);

  // Microfiche photocopy grime bars
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = `rgba(196, 190, 176, ${0.03 + rand() * 0.05})`;
    ctx.fillRect(0, rand() * h, w, 1 + rand() * 4);
  }

  // Redacted clinical dossier lines
  ctx.fillStyle = 'rgba(198, 192, 178, 0.34)';
  ctx.font = '13px "Share Tech Mono", monospace';
  ctx.fillText('ST. JUDE MEMORIAL — WARD 104 INCIDENT RECORD // FILE #04-B', 38, 52);
  ctx.fillText('TRANSMISSION ORIGIN: SUB-BASEMENT CARRIER 104.7 MHz', 38, 76);

  // Heavy black censor bars
  ctx.fillStyle = '#020202';
  ctx.fillRect(38, 92, 380, 16);
  ctx.fillRect(38, 118, 290, 16);
  ctx.fillRect(38, 252, 440, 18);

  // Distressed arterial-crimson rubber stamp: PATIENT 04 — EXPIRED
  ctx.save();
  ctx.translate(w * 0.52, h * 0.48);
  ctx.rotate(-0.075);
  ctx.strokeStyle = 'rgba(138, 20, 24, 0.88)';
  ctx.lineWidth = 3;
  ctx.strokeRect(-220, -40, 440, 74);
  ctx.fillStyle = 'rgba(148, 24, 28, 0.92)';
  ctx.font = 'bold 34px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PATIENT 04 — EXPIRED', 0, 8);
  ctx.restore();

  // Scratched urgent warning lines
  ctx.fillStyle = 'rgba(214, 208, 194, 0.82)';
  ctx.font = '22px "Special Elite", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('DO NOT ANSWER THE RADIO', 54, 240);

  ctx.fillStyle = 'rgba(164, 34, 38, 0.78)';
  ctx.font = '16px "Share Tech Mono", monospace';
  ctx.fillText('CONTAINMENT BREACH: SUB-BASEMENT // SEAL BLAST DOORS', 54, 306);

  // Analog horizontal tracking rip
  ctx.fillStyle = 'rgba(218, 212, 200, 0.14)';
  ctx.fillRect(0, 166, w, 7);

  return c;
}
