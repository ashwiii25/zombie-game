import * as THREE from 'three';
import {
  ARCH_TEX_SIZE,
  TEX_SIZE,
  addFineGrain,
  buildSobelNormalTexture,
  configureTexture,
  createBloodDecalTexture,
  createFabricSet,
  createMistSpriteTexture,
  createWiredGlassTexture,
  createWoodSet,
  makeCanvas,
  mulberry32,
  overlayTileableFbm,
  type PBRTextureSet,
} from './TextureHelpers';
import {
  createMorgueTileSet,
  createStainlessSet,
  createTunnelConcreteSet,
  createTunnelGrateSet,
} from './TexturePbrSets';

export type { PBRTextureSet };

export type PbrTextureKey =
  | 'linoleum'
  | 'wall'
  | 'ceiling'
  | 'metalDoor'
  | 'morgueWall'
  | 'stainless'
  | 'tunnelConcrete'
  | 'tunnelGrate'
  | 'wood'
  | 'fabric';

export interface WorldTextures {
  linoleum: PBRTextureSet;
  wall: PBRTextureSet;
  ceiling: PBRTextureSet;
  metalDoor: PBRTextureSet;
  morgueWall: PBRTextureSet;
  stainless: PBRTextureSet;
  tunnelConcrete: PBRTextureSet;
  tunnelGrate: PBRTextureSet;
  wood: PBRTextureSet;
  fabric: PBRTextureSet;
  bloodDecal: THREE.CanvasTexture;
  wiredGlass: THREE.CanvasTexture;
  mistSprite: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * 1024px Hospital Tile Floor — aged multi-tone vinyl/ceramic tiles with micro-scratches,
 * cracked grout, specular wet puddle tracks (roughness 0.14–0.22 vs 0.78 dry), faded
 * yellow/red quarantine corridor floor-stripe accents, and subtle grout AO.
 */
function createLinoleumSet(maxAniso: number): PBRTextureSet {
  const S = ARCH_TEX_SIZE;
  const rand = mulberry32(1041);
  const [albedoC, aCtx] = makeCanvas(S);
  const [heightC, hCtx] = makeCanvas(S);
  const [roughC, rCtx] = makeCanvas(S);
  const [aoC, aoCtx] = makeCanvas(S);

  aCtx.fillStyle = '#5a615c';
  aCtx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#b4b4b4';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#c8c8c8'; // ~0.78 dry grime base
  rCtx.fillRect(0, 0, S, S);
  aoCtx.fillStyle = '#f2f2f2';
  aoCtx.fillRect(0, 0, S, S);

  const tiles = 4;
  const step = S / tiles;
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const shade = Math.floor((rand() - 0.5) * 20);
      const isAlt = (tx + ty) % 2 === 0;
      const r = (isAlt ? 94 : 83) + shade;
      const g = (isAlt ? 102 : 91) + shade;
      const b = (isAlt ? 96 : 87) + shade;
      aCtx.fillStyle = `rgb(${r},${g},${b})`;
      aCtx.fillRect(tx * step + 3, ty * step + 3, step - 6, step - 6);

      // Aged vinyl mineral flecks & heel scuff micro-scratches
      for (let s = 0; s < 75; s++) {
        aCtx.fillStyle = rand() > 0.5 ? 'rgba(28,32,30,0.18)' : 'rgba(166,174,166,0.14)';
        aCtx.fillRect(
          tx * step + 6 + rand() * (step - 12),
          ty * step + 6 + rand() * (step - 12),
          2 + rand() * 5,
          1.5 + rand() * 3
        );
      }
      for (let sc = 0; sc < 8; sc++) {
        const sx = tx * step + 14 + rand() * (step - 28);
        const sy = ty * step + 14 + rand() * (step - 28);
        const ang = rand() * Math.PI;
        const len = 18 + rand() * 52;
        aCtx.strokeStyle = 'rgba(26, 28, 26, 0.24)';
        aCtx.lineWidth = 1.4;
        aCtx.beginPath();
        aCtx.moveTo(sx, sy);
        aCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
        aCtx.stroke();

        hCtx.strokeStyle = 'rgba(92,92,92,0.55)';
        hCtx.lineWidth = 1.2;
        hCtx.beginPath();
        hCtx.moveTo(sx, sy);
        hCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
        hCtx.stroke();
      }

      const hVal = 176 + Math.floor((rand() - 0.5) * 16);
      hCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
      hCtx.fillRect(tx * step + 5, ty * step + 5, step - 10, step - 10);

      const rVal = 192 + Math.floor((rand() - 0.5) * 28);
      rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rCtx.fillRect(tx * step + 4, ty * step + 4, step - 8, step - 8);
    }
  }

  // Faded institutional quarantine corridor floor-stripe accent (worn amber/crimson seam band)
  aCtx.fillStyle = 'rgba(154, 124, 48, 0.24)';
  aCtx.fillRect(0, step - 24, S, 16);
  aCtx.fillStyle = 'rgba(128, 36, 30, 0.18)';
  aCtx.fillRect(0, step - 7, S, 5);
  // Scuff breaks through the painted floor stripe
  for (let b = 0; b < 18; b++) {
    aCtx.fillStyle = 'rgba(84, 90, 86, 0.55)';
    aCtx.fillRect(rand() * S, step - 26, 12 + rand() * 44, 24);
  }

  overlayTileableFbm(aCtx, 1049, 0.22, [34, 38, 34], [124, 130, 122]);

  // Recessed dark grout seams + subtle grout AO
  aCtx.strokeStyle = '#222624';
  aCtx.lineWidth = 6;
  hCtx.strokeStyle = '#262626';
  hCtx.lineWidth = 6;
  rCtx.strokeStyle = '#f2f2f2';
  rCtx.lineWidth = 8;
  aoCtx.strokeStyle = '#626262';
  aoCtx.lineWidth = 10;
  for (let i = 0; i <= tiles; i++) {
    const p = i * step;
    for (const ctx of [aCtx, hCtx, rCtx, aoCtx]) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, S);
      ctx.moveTo(0, p);
      ctx.lineTo(S, p);
      ctx.stroke();
    }
  }

  // Cracked floor seams
  for (let c = 0; c < 9; c++) {
    let cx = rand() * S;
    let cy = rand() * S;
    aCtx.strokeStyle = 'rgba(20,22,20,0.78)';
    aCtx.lineWidth = 2.0;
    hCtx.strokeStyle = '#181818';
    hCtx.lineWidth = 2.4;
    aCtx.beginPath();
    hCtx.beginPath();
    aCtx.moveTo(cx, cy);
    hCtx.moveTo(cx, cy);
    for (let seg = 0; seg < 7; seg++) {
      cx += (rand() - 0.5) * 86;
      cy += (rand() - 0.5) * 86;
      aCtx.lineTo(cx, cy);
      hCtx.lineTo(cx, cy);
    }
    aCtx.stroke();
    hCtx.stroke();
  }

  // Damp puddles & specular wet drag tracks (roughness 0.14–0.22 catching flashlight beam!)
  for (let p = 0; p < 6; p++) {
    const px = 110 + rand() * (S - 220);
    const py = 110 + rand() * (S - 220);
    const rx = 74 + rand() * 145;
    const ry = 44 + rand() * 98;
    const rot = rand() * Math.PI;

    for (const [ctx, stops] of [
      [aCtx, ['rgba(16,22,22,0.46)', 'rgba(22,28,27,0.24)', 'rgba(22,28,27,0)']],
      [rCtx, ['rgba(36,36,36,1)', 'rgba(54,54,54,0.96)', 'rgba(200,200,200,0)']],
    ] as const) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      const grad = ctx.createRadialGradient(0, 0, 8, 0, 0, rx);
      grad.addColorStop(0, stops[0]);
      grad.addColorStop(0.68, stops[1]);
      grad.addColorStop(1, stops[2]);
      ctx.fillStyle = grad;
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Flat glossy water meniscus in height map
    hCtx.save();
    hCtx.translate(px, py);
    hCtx.rotate(rot);
    hCtx.fillStyle = 'rgba(184,184,184,0.6)';
    hCtx.scale(1, ry / rx);
    hCtx.beginPath();
    hCtx.arc(0, 0, rx * 0.72, 0, Math.PI * 2);
    hCtx.fill();
    hCtx.restore();
  }

  addFineGrain(aCtx, rand, 12);
  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 2.5, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
    aoMap: configureTexture(new THREE.CanvasTexture(aoC), false, maxAniso),
  };
}

