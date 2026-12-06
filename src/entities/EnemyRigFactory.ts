import * as THREE from 'three';
import {
  buildArchetypeGeometryPack,
  buildNecroticPbrMaterials,
  type ArchetypeGeometryPack,
  type NecroticPbrBundle,
} from './EnemyMeshSculptor';
import type { EnemyArchetype } from './EnemyTypes';

export interface ArticulatedEnemyRig {
  root: THREE.Group;
  pelvis: THREE.Group;
  spine: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  jawPivot: THREE.Group | null;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  clothStrips: THREE.Object3D[];
  watcherHalo: THREE.Group | null;
  eyeMat: THREE.MeshStandardMaterial;
  hitMeshes: THREE.Object3D[];
}

export interface EnemySharedMaterials {
  pbr: NecroticPbrBundle;
  geometries: Record<EnemyArchetype, ArchetypeGeometryPack>;
  dispose: () => void;
}

function disposeEnemyBundle(
  pbr: NecroticPbrBundle,
  geometries: Partial<Record<EnemyArchetype, ArchetypeGeometryPack>>
): void {
  const packs = Object.values(geometries);
  for (let i = 0; i < packs.length; i++) {
    const pack = packs[i];
    if (!pack) continue;
    const list = pack.all;
    for (let g = 0; g < list.length; g++) list[g].dispose();
  }
  pbr.flesh.dispose();
  pbr.gown.dispose();
  pbr.darkFlesh.dispose();
  pbr.watcherBody.dispose();
  pbr.watcherStatic.dispose();
  for (let t = 0; t < pbr.textures.length; t++) pbr.textures[t].dispose();
}

/**
 * Builds and caches all 4 sculpted archetype BufferGeometry packs and 512px wet necrotic
 * PBR material sets ONCE per asset library, exposing a single clean dispose().
 */
export function createEnemySharedMaterials(maxAnisotropy = 4): EnemySharedMaterials {
  const pbr = buildNecroticPbrMaterials(maxAnisotropy);
  const geometries: Record<EnemyArchetype, ArchetypeGeometryPack> = {
    drifter: buildArchetypeGeometryPack('drifter'),
    crawler: buildArchetypeGeometryPack('crawler'),
    stalker: buildArchetypeGeometryPack('stalker'),
    watcher: buildArchetypeGeometryPack('watcher'),
  };

  return {
    pbr,
    geometries,
    dispose: () => disposeEnemyBundle(pbr, geometries),
  };
}

/**
 * Non-blocking chunked enemy asset builder that yields one frame after necrotic PBR
 * texture baking and between each sculpted archetype pack, safely disposing partial GPU
 * resources if boot is cancelled mid-way.
 */
export async function createEnemySharedMaterialsChunked(
  maxAnisotropy: number,
  yieldFrame: () => Promise<void>,
  isCancelled: () => boolean,
  onStep?: (frac01: number) => void
): Promise<EnemySharedMaterials | null> {
  const pbr = buildNecroticPbrMaterials(maxAnisotropy);
  const partial: Partial<Record<EnemyArchetype, ArchetypeGeometryPack>> = {};
  onStep?.(0.2);
  await yieldFrame();
  if (isCancelled()) {
    disposeEnemyBundle(pbr, partial);
    return null;
  }

  const order: readonly EnemyArchetype[] = ['drifter', 'crawler', 'stalker', 'watcher'];
  for (let i = 0; i < order.length; i++) {
    const arch = order[i];
    partial[arch] = buildArchetypeGeometryPack(arch);
    onStep?.(0.2 + ((i + 1) / order.length) * 0.8);
    if (i < order.length - 1) {
      await yieldFrame();
      if (isCancelled()) {
        disposeEnemyBundle(pbr, partial);
        return null;
      }
    }
  }

  const geometries = partial as Record<EnemyArchetype, ArchetypeGeometryPack>;
  return {
    pbr,
    geometries,
    dispose: () => disposeEnemyBundle(pbr, geometries),
  };
}

function tagHitMesh(
  mesh: THREE.Mesh,
  enemyId: string,
  zone: 'head' | 'body',
  hitMeshes: THREE.Object3D[]
): THREE.Mesh {
  mesh.userData.enemyId = enemyId;
  mesh.userData.enemyHitZone = zone;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  hitMeshes.push(mesh);
  return mesh;
}

/**
 * Instantiates a sculpted horror enemy rig using ONLY cached geometries & shared materials.
 * Strict budgets: < 2,200 triangles and <= 12 sub-meshes per rig.
 */
