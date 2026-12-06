import * as THREE from 'three';
import type { HospitalZoneId } from '../core/EventBus';

export type ConsumableKind = 'battery' | 'medkit' | 'ammo';

export interface WorldConsumableSpec {
  id: string;
  zoneId: HospitalZoneId;
  kind: ConsumableKind;
  x: number;
  y: number;
  z: number;
  amount: number;
}

export interface GlintEntry {
  mat: THREE.MeshStandardMaterial;
  x: number;
  z: number;
  baseEmissive: number;
  pulseSpeed: number;
  group: THREE.Object3D;
}

export const WORLD_CONSUMABLES: readonly WorldConsumableSpec[] = [
  // Zone 1
  { id: 'cons_batt_z1', zoneId: 'z1_ward', kind: 'battery', x: 13.0, y: 0.94, z: 3.8, amount: 1 },
  // Zone 2
  { id: 'cons_med_z2', zoneId: 'z2_er', kind: 'medkit', x: 18.6, y: 0.72, z: 28.4, amount: 1 },
  { id: 'cons_batt_z2', zoneId: 'z2_er', kind: 'battery', x: 8.8, y: 0.92, z: 33.6, amount: 1 },
  { id: 'cons_ammo_z2', zoneId: 'z2_er', kind: 'ammo', x: 24.4, y: 0.14, z: 29.0, amount: 6 },
  // Zone 3
  { id: 'cons_batt_z3', zoneId: 'z3_morgue', kind: 'battery', x: 24.4, y: 0.94, z: 41.8, amount: 1 },
  { id: 'cons_med_z3', zoneId: 'z3_morgue', kind: 'medkit', x: 14.0, y: 0.94, z: 42.1, amount: 1 },
  { id: 'cons_ammo_z3', zoneId: 'z3_morgue', kind: 'ammo', x: 3.6, y: 0.94, z: 42.0, amount: 6 },
  // Zone 4
  { id: 'cons_batt_z4', zoneId: 'z4_tunnels', kind: 'battery', x: 3.0, y: 0.12, z: 57.0, amount: 1 },
  { id: 'cons_med_z4', zoneId: 'z4_tunnels', kind: 'medkit', x: 24.8, y: 0.14, z: 51.0, amount: 1 },
  { id: 'cons_ammo_z4', zoneId: 'z4_tunnels', kind: 'ammo', x: 14.0, y: 0.14, z: 58.6, amount: 6 },
];

function tagInteract(root: THREE.Group, interactId: string): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) obj.userData.interactId = interactId;
  });
}

export function createFlashlightPickup(x: number, y: number, z: number): { root: THREE.Group; glintMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.rotation.y = 0.55;

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x262e34, roughness: 0.24, metalness: 0.88 });
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0xc8d2d8, roughness: 0.16, metalness: 0.94 });
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0xf4dca8,
    emissive: 0xdca84a,
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });

  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.025, 0.24, 10), bodyMat);
  tube.rotation.z = Math.PI / 2;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.03, 0.06, 10), bezelMat);
  head.rotation.z = Math.PI / 2;
  head.position.set(0.13, 0, 0);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.012, 10), glintMat);
  lens.rotation.z = Math.PI / 2;
  lens.position.set(0.162, 0, 0);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.46, 0.64), new THREE.MeshBasicMaterial({ visible: false }));

  root.add(tube, head, lens, hit);
  tagInteract(root, 'item_flashlight');
  return { root, glintMat };
}

export function createBatteryPickup(id: string, x: number, y: number, z: number): { root: THREE.Group; glintMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x1a1e22, roughness: 0.45, metalness: 0.55 });
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0xd48e3b,
    emissive: 0xc27a26,
    emissiveIntensity: 0.85,
    roughness: 0.26,
    metalness: 0.82,
  });

  for (const offset of [-0.024, 0.024]) {
    const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.095, 8), blackMat);
    cell.rotation.z = Math.PI / 2;
    cell.position.set(0, 0.02, offset);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.028, 8), glintMat);
    tip.rotation.z = Math.PI / 2;
    tip.position.set(0.042, 0.02, offset);
    root.add(cell, tip);
  }
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.44, 0.64), new THREE.MeshBasicMaterial({ visible: false }));
  root.add(hit);
  tagInteract(root, id);
  return { root, glintMat };
}

