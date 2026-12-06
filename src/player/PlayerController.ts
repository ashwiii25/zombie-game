import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { CollisionGrid } from '../core/CollisionGrid';
import type { EventBus, HospitalZoneId, HudStatePayload, InteractTargetPayload } from '../core/EventBus';
import type { InputManager } from '../core/InputManager';
import { keybinds } from '../core/Keybinds';
import type { PlayerSenseSnapshot } from '../entities/EnemyBase';
import type { HidingSpotSystem } from '../world/HidingSpot';
import { isObjectChainVisible, type LevelBuilder } from '../world/LevelBuilder';
import { getFloorSurfaceAt, HOSPITAL_ZONES, PLAYER_SPAWN, RADIO_POS } from '../world/MapData';
import type { CombatSystem } from './CombatSystem';
import type { Flashlight } from './Flashlight';
import type { GrabSystem } from './GrabSystem';
import type { Inventory } from './Inventory';
import type { VhsEffect } from '../horror/VhsEffect';

const WALK_SPEED = 2.6;
const SPRINT_SPEED = 4.9;
const CROUCH_SPEED = 1.35;
const PLAYER_RADIUS = 0.36;
const STAND_EYE_HEIGHT = 1.68;
const CROUCH_EYE_HEIGHT = 0.95;
const INTERACT_DISTANCE = 2.75;
const MAX_STRAFE_ROLL = THREE.MathUtils.degToRad(1.2);
const PITCH_LIMIT = THREE.MathUtils.degToRad(84);

// Pre-allocated scratch math objects — ZERO allocations per frame
const _mouseDelta = { x: 0, y: 0 };
const _resolvedPos = { x: 0, z: 0 };
const _wishDir = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _rayOrigin = new THREE.Vector3();
const _footstepPos = new THREE.Vector3();
const _ndcCenter = new THREE.Vector2(0, 0);
const _interactRaycaster = new THREE.Raycaster();
const _overheadRaycaster = new THREE.Raycaster();
const _camEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const OVERHEAD_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.24, 0],
  [-0.24, 0],
  [0, 0.24],
  [0, -0.24],
];

export class PlayerController {
  public readonly position = new THREE.Vector3(PLAYER_SPAWN.x, 0, PLAYER_SPAWN.z);
  public readonly velocity = new THREE.Vector3();

  public yaw = PLAYER_SPAWN.yaw;
  public pitch = 0;

  public health = 100;
  public stamina = 100;
  public godMode = false;
  public isExhausted = false;
  private exhaustTimer = 0;
  private invulnTimer = 0;
  private grabShake = 0;
  private recoilPitch = 0;
  private recoilRoll = 0;
  private adrenalineSprintTimer = 0;
  private chaseRollBoost = 0;
  private lastYaw = PLAYER_SPAWN.yaw;
  private turnVel = 0;

  public isCrouching = false;
  private crouchToggled = false;
  private currentEyeHeight = STAND_EYE_HEIGHT;

  private currentRoll = 0;
  private bobPhase = 0;
  private lastBobSin = 0;
  private landingDip = 0;
  private landingDipVel = 0;
  private elapsed = 0;

  private focusedInteractId: string | null = null;
  private lastPromptSignature = '';
  private hudEmitTimer = 0;
  private active = false;
  private healTimer = 0;
  private hiding: HidingSpotSystem | null = null;
  private combat: CombatSystem | null = null;
  private grab: GrabSystem | null = null;
  private vhs: VhsEffect | null = null;
  private sound: SoundEngine | null = null;
  private onToggleInventory: (() => void) | null = null;
  private onHidingExit: ((x: number, z: number) => void) | null = null;
  private onRecallObjective: (() => void) | null = null;
  private onBatteryUsed: (() => void) | null = null;
  private onBandageUsed: (() => void) | null = null;
  private onCombatAction: (() => void) | null = null;
  private readonly hudStateScratch: HudStatePayload = {
    stamina: 100,
    isExhausted: false,
    battery: 100,
    flashlightOn: false,
    hasFlashlight: false,
    isCrouching: false,
    hasFuse: false,
    breakerPowered: false,
    erDoorUnlocked: false,
    zoneName: 'Zone 1 — Hospital Ward',
    signalStrength: 1,
    radioFrequency: '104.7 MHz',
    health: 100,
    isHidden: false,
    holdingBreath: false,
    hasPistol: false,
    pistolEquipped: false,
    pistolAmmo: 0,
    batteriesCount: 0,
    medkitsCount: 0,
    climaxRemainingSec: 0,
  };

