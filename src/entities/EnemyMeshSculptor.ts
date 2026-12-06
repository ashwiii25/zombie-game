import * as THREE from 'three';
import {
  addFineGrain,
  buildSobelNormalTexture,
  configureTexture,
  makeCanvas,
  mulberry32,
  overlayTileableFbm,
  TEX_SIZE,
} from '../world/TextureHelpers';
import type { EnemyArchetype } from './EnemyTypes';

export interface ArchetypeGeometryPack {
  torso: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  jaw: THREE.BufferGeometry | null;
  eyes: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  forearmHand: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  calfFoot: THREE.BufferGeometry;
  stiffLeg: THREE.BufferGeometry | null;
  cloth: THREE.BufferGeometry | null;
  watcherHalo: THREE.BufferGeometry | null;
  all: THREE.BufferGeometry[];
}

export interface NecroticPbrBundle {
  flesh: THREE.MeshStandardMaterial;
  gown: THREE.MeshStandardMaterial;
  darkFlesh: THREE.MeshStandardMaterial;
  watcherBody: THREE.MeshStandardMaterial;
  watcherStatic: THREE.MeshBasicMaterial;
  textures: THREE.Texture[];
}

function organicNoise(x: number, y: number, z: number, seed: number): number {
  const n1 = Math.sin(x * 19.3 + y * 13.7 + seed) * Math.cos(z * 17.1 - y * 11.3 + seed * 0.7);
  const n2 = Math.sin(x * 37.1 - z * 29.4 + y * 23.8 + seed * 1.9);
  return n1 * 0.65 + n2 * 0.35;
}

