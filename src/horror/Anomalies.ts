import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { SoundId } from '../audio/SoundTypes';
import type { PlayerSenseSnapshot } from '../entities/EnemyBase';
import type { EnemyManager } from '../entities/EnemyManager';
import type { Flashlight } from '../player/Flashlight';
import type { LevelBuilder } from '../world/LevelBuilder';
import {
  createBloodWritingTexture,
  createProceduralWheelchair,
  WALL_WRITING_POS,
  WHEELCHAIR_POS,
} from './AnomalyProps';
import type { VhsEffect } from './VhsEffect';

export type AnomalyKind =
  | 'look_away_shift'
  | 'electrical_sabotage'
  | 'phantom_audio'
  | 'door_event'
  | 'watcher_sighting'
  | 'radio_hijack';

interface QueuedSoundBeat {
  active: boolean;
  delay: number;
  soundId: SoundId;
  x: number;
  y: number;
  z: number;
  volume: number;
  pitch: number;
}

const SPARK_COUNT = 24;
const MAX_QUEUED_BEATS = 8;

/**
 * Curated 6-module psychological anomaly suite for Zone 1.
 * Every look-away reality shift mathematically enforces dot(camForward, dirToTarget) < -0.25.
 */
export class Anomalies {
  private readonly wheelchair: THREE.Group;
  private readonly wallWritingMesh: THREE.Mesh;
  private readonly wallWritingTex: THREE.CanvasTexture;

  private readonly sparkPoints: THREE.Points;
  private readonly sparkPositions: Float32Array;
  private readonly sparkVel: Float32Array;
  private sparkLife = 0;