export function createMedkitPickup(id: string, x: number, y: number, z: number): { root: THREE.Group; glintMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  const boxMat = new THREE.MeshStandardMaterial({ color: 0xc8d0cc, roughness: 0.65, metalness: 0.12 });
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0xcc2c28,
    emissive: 0xa81c18,
    emissiveIntensity: 0.72,
    roughness: 0.4,
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.2), boxMat);
  box.position.y = 0.05;
  const crossA = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.01, 0.028), glintMat);
  crossA.position.y = 0.104;
  const crossB = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.01, 0.09), glintMat);
  crossB.position.y = 0.104;
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.44, 0.62), new THREE.MeshBasicMaterial({ visible: false }));
  root.add(box, crossA, crossB, hit);
  tagInteract(root, id);
  return { root, glintMat };
}

export function createAmmoBoxPickup(id: string, x: number, y: number, z: number): { root: THREE.Group; glintMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  const boxMat = new THREE.MeshStandardMaterial({ color: 0x3b4436, roughness: 0.85 });
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0xd4b65c,
    emissive: 0xa88a32,
    emissiveIntensity: 0.78,
    roughness: 0.3,
    metalness: 0.7,
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.11), boxMat);
  box.position.y = 0.04;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.024, 0.114), glintMat);
  stripe.position.y = 0.05;
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.44, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
  root.add(box, stripe, hit);
  tagInteract(root, id);
  return { root, glintMat };
}

export function createKeycardPickup(id: string, x: number, y: number, z: number): { root: THREE.Group; glintMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.rotation.y = 0.32;
  const cardMat = new THREE.MeshStandardMaterial({ color: 0xd8e4e8, roughness: 0.28, metalness: 0.25 });
  const foilMat = new THREE.MeshStandardMaterial({ color: 0xcad6dc, roughness: 0.16, metalness: 0.92 });
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0x42f09a,
    emissive: 0x24dc80,
    emissiveIntensity: 2.3,
    roughness: 0.18,
  });
  const card = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.008, 0.095), cardMat);
  card.position.y = 0.006;
  const magStripe = new THREE.Mesh(new THREE.BoxGeometry(0.142, 0.009, 0.018), foilMat);
  magStripe.position.set(0, 0.007, 0.026);
  const chip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.014, 0.026), glintMat);
  chip.position.set(-0.035, 0.009, -0.006);
  // Tiny blinking active-RFID LED corner diode
  const diode = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.014), glintMat);
  diode.position.set(0.048, 0.01, -0.028);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.44, 0.64), new THREE.MeshBasicMaterial({ visible: false }));
  root.add(card, magStripe, chip, diode, hit);
  tagInteract(root, id);
  return { root, glintMat };
}

export function createBoltCuttersPickup(id: string, x: number, y: number, z: number): { root: THREE.Group; glintMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.rotation.y = -0.45;
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x9aa6ae, roughness: 0.18, metalness: 0.92 });
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0xc83c30,
    emissive: 0xa2261c,
    emissiveIntensity: 0.95,
    roughness: 0.48,
  });
  for (const s of [-1, 1]) {
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.42, 6), glintMat);
    handle.rotation.z = Math.PI / 2;
    handle.rotation.y = s * 0.14;
    handle.position.set(-0.12, 0.02, s * 0.045);
    root.add(handle);
  }
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.026, 0.09), steelMat);
  jaw.position.set(0.13, 0.02, 0);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.44, 0.64), new THREE.MeshBasicMaterial({ visible: false }));
  root.add(jaw, hit);
  tagInteract(root, id);
  return { root, glintMat };
}

