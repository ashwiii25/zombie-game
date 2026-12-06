import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL_SIZE, type CollisionGrid } from '../core/CollisionGrid';
import type { HospitalZoneId } from '../core/EventBus';
import {
  BLOOD_DECALS,
  getZoneForRow,
  HOSPITAL_GRID,
  HOSPITAL_ZONES,
  LIGHT_FIXTURES,
  MAP_COLS,
  MAP_ROWS,
  PROPS,
  WALL_HEIGHT,
} from './MapData';
import { createBoardedAmbulanceWindow } from './PickupFactory';
import type { WorldTextures } from './TextureFactory';
import {
  StaticGeometryBatcher,
  addChair,
  addExamTable,
  addFluorescentHousing,
  addHospitalBed,
  addIVStand,
  addMedicineCabinet,
  addNightstandWithRadio,
  addReceptionCounter,
  type PropMaterials,
} from './PropFactory';
import { createCrouchDuctObstacle } from './InteractiveProps';
import { buildEnvironmentalDetails, type DriftingMistCard } from './EnvDetailBuilder';
import { buildHospitalWayfinding } from './WayfindingBuilder';

export interface FlickerFixture {
  id: string;
  zoneId: HospitalZoneId;
  x: number;
  z: number;
  tubeMat: THREE.MeshStandardMaterial;
  pointLight: THREE.PointLight | null;
  baseColorHex: number;
  baseIntensity: number;
  speed: number;
  depth: number;
  phase: number;
  blackoutTimer: number;
  arcTimer: number;
}

export interface StrobeWindow {
  redMat: THREE.MeshStandardMaterial;
  blueMat: THREE.MeshStandardMaterial;
}

export interface RoomShellBuildResult {
  zoneGroups: Record<HospitalZoneId, THREE.Group>;
  fixtures: FlickerFixture[];
  crouchObstacles: THREE.Object3D[];
  radioLedMat: THREE.MeshStandardMaterial | null;
  strobeWindows: StrobeWindow[];
  mistCards: DriftingMistCard[];
  extraTextures: THREE.Texture[];
}

function pushQuad(
  target: THREE.BufferGeometry[],
  w: number,
  h: number,
  pos: [number, number, number],
  rot: [number, number, number]
): void {
  const g = new THREE.PlaneGeometry(w, h).toNonIndexed();
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
    new THREE.Vector3(1, 1, 1)
  );
  g.applyMatrix4(m);
  target.push(g);
}

