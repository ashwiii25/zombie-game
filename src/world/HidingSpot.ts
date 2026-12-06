import * as THREE from 'three';
import type { EventBus, HospitalZoneId } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';
import type { LevelBuilder } from './LevelBuilder';

export interface HidingSpotSpec {
  id: string;
  zoneId: HospitalZoneId;
  label: string;
  kind: 'locker' | 'under_bed';
  insidePos: THREE.Vector3;
  exitPos: THREE.Vector3;
  lookYaw: number;
  meshPos: THREE.Vector3;
  rotY: number;
}

export interface HidingExitPose {
  x: number;
  z: number;
  lookYaw: number;
}

const _camEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _exitPoseScratch: HidingExitPose = { x: 0, z: 0, lookYaw: 0 };

/**
 * Interactive Hospital Lockers (with 3D slatted viewing vents) and Under-Bed hiding spots.
 * Smoothly animates the camera inside/outside, tracks whether an enemy saw the player enter,
 * and supports holding Space to suppress breathing at the cost of stamina.
 */
export class HidingSpotSystem {
  public readonly spots: HidingSpotSpec[] = [];
  public activeSpot: HidingSpotSpec | null = null;
  public spottedEntering = false;
  public holdingBreath = false;

  private transitionT = 0; // 0 = outside, 1 = inside
  private entering = false;
  private startPos = new THREE.Vector3();
  private peekYaw = 0;
  private peekPitch = 0;
  private readonly meshes: THREE.Object3D[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly level: LevelBuilder,
    private readonly events: EventBus,
    private readonly onRequestEnter: (spot: HidingSpotSpec) => void
  ) {
    // Zone 1 — Hospital Ward
    this.addLockerSpot({
      id: 'hide_locker_corridor',
      zoneId: 'z1_ward',
      label: 'Hospital Locker',
      kind: 'locker',
      meshPos: new THREE.Vector3(8.7, 0, 13.55),
      rotY: Math.PI,
      insidePos: new THREE.Vector3(8.7, 1.54, 13.55),
      exitPos: new THREE.Vector3(8.7, 0, 12.45),
      lookYaw: 0,
    });
    this.addUnderBedSpot({
      id: 'hide_bed_104',
      zoneId: 'z1_ward',
      label: 'Under Hospital Bed',
      kind: 'under_bed',
      meshPos: new THREE.Vector3(3.3, 0.25, 4.1),
      rotY: 0,
      insidePos: new THREE.Vector3(3.35, 0.34, 4.1),
      exitPos: new THREE.Vector3(4.55, 0, 4.1),
      lookYaw: -Math.PI / 2,
    });
    // Zone 2 — Emergency Department
    this.addLockerSpot({
      id: 'hide_locker_er',
      zoneId: 'z2_er',
      label: 'ER Supply Locker',
      kind: 'locker',
      meshPos: new THREE.Vector3(15.2, 0, 29.55),
      rotY: Math.PI,
      insidePos: new THREE.Vector3(15.2, 1.54, 29.55),
      exitPos: new THREE.Vector3(15.2, 0, 28.45),
      lookYaw: 0,
    });
    // Zone 3 — Underground Morgue (Stainless Body-Storage Lockers)
    this.addLockerSpot({
      id: 'hide_locker_morgue_s',
      zoneId: 'z3_morgue',
      label: 'Morgue Storage Locker',
      kind: 'locker',
      meshPos: new THREE.Vector3(11.2, 0, 45.55),
      rotY: Math.PI,
      insidePos: new THREE.Vector3(11.2, 1.54, 45.55),
      exitPos: new THREE.Vector3(11.2, 0, 44.45),
      lookYaw: 0,
    });
    this.addLockerSpot({
      id: 'hide_locker_morgue_e',
      zoneId: 'z3_morgue',
      label: 'Morgue Storage Locker',
      kind: 'locker',
      meshPos: new THREE.Vector3(25.55, 0, 44.8),
      rotY: -Math.PI / 2,
      insidePos: new THREE.Vector3(25.55, 1.54, 44.8),
      exitPos: new THREE.Vector3(24.45, 0, 44.8),
      lookYaw: Math.PI / 2,
    });
    // Zone 4 — Maintenance Tunnels
    this.addLockerSpot({
      id: 'hide_locker_tunnels',
      zoneId: 'z4_tunnels',
      label: 'Maintenance Locker',
      kind: 'locker',
      meshPos: new THREE.Vector3(9.55, 0, 54.0),
      rotY: -Math.PI / 2,
      insidePos: new THREE.Vector3(9.55, 1.54, 54.0),
      exitPos: new THREE.Vector3(8.55, 0, 54.0),
      lookYaw: Math.PI / 2,
    });
  }

