import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { CollisionGrid } from '../core/CollisionGrid';
import type { EventBus } from '../core/EventBus';
import { Pathfinder } from '../core/Pathfinder';
import type { VhsEffect } from '../horror/VhsEffect';
import type { LevelBuilder } from '../world/LevelBuilder';
import { getZoneForPos } from '../world/MapData';
import { EnemyBase, type PlayerSenseSnapshot } from './EnemyBase';
import { createEnemyAnimInput, updateEnemyAnimation } from './EnemyAnimator';
import {
  createEnemyRig,
  createEnemySharedMaterials,
  type ArticulatedEnemyRig,
  type EnemySharedMaterials,
} from './EnemyRigFactory';
import { HOSPITAL_ENEMY_SPAWNS, WATCHER_SPAWN_ANCHORS } from './EnemyTypes';

const _enemyHitVec = new THREE.Vector3();
const _damageHitScratch = { killed: false, position: _enemyHitVec };

/**
 * Coordinates all articulated enemies, throttled staggered A* pathing,
 * local separation, hearing alerts, danger-level heartbeat feed, and The Watcher anomaly.
 */
export class EnemyManager {
  public readonly enemies: EnemyBase[] = [];
  public readonly hitMeshes: THREE.Object3D[] = [];

  private readonly mats: EnemySharedMaterials;
  private readonly pathfinder: Pathfinder;
  private readonly enemyById = new Map<string, EnemyBase>();
  private readonly unsubs: Array<() => void> = [];

  // The Watcher (non-combat corridor anomaly)
  private readonly watcherRig: ArticulatedEnemyRig;
  private readonly watcherAnimInput = createEnemyAnimInput('watcher');
  private watcherElapsed = 0;
  private watcherActive = false;
  private watcherX = 24.4;
  private watcherZ = 12.0;
  private watcherCooldown = 52.0;
  private watcherStareTimer = 0;
  private watcherLifetime = 0;
  private lastDangerLevel = 0;
  private readonly watcherCandidateIdx: number[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly collisionGrid: CollisionGrid,
    private readonly level: LevelBuilder,
    private readonly sound: SoundEngine,
    private readonly vhs: VhsEffect,
    private readonly events: EventBus,
    maxAnisotropy = 4,
    prebakedMats?: EnemySharedMaterials
  ) {
    this.mats = prebakedMats ?? createEnemySharedMaterials(maxAnisotropy);
    this.pathfinder = new Pathfinder(collisionGrid, (gx, gz) => level.getDoorCellCost(gx, gz));

    // Spawn 5-zone hospital threats (strictly culled by active + adjacent zones!)
    for (let i = 0; i < HOSPITAL_ENEMY_SPAWNS.length; i++) {
      const spec = HOSPITAL_ENEMY_SPAWNS[i];
      const stagger = (i / Math.max(1, HOSPITAL_ENEMY_SPAWNS.length)) * 0.35;
      const enemy = new EnemyBase(
        spec,
        stagger,
        this.mats,
        collisionGrid,
        this.pathfinder,
        level,
        sound,
        events
      );
      this.enemies.push(enemy);
      this.enemyById.set(enemy.id, enemy);
      this.scene.add(enemy.rig.root);
      for (let m = 0; m < enemy.rig.hitMeshes.length; m++) {
        this.hitMeshes.push(enemy.rig.hitMeshes[m]);
      }
    }

    // Build The Watcher non-combat anomaly rig
    this.watcherRig = createEnemyRig('watcher_anomaly', 'watcher', this.mats);
    this.watcherRig.root.visible = false;
    this.scene.add(this.watcherRig.root);

    this.unsubs.push(
      this.events.on('NOISE_EMITTED', (n) => {
        const visZones = this.level.getVisibleZoneIds();
        for (let i = 0; i < this.enemies.length; i++) {
          const e = this.enemies[i];
          if (!e.climaxAwakened || !visZones.has(e.zoneId)) continue;
          e.hearNoise(n.position.x, n.position.z, n.radius, n.source);
        }
      }),
      this.events.on('DOOR_BASHED', (e) => {
        this.sound.playSpatialSound('door_slam', e.position, {
          volume: e.brokenOpen ? 1.0 : 0.88,
          reverbSend: 0.58,
        });
      })
    );
  }

  public getEnemyById(id: string): EnemyBase | undefined {
    return this.enemyById.get(id);
  }