export function buildStaticRoomShell(
  scene: THREE.Scene,
  collisionGrid: CollisionGrid,
  textures: WorldTextures,
  propMats: PropMaterials,
  maxAnisotropy = 4
): RoomShellBuildResult {
  const zoneGroups = {} as Record<HospitalZoneId, THREE.Group>;
  const zoneFloorGeos = {} as Record<HospitalZoneId, THREE.BufferGeometry[]>;
  const zoneCeilGeos = {} as Record<HospitalZoneId, THREE.BufferGeometry[]>;
  const zoneWallGeos = {} as Record<HospitalZoneId, THREE.BufferGeometry[]>;
  const zoneDecalGeos = {} as Record<HospitalZoneId, THREE.BufferGeometry[]>;
  const zoneBatchers = {} as Record<HospitalZoneId, StaticGeometryBatcher>;

  for (const zm of HOSPITAL_ZONES) {
    const grp = new THREE.Group();
    grp.name = zm.id;
    scene.add(grp);
    zoneGroups[zm.id] = grp;
    zoneFloorGeos[zm.id] = [];
    zoneCeilGeos[zm.id] = [];
    zoneWallGeos[zm.id] = [];
    zoneDecalGeos[zm.id] = [];
    zoneBatchers[zm.id] = new StaticGeometryBatcher();
  }

  const idMat = new THREE.Matrix4();
  const fixtures: FlickerFixture[] = [];
  const crouchObstacles: THREE.Object3D[] = [];
  const strobeWindows: StrobeWindow[] = [];
  let radioLedMat: THREE.MeshStandardMaterial | null = null;

  const isSolid = (gx: number, gz: number): boolean => {
    if (gx < 0 || gx >= MAP_COLS || gz < 0 || gz >= MAP_ROWS) return true;
    return HOSPITAL_GRID[gz][gx] === '#';
  };

  for (let gz = 0; gz < MAP_ROWS; gz++) {
    const zoneId = getZoneForRow(gz);
    for (let gx = 0; gx < MAP_COLS; gx++) {
      const solid = isSolid(gx, gz);
      collisionGrid.setWallCell(gx, gz, solid);
      if (solid) continue;

      const cx = gx * CELL_SIZE + CELL_SIZE * 0.5;
      const cz = gz * CELL_SIZE + CELL_SIZE * 0.5;
      pushQuad(zoneFloorGeos[zoneId], CELL_SIZE, CELL_SIZE, [cx, 0, cz], [-Math.PI / 2, 0, 0]);
      pushQuad(zoneCeilGeos[zoneId], CELL_SIZE, CELL_SIZE, [cx, WALL_HEIGHT, cz], [Math.PI / 2, 0, 0]);

      const half = CELL_SIZE * 0.5;
      const dirs: Array<[number, number, number, number, number]> = [
        [0, -1, cx, cz - half, 0],
        [0, 1, cx, cz + half, Math.PI],
        [-1, 0, cx - half, cz, Math.PI / 2],
        [1, 0, cx + half, cz, -Math.PI / 2],
      ];

      for (const [dx, dz, wx, wz, ry] of dirs) {
        if (!isSolid(gx + dx, gz + dz)) continue;
        pushQuad(zoneWallGeos[zoneId], CELL_SIZE, WALL_HEIGHT, [wx, WALL_HEIGHT * 0.5, wz], [0, ry, 0]);
        const nx = -dx * 0.025;
        const nz = -dz * 0.025;
        const isNS = dz !== 0;
        zoneBatchers[zoneId].addBox('darkTrim', idMat, isNS ? CELL_SIZE : 0.05, 0.13, isNS ? 0.05 : CELL_SIZE, wx + nx, 0.065, wz + nz);
        zoneBatchers[zoneId].addBox('darkTrim', idMat, isNS ? CELL_SIZE : 0.06, 0.09, isNS ? 0.06 : CELL_SIZE, wx + nx, WALL_HEIGHT - 0.045, wz + nz);
      }
    }
  }

  // Shared 1024px PBR surface materials with baked corner/baseboard/grout AO maps
  const floorMat = new THREE.MeshStandardMaterial({
    map: textures.linoleum.map,
    normalMap: textures.linoleum.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: textures.linoleum.roughnessMap,
    aoMap: textures.linoleum.aoMap,
    aoMapIntensity: 0.72,
    roughness: 1.0,
    metalness: 0.1,
  });
  const morgueFloorMat = new THREE.MeshStandardMaterial({
    color: 0xd4e2e6,
    map: textures.linoleum.map,
    normalMap: textures.linoleum.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: textures.linoleum.roughnessMap,
    aoMap: textures.linoleum.aoMap,
    aoMapIntensity: 0.78,
    roughness: 0.94,
    metalness: 0.14,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    map: textures.wall.map,
    normalMap: textures.wall.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: textures.wall.roughnessMap,
    aoMap: textures.wall.aoMap,
    aoMapIntensity: 0.84,
    roughness: 1.0,
    metalness: 0.05,
  });
  const morgueWallMat = new THREE.MeshStandardMaterial({
    map: textures.morgueWall.map,
    normalMap: textures.morgueWall.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: textures.morgueWall.roughnessMap,
    aoMap: textures.morgueWall.aoMap,
    aoMapIntensity: 0.85,
    roughness: 0.95,
    metalness: 0.12,
  });
  const tunnelWallMat = new THREE.MeshStandardMaterial({
    map: textures.tunnelConcrete.map,
    normalMap: textures.tunnelConcrete.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: textures.tunnelConcrete.roughnessMap,
    aoMap: textures.tunnelConcrete.aoMap,
    aoMapIntensity: 0.88,
    roughness: 1.0,
    metalness: 0.08,
  });
  const ceilMat = new THREE.MeshStandardMaterial({
    map: textures.ceiling.map,
    normalMap: textures.ceiling.normalMap,
    roughnessMap: textures.ceiling.roughnessMap,
    aoMap: textures.ceiling.aoMap,
    aoMapIntensity: 0.65,
    roughness: 1.0,
    metalness: 0.05,
  });
  const decalMat = new THREE.MeshStandardMaterial({
    map: textures.bloodDecal,
    transparent: true,
    opacity: 0.9,
    roughness: 0.42,
    metalness: 0.05,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const tunnelFloorMat = new THREE.MeshStandardMaterial({
    map: textures.tunnelGrate.map,
    normalMap: textures.tunnelGrate.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: textures.tunnelGrate.roughnessMap,
    aoMap: textures.tunnelGrate.aoMap,
    aoMapIntensity: 0.9,
    roughness: 0.96,
    metalness: 0.78,
  });

  // Overhead pipes for Zone 1 and dense steam pipes for Zone 4 Maintenance Tunnels
  zoneBatchers.z1_ward.addCylinder('rustMetal', idMat, 0.055, 0.055, 23.6, 8, 14.0, WALL_HEIGHT - 0.18, 10.45, 0, 0, Math.PI / 2);
  zoneBatchers.z1_ward.addCylinder('rustMetal', idMat, 0.038, 0.038, 23.6, 8, 14.0, WALL_HEIGHT - 0.28, 10.62, 0, 0, Math.PI / 2);
  zoneBatchers.z4_tunnels.addCylinder('rustMetal', idMat, 0.08, 0.08, 23.4, 8, 14.0, WALL_HEIGHT - 0.22, 50.6, 0, 0, Math.PI / 2);
  zoneBatchers.z4_tunnels.addCylinder('rustMetal', idMat, 0.08, 0.08, 23.4, 8, 14.0, WALL_HEIGHT - 0.22, 57.4, 0, 0, Math.PI / 2);
  zoneBatchers.z4_tunnels.addCylinder('chrome', idMat, 0.045, 0.045, 23.4, 6, 14.0, WALL_HEIGHT - 0.38, 50.9, 0, 0, Math.PI / 2);

  // Boarded ambulance-bay windows with exterior red/blue strobes in Zone 2 ER west wall
  for (const wz of [25.6, 28.4]) {
    const win = createBoardedAmbulanceWindow(2.04, 1.65, wz);
    zoneGroups.z2_er.add(win.root);
    strobeWindows.push({ redMat: win.redMat, blueMat: win.blueMat });
  }

  // Build zone props
  for (let i = 0; i < PROPS.length; i++) {
    const p = PROPS[i];
    const batcher = zoneBatchers[p.zoneId];
    switch (p.type) {
      case 'bed':
        addHospitalBed(batcher, p.x, p.z, p.rotationY);
        if (p.collidable) {
          const rotHalf = Math.abs(Math.sin(p.rotationY)) > 0.5;
          collisionGrid.addAABB(`prop_bed_${i}`, p.x - (rotHalf ? 1.05 : 0.55), p.z - (rotHalf ? 0.55 : 1.05), p.x + (rotHalf ? 1.05 : 0.55), p.z + (rotHalf ? 0.55 : 1.05));
        }
        break;
      case 'nightstand_radio': {
        const led = addNightstandWithRadio(batcher, zoneGroups[p.zoneId], p.x, p.z, p.rotationY);
        radioLedMat = led.material as THREE.MeshStandardMaterial;
        if (p.collidable) collisionGrid.addAABB(`prop_ns_${i}`, p.x - 0.32, p.z - 0.32, p.x + 0.32, p.z + 0.32);
        break;
      }
      case 'iv_stand':
        addIVStand(batcher, p.x, p.z, p.rotationY);
        break;
      case 'cabinet':
        addMedicineCabinet(batcher, p.x, p.z, p.rotationY);
        if (p.collidable) {
          const rotHalf = Math.abs(Math.sin(p.rotationY)) > 0.5;
          collisionGrid.addAABB(`prop_cab_${i}`, p.x - (rotHalf ? 0.28 : 0.5), p.z - (rotHalf ? 0.5 : 0.28), p.x + (rotHalf ? 0.28 : 0.5), p.z + (rotHalf ? 0.5 : 0.28));
        }
        break;
      case 'chair_overturned':
        addChair(batcher, p.x, p.z, p.rotationY, true);
        break;
      case 'chair_upright':
        addChair(batcher, p.x, p.z, p.rotationY, false);
        if (p.collidable) collisionGrid.addAABB(`prop_ch_${i}`, p.x - 0.28, p.z - 0.28, p.x + 0.28, p.z + 0.28);
        break;
      case 'exam_table':
        addExamTable(batcher, p.x, p.z, p.rotationY);
        if (p.collidable) {
          const rotHalf = Math.abs(Math.sin(p.rotationY)) > 0.5;
          collisionGrid.addAABB(`prop_ex_${i}`, p.x - (rotHalf ? 0.9 : 0.48), p.z - (rotHalf ? 0.48 : 0.9), p.x + (rotHalf ? 0.9 : 0.48), p.z + (rotHalf ? 0.48 : 0.9));
        }
        break;
      case 'reception_counter':
        addReceptionCounter(batcher, p.x, p.z, p.rotationY);
        if (p.collidable) collisionGrid.addAABB(`prop_rec_${i}`, p.x - 4.0, p.z - 0.42, p.x + 4.0, p.z + 0.42);
        break;
      case 'crouch_duct': {
        const duct = createCrouchDuctObstacle(propMats, p.x, p.z, p.rotationY);
        zoneGroups[p.zoneId].add(duct);
        crouchObstacles.push(duct);
        const rotHalf = Math.abs(Math.sin(p.rotationY)) > 0.5;
        collisionGrid.addAABB(
          `prop_duct_${i}`,
          p.x - (rotHalf ? 0.36 : 1.3),
          p.z - (rotHalf ? 1.3 : 0.36),
          p.x + (rotHalf ? 0.36 : 1.3),
          p.z + (rotHalf ? 1.3 : 0.36),
          false,
          true
        );
        break;
      }
    }
  }

  // Overhead fixtures placed inside their respective zoneGroup (max 1-2 PointLights per zone)
  for (let i = 0; i < LIGHT_FIXTURES.length; i++) {
    const f = LIGHT_FIXTURES[i];
    const grp = zoneGroups[f.zoneId];
    addFluorescentHousing(zoneBatchers[f.zoneId], f.x, WALL_HEIGHT, f.z, f.rotationY);

    const colorHex = f.lightColor ?? 0xb8ded8;
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xdceee8,
      emissive: colorHex,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.18, 6), tubeMat);
    tube.position.set(f.x, WALL_HEIGHT - 0.1, f.z);
    tube.rotation.x = Math.PI / 2;
    tube.rotation.z = f.rotationY;
    grp.add(tube);

    let pointLight: THREE.PointLight | null = null;
    if (f.hasPointLight) {
      pointLight = new THREE.PointLight(colorHex, f.lightIntensity ?? 1.8, f.lightDistance ?? 10.0, 1.7);
      pointLight.castShadow = false;
      pointLight.position.set(f.x, WALL_HEIGHT - 0.32, f.z);
      grp.add(pointLight);
    }

    fixtures.push({
      id: f.id,
      zoneId: f.zoneId,
      x: f.x,
      z: f.z,
      tubeMat,
      pointLight,
      baseColorHex: colorHex,
      baseIntensity: f.lightIntensity ?? 1.8,
      speed: f.flickerSpeed,
      depth: f.flickerIntensity,
      phase: i * 1.73,
      blackoutTimer: 0,
      arcTimer: 0,
    });
  }

  for (const d of BLOOD_DECALS) {
    pushQuad(zoneDecalGeos[d.zoneId], d.scale, d.scale, [d.x, d.y, d.z], [d.rotX, d.rotY, d.rotZ]);
  }

  const { mistCards, extraTextures } = buildEnvironmentalDetails(zoneGroups, zoneBatchers, textures);
  const wayfinding = buildHospitalWayfinding(zoneGroups, zoneBatchers, maxAnisotropy);
  extraTextures.push(...wayfinding.extraTextures);

  const addMerged = (grp: THREE.Group, geos: THREE.BufferGeometry[], mat: THREE.Material, castShadow: boolean, addUv2 = false) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    if (!merged) return;
    if (addUv2 && merged.attributes.uv) {
      merged.setAttribute('uv2', merged.attributes.uv);
    }
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    grp.add(mesh);
  };

  for (const zm of HOSPITAL_ZONES) {
    const grp = zoneGroups[zm.id];
    const zFloorMat =
      zm.id === 'z4_tunnels' ? tunnelFloorMat : zm.id === 'z3_morgue' ? morgueFloorMat : floorMat;
    const zWallMat =
      zm.id === 'z4_tunnels' ? tunnelWallMat : zm.id === 'z3_morgue' ? morgueWallMat : wallMat;
    addMerged(grp, zoneFloorGeos[zm.id], zFloorMat, false, true);
    addMerged(grp, zoneWallGeos[zm.id], zWallMat, true, true);
    addMerged(grp, zoneCeilGeos[zm.id], ceilMat, false, true);
    addMerged(grp, zoneDecalGeos[zm.id], decalMat, false, false);
    zoneBatchers[zm.id].flushToScene(grp, propMats);
  }

  return { zoneGroups, fixtures, crouchObstacles, radioLedMat, strobeWindows, mistCards, extraTextures };
}