  public get isHidden(): boolean {
    return this.activeSpot !== null;
  }

  public enter(spot: HidingSpotSpec, fromCamPos: THREE.Vector3, wasSpotted: boolean): void {
    this.activeSpot = spot;
    this.spottedEntering = wasSpotted;
    this.holdingBreath = false;
    this.entering = true;
    this.transitionT = 0;
    this.startPos.copy(fromCamPos);
    this.peekYaw = 0;
    this.peekPitch = 0;
    this.events.emit('PLAYER_HIDING_CHANGED', {
      hidden: true,
      spotId: spot.id,
      holdingBreath: false,
    });
    if (wasSpotted) {
      this.events.emit('NOTIFICATION', {
        message: 'It saw you climb inside!',
        tone: 'warning',
      });
    }
  }

  public exit(): HidingExitPose | null {
    if (!this.activeSpot) return null;
    _exitPoseScratch.x = this.activeSpot.exitPos.x;
    _exitPoseScratch.z = this.activeSpot.exitPos.z;
    _exitPoseScratch.lookYaw = this.activeSpot.lookYaw;
    this.activeSpot = null;
    this.spottedEntering = false;
    this.holdingBreath = false;
    this.entering = false;
    this.transitionT = 0;
    this.events.emit('PLAYER_HIDING_CHANGED', {
      hidden: false,
      spotId: null,
      holdingBreath: false,
    });
    return _exitPoseScratch;
  }

  public reset(): void {
    if (this.activeSpot) {
      this.exit();
    }
  }