/**
 * 1024px Two-Tone Institutional Hospital Plaster Wall — flaking clinical sage/grey upper wall,
 * scuffed dark wainscot lower half, embossed chair-rail bumper trim, vertical water-leak stains,
 * and baked floor-baseboard & ceiling-edge ambient occlusion.
 */
function createWallSet(maxAniso: number): PBRTextureSet {
  const S = ARCH_TEX_SIZE;
  const rand = mulberry32(2042);
  const [albedoC, aCtx] = makeCanvas(S);
  const [heightC, hCtx] = makeCanvas(S);
  const [roughC, rCtx] = makeCanvas(S);
  const [aoC, aoCtx] = makeCanvas(S);
  const wainscotY = Math.floor(S * 0.62);

  const upperGrad = aCtx.createLinearGradient(0, 0, 0, wainscotY);
  upperGrad.addColorStop(0, '#555d58');
  upperGrad.addColorStop(0.45, '#727a72');
  upperGrad.addColorStop(0.92, '#626a63');
  upperGrad.addColorStop(1, '#4c544e');
  aCtx.fillStyle = upperGrad;
  aCtx.fillRect(0, 0, S, wainscotY);

  const lowerGrad = aCtx.createLinearGradient(0, wainscotY, 0, S);
  lowerGrad.addColorStop(0, '#364647');
  lowerGrad.addColorStop(0.76, '#2a3738');
  lowerGrad.addColorStop(1, '#182020');
  aCtx.fillStyle = lowerGrad;
  aCtx.fillRect(0, wainscotY, S, S - wainscotY);

  hCtx.fillStyle = '#909090';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#dfdfdf';
  rCtx.fillRect(0, 0, S, wainscotY);
  rCtx.fillStyle = '#929292'; // Semi-gloss wipeable wainscot paint
  rCtx.fillRect(0, wainscotY, S, S - wainscotY);
  aoCtx.fillStyle = '#f4f4f4';
  aoCtx.fillRect(0, 0, S, S);

  // Subtle multi-octave FBM plaster aging & water-damage mottling
  overlayTileableFbm(aCtx, 2048, 0.24, [38, 42, 36], [134, 140, 130]);
  overlayTileableFbm(hCtx, 2052, 0.16, [114, 114, 114], [174, 174, 174]);

  // Chair-rail bumper guard trim + recessed shadow line
  aCtx.fillStyle = '#20282a';
  aCtx.fillRect(0, wainscotY - 18, S, 36);
  aCtx.fillStyle = '#4c5b5d';
  aCtx.fillRect(0, wainscotY - 14, S, 8);
  hCtx.fillStyle = '#f0f0f0';
  hCtx.fillRect(0, wainscotY - 16, S, 32);
  rCtx.fillStyle = '#686868';
  rCtx.fillRect(0, wainscotY - 16, S, 32);
  aoCtx.fillStyle = '#707070';
  aoCtx.fillRect(0, wainscotY + 18, S, 16);

  // Flaking & peeling plaster patches revealing rough concrete beneath
  for (let i = 0; i < 24; i++) {
    const px = rand() * S;
    const py = 46 + rand() * (wainscotY - 120);
    const pw = 34 + rand() * 94;
    const ph = 28 + rand() * 88;
    aCtx.fillStyle = 'rgba(68, 64, 56, 0.74)';
    aCtx.beginPath();
    aCtx.moveTo(px, py);
    aCtx.lineTo(px + pw, py + (rand() - 0.5) * 26);
    aCtx.lineTo(px + pw * 0.82, py + ph);
    aCtx.lineTo(px + pw * 0.12, py + ph * 0.84);
    aCtx.closePath();
    aCtx.fill();

    hCtx.fillStyle = '#4a4a4a';
    hCtx.fillRect(px + 4, py + 4, pw * 0.75, ph * 0.75);
    hCtx.strokeStyle = '#e6e6e6';
    hCtx.lineWidth = 3;
    hCtx.strokeRect(px + 2, py + 2, pw * 0.78, ph * 0.78);

    rCtx.fillStyle = '#f2f2f2';
    rCtx.fillRect(px, py, pw * 0.8, ph * 0.8);
  }

  // Vertical water-damage leak stains bleeding down from ceiling seam
  for (let d = 0; d < 42; d++) {
    const dx = rand() * S;
    const dh = 90 + rand() * 420;
    const dw = 5 + rand() * 18;
    const grad = aCtx.createLinearGradient(0, 0, 0, dh);
    grad.addColorStop(0, 'rgba(28, 32, 24, 0.58)');
    grad.addColorStop(0.5, 'rgba(34, 36, 26, 0.24)');
    grad.addColorStop(1, 'rgba(30, 34, 28, 0)');
    aCtx.fillStyle = grad;
    aCtx.fillRect(dx, 0, dw, dh);
  }

  // Gurney bumper scuffs along wainscot lower wall
  for (let s = 0; s < 34; s++) {
    const sx = rand() * S;
    const sy = wainscotY + 56 + rand() * (S - wainscotY - 96);
    const sw = 24 + rand() * 76;
    aCtx.fillStyle = 'rgba(12, 15, 15, 0.4)';
    aCtx.fillRect(sx, sy, sw, 3 + rand() * 7);
    rCtx.fillStyle = 'rgba(220, 220, 220, 0.5)';
    rCtx.fillRect(sx, sy, sw, 4);
  }

  // Strong baked AO darkening along ceiling edge & floor baseboard seam
  const ceilAo = aoCtx.createLinearGradient(0, 0, 0, 170);
  ceilAo.addColorStop(0, 'rgba(22, 22, 22, 0.85)');
  ceilAo.addColorStop(0.45, 'rgba(22, 22, 22, 0.28)');
  ceilAo.addColorStop(1, 'rgba(22, 22, 22, 0)');
  aoCtx.fillStyle = ceilAo;
  aoCtx.fillRect(0, 0, S, 170);

  const floorAo = aoCtx.createLinearGradient(0, S - 210, 0, S);
  floorAo.addColorStop(0, 'rgba(18, 18, 18, 0)');
  floorAo.addColorStop(0.55, 'rgba(18, 18, 18, 0.34)');
  floorAo.addColorStop(1, 'rgba(18, 18, 18, 0.9)');
  aoCtx.fillStyle = floorAo;
  aoCtx.fillRect(0, S - 210, S, 210);

  addFineGrain(aCtx, rand, 14);
  addFineGrain(hCtx, rand, 12);

  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 2.4, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
    aoMap: configureTexture(new THREE.CanvasTexture(aoC), false, maxAniso),
  };
}