  private readonly unsubKeybinds: () => void;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly input: InputManager,
    private readonly collisionGrid: CollisionGrid,
    private readonly level: LevelBuilder,
    private readonly flashlight: Flashlight,
    private readonly inventory: Inventory,
    private readonly events: EventBus
  ) {
    _interactRaycaster.far = INTERACT_DISTANCE;
    _overheadRaycaster.far = 1.82;
    this.unsubKeybinds = keybinds.onChange(() => {
      this.lastPromptSignature = '__refresh__';
    });
    this.syncCameraTransform(0);
  }

  public dispose(): void {
    this.unsubKeybinds();
  }

  public setActive(isActive: boolean): void {
    this.active = isActive;
    if (!isActive) {
      this.velocity.set(0, 0, 0);
      this.input.clearTransient();
      if (this.focusedInteractId !== null) {
        this.focusedInteractId = null;
        this.lastPromptSignature = '';
        this.events.emit('INTERACT_TARGET', null);
      }
    }
  }

  public snapCameraToPlayer(): void {
    this.syncCameraTransform(0);
  }

  public getStamina(): number {
    return this.stamina;
  }

  public getHealth(): number {
    return this.health;
  }

  public attachSurvivalSystems(
    hiding: HidingSpotSystem,
    combat: CombatSystem,
    sound?: SoundEngine,
    onToggleInventory?: () => void,
    onHidingExit?: (x: number, z: number) => void,
    grab?: GrabSystem,
    vhs?: VhsEffect
  ): void {
    this.hiding = hiding;
    this.combat = combat;
    this.sound = sound ?? null;
    this.onToggleInventory = onToggleInventory ?? null;
    this.onHidingExit = onHidingExit ?? null;
    this.grab = grab ?? null;
    this.vhs = vhs ?? null;
  }

  public getCurrentEyeHeight(): number {
    return this.currentEyeHeight;
  }

  public syncCameraImmediate(): void {
    this.syncCameraTransform(0);
  }

  public setChaseRollBoost(boost: number): void {
    this.chaseRollBoost = boost;
  }

  public grantAdrenalineBurst(sec: number): void {
    this.adrenalineSprintTimer = Math.max(this.adrenalineSprintTimer, sec);
    this.isExhausted = false;
    this.exhaustTimer = 0;
    this.stamina = Math.max(this.stamina, 28);
  }

  public triggerCloseCallFlinch(): void {
    this.grabShake = Math.max(this.grabShake, 0.18);
    this.recoilPitch += 0.055;
    this.recoilRoll += (Math.random() < 0.5 ? -1 : 1) * 0.11;
  }

  public forceExitHidingForGrab(): void {
    if (!this.hiding || !this.hiding.isHidden) return;
    const exitPose = this.hiding.exit();
    if (exitPose) {
      this.collisionGrid.resolveCircle(exitPose.x, exitPose.z, PLAYER_RADIUS, _resolvedPos, this.isCrouching);
      this.position.set(_resolvedPos.x, 0, _resolvedPos.z);
      this.yaw = exitPose.lookYaw;
      this.pitch = 0;
      this.syncCameraTransform(0);
    }
  }

  public applyGrabCameraWrestle(
    dt: number,
    targetYaw: number,
    targetPitch: number,
    rollJitter: number,
    shakeAmp: number
  ): void {
    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const damp = 1 - Math.exp(-13.5 * dt);
    this.yaw += diff * damp;
    this.pitch += (targetPitch - this.pitch) * damp;
    this.currentRoll = rollJitter;
    this.grabShake = Math.max(this.grabShake, shakeAmp);
    this.syncCameraTransform(0);
  }

  public applyGrabDamage(
    amount: number,
    source: string,
    enemyPos: THREE.Vector3,
    deferDeath: boolean
  ): boolean {
    if (this.godMode || this.health <= 0) return false;
    this.health = Math.max(0, this.health - amount);
    this.invulnTimer = 1.1;
    this.events.emit('PLAYER_DAMAGED', {
      amount,
      health: this.health,
      source,
      position: enemyPos,
    });
    if (this.health <= 0) {
      if (!deferDeath) {
        this.events.emit('PLAYER_DIED', { cause: `Killed by ${source}` });
      }
      return true;
    }
    return false;
  }

  public attachGuidanceCallbacks(cbs: {
    onRecallObjective?: () => void;
    onBatteryUsed?: () => void;
    onBandageUsed?: () => void;
    onCombatAction?: () => void;
  }): void {
    this.onRecallObjective = cbs.onRecallObjective ?? null;
    this.onBatteryUsed = cbs.onBatteryUsed ?? null;
    this.onBandageUsed = cbs.onBandageUsed ?? null;
    this.onCombatAction = cbs.onCombatAction ?? null;
  }

  public useBattery(): boolean {
    if (!this.flashlight.hasFlashlight) {
      this.events.emit('NOTIFICATION', {
        message: 'No flashlight to recharge yet.',
        tone: 'warning',
      });
      return false;
    }
    if (this.inventory.batteries <= 0) {
      this.events.emit('NOTIFICATION', {
        message: 'No AA Batteries left.',
        tone: 'warning',
      });
      return false;
    }
    if (this.flashlight.battery >= 99) {
      this.events.emit('NOTIFICATION', {
        message: 'Flashlight battery is already full.',
        tone: 'info',
      });
      return false;
    }
    this.inventory.batteries--;
    const added = this.flashlight.recharge(45);
    this.sound?.playLocalSound('flashlight_click', { volume: 0.78, pitch: 1.15, reverbSend: 0.08 });
    this.onBatteryUsed?.();
    this.events.emit('NOTIFICATION', {
      message: `Inserted AA Battery (+${added}% charge).`,
      tone: 'success',
    });
    return true;
  }

  public useMedkit(instant = false): boolean {
    if (this.inventory.medkits <= 0) {
      this.events.emit('NOTIFICATION', {
        message: 'No Bandages / Medkits left.',
        tone: 'warning',
      });
      return false;
    }
    if (this.health >= 99) {
      this.events.emit('NOTIFICATION', {
        message: 'Health is already full.',
        tone: 'info',
      });
      return false;
    }
    if (this.healTimer > 0 && !instant) return false;
    this.inventory.medkits--;
    this.onBandageUsed?.();
    this.sound?.playLocalSound('bandage_heal', { volume: 0.85, reverbSend: 0.1 });
    if (instant) {
      this.health = Math.min(100, this.health + 50);
      this.events.emit('NOTIFICATION', {
        message: `Bandage applied (+50 HP — ${Math.round(this.health)}%).`,
        tone: 'success',
      });
      return true;
    }
    this.healTimer = 1.5;
    this.events.emit('NOTIFICATION', {
      message: 'Applying bandage...',
      tone: 'info',
    });
    return true;
  }

  public applyCameraKick(pitchKick: number, rollKick: number): void {
    this.recoilPitch += pitchKick;
    this.recoilRoll += rollKick;
  }

  public triggerMicroShake(intensity = 0.16): void {
    this.grabShake = Math.max(this.grabShake, intensity);
  }

  public takeDamage(amount: number, source: string, enemyPos: THREE.Vector3): boolean {
    if (this.godMode || this.invulnTimer > 0 || this.health <= 0) return false;
    this.health = Math.max(0, this.health - amount);
    this.invulnTimer = 1.25; // brief sprint-escape invulnerability window
    this.grabShake = 0.28;
    this.recoilPitch += 0.12;
    this.recoilRoll += (Math.random() - 0.5) * 0.24;

    this.events.emit('PLAYER_DAMAGED', {
      amount,
      health: this.health,
      source,
      position: enemyPos,
    });

    if (this.health <= 0) {
      this.events.emit('PLAYER_DIED', { cause: `Killed by ${source}` });
      return true;
    }
    return false;
  }

  public getSenseSnapshot(out: PlayerSenseSnapshot): void {
    this.camera.getWorldDirection(_forward);
    out.x = this.position.x;
    out.y = this.camera.position.y;
    out.z = this.position.z;
    out.fwdX = _forward.x;
    out.fwdY = _forward.y;
    out.fwdZ = _forward.z;
    out.isCrouching = this.isCrouching;
    out.isSprinting = this.velocity.lengthSq() > 12.5;
    out.isHidden = this.hiding?.isHidden ?? false;
    out.hiddenSpotted = this.hiding?.spottedEntering ?? false;
    out.holdingBreath = this.hiding?.holdingBreath ?? false;
    out.flashlightOn = this.flashlight.isOn;
    out.flashlightBattery = this.flashlight.battery;
  }

  public spawnAtZoneCheckpoint(
    zoneId: HospitalZoneId,
    health = 100,
    battery = 100,
    hasFlashlight = false
  ): void {
    const meta = HOSPITAL_ZONES.find((z) => z.id === zoneId) ?? HOSPITAL_ZONES[0];
    const spawn = zoneId === 'z1_ward' ? PLAYER_SPAWN : meta.checkpointPos;
    this.position.set(spawn.x, 0, spawn.z);
    this.velocity.set(0, 0, 0);
    this.yaw = spawn.yaw;
    this.pitch = 0;
    this.health = Math.max(40, Math.min(100, health));
    this.stamina = 100;
    this.isExhausted = false;
    this.exhaustTimer = 0;
    this.invulnTimer = 0;
    this.healTimer = 0;
    this.grabShake = 0;
    this.recoilPitch = 0;
    this.recoilRoll = 0;
    this.adrenalineSprintTimer = 0;
    this.chaseRollBoost = 0;
    this.lastYaw = spawn.yaw;
    this.turnVel = 0;
    this.isCrouching = false;
    this.crouchToggled = false;
    this.currentEyeHeight = STAND_EYE_HEIGHT;
    this.flashlight.battery = Math.max(25, Math.min(100, battery));
    this.flashlight.setOwned(hasFlashlight, hasFlashlight);
    this.hiding?.reset();
    this.snapCameraToPlayer();
  }

  public resetCheckpoint(): void {
    this.spawnAtZoneCheckpoint(
      this.inventory.currentZoneId,
      100,
      Math.max(65, this.flashlight.battery),
      this.inventory.hasFlashlight
    );
  }

  /**
   * Slow cinematic panning/breathing camera inside the dark Ward Corridor for the live Title Screen.
   */
  public updateTitleCamera(elapsed: number, dt: number): void {
    const panX = 11.4 + Math.sin(elapsed * 0.14) * 1.15;
    const panY = 1.48 + Math.sin(elapsed * 0.65) * 0.045;
    const panZ = 12.1 + Math.cos(elapsed * 0.11) * 0.35;
    this.camera.position.set(panX, panY, panZ);

    const yaw = -Math.PI * 0.56 + Math.sin(elapsed * 0.18) * 0.12;
    const pitch = -0.04 + Math.cos(elapsed * 0.42) * 0.025;
    const roll = Math.sin(elapsed * 0.25) * 0.012;
    _camEuler.set(pitch, yaw, roll, 'YXZ');
    this.camera.quaternion.setFromEuler(_camEuler);

    // Keep flashlight subtly illuminating wet corridor floor puddles behind title screen
    this.flashlight.update(dt, this.camera, 0.15, elapsed * 1.2, true);
  }

  public fixedUpdate(dt: number): void {
    this.elapsed += dt;
    if (!this.active) return;

    if (this.invulnTimer > 0) this.invulnTimer -= dt;
    if (this.healTimer > 0) {
      this.healTimer -= dt;
      if (this.healTimer <= 0) {
        this.healTimer = 0;
        this.health = Math.min(100, this.health + 50);
        this.events.emit('NOTIFICATION', {
          message: `Bandage applied (+50 HP — ${Math.round(this.health)}%).`,
          tone: 'success',
        });
      }
    }
    this.grabShake *= Math.exp(-8.5 * dt);
    this.recoilPitch *= Math.exp(-12 * dt);
    this.recoilRoll *= Math.exp(-11 * dt);
    if (this.adrenalineSprintTimer > 0) {
      this.adrenalineSprintTimer = Math.max(0, this.adrenalineSprintTimer - dt);
    }

    // Active close-quarters grab struggle overrides movement, hiding, and inventory
    if (this.grab && this.vhs && this.sound && this.combat) {
      if (this.grab.update(dt, this.input, this, this.vhs, this.sound, this.combat)) {
        this.velocity.set(0, 0, 0);
        if (this.focusedInteractId !== null) {
          this.focusedInteractId = null;
          this.lastPromptSignature = '';
          this.events.emit('INTERACT_TARGET', null);
        }
        this.flashlight.update(dt, this.camera, 0.25, this.elapsed * 9);
        this.combat.update(dt, this.bobPhase, 0, true);
        this.emitHudThrottled(dt);
        return;
      }
    }

    // Handle hiding-spot state cleanly (camera inside locker/under-bed, holdBreath to silence, interact to exit)
    if (this.hiding && this.hiding.isHidden) {
      if (this.input.isPointerLocked) {
        if (this.input.wasActionPressed('interact')) {
          const exitPose = this.hiding.exit();
          if (exitPose) {
            this.collisionGrid.resolveCircle(exitPose.x, exitPose.z, PLAYER_RADIUS, _resolvedPos, this.isCrouching);
            this.position.set(_resolvedPos.x, 0, _resolvedPos.z);
            this.yaw = exitPose.lookYaw;
            this.pitch = 0;
            this.onHidingExit?.(_resolvedPos.x, _resolvedPos.z);
            this.syncCameraTransform(0);
          }
          return;
        }
        if (this.input.wasActionPressed('flashlight')) {
          this.flashlight.toggle();
        }
        if (this.input.wasActionPressed('useBattery')) {
          this.useBattery();
        }
        if (this.input.wasActionPressed('useBandage')) {
          this.useMedkit();
        }
        if (this.input.wasActionPressed('recallObjective')) {
          this.onRecallObjective?.();
        }
        this.input.consumeMouseDelta(_mouseDelta);
      } else {
        _mouseDelta.x = 0;
        _mouseDelta.y = 0;
      }
      this.stamina = this.hiding.updateHiddenCamera(
        dt,
        this.camera,
        _mouseDelta.x,
        _mouseDelta.y,
        this.input.isPointerLocked && this.input.isActionDown('holdBreath'),
        this.stamina
      );
      this.flashlight.update(dt, this.camera, 0, this.bobPhase);
      this.combat?.update(dt, this.bobPhase, 0, true);
      this.emitHudThrottled(dt);
      return;
    }

    // 1. Toggle actions (Flashlight, Crouch, Interact, Consumables, Inventory, Objective Recall, Combat) when pointer is locked
    if (this.input.isPointerLocked) {
      if (this.input.wasActionPressed('toggleInventory')) {
        this.onToggleInventory?.();
        return;
      }
      if (this.input.wasActionPressed('recallObjective')) {
        this.onRecallObjective?.();
      }
      if (this.input.wasActionPressed('flashlight')) {
        this.flashlight.toggle();
      }
      if (this.input.wasActionPressed('useBattery')) {
        this.useBattery();
      }
      if (this.input.wasActionPressed('useBandage')) {
        this.useMedkit();
      }
      if (this.input.consumeUnboundAliasPress('KeyC')) {
        this.crouchToggled = !this.crouchToggled;
      }
      if (this.input.wasActionPressed('interact')) {
        this.triggerInteract();
      }
      if (this.combat) {
        if (this.input.wasActionPressed('equipPistol')) {
          this.combat.setEquipped(!this.combat.pistolEquipped);
          if (this.combat.hasPistol) this.onCombatAction?.();
        }
        if (this.input.wasActionPressed('holsterPistol')) {
          this.combat.setEquipped(false);
        }
        if (this.input.wasActionPressed('shove') || this.input.consumeUnboundAliasPress('KeyV')) {
          this.stamina = this.combat.tryShove(this.stamina, (p, r) => this.applyCameraKick(p, r));
          this.onCombatAction?.();
          if (this.stamina <= 0) {
            this.isExhausted = true;
            this.exhaustTimer = 1.6;
          }
        }
        if (this.input.wasActionPressed('fire')) {
          this.combat.tryFire((p, r) => this.applyCameraKick(p, r));
          if (this.combat.hasPistol) this.onCombatAction?.();
        }
      }

      // Mouse look
      this.input.consumeMouseDelta(_mouseDelta);
      this.yaw -= _mouseDelta.x;
      this.pitch = THREE.MathUtils.clamp(
        this.pitch - _mouseDelta.y,
        -PITCH_LIMIT,
        PITCH_LIMIT
      );
    } else {
      this.input.clearTransient();
    }

    // 2. Crouch state with overhead raycast clearance check
    const holdCrouch =
      this.input.isPointerLocked &&
      (this.input.isActionDown('crouch') || this.input.isUnboundAliasDown('ControlRight'));
    const wantsCrouch = holdCrouch || this.crouchToggled;

    const wasCrouching = this.isCrouching;
    if (wantsCrouch) {
      this.isCrouching = true;
    } else if (this.isCrouching) {
      if (this.hasOverheadClearance()) {
        this.isCrouching = false;
      }
    }

    // Subtle tactile dip when transitioning crouch <-> stand
    if (wasCrouching !== this.isCrouching) {
      this.landingDipVel += this.isCrouching ? -0.35 : 0.25;
    }

    // 3. Compute grounded movement wish direction
    let moveForward = 0;
    let moveStrafe = 0;
    if (this.input.isPointerLocked) {
      if (this.input.isActionDown('moveForward') || this.input.isUnboundAliasDown('ArrowUp')) moveForward += 1;
      if (this.input.isActionDown('moveBackward') || this.input.isUnboundAliasDown('ArrowDown')) moveForward -= 1;
      if (this.input.isActionDown('moveRight') || this.input.isUnboundAliasDown('ArrowRight')) moveStrafe += 1;
      if (this.input.isActionDown('moveLeft') || this.input.isUnboundAliasDown('ArrowLeft')) moveStrafe -= 1;
    }

    _forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    _wishDir
      .set(0, 0, 0)
      .addScaledVector(_forward, moveForward)
      .addScaledVector(_right, moveStrafe);
    const hasMoveInput = _wishDir.lengthSq() > 0.001;
    if (hasMoveInput) {
      _wishDir.normalize();
    }

    // 4. Sprint & stamina economy (0–100 with exhaustion delay before regen)
    const shiftHeld =
      this.input.isPointerLocked &&
      (this.input.isActionDown('sprint') || this.input.isUnboundAliasDown('ShiftRight'));
    const hasAdrenaline = this.adrenalineSprintTimer > 0;
    const canSprint = shiftHeld && !this.isCrouching && (!this.isExhausted || hasAdrenaline) && moveForward > 0;
    const isSprinting = canSprint && hasMoveInput;

    if (this.godMode) {
      this.stamina = 100;
      this.isExhausted = false;
      this.exhaustTimer = 0;
    } else if (isSprinting) {
      if (!hasAdrenaline) {
        this.stamina = Math.max(0, this.stamina - 22 * dt);
        if (this.stamina <= 0.01) {
          this.stamina = 0;
          this.isExhausted = true;
          this.exhaustTimer = 2.1;
        }
      }
    } else {
      if (this.exhaustTimer > 0) {
        this.exhaustTimer = Math.max(0, this.exhaustTimer - dt);
      } else {
        this.stamina = Math.min(100, this.stamina + 16 * dt);
        if (this.isExhausted && this.stamina >= 26) {
          this.isExhausted = false;
        }
      }
    }

    const targetSpeed = this.isCrouching
      ? CROUCH_SPEED
      : isSprinting
        ? SPRINT_SPEED * (hasAdrenaline ? 1.22 : 1.0)
        : WALK_SPEED;

    // 5. Acceleration / deceleration velocity damping (grounded physical weight)
    const targetVx = hasMoveInput ? _wishDir.x * targetSpeed : 0;
    const targetVz = hasMoveInput ? _wishDir.z * targetSpeed : 0;
    const accelRate = hasMoveInput ? 13.5 : 10.5;
    const velAlpha = 1 - Math.exp(-accelRate * dt);

    this.velocity.x += (targetVx - this.velocity.x) * velAlpha;
    this.velocity.z += (targetVz - this.velocity.z) * velAlpha;

    // 6. Move & resolve circle-vs-AABB sliding collision with corner bevels & crouch-passable ducts/shutters
    const nextX = this.position.x + this.velocity.x * dt;
    const nextZ = this.position.z + this.velocity.z * dt;
    this.collisionGrid.resolveCircle(nextX, nextZ, PLAYER_RADIUS, _resolvedPos, this.isCrouching);

    // Project velocity along wall slide so pressing into walls doesn't build phantom speed
    const actualVx = (_resolvedPos.x - this.position.x) / dt;
    const actualVz = (_resolvedPos.z - this.position.z) / dt;
    this.position.x = _resolvedPos.x;
    this.position.z = _resolvedPos.z;
    this.velocity.x = actualVx;
    this.velocity.z = actualVz;

    const horizSpeed = Math.hypot(actualVx, actualVz);
    const speedRatio = Math.min(1.35, horizSpeed / WALK_SPEED);

    // 7. Smooth eye height lerp, strafe roll, figure-8 head-bob, and landing dip spring
    const targetHeight = this.isCrouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT;
    this.currentEyeHeight += (targetHeight - this.currentEyeHeight) * (1 - Math.exp(-10 * dt));

    let dYaw = this.yaw - this.lastYaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    this.lastYaw = this.yaw;
    const rawTurnVel = THREE.MathUtils.clamp(dYaw / Math.max(0.008, dt), -6, 6);
    this.turnVel += (rawTurnVel - this.turnVel) * (1 - Math.exp(-12 * dt));

    const chaseTurnRoll = THREE.MathUtils.clamp(-this.turnVel * 0.012 * this.chaseRollBoost, -0.055, 0.055);
    const targetRoll =
      -moveStrafe * MAX_STRAFE_ROLL * (this.isCrouching ? 0.55 : 1.0 + this.chaseRollBoost * 0.65) +
      chaseTurnRoll;
    this.currentRoll += (targetRoll - this.currentRoll) * (1 - Math.exp(-9 * dt));

    // Landing dip damped spring
    this.landingDipVel += -this.landingDip * 55 * dt;
    this.landingDipVel *= Math.exp(-11 * dt);
    this.landingDip += this.landingDipVel * dt;

    // Figure-8 head-bob + footstep emission at stride troughs
    if (horizSpeed > 0.32) {
      const freq = isSprinting ? 11.4 : this.isCrouching ? 6.2 : 8.4;
      this.bobPhase += dt * freq;
      const curSin = Math.sin(this.bobPhase * 2);
      // Detect trough crossing (bottom of each stride)
      if (this.lastBobSin > -0.78 && curSin <= -0.78) {
        _footstepPos.set(this.position.x, 0, this.position.z);
        this.events.emit('PLAYER_FOOTSTEP', {
          position: _footstepPos,
          speed: horizSpeed,
          isSprinting,
          isCrouching: this.isCrouching,
          surface: getFloorSurfaceAt(this.position.x, this.position.z),
        });
      }
      this.lastBobSin = curSin;
    } else {
      this.lastBobSin = 0;
    }

    // 8. Sync camera transform
    this.syncCameraTransform(speedRatio);

    // 9. Update flashlight spring rig, combat viewmodel & dust cloud
    this.flashlight.update(dt, this.camera, speedRatio, this.bobPhase);
    this.combat?.update(dt, this.bobPhase, speedRatio, false);

    // 10. Interaction raycast (2.4m range)
    this.updateInteractionRaycast();

    // 11. Throttled HUD state broadcast (~15Hz)
    this.emitHudThrottled(dt);
  }

  private emitHudThrottled(dt: number): void {
    this.hudEmitTimer += dt;
    if (this.hudEmitTimer < 0.066) return;
    this.hudEmitTimer = 0;

    const dRadio = Math.hypot(this.position.x - RADIO_POS.x, this.position.z - RADIO_POS.z);
    const dExit = Math.hypot(this.position.x - 14.0, this.position.z - 67.5);
    const bestDist = Math.min(dRadio, dExit);
    const signalStrength = this.level.climaxActive
      ? 4
      : this.inventory.hasRadio
        ? this.level.currentZoneId === 'z5_exit'
          ? 4
          : 3
        : bestDist < 4.5
          ? 4
          : bestDist < 8.5
            ? 3
            : bestDist < 13
              ? 2
              : 1;

    const h = this.hudStateScratch;
    h.stamina = this.stamina;
    h.isExhausted = this.isExhausted;
    h.battery = this.flashlight.battery;
    h.flashlightOn = this.flashlight.isOn;
    h.hasFlashlight = this.flashlight.hasFlashlight;
    h.isCrouching = this.isCrouching;
    h.hasFuse = this.inventory.hasKeyItem('fuse_30a');
    h.breakerPowered = this.inventory.breakerZ1Powered;
    h.erDoorUnlocked = this.inventory.breakerZ1Powered;
    h.zoneName = this.level.getCurrentZoneName();
    h.signalStrength = signalStrength;
    h.radioFrequency = this.level.climaxActive ? '104.7 [LOCKED]' : '104.7 MHz';
    h.health = this.health;
    h.isHidden = this.hiding?.isHidden ?? false;
    h.holdingBreath = this.hiding?.holdingBreath ?? false;
    h.hasPistol = this.combat?.hasPistol ?? false;
    h.pistolEquipped = this.combat?.pistolEquipped ?? false;
    h.pistolAmmo = this.combat?.ammo ?? 0;
    h.batteriesCount = this.inventory.batteries;
    h.medkitsCount = this.inventory.medkits;
    h.climaxRemainingSec = this.level.getClimaxRemainingSec();
    this.events.emit('HUD_STATE', h);
  }

  private hasOverheadClearance(): boolean {
    if (this.level.crouchObstacles.length === 0) return true;
    for (let i = 0; i < OVERHEAD_OFFSETS.length; i++) {
      _rayOrigin.set(
        this.position.x + OVERHEAD_OFFSETS[i][0],
        this.currentEyeHeight - 0.1,
        this.position.z + OVERHEAD_OFFSETS[i][1]
      );
      _overheadRaycaster.set(_rayOrigin, _up);
      const hits = _overheadRaycaster.intersectObjects(this.level.crouchObstacles, true);
      if (hits.length > 0 && hits[0].distance < STAND_EYE_HEIGHT - this.currentEyeHeight + 0.34) {
        return false;
      }
    }
    return true;
  }

  private syncCameraTransform(speedRatio: number): void {
    const bobAmpY = this.isCrouching ? 0.022 : 0.036;
    const bobAmpX = this.isCrouching ? 0.015 : 0.024;
    const bobY = Math.cos(this.bobPhase * 2) * bobAmpY * Math.min(1.2, speedRatio);
    const bobX = Math.sin(this.bobPhase) * bobAmpX * Math.min(1.2, speedRatio);

    const idleBreathY = Math.sin(this.elapsed * 1.45) * 0.008;
    const idleBreathX = Math.cos(this.elapsed * 0.72) * 0.004;
    const shakeX = this.grabShake > 0.005 ? Math.sin(this.elapsed * 64) * this.grabShake * 0.22 : 0;
    const shakeY = this.grabShake > 0.005 ? Math.cos(this.elapsed * 52) * this.grabShake * 0.18 : 0;

    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    this.camera.position.set(
      this.position.x + _right.x * (bobX + idleBreathX + shakeX),
      this.currentEyeHeight + bobY + idleBreathY + this.landingDip + shakeY,
      this.position.z + _right.z * (bobX + idleBreathX + shakeX)
    );

    const finalPitch = THREE.MathUtils.clamp(this.pitch + this.recoilPitch, -PITCH_LIMIT, PITCH_LIMIT);
    const finalRoll = this.currentRoll + this.recoilRoll + shakeX * 0.8;
    _camEuler.set(finalPitch, this.yaw, finalRoll, 'YXZ');
    this.camera.quaternion.setFromEuler(_camEuler);
  }

  private updateInteractionRaycast(): void {
    if (!this.input.isPointerLocked) {
      if (this.focusedInteractId !== null) {
        this.focusedInteractId = null;
        this.lastPromptSignature = '';
        this.events.emit('INTERACT_TARGET', null);
      }
      return;
    }

    _interactRaycaster.setFromCamera(_ndcCenter, this.camera);
    const hits = _interactRaycaster.intersectObjects(this.level.interactMeshes, false);

    let nextId: string | null = null;
    let prompt: InteractTargetPayload | null = null;

    if (hits.length > 0) {
      this.camera.getWorldPosition(_rayOrigin);
      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i];
        const hitObj = hit.object;
        if (!isObjectChainVisible(hitObj)) continue;

        const id = hitObj.userData.interactId as string | undefined;
        if (!id) continue;
        const entry = this.level.interactables.get(id);
        if (!entry) continue;
        const candidate = entry.getPrompt();
        if (!candidate) continue;

        // Pull test endpoint 0.12m toward camera so wall-mounted switches, doors, and lockers never falsely fail occlusion
        const dx = hit.point.x - _rayOrigin.x;
        const dz = hit.point.z - _rayOrigin.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist > 0.14) {
          const pull = Math.min(0.12, horizDist - 0.02);
          const scale = (horizDist - pull) / horizDist;
          const testX = _rayOrigin.x + dx * scale;
          const testZ = _rayOrigin.z + dz * scale;
          if (this.collisionGrid.countWallOcclusion(_rayOrigin.x, _rayOrigin.z, testX, testZ) > 0) {
            continue;
          }
        }

        nextId = id;
        prompt = candidate;
        break;
      }
    }

    const sig = prompt ? `${prompt.id}|${prompt.actionText}|${Boolean(prompt.locked)}` : '';
    if (sig !== this.lastPromptSignature) {
      this.focusedInteractId = nextId;
      this.lastPromptSignature = sig;
      this.events.emit('INTERACT_TARGET', prompt);
    }
  }

  private triggerInteract(): void {
    if (!this.focusedInteractId) return;
    const entry = this.level.interactables.get(this.focusedInteractId);
    if (entry) {
      entry.interact();
      // Immediately refresh prompt after interaction
      this.lastPromptSignature = '__refresh__';
      this.updateInteractionRaycast();
    }
  }
}