/**
 * Merges multiple BufferGeometries into one clean non-indexed BufferGeometry
 * (position, normal, uv) and disposes all temporary input parts.
 */
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (let i = 0; i < parts.length; i++) {
    const src = parts[i];
    const g = src.index ? src.toNonIndexed() : src.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const pos = g.getAttribute('position');
    if (!g.getAttribute('uv')) {
      const uvs = new Float32Array(pos.count * 2);
      for (let v = 0; v < pos.count; v++) {
        uvs[v * 2] = pos.getX(v) * 1.5 + 0.5;
        uvs[v * 2 + 1] = pos.getY(v) * 1.5 + 0.5;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    totalVerts += pos.count;
    nonIndexed.push(g);
    src.dispose();
  }

  const posOut = new Float32Array(totalVerts * 3);
  const normOut = new Float32Array(totalVerts * 3);
  const uvOut = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    for (let v = 0; v < p.count; v++) {
      const i3 = (offset + v) * 3;
      const i2 = (offset + v) * 2;
      posOut[i3] = p.getX(v);
      posOut[i3 + 1] = p.getY(v);
      posOut[i3 + 2] = p.getZ(v);
      normOut[i3] = n.getX(v);
      normOut[i3 + 1] = n.getY(v);
      normOut[i3 + 2] = n.getZ(v);
      uvOut[i2] = u.getX(v);
      uvOut[i2 + 1] = u.getY(v);
    }
    offset += p.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds a tapered organic limb segment along -Y (origin at top joint, extends down to -len).
 */
function buildOrganicLimb(
  len: number,
  topR: number,
  midR: number,
  botR: number,
  radialSegs: number,
  seed: number,
  warpZ = 0
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(Math.max(0.008, topR * 0.65), 0.015),
    new THREE.Vector2(topR, -len * 0.06),
    new THREE.Vector2(midR * 0.92, -len * 0.34),
    new THREE.Vector2(midR * 1.04, -len * 0.56),
    new THREE.Vector2(botR * 0.9, -len * 0.84),
    new THREE.Vector2(botR * 1.08, -len * 0.95),
    new THREE.Vector2(Math.max(0.006, botR * 0.55), -len),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, -y / len));
    const n = organicNoise(x * 8, y * 10, z * 8, seed) * 0.009;
    // Slight muscle/tendon flattening & gnarled joint bulge
    const jointBulge = t < 0.14 || t > 0.86 ? 1.07 : 0.96;
    x = x * jointBulge + n;
    z = z * (jointBulge * 1.06) + Math.sin(t * Math.PI) * warpZ + n * 0.8;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a gaunt sculpted ribcage + spine ridge + clavicles + pelvis torso.
 */
function buildSculptedTorso(arch: EnemyArchetype): THREE.BufferGeometry {
  const isStalker = arch === 'stalker';
  const isCrawler = arch === 'crawler';
  const isWatcher = arch === 'watcher';

  const h = isStalker ? 0.64 : isCrawler ? 0.44 : isWatcher ? 0.62 : 0.52;
  const wScale = isStalker ? 1.08 : isCrawler ? 0.86 : isWatcher ? 1.12 : 0.98;
  const dScale = isStalker ? 0.62 : isCrawler ? 0.56 : isWatcher ? 0.68 : 0.66;

  // Profile spans pelvis (-0.11) up through hollowed waist to flared gaunt ribcage and shoulder shelf
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.05, -0.13),
    new THREE.Vector2(0.145 * wScale, -0.06), // pelvis flare
    new THREE.Vector2(0.125 * wScale, 0.02),
    new THREE.Vector2(0.095 * wScale, h * 0.25), // gaunt sunken abdomen
    new THREE.Vector2(0.138 * wScale, h * 0.55), // lower ribcage flare
    new THREE.Vector2(0.172 * wScale, h * 0.82), // upper chest / shoulders
    new THREE.Vector2(0.148 * wScale, h * 0.96), // clavicles
    new THREE.Vector2(0.056, h + 0.04), // neck base
  ];

  const geo = new THREE.LatheGeometry(pts, 10);
  const pos = geo.getAttribute('position');
  const seed = arch === 'stalker' ? 41.2 : arch === 'crawler' ? 19.7 : 7.3;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i) * dScale;
    const ny = (y + 0.13) / (h + 0.17);

    // Protruding rib ridges on front & sides of mid-chest (skip for smooth void Watcher)
    if (!isWatcher && ny > 0.36 && ny < 0.82) {
      const ribWave = Math.pow(0.5 + 0.5 * Math.sin(ny * 38.0), 2.0);
      const frontMask = z > -0.02 ? 1.0 : 0.25;
      const ribBoost = ribWave * (isCrawler ? 0.017 : 0.013) * frontMask;
      x += Math.sign(x) * ribBoost;
      z += ribBoost * 0.65;
      // Sternum hollow crease right down center front
      if (z > 0 && Math.abs(x) < 0.04) {
        z -= (1 - Math.abs(x) / 0.04) * 0.018;
      }
    }

    // Sunken belly cavity
    if (!isWatcher && ny > 0.18 && ny < 0.42 && z > 0) {
      z -= 0.022 * Math.sin(((ny - 0.18) / 0.24) * Math.PI);
    }

    // Hunched upper thoracic arch on Stalker & Drifter
    if (isStalker && ny > 0.55) {
      z += (ny - 0.55) * 0.12;
    }

    // Sharp dorsal spine ridge down the back
    if (!isWatcher && z < -0.03 && Math.abs(x) < 0.045) {
      const vertebra = 0.5 + 0.5 * Math.sin(ny * 44.0);
      z -= (0.014 + vertebra * (isStalker ? 0.022 : 0.012)) * (1 - Math.abs(x) / 0.045);
    }

    // Subtle organic asymmetry & desiccation noise
    const n = organicNoise(x * 11, y * 11, z * 11, seed) * (isWatcher ? 0.004 : 0.01);
    x += n;
    z += n * 0.7;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();

  const parts: THREE.BufferGeometry[] = [geo];

  // Clavicle collar ridges + shoulder socket caps
  if (!isWatcher) {
    for (const side of [-1, 1]) {
      const clav = new THREE.CylinderGeometry(0.014, 0.018, 0.16 * wScale, 5);
      clav.rotateZ(side * 1.38);
      clav.translate(side * 0.088 * wScale, h * 0.93, 0.042);
      parts.push(clav);
    }
  }

  // Drifter: trailing torn hospital IV drip tube over left shoulder & torso
  if (arch === 'drifter') {
    const ivCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.15, h * 0.88, 0.05),
      new THREE.Vector3(-0.19, h * 0.56, 0.08),
      new THREE.Vector3(-0.16, h * 0.22, 0.06),
      new THREE.Vector3(-0.18, -0.08, 0.03),
    ]);
    parts.push(new THREE.TubeGeometry(ivCurve, 8, 0.0065, 5, false));
  }

  // Stalker: jagged dorsal bone spurs + torn dark shroud collar fused to upper back
  if (isStalker) {
    for (let s = 0; s < 4; s++) {
      const spur = new THREE.ConeGeometry(0.015, 0.052, 4);
      spur.rotateX(-1.15);
      spur.translate(0, h * (0.48 + s * 0.12), -0.092 - s * 0.004);
      parts.push(spur);
    }
  }

  // Watcher: elongated tapered void coat skirt integrated cleanly into torso
  if (isWatcher) {
    const coat = new THREE.CylinderGeometry(0.16, 0.22, 0.72, 10, 2, true);
    coat.translate(0, -0.34, 0);
    parts.push(coat);
  }

  return mergeParts(parts);
}