function createCeilingSet(maxAniso: number): PBRTextureSet {
  const rand = mulberry32(3043);
  const [albedoC, aCtx] = makeCanvas(TEX_SIZE);
  const [heightC, hCtx] = makeCanvas(TEX_SIZE);
  const [roughC, rCtx] = makeCanvas(TEX_SIZE);
  const [aoC, aoCtx] = makeCanvas(TEX_SIZE);

  aCtx.fillStyle = '#73766e';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#a0a0a0';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#e5e5e5';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aoCtx.fillStyle = '#ededed';
  aoCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  const cw = TEX_SIZE / 2;
  const ch = TEX_SIZE / 4;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 2; c++) {
      const d = Math.floor((rand() - 0.5) * 16);
      aCtx.fillStyle = `rgb(${112 + d},${114 + d},${106 + d})`;
      aCtx.fillRect(c * cw + 4, r * ch + 4, cw - 8, ch - 8);
      for (let p = 0; p < 85; p++) {
        const px = c * cw + 8 + rand() * (cw - 16);
        const py = r * ch + 8 + rand() * (ch - 16);
        const sz = 1.5 + rand() * 2;
        aCtx.fillStyle = 'rgba(40,42,38,0.45)';
        aCtx.fillRect(px, py, sz, sz);
        hCtx.fillStyle = '#484848';
        hCtx.fillRect(px, py, sz, sz);
      }
    }
  }

  for (let s = 0; s < 5; s++) {
    const sx = rand() * TEX_SIZE;
    const sy = rand() * TEX_SIZE;
    const rad = 45 + rand() * 75;
    const g = aCtx.createRadialGradient(sx, sy, 8, sx, sy, rad);
    g.addColorStop(0, 'rgba(62, 50, 32, 0.58)');
    g.addColorStop(1, 'rgba(78, 66, 44, 0)');
    aCtx.fillStyle = g;
    aCtx.beginPath();
    aCtx.arc(sx, sy, rad, 0, Math.PI * 2);
    aCtx.fill();
  }

  aCtx.strokeStyle = '#3c403e';
  hCtx.strokeStyle = '#e8e8e8';
  rCtx.strokeStyle = '#808080';
  aoCtx.strokeStyle = '#7c7c7c';
  for (const ctx of [aCtx, hCtx, rCtx, aoCtx]) {
    ctx.lineWidth = 6;
    for (let c = 0; c <= 2; c++) {
      ctx.beginPath();
      ctx.moveTo(c * cw, 0);
      ctx.lineTo(c * cw, TEX_SIZE);
      ctx.stroke();
    }
    for (let r = 0; r <= 4; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * ch);
      ctx.lineTo(TEX_SIZE, r * ch);
      ctx.stroke();
    }
  }

  addFineGrain(aCtx, rand, 12);
  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 2.0, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
    aoMap: configureTexture(new THREE.CanvasTexture(aoC), false, maxAniso),
  };
}