export function createEnemyRig(
  enemyId: string,
  archetype: EnemyArchetype,
  mats: EnemySharedMaterials
): ArticulatedEnemyRig {
  const geo = mats.geometries[archetype];
  const isStalker = archetype === 'stalker';
  const isCrawler = archetype === 'crawler';
  const isWatcher = archetype === 'watcher';

  const bodyMat = isWatcher ? mats.pbr.watcherBody : isStalker ? mats.pbr.darkFlesh : mats.pbr.flesh;
  const torsoMat = archetype === 'drifter' ? mats.pbr.gown : bodyMat;

  // Recessed pinpoint tapetum lucidum eye glint material (0.0 in dark -> 1.4 in direct flashlight)
  const eyeMat = new THREE.MeshStandardMaterial({
    color: isWatcher ? 0x16181c : 0x26221c,
    emissive: isWatcher ? 0x9aaec4 : isStalker ? 0xe0c898 : 0xd8d0be,
    emissiveIntensity: 0.0,
    roughness: 0.12,
    metalness: 0.2,
  });

  const root = new THREE.Group();
  root.name = `enemy_${enemyId}`;
  const hitMeshes: THREE.Object3D[] = [];
  const clothStrips: THREE.Object3D[] = [];

  const hipHeight = isStalker ? 1.12 : isWatcher ? 1.04 : isCrawler ? 0.24 : 0.88;
  const torsoH = isStalker ? 0.64 : isCrawler ? 0.44 : isWatcher ? 0.62 : 0.52;
  const shoulderX = isStalker ? 0.22 : isWatcher ? 0.21 : isCrawler ? 0.16 : 0.19;
  const uArmLen = isStalker ? 0.48 : isCrawler ? 0.42 : isWatcher ? 0.44 : 0.34;
  const hipX = isStalker ? 0.105 : isCrawler ? 0.09 : 0.098;
  const thighLen = isStalker ? 0.56 : isCrawler ? 0.36 : isWatcher ? 0.52 : 0.44;

  // Pelvis -> Spine -> Neck -> Head -> (Jaw + Eyes)
  const pelvis = new THREE.Group();
  pelvis.position.y = hipHeight;
  root.add(pelvis);

  const spine = new THREE.Group();
  pelvis.add(spine);

  // 1. Merged sculpted torso (ribcage + spine + clavicles + pelvis + archetype detail)
  const torsoMesh = new THREE.Mesh(geo.torso, torsoMat);
  spine.add(tagHitMesh(torsoMesh, enemyId, 'body', hitMeshes));

  // Optional swaying tattered hospital gown / bandage cloth strip (Drifter & Crawler)
  if (geo.cloth) {
    const clothMesh = new THREE.Mesh(geo.cloth, mats.pbr.gown);
    clothMesh.position.y = isCrawler ? 0.06 : 0.04;
    clothMesh.castShadow = false;
    clothMesh.receiveShadow = true;
    pelvis.add(clothMesh);
    clothStrips.push(clothMesh);
  }

  // Optional orbiting dark alpha static-halo planes (The Watcher)
  let watcherHalo: THREE.Group | null = null;
  if (geo.watcherHalo) {
    watcherHalo = new THREE.Group();
    watcherHalo.position.set(0, torsoH * 0.88, 0);
    const haloMesh = new THREE.Mesh(geo.watcherHalo, mats.pbr.watcherStatic);
    haloMesh.frustumCulled = false;
    watcherHalo.add(haloMesh);
    spine.add(watcherHalo);
  }

  // Neck & sculpted cranium
  const neck = new THREE.Group();
  neck.position.set(0, torsoH + 0.02, isStalker ? 0.05 : 0.015);
  spine.add(neck);

  const head = new THREE.Group();
  neck.add(head);

  // 2. Sculpted skull/head with deep eye orbits
  const headMesh = new THREE.Mesh(geo.head, bodyMat);
  head.add(tagHitMesh(headMesh, enemyId, 'head', hitMeshes));

  // 3. Hinged lower jaw (Drifter, Crawler, Stalker)
  let jawPivot: THREE.Group | null = null;
  if (geo.jaw) {
    jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.042, 0.012);
    const jawMesh = new THREE.Mesh(geo.jaw, bodyMat);
    jawPivot.add(tagHitMesh(jawMesh, enemyId, 'head', hitMeshes));
    head.add(jawPivot);
  }

  // 4. Merged pinpoint recessed eye reflectors (non-hitbox)
  const eyeMesh = new THREE.Mesh(geo.eyes, eyeMat);
  eyeMesh.castShadow = false;
  head.add(eyeMesh);

  // 5-8. Articulated Arms (Upper Arm + Forearm/Clawed Hand)
  const buildArm = (side: -1 | 1): { shoulder: THREE.Group; elbow: THREE.Group } => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * shoulderX, torsoH * 0.88, isStalker ? 0.035 : 0.01);
    spine.add(shoulder);

    const upMesh = new THREE.Mesh(geo.upperArm, bodyMat);
    shoulder.add(tagHitMesh(upMesh, enemyId, 'body', hitMeshes));

    const elbow = new THREE.Group();
    elbow.position.set(0, -uArmLen, 0);
    shoulder.add(elbow);

    const loMesh = new THREE.Mesh(geo.forearmHand, bodyMat);
    elbow.add(tagHitMesh(loMesh, enemyId, 'body', hitMeshes));

    return { shoulder, elbow };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // 9-12. Legs (Drifter uses crippled stiff left leg; Crawler uses 2 twisted dragging legs)
  const buildLeg = (side: -1 | 1, useStiff: boolean): { hip: THREE.Group; knee: THREE.Group } => {
    const hip = new THREE.Group();
    hip.position.set(side * hipX, -0.04, 0);
    pelvis.add(hip);

    const knee = new THREE.Group();
    knee.position.set(0, -thighLen, 0);
    hip.add(knee);

    if (useStiff && geo.stiffLeg) {
      const stiffMesh = new THREE.Mesh(geo.stiffLeg, bodyMat);
      hip.add(tagHitMesh(stiffMesh, enemyId, 'body', hitMeshes));
    } else {
      const thighMesh = new THREE.Mesh(geo.thigh, bodyMat);
      hip.add(tagHitMesh(thighMesh, enemyId, 'body', hitMeshes));
      const calfMesh = new THREE.Mesh(geo.calfFoot, bodyMat);
      knee.add(tagHitMesh(calfMesh, enemyId, 'body', hitMeshes));
    }

    return { hip, knee };
  };

  const leftLeg = buildLeg(-1, archetype === 'drifter' || archetype === 'crawler');
  const rightLeg = buildLeg(1, archetype === 'crawler');

  return {
    root,
    pelvis,
    spine,
    neck,
    head,
    jawPivot,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    clothStrips,
    watcherHalo,
    eyeMat,
    hitMeshes,
  };
}
