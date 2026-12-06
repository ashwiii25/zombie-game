import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap?: THREE.Texture;
}

export const TEX_SIZE = 512;
export const ARCH_TEX_SIZE = 1024;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(size = TEX_SIZE): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to acquire 2D canvas context');
  return [canvas, ctx];
}

export function configureTexture<T extends THREE.Texture>(
  tex: T,
  isColor: boolean,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1
): T {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a tileable multi-octave value-noise FBM layer at 256px and composites it smoothly
 * onto the target canvas — rich organic grime/plaster mottling in ~4ms at 1024px.
 */
export function overlayTileableFbm(
  ctx: CanvasRenderingContext2D,
  seed: number,
  alpha: number,
  darkRgb: [number, number, number],
  lightRgb: [number, number, number]
): void {
  const nSize = 256;
  const [tmpC, tmpCtx] = makeCanvas(nSize);
  const img = tmpCtx.createImageData(nSize, nSize);
  const dst = img.data;
  const rand = mulberry32(seed);

  const makeGrid = (g: number) => {
    const arr = new Float32Array(g * g);
    for (let i = 0; i < arr.length; i++) arr[i] = rand();
    return arr;
  };
  const g1 = makeGrid(8);
  const g2 = makeGrid(16);
  const g3 = makeGrid(32);
  const g4 = makeGrid(64);

  const sampleBilinear = (grid: Float32Array, g: number, u: number, v: number): number => {
    const fx = u * g;
    const fy = v * g;
    const x0 = Math.floor(fx) & (g - 1);
    const y0 = Math.floor(fy) & (g - 1);
    const x1 = (x0 + 1) & (g - 1);
    const y1 = (y0 + 1) & (g - 1);
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = grid[y0 * g + x0];
    const b = grid[y0 * g + x1];
    const c = grid[y1 * g + x0];
    const d = grid[y1 * g + x1];
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  };

  for (let y = 0; y < nSize; y++) {
    const v = y / nSize;
    for (let x = 0; x < nSize; x++) {
      const u = x / nSize;
      const fbm =
        sampleBilinear(g1, 8, u, v) * 0.48 +
        sampleBilinear(g2, 16, u, v) * 0.27 +
        sampleBilinear(g3, 32, u, v) * 0.16 +
        sampleBilinear(g4, 64, u, v) * 0.09;
      const idx = (y * nSize + x) * 4;
      dst[idx] = Math.round(darkRgb[0] + (lightRgb[0] - darkRgb[0]) * fbm);
      dst[idx + 1] = Math.round(darkRgb[1] + (lightRgb[1] - darkRgb[1]) * fbm);
      dst[idx + 2] = Math.round(darkRgb[2] + (lightRgb[2] - darkRgb[2]) * fbm);
      dst[idx + 3] = Math.round(alpha * 255);
    }
  }
  tmpCtx.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(tmpC, 0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

/**
 * Computes a tangent-space Normal Map from a grayscale height canvas using a fast 3x3 Sobel filter.
 */
export function buildSobelNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const [outCanvas, outCtx] = makeCanvas(w);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;
  const maskX = w - 1;
  const maskY = h - 1;
  const inv255 = 1 / 255;

  for (let y = 0; y < h; y++) {
    const ym = ((y - 1) & maskY) * w;
    const y0 = y * w;
    const yp = ((y + 1) & maskY) * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1) & maskX;
      const xp = (x + 1) & maskX;

      const tl = src[(ym + xm) * 4] * inv255;
      const t = src[(ym + x) * 4] * inv255;
      const tr = src[(ym + xp) * 4] * inv255;
      const l = src[(y0 + xm) * 4] * inv255;
      const r = src[(y0 + xp) * 4] * inv255;
      const bl = src[(yp + xm) * 4] * inv255;
      const b = src[(yp + x) * 4] * inv255;
      const br = src[(yp + xp) * 4] * inv255;

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y0 + x) * 4;
      dst[idx] = (nx * 127.5 + 127.5) | 0;
      dst[idx + 1] = (ny * 127.5 + 127.5) | 0;
      dst[idx + 2] = (nz * 127.5 + 127.5) | 0;
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return configureTexture(new THREE.CanvasTexture(outCanvas), false, maxAnisotropy, repeatX, repeatY);
}

export function addFineGrain(
  ctx: CanvasRenderingContext2D,
  rand: () => number,
  amount: number
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

export function createWoodSet(maxAniso: number): PBRTextureSet {
  const rand = mulberry32(5055);
  const [albedoC, aCtx] = makeCanvas(TEX_SIZE);
  const [heightC, hCtx] = makeCanvas(TEX_SIZE);
  const [roughC, rCtx] = makeCanvas(TEX_SIZE);

  aCtx.fillStyle = '#4b3b2e';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#888888';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#b0b0b0';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  for (let y = 0; y < TEX_SIZE; y += 2) {
    const v = Math.sin(y * 0.085) * 11 + (rand() - 0.5) * 14;
    aCtx.fillStyle = `rgb(${Math.floor(74 + v)},${Math.floor(58 + v * 0.8)},${Math.floor(44 + v * 0.6)})`;
    aCtx.fillRect(0, y, TEX_SIZE, 2);
    const hv = Math.floor(132 + v * 1.4);
    hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hCtx.fillRect(0, y, TEX_SIZE, 2);
  }
  overlayTileableFbm(aCtx, 5155, 0.22, [34, 24, 16], [104, 84, 64]);
  addFineGrain(aCtx, rand, 12);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 1.6, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
  };
}