function createMetalDoorSet(maxAniso: number): PBRTextureSet {
  const rand = mulberry32(4044);
  const [albedoC, aCtx] = makeCanvas(TEX_SIZE);
  const [heightC, hCtx] = makeCanvas(TEX_SIZE);
  const [roughC, rCtx] = makeCanvas(TEX_SIZE);

  aCtx.fillStyle = '#475355';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#9a9a9a';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#8a8a8a';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  for (const [x, y, w, h] of [[48, 42, 416, 178], [48, 256, 416, 162]]) {
    aCtx.fillStyle = '#3d484a';
    aCtx.fillRect(x, y, w, h);
    aCtx.strokeStyle = '#252d2f';
    aCtx.lineWidth = 5;
    aCtx.strokeRect(x, y, w, h);
    hCtx.fillStyle = '#686868';
    hCtx.fillRect(x, y, w, h);
    hCtx.strokeStyle = '#e0e0e0';
    hCtx.lineWidth = 4;
    hCtx.strokeRect(x - 3, y - 3, w + 6, h + 6);
  }

  for (let i = 0; i < 380; i++) {
    aCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    aCtx.fillRect(rand() * TEX_SIZE, rand() * TEX_SIZE, 1.5, 24 + rand() * 80);
  }

  for (let r = 0; r < 28; r++) {
    const rx = rand() * TEX_SIZE;
    const ry = rand() > 0.45 ? 360 + rand() * 150 : rand() * TEX_SIZE;
    const rad = 14 + rand() * 44;
    const grad = aCtx.createRadialGradient(rx, ry, 2, rx, ry, rad);
    grad.addColorStop(0, 'rgba(98, 44, 22, 0.85)');
    grad.addColorStop(0.55, 'rgba(72, 34, 18, 0.55)');
    grad.addColorStop(1, 'rgba(72, 34, 18, 0)');
    aCtx.fillStyle = grad;
    aCtx.beginPath();
    aCtx.arc(rx, ry, rad, 0, Math.PI * 2);
    aCtx.fill();
    rCtx.fillStyle = 'rgba(236,236,236,0.72)';
    rCtx.beginPath();
    rCtx.arc(rx, ry, rad * 0.8, 0, Math.PI * 2);
    rCtx.fill();
  }

  for (let ry = 28; ry <= TEX_SIZE - 28; ry += 64) {
    for (const rx of [22, TEX_SIZE - 22]) {
      aCtx.fillStyle = '#2c3436';
      aCtx.beginPath();
      aCtx.arc(rx, ry, 4.5, 0, Math.PI * 2);
      aCtx.fill();
      hCtx.fillStyle = '#f4f4f4';
      hCtx.beginPath();
      hCtx.arc(rx, ry, 4.5, 0, Math.PI * 2);
      hCtx.fill();
    }
  }

  addFineGrain(aCtx, rand, 14);
  return {
    map: configureTexture(new THREE.CanvasTexture(albedoC), true, maxAniso),
    normalMap: buildSobelNormalTexture(heightC, 2.6, maxAniso),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughC), false, maxAniso),
  };
}

