import * as THREE from 'three';
import {
  createEnemyRig,
  createEnemySharedMaterials,
  type ArticulatedEnemyRig,
  type EnemySharedMaterials,
} from '../entities/EnemyRigFactory';
import type { LevelBuilder } from '../world/LevelBuilder';

export type TitleCameraPose = 'cold_open' | 'commands' | 'settings' | 'controls' | 'guide';

interface CameraPreset {
  pos: readonly [number, number, number];
  look: readonly [number, number, number];
  fov: number;
  swayScale: number;
}

/**
 * Ward 104 East Corridor camera framing presets:
 * - cold_open: Low-angle handheld shot straight down the wet, fog-choked corridor past
 *   ajar wired-glass doors toward the sputtering cold-blue fluorescent & foreground radio.
 * - commands: Smooth 1.8m dolly deeper down the corridor after Cold Open trigger.
 * - settings / controls: Diegetic pan angling down onto the pulsing radio & rusted wall panel.
 * - guide: Quiet architectural pan toward the ajar wired-glass doorway.
 */
const CAMERA_PRESETS: Record<TitleCameraPose, CameraPreset> = {
  cold_open: {
    pos: [2.8, 1.22, 11.78],
    look: [17.5, 1.32, 11.88],
    fov: 62,
    swayScale: 1.0,
  },
  commands: {
    pos: [4.6, 1.26, 11.78],
    look: [19.0, 1.32, 11.88],
    fov: 62,
    swayScale: 0.85,
  },
  settings: {
    pos: [5.32, 1.14, 12.16],
    look: [6.44, 0.96, 13.18],
    fov: 55,
    swayScale: 0.35,
  },
  controls: {
    pos: [5.56, 1.23, 12.04],
    look: [6.42, 1.03, 13.36],
    fov: 56,
    swayScale: 0.35,
  },
  guide: {
    pos: [4.15, 1.44, 11.42],
    look: [10.8, 1.42, 9.65],
    fov: 58,
    swayScale: 0.45,
  },
};

const _curPos = new THREE.Vector3();
const _curLook = new THREE.Vector3();
const _tgtPos = new THREE.Vector3();
const _tgtLook = new THREE.Vector3();
const _finalLook = new THREE.Vector3();

export interface TitleSceneCallbacks {
  onApparitionFlash: () => void;
}

/**
 * Choreographs the live 3D Ward 104 East Corridor Title Screen:
 * handheld breathing camera, Stage 1->2 1.8m dolly, diegetic sub-menu pans,
 * foreground cracked hospital radio on a rusted metal stand, and subliminal
 * 0.18s Watcher silhouettes during periodic 0.26s distant fluorescent flickers.
 * Strictly zero extra PointLights and zero per-frame GC allocations.
 */
