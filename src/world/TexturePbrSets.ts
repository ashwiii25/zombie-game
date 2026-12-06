import * as THREE from 'three';
import {
  ARCH_TEX_SIZE,
  TEX_SIZE,
  addFineGrain,
  buildSobelNormalTexture,
  configureTexture,
  makeCanvas,
  mulberry32,
  overlayTileableFbm,
  type PBRTextureSet,
} from './TextureHelpers';

/**
 * Zone 3 Underground Morgue — 1024px cold glazed white/cyan ceramic subway tiles
 * with dark mold grout, wet condensation streaks, and baseboard/ceiling AO.
 */
export function createMorgueTileSet(maxAniso: number): PBRTextureSet {
  const S = ARCH_TEX_SIZE;
  const rand = mulberry32(3131);
  const [albedoC, aCtx] = makeCanvas(S);
  const [heightC, hCtx] = makeCanvas(S);
  const [roughC, rCtx] = makeCanvas(S);
  const [aoC, aoCtx] = makeCanvas(S);

  // Dark damp mold grout base
  aCtx.fillStyle = '#252d2f';
  aCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#2a2a2a';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#ededed';
  rCtx.fillRect(0, 0, S, S);
  aoCtx.fillStyle = '#525252';
  aoCtx.fillRect(0, 0, S, S);

  const cols = 4;
  const rows = 12;
  const tw = S / cols;
  const th = S / rows;
  const grout = 6;

  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : tw * 0.5;
    for (let c = -1; c <= cols; c++) {
      const tx = c * tw + offset + grout * 0.5;
      const ty = r * th + grout * 0.5;
      const w = tw - grout;
      const h = th - grout;
      const shade = Math.floor((rand() - 0.5) * 18);
      const R = 148 + shade;
      const G = 166 + shade;
      const B = 169 + shade;

      aCtx.fillStyle = `rgb(${R},${G},${B})`;
      aCtx.fillRect(tx, ty, w, h);

      // Subtle glossy ceramic inner bevel highlight
      aCtx.strokeStyle = 'rgba(218, 236, 238, 0.25)';
      aCtx.lineWidth = 2;
      aCtx.strokeRect(tx + 2, ty + 2, w - 4, h - 4);

      const hv = 196 + Math.floor((rand() - 0.5) * 18);
      hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hCtx.fillRect(tx + 2, ty + 2, w - 4, h - 4);

      // Glazed low roughness (~0.20 - 0.34)
      const rv = 48 + Math.floor(rand() * 38);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(tx, ty, w, h);

      aoCtx.fillStyle = '#f2f2f2';
      aoCtx.fillRect(tx + 2, ty + 2, w - 4, h - 4);
    }
  }

  // Organic damp grime & mold patches in corners/seams
  overlayTileableFbm(aCtx, 3137, 0.24, [24, 34, 34], [156, 174, 176]);

  // Vertical condensation & dark mineral streaks bleeding down from upper seam
  for (let d = 0; d < 36; d++) {
    const dx = rand() * S;
    const dh = 90 + rand() * 440;
    const dw = 4 + rand() * 14;
    const g = aCtx.createLinearGradient(0, 0, 0, dh);
    g.addColorStop(0, 'rgba(22, 32, 30, 0.58)');
    g.addColorStop(0.5, 'rgba(26, 36, 34, 0.24)');
    g.addColorStop(1, 'rgba(26, 36, 34, 0)');
    aCtx.fillStyle = g;
    aCtx.fillRect(dx, 0, dw, dh);

    // Wet specular trails along condensation runs
    rCtx.fillStyle = 'rgba(28, 28, 28, 0.65)';
    rCtx.fillRect(dx + 1, 0, Math.max(2, dw * 0.55), dh * 0.85);
  }

  // Baked baseboard & ceiling seam ambient occlusion
  const topAo = aoCtx.createLinearGradient(0, 0, 0, 140);
  topAo.addColorStop(0, 'rgba(24,24,24,0.82)');
  topAo.addColorStop(1, 'rgba(24,24,24,0)');
  aoCtx.fillStyle = topAo;
  aoCtx.fillRect(0, 0, S, 140);

  const botAo = aoCtx.createLinearGradient(0, S - 190, 0, S);
  botAo.addColorStop(0, 'rgba(20,20,20,0)');
  botAo.addColorStop(1, 'rgba(20,20,20,0.88)');
  aoCtx.fillStyle = botAo;
  aoCtx.fillRect(0, S - 190, S, 190);

  addFineGrain(aCtx, rand, 10);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 2.8, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
    aoMap: configureTexture(new THREE.CanvasTexture(aoC), false, maxAniso),
  };
}