/**
 * Builds an unsettling sculpted skull/head with deep recessed eye sockets, hollow cheekbones,
 * pronounced brow ridge, and upper teeth/maxilla ridge. Separate jaw hinges beneath it.
 */
function buildSculptedHead(arch: EnemyArchetype): THREE.BufferGeometry {
  const isStalker = arch === 'stalker';
  const isWatcher = arch === 'watcher';
  const isCrawler = arch === 'crawler';

  const r = isStalker ? 0.112 : isWatcher ? 0.118 : isCrawler ? 0.098 : 0.105;
  const geo = new THREE.IcosahedronGeometry(r, 2);
  const pos = geo.getAttribute('position');
  const seed = isStalker ? 91.1 : isCrawler ? 52.4 : 13.7;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Elongate cranium vertically and slightly compress temples
    x *= isStalker ? 0.82 : isWatcher ? 0.85 : 0.88;
    y *= isStalker ? 1.32 : isWatcher ? 1.24 : 1.16;
    z *= isStalker ? 1.06 : 1.02;

    if (!isWatcher) {
      // Deep hollowed orbital eye sockets at (±0.036, +0.016, +r*0.8)
      if (z > r * 0.25) {
        const dLeft = Math.hypot((x + 0.036) * 1.15, (y - 0.016) * 1.35);
        const dRight = Math.hypot((x - 0.036) * 1.15, (y - 0.016) * 1.35);
        const minEye = Math.min(dLeft, dRight);
        if (minEye < 0.036) {
          const depth = (1 - minEye / 0.036) * 0.036;
          z -= depth;
        }
        // Pronounced gaunt brow ridge above sockets
        if (y > 0.032 && y < 0.068 && Math.abs(x) < 0.068) {
          z += 0.013 * Math.cos((x / 0.068) * Math.PI * 0.5);
        }
        // Sunken emaciated cheeks below cheekbones
        if (y < -0.008 && y > -0.072 && Math.abs(x) > 0.028) {
          const hollow = Math.sin(((y + 0.072) / 0.064) * Math.PI);
          x *= 1 - hollow * 0.2;
          z -= hollow * 0.016;
        }
        // Nasal cavity bridge pinch
        if (Math.abs(x) < 0.016 && y > -0.025 && y < 0.016) {
          z -= 0.014;
        }
        // Flatten underside where hinged jaw attaches & pull upper gum slightly forward
        if (y < -0.052) {
          y = -0.052 + (y + 0.052) * 0.35;
          if (Math.abs(x) < 0.042) z += 0.014;
        }
      }
      const n = organicNoise(x * 24, y * 24, z * 24, seed) * 0.0055;
      x += n;
      y += n * 0.7;
      z += n;
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.translate(0, 0.09, 0.01);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a separate hinged lower mandible (origin at TMJ hinge pivot beneath cranium)
 * so jawPivot.rotation.x snaps open wide during snarls, chases, and visceral grabs.
 */
function buildHingedJaw(arch: EnemyArchetype): THREE.BufferGeometry {
  const isStalker = arch === 'stalker';
  const w = isStalker ? 0.068 : 0.062;
  const len = isStalker ? 0.112 : 0.095;

  const parts: THREE.BufferGeometry[] = [];

  // Chin / mandible body curving forward from hinge (0,0,0) -> (0, -0.045, +len)
  const chin = new THREE.BoxGeometry(w * 1.15, 0.036, len * 0.72, 2, 1, 2);
  const cPos = chin.getAttribute('position');
  for (let i = 0; i < cPos.count; i++) {
    let x = cPos.getX(i);
    let y = cPos.getY(i);
    const z = cPos.getZ(i);
    if (z > 0) {
      x *= 0.76; // tapered chin
      y -= 0.014;
    }
    cPos.setXYZ(i, x, y, z);
  }
  chin.translate(0, -0.032, len * 0.44);
  chin.computeVertexNormals();
  parts.push(chin);

  // Left & right ascending mandible rami up to the skull hinge
  for (const side of [-1, 1]) {
    const ramus = new THREE.BoxGeometry(0.018, 0.052, 0.034);
    ramus.translate(side * (w * 0.56), -0.016, 0.018);
    parts.push(ramus);
  }

  // Jagged exposed lower teeth ridge along the front lip of the jaw
  for (let t = -2; t <= 2; t++) {
    const tooth = new THREE.ConeGeometry(0.0055, 0.019, 3);
    tooth.translate(t * 0.012, -0.008, len * 0.74 - Math.abs(t) * 0.006);
    parts.push(tooth);
  }

  return mergeParts(parts);
}

/**
 * Single merged two-eye pinpoint reflector geometry nestled deep inside the sculpted orbital sockets.
 */
function buildRecessedEyes(arch: EnemyArchetype): THREE.BufferGeometry {
  const isStalker = arch === 'stalker';
  const isWatcher = arch === 'watcher';
  const r = isWatcher ? 0.0115 : isStalker ? 0.0105 : 0.0095;
  const eyeY = isStalker ? 0.108 : 0.104;
  const eyeZ = isWatcher ? 0.098 : isStalker ? 0.088 : 0.082;
  const eyeX = isStalker ? 0.034 : 0.035;

  const left = new THREE.SphereGeometry(r, 6, 4);
  left.translate(-eyeX, eyeY, eyeZ);
  const right = new THREE.SphereGeometry(r, 6, 4);
  right.translate(eyeX, eyeY, eyeZ);
  return mergeParts([left, right]);
}

/**
 * Forearm + gaunt splayed clawed hand fused into a single BufferGeometry.
 */
function buildForearmWithClaws(len: number, radius: number, clawLen: number, seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(buildOrganicLimb(len, radius * 1.05, radius * 0.88, radius * 0.72, 7, seed, 0.012));

  // Elongated palm
  const palm = new THREE.BoxGeometry(radius * 1.45, clawLen * 0.62, radius * 0.9);
  palm.translate(0, -len - clawLen * 0.25, 0.008);
  parts.push(palm);

  // 4 splayed crooked claw fingers
  for (let f = 0; f < 4; f++) {
    const u = (f - 1.5) / 1.5;
    const finger = new THREE.ConeGeometry(radius * 0.24, clawLen, 4);
    finger.rotateX(Math.PI + 0.28);
    finger.rotateZ(u * 0.24);
    finger.translate(u * radius * 0.72, -len - clawLen * 0.88, 0.022);
    parts.push(finger);
  }

  return mergeParts(parts);
}

/**
 * Calf + twisted gaunt foot fused into a single BufferGeometry.
 */
function buildCalfWithFoot(len: number, topR: number, botR: number, seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(buildOrganicLimb(len, topR, topR * 0.86, botR, 7, seed, -0.014));

  const foot = new THREE.BoxGeometry(botR * 1.65, 0.048, 0.185);
  foot.translate(0, -len - 0.018, 0.056);
  parts.push(foot);
  return mergeParts(parts);
}

/**
 * Single bent/crippled stiff dragging leg (used for Drifter's damaged left leg & Crawler's twisted trailing legs)
 * so every rig stays strictly <= 12 sub-meshes while accommodating dynamic swaying tattered cloth strips.
 */
function buildStiffDraggingLeg(thighLen: number, calfLen: number, r: number, seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const thigh = buildOrganicLimb(thighLen, r * 1.06, r * 0.92, r * 0.82, 7, seed, 0.01);
  thigh.rotateX(-0.14);
  parts.push(thigh);

  const calf = buildCalfWithFoot(calfLen, r * 0.8, r * 0.62, seed + 4.1);
  calf.rotateX(0.22);
  calf.translate(0, -thighLen + 0.02, 0.05);
  parts.push(calf);
  return mergeParts(parts);
}

/**
 * Tattered hanging hospital gown / grimy bandage cloth strips parented to pelvis/spine for damped sway.
 */
function buildTatteredClothStrips(arch: EnemyArchetype): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const isCrawler = arch === 'crawler';
  const stripCount = isCrawler ? 3 : 4;
  const dropLen = isCrawler ? 0.34 : 0.56;

  for (let s = 0; s < stripCount; s++) {
    const angle = (s / stripCount) * Math.PI * 2 + 0.45;
    const w = isCrawler ? 0.11 : 0.14;
    const plane = new THREE.PlaneGeometry(w, dropLen, 1, 3);
    const pos = plane.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);
      const t = (dropLen * 0.5 - y) / dropLen; // 0 top .. 1 frayed bottom
      // Narrow jagged tear toward bottom hem + billow slightly outward
      x *= 1 - t * 0.38;
      z += Math.sin(t * Math.PI) * 0.028 + t * 0.04;
      pos.setXYZ(i, x, y - dropLen * 0.5, z);
    }
    plane.rotateY(angle);
    const rad = isCrawler ? 0.11 : 0.145;
    plane.translate(Math.sin(angle) * rad, isCrawler ? 0.02 : -0.02, Math.cos(angle) * rad);
    plane.computeVertexNormals();
    parts.push(plane);
  }

  return mergeParts(parts);
}

