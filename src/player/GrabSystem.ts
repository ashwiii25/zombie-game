import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { CollisionGrid } from '../core/CollisionGrid';
import type { EventBus } from '../core/EventBus';
import type { InputManager } from '../core/InputManager';
import type { EnemyBase } from '../entities/EnemyBase';
import type { VhsEffect } from '../horror/VhsEffect';
import type { HidingSpotSystem } from '../world/HidingSpot';
import type { CombatSystem } from './CombatSystem';
import type { PlayerController } from './PlayerController';

const GRAB_DURATION = 2.1;
const GRAB_IMMUNITY = 5.5;
const TAPS_TO_BREAK = 4;
const FRAME_DIST = 0.62;
const LETHAL_CUT_SEC = 0.35;
const SHOVE_STAMINA_COST = 15;
const ESCAPE_SCUFF_DAMAGE = 12;
const FAIL_BITE_DAMAGE = 42;

const FRAME_ANGLES: readonly number[] = [
  0,
  Math.PI / 6,
  -Math.PI / 6,
  Math.PI / 3,
  -Math.PI / 3,
  Math.PI / 2,
  -Math.PI / 2,
  (2 * Math.PI) / 3,
  -(2 * Math.PI) / 3,
  Math.PI,
];

const _resolvedEnemy = { x: 0, z: 0 };

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Visceral close-quarters grab & struggle system:
 * - Wall-checked safe enemy framing (0.62m in front of player without ever shoving into geometry)
 * - Spotted locker rip-out transition
 * - Camera yaw/pitch wrestle toward snapping jaws + crimson arterial vignette + VHS tear (0.65)
 * - Dual interactive escape: instant [SHOVE] break-free (>= 15 stamina) OR 4 rapid [INTERACT] taps
 * - 5.5s grab immunity post-escape/bite, 1.4s adrenaline sprint burst on escape, 0.35s static-tear lethal bite cut
 * - Zero per-frame heap allocations & guaranteed clean abort on pause/death/reload/title
 */
export class GrabSystem {
  private activeEnemy: EnemyBase | null = null;
  private grabElapsed = 0;
  private taps = 0;
  private immunityTimer = 0;
  private pendingDeathTimer = 0;
  private pendingDeathCause = '';
  private frameDirX = 0;
  private frameDirZ = 1;
  private targetCamYaw = 0;
  private targetCamPitch = 0;
  private lastHudBroadcast = -1;

  private readonly grabPayload = {
    active: false,
    progress: 0,
    timeLeftNorm: 1,
    canShove: false,
    enemyLabel: '',
    outcome: undefined as 'escaped' | 'bitten' | undefined,
  };

  constructor(
    private readonly collisionGrid: CollisionGrid,
    private readonly events: EventBus
  ) {}

  public get isGrabbed(): boolean {
    return this.activeEnemy !== null || this.pendingDeathTimer > 0;
  }

  public get isImmune(): boolean {
    return this.immunityTimer > 0;
  }