/**
 * Optional CC0 External PBR Asset Hook (unused by default — zero 404s).
 * Drop ambientCG / Poly Haven texture sets into `public/textures/<name>/` (`albedo.jpg`,
 * `normal.jpg`, `roughness.jpg`, optional `ao.jpg`) and call this helper to hot-swap maps.
 */
export async function loadExternalPbrOverride(
  textures: WorldTextures,
  key: PbrTextureKey,
  basePath: string,
  renderer: THREE.WebGLRenderer
): Promise<boolean> {
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loadOne = (url: string) =>
    new Promise<THREE.Texture>((resolve, reject) => {
      loader.load(url, resolve, undefined, reject);
    });

  try {
    const cleanBase = basePath.replace(/\/+$/, '');
    const [albedo, normal, roughness] = await Promise.all([
      loadOne(`${cleanBase}/albedo.jpg`),
      loadOne(`${cleanBase}/normal.jpg`),
      loadOne(`${cleanBase}/roughness.jpg`),
    ]);
    let ao: THREE.Texture | undefined;
    try {
      ao = await loadOne(`${cleanBase}/ao.jpg`);
    } catch {
      ao = undefined;
    }

    const target = textures[key];
    target.map.dispose();
    target.normalMap.dispose();
    target.roughnessMap.dispose();
    target.aoMap?.dispose();

    target.map = configureTexture(albedo, true, maxAniso);
    target.normalMap = configureTexture(normal, false, maxAniso);
    target.roughnessMap = configureTexture(roughness, false, maxAniso);
    if (ao) target.aoMap = configureTexture(ao, false, maxAniso);
    return true;
  } catch {
    return false;
  }
}