/**
 * Two thin crossed dark alpha static-halo ribbon planes orbiting The Watcher's shoulders.
 */
function buildWatcherStaticHalo(): THREE.BufferGeometry {
  const p1 = new THREE.PlaneGeometry(0.92, 0.24, 1, 1);
  p1.rotateY(0.32);
  p1.rotateZ(0.11);

  const p2 = new THREE.PlaneGeometry(0.84, 0.18, 1, 1);
  p2.rotateY(-0.55);
  p2.rotateZ(-0.14);
  p2.translate(0, 0.09, -0.04);

  return mergeParts([p1, p2]);
}

export function buildArchetypeGeometryPack(arch: EnemyArchetype): ArchetypeGeometryPack {
  const isStalker = arch === 'stalker';
  const isCrawler = arch === 'crawler';
  const isWatcher = arch === 'watcher';

  const torso = buildSculptedTorso(arch);
  const head = buildSculptedHead(arch);
  const jaw = isWatcher ? null : buildHingedJaw(arch);
  const eyes = buildRecessedEyes(arch);

  const uArmLen = isStalker ? 0.48 : isCrawler ? 0.42 : isWatcher ? 0.44 : 0.34;
  const fArmLen = isStalker ? 0.54 : isCrawler ? 0.46 : isWatcher ? 0.46 : 0.36;
  const armR = isStalker ? 0.046 : isCrawler ? 0.04 : 0.045;
  const clawL = isStalker ? 0.16 : isCrawler ? 0.13 : isWatcher ? 0.12 : 0.11;

  const upperArm = buildOrganicLimb(uArmLen, armR * 1.15, armR * 0.9, armR * 0.8, 7, 11.4, 0.01);
  const forearmHand = buildForearmWithClaws(fArmLen, armR * 0.85, clawL, 23.8);

  const thighLen = isStalker ? 0.56 : isCrawler ? 0.36 : isWatcher ? 0.52 : 0.44;
  const calfLen = isStalker ? 0.56 : isCrawler ? 0.36 : isWatcher ? 0.5 : 0.43;
  const legR = isStalker ? 0.062 : isCrawler ? 0.046 : 0.06;

  const thigh = buildOrganicLimb(thighLen, legR * 1.12, legR * 0.95, legR * 0.84, 7, 31.2, 0.012);
  const calfFoot = buildCalfWithFoot(calfLen, legR * 0.82, legR * 0.62, 47.6);
  const stiffLeg =
    arch === 'drifter' || arch === 'crawler'
      ? buildStiffDraggingLeg(thighLen, calfLen, legR, 63.2)
      : null;
  const cloth = arch === 'drifter' || arch === 'crawler' ? buildTatteredClothStrips(arch) : null;
  const watcherHalo = isWatcher ? buildWatcherStaticHalo() : null;

  const all: THREE.BufferGeometry[] = [torso, head, eyes, upperArm, forearmHand, thigh, calfFoot];
  if (jaw) all.push(jaw);
  if (stiffLeg) all.push(stiffLeg);
  if (cloth) all.push(cloth);
  if (watcherHalo) all.push(watcherHalo);

  return {
    torso,
    head,
    jaw,
    eyes,
    upperArm,
    forearmHand,
    thigh,
    calfFoot,
    stiffLeg,
    cloth,
    watcherHalo,
    all,
  };
}