  public tryStartGrab(
    enemy: EnemyBase,
    player: PlayerController,
    hiding: HidingSpotSystem,
    sound: SoundEngine,
    vhs: VhsEffect
  ): boolean {
    if (this.activeEnemy || this.pendingDeathTimer > 0 || this.immunityTimer > 0) return false;
    if (!enemy.isAlive() || player.health <= 0) return false;

    // If player hid while spotted, enemy violently rips open the locker/spot first
    if (hiding.isHidden) {
      if (!hiding.spottedEntering) return false;
      player.forceExitHidingForGrab();
      sound.playLocalSound('door_slam', { volume: 0.95, pitch: 0.88, reverbSend: 0.35 });
    }

    const px = player.position.x;
    const pz = player.position.z;
    let baseAngle = Math.atan2(enemy.position.x - px, enemy.position.z - pz);
    if (!Number.isFinite(baseAngle)) baseAngle = Math.atan2(-Math.sin(player.yaw), -Math.cos(player.yaw));

    // Find unobstructed safe framing point 0.62m from player using full enemy radius
    let chosenX = enemy.position.x;
    let chosenZ = enemy.position.z;
    let chosenDirX = Math.sin(baseAngle);
    let chosenDirZ = Math.cos(baseAngle);
    let bestScore = -1;
    const enemyRadius = enemy.config.radius;

    for (let i = 0; i < FRAME_ANGLES.length; i++) {
      const ang = baseAngle + FRAME_ANGLES[i];
      const dx = Math.sin(ang);
      const dz = Math.cos(ang);
      const candX = px + dx * FRAME_DIST;
      const candZ = pz + dz * FRAME_DIST;
      if (this.collisionGrid.countWallOcclusion(px, pz, candX, candZ) > 0) continue;

      this.collisionGrid.resolveCircle(candX, candZ, enemyRadius, _resolvedEnemy);
      // Re-verify unobstructed LOS AFTER collision sliding so corners never tuck enemy behind a wall lip
      if (this.collisionGrid.countWallOcclusion(px, pz, _resolvedEnemy.x, _resolvedEnemy.z) > 0) continue;

      const actualDist = Math.hypot(_resolvedEnemy.x - px, _resolvedEnemy.z - pz);
      const err = Math.abs(actualDist - FRAME_DIST);
      const score = 10 - err * 12 - i * 0.35;
      if (score > bestScore && actualDist >= 0.48) {
        bestScore = score;
        chosenX = _resolvedEnemy.x;
        chosenZ = _resolvedEnemy.z;
        const inv = 1 / actualDist;
        chosenDirX = (_resolvedEnemy.x - px) * inv;
        chosenDirZ = (_resolvedEnemy.z - pz) * inv;
        if (err < 0.06 && i === 0) break;
      }
    }

    // Safe unobstructed fallback along player-to-enemy vector (>= 0.54m) if all 10 angles failed
    if (bestScore < 0) {
      const curDist = Math.hypot(enemy.position.x - px, enemy.position.z - pz);
      const fbDist = Math.max(0.54, Math.min(curDist, 0.92));
      const fbX = px + Math.sin(baseAngle) * fbDist;
      const fbZ = pz + Math.cos(baseAngle) * fbDist;
      this.collisionGrid.resolveCircle(fbX, fbZ, enemyRadius, _resolvedEnemy);
      const fbActual = Math.hypot(_resolvedEnemy.x - px, _resolvedEnemy.z - pz);
      if (
        fbActual >= 0.44 &&
        this.collisionGrid.countWallOcclusion(px, pz, _resolvedEnemy.x, _resolvedEnemy.z) === 0
      ) {
        chosenX = _resolvedEnemy.x;
        chosenZ = _resolvedEnemy.z;
        const inv = 1 / fbActual;
        chosenDirX = (_resolvedEnemy.x - px) * inv;
        chosenDirZ = (_resolvedEnemy.z - pz) * inv;
      } else {
        this.collisionGrid.resolveCircle(enemy.position.x, enemy.position.z, enemyRadius, _resolvedEnemy);
        if (this.collisionGrid.countWallOcclusion(px, pz, _resolvedEnemy.x, _resolvedEnemy.z) > 0) {
          return false;
        }
        chosenX = _resolvedEnemy.x;
        chosenZ = _resolvedEnemy.z;
        const d = Math.max(0.44, Math.hypot(chosenX - px, chosenZ - pz));
        chosenDirX = (chosenX - px) / d;
        chosenDirZ = (chosenZ - pz) / d;
      }
    }

    this.activeEnemy = enemy;
    this.grabElapsed = 0;
    this.taps = 0;
    this.frameDirX = chosenDirX;
    this.frameDirZ = chosenDirZ;
    this.lastHudBroadcast = -1;

    // Face enemy straight into camera
    const enemyYaw = Math.atan2(-chosenDirX, -chosenDirZ);
    enemy.beginGrabHold(chosenX, chosenZ, enemyYaw);

    // Camera target yaw/pitch looking straight into enemy's snapping jaws
    this.targetCamYaw = Math.atan2(-chosenDirX, -chosenDirZ);
    const camY = player.getCurrentEyeHeight();
    const faceY = enemy.getFaceHeight();
    const horiz = Math.max(0.42, Math.hypot(chosenX - px, chosenZ - pz));
    this.targetCamPitch = THREE.MathUtils.clamp(Math.atan2(faceY - camY, horiz), -0.82, 0.55);

    vhs.triggerInterference(0.65, 450);
    vhs.triggerDamagePulse(0.62);
    player.triggerMicroShake(0.32);
    sound.playLocalSound('stinger_impact', { volume: 0.72, pitch: 1.08, reverbSend: 0.25 });

    this.emitGrabState(true, 0, 1, player.stamina >= SHOVE_STAMINA_COST, enemy.config.label);
    return true;
  }