export function createWorldTextures(renderer: THREE.WebGLRenderer): WorldTextures {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const linoleum = createLinoleumSet(maxAniso);
  const wall = createWallSet(maxAniso);
  const ceiling = createCeilingSet(maxAniso);
  const metalDoor = createMetalDoorSet(maxAniso);
  const morgueWall = createMorgueTileSet(maxAniso);
  const stainless = createStainlessSet(maxAniso);
  const tunnelConcrete = createTunnelConcreteSet(maxAniso);
  const tunnelGrate = createTunnelGrateSet(maxAniso);
  const wood = createWoodSet(maxAniso);
  const fabric = createFabricSet(maxAniso);
  const bloodDecal = createBloodDecalTexture(maxAniso);
  const wiredGlass = createWiredGlassTexture(maxAniso);
  const mistSprite = createMistSpriteTexture();

  return assembleWorldTextures(
    linoleum,
    wall,
    ceiling,
    metalDoor,
    morgueWall,
    stainless,
    tunnelConcrete,
    tunnelGrate,
    wood,
    fabric,
    bloodDecal,
    wiredGlass,
    mistSprite
  );
}

function disposePbrSet(set: PBRTextureSet | null): void {
  if (!set) return;
  set.map.dispose();
  set.normalMap.dispose();
  set.roughnessMap.dispose();
  set.aoMap?.dispose();
}