/**
 * Brushed anisotropic stainless-steel PBR texture for autopsy tables, railings, kickplates, and fixtures.
 */
export function createStainlessSet(maxAniso: number): PBRTextureSet {
  const S = TEX_SIZE;
  const rand = mulberry32(4141);
  const [albedoC, aCtx] = makeCanvas(S);
  const [heightC, hCtx] = makeCanvas(S);
  const [roughC, rCtx] = makeCanvas(S);

  aCtx.fillStyle = '#aeb9bc';
  aCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#5c5c5c';
  rCtx.fillRect(0, 0, S, S);

  // Fine horizontal anisotropic brush striations
  for (let y = 0; y < S; y++) {
    const delta = Math.floor((rand() - 0.5) * 24);
    aCtx.fillStyle = `rgb(${170 + delta},${182 + delta},${186 + delta})`;
    aCtx.fillRect(0, y, S, 1);
    const hv = 128 + Math.floor(delta * 1.4);
    hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hCtx.fillRect(0, y, S, 1);
    const rv = 62 + Math.floor(Math.abs(delta) * 2.2);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(0, y, S, 1);
  }

  // Subtle clinical scratches & greasy smudge blotches
  for (let i = 0; i < 120; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const len = 24 + rand() * 140;
    aCtx.fillStyle = rand() > 0.5 ? 'rgba(230,238,242,0.14)' : 'rgba(54,62,64,0.12)';
    aCtx.fillRect(x, y, len, 1);
    rCtx.fillStyle = rand() > 0.5 ? 'rgba(38,38,38,0.45)' : 'rgba(130,130,130,0.45)';
    rCtx.fillRect(x, y, len, 1.5);
  }

  for (let s = 0; s < 10; s++) {
    const sx = rand() * S;
    const sy = rand() * S;
    const rad = 22 + rand() * 55;
    const g = rCtx.createRadialGradient(sx, sy, 2, sx, sy, rad);
    g.addColorStop(0, 'rgba(136,136,136,0.58)');
    g.addColorStop(1, 'rgba(136,136,136,0)');
    rCtx.fillStyle = g;
    rCtx.beginPath();
    rCtx.arc(sx, sy, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 1.35, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
  };
}

/**
 * Zone 4 Maintenance Tunnels — 1024px raw shuttered board-formed concrete with rust water streaks & deep AO.
 */
export function createTunnelConcreteSet(maxAniso: number): PBRTextureSet {
  const S = ARCH_TEX_SIZE;
  const rand = mulberry32(4242);
  const [albedoC, aCtx] = makeCanvas(S);
  const [heightC, hCtx] = makeCanvas(S);
  const [roughC, rCtx] = makeCanvas(S);
  const [aoC, aoCtx] = makeCanvas(S);

  aCtx.fillStyle = '#53524d';
  aCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#909090';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#d8d8d8';
  rCtx.fillRect(0, 0, S, S);
  aoCtx.fillStyle = '#ededed';
  aoCtx.fillRect(0, 0, S, S);

  // Horizontal board-formed concrete shutter planks
  const planks = 8;
  const ph = S / planks;
  for (let p = 0; p < planks; p++) {
    const py = p * ph;
    const d = Math.floor((rand() - 0.5) * 18);
    aCtx.fillStyle = `rgb(${82 + d},${81 + d},${75 + d})`;
    aCtx.fillRect(0, py + 3, S, ph - 6);

    const hv = 138 + Math.floor((rand() - 0.5) * 26);
    hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hCtx.fillRect(0, py + 3, S, ph - 6);

    // Subtle wood-form grain transferred onto poured concrete
    for (let g = 0; g < 16; g++) {
      const gy = py + 5 + rand() * (ph - 10);
      aCtx.fillStyle = rand() > 0.5 ? 'rgba(30,28,26,0.12)' : 'rgba(130,126,118,0.09)';
      aCtx.fillRect(0, gy, S, 1.5 + rand() * 2.5);
    }

    // Formwork seam ridge
    aCtx.fillStyle = '#2c2b28';
    aCtx.fillRect(0, py, S, 5);
    hCtx.fillStyle = '#383838';
    hCtx.fillRect(0, py, S, 5);
    aoCtx.fillStyle = '#686868';
    aoCtx.fillRect(0, py, S, 7);

    // Recessed concrete tie-rod cones
    for (const tx of [S * 0.25, S * 0.75]) {
      const ty = py + ph * 0.5;
      aCtx.fillStyle = '#252420';
      aCtx.beginPath();
      aCtx.arc(tx, ty, 11, 0, Math.PI * 2);
      aCtx.fill();
      hCtx.fillStyle = '#202020';
      hCtx.beginPath();
      hCtx.arc(tx, ty, 12, 0, Math.PI * 2);
      hCtx.fill();
      aoCtx.fillStyle = '#303030';
      aoCtx.beginPath();
      aoCtx.arc(tx, ty, 15, 0, Math.PI * 2);
      aoCtx.fill();
    }
  }

  overlayTileableFbm(aCtx, 4249, 0.34, [32, 30, 26], [116, 112, 102]);
  overlayTileableFbm(hCtx, 4251, 0.28, [88, 88, 88], [182, 182, 182]);

  // Heavy rust & mineral water leak streaks from ceiling seams
  for (let s = 0; s < 32; s++) {
    const sx = rand() * S;
    const sy = rand() > 0.45 ? 0 : Math.floor(rand() * planks) * ph;
    const sh = 120 + rand() * 420;
    const sw = 6 + rand() * 20;
    const grad = aCtx.createLinearGradient(0, sy, 0, sy + sh);
    grad.addColorStop(0, 'rgba(92, 42, 22, 0.65)');
    grad.addColorStop(0.55, 'rgba(62, 32, 20, 0.32)');
    grad.addColorStop(1, 'rgba(52, 28, 18, 0)');
    aCtx.fillStyle = grad;
    aCtx.fillRect(sx, sy, sw, sh);

    // Damp glossy mineral seepage inside streak
    rCtx.fillStyle = 'rgba(54, 54, 54, 0.55)';
    rCtx.fillRect(sx + 2, sy, Math.max(2, sw * 0.45), sh * 0.72);
  }

  // Deep ceiling & floor damp ambient occlusion
  const topAo = aoCtx.createLinearGradient(0, 0, 0, 175);
  topAo.addColorStop(0, 'rgba(18,18,18,0.88)');
  topAo.addColorStop(1, 'rgba(18,18,18,0)');
  aoCtx.fillStyle = topAo;
  aoCtx.fillRect(0, 0, S, 175);

  const botAo = aoCtx.createLinearGradient(0, S - 220, 0, S);
  botAo.addColorStop(0, 'rgba(14,14,14,0)');
  botAo.addColorStop(1, 'rgba(14,14,14,0.92)');
  aoCtx.fillStyle = botAo;
  aoCtx.fillRect(0, S - 220, S, 220);

  addFineGrain(aCtx, rand, 18);
  addFineGrain(hCtx, rand, 22);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 2.9, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
    aoMap: configureTexture(new THREE.CanvasTexture(aoC), false, maxAniso),
  };
}