  /**
   * Advances grab struggle, camera wrestle, and lethal bite static-tear cut.
   * Returns true while the player is locked in a grab/cut so PlayerController suppresses locomotion.
   */
  public update(
    dt: number,
    input: InputManager,
    player: PlayerController,
    vhs: VhsEffect,
    sound: SoundEngine,
    combat: CombatSystem
  ): boolean {
    if (this.immunityTimer > 0) {
      this.immunityTimer = Math.max(0, this.immunityTimer - dt);
    }

    // 0.35s brutal close-up static-tear death cut right after a lethal grab bite
    if (this.pendingDeathTimer > 0) {
      this.pendingDeathTimer -= dt;
      vhs.triggerInterference(0.96, 250);
      vhs.triggerDamagePulse(1.0);
      const jitter = Math.sin(this.pendingDeathTimer * 82) * 0.14;
      player.applyGrabCameraWrestle(dt, this.targetCamYaw, this.targetCamPitch - 0.16, jitter, 0.34);
      if (this.pendingDeathTimer <= 0) {
        const cause = this.pendingDeathCause || 'Killed during struggle';
        this.forceReleaseGrab();
        this.events.emit('PLAYER_DIED', { cause });
      }
      return true;
    }

    if (!this.activeEnemy) return false;
    const enemy = this.activeEnemy;
    if (!enemy.isAlive()) {
      this.forceReleaseGrab();
      return false;
    }

    this.grabElapsed += dt;
    const timeLeftNorm = Math.max(0, 1 - this.grabElapsed / GRAB_DURATION);

    // Keep VHS chromatic tear & crimson pulse active throughout struggle
    vhs.triggerInterference(0.65, 220);
    vhs.triggerDamagePulse(0.48 + (1 - timeLeftNorm) * 0.32);

    // Jaw lunges closer and snaps wider as timer runs down
    const snapWave = 0.56 + Math.sin(this.grabElapsed * 18.0) * 0.16 + (1 - timeLeftNorm) * 0.16;
    enemy.setGrabJawSnap(snapWave);

    // Wrestle camera smoothly onto snapping jaw with intense handheld roll jitter
    const rollJitter =
      Math.sin(this.grabElapsed * 27.0) * 0.085 + Math.cos(this.grabElapsed * 15.0) * 0.045;
    const pitchWobble = Math.sin(this.grabElapsed * 19.0) * 0.045;
    player.applyGrabCameraWrestle(
      dt,
      this.targetCamYaw,
      this.targetCamPitch + pitchWobble,
      rollJitter,
      0.16 + (1 - timeLeftNorm) * 0.12
    );

    const canShove = player.stamina >= SHOVE_STAMINA_COST;

    // Interactive escape inputs (live keybinds only)
    if (input.isPointerLocked) {
      if (
        canShove &&
        (input.wasActionPressed('shove') || input.consumeUnboundAliasPress('KeyV'))
      ) {
        player.stamina = Math.max(0, player.stamina - SHOVE_STAMINA_COST);
        this.completeEscape(player, vhs, sound, combat);
        input.clearTransient();
        return true;
      }

      if (input.wasActionPressed('interact')) {
        this.taps++;
        player.applyCameraKick(-0.07, (this.taps % 2 === 0 ? 1 : -1) * 0.12);
        player.triggerMicroShake(0.22);
        sound.playLocalSound('door_knock', { volume: 0.45, pitch: 0.82 + this.taps * 0.08, reverbSend: 0.1 });
        if (this.taps >= TAPS_TO_BREAK) {
          this.completeEscape(player, vhs, sound, combat);
          input.clearTransient();
          return true;
        }
      }
      // Drain unused mouse delta so camera never whips after release
      input.clearTransient();
    }

    // Throttle grab bar HUD broadcast (~25Hz)
    if (this.grabElapsed - this.lastHudBroadcast >= 0.04 || this.lastHudBroadcast < 0) {
      this.lastHudBroadcast = this.grabElapsed;
      this.emitGrabState(
        true,
        Math.min(1, this.taps / TAPS_TO_BREAK),
        timeLeftNorm,
        canShove,
        enemy.config.label
      );
    }

    // Timeout failure -> visceral jaw lunge bite!
    if (this.grabElapsed >= GRAB_DURATION) {
      this.completeBiteFailure(player, vhs, sound);
    }

    return true;
  }