function assembleWorldTextures(
  linoleum: PBRTextureSet,
  wall: PBRTextureSet,
  ceiling: PBRTextureSet,
  metalDoor: PBRTextureSet,
  morgueWall: PBRTextureSet,
  stainless: PBRTextureSet,
  tunnelConcrete: PBRTextureSet,
  tunnelGrate: PBRTextureSet,
  wood: PBRTextureSet,
  fabric: PBRTextureSet,
  bloodDecal: THREE.CanvasTexture,
  wiredGlass: THREE.CanvasTexture,
  mistSprite: THREE.CanvasTexture
): WorldTextures {
  return {
    linoleum,
    wall,
    ceiling,
    metalDoor,
    morgueWall,
    stainless,
    tunnelConcrete,
    tunnelGrate,
    wood,
    fabric,
    bloodDecal,
    wiredGlass,
    mistSprite,
    dispose: () => {
      disposePbrSet(linoleum);
      disposePbrSet(wall);
      disposePbrSet(ceiling);
      disposePbrSet(metalDoor);
      disposePbrSet(morgueWall);
      disposePbrSet(stainless);
      disposePbrSet(tunnelConcrete);
      disposePbrSet(tunnelGrate);
      disposePbrSet(wood);
      disposePbrSet(fabric);
      bloodDecal.dispose();
      wiredGlass.dispose();
      mistSprite.dispose();
    },
  };
}

/**
 * Non-blocking chunked variant of createWorldTextures that yields between heavy 1024px
 * procedural PBR bakes so the loading canvas animates smoothly at 60 FPS without freezing.
 */
export async function createWorldTexturesChunked(
  renderer: THREE.WebGLRenderer,
  yieldFrame: () => Promise<void>,
  isCancelled: () => boolean,
  onStep?: (fraction01: number) => void
): Promise<WorldTextures | null> {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const builtSets: PBRTextureSet[] = [];
  const builtTex: THREE.CanvasTexture[] = [];

  const cleanupPartial = () => {
    for (let i = 0; i < builtSets.length; i++) disposePbrSet(builtSets[i]);
    for (let i = 0; i < builtTex.length; i++) builtTex[i].dispose();
  };

  const linoleum = createLinoleumSet(maxAniso);
  builtSets.push(linoleum);
  onStep?.(0.16);
  await yieldFrame();
  if (isCancelled()) {
    cleanupPartial();
    return null;
  }

  const wall = createWallSet(maxAniso);
  builtSets.push(wall);
  onStep?.(0.32);
  await yieldFrame();
  if (isCancelled()) {
    cleanupPartial();
    return null;
  }

  const ceiling = createCeilingSet(maxAniso);
  const metalDoor = createMetalDoorSet(maxAniso);
  builtSets.push(ceiling, metalDoor);
  onStep?.(0.48);
  await yieldFrame();
  if (isCancelled()) {
    cleanupPartial();
    return null;
  }

  const morgueWall = createMorgueTileSet(maxAniso);
  builtSets.push(morgueWall);
  onStep?.(0.64);
  await yieldFrame();
  if (isCancelled()) {
    cleanupPartial();
    return null;
  }

  const stainless = createStainlessSet(maxAniso);
  const tunnelConcrete = createTunnelConcreteSet(maxAniso);
  builtSets.push(stainless, tunnelConcrete);
  onStep?.(0.82);
  await yieldFrame();
  if (isCancelled()) {
    cleanupPartial();
    return null;
  }

  const tunnelGrate = createTunnelGrateSet(maxAniso);
  const wood = createWoodSet(maxAniso);
  const fabric = createFabricSet(maxAniso);
  const bloodDecal = createBloodDecalTexture(maxAniso);
  const wiredGlass = createWiredGlassTexture(maxAniso);
  const mistSprite = createMistSpriteTexture();
  builtSets.push(tunnelGrate, wood, fabric);
  builtTex.push(bloodDecal, wiredGlass, mistSprite);
  onStep?.(1.0);
  await yieldFrame();
  if (isCancelled()) {
    cleanupPartial();
    return null;
  }

  return assembleWorldTextures(
    linoleum,
    wall,
    ceiling,
    metalDoor,
    morgueWall,
    stainless,
    tunnelConcrete,
    tunnelGrate,
    wood,
    fabric,
    bloodDecal,
    wiredGlass,
    mistSprite
  );
}

