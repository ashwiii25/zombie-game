import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { HospitalZoneId } from '../core/EventBus';
import { WALL_HEIGHT } from './MapData';
import type { StaticGeometryBatcher } from './PropFactory';
import type { WorldTextures } from './TextureFactory';
import { mulberry32 } from './TextureHelpers';

export interface DriftingMistCard {
  mesh: THREE.Mesh;
  zoneId: HospitalZoneId;
  baseX: number;
  baseZ: number;
  ampX: number;
  ampZ: number;
  speed: number;
  phase: number;
}

const SIGN_LABELS = [
  'WARD 104',
  'EXAM ROOM B',
  "NURSE'S STATION",
  'TRIAGE',
  'COLD STORAGE',
  'AUTOPSY BAYS',
  'SUB-BASEMENT',
  'SOUTH EXIT',
] as const;
type SignLabel = (typeof SIGN_LABELS)[number];

const LIGHTBOX_LABELS = ['EXIT →', 'QUARANTINE', 'BIOHAZARD', 'EMERGENCY EXIT'] as const;
type LightboxLabel = (typeof LIGHTBOX_LABELS)[number];

function createSignAtlasTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(8411);

  const cellW = w / 2;
  const cellH = h / 4;
  for (let i = 0; i < SIGN_LABELS.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = col * cellW;
    const y = row * cellH;

    // Aged enamel hospital wall plate
    ctx.fillStyle = '#252d2f';
    ctx.fillRect(x, y, cellW, cellH);
    ctx.fillStyle = '#bcc2b8';
    ctx.fillRect(x + 8, y + 8, cellW - 16, cellH - 16);
    // Clinical dark stripe & grime smudge
    ctx.fillStyle = '#2c393b';
    ctx.fillRect(x + 14, y + 14, cellW - 28, 22);
    ctx.fillStyle = 'rgba(42, 36, 28, 0.16)';
    ctx.fillRect(x + 12, y + cellH - 34, cellW - 24, 24);
    for (let s = 0; s < 16; s++) {
      ctx.fillStyle = 'rgba(32, 30, 26, 0.14)';
      ctx.fillRect(x + 14 + rand() * (cellW - 28), y + 14 + rand() * (cellH - 28), 8 + rand() * 24, 3);
    }
    ctx.fillStyle = '#1b2021';
    ctx.font = 'bold 34px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(SIGN_LABELS[i], x + cellW * 0.5, y + cellH * 0.62);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLightboxAtlasTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const cellH = h / 4;

  for (let i = 0; i < LIGHTBOX_LABELS.length; i++) {
    const y = i * cellH;
    ctx.fillStyle = '#260808';
    ctx.fillRect(0, y, w, cellH);
    ctx.strokeStyle = '#ff4b40';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, y + 8, w - 16, cellH - 16);
    ctx.fillStyle = '#ffeae4';
    ctx.font = 'bold 34px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(LIGHTBOX_LABELS[i], w * 0.5, y + cellH * 0.52);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createScatteredPaperTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c8c1b0';
  ctx.fillRect(0, 0, 128, 160);
  ctx.fillStyle = 'rgba(42, 38, 32, 0.58)';
  ctx.fillRect(14, 18, 66, 5);
  for (let r = 0; r < 9; r++) {
    ctx.fillRect(14, 34 + r * 11, 48 + ((r * 29) % 52), 2.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeUvSubQuad(
  w: number,
  h: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  pos: [number, number, number],
  rot: [number, number, number]
): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h).toNonIndexed();
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, u0 + u * (u1 - u0), v0 + v * (v1 - v0));
  }
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
    new THREE.Vector3(1, 1, 1)
  );
  g.applyMatrix4(m);
  return g;
}

function addFireExtinguisherCabinet(
  b: StaticGeometryBatcher,
  x: number,
  y: number,
  z: number,
  rotY: number
): void {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  b.addBox('fireRed', m, 0.36, 0.68, 0.16, 0, 0, 0.08);
  b.addBox('darkTrim', m, 0.28, 0.44, 0.02, 0, 0.04, 0.165);
  b.addCylinder('fireRed', m, 0.068, 0.068, 0.38, 8, 0, -0.02, 0.12);
  b.addCylinder('chrome', m, 0.022, 0.028, 0.09, 6, 0, 0.2, 0.12);
}