export function createFabricSet(maxAniso: number): PBRTextureSet {
  const rand = mulberry32(6066);
  const [albedoC, aCtx] = makeCanvas(TEX_SIZE);
  const [heightC, hCtx] = makeCanvas(TEX_SIZE);
  const [roughC, rCtx] = makeCanvas(TEX_SIZE);

  aCtx.fillStyle = '#898e86';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#8a8a8a';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#eaeaea';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  aCtx.fillStyle = 'rgba(65, 76, 78, 0.22)';
  for (let x = 0; x < TEX_SIZE; x += 24) aCtx.fillRect(x, 0, 5, TEX_SIZE);

  for (let s = 0; s < 6; s++) {
    const sx = rand() * TEX_SIZE;
    const sy = rand() * TEX_SIZE;
    const rad = 40 + rand() * 82;
    const g = aCtx.createRadialGradient(sx, sy, 4, sx, sy, rad);
    g.addColorStop(0, 'rgba(66, 54, 38, 0.46)');
    g.addColorStop(1, 'rgba(66, 54, 38, 0)');
    aCtx.fillStyle = g;
    aCtx.beginPath();
    aCtx.arc(sx, sy, rad, 0, Math.PI * 2);
    aCtx.fill();
  }
  overlayTileableFbm(aCtx, 6166, 0.18, [70, 74, 68], [156, 160, 150]);
  addFineGrain(aCtx, rand, 18);
  addFineGrain(hCtx, rand, 24);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 1.5, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
  };
}

export function createBloodDecalTexture(maxAniso: number): THREE.CanvasTexture {
  const rand = mulberry32(7077);
  const [canvas, ctx] = makeCanvas(TEX_SIZE);
  ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);

  const smearGrad = ctx.createLinearGradient(80, 120, 420, 410);
  smearGrad.addColorStop(0, 'rgba(72, 10, 10, 0.88)');
  smearGrad.addColorStop(0.55, 'rgba(54, 8, 9, 0.65)');
  smearGrad.addColorStop(1, 'rgba(42, 6, 8, 0)');
  ctx.fillStyle = smearGrad;
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    ctx.ellipse(235 + i * 8, 220 + i * 16, 140 - i * 8, 12 + rand() * 9, 0.32, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.translate(215, 270);
  ctx.rotate(-0.18);
  ctx.fillStyle = 'rgba(68, 8, 8, 0.92)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 56, 66, 0, 0, Math.PI * 2);
  ctx.fill();

  const fingers: Array<[number, number, number, number, number]> = [
    [-46, -86, 13, 52, -0.22],
    [-16, -104, 13, 62, -0.06],
    [18, -100, 13, 58, 0.08],
    [48, -82, 11, 46, 0.24],
    [-72, -10, 14, 42, -0.78],
  ];
  for (const [fx, fy, rx, ry, rot] of fingers) {
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  for (let d = 0; d < 18; d++) {
    const dx = 120 + rand() * 250;
    const dy = 240 + rand() * 140;
    const len = 35 + rand() * 115;
    ctx.fillStyle = 'rgba(56, 7, 8, 0.78)';
    ctx.fillRect(dx, dy, 2.5 + rand() * 3.5, len);
    ctx.beginPath();
    ctx.arc(dx + 2, dy + len, 3 + rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let s = 0; s < 55; s++) {
    ctx.fillStyle = `rgba(64, 9, 9, ${0.35 + rand() * 0.5})`;
    ctx.beginPath();
    ctx.arc(60 + rand() * 390, 60 + rand() * 390, 1.5 + rand() * 5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Grimy wired safety glass for hospital door vision windows — allows nervously glimpsing
 * darkness or enemy silhouettes in the next corridor while catching flashlight speculars.
 */
export function createWiredGlassTexture(maxAniso: number): THREE.CanvasTexture {
  const rand = mulberry32(8123);
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);

  // Grimy translucent pale-cyan tint + heavier edge dust
  ctx.fillStyle = 'rgba(130, 152, 148, 0.24)';
  ctx.fillRect(0, 0, size, size);

  const edgeGrad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.22, size * 0.5, size * 0.5, size * 0.72);
  edgeGrad.addColorStop(0, 'rgba(38, 44, 42, 0)');
  edgeGrad.addColorStop(0.75, 'rgba(32, 38, 34, 0.34)');
  edgeGrad.addColorStop(1, 'rgba(18, 22, 20, 0.72)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, size, size);

  // Diagonal safety wire diamond mesh embedded inside the glass
  ctx.strokeStyle = 'rgba(26, 30, 30, 0.78)';
  ctx.lineWidth = 1.6;
  const step = 28;
  for (let i = -size; i <= size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.moveTo(i, size);
    ctx.lineTo(i + size, 0);
    ctx.stroke();
  }

  // Smudge clouds & dried condensation streaks
  for (let s = 0; s < 10; s++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const rad = 18 + rand() * 34;
    const g = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
    g.addColorStop(0, 'rgba(165, 174, 162, 0.22)');
    g.addColorStop(1, 'rgba(165, 174, 162, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx, sy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft drifting low-lying floor mist puff texture for the Morgue & Maintenance Tunnels.
 */
export function createMistSpriteTexture(): THREE.CanvasTexture {
  const rand = mulberry32(9099);
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 12; i++) {
    const cx = size * 0.5 + (rand() - 0.5) * 86;
    const cy = size * 0.5 + (rand() - 0.5) * 62;
    const rx = 46 + rand() * 58;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    g.addColorStop(0, 'rgba(182, 204, 212, 0.14)');
    g.addColorStop(0.55, 'rgba(154, 176, 186, 0.06)');
    g.addColorStop(1, 'rgba(140, 162, 172, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rx, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