  private completeEscape(
    player: PlayerController,
    vhs: VhsEffect,
    sound: SoundEngine,
    combat: CombatSystem
  ): void {
    const enemy = this.activeEnemy;
    if (!enemy) return;

    this.activeEnemy = null;
    this.immunityTimer = GRAB_IMMUNITY;
    combat.hitStopTimer = 0.05; // 50ms visceral impact hit-stop

    sound.playLocalSound('grab_shove', { volume: 0.96, reverbSend: 0.28 });
    vhs.triggerInterference(0.42, 260);
    player.applyCameraKick(-0.18, (Math.random() - 0.5) * 0.28);
    player.triggerMicroShake(0.32);

    enemy.endGrabHold(2.0, this.frameDirX, this.frameDirZ, 4.0);
    player.grantAdrenalineBurst(1.4);
    player.applyGrabDamage(ESCAPE_SCUFF_DAMAGE, enemy.config.label, enemy.position, false);

    this.emitGrabState(false, 1, 0, false, enemy.config.label, 'escaped');
  }

  private completeBiteFailure(
    player: PlayerController,
    vhs: VhsEffect,
    sound: SoundEngine
  ): void {
    const enemy = this.activeEnemy;
    if (!enemy) return;

    enemy.setGrabJawSnap(0.04); // violent jaw clamp shut
    sound.playLocalSound('grab_bite', { volume: 1.0, reverbSend: 0.22 });
    sound.triggerBiteRing();
    vhs.triggerDamagePulse(1.0);
    vhs.triggerInterference(0.88, 680);
    player.applyCameraKick(0.24, (Math.random() < 0.5 ? -1 : 1) * 0.34);
    player.triggerMicroShake(0.45);

    const lethal = player.applyGrabDamage(FAIL_BITE_DAMAGE, enemy.config.label, enemy.position, true);
    if (lethal) {
      // Hold 0.35s close-up static-tear death cut directly into SIGNAL LOST
      this.pendingDeathTimer = LETHAL_CUT_SEC;
      this.pendingDeathCause = `Mauled by ${enemy.config.label}`;
      this.emitGrabState(false, 0, 0, false, enemy.config.label, 'bitten');
      return;
    }

    this.activeEnemy = null;
    this.immunityTimer = GRAB_IMMUNITY;
    enemy.endGrabHold(0, this.frameDirX, this.frameDirZ, 3.2);
    this.emitGrabState(false, 0, 0, false, enemy.config.label, 'bitten');
  }

  /**
   * Guaranteed clean abort — invoked on Pause, Death, Checkpoint Reload, New Game, or Return to Title.
   */
  public forceReleaseGrab(resetImmunity = false): void {
    const hadGrab = this.activeEnemy !== null || this.pendingDeathTimer > 0;
    if (this.activeEnemy && this.activeEnemy.state === 'grabbing') {
      this.activeEnemy.endGrabHold(0.8, this.frameDirX, this.frameDirZ, 2.5);
    }
    this.activeEnemy = null;
    this.grabElapsed = 0;
    this.taps = 0;
    this.pendingDeathTimer = 0;
    this.pendingDeathCause = '';
    if (resetImmunity) this.immunityTimer = 0;
    if (hadGrab) {
      this.emitGrabState(false, 0, 0, false, '');
    }
  }

  public getCurrentTargetYawDelta(currentYaw: number): number {
    return wrapAngle(this.targetCamYaw - currentYaw);
  }

  private emitGrabState(
    active: boolean,
    progress: number,
    timeLeftNorm: number,
    canShove: boolean,
    enemyLabel: string,
    outcome?: 'escaped' | 'bitten'
  ): void {
    this.grabPayload.active = active;
    this.grabPayload.progress = progress;
    this.grabPayload.timeLeftNorm = timeLeftNorm;
    this.grabPayload.canShove = canShove;
    this.grabPayload.enemyLabel = enemyLabel;
    this.grabPayload.outcome = outcome;
    this.events.emit('GRAB_STATE', this.grabPayload);
  }
}