/**
 * Zone 4 Maintenance Tunnels — 1024px perforated industrial metal floor grates
 * with crisp metallic rib speculars, dark recessed voids, rust wear, and strong Sobel depth.
 */
export function createTunnelGrateSet(maxAniso: number): PBRTextureSet {
  const S = ARCH_TEX_SIZE;
  const rand = mulberry32(4343);
  const [albedoC, aCtx] = makeCanvas(S);
  const [heightC, hCtx] = makeCanvas(S);
  const [roughC, rCtx] = makeCanvas(S);
  const [aoC, aoCtx] = makeCanvas(S);

  // Dark sub-floor void beneath grate
  aCtx.fillStyle = '#141718';
  aCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#121212';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#f2f2f2';
  rCtx.fillRect(0, 0, S, S);
  aoCtx.fillStyle = '#242424';
  aoCtx.fillRect(0, 0, S, S);

  // Steel grate bearing bars (X) and cross bars (Y)
  const cellX = 32;
  const cellY = 64;
  for (let x = 0; x < S; x += cellX) {
    aCtx.fillStyle = '#5a5f60';
    aCtx.fillRect(x, 0, 8, S);
    aCtx.fillStyle = '#7c8284';
    aCtx.fillRect(x + 2, 0, 3, S);
    hCtx.fillStyle = '#dedede';
    hCtx.fillRect(x + 1, 0, 6, S);
    rCtx.fillStyle = '#4e4e4e';
    rCtx.fillRect(x, 0, 8, S);
    aoCtx.fillStyle = '#f0f0f0';
    aoCtx.fillRect(x, 0, 8, S);
  }
  for (let y = 0; y < S; y += cellY) {
    aCtx.fillStyle = '#4d5254';
    aCtx.fillRect(0, y, S, 10);
    hCtx.fillStyle = '#c8c8c8';
    hCtx.fillRect(0, y + 1, S, 8);
    rCtx.fillStyle = '#5e5e5e';
    rCtx.fillRect(0, y, S, 10);
    aoCtx.fillStyle = '#e6e6e6';
    aoCtx.fillRect(0, y, S, 10);
  }

  // Heavy perimeter grate frame seams (2x2 panels per tile)
  const half = S * 0.5;
  for (const p of [0, half]) {
    aCtx.fillStyle = '#444849';
    aCtx.fillRect(p, 0, 18, S);
    aCtx.fillRect(0, p, S, 18);
    hCtx.fillStyle = '#f4f4f4';
    hCtx.fillRect(p + 2, 0, 14, S);
    hCtx.fillRect(0, p + 2, S, 14);
    rCtx.fillStyle = '#424242';
    rCtx.fillRect(p, 0, 18, S);
    rCtx.fillRect(0, p, S, 18);
    aoCtx.fillStyle = '#ffffff';
    aoCtx.fillRect(p, 0, 18, S);
    aoCtx.fillRect(0, p, S, 18);
  }

  // Rust oxidation & oil grime blooms across grate bars
  for (let r = 0; r < 24; r++) {
    const rx = rand() * S;
    const ry = rand() * S;
    const rad = 36 + rand() * 96;
    const g = aCtx.createRadialGradient(rx, ry, 4, rx, ry, rad);
    g.addColorStop(0, 'rgba(98, 46, 22, 0.58)');
    g.addColorStop(0.6, 'rgba(68, 34, 18, 0.25)');
    g.addColorStop(1, 'rgba(68, 34, 18, 0)');
    aCtx.fillStyle = g;
    aCtx.beginPath();
    aCtx.arc(rx, ry, rad, 0, Math.PI * 2);
    aCtx.fill();

    rCtx.fillStyle = 'rgba(218, 218, 218, 0.42)';
    rCtx.beginPath();
    rCtx.arc(rx, ry, rad * 0.72, 0, Math.PI * 2);
    rCtx.fill();
  }

  addFineGrain(aCtx, rand, 14);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 3.2, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
    aoMap: configureTexture(new THREE.CanvasTexture(aoC), false, maxAniso),
  };
}