function addOverturnedIVPole(b: StaticGeometryBatcher, x: number, z: number, rotY: number): void {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, 0.06, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  b.addCylinder('chrome', m, 0.015, 0.02, 1.72, 6, 0, 0.02, 0, 0, 0, Math.PI / 2);
  b.addBox('chrome', m, 0.022, 0.34, 0.022, -0.84, 0.04, 0);
  b.addBox('chrome', m, 0.022, 0.022, 0.34, -0.84, 0.04, 0);
  b.addBox('chrome', m, 0.016, 0.24, 0.016, 0.86, 0.03, 0);
}

function addWallConduitRun(
  b: StaticGeometryBatcher,
  x: number,
  y: number,
  z: number,
  len: number,
  alongZ: boolean
): void {
  const id = new THREE.Matrix4();
  if (alongZ) {
    b.addCylinder('rustMetal', id, 0.018, 0.018, len, 6, x, y, z, Math.PI / 2, 0, 0);
    b.addBox('darkTrim', id, 0.08, 0.12, 0.12, x, y, z - len * 0.35);
    b.addBox('darkTrim', id, 0.08, 0.12, 0.12, x, y, z + len * 0.35);
  } else {
    b.addCylinder('rustMetal', id, 0.018, 0.018, len, 6, x, y, z, 0, 0, Math.PI / 2);
    b.addBox('darkTrim', id, 0.12, 0.12, 0.08, x - len * 0.35, y, z);
    b.addBox('darkTrim', id, 0.12, 0.12, 0.08, x + len * 0.35, y, z);
  }
}