  private readonly beats: QueuedSoundBeat[] = [];
  private wheelchairShifted = false;
  private writingRevealed = false;
  private pendingShift: 'wheelchair' | 'wall_writing' | 'door_ajar' | null = null;
  private shiftCheckTimer = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly level: LevelBuilder,
    private readonly flashlight: Flashlight,
    private readonly sound: SoundEngine,
    private readonly vhs: VhsEffect,
    private readonly enemies: EnemyManager,
    private readonly onCameraMicroShake: (intensity: number) => void
  ) {
    // 1. Pre-tagged shiftable hospital wheelchair in Zone 1 East Corridor (parented to z1_ward for culling)
    const z1Group = this.level.getZoneGroup('z1_ward');
    this.wheelchair = createProceduralWheelchair();
    z1Group.add(this.wheelchair);

    // 2. Hidden procedural blood wall writing ("DON'T ANSWER THE RADIO")
    this.wallWritingTex = createBloodWritingTexture();
    const writingMat = new THREE.MeshStandardMaterial({
      map: this.wallWritingTex,
      transparent: true,
      opacity: 0.94,
      roughness: 0.55,
      metalness: 0.04,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.wallWritingMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 0.72), writingMat);
    this.wallWritingMesh.position.set(WALL_WRITING_POS.x, WALL_WRITING_POS.y, WALL_WRITING_POS.z);
    this.wallWritingMesh.visible = false;
    z1Group.add(this.wallWritingMesh);

    // 3. Pre-allocated spark particle pool for localized electrical sabotage
    this.sparkPositions = new Float32Array(SPARK_COUNT * 3);
    this.sparkVel = new Float32Array(SPARK_COUNT * 3);
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: 0xffd28a,
      size: 0.085,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    this.sparkPoints.visible = false;
    this.sparkPoints.frustumCulled = false;
    this.scene.add(this.sparkPoints);

    for (let i = 0; i < MAX_QUEUED_BEATS; i++) {
      this.beats.push({ active: false, delay: 0, soundId: 'door_knock', x: 0, y: 0, z: 0, volume: 0.8, pitch: 1 });
    }
  }

  /** Strict zero-pop camera frustum gate: target must lie behind player view (dot < -0.25). */
  public isStrictlyBehindPlayer(px: number, pz: number, fwdX: number, fwdZ: number, tx: number, tz: number): boolean {
    const dx = tx - px;
    const dz = tz - pz;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.2) return false;
    const fLen = Math.hypot(fwdX, fwdZ) || 1;
    return (dx * fwdX + dz * fwdZ) / (dist * fLen) < -0.25;
  }

  /** Module 1: Look-Away Reality Shift (wheelchair turn, blood wall writing, or door 20% ajar) */
  public triggerLookAwayShift(p: PlayerSenseSnapshot): string {
    const inWard = this.level.currentZoneId === 'z1_ward';
    if (inWard && !this.wheelchairShifted && Math.hypot(WHEELCHAIR_POS.x - p.x, WHEELCHAIR_POS.z - p.z) <= 18.0) {
      if (this.tryExecuteShift('wheelchair', p)) return 'Shift: Wheelchair Turned';
      this.pendingShift = 'wheelchair';
      return 'Shift Armed: Wheelchair';
    }
    if (inWard && !this.writingRevealed && Math.hypot(WALL_WRITING_POS.x - p.x, WALL_WRITING_POS.z - p.z) <= 18.0) {
      if (this.tryExecuteShift('wall_writing', p)) return 'Shift: Wall Writing';
      this.pendingShift = 'wall_writing';
      return 'Shift Armed: Wall Writing';
    }
    const cracked = this.level.crackClosedDoorBehind(p.x, p.z, p.fwdX, p.fwdZ);
    if (cracked) return `Shift: ${cracked.id} Ajar`;
    this.pendingShift = 'door_ajar';
    return 'Shift Armed: Door Ajar';
  }

  /** Module 2: Localized Electrical Sabotage (flicker + spark burst + 12s dead light + flashlight glitch) */
  public triggerElectricalSabotage(p: PlayerSenseSnapshot): string {
    const target = this.level.sabotageNearestLight(p.x, p.z, 12.0);
    this.flashlight.triggerGlitch(1.65);
    this.vhs.triggerInterference(0.42, 460);

    const sx = target ? target.x : p.x + p.fwdX * 3.0;
    const sy = target ? target.y : 2.95;
    const sz = target ? target.z : p.z + p.fwdZ * 3.0;
    this.spawnSparks(sx, sy, sz);
    this.sound.playSpatialSound('electrical_arc', { x: sx, y: sy, z: sz }, {
      volume: 0.92,
      reverbSend: 0.55,
    });
    return target ? `Electrical Sabotage (${target.id})` : 'Electrical Glitch';
  }

  /** Module 3: Directional Phantom Audio (wet whisper OR 3 rapid footsteps 2.5m behind shoulder) */
  public triggerPhantomAudio(p: PlayerSenseSnapshot): string {
    const fLen = Math.hypot(p.fwdX, p.fwdZ) || 1;
    const fx = p.fwdX / fLen;
    const fz = p.fwdZ / fLen;
    const side = Math.random() < 0.5 ? 1 : -1;
    // Right vector in XZ plane = (-fz, fx)
    const rx = -fz * side;
    const rz = fx * side;
    const sx = p.x - fx * 2.15 + rx * 1.25;
    const sz = p.z - fz * 2.15 + rz * 1.25;

    if (Math.random() < 0.52) {
      this.sound.playSpatialSound('phantom_whisper', { x: sx, y: p.y - 0.08, z: sz }, {
        volume: 0.9,
        pitch: 0.88 + Math.random() * 0.22,
        reverbSend: 0.42,
      });
      return side > 0 ? 'Phantom Whisper (Right)' : 'Phantom Whisper (Left)';
    }

    // 3 rapid phantom footsteps closing in behind shoulder
    for (let i = 0; i < 3; i++) {
      this.queueBeat(
        i * 0.23,
        'footstep_tile',
        sx + fx * i * 0.42,
        0.1,
        sz + fz * i * 0.42,
        0.72 + i * 0.1,
        0.95 + i * 0.04
      );
    }
    return 'Phantom Footsteps Behind';
  }

  /** Module 4: Door Slam Behind Player OR 3 Deliberate Slow Knocks on Approached Door */
  public triggerDoorSlamOrKnocks(p: PlayerSenseSnapshot): string {
    const slammed = this.level.slamOpenDoorBehind(p.x, p.z, p.fwdX, p.fwdZ);
    if (slammed) {
      this.onCameraMicroShake(0.18);
      this.vhs.triggerInterference(0.32, 300);
      return `Door Slam (${slammed.id})`;
    }

    const knockDoor = this.level.getDoorForKnocks(p.x, p.z, 9.5);
    const kx = knockDoor ? knockDoor.x : p.x + p.fwdX * 4.0;
    const ky = knockDoor ? knockDoor.y : 1.35;
    const kz = knockDoor ? knockDoor.z : p.z + p.fwdZ * 4.0;
    for (let i = 0; i < 3; i++) {
      this.queueBeat(i * 0.68, 'door_knock', kx, ky, kz, 0.92, 0.96 + i * 0.02);
    }
    return knockDoor ? `3 Slow Knocks (${knockDoor.id})` : '3 Distant Knocks';
  }

  /** Module 5: Watcher Peripheral Appearance 10-18m ahead */
  public triggerWatcherAppearance(p: PlayerSenseSnapshot): string | null {
    const ok = this.enemies.spawnWatcherAhead(p.x, p.z, p.fwdX, p.fwdZ);
    if (!ok) return null;
    this.sound.playLocalSound('static_burst', { volume: 0.42, pitch: 0.85, reverbSend: 0.12 });
    return 'Watcher Peripheral Sighting';
  }

  /** Module 6: Radio Frequency Hijack (104.7 MHz 2-second glitch burst) */
  public triggerRadioHijack(): string {
    const variant = this.sound.triggerRadioHijack(2000);
    this.vhs.triggerInterference(0.34, 480);
    return `Radio Hijack (${variant ?? 'static'})`;
  }

  public update(dt: number, p: PlayerSenseSnapshot): void {
    // 1. Step queued delayed audio beats
    for (let i = 0; i < this.beats.length; i++) {
      const b = this.beats[i];
      if (!b.active) continue;
      b.delay -= dt;
      if (b.delay <= 0) {
        b.active = false;
        this.sound.playSpatialSound(b.soundId, { x: b.x, y: b.y, z: b.z }, {
          volume: b.volume,
          pitch: b.pitch,
          reverbSend: 0.5,
        });
      }
    }

    // 2. Check pending look-away reality shift on a lightweight 5Hz timer
    if (this.pendingShift) {
      this.shiftCheckTimer -= dt;
      if (this.shiftCheckTimer <= 0) {
        this.shiftCheckTimer = 0.2;
        if (this.tryExecuteShift(this.pendingShift, p)) {
          this.pendingShift = null;
        }
      }
    }

    // 3. Step electrical arc spark burst particles
    if (this.sparkLife > 0) {
      this.sparkLife = Math.max(0, this.sparkLife - dt);
      const posAttr = this.sparkPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < SPARK_COUNT; i++) {
        const i3 = i * 3;
        this.sparkVel[i3 + 1] -= 7.8 * dt;
        this.sparkPositions[i3] += this.sparkVel[i3] * dt;
        this.sparkPositions[i3 + 1] = Math.max(0.05, this.sparkPositions[i3 + 1] + this.sparkVel[i3 + 1] * dt);
        this.sparkPositions[i3 + 2] += this.sparkVel[i3 + 2] * dt;
      }
      posAttr.needsUpdate = true;
      (this.sparkPoints.material as THREE.PointsMaterial).opacity = Math.min(1, this.sparkLife * 1.4);
      if (this.sparkLife <= 0) {
        this.sparkPoints.visible = false;
      }
    }
  }

  private tryExecuteShift(type: 'wheelchair' | 'wall_writing' | 'door_ajar', p: PlayerSenseSnapshot): boolean {
    if (type === 'wheelchair') {
      if (
        this.level.currentZoneId !== 'z1_ward' ||
        Math.hypot(WHEELCHAIR_POS.x - p.x, WHEELCHAIR_POS.z - p.z) > 18.0 ||
        !this.isStrictlyBehindPlayer(p.x, p.z, p.fwdX, p.fwdZ, WHEELCHAIR_POS.x, WHEELCHAIR_POS.z)
      ) {
        return false;
      }
      this.wheelchair.rotation.y = Math.atan2(p.x - WHEELCHAIR_POS.x, p.z - WHEELCHAIR_POS.z);
      this.wheelchairShifted = true;
      return true;
    }
    if (type === 'wall_writing') {
      if (
        this.level.currentZoneId !== 'z1_ward' ||
        Math.hypot(WALL_WRITING_POS.x - p.x, WALL_WRITING_POS.z - p.z) > 18.0 ||
        !this.isStrictlyBehindPlayer(p.x, p.z, p.fwdX, p.fwdZ, WALL_WRITING_POS.x, WALL_WRITING_POS.z)
      ) {
        return false;
      }
      this.wallWritingMesh.visible = true;
      this.writingRevealed = true;
      return true;
    }
    return this.level.crackClosedDoorBehind(p.x, p.z, p.fwdX, p.fwdZ) !== null;
  }

  private queueBeat(delay: number, soundId: SoundId, x: number, y: number, z: number, volume: number, pitch: number): void {
    for (let i = 0; i < this.beats.length; i++) {
      if (!this.beats[i].active) {
        const b = this.beats[i];
        b.active = true;
        b.delay = delay;
        b.soundId = soundId;
        b.x = x;
        b.y = y;
        b.z = z;
        b.volume = volume;
        b.pitch = pitch;
        return;
      }
    }
  }

  private spawnSparks(x: number, y: number, z: number): void {
    for (let i = 0; i < SPARK_COUNT; i++) {
      const i3 = i * 3;
      this.sparkPositions[i3] = x + (Math.random() - 0.5) * 0.35;
      this.sparkPositions[i3 + 1] = y - 0.08;
      this.sparkPositions[i3 + 2] = z + (Math.random() - 0.5) * 0.35;
      this.sparkVel[i3] = (Math.random() - 0.5) * 2.2;
      this.sparkVel[i3 + 1] = -0.3 - Math.random() * 1.4;
      this.sparkVel[i3 + 2] = (Math.random() - 0.5) * 2.2;
    }
    (this.sparkPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.sparkLife = 1.05;
    this.sparkPoints.visible = true;
  }

  public reset(): void {
    this.wheelchair.rotation.y = Math.PI;
    this.wheelchairShifted = false;
    this.wallWritingMesh.visible = false;
    this.writingRevealed = false;
    this.pendingShift = null;
    this.sparkLife = 0;
    this.sparkPoints.visible = false;
    for (let i = 0; i < this.beats.length; i++) this.beats[i].active = false;
  }

  public dispose(): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    if (this.wheelchair.parent) this.wheelchair.parent.remove(this.wheelchair);
    this.wheelchair.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          for (let i = 0; i < obj.material.length; i++) {
            const m = obj.material[i];
            if (!disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        } else if (obj.material && !disposedMats.has(obj.material)) {
          disposedMats.add(obj.material);
          obj.material.dispose();
        }
      }
    });
    if (this.wallWritingMesh.parent) this.wallWritingMesh.parent.remove(this.wallWritingMesh);
    if (this.sparkPoints.parent) this.sparkPoints.parent.remove(this.sparkPoints);
    this.wallWritingMesh.geometry.dispose();
    (this.wallWritingMesh.material as THREE.Material).dispose();
    this.wallWritingTex.dispose();
    this.sparkPoints.geometry.dispose();
    (this.sparkPoints.material as THREE.Material).dispose();
  }
}