export class TitleSceneDirector {
  private readonly propsGroup: THREE.Group;
  private readonly radioLedMat: THREE.MeshStandardMaterial;
  private readonly radioDialMat: THREE.MeshStandardMaterial;
  private readonly watcherMats: EnemySharedMaterials;
  private readonly watcherRig: ArticulatedEnemyRig;
  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];

  private active = true;
  private pose: TitleCameraPose = 'cold_open';
  private curFov = 62;
  private initializedCamera = false;

  // Subliminal Watcher apparition state (every 10..16s, 0.26s tube dark, 0.18s silhouette)
  private apparitionCooldown = 10.8;
  private apparitionPhase = -1; // >= 0 while flickering (0..0.26s)
  private apparitionNotified = false;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly level: LevelBuilder,
    private readonly callbacks: TitleSceneCallbacks
  ) {
    this.propsGroup = new THREE.Group();
    this.propsGroup.name = 'title_scene_props';

    const { radioLedMat, radioDialMat } = this.buildForegroundRadioAndPanel();
    this.radioLedMat = radioLedMat;
    this.radioDialMat = radioDialMat;

    // Dedicated title-only Watcher silhouette standing far down the corridor under fluor_corridor_mid
    this.watcherMats = createEnemySharedMaterials();
    this.watcherRig = createEnemyRig('title_watcher', 'watcher', this.watcherMats);
    this.watcherRig.root.position.set(14.3, 0, 11.78);
    this.watcherRig.root.rotation.y = -Math.PI / 2;
    this.watcherRig.head.rotation.z = 0.14;
    this.watcherRig.eyeMat.emissiveIntensity = 0.65;
    this.watcherRig.root.visible = false;
    this.propsGroup.add(this.watcherRig.root);

    this.level.getZoneGroup('z1_ward').add(this.propsGroup);
    this.applyActiveState(true);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMats.push(m);
    return m;
  }

  private buildForegroundRadioAndPanel(): {
    radioLedMat: THREE.MeshStandardMaterial;
    radioDialMat: THREE.MeshStandardMaterial;
  } {
    const tex = this.level.getTextures();

    const rustSteel = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c6062,
        map: tex.metalDoor.map,
        normalMap: tex.metalDoor.normalMap,
        roughnessMap: tex.metalDoor.roughnessMap,
        roughness: 0.72,
        metalness: 0.68,
      })
    );
    const stainlessMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9aa2a6,
        map: tex.stainless.map,
        roughnessMap: tex.stainless.roughnessMap,
        roughness: 0.34,
        metalness: 0.84,
      })
    );
    const radioBodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a1e20,
        roughness: 0.78,
        metalness: 0.22,
      })
    );
    const grilleMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0e1012,
        roughness: 0.88,
        metalness: 0.45,
      })
    );
    const radioDialMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262822,
        emissive: 0x5c7258,
        emissiveIntensity: 0.55,
        roughness: 0.3,
      })
    );
    const radioLedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3a0909,
        emissive: 0xdc2820,
        emissiveIntensity: 3.2,
        roughness: 0.25,
      })
    );

    // 1. Metal hospital utility stand + cracked hospital radio in lower-right foreground
    const stand = new THREE.Group();
    stand.position.set(6.32, 0, 13.02);
    stand.rotation.y = -2.18;

    const baseBarA = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.46, 0.03, 0.05)), rustSteel);
    baseBarA.position.y = 0.025;
    const baseBarB = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.05, 0.03, 0.46)), rustSteel);
    baseBarB.position.y = 0.025;
    const pole = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.018, 0.022, 0.82, 8)), stainlessMat);
    pole.position.y = 0.43;
    const tray = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.44, 0.026, 0.34)), rustSteel);
    tray.position.y = 0.84;
    const trayLip = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.46, 0.012, 0.36)), stainlessMat);
    trayLip.position.y = 0.854;

    // Cracked hospital pocket/bench radio on tray
    const radio = new THREE.Group();
    radio.position.set(0.02, 0.86, 0.0);
    radio.rotation.y = 0.18;

    const casing = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.145, 0.095)), radioBodyMat);
    casing.position.y = 0.074;
    const speaker = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.11, 0.095, 0.008)), grilleMat);
    speaker.position.set(-0.048, 0.072, 0.049);
    const dial = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.088, 0.036, 0.008)), radioDialMat);
    dial.position.set(0.058, 0.096, 0.049);
    const knob = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.018, 8)), stainlessMat);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(0.068, 0.048, 0.052);
    const led = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.0085, 8, 8)), radioLedMat);
    led.position.set(0.024, 0.052, 0.05);
    const antenna = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.003, 0.0045, 0.34, 6)), stainlessMat);
    antenna.position.set(0.088, 0.3, -0.02);
    antenna.rotation.z = -0.14;

    radio.add(casing, speaker, dial, knob, led, antenna);
    stand.add(baseBarA, baseBarB, pole, tray, trayLip, radio);
    this.propsGroup.add(stand);

    // 2. Rusted metal clinical wall panel behind the radio stand (diegetic backdrop for Settings/Controls pan)
    const panel = new THREE.Group();
    panel.position.set(6.52, 1.24, 13.94);
    const backPlate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.92, 1.06, 0.05)), rustSteel);
    const trimTop = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.96, 0.03, 0.07)), stainlessMat);
    trimTop.position.y = 0.53;
    const trimBot = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.96, 0.03, 0.07)), stainlessMat);
    trimBot.position.y = -0.53;
    const conduit = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.016, 0.016, 1.45, 6)), rustSteel);
    conduit.position.set(0.32, 1.2, -0.01);
    panel.add(backPlate, trimTop, trimBot, conduit);
    this.propsGroup.add(panel);

    return { radioLedMat, radioDialMat };
  }

  public setActive(active: boolean): void {
    if (this.active === active) return;
    this.applyActiveState(active);
  }

  private applyActiveState(active: boolean): void {
    this.active = active;
    this.propsGroup.visible = active;
    this.watcherRig.root.visible = false;
    this.apparitionPhase = -1;

    if (active) {
      this.pose = 'cold_open';
      this.initializedCamera = false;
      this.apparitionCooldown = 10.5 + Math.random() * 4.5;
      // Leave Ward 104 & Exam Room A wired-glass doors subtly ajar down the hallway
      this.level.setTitleDoorAjar('door_ward_104', 0.34);
      this.level.setTitleDoorAjar('door_exam_a', 0.56);
      // Cold-blue clinical tint on deep corridor fluorescent
      this.level.setTitleFixtureOverride('fluor_corridor_mid', 1.08, 0x8cc0dc);
    } else {
      this.level.setTitleFixtureOverride('fluor_corridor_mid', null);
    }
  }

  public setPose(pose: TitleCameraPose): void {
    this.pose = pose;
  }

  public snapToCurrentPose(): void {
    const p = CAMERA_PRESETS[this.pose];
    _curPos.set(p.pos[0], p.pos[1], p.pos[2]);
    _curLook.set(p.look[0], p.look[1], p.look[2]);
    this.curFov = p.fov;
    this.camera.position.copy(_curPos);
    this.camera.lookAt(_curLook);
    this.camera.fov = p.fov;
    this.camera.updateProjectionMatrix();
    this.initializedCamera = true;
  }

  public update(dt: number, elapsed: number): void {
    if (!this.active) return;

    const preset = CAMERA_PRESETS[this.pose];
    if (!this.initializedCamera) {
      this.snapToCurrentPose();
    }

    // Smooth frame-rate independent camera dolly / pan interpolation
    const damp = 1 - Math.exp(-3.4 * dt);
    _tgtPos.set(preset.pos[0], preset.pos[1], preset.pos[2]);
    _tgtLook.set(preset.look[0], preset.look[1], preset.look[2]);
    _curPos.lerp(_tgtPos, damp);
    _curLook.lerp(_tgtLook, damp);

    const nextFov = this.curFov + (preset.fov - this.curFov) * damp;
    if (Math.abs(nextFov - this.camera.fov) > 0.04) {
      this.curFov = nextFov;
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    } else {
      this.curFov = nextFov;
    }

    // Slow organic handheld breathing drift
    const sway = preset.swayScale;
    const breathY = Math.sin(elapsed * 0.78) * 0.022 * sway + Math.sin(elapsed * 1.9) * 0.005 * sway;
    const driftZ = Math.cos(elapsed * 0.43) * 0.042 * sway;
    const driftLookY = Math.sin(elapsed * 0.62 + 0.8) * 0.045 * sway;
    const driftLookZ = Math.sin(elapsed * 0.34) * 0.11 * sway;

    this.camera.position.set(_curPos.x, _curPos.y + breathY, _curPos.z + driftZ);
    _finalLook.set(_curLook.x, _curLook.y + driftLookY, _curLook.z + driftLookZ);
    this.camera.lookAt(_finalLook);
    this.camera.rotation.z += Math.sin(elapsed * 0.51) * 0.0065 * sway;

    // Rhythmic foreground radio crimson LED pulse & dim dial flicker
    const blink = Math.pow(0.5 + 0.5 * Math.sin(elapsed * 3.7), 4);
    this.radioLedMat.emissiveIntensity = 0.55 + blink * 4.2;
    this.radioDialMat.emissiveIntensity = 0.42 + Math.sin(elapsed * 23.0) * 0.06;

    // Periodic 10..16s subliminal hallway Watcher apparition during a 0.26s fluorescent dark spike
    if (this.apparitionPhase >= 0) {
      this.apparitionPhase += dt;
      if (this.apparitionPhase < 0.26) {
        // Sputter distant corridor fluorescent dark
        const sputter = this.apparitionPhase < 0.04 || this.apparitionPhase > 0.22 ? 0.28 : 0.07;
        this.level.setTitleFixtureOverride('fluor_corridor_mid', sputter, 0x7cb0d0);

        const showWatcher = this.apparitionPhase >= 0.04 && this.apparitionPhase <= 0.22;
        this.watcherRig.root.visible = showWatcher;
        if (showWatcher && !this.apparitionNotified) {
          this.apparitionNotified = true;
          this.callbacks.onApparitionFlash();
        }
      } else {
        this.apparitionPhase = -1;
        this.apparitionNotified = false;
        this.watcherRig.root.visible = false;
        this.level.setTitleFixtureOverride('fluor_corridor_mid', 1.08, 0x8cc0dc);
        this.apparitionCooldown = 10.0 + Math.random() * 6.0;
      }
    } else {
      this.apparitionCooldown -= dt;
      if (this.apparitionCooldown <= 0) {
        this.apparitionPhase = 0;
        this.apparitionNotified = false;
      }
    }
  }

  public dispose(): void {
    this.level.setTitleFixtureOverride('fluor_corridor_mid', null);
    this.propsGroup.parent?.remove(this.propsGroup);
    this.watcherRig.eyeMat.dispose();
    this.watcherMats.dispose();
    for (let i = 0; i < this.ownedGeos.length; i++) this.ownedGeos[i].dispose();
    for (let i = 0; i < this.ownedMats.length; i++) this.ownedMats[i].dispose();
  }
}