function addFloorDebrisCluster(
  b: StaticGeometryBatcher,
  paperTarget: THREE.BufferGeometry[],
  x: number,
  z: number,
  seed: number
): void {
  const rand = mulberry32(seed);
  // Fallen clipboard
  const cbMat = new THREE.Matrix4().compose(
    new THREE.Vector3(x, 0.01, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rand() * Math.PI * 2, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  b.addBox('wood', cbMat, 0.24, 0.012, 0.32, 0, 0, 0);
  b.addBox('chrome', cbMat, 0.1, 0.016, 0.032, 0, 0.01, -0.14);

  // Scattered loose clinical papers
  for (let i = 0; i < 4; i++) {
    const px = x + (rand() - 0.5) * 1.4;
    const pz = z + (rand() - 0.5) * 1.4;
    paperTarget.push(
      makeUvSubQuad(0.21, 0.28, 0, 0, 1, 1, [px, 0.008 + i * 0.002, pz], [-Math.PI / 2, rand() * Math.PI * 2, 0])
    );
  }

  // Subtle broken glass glints
  const id = new THREE.Matrix4();
  for (let g = 0; g < 6; g++) {
    const gx = x + (rand() - 0.5) * 1.1;
    const gz = z + (rand() - 0.5) * 1.1;
    b.addBox('glassGlint', id, 0.04 + rand() * 0.05, 0.004, 0.03 + rand() * 0.04, gx, 0.005, gz, 0, rand() * Math.PI, 0);
  }
}

export interface EnvDetailsResult {
  mistCards: DriftingMistCard[];
  extraTextures: THREE.Texture[];
}

/**
 * Adds rich batched architectural micro-detail (red emissive EXIT/QUARANTINE lightboxes,
 * wall signage plates, electrical conduits, fire cabinets, floor debris) and low-lying
 * drifting floor mist cards in Zone 3 (Morgue) & Zone 4 (Tunnels) — zero extra PointLights.
 */
export function buildEnvironmentalDetails(
  zoneGroups: Record<HospitalZoneId, THREE.Group>,
  zoneBatchers: Record<HospitalZoneId, StaticGeometryBatcher>,
  textures: WorldTextures
): EnvDetailsResult {
  const signAtlas = createSignAtlasTexture();
  const lightboxAtlas = createLightboxAtlasTexture();
  const paperTex = createScatteredPaperTexture();

  const signMat = new THREE.MeshStandardMaterial({
    map: signAtlas,
    roughness: 0.52,
    metalness: 0.22,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const lightboxMat = new THREE.MeshStandardMaterial({
    map: lightboxAtlas,
    color: 0xff5a4e,
    emissive: 0xe62b22,
    emissiveMap: lightboxAtlas,
    emissiveIntensity: 2.35,
    roughness: 0.3,
    side: THREE.DoubleSide,
  });
  const paperMat = new THREE.MeshStandardMaterial({
    map: paperTex,
    roughness: 0.92,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  const signGeos: Record<HospitalZoneId, THREE.BufferGeometry[]> = {
    z1_ward: [],
    z2_er: [],
    z3_morgue: [],
    z4_tunnels: [],
    z5_exit: [],
  };
  const lightboxGeos: Record<HospitalZoneId, THREE.BufferGeometry[]> = {
    z1_ward: [],
    z2_er: [],
    z3_morgue: [],
    z4_tunnels: [],
    z5_exit: [],
  };
  const paperGeos: Record<HospitalZoneId, THREE.BufferGeometry[]> = {
    z1_ward: [],
    z2_er: [],
    z3_morgue: [],
    z4_tunnels: [],
    z5_exit: [],
  };

  const addWallSign = (
    zoneId: HospitalZoneId,
    label: SignLabel,
    x: number,
    y: number,
    z: number,
    rotY: number
  ) => {
    const idx = SIGN_LABELS.indexOf(label);
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const u0 = col * 0.5;
    const u1 = u0 + 0.5;
    const v1 = 1 - row * 0.25;
    const v0 = v1 - 0.25;
    signGeos[zoneId].push(makeUvSubQuad(0.76, 0.24, u0, v0, u1, v1, [x, y, z], [0, rotY, 0]));
  };

  const addRedLightbox = (
    zoneId: HospitalZoneId,
    label: LightboxLabel,
    x: number,
    y: number,
    z: number,
    rotY: number
  ) => {
    const idx = LIGHTBOX_LABELS.indexOf(label);
    const v1 = 1 - idx * 0.25;
    const v0 = v1 - 0.25;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
      new THREE.Vector3(1, 1, 1)
    );
    // Steel housing + twin ceiling suspension rods (batched, 0 extra draw calls)
    zoneBatchers[zoneId].addBox('darkTrim', m, 0.78, 0.22, 0.1, 0, 0, 0);
    zoneBatchers[zoneId].addCylinder('rustMetal', m, 0.01, 0.01, WALL_HEIGHT - y - 0.1, 5, -0.3, (WALL_HEIGHT - y) * 0.5, 0);
    zoneBatchers[zoneId].addCylinder('rustMetal', m, 0.01, 0.01, WALL_HEIGHT - y - 0.1, 5, 0.3, (WALL_HEIGHT - y) * 0.5, 0);

    // Front & back glowing emissive panels (ZERO extra PointLights!)
    const sinR = Math.sin(rotY);
    const cosR = Math.cos(rotY);
    lightboxGeos[zoneId].push(
      makeUvSubQuad(0.72, 0.17, 0, v0, 1, v1, [x + sinR * 0.056, y, z + cosR * 0.056], [0, rotY, 0]),
      makeUvSubQuad(0.72, 0.17, 0, v0, 1, v1, [x - sinR * 0.056, y, z - cosR * 0.056], [0, rotY + Math.PI, 0])
    );
  };

  // ── Zone 1: Hospital Ward ────────────────────────────────────────────────
  addWallSign('z1_ward', 'WARD 104', 3.7, 1.88, 10.03, 0);
  addWallSign('z1_ward', 'EXAM ROOM B', 19.65, 1.88, 10.03, 0);
  addWallSign('z1_ward', "NURSE'S STATION", 20.03, 1.9, 17.0, Math.PI / 2);
  addRedLightbox('z1_ward', 'EXIT →', 17.4, 2.84, 12.0, -Math.PI / 2);
  addFireExtinguisherCabinet(zoneBatchers.z1_ward, 6.2, 1.35, 13.94, Math.PI);
  addWallConduitRun(zoneBatchers.z1_ward, 6.0, 2.42, 13.96, 7.2, false);
  addWallConduitRun(zoneBatchers.z1_ward, 2.04, 2.42, 12.0, 3.6, true);
  addOverturnedIVPole(zoneBatchers.z1_ward, 16.4, 11.15, 0.42);
  addFloorDebrisCluster(zoneBatchers.z1_ward, paperGeos.z1_ward, 10.7, 12.5, 101);
  addFloorDebrisCluster(zoneBatchers.z1_ward, paperGeos.z1_ward, 22.1, 15.2, 102);

  // ── Zone 2: Emergency Dept ───────────────────────────────────────────────
  addWallSign('z2_er', 'TRIAGE', 12.0, 2.08, 24.03, 0);
  addRedLightbox('z2_er', 'QUARANTINE', 14.0, 2.84, 26.8, 0);
  addRedLightbox('z2_er', 'EXIT →', 20.0, 2.74, 35.65, Math.PI);
  addFireExtinguisherCabinet(zoneBatchers.z2_er, 25.94, 1.35, 27.2, -Math.PI / 2);
  addWallConduitRun(zoneBatchers.z2_er, 13.5, 2.48, 24.04, 12.0, false);
  addWallConduitRun(zoneBatchers.z2_er, 25.96, 2.48, 27.0, 5.4, true);
  addOverturnedIVPole(zoneBatchers.z2_er, 8.6, 26.2, -0.68);
  addFloorDebrisCluster(zoneBatchers.z2_er, paperGeos.z2_er, 17.5, 28.4, 201);
  addFloorDebrisCluster(zoneBatchers.z2_er, paperGeos.z2_er, 6.4, 33.4, 202);

  // ── Zone 3: Underground Morgue ───────────────────────────────────────────
  addWallSign('z3_morgue', 'COLD STORAGE', 9.0, 1.98, 39.97, Math.PI);
  addWallSign('z3_morgue', 'AUTOPSY BAYS', 19.0, 1.98, 39.97, Math.PI);
  addRedLightbox('z3_morgue', 'BIOHAZARD', 14.0, 2.84, 45.0, 0);
  addWallConduitRun(zoneBatchers.z3_morgue, 14.0, 2.46, 38.04, 18.0, false);
  addFloorDebrisCluster(zoneBatchers.z3_morgue, paperGeos.z3_morgue, 14.0, 42.4, 301);

  // ── Zone 4: Maintenance Tunnels ──────────────────────────────────────────
  addWallSign('z4_tunnels', 'SUB-BASEMENT', 14.0, 2.04, 50.03, 0);
  addRedLightbox('z4_tunnels', 'EMERGENCY EXIT', 14.0, 2.84, 57.5, Math.PI);
  addFireExtinguisherCabinet(zoneBatchers.z4_tunnels, 10.6, 1.35, 57.94, Math.PI);
  addWallConduitRun(zoneBatchers.z4_tunnels, 14.0, 2.38, 50.04, 18.0, false);
  addWallConduitRun(zoneBatchers.z4_tunnels, 2.04, 2.38, 54.0, 6.4, true);
  addWallConduitRun(zoneBatchers.z4_tunnels, 25.96, 2.38, 54.0, 6.4, true);

  // ── Zone 5: Hospital Exit ────────────────────────────────────────────────
  addWallSign('z5_exit', 'SOUTH EXIT', 6.03, 2.04, 65.0, Math.PI / 2);
  addRedLightbox('z5_exit', 'EMERGENCY EXIT', 14.0, 2.94, 67.55, Math.PI);
  addFireExtinguisherCabinet(zoneBatchers.z5_exit, 21.94, 1.35, 64.6, -Math.PI / 2);
  addFloorDebrisCluster(zoneBatchers.z5_exit, paperGeos.z5_exit, 11.4, 65.8, 501);

  // Flush merged signage, lightboxes & scattered papers (max 3 draw calls per zone)
  const flushGeoList = (grp: THREE.Group, list: THREE.BufferGeometry[], mat: THREE.Material) => {
    if (list.length === 0) return;
    const merged = mergeGeometries(list, false);
    for (let i = 0; i < list.length; i++) list[i].dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = true;
    grp.add(mesh);
  };

  for (const zid of Object.keys(zoneGroups) as HospitalZoneId[]) {
    const grp = zoneGroups[zid];
    flushGeoList(grp, signGeos[zid], signMat);
    flushGeoList(grp, lightboxGeos[zid], lightboxMat);
    flushGeoList(grp, paperGeos[zid], paperMat);
  }

  // Drifting low-lying floor mist cards in Zone 3 (Morgue) & Zone 4 (Tunnels)
  const mistCards: DriftingMistCard[] = [];
  const morgueMistMat = new THREE.MeshBasicMaterial({
    map: textures.mistSprite,
    color: 0x94b2bc,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const tunnelMistMat = new THREE.MeshBasicMaterial({
    map: textures.mistSprite,
    color: 0xb8a28e,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mistSpecs: ReadonlyArray<{
    zoneId: 'z3_morgue' | 'z4_tunnels';
    x: number;
    y: number;
    z: number;
    w: number;
    d: number;
    ampX: number;
    ampZ: number;
    speed: number;
  }> = [
    { zoneId: 'z3_morgue', x: 8.5, y: 0.28, z: 39.0, w: 5.4, d: 3.2, ampX: 0.7, ampZ: 0.25, speed: 0.26 },
    { zoneId: 'z3_morgue', x: 18.8, y: 0.34, z: 39.2, w: 5.2, d: 3.0, ampX: -0.65, ampZ: 0.22, speed: 0.22 },
    { zoneId: 'z3_morgue', x: 14.0, y: 0.25, z: 42.2, w: 4.0, d: 4.4, ampX: 0.35, ampZ: 0.55, speed: 0.29 },
    { zoneId: 'z3_morgue', x: 9.2, y: 0.32, z: 45.0, w: 5.8, d: 3.2, ampX: 0.75, ampZ: -0.25, speed: 0.24 },
    { zoneId: 'z3_morgue', x: 19.5, y: 0.28, z: 45.2, w: 5.2, d: 3.0, ampX: -0.6, ampZ: 0.28, speed: 0.27 },
    { zoneId: 'z4_tunnels', x: 8.5, y: 0.32, z: 51.0, w: 5.6, d: 3.0, ampX: 0.8, ampZ: 0.2, speed: 0.31 },
    { zoneId: 'z4_tunnels', x: 19.2, y: 0.28, z: 51.0, w: 5.4, d: 3.0, ampX: -0.75, ampZ: 0.22, speed: 0.28 },
    { zoneId: 'z4_tunnels', x: 9.0, y: 0.36, z: 54.0, w: 3.2, d: 4.4, ampX: 0.25, ampZ: 0.65, speed: 0.33 },
    { zoneId: 'z4_tunnels', x: 19.0, y: 0.34, z: 54.0, w: 3.2, d: 4.4, ampX: -0.25, ampZ: -0.6, speed: 0.29 },
    { zoneId: 'z4_tunnels', x: 14.0, y: 0.26, z: 57.0, w: 6.2, d: 3.2, ampX: 0.85, ampZ: 0.22, speed: 0.25 },
  ];

  for (let i = 0; i < mistSpecs.length; i++) {
    const ms = mistSpecs[i];
    const geo = new THREE.PlaneGeometry(ms.w, ms.d);
    const mat = ms.zoneId === 'z3_morgue' ? morgueMistMat : tunnelMistMat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(ms.x, ms.y, ms.z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = 2;
    zoneGroups[ms.zoneId].add(mesh);
    mistCards.push({
      mesh,
      zoneId: ms.zoneId,
      baseX: ms.x,
      baseZ: ms.z,
      ampX: ms.ampX,
      ampZ: ms.ampZ,
      speed: ms.speed,
      phase: i * 1.37,
    });
  }

  return { mistCards, extraTextures: [signAtlas, lightboxAtlas, paperTex] };
}