/**
 * Generates 512x512 procedural necrotic skin, wet blood-streaked roughness (0.16..0.28 wet veins /
 * 0.66..0.85 dry dead dermis), Sobel normal maps, torn hospital gown fabric, and Watcher static plane.
 */
export function buildNecroticPbrMaterials(maxAnisotropy: number): NecroticPbrBundle {
  const textures: THREE.Texture[] = [];

  const createNecroticSet = (
    seed: number,
    baseHex: string,
    veinColor: string,
    bloodAlpha: number,
    darkFbm: [number, number, number],
    lightFbm: [number, number, number]
  ): THREE.MeshStandardMaterial => {
    const rand = mulberry32(seed);
    const [aC, aCtx] = makeCanvas(TEX_SIZE);
    const [hC, hCtx] = makeCanvas(TEX_SIZE);
    const [rC, rCtx] = makeCanvas(TEX_SIZE);

    aCtx.fillStyle = baseHex;
    aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    // Dry mottled dermis defaults around roughness ~0.72 (#b8b8b8)
    rCtx.fillStyle = '#bababa';
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    overlayTileableFbm(aCtx, seed + 11, 0.36, darkFbm, lightFbm);
    overlayTileableFbm(hCtx, seed + 29, 0.38, [70, 70, 70], [190, 190, 190]);

    // Bruised lividity mottling & darkened joint hollows
    for (let i = 0; i < 26; i++) {
      const x = rand() * TEX_SIZE;
      const y = rand() * TEX_SIZE;
      const rad = 22 + rand() * 58;
      const g = aCtx.createRadialGradient(x, y, 2, x, y, rad);
      g.addColorStop(0, 'rgba(34, 28, 36, 0.42)');
      g.addColorStop(1, 'rgba(34, 28, 36, 0)');
      aCtx.fillStyle = g;
      aCtx.beginPath();
      aCtx.arc(x, y, rad, 0, Math.PI * 2);
      aCtx.fill();
    }

    // Branching bruised necrotic veins (raised slightly in height map)
    aCtx.strokeStyle = veinColor;
    hCtx.strokeStyle = 'rgba(218, 218, 218, 0.55)';
    for (let v = 0; v < 34; v++) {
      let x = rand() * TEX_SIZE;
      let y = rand() * TEX_SIZE;
      const segs = 4 + Math.floor(rand() * 5);
      aCtx.lineWidth = 1.2 + rand() * 2.2;
      hCtx.lineWidth = aCtx.lineWidth * 1.1;
      aCtx.beginPath();
      hCtx.beginPath();
      aCtx.moveTo(x, y);
      hCtx.moveTo(x, y);
      for (let s = 0; s < segs; s++) {
        x += (rand() - 0.5) * 48;
        y += (rand() - 0.35) * 52;
        aCtx.lineTo(x, y);
        hCtx.lineTo(x, y);
      }
      aCtx.stroke();
      hCtx.stroke();
    }

    // Dried blood crust & wet ichor / mucus streaks (roughness 0.16..0.28 -> rgb 41..72!)
    for (let b = 0; b < 22; b++) {
      const bx = rand() * TEX_SIZE;
      const by = rand() * TEX_SIZE;
      const bw = 6 + rand() * 18;
      const bh = 38 + rand() * 145;
      const grad = aCtx.createLinearGradient(bx, by, bx, by + bh);
      grad.addColorStop(0, `rgba(68, 10, 12, ${bloodAlpha})`);
      grad.addColorStop(0.55, `rgba(48, 7, 9, ${bloodAlpha * 0.78})`);
      grad.addColorStop(1, 'rgba(34, 6, 8, 0)');
      aCtx.fillStyle = grad;
      aCtx.beginPath();
      aCtx.ellipse(bx, by + bh * 0.5, bw * 0.55, bh * 0.5, (rand() - 0.5) * 0.18, 0, Math.PI * 2);
      aCtx.fill();

      // Low roughness glossy wet sheen over the blood/mucus streaks (0.18..0.26)
      const wetVal = Math.floor(42 + rand() * 28);
      rCtx.fillStyle = `rgba(${wetVal}, ${wetVal}, ${wetVal}, 0.85)`;
      rCtx.beginPath();
      rCtx.ellipse(bx, by + bh * 0.45, bw * 0.75, bh * 0.52, (rand() - 0.5) * 0.18, 0, Math.PI * 2);
      rCtx.fill();
    }

    // Fine skin pores & surgical scars
    for (let sc = 0; sc < 8; sc++) {
      const sx = rand() * TEX_SIZE;
      const sy = rand() * TEX_SIZE;
      const ang = (rand() - 0.5) * 1.4;
      const len = 36 + rand() * 64;
      aCtx.strokeStyle = 'rgba(28, 12, 14, 0.72)';
      aCtx.lineWidth = 2.0;
      aCtx.beginPath();
      aCtx.moveTo(sx, sy);
      aCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
      aCtx.stroke();
      hCtx.strokeStyle = 'rgba(28, 28, 28, 0.85)';
      hCtx.lineWidth = 2.4;
      hCtx.beginPath();
      hCtx.moveTo(sx, sy);
      hCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
      hCtx.stroke();
    }

    addFineGrain(aCtx, rand, 18);
    addFineGrain(hCtx, rand, 24);

    const map = configureTexture(new THREE.CanvasTexture(aC), true, maxAnisotropy);
    const normalMap = buildSobelNormalTexture(hC, 2.35, maxAnisotropy);
    const roughnessMap = configureTexture(new THREE.CanvasTexture(rC), false, maxAnisotropy);
    textures.push(map, normalMap, roughnessMap);

    return new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap,
      roughness: 1.0,
      metalness: 0.06,
    });
  };

  // Pale sickly grey-ochre necrotic flesh (Drifter / Crawler)
  const flesh = createNecroticSet(
    11401,
    '#7c766c',
    'rgba(46, 38, 52, 0.52)',
    0.76,
    [54, 48, 44],
    [136, 130, 118]
  );

  // Stalker charred/ashen wet scarred dermis
  const darkFlesh = createNecroticSet(
    11409,
    '#343133',
    'rgba(22, 14, 18, 0.65)',
    0.66,
    [22, 20, 22],
    [76, 70, 68]
  );

  // Grime-stained torn hospital gown fabric (double-sided for hanging strips)
  const gownRand = mulberry32(11423);
  const [gA, gACtx] = makeCanvas(TEX_SIZE);
  const [gH, gHCtx] = makeCanvas(TEX_SIZE);
  const [gR, gRCtx] = makeCanvas(TEX_SIZE);
  gACtx.fillStyle = '#5c6662';
  gACtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  gHCtx.fillStyle = '#848484';
  gHCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  gRCtx.fillStyle = '#dedede';
  gRCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Faded hospital check / weave stripes
  gACtx.fillStyle = 'rgba(42, 52, 50, 0.25)';
  for (let x = 0; x < TEX_SIZE; x += 28) gACtx.fillRect(x, 0, 5, TEX_SIZE);
  for (let y = 0; y < TEX_SIZE; y += 28) gACtx.fillRect(0, y, TEX_SIZE, 3);
  overlayTileableFbm(gACtx, 11437, 0.42, [30, 32, 28], [116, 122, 114]);

  // Soaked dried blood hem & filth stains
  for (let i = 0; i < 16; i++) {
    const x = gownRand() * TEX_SIZE;
    const y = 160 + gownRand() * 350;
    const rad = 28 + gownRand() * 72;
    const grad = gACtx.createRadialGradient(x, y, 4, x, y, rad);
    grad.addColorStop(0, 'rgba(62, 12, 12, 0.64)');
    grad.addColorStop(1, 'rgba(62, 12, 12, 0)');
    gACtx.fillStyle = grad;
    gACtx.beginPath();
    gACtx.arc(x, y, rad, 0, Math.PI * 2);
    gACtx.fill();

    // Damp stained cloth patch slightly lower roughness
    gRCtx.fillStyle = 'rgba(92, 92, 92, 0.55)';
    gRCtx.beginPath();
    gRCtx.arc(x, y, rad * 0.7, 0, Math.PI * 2);
    gRCtx.fill();
  }
  addFineGrain(gACtx, gownRand, 20);
  addFineGrain(gHCtx, gownRand, 28);

  const gMap = configureTexture(new THREE.CanvasTexture(gA), true, maxAnisotropy);
  const gNorm = buildSobelNormalTexture(gH, 1.7, maxAnisotropy);
  const gRough = configureTexture(new THREE.CanvasTexture(gR), false, maxAnisotropy);
  textures.push(gMap, gNorm, gRough);

  const gown = new THREE.MeshStandardMaterial({
    map: gMap,
    normalMap: gNorm,
    roughnessMap: gRough,
    roughness: 1.0,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  // The Watcher: abyssal matte void figure
  const watcherBody = new THREE.MeshStandardMaterial({
    color: 0x050507,
    roughness: 0.96,
    metalness: 0.02,
  });

  // The Watcher: subtle dark alpha static-halo scanline ribbon texture
  const [sC, sCtx] = makeCanvas(256);
  const sRand = mulberry32(11499);
  sCtx.clearRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    const a = sRand() < 0.45 ? 0.06 + sRand() * 0.22 : 0.02;
    const edgeFade = Math.sin((y / 256) * Math.PI);
    sCtx.fillStyle = `rgba(18, 22, 26, ${(a * edgeFade).toFixed(3)})`;
    const x0 = sRand() * 34;
    sCtx.fillRect(x0, y, 256 - x0 * 2, 1.5);
  }
  const sTex = new THREE.CanvasTexture(sC);
  sTex.colorSpace = THREE.SRGBColorSpace;
  sTex.wrapS = THREE.RepeatWrapping;
  sTex.wrapT = THREE.ClampToEdgeWrapping;
  sTex.needsUpdate = true;
  textures.push(sTex);

  const watcherStatic = new THREE.MeshBasicMaterial({
    map: sTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  return {
    flesh,
    gown,
    darkFlesh,
    watcherBody,
    watcherStatic,
    textures,
  };
}