  public hasLineOfSightToPlayer(p: PlayerSenseSnapshot): boolean {
    const visZones = this.level.getVisibleZoneIds();
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.isAlive() || !e.climaxAwakened || !visZones.has(e.zoneId)) continue;
      if (e.canSeePlayer(p)) return true;
    }
    return false;
  }

  public getActiveDangerLevel(): number {
    return this.lastDangerLevel;
  }

  public isWatcherActive(): boolean {
    return this.watcherActive;
  }

  public getEnemyTelemetry(): Array<{ id: string; archetype: string; state: string; alive: boolean }> {
    const list: Array<{ id: string; archetype: string; state: string; alive: boolean }> = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      list.push({
        id: e.id,
        archetype: e.config.archetype,
        state: e.state,
        alive: e.isAlive(),
      });
    }
    if (this.watcherActive) {
      list.push({ id: 'watcher_anomaly', archetype: 'watcher', state: 'observing', alive: true });
    }
    return list;
  }

  /**
   * Spawns The Watcher at a valid corridor node 10-18m ahead of the player (or fallback
   * valid anchor >= 7.5m ahead if player is inside a smaller room) with clear LOS.
   */
  public spawnWatcherAhead(px: number, pz: number, fwdX: number, fwdZ: number): boolean {
    let bestAnchor: { x: number; z: number } | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < WATCHER_SPAWN_ANCHORS.length; i++) {
      const a = WATCHER_SPAWN_ANCHORS[i];
      const dx = a.x - px;
      const dz = a.z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist < 8.0 || dist > 19.5) continue;
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dot < 0.25) continue;
      const walls = this.collisionGrid.countWallOcclusion(px, pz, a.x, a.z);
      if (walls > 0) continue;
      // Prefer nodes right in the 10-18m corridor sweet spot
      const distBonus = dist >= 10 && dist <= 18 ? 2.0 : 0.5;
      const score = dot * 3.0 + distBonus;
      if (score > bestScore) {
        bestScore = score;
        bestAnchor = a;
      }
    }

    // Fallback: pick any anchor >= 9m away in front hemisphere even if behind a corner
    if (!bestAnchor) {
      for (let i = 0; i < WATCHER_SPAWN_ANCHORS.length; i++) {
        const a = WATCHER_SPAWN_ANCHORS[i];
        const dx = a.x - px;
        const dz = a.z - pz;
        const dist = Math.hypot(dx, dz);
        if (dist < 8.5) continue;
        const dot = (dx * fwdX + dz * fwdZ) / dist;
        if (dot > bestScore) {
          bestScore = dot;
          bestAnchor = a;
        }
      }
    }

    if (!bestAnchor) return false;
    this.watcherX = bestAnchor.x;
    this.watcherZ = bestAnchor.z;
    this.watcherRig.root.position.set(bestAnchor.x, 0, bestAnchor.z);
    this.watcherRig.root.rotation.y = Math.atan2(px - bestAnchor.x, pz - bestAnchor.z);
    this.watcherRig.root.visible = true;
    this.watcherActive = true;
    this.watcherStareTimer = 0;
    this.watcherLifetime = 16.0;
    this.watcherCooldown = 48.0;
    this.vhs.triggerInterference(0.32, 340);
    return true;
  }

  public triggerFirstCorridorWatcher(px: number, pz: number): void {
    this.watcherX = 24.4;
    this.watcherZ = 12.0;
    this.watcherRig.root.position.set(this.watcherX, 0, this.watcherZ);
    this.watcherRig.root.rotation.y = Math.atan2(px - this.watcherX, pz - this.watcherZ);
    this.watcherRig.root.visible = true;
    this.watcherActive = true;
    this.watcherStareTimer = 0;
    this.watcherLifetime = 14.0;
    this.watcherCooldown = 55.0;
    this.vhs.triggerInterference(0.35, 380);
  }

  public activateClimaxWave(targetX: number, targetZ: number): void {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.climaxOnly) continue;
      e.climaxAwakened = true;
      e.rig.root.visible = true;
      e.directToPosition(targetX, targetZ, true);
    }
  }

  public directThreatNearPlayer(
    px: number,
    pz: number,
    fwdX: number,
    fwdZ: number,
    aggressive: boolean
  ): string | null {
    const visZones = this.level.getVisibleZoneIds();
    let chosen: EnemyBase | null = null;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.climaxAwakened || !visZones.has(e.zoneId) || !e.isAlive() || e.state === 'stunned') continue;
      if (e.config.archetype === 'stalker') {
        chosen = e;
        break;
      }
      if (!chosen && e.config.archetype === 'drifter') {
        chosen = e;
      }
    }
    if (!chosen) return null;

    let tx = px;
    let tz = pz;
    if (aggressive) {
      const candX = px + fwdX * 3.5;
      const candZ = pz + fwdZ * 3.5;
      const gx = Math.floor(candX / this.collisionGrid.cellSize);
      const gz = Math.floor(candZ / this.collisionGrid.cellSize);
      if (!this.collisionGrid.isWallCell(gx, gz)) {
        tx = candX;
        tz = candZ;
      }
    }
    chosen.directToPosition(tx, tz, aggressive);
    return chosen.config.label;
  }

  /**
   * Emergency melee shove: shoves any enemy within 1.8m in the player's front cone
   * backward with 1.4s stagger. Returns number of enemies shoved.
   */
  public shoveEnemiesInFront(px: number, pz: number, fwdX: number, fwdZ: number): number {
    const visZones = this.level.getVisibleZoneIds();
    let hitCount = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.isAlive() || !e.climaxAwakened || !visZones.has(e.zoneId)) continue;
      const dx = e.position.x - px;
      const dz = e.position.z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist > 1.85 || dist < 0.01) continue;
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dot < 0.25) continue;
      e.applyStun(1.4, 'shove', dx / dist, dz / dist);
      hitCount++;
    }
    return hitCount;
  }

  /**
   * Locker-exit grace push: gently nudges and mini-staggers any alive visible enemy
   * standing directly on top of a hiding spot's exit position so it can't insta-trap the player.
   */
  public repelEnemiesNear(x: number, z: number, radius = 1.2, stunSec = 0.6): void {
    const visZones = this.level.getVisibleZoneIds();
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.isAlive() || !e.climaxAwakened || !visZones.has(e.zoneId)) continue;
      const dx = e.position.x - x;
      const dz = e.position.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist > radius) continue;
      const dirX = dist > 0.01 ? dx / dist : 1;
      const dirZ = dist > 0.01 ? dz / dist : 0;
      e.applyStun(stunSec, 'shove', dirX, dirZ);
    }
  }

  public damageEnemyHit(
    enemyId: string,
    hitZone: 'head' | 'body',
    baseDamage: number,
    dirX: number,
    dirZ: number
  ): { readonly killed: boolean; readonly position: THREE.Vector3 } | null {
    const e = this.enemyById.get(enemyId);
    if (!e || !e.isAlive()) return null;
    const killed = e.applyDamage(baseDamage, hitZone, dirX, dirZ);
    _enemyHitVec.copy(e.position);
    _damageHitScratch.killed = killed;
    return _damageHitScratch;
  }

  public update(
    dt: number,
    p: PlayerSenseSnapshot,
    onAttackPlayer: (damage: number, source: string, pos: THREE.Vector3) => void,
    onRequestGrab?: (enemy: EnemyBase) => boolean,
    onCloseCall?: () => void
  ): void {
    const visZones = this.level.getVisibleZoneIds();
    let maxDanger = 0;

    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      const active = a.climaxAwakened && visZones.has(a.zoneId);
      if (a.rig.root.visible !== active) {
        a.rig.root.visible = active;
      }
      if (!active) continue;

      let sepX = 0;
      let sepZ = 0;

      if (a.isAlive() && a.state !== 'grabbing') {
        for (let j = 0; j < this.enemies.length; j++) {
          if (i === j) continue;
          const b = this.enemies[j];
          if (!b.climaxAwakened || !visZones.has(b.zoneId) || !b.isAlive()) continue;
          const dx = a.position.x - b.position.x;
          const dz = a.position.z - b.position.z;
          const dSq = dx * dx + dz * dz;
          if (dSq > 0.0001 && dSq < 1.35 * 1.35) {
            const d = Math.sqrt(dSq);
            const push = (1.35 - d) / 1.35;
            sepX += (dx / d) * push;
            sepZ += (dz / d) * push;
          }
        }
      }

      a.update(dt, p, sepX, sepZ, onAttackPlayer, onRequestGrab, onCloseCall);

      if (a.isAlive()) {
        const dist = Math.hypot(a.position.x - p.x, a.position.z - p.z);
        if (
          a.state === 'chase' ||
          a.state === 'flank' ||
          a.state === 'bash_door' ||
          a.state === 'attack' ||
          a.state === 'grabbing'
        ) {
          const d = a.state === 'grabbing' ? 1.0 : Math.max(0.35, Math.min(1.0, 1.0 - dist / 14));
          if (d > maxDanger) maxDanger = d;
        } else if (dist < 6.5) {
          const d = Math.max(0, (6.5 - dist) / 10);
          if (d > maxDanger) maxDanger = d;
        }
      }
    }

    this.updateWatcher(dt, p);
    this.lastDangerLevel = maxDanger;
    this.sound.setDangerLevel(maxDanger);
  }

  public isAnyEnemyChasing(): boolean {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.isAlive() || !e.climaxAwakened) continue;
      if (
        e.state === 'chase' ||
        e.state === 'flank' ||
        e.state === 'attack' ||
        e.state === 'bash_door' ||
        e.state === 'grabbing'
      ) {
        return true;
      }
    }
    return false;
  }

  private updateWatcher(dt: number, p: PlayerSenseSnapshot): void {
    if (!this.watcherActive) {
      this.watcherCooldown -= dt;
      if (this.watcherCooldown <= 0) {
        // Pick a corridor anchor inside active/adjacent zones within 9..22m (zero allocations)
        const visZones = this.level.getVisibleZoneIds();
        this.watcherCandidateIdx.length = 0;
        for (let i = 0; i < WATCHER_SPAWN_ANCHORS.length; i++) {
          const a = WATCHER_SPAWN_ANCHORS[i];
          if (!visZones.has(getZoneForPos(a.z).id)) continue;
          const dist = Math.hypot(a.x - p.x, a.z - p.z);
          if (dist >= 9.0 && dist <= 22.0) {
            this.watcherCandidateIdx.push(i);
          }
        }
        if (this.watcherCandidateIdx.length > 0) {
          const chosen =
            this.watcherCandidateIdx[Math.floor(Math.random() * this.watcherCandidateIdx.length)];
          const a = WATCHER_SPAWN_ANCHORS[chosen];
          this.watcherX = a.x;
          this.watcherZ = a.z;
          this.watcherRig.root.position.set(a.x, 0, a.z);
          this.watcherRig.root.rotation.y = Math.atan2(p.x - a.x, p.z - a.z);
          this.watcherRig.root.visible = true;
          this.watcherActive = true;
          this.watcherStareTimer = 0;
          this.watcherLifetime = 18.0;
        } else {
          this.watcherCooldown = 5.0;
        }
      }
      return;
    }

    this.watcherLifetime -= dt;
    this.watcherRig.root.rotation.y = Math.atan2(p.x - this.watcherX, p.z - this.watcherZ);

    const dx = this.watcherX - p.x;
    const dz = this.watcherZ - p.z;
    const dist = Math.hypot(dx, dz);
    const inv = dist > 0.001 ? 1 / dist : 0;
    const viewDot = (dx * p.fwdX + dz * p.fwdZ) * inv;
    const clearLos = this.collisionGrid.countWallOcclusion(p.x, p.z, this.watcherX, this.watcherZ) === 0;

    this.watcherElapsed += dt;
    const wInp = this.watcherAnimInput;
    wInp.dt = dt;
    wInp.elapsed = this.watcherElapsed;
    wInp.spasmAmp = Math.abs(Math.sin(this.watcherLifetime * 11)) * 0.25;
    wInp.eyeGlow = clearLos ? (p.flashlightOn && viewDot > 0.88 ? 1.1 : 0.45) : 0;
    // Subtle ±0.008m peripheral micro-jitter when player isn't staring dead-center at The Watcher
    wInp.peripheralJitter = clearLos && viewDot < 0.86 ? 1.0 : 0.2;
    updateEnemyAnimation(this.watcherRig, wInp);

    if (clearLos && viewDot > 0.72) {
      // Spike VHS interference while Watcher is in player's view
      this.vhs.triggerInterference(Math.min(0.68, 0.26 + (1 - Math.min(dist, 18) / 18) * 0.4), 240);
      if (viewDot > 0.93) {
        this.watcherStareTimer += dt;
      }
    } else {
      this.watcherStareTimer = Math.max(0, this.watcherStareTimer - dt * 0.8);
    }

    // Instantly vanish in a static flicker if stared at > 0.4s OR approached within 6m
    if (this.watcherStareTimer >= 0.4 || dist <= 6.0 || this.watcherLifetime <= 0) {
      this.watcherActive = false;
      this.watcherRig.root.visible = false;
      this.watcherCooldown = 46 + Math.random() * 18;
      if (this.watcherStareTimer >= 0.4 || dist <= 6.0) {
        this.events.emit('VHS_INTERFERENCE', { strength: 0.88, durationMs: 420 });
      }
    }
  }

  public resetAll(): void {
    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].reset();
    }
    this.watcherActive = false;
    this.watcherRig.root.visible = false;
    this.watcherCooldown = 52.0;
    this.watcherStareTimer = 0;
    this.lastDangerLevel = 0;
    this.sound.setDangerLevel(0);
  }

  public dispose(): void {
    for (let i = 0; i < this.unsubs.length; i++) this.unsubs[i]();
    this.unsubs.length = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const rig = this.enemies[i].rig;
      if (rig.root.parent) rig.root.parent.remove(rig.root);
      rig.eyeMat.dispose();
    }
    if (this.watcherRig.root.parent) this.watcherRig.root.parent.remove(this.watcherRig.root);
    this.watcherRig.eyeMat.dispose();
    // Single clean disposal of all cached archetype BufferGeometries, PBR textures, and shared materials
    this.mats.dispose();
  }
}
