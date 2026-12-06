import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { HospitalZoneId } from '../core/EventBus';
import { BREAKER_BOX_POS, TUNNEL_BREAKERS, WALL_HEIGHT } from './MapData';
import type { StaticGeometryBatcher } from './PropFactory';
import { mulberry32 } from './TextureHelpers';

const WAYFINDING_SIGNS = [
  '← EXAM ROOMS   |   NURSE STATION →',
  'EXAM ROOM B ↑   |   ER DOORS ↓',
  'EMERGENCY DEPT  ↓',
  '← TRIAGE OFFICE   |   MORGUE B1 →',
  'MORGUE B1  ↓',
  '← COLD LAB   |   MAINT. TUNNELS →',
  'AUX BREAKERS (W/N/E)  ·  SOUTH EXIT ↓',
  'SOUTH EXIT — EMERGENCY SHUTTER ↓',
] as const;

type WayfindingSignLabel = (typeof WAYFINDING_SIGNS)[number];

/**
 * 512x512 procedural atlas for weathered institutional floor guide stripes & industrial
 * yellow-black hazard power conduits (4 horizontal bands, tileable along U).
 */
function createFloorStripeAtlas(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(10472);

  ctx.clearRect(0, 0, w, h);

  const drawHospitalBand = (
    rowIdx: number,
    mainColor: string,
    accentColor: string,
    chevronColor: string
  ) => {
    const y0 = rowIdx * 128;
    // Outer worn dual edges + main institutional paint band
    ctx.fillStyle = mainColor;
    ctx.fillRect(0, y0 + 26, w, 50);
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, y0 + 82, w, 20);

    // Subtle directional chevron ticks painted along the stripe
    ctx.fillStyle = chevronColor;
    for (let x = 24; x < w; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x, y0 + 36);
      ctx.lineTo(x + 20, y0 + 51);
      ctx.lineTo(x, y0 + 66);
      ctx.lineTo(x + 9, y0 + 66);
      ctx.lineTo(x + 29, y0 + 51);
      ctx.lineTo(x + 9, y0 + 36);
      ctx.closePath();
      ctx.fill();
    }

    // Authentic scuff marks, chipped floor paint & grime attrition
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 65; i++) {
      const sx = rand() * w;
      const sy = y0 + 20 + rand() * 88;
      ctx.fillStyle = `rgba(0,0,0,${0.18 + rand() * 0.45})`;
      ctx.fillRect(sx, sy, 6 + rand() * 34, 2 + rand() * 7);
    }
    ctx.globalCompositeOperation = 'source-over';
  };

  // Row 0: Zone 1 Ward — Faded institutional teal + ivory
  drawHospitalBand(0, 'rgba(62, 134, 128, 0.86)', 'rgba(208, 214, 202, 0.78)', 'rgba(232, 238, 228, 0.55)');
  // Row 1: Zone 2 ER — Weathered amber triage line
  drawHospitalBand(1, 'rgba(202, 134, 48, 0.88)', 'rgba(226, 198, 138, 0.72)', 'rgba(248, 234, 194, 0.55)');
  // Row 2: Zone 3 Morgue — Cold slate-blue autopsy guide
  drawHospitalBand(2, 'rgba(74, 124, 152, 0.86)', 'rgba(176, 198, 210, 0.72)', 'rgba(218, 234, 242, 0.52)');

  // Row 3: Zone 4/5 Tunnels — Worn yellow-black industrial hazard power conduit stripe
  const y3 = 3 * 128;
  ctx.fillStyle = 'rgba(24, 22, 20, 0.92)';
  ctx.fillRect(0, y3 + 22, w, 84);
  ctx.fillStyle = 'rgba(214, 162, 38, 0.9)';
  for (let x = -64; x < w + 64; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, y3 + 26);
    ctx.lineTo(x + 22, y3 + 26);
    ctx.lineTo(x + 48, y3 + 102);
    ctx.lineTo(x + 26, y3 + 102);
    ctx.closePath();
    ctx.fill();
  }
  // Center insulated cable ridge
  ctx.fillStyle = 'rgba(46, 44, 40, 0.85)';
  ctx.fillRect(0, y3 + 56, w, 16);
  ctx.fillStyle = 'rgba(236, 192, 76, 0.62)';
  ctx.fillRect(0, y3 + 61, w, 5);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 50; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.14 + rand() * 0.34})`;
    ctx.fillRect(rand() * w, y3 + 20 + rand() * 88, 5 + rand() * 26, 3 + rand() * 6);
  }
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1024x1024 atlas of 8 weathered, subtly backlit hospital directional signs.
 * Drawn in high-contrast institutional typography with scuff marks & recessed border.
 */
function createDirectionalSignAtlas(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 1024;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rand = mulberry32(10479);

  const cellH = h / WAYFINDING_SIGNS.length; // 128px tall x 1024px wide per sign

  const bandTints = [
    '#2a5250', // Z1 Ward teal
    '#2a5250', // Z1 Exam B / ER
    '#6e2f24', // Z1 -> ER red-amber
    '#6e4b22', // Z2 Triage amber
    '#284558', // Z2 -> Morgue cold blue
    '#284558', // Z3 Morgue blue
    '#6e541c', // Z4 Tunnels industrial amber
    '#7a2622', // Z5 Exit crimson
  ];

  for (let i = 0; i < WAYFINDING_SIGNS.length; i++) {
    const y = i * cellH;
    // Aged steel frame
    ctx.fillStyle = '#14191b';
    ctx.fillRect(0, y, w, cellH);

    // Backlit weathered clinical face
    ctx.fillStyle = '#1f2729';
    ctx.fillRect(10, y + 10, w - 20, cellH - 20);

    // Color-coded zone header bar
    ctx.fillStyle = bandTints[i];
    ctx.fillRect(14, y + 14, w - 28, 16);

    // Subtle glowing hairline frame
    ctx.strokeStyle = 'rgba(210, 218, 212, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(14, y + 14, w - 28, cellH - 28);

    // Crisp institutional stencil typography
    ctx.fillStyle = '#e6ece4';
    ctx.font = 'bold 38px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(WAYFINDING_SIGNS[i], w * 0.5, y + cellH * 0.6);

    // Subtle water stains & age streaks
    for (let s = 0; s < 14; s++) {
      ctx.fillStyle = `rgba(14, 16, 15, ${0.14 + rand() * 0.2})`;
      ctx.fillRect(16 + rand() * (w - 32), y + 14 + rand() * (cellH - 28), 10 + rand() * 44, 3 + rand() * 5);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function createFloorStripQuad(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  width: number,
  rowIdx: number,
  yOffset = 0.011
): THREE.BufferGeometry {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const cx = (x0 + x1) * 0.5;
  const cz = (z0 + z1) * 0.5;
  // Angle in XZ plane so local +X runs from (x0,z0) -> (x1,z1)
  const yaw = Math.atan2(-dz, dx);

  const g = new THREE.PlaneGeometry(len, width).toNonIndexed();
  const uv = g.getAttribute('uv');
  const v1 = 1 - rowIdx * 0.25;
  const v0 = v1 - 0.25;
  const uRepeat = Math.max(0.5, len / 2.2);
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, u * uRepeat, v0 + v * (v1 - v0));
  }

  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(cx, yOffset, cz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, yaw, 0, 'YXZ')),
    new THREE.Vector3(1, 1, 1)
  );
  g.applyMatrix4(m);
  return g;
}

function createSignQuad(
  w: number,
  h: number,
  signIdx: number,
  x: number,
  y: number,
  z: number,
  rotY: number
): THREE.BufferGeometry {
  const stepV = 1 / WAYFINDING_SIGNS.length;
  const v1 = 1 - signIdx * stepV;
  const v0 = v1 - stepV;
  const g = new THREE.PlaneGeometry(w, h).toNonIndexed();
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, u, v0 + v * (v1 - v0));
  }
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  g.applyMatrix4(m);
  return g;
}

/**
 * Pooled zero-allocation electrical spark burst emitter (16 particles, 1 draw call, 0 lights).
 * Fires brief blue-white sparks from the nearest unpowered breaker box until repaired.
 */
export class ElectricalSparkPool {
  private static readonly COUNT = 16;
  public readonly points: THREE.Points;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly velX = new Float32Array(ElectricalSparkPool.COUNT);
  private readonly velY = new Float32Array(ElectricalSparkPool.COUNT);
  private readonly velZ = new Float32Array(ElectricalSparkPool.COUNT);
  private readonly mat: THREE.PointsMaterial;

  private activeTimer = 0;
  private cooldown = 1.4;
  private burstOriginX = 0;
  private burstOriginY = 0;
  private burstOriginZ = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(ElectricalSparkPool.COUNT * 3);
    this.posAttr = new THREE.BufferAttribute(pos, 3);
    geo.setAttribute('position', this.posAttr);

    this.mat = new THREE.PointsMaterial({
      color: 0xaee4ff,
      size: 0.065,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.visible = false;
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  /**
   * Zero-allocation update: picks nearest active unpowered breaker within 13m and fires intermittent sparks.
   */
  public update(
    dt: number,
    px: number,
    pz: number,
    z1Powered: boolean,
    flippedTunnelBreakers: ReadonlySet<string>,
    visibleZones: ReadonlySet<HospitalZoneId>
  ): void {
    if (this.activeTimer > 0) {
      this.activeTimer -= dt;
      if (this.activeTimer <= 0) {
        this.points.visible = false;
      } else {
        const arr = this.posAttr.array as Float32Array;
        for (let i = 0; i < ElectricalSparkPool.COUNT; i++) {
          const i3 = i * 3;
          this.velY[i] -= 4.8 * dt;
          arr[i3] += this.velX[i] * dt;
          arr[i3 + 1] += this.velY[i] * dt;
          arr[i3 + 2] += this.velZ[i] * dt;
        }
        this.posAttr.needsUpdate = true;
        this.mat.opacity = Math.min(1, this.activeTimer * 3.8);
      }
      return;
    }

    this.cooldown -= dt;
    if (this.cooldown > 0) return;

    // Find nearest unpowered breaker inside visible zones
    let found = false;
    let bestD2 = 13 * 13;
    let tx = 0;
    let ty = 1.48;
    let tz = 0;
    let nx = 0;
    let nz = -1;

    if (!z1Powered && visibleZones.has('z1_ward')) {
      const dx = BREAKER_BOX_POS.x - px;
      const dz = BREAKER_BOX_POS.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        tx = BREAKER_BOX_POS.x;
        ty = BREAKER_BOX_POS.y - 0.04;
        tz = BREAKER_BOX_POS.z - 0.14;
        nx = 0;
        nz = -1;
        found = true;
      }
    }

    if (visibleZones.has('z4_tunnels')) {
      for (let i = 0; i < TUNNEL_BREAKERS.length; i++) {
        const tb = TUNNEL_BREAKERS[i];
        if (flippedTunnelBreakers.has(tb.id)) continue;
        const dx = tb.x - px;
        const dz = tb.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          const outX = -Math.sin(tb.rotY);
          const outZ = -Math.cos(tb.rotY);
          tx = tb.x + outX * 0.14;
          ty = tb.y - 0.04;
          tz = tb.z + outZ * 0.14;
          nx = outX;
          nz = outZ;
          found = true;
        }
      }
    }

    if (!found) {
      this.cooldown = 0.6;
      return;
    }

    this.burstOriginX = tx;
    this.burstOriginY = ty;
    this.burstOriginZ = tz;
    this.activeTimer = 0.28;
    this.cooldown = 2.4 + Math.random() * 2.2;

    const arr = this.posAttr.array as Float32Array;
    for (let i = 0; i < ElectricalSparkPool.COUNT; i++) {
      const i3 = i * 3;
      arr[i3] = this.burstOriginX + (Math.random() - 0.5) * 0.06;
      arr[i3 + 1] = this.burstOriginY + (Math.random() - 0.5) * 0.06;
      arr[i3 + 2] = this.burstOriginZ + (Math.random() - 0.5) * 0.06;
      const spd = 0.7 + Math.random() * 1.45;
      this.velX[i] = nx * spd + (Math.random() - 0.5) * 0.9;
      this.velY[i] = 0.4 + Math.random() * 1.1;
      this.velZ[i] = nz * spd + (Math.random() - 0.5) * 0.9;
    }
    this.posAttr.needsUpdate = true;
    this.mat.opacity = 1.0;
    this.points.visible = true;
  }

  public dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
    this.points.removeFromParent();
  }
}

export interface WayfindingBuildResult {
  extraTextures: THREE.Texture[];
}

/**
 * Builds merged per-zone hospital floor guide stripes, Zone 4 industrial power conduits
 * connecting all 3 auxiliary breakers to the South Exit Blast Door, and faintly backlit
 * institutional directional wall/overhead plaques — ZERO extra PointLights, max 2 draw calls/zone.
 */
export function buildHospitalWayfinding(
  zoneGroups: Record<HospitalZoneId, THREE.Group>,
  zoneBatchers: Record<HospitalZoneId, StaticGeometryBatcher>,
  maxAnisotropy: number
): WayfindingBuildResult {
  const stripeTex = createFloorStripeAtlas(maxAnisotropy);
  const signTex = createDirectionalSignAtlas(maxAnisotropy);

  const stripeMat = new THREE.MeshStandardMaterial({
    map: stripeTex,
    transparent: true,
    opacity: 0.9,
    roughness: 0.78,
    metalness: 0.06,
    emissive: 0x1c2220,
    emissiveMap: stripeTex,
    emissiveIntensity: 0.18,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    emissive: 0xdbe6de,
    emissiveMap: signTex,
    emissiveIntensity: 0.58,
    roughness: 0.46,
    metalness: 0.16,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  const stripeGeos: Record<HospitalZoneId, THREE.BufferGeometry[]> = {
    z1_ward: [],
    z2_er: [],
    z3_morgue: [],
    z4_tunnels: [],
    z5_exit: [],
  };
  const signGeos: Record<HospitalZoneId, THREE.BufferGeometry[]> = {
    z1_ward: [],
    z2_er: [],
    z3_morgue: [],
    z4_tunnels: [],
    z5_exit: [],
  };

  const addStripe = (
    zoneId: HospitalZoneId,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    width: number,
    rowIdx: number,
    yOff = 0.012
  ) => {
    stripeGeos[zoneId].push(createFloorStripQuad(x0, z0, x1, z1, width, rowIdx, yOff));
  };

  const addWallDirectional = (
    zoneId: HospitalZoneId,
    label: WayfindingSignLabel,
    x: number,
    y: number,
    z: number,
    rotY: number,
    w = 1.48,
    h = 0.24
  ) => {
    const idx = WAYFINDING_SIGNS.indexOf(label);
    signGeos[zoneId].push(createSignQuad(w, h, idx, x, y, z, rotY));
  };

  const addOverheadDirectional = (
    zoneId: HospitalZoneId,
    label: WayfindingSignLabel,
    x: number,
    y: number,
    z: number,
    rotY: number,
    w = 1.42,
    h = 0.23
  ) => {
    const idx = WAYFINDING_SIGNS.indexOf(label);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
      new THREE.Vector3(1, 1, 1)
    );
    // Steel casing + ceiling hangers batched into zone static geometry (0 extra draw calls)
    zoneBatchers[zoneId].addBox('darkTrim', m, w + 0.06, h + 0.05, 0.08, 0, 0, 0);
    const rodH = Math.max(0.12, WALL_HEIGHT - y - h * 0.5);
    zoneBatchers[zoneId].addCylinder('rustMetal', m, 0.01, 0.01, rodH, 5, -w * 0.36, (WALL_HEIGHT - y) * 0.5, 0);
    zoneBatchers[zoneId].addCylinder('rustMetal', m, 0.01, 0.01, rodH, 5, w * 0.36, (WALL_HEIGHT - y) * 0.5, 0);

    const sinR = Math.sin(rotY);
    const cosR = Math.cos(rotY);
    signGeos[zoneId].push(
      createSignQuad(w, h, idx, x + sinR * 0.046, y, z + cosR * 0.046, rotY),
      createSignQuad(w, h, idx, x - sinR * 0.046, y, z - cosR * 0.046, rotY + Math.PI)
    );
  };

  // ── Zone 1: Hospital Ward (Teal/Ivory Guide Stripes + Directional Signs) ───
  // Ward 104 doorway -> East Corridor -> Corridor Wing -> ER Double Doors
  addStripe('z1_ward', 5.0, 9.3, 5.0, 12.0, 0.28, 0);
  addStripe('z1_ward', 5.0, 12.0, 22.0, 12.0, 0.28, 0);
  addStripe('z1_ward', 22.0, 12.0, 22.0, 19.65, 0.28, 0);
  // Subtle branch north into Exam Room B (30A Fuse)
  addStripe('z1_ward', 21.0, 11.9, 21.0, 9.35, 0.22, 0, 0.013);
  // Branch west from Corridor Wing through Nurse's Station Staff Door to Breaker Box
  addStripe('z1_ward', 21.9, 19.0, 13.8, 19.0, 0.24, 0, 0.013);
  addStripe('z1_ward', 13.8, 19.0, 13.8, 21.45, 0.24, 0, 0.014);

  addWallDirectional('z1_ward', '← EXAM ROOMS   |   NURSE STATION →', 5.6, 2.02, 13.96, Math.PI, 1.56, 0.24);
  addOverheadDirectional('z1_ward', 'EXAM ROOM B ↑   |   ER DOORS ↓', 21.2, 2.74, 12.0, -Math.PI / 2, 1.44, 0.22);
  addOverheadDirectional('z1_ward', 'EMERGENCY DEPT  ↓', 22.0, 2.74, 15.8, Math.PI, 1.16, 0.22);

  // ── Zone 2: Emergency Dept. (Amber Triage Floor Line + Signs) ──────────────
  addStripe('z2_er', 22.0, 22.2, 22.0, 25.6, 0.3, 1);
  addStripe('z2_er', 22.0, 25.6, 5.0, 25.6, 0.28, 1);
  addStripe('z2_er', 5.0, 25.6, 5.0, 30.65, 0.24, 1, 0.013); // Triage Office spur
  addStripe('z2_er', 20.0, 25.6, 20.0, 35.6, 0.3, 1, 0.013); // Morgue Hall main run

  addWallDirectional('z2_er', '← TRIAGE OFFICE   |   MORGUE B1 →', 13.6, 2.08, 29.96, Math.PI, 1.62, 0.25);
  addOverheadDirectional('z2_er', 'MORGUE B1  ↓', 20.0, 2.74, 31.4, Math.PI, 1.05, 0.22);

  // ── Zone 3: Underground Morgue (Cold Slate-Blue Guide Line + Signs) ────────
  addStripe('z3_morgue', 20.0, 36.4, 20.0, 39.0, 0.28, 2);
  addStripe('z3_morgue', 20.0, 39.0, 3.0, 39.0, 0.26, 2);
  addStripe('z3_morgue', 3.0, 39.0, 3.0, 45.0, 0.26, 2);
  addStripe('z3_morgue', 3.0, 45.0, 20.0, 45.0, 0.28, 2);
  addStripe('z3_morgue', 5.0, 45.0, 5.0, 46.5, 0.22, 2, 0.013); // Cold Lab spur
  addStripe('z3_morgue', 20.0, 45.0, 20.0, 47.6, 0.28, 2, 0.013); // Maintenance Gate approach

  addWallDirectional('z3_morgue', '← COLD LAB   |   MAINT. TUNNELS →', 14.0, 2.06, 45.96, Math.PI, 1.62, 0.24);

  // ── Zone 4: Maintenance Tunnels (Yellow-Black Hazard Power Conduits) ───────
  // Traces from ALL 3 Auxiliary Breakers directly back to the South Exit Blast Door (14, 59.6)
  // Entry stub from Morgue Gate
  addStripe('z4_tunnels', 20.0, 48.4, 20.0, 51.0, 0.28, 3);
  // Breaker #2 (North, x=14.0, z=51.88) -> west along North Pipeway -> down gx=4 (x=9.0) -> Collector -> Blast Door
  addStripe('z4_tunnels', 14.0, 51.55, 9.0, 51.0, 0.28, 3);
  addStripe('z4_tunnels', 9.0, 51.0, 9.0, 57.0, 0.28, 3);
  // Also connect North Pipeway east/west toward West & East branches so players entering from (20,50) see conduits immediately
  addStripe('z4_tunnels', 20.0, 51.0, 14.0, 51.0, 0.24, 3, 0.013);
  addStripe('z4_tunnels', 20.0, 51.0, 25.0, 51.0, 0.24, 3, 0.013);
  addStripe('z4_tunnels', 9.0, 51.0, 3.0, 51.0, 0.24, 3, 0.013);
  // Breaker #1 (West, x=2.12, z=54.0) -> West Branch (x=3.0) -> Collector -> Blast Door
  addStripe('z4_tunnels', 3.0, 51.0, 3.0, 57.0, 0.28, 3);
  addStripe('z4_tunnels', 2.25, 54.0, 3.05, 54.0, 0.26, 3, 0.014);
  // Breaker #3 (East, x=25.88, z=54.0) -> East Branch (x=25.0) -> Collector -> Blast Door
  addStripe('z4_tunnels', 25.0, 51.0, 25.0, 57.0, 0.28, 3);
  addStripe('z4_tunnels', 25.75, 54.0, 24.95, 54.0, 0.26, 3, 0.014);
  // South Collector converging into South Exit Blast Door (14.0, 59.6)
  addStripe('z4_tunnels', 3.0, 57.0, 14.0, 57.0, 0.3, 3, 0.013);
  addStripe('z4_tunnels', 25.0, 57.0, 14.0, 57.0, 0.3, 3, 0.013);
  addStripe('z4_tunnels', 14.0, 57.0, 14.0, 59.6, 0.34, 3, 0.014);

  // Raised physical conduit pipes climbing down from each Tunnel Breaker into the floor hazard track (batched, 0 extra draw calls)
  const idMat = new THREE.Matrix4();
  zoneBatchers.z4_tunnels.addCylinder('rustMetal', idMat, 0.028, 0.028, 1.35, 6, 2.08, 0.72, 54.0);
  zoneBatchers.z4_tunnels.addCylinder('rustMetal', idMat, 0.028, 0.028, 1.35, 6, 14.0, 0.72, 51.92);
  zoneBatchers.z4_tunnels.addCylinder('rustMetal', idMat, 0.028, 0.028, 1.35, 6, 25.92, 0.72, 54.0);

  addWallDirectional('z4_tunnels', 'AUX BREAKERS (W/N/E)  ·  SOUTH EXIT ↓', 19.6, 2.1, 51.96, Math.PI, 1.72, 0.25);

  // ── Zone 5: Hospital Exit Lobby ────────────────────────────────────────────
  addStripe('z5_exit', 14.0, 60.4, 14.0, 67.3, 0.34, 3);
  addStripe('z5_exit', 14.0, 67.2, 18.0, 67.2, 0.26, 3, 0.013); // Leads straight to Override Lever
  addOverheadDirectional('z5_exit', 'SOUTH EXIT — EMERGENCY SHUTTER ↓', 14.0, 2.74, 63.2, Math.PI, 1.66, 0.24);

  const flushMerged = (grp: THREE.Group, geos: THREE.BufferGeometry[], mat: THREE.Material, receiveShadow: boolean) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = receiveShadow;
    grp.add(mesh);
  };

  for (const zid of Object.keys(zoneGroups) as HospitalZoneId[]) {
    flushMerged(zoneGroups[zid], stripeGeos[zid], stripeMat, true);
    flushMerged(zoneGroups[zid], signGeos[zid], signMat, false);
  }

  return { extraTextures: [stripeTex, signTex] };
}