  public updateHiddenCamera(
    dt: number,
    camera: THREE.PerspectiveCamera,
    mouseDX: number,
    mouseDY: number,
    spaceHeld: boolean,
    stamina: number
  ): number {
    if (!this.activeSpot) return stamina;

    if (this.entering) {
      this.transitionT = Math.min(1, this.transitionT + dt * 4.2);
      const ease = 1 - Math.pow(1 - this.transitionT, 3);
      camera.position.lerpVectors(this.startPos, this.activeSpot.insidePos, ease);
    } else {
      camera.position.copy(this.activeSpot.insidePos);
    }

    // Limited peek inside locker vents or under bed frame
    const maxYaw = this.activeSpot.kind === 'locker' ? 0.44 : 0.65;
    this.peekYaw = THREE.MathUtils.clamp(this.peekYaw - mouseDX, -maxYaw, maxYaw);
    this.peekPitch = THREE.MathUtils.clamp(this.peekPitch - mouseDY, -0.32, 0.28);

    _camEuler.set(this.peekPitch, this.activeSpot.lookYaw + this.peekYaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(_camEuler);

    // Hold Space to suppress breathing while draining stamina
    const nextHold = spaceHeld && stamina > 3;
    if (nextHold !== this.holdingBreath) {
      this.holdingBreath = nextHold;
      this.events.emit('PLAYER_HIDING_CHANGED', {
        hidden: true,
        spotId: this.activeSpot.id,
        holdingBreath: nextHold,
      });
    }
    if (this.holdingBreath) {
      return Math.max(0, stamina - 20 * dt);
    }
    return Math.min(100, stamina + 11 * dt);
  }

  private addLockerSpot(spec: HidingSpotSpec): void {
    this.spots.push(spec);
    const group = new THREE.Group();
    group.position.copy(spec.meshPos);
    group.rotation.y = spec.rotY;

    const tex = this.level.getTextures();
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x45524e,
      map: tex.metalDoor.map,
      normalMap: tex.metalDoor.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: tex.metalDoor.roughnessMap,
      roughness: 0.9,
      metalness: 0.58,
      side: THREE.DoubleSide,
    });
    const darkInteriorMat = new THREE.MeshStandardMaterial({
      color: 0x101414,
      roughness: 0.92,
      metalness: 0.2,
      side: THREE.DoubleSide,
    });
    const latchMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4a6,
      map: tex.stainless.map,
      roughnessMap: tex.stainless.roughnessMap,
      roughness: 0.65,
      metalness: 0.82,
    });
    this.mats.push(metalMat, darkInteriorMat, latchMat);

    const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      this.geos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.interactId = spec.id;
      group.add(m);
      return m;
    };

    // Hollow locker shell (back, left, right, top, bottom) so camera sits inside cleanly
    addBox(0.76, 2.08, 0.04, 0, 1.04, -0.34, darkInteriorMat); // back
    addBox(0.04, 2.08, 0.72, -0.36, 1.04, 0, metalMat); // left
    addBox(0.04, 2.08, 0.72, 0.36, 1.04, 0, metalMat); // right
    addBox(0.76, 0.04, 0.72, 0, 2.06, 0, metalMat); // top
    addBox(0.76, 0.04, 0.72, 0, 0.02, 0, metalMat); // floor

    // Front door with real slatted louver vent gap at eye height (y = 1.42..1.72) + rusted handle & nameplate
    const lowerDoor = addBox(0.72, 1.38, 0.03, 0, 0.71, 0.34, metalMat);
    addBox(0.72, 0.32, 0.03, 0, 1.9, 0.34, metalMat);
    addBox(0.028, 0.14, 0.035, 0.28, 1.12, 0.37, latchMat); // handle latch
    addBox(0.14, 0.055, 0.012, 0, 1.88, 0.36, latchMat); // stamped locker tag plate
    for (let i = 0; i < 4; i++) {
      const slat = addBox(0.68, 0.022, 0.04, 0, 1.44 + i * 0.075, 0.34, metalMat);
      slat.rotation.x = 0.25;
    }

    // Invisible interaction hitbox covering the front of the locker
    const hitGeo = new THREE.BoxGeometry(0.84, 2.1, 0.8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.geos.push(hitGeo);
    this.mats.push(hitMat);
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.set(0, 1.05, 0.05);
    hitMesh.userData.interactId = spec.id;
    group.add(hitMesh);

    this.level.getZoneGroup(spec.zoneId).add(group);
    this.meshes.push(group);

    this.level.collisionGrid.addAABB(
      spec.id,
      spec.meshPos.x - 0.38,
      spec.meshPos.z - 0.36,
      spec.meshPos.x + 0.38,
      spec.meshPos.z + 0.36
    );

    this.level.registerInteractable({
      id: spec.id,
      meshes: [hitMesh, lowerDoor],
      getPrompt: () =>
        this.isHidden
          ? null
          : { id: spec.id, label: spec.label, actionText: `[${keybinds.getLabel('interact')}] Hide in Locker` },
      interact: () => this.onRequestEnter(spec),
    });
  }

  private addUnderBedSpot(spec: HidingSpotSpec): void {
    this.spots.push(spec);
    const hitGeo = new THREE.BoxGeometry(0.55, 0.42, 1.5);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.geos.push(hitGeo);
    this.mats.push(hitMat);
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.set(spec.meshPos.x + 0.72, 0.26, spec.meshPos.z);
    hitMesh.userData.interactId = spec.id;
    this.level.getZoneGroup(spec.zoneId).add(hitMesh);
    this.meshes.push(hitMesh);

    this.level.registerInteractable({
      id: spec.id,
      meshes: [hitMesh],
      getPrompt: () =>
        this.isHidden
          ? null
          : { id: spec.id, label: spec.label, actionText: `[${keybinds.getLabel('interact')}] Hide Under Bed` },
      interact: () => this.onRequestEnter(spec),
    });
  }

  public dispose(): void {
    for (let i = 0; i < this.meshes.length; i++) {
      const m = this.meshes[i];
      if (m.parent) m.parent.remove(m);
    }
    for (let i = 0; i < this.geos.length; i++) this.geos[i].dispose();
    for (let i = 0; i < this.mats.length; i++) this.mats[i].dispose();
    this.meshes.length = 0;
    this.geos.length = 0;
    this.mats.length = 0;
  }
}