export function createExitOverrideLever(x: number, y: number, z: number): {
  root: THREE.Group;
  armPivot: THREE.Group;
  ledMat: THREE.MeshStandardMaterial;
  bezelMat: THREE.MeshStandardMaterial;
} {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.rotation.y = Math.PI;

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x2a3034, roughness: 0.72, metalness: 0.65 });
  const stanchionH = y + 0.55;
  const stanchion = new THREE.Mesh(new THREE.BoxGeometry(0.24, stanchionH, 0.2), steelMat);
  stanchion.position.set(0, -y + stanchionH * 0.5, -0.14);
  stanchion.castShadow = true;
  stanchion.receiveShadow = true;

  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.38), steelMat);
  basePlate.position.set(0, -y + 0.025, -0.1);
  basePlate.receiveShadow = true;

  const housing = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.54, 0.16),
    new THREE.MeshStandardMaterial({ color: 0x383e42, roughness: 0.65, metalness: 0.6 })
  );
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0xffb838,
    emissive: 0xe69820,
    emissiveIntensity: 2.2,
    roughness: 0.25,
  });
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.03), ledMat);
  led.position.set(0, 0.19, 0.085);

  const armPivot = new THREE.Group();
  armPivot.position.set(0, 0, 0.06);
  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.26, 6),
    new THREE.MeshStandardMaterial({ color: 0x8a9296, metalness: 0.85, roughness: 0.3 })
  );
  rod.position.set(0, 0.12, 0.06);
  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.038, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0xc22824, emissive: 0x621010, emissiveIntensity: 0.6, roughness: 0.4 })
  );
  knob.position.set(0, 0.25, 0.06);
  armPivot.add(rod, knob);
  armPivot.rotation.x = -0.35;

  // Vertical red-amber glowing emergency bezel framing the override housing
  const bezelMat = new THREE.MeshStandardMaterial({
    color: 0xff6e2e,
    emissive: 0xe8501c,
    emissiveIntensity: 0.0,
    roughness: 0.24,
  });
  for (const sx of [-0.195, 0.195]) {
    const vStrip = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.6, 0.028), bezelMat);
    vStrip.position.set(sx, 0, 0.082);
    root.add(vStrip);
  }
  for (const sy of [-0.29, 0.29]) {
    const hStrip = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.022, 0.028), bezelMat);
    hStrip.position.set(0, sy, 0.082);
    root.add(hStrip);
  }

  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.96, 0.74), new THREE.MeshBasicMaterial({ visible: false }));
  root.add(stanchion, basePlate, housing, led, armPivot, hit);
  tagInteract(root, 'exit_override_lever');
  return { root, armPivot, ledMat, bezelMat };
}

export function createBoardedAmbulanceWindow(x: number, y: number, z: number): {
  root: THREE.Group;
  redMat: THREE.MeshStandardMaterial;
  blueMat: THREE.MeshStandardMaterial;
} {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.rotation.y = Math.PI / 2;

  const redMat = new THREE.MeshStandardMaterial({ color: 0xff2824, emissive: 0xff2218, emissiveIntensity: 2.2 });
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x2674ff, emissive: 0x2068ff, emissiveIntensity: 2.2 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x3b2d22, roughness: 0.92 });

  const redPane = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.35), redMat);
  redPane.position.set(-0.48, 0, 0.01);
  const bluePane = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.35), blueMat);
  bluePane.position.set(0.48, 0, 0.01);
  root.add(redPane, bluePane);

  // Wooden boarding slats letting strobe light bleed through gaps
  for (let i = 0; i < 4; i++) {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.24, 0.06), woodMat);
    plank.position.set(0, -0.48 + i * 0.33, 0.05);
    plank.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.04;
    root.add(plank);
  }
  return { root, redMat, blueMat };
}

export function updatePickupGlints(
  glints: readonly GlintEntry[],
  elapsed: number,
  px: number,
  pz: number,
  fwdX = 0,
  fwdZ = -1
): void {
  for (let i = 0; i < glints.length; i++) {
    const g = glints[i];
    if (!g.group.visible) continue;
    const dx = g.x - px;
    const dz = g.z - pz;
    const dist = Math.hypot(dx, dz);
    // Subtle distance-gated glint + gentle flashlight/gaze-reactive shimmer within 5.5m
    const distGate = dist < 9.5 ? Math.max(0.24, 1 - dist / 9.5) : 0.14;
    let gazeBoost = 1.0;
    if (dist < 5.5 && dist > 0.01) {
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dot > 0.45) {
        gazeBoost = 1.0 + (dot - 0.45) * 1.15;
      }
    }
    const pulse = 0.65 + 0.35 * Math.sin(elapsed * g.pulseSpeed + i * 1.4);
    g.mat.emissiveIntensity = g.baseEmissive * distGate * gazeBoost * pulse;
  }
}
