import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { CollisionGrid } from '../core/CollisionGrid';
import type { EventBus } from '../core/EventBus';
import type { GridPoint, Pathfinder } from '../core/Pathfinder';
import type { LevelBuilder } from '../world/LevelBuilder';
import {
  createEnemyAnimInput,
  updateEnemyAnimation,
  type EnemyAnimInput,
} from './EnemyAnimator';
import {
  createEnemyRig,
  type ArticulatedEnemyRig,
  type EnemySharedMaterials,
} from './EnemyRigFactory';
import {
  ENEMY_CONFIGS,
  type EnemyConfig,
  type EnemySpawnSpec,
  type EnemyState,
} from './EnemyTypes';

export interface PlayerSenseSnapshot {
  x: number;
  y: number;
  z: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
  isCrouching: boolean;
  isSprinting: boolean;
  isHidden: boolean;
  hiddenSpotted: boolean;
  holdingBreath: boolean;
  flashlightOn: boolean;
  flashlightBattery: number;
}

const COS_24_DEG = Math.cos((24 * Math.PI) / 180); // ~0.913545 tapetum lucidum eye glint cone
const GRAB_RANGE = 1.15;

const _resolvedPos = { x: 0, z: 0 };
const _flankScratch: GridPoint = { x: 0, z: 0 };
const _posVec = new THREE.Vector3();

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export class EnemyBase {
  public readonly id: string;
  public readonly zoneId: EnemySpawnSpec['zoneId'];
  public readonly climaxOnly: boolean;
  public readonly config: EnemyConfig;
  public readonly rig: ArticulatedEnemyRig;
  public readonly position = new THREE.Vector3();

  public state: EnemyState = 'patrol';
  public health: number;
  public yaw = 0;
  public climaxAwakened = false;
  public grabCooldown = 0;

  private readonly spawn: EnemySpawnSpec;
  private readonly waypoints: GridPoint[] = [];
  private readonly animInput: EnemyAnimInput;
  private waypointCount = 0;
  private waypointIdx = 0;
  private patrolIdx = 0;

  private repathTimer: number;
  private targetX: number;
  private targetZ: number;
  private alertMemory = 0;
  private stunTimer = 0;
  private attackCooldown = 0;
  private flashExposeTimer = 0;
  private bashDoorId: string | null = null;
  private bashCount = 0;
  private bashTimer = 0;
  private bashTargetHits = 2;

  private elapsed = 0;
  private animPhase = 0;
  private spasmCooldown = 3.5;
  private spasmDuration = 0;
  private spasmSeed = 1;
  private hitFlinch = 0;
  private hitFlinchDir = 1;
  private shoveStumble = 0;
  private doorPoundImpact = 0;
  private grabJawOverride = 0;
  private vocalTimer = 2.6;
  private scrapeAudioTimer = 1.2;
  private drifterBurstTimer = 2.4;
  private wasCloseLunge = false;

  // Stuck-recovery tracking (< 0.15m over 0.8s -> lateral nudge + repath)
  private stuckCheckTimer = 0;
  private stuckAnchorX = 0;
  private stuckAnchorZ = 0;
  private knockbackVx = 0;
  private knockbackVz = 0;

  constructor(
    spawn: EnemySpawnSpec,
    staggerOffset: number,
    mats: EnemySharedMaterials,
    private readonly collisionGrid: CollisionGrid,
    private readonly pathfinder: Pathfinder,
    private readonly level: LevelBuilder,
    private readonly sound: SoundEngine,
    private readonly events: EventBus
  ) {
    this.spawn = spawn;
    this.id = spawn.id;
    this.zoneId = spawn.zoneId;
    this.climaxOnly = Boolean(spawn.climaxOnly);
    this.config = ENEMY_CONFIGS[spawn.archetype];
    this.health = this.config.maxHealth;
    this.rig = createEnemyRig(spawn.id, spawn.archetype, mats);
    this.animInput = createEnemyAnimInput(spawn.archetype);
    this.repathTimer = staggerOffset;
    this.targetX = spawn.x;
    this.targetZ = spawn.z;
    this.reset();
  }

  public reset(): void {
    this.position.set(this.spawn.x, 0, this.spawn.z);
    this.health = this.config.maxHealth;
    this.state = 'patrol';
    this.climaxAwakened = !this.climaxOnly;
    this.rig.root.visible = this.climaxAwakened;
    this.patrolIdx = 0;
    this.waypointCount = 0;
    this.waypointIdx = 0;
    this.alertMemory = 0;
    this.stunTimer = 0;
    this.attackCooldown = 0;
    this.grabCooldown = 0;
    this.flashExposeTimer = 0;
    this.bashDoorId = null;
    this.bashCount = 0;
    this.knockbackVx = 0;
    this.knockbackVz = 0;
    this.hitFlinch = 0;
    this.shoveStumble = 0;
    this.doorPoundImpact = 0;
    this.grabJawOverride = 0;
    this.spasmDuration = 0;
    this.spasmCooldown = 3.0 + Math.random() * 4.0;
    this.vocalTimer = 2.0 + Math.random() * 3.5;
    this.wasCloseLunge = false;
    this.stuckCheckTimer = 0;
    this.stuckAnchorX = this.spawn.x;
    this.stuckAnchorZ = this.spawn.z;
    this.rig.root.position.copy(this.position);
    this.rig.root.rotation.y = 0;
    this.rig.pelvis.rotation.set(0, 0, 0);
    for (let i = 0; i < this.rig.hitMeshes.length; i++) {
      this.rig.hitMeshes[i].userData.enemyDead = false;
    }
  }

  public isAlive(): boolean {
    return this.state !== 'dead';
  }

  public getFaceHeight(): number {
    if (this.config.archetype === 'crawler') return 0.72;
    if (this.config.archetype === 'stalker') return 1.88;
    return 1.54;
  }

  public beginGrabHold(x: number, z: number, yaw: number): void {
    if (this.state === 'dead') return;
    this.state = 'grabbing';
    this.position.set(x, 0, z);
    this.yaw = yaw;
    this.bashDoorId = null;
    this.knockbackVx = 0;
    this.knockbackVz = 0;
    this.grabJawOverride = 0.72;
    this.rig.root.position.set(x, 0, z);
    this.rig.root.rotation.y = yaw;
    this.playArchetypeVocal(true);
  }

  public setGrabJawSnap(openRad: number): void {
    this.grabJawOverride = openRad;
  }

  public endGrabHold(stunSec: number, pushX: number, pushZ: number, cooldownSec: number): void {
    if (this.state === 'dead') return;
    this.grabCooldown = Math.max(this.grabCooldown, cooldownSec);
    this.grabJawOverride = 0;
    if (stunSec > 0) {
      this.shoveStumble = 1.0;
      this.applyStun(stunSec, 'shove', pushX, pushZ);
    } else {
      this.state = 'chase';
      this.attackCooldown = 1.6;
      this.repathTimer = 0.15;
      this.knockbackVx = pushX * 2.8;
      this.knockbackVz = pushZ * 2.8;
    }
  }

  public hearNoise(x: number, z: number, radius: number, source: string): void {
    if (this.state === 'dead' || this.state === 'stunned' || this.state === 'grabbing') return;
    const dx = x - this.position.x;
    const dz = z - this.position.z;
    const dist = Math.hypot(dx, dz);
    const walls = this.collisionGrid.countWallOcclusion(this.position.x, this.position.z, x, z);
    const effectiveRange = radius * this.config.hearingMultiplier * (walls > 0 ? 0.72 : 1.0);
    if (dist > effectiveRange) return;

    this.targetX = x;
    this.targetZ = z;
    this.alertMemory = Math.max(this.alertMemory, 6.5);

    if (this.config.archetype === 'crawler' && source === 'player_footstep' && radius >= 12) {
      this.state = 'chase';
      this.repathTimer = 0;
      return;
    }

    if (this.state === 'patrol') {
      this.state = 'investigate';
      this.repathTimer = 0;
    }
  }

  public directToPosition(x: number, z: number, aggressive: boolean): void {
    if (this.state === 'dead' || this.state === 'stunned' || this.state === 'grabbing') return;
    this.targetX = x;
    this.targetZ = z;
    this.alertMemory = Math.max(this.alertMemory, aggressive ? 10.5 : 7.0);
    if (aggressive) {
      this.state = this.config.archetype === 'stalker' ? 'flank' : 'chase';
    } else if (this.state === 'patrol') {
      this.state = 'investigate';
    }
    this.repathTimer = 0;
  }

  public applyDamage(amount: number, hitZone: 'head' | 'body', pushX: number, pushZ: number): boolean {
    if (this.state === 'dead') return false;
    const dmg = hitZone === 'head' ? amount * 2.6 : amount;
    this.health -= dmg;
    this.knockbackVx += pushX * 3.8;
    this.knockbackVz += pushZ * 3.8;
    this.hitFlinch = 1.0;
    // Cross product of enemy forward vs bullet push sets left/right flinch direction
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    this.hitFlinchDir = fx * pushZ - fz * pushX >= 0 ? 1 : -1;

    if (this.health <= 0) {
      this.health = 0;
      this.state = 'dead';
      for (let i = 0; i < this.rig.hitMeshes.length; i++) {
        this.rig.hitMeshes[i].userData.enemyDead = true;
      }
      _posVec.copy(this.position);
      this.sound.playSpatialSound(
        this.config.archetype === 'drifter' ? 'drifter_groan' : 'inhuman_groan',
        _posVec,
        { volume: 0.85, pitch: 0.68 }
      );
      this.events.emit('ENEMY_KILLED', {
        id: this.id,
        archetype: this.config.archetype,
        position: _posVec,
      });
      return true;
    }

    if (hitZone === 'head') {
      this.applyStun(1.2, 'headshot', pushX, pushZ);
    } else if (this.state === 'patrol' || this.state === 'investigate') {
      this.state = 'chase';
      this.alertMemory = 8.0;
    }
    return false;
  }

  public applyStun(
    duration: number,
    reason: 'shove' | 'flashlight' | 'headshot',
    pushX: number,
    pushZ: number
  ): void {
    if (this.state === 'dead') return;
    this.state = 'stunned';
    this.stunTimer = Math.max(this.stunTimer, duration);
    this.knockbackVx += pushX * (reason === 'shove' ? 5.8 : 2.8);
    this.knockbackVz += pushZ * (reason === 'shove' ? 5.8 : 2.8);
    if (reason === 'shove') this.shoveStumble = 1.0;
    this.bashDoorId = null;
    this.events.emit('ENEMY_STUNNED', { id: this.id, archetype: this.config.archetype, reason });

    const soundId =
      reason === 'flashlight' && this.config.archetype === 'stalker'
        ? 'stalker_screech'
        : this.config.archetype === 'drifter'
          ? 'drifter_groan'
          : 'inhuman_groan';
    this.sound.playSpatialSound(soundId, this.position, {
      volume: reason === 'flashlight' ? 0.95 : 0.85,
      pitch: reason === 'flashlight' ? 1.12 : 0.92,
      reverbSend: 0.48,
    });
  }

  public canSeePlayer(p: PlayerSenseSnapshot): boolean {
    if (this.state === 'dead') return false;
    if (p.isHidden && !p.hiddenSpotted) return false;

    const dx = p.x - this.position.x;
    const dz = p.z - this.position.z;
    const dist = Math.hypot(dx, dz);

    let detectRange = this.config.baseVisionRange;
    if (p.flashlightOn) {
      detectRange *= 2.2;
    } else if (p.isCrouching) {
      detectRange *= 0.4;
    }
    if (dist > detectRange) return false;

    const invDist = dist > 0.001 ? 1 / dist : 0;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const dot = (dx * fx + dz * fz) * invDist;
    const inCone = dot >= this.config.visionCosHalfAngle || (dist < 2.1 && !(p.isCrouching && !p.flashlightOn));
    if (!inCone) return false;

    const walls = this.collisionGrid.countWallOcclusion(this.position.x, this.position.z, p.x, p.z);
    return walls === 0;
  }

  public update(
    dt: number,
    p: PlayerSenseSnapshot,
    sepX: number,
    sepZ: number,
    onAttackPlayer: (damage: number, source: string, pos: THREE.Vector3) => void,
    onRequestGrab?: (enemy: EnemyBase) => boolean,
    onCloseCall?: () => void
  ): void {
    this.elapsed += dt;
    if (this.grabCooldown > 0) this.grabCooldown = Math.max(0, this.grabCooldown - dt);
    if (this.hitFlinch > 0) this.hitFlinch = Math.max(0, this.hitFlinch - dt * 3.8);
    if (this.shoveStumble > 0) this.shoveStumble = Math.max(0, this.shoveStumble - dt * 2.4);
    if (this.doorPoundImpact > 0) this.doorPoundImpact = Math.max(0, this.doorPoundImpact - dt * 5.2);

    // Flashlight tapetum lucidum eye glint strictly within 24 deg beam cone (0.0 -> 1.4)
    const dxToE = this.position.x - p.x;
    const dyToE = this.getFaceHeight() - p.y;
    const dzToE = this.position.z - p.z;
    const distToP = Math.hypot(dxToE, dzToE);
    const len3 = Math.hypot(dxToE, dyToE, dzToE) || 1;
    const beamDot = (dxToE * p.fwdX + dyToE * p.fwdY + dzToE * p.fwdZ) / len3;
    const hasClearLos =
      distToP < 16.0 &&
      this.collisionGrid.countWallOcclusion(p.x, p.z, this.position.x, this.position.z) === 0;
    const inBeam24 =
      p.flashlightOn &&
      p.flashlightBattery > 2 &&
      distToP < 14.0 &&
      beamDot >= COS_24_DEG &&
      hasClearLos;
    const eyeGlow =
      inBeam24 && this.state !== 'dead'
        ? Math.min(1.4, ((beamDot - COS_24_DEG) / (1 - COS_24_DEG)) * 1.4)
        : 0;

    // Schedule involuntary 0.12..0.22s damped neck/shoulder spasms (every 3..7s; faster when agitated or lit)
    if (this.spasmDuration > 0) {
      this.spasmDuration -= dt;
    } else {
      const rateMul =
        this.state === 'chase' || this.state === 'attack' || this.state === 'grabbing' || inBeam24
          ? 1.75
          : 1.0;
      this.spasmCooldown -= dt * rateMul;
      if (this.spasmCooldown <= 0) {
        this.spasmDuration = 0.12 + Math.random() * 0.1;
        this.spasmCooldown = 3.0 + Math.random() * 4.0;
        this.spasmSeed = (Math.random() < 0.5 ? -1 : 1) * (0.85 + Math.random() * 0.35);
      }
    }
    const spasmAmp = this.spasmDuration > 0 ? Math.min(1, this.spasmDuration / 0.16) : 0;

    // Independent head-lock angles toward player camera
    const toPlayerYaw = Math.atan2(p.x - this.position.x, p.z - this.position.z);
    const relHeadYaw =
      this.state === 'patrol' && !hasClearLos ? 0 : wrapAngle(toPlayerYaw - this.yaw);
    const relHeadPitch =
      this.state === 'patrol' && !hasClearLos
        ? 0
        : -Math.atan2(p.y - this.getFaceHeight(), Math.max(0.4, distToP));

    if (this.state === 'dead') {
      this.commitAnimation(dt, 0, 0, 0, 0, 0, 0.38);
      return;
    }

    // Grabbing state: position & yaw owned by GrabSystem while snapping jaws aggressively
    if (this.state === 'grabbing') {
      this.animPhase += dt * 7.2;
      this.commitAnimation(dt, 0, 0, 0, spasmAmp * 0.65, eyeGlow, this.grabJawOverride);
      return;
    }

    // Apply knockback impulse across all active states (stunned, chase, flank, etc.)
    if (Math.hypot(this.knockbackVx, this.knockbackVz) > 0.05) {
      this.moveWithCollision(this.knockbackVx * dt, this.knockbackVz * dt);
      const decay = Math.exp(-8 * dt);
      this.knockbackVx *= decay;
      this.knockbackVz *= decay;
    } else if (this.knockbackVx !== 0 || this.knockbackVz !== 0) {
      this.knockbackVx = 0;
      this.knockbackVz = 0;
    }

    if (this.attackCooldown > 0) this.attackCooldown -= dt;

    // Stalker flashlight counterplay: direct beam (>20% battery) for 0.6s stuns & screeches!
    if (
      this.config.archetype === 'stalker' &&
      this.state !== 'stunned' &&
      inBeam24 &&
      p.flashlightBattery > 20 &&
      distToP < 11.0 &&
      beamDot > 0.93
    ) {
      this.flashExposeTimer += dt;
      if (this.flashExposeTimer >= 0.6) {
        this.flashExposeTimer = 0;
        const inv = distToP > 0.01 ? 1 / distToP : 1;
        this.applyStun(2.6, 'flashlight', dxToE * inv, dzToE * inv);
      }
    } else {
      this.flashExposeTimer = Math.max(0, this.flashExposeTimer - dt * 1.4);
    }

    if (this.state === 'stunned') {
      this.stunTimer -= dt;
      if (this.stunTimer <= 0) {
        this.state = this.config.archetype === 'stalker' ? 'flank' : 'chase';
        this.repathTimer = 0;
      }
      this.commitAnimation(dt, 0, relHeadYaw * 0.35, relHeadPitch * 0.35, spasmAmp, eyeGlow, 0.44);
      return;
    }

    // Vision check
    const seesPlayer = this.canSeePlayer(p);
    if (seesPlayer) {
      const wasUnalerted = this.state === 'patrol' || this.state === 'investigate';
      this.targetX = p.x;
      this.targetZ = p.z;
      this.alertMemory = 6.5;

      if (this.config.archetype === 'stalker') {
        const playerFacingEnemy = beamDot > 0.68;
        if (!playerFacingEnemy || p.isSprinting || distToP < 3.6) {
          this.state = 'chase';
        } else if (this.state !== 'bash_door') {
          this.state = 'flank';
        }
      } else if (this.state !== 'bash_door') {
        this.state = 'chase';
      }
      if (wasUnalerted && (this.state === 'chase' || this.state === 'flank')) {
        this.events.emit('PLAYER_SPOTTED', { enemyId: this.id });
        this.playArchetypeVocal(true);
      }
    } else if (this.alertMemory > 0) {
      this.alertMemory -= dt;
      if (this.alertMemory <= 0 && (this.state === 'chase' || this.state === 'flank')) {
        this.state = 'investigate';
      }
    }

    // Closed door pounding behavior synced to doorPoundImpact animation slam
    if (this.state === 'bash_door' && this.bashDoorId) {
      this.animPhase += dt * 5.0;
      this.bashTimer -= dt;
      if (this.bashTimer <= 0) {
        this.bashCount++;
        this.doorPoundImpact = 1.0;
        const breakOpen = this.bashCount >= this.bashTargetHits;
        const ok = this.level.bashDoor(this.bashDoorId, breakOpen);
        if (!ok || breakOpen) {
          this.bashDoorId = null;
          this.state = this.alertMemory > 0 ? 'chase' : 'investigate';
          this.repathTimer = 0;
        } else {
          this.bashTimer = 0.68;
        }
      }
      this.commitAnimation(dt, 0, relHeadYaw * 0.4, relHeadPitch * 0.4, spasmAmp, eyeGlow, 0.48);
      return;
    }

    // Close-quarters grab attempt (<= 1.15m) OR fallback melee swipe + close-call lunge miss detection
    const hunting = this.state === 'chase' || this.state === 'flank';
    if (hunting && (!p.isHidden || p.hiddenSpotted) && hasClearLos) {
      if (distToP <= GRAB_RANGE && this.grabCooldown <= 0 && onRequestGrab) {
        if (onRequestGrab(this)) {
          this.wasCloseLunge = false;
          this.commitAnimation(dt, 0, 0, 0, spasmAmp, eyeGlow, 0.72);
          return;
        }
      }

      if (distToP <= this.config.attackRange) {
        this.wasCloseLunge = true;
        this.faceDirection(p.x - this.position.x, p.z - this.position.z, dt);
        if (this.attackCooldown <= 0) {
          this.attackCooldown = this.config.attackCooldown;
          this.animPhase += 1.2;
          this.playArchetypeVocal(true);
          onAttackPlayer(this.config.attackDamage, this.config.label, this.position);
        }
        this.commitAnimation(dt, 0.25, relHeadYaw, relHeadPitch, spasmAmp, eyeGlow, 0.62);
        return;
      } else if (this.wasCloseLunge && distToP > 1.55 && distToP < 2.9 && p.isSprinting) {
        // Player narrowly bolted away from a lunge (< 1.5m) -> close-call adrenaline spike!
        this.wasCloseLunge = false;
        onCloseCall?.();
      } else if (distToP > 3.0) {
        this.wasCloseLunge = false;
      }
    }

    // Throttled A* pathfinding (max once every 0.35s)
    this.repathTimer -= dt;
    if (this.repathTimer <= 0) {
      this.repathTimer = 0.35;
      this.computePath(p);
    }

    // Follow waypoints with separation steering
    let moveSpeed = this.config.patrolSpeed;
    if (this.state === 'chase' || this.state === 'flank') {
      moveSpeed = this.config.chaseSpeed;
      if (this.config.archetype === 'drifter') {
        this.drifterBurstTimer -= dt;
        if (this.drifterBurstTimer <= 0) this.drifterBurstTimer = 2.2 + Math.random() * 1.4;
        if (this.drifterBurstTimer < 0.65) moveSpeed *= 1.38;
      }
    } else if (this.state === 'investigate') {
      moveSpeed = this.config.patrolSpeed * 1.35;
    }

    let movedSpeed = 0;
    if (this.waypointIdx < this.waypointCount) {
      const wp = this.waypoints[this.waypointIdx];
      const wx = wp.x - this.position.x;
      const wz = wp.z - this.position.z;
      const wDist = Math.hypot(wx, wz);

      if (wDist < 0.45) {
        this.waypointIdx++;
        if (this.waypointIdx >= this.waypointCount) {
          if (this.state === 'patrol') {
            this.patrolIdx = (this.patrolIdx + 1) % this.spawn.patrolPoints.length;
            this.repathTimer = 0.1;
          } else if (this.state === 'investigate') {
            this.state = 'patrol';
          }
        }
      } else {
        if (this.state === 'chase' || this.state === 'flank' || this.state === 'investigate') {
          const blockingDoor = this.level.getClosedDoorNear(
            this.position.x + (wx / wDist) * 0.75,
            this.position.z + (wz / wDist) * 0.75,
            0.95
          );
          if (blockingDoor) {
            this.state = 'bash_door';
            this.bashDoorId = blockingDoor.id;
            this.bashCount = 0;
            this.bashTargetHits = 2 + (Math.random() < 0.5 ? 1 : 0);
            this.bashTimer = 0.25;
            this.faceDirection(blockingDoor.x - this.position.x, blockingDoor.z - this.position.z, 0.25);
            return;
          }
        }

        const dirX = wx / wDist + sepX * 0.65;
        const dirZ = wz / wDist + sepZ * 0.65;
        const dLen = Math.hypot(dirX, dirZ) || 1;
        const nx = dirX / dLen;
        const nz = dirZ / dLen;
        this.moveWithCollision(nx * moveSpeed * dt, nz * moveSpeed * dt);
        this.faceDirection(nx, nz, dt);
        movedSpeed = moveSpeed;

        this.stuckCheckTimer += dt;
        if (this.stuckCheckTimer >= 0.8) {
          const moved = Math.hypot(this.position.x - this.stuckAnchorX, this.position.z - this.stuckAnchorZ);
          if (moved < 0.15) {
            this.moveWithCollision(-nz * 0.35, nx * 0.35);
            this.repathTimer = 0;
          }
          this.stuckCheckTimer = 0;
          this.stuckAnchorX = this.position.x;
          this.stuckAnchorZ = this.position.z;
        }
      }
    }

    // Archetype 3D procedural horror vocalizations & movement cues
    if (distToP < 18.0) {
      this.vocalTimer -= dt * (hunting ? 1.55 : 0.85);
      if (this.vocalTimer <= 0) {
        this.vocalTimer = hunting ? 2.4 + Math.random() * 2.2 : 4.8 + Math.random() * 4.4;
        this.playArchetypeVocal(hunting);
      }

      if (this.config.archetype === 'crawler' && movedSpeed > 0.2) {
        this.scrapeAudioTimer -= dt;
        if (this.scrapeAudioTimer <= 0) {
          this.scrapeAudioTimer = this.state === 'chase' ? 0.68 : 1.45;
          this.sound.playSpatialSound('crawler_slap', this.position, {
            volume: this.state === 'chase' ? 0.78 : 0.58,
            pitch: 0.9 + Math.random() * 0.2,
            reverbSend: 0.45,
          });
        }
      }
    }

    const speedNorm = Math.min(1.4, movedSpeed / this.config.patrolSpeed);
    this.animPhase += dt * (movedSpeed > 0.1 ? 3.8 + speedNorm * 2.6 : 1.2);
    const jawTarget = hunting ? 0.48 : this.state === 'investigate' ? 0.24 : 0.12;
    this.commitAnimation(dt, speedNorm, relHeadYaw, relHeadPitch, spasmAmp, eyeGlow, jawTarget);
  }

  private playArchetypeVocal(aggressive: boolean): void {
    const pitch = (aggressive ? 1.04 : 0.92) + (Math.random() - 0.5) * 0.14;
    const vol = aggressive ? 0.82 : 0.56;
    if (this.config.archetype === 'drifter') {
      this.sound.playSpatialSound('drifter_groan', this.position, { volume: vol, pitch, reverbSend: 0.48 });
    } else if (this.config.archetype === 'crawler') {
      this.sound.playSpatialSound('crawler_slap', this.position, { volume: vol * 0.9, pitch, reverbSend: 0.44 });
    } else if (this.config.archetype === 'stalker') {
      this.sound.playSpatialSound('stalker_click', this.position, { volume: vol, pitch, reverbSend: 0.52 });
    }
  }

  private commitAnimation(
    dt: number,
    speedNorm: number,
    targetHeadYaw: number,
    targetHeadPitch: number,
    spasmAmp: number,
    eyeGlow: number,
    jawOpenTarget: number
  ): void {
    const inp = this.animInput;
    inp.state = this.state;
    inp.phase = this.animPhase;
    inp.speedNorm = speedNorm;
    inp.dt = dt;
    inp.elapsed = this.elapsed;
    inp.targetHeadYaw = targetHeadYaw;
    inp.targetHeadPitch = targetHeadPitch;
    inp.spasmAmp = spasmAmp;
    inp.spasmSeed = this.spasmSeed;
    inp.hitFlinch = this.hitFlinch;
    inp.hitFlinchDir = this.hitFlinchDir;
    inp.shoveStumble = this.shoveStumble;
    inp.jawOpenTarget = jawOpenTarget;
    inp.eyeGlow = eyeGlow;
    inp.doorPoundImpact = this.doorPoundImpact;
    inp.peripheralJitter = 0;
    updateEnemyAnimation(this.rig, inp);
  }

  private computePath(p: PlayerSenseSnapshot): void {
    let gx = this.targetX;
    let gz = this.targetZ;

    if (this.state === 'patrol') {
      const pt = this.spawn.patrolPoints[this.patrolIdx % this.spawn.patrolPoints.length];
      gx = pt.x;
      gz = pt.z;
    } else if (this.state === 'flank') {
      if (this.pathfinder.findFlankTarget(p.x, p.z, p.fwdX, p.fwdZ, _flankScratch)) {
        gx = _flankScratch.x;
        gz = _flankScratch.z;
      } else {
        gx = p.x;
        gz = p.z;
      }
    }

    this.waypointCount = this.pathfinder.findPath(
      this.position.x,
      this.position.z,
      gx,
      gz,
      this.waypoints,
      250
    );
    this.waypointIdx = 0;
  }

  private moveWithCollision(dx: number, dz: number): void {
    this.collisionGrid.resolveCircle(
      this.position.x + dx,
      this.position.z + dz,
      this.config.radius,
      _resolvedPos
    );
    this.position.x = _resolvedPos.x;
    this.position.z = _resolvedPos.z;
    this.rig.root.position.set(this.position.x, 0, this.position.z);
  }

  private faceDirection(dx: number, dz: number, dt: number): void {
    const targetYaw = Math.atan2(dx, dz);
    const diff = wrapAngle(targetYaw - this.yaw);
    this.yaw += diff * Math.min(1, dt * 8.5);
    this.rig.root.rotation.y = this.yaw;
  }
}
