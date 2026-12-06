import type { SoundEngine } from '../audio/SoundEngine';
import type { EventBus } from '../core/EventBus';
import type { PlayerSenseSnapshot } from '../entities/EnemyBase';
import type { EnemyManager } from '../entities/EnemyManager';
import type { VhsEffect } from './VhsEffect';

const CHASE_MAX_DIST = 16.0;
const CHASE_DECAY_SEC = 4.5;
const CLOSE_CALL_DOOR_WINDOW_SEC = 1.2;
const CLOSE_CALL_COOLDOWN_SEC = 3.2;

/**
 * Dynamic Chase Tension Director (zero per-frame allocations):
 * - Computes smooth chaseIntensity (0..1) from awakened visible pursuing enemies within 16m
 *   (peaking sharply < 6m) and decays cleanly over 4.5s after breaking line-of-sight.
 * - Drives dynamic FOV surge (+4.5 deg max), frantic turn roll boost, subtle VHS instability,
 *   bowed-metal chase drone crossfade, and close-call adrenaline triggers (lunge miss / slammed door).
 */
export class ChaseDirector {
  public chaseIntensity = 0;
  public fovOffset = 0;
  public turnRollBoost = 0;
  public behindDanger = 0;

  private elapsed = 0;
  private lastClosedDoorId = '';
  private lastClosedDoorAt = -99;
  private closeCallCooldown = 0;
  private readonly unsubs: Array<() => void> = [];

  constructor(
    private readonly enemies: EnemyManager,
    private readonly sound: SoundEngine,
    private readonly vhs: VhsEffect,
    private readonly events: EventBus,
    private readonly onCloseCallFlinch: () => void
  ) {
    this.unsubs.push(
      this.events.on('DOOR_TOGGLED', (e) => {
        if (!e.isOpen) {
          this.lastClosedDoorId = e.id;
          this.lastClosedDoorAt = this.elapsed;
        }
      }),
      this.events.on('DOOR_BASHED', (e) => {
        if (
          e.id === this.lastClosedDoorId &&
          this.elapsed - this.lastClosedDoorAt <= CLOSE_CALL_DOOR_WINDOW_SEC
        ) {
          this.lastClosedDoorId = '';
          this.triggerCloseCall();
        }
      })
    );
  }

  public triggerCloseCall(): void {
    if (this.closeCallCooldown > 0) return;
    this.closeCallCooldown = CLOSE_CALL_COOLDOWN_SEC;
    this.chaseIntensity = Math.min(1, Math.max(this.chaseIntensity, 0.72));
    this.sound.playLocalSound('adrenaline_thump', { volume: 0.9, reverbSend: 0.22 });
    this.vhs.triggerInterference(0.28, 280);
    this.onCloseCallFlinch();
  }

  public update(dt: number, p: PlayerSenseSnapshot, isGrabbed: boolean): void {
    this.elapsed += dt;
    if (this.closeCallCooldown > 0) {
      this.closeCallCooldown = Math.max(0, this.closeCallCooldown - dt);
    }

    let targetChase = isGrabbed ? 1.0 : 0;
    let maxBehind = 0;

    const list = this.enemies.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.isAlive() || !e.climaxAwakened || !e.rig.root.visible) continue;
      const st = e.state;
      const pursuing =
        st === 'chase' ||
        st === 'flank' ||
        st === 'attack' ||
        st === 'bash_door' ||
        st === 'grabbing';
      if (!pursuing) continue;

      const dx = e.position.x - p.x;
      const dz = e.position.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > CHASE_MAX_DIST) continue;

      // Smooth ramp 16m -> 6m (0.18..0.62), peaking sharply < 6m (0.62..1.0)
      let c = 0;
      if (dist <= 6.0) {
        c = 0.62 + (1 - dist / 6.0) * 0.38;
      } else {
        c = 0.18 + (1 - (dist - 6.0) / (CHASE_MAX_DIST - 6.0)) * 0.44;
      }
      if (st === 'grabbing') c = 1.0;
      if (c > targetChase) targetChase = c;

      // Enemy closing in < 4.5m behind player -> micro-tracking flutter without blinding sight
      if (dist < 4.5 && dist > 0.01) {
        const dot = (dx * p.fwdX + dz * p.fwdZ) / dist;
        if (dot < -0.15) {
          const b = (1 - dist / 4.5) * Math.min(1, (-dot - 0.15) / 0.65);
          if (b > maxBehind) maxBehind = b;
        }
      }
    }

    // Fast escalation on pursuit, smooth 4.5s decay after breaking LOS
    if (targetChase > this.chaseIntensity) {
      const rise = 1 - Math.exp(-4.6 * dt);
      this.chaseIntensity += (targetChase - this.chaseIntensity) * rise;
    } else {
      const decayStep = dt / CHASE_DECAY_SEC;
      this.chaseIntensity = Math.max(targetChase, this.chaseIntensity - decayStep);
    }

    this.behindDanger += (maxBehind - this.behindDanger) * (1 - Math.exp(-6 * dt));

    // Dynamic FOV expansion (+4.5 deg max scaled by chase intensity & sprinting)
    const sprintFactor = p.isSprinting ? 1.0 : 0.42;
    const targetFov = isGrabbed ? -2.5 : this.chaseIntensity * 4.5 * sprintFactor;
    this.fovOffset += (targetFov - this.fovOffset) * (1 - Math.exp(-5.2 * dt));

    // Frantic turn-roll amplification during pursuit
    const targetRollBoost = this.chaseIntensity * (p.isSprinting ? 1.0 : 0.6);
    this.turnRollBoost += (targetRollBoost - this.turnRollBoost) * (1 - Math.exp(-6.0 * dt));

    // Feed VHS shader & dynamic chase soundscapes
    const vhsChase = Math.min(1, this.chaseIntensity * 0.8 + this.behindDanger * 0.45);
    this.vhs.setChaseIntensity(vhsChase);
    this.sound.setChaseState(this.chaseIntensity, p.isHidden, p.holdingBreath);
  }

  public reset(): void {
    this.chaseIntensity = 0;
    this.fovOffset = 0;
    this.turnRollBoost = 0;
    this.behindDanger = 0;
    this.lastClosedDoorId = '';
    this.lastClosedDoorAt = -99;
    this.closeCallCooldown = 0;
    this.vhs.setChaseIntensity(0);
    this.sound.setChaseState(0, false, false);
  }

  public dispose(): void {
    for (let i = 0; i < this.unsubs.length; i++) this.unsubs[i]();
    this.unsubs.length = 0;
  }
}
