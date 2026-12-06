import type { SoundEngine } from '../audio/SoundEngine';
import type { PlayerSenseSnapshot } from '../entities/EnemyBase';
import type { EnemyManager } from '../entities/EnemyManager';
import type { LevelBuilder } from '../world/LevelBuilder';
import type { Anomalies, AnomalyKind } from './Anomalies';
import type { VhsEffect } from './VhsEffect';

export type DirectorPhase = 'CALM' | 'BUILDUP' | 'PEAK' | 'RELEASE';

export interface DirectorTelemetry {
  phase: DirectorPhase;
  tension: number;
  cooldownRemaining: number;
  lastAnomaly: string;
  campTimer: number;
  vulnerable: boolean;
}

const ALL_BUILDUP_ANOMALIES: readonly AnomalyKind[] = [
  'look_away_shift',
  'electrical_sabotage',
  'phantom_audio',
  'door_event',
  'watcher_sighting',
  'radio_hijack',
];

const PSYCH_BIASED_ANOMALIES: readonly AnomalyKind[] = [
  'phantom_audio',
  'watcher_sighting',
  'radio_hijack',
  'look_away_shift',
  'door_event',
];

/**
 * Dynamic Fear Director implementing a 4-state anti-spam horror pacing loop:
 * CALM (0-25) -> BUILDUP (26-65) -> PEAK (66-100) -> RELEASE (22-38s forced recovery).
 */
export class FearDirector {
  public phase: DirectorPhase = 'CALM';
  public tension = 10;
  public lastAnomaly = 'None';

  private releaseTimer = 0;
  private buildupCooldown = 14.0;
  private lastAnomalyKind: AnomalyKind | null = null;
  private peakFiredThisCycle = false;

  // Behavioral telemetry state (zero per-frame allocations)
  private campAnchorX = 0;
  private campAnchorZ = 0;
  private campAnchorInit = false;
  private campTimer = 0;
  private antiCampActionCooldown = 0;
  private sprintDuration = 0;
  private isPlayerVulnerable = false;

  private readonly telemetryScratch: DirectorTelemetry = {
    phase: 'CALM',
    tension: 10,
    cooldownRemaining: 0,
    lastAnomaly: 'None',
    campTimer: 0,
    vulnerable: false,
  };

  constructor(
    private readonly anomalies: Anomalies,
    private readonly enemies: EnemyManager,
    private readonly level: LevelBuilder,
    private readonly sound: SoundEngine,
    private readonly vhs: VhsEffect
  ) {}

  public update(dt: number, p: PlayerSenseSnapshot, health: number): void {
    this.anomalies.update(dt, p);

    // Pause random horror director escalations during the scripted 35s Zone 5 exit climax
    if (this.level.climaxActive) {
      return;
    }

    // 1. Evaluate player vulnerability (low battery < 20%, low HP < 40, or walking in darkness)
    this.isPlayerVulnerable = p.flashlightBattery < 20 || health < 40 || !p.flashlightOn;

    // 2. Anti-camping tracker (staying within 4m radius for > 30s)
    if (!this.campAnchorInit) {
      this.campAnchorX = p.x;
      this.campAnchorZ = p.z;
      this.campAnchorInit = true;
    } else {
      const movedFromAnchor = Math.hypot(p.x - this.campAnchorX, p.z - this.campAnchorZ);
      if (movedFromAnchor > 4.0) {
        this.campAnchorX = p.x;
        this.campAnchorZ = p.z;
        this.campTimer = 0;
      } else if (!p.isHidden) {
        this.campTimer += dt;
      }
    }
    if (this.antiCampActionCooldown > 0) {
      this.antiCampActionCooldown = Math.max(0, this.antiCampActionCooldown - dt);
    }

    // 3. Sprinting penalty tracker
    if (p.isSprinting) {
      this.sprintDuration += dt;
    } else {
      this.sprintDuration = Math.max(0, this.sprintDuration - dt * 1.6);
    }

    // 4. RELEASE phase: mandatory 22-38s cooldown & recovery (zero forced scares)
    if (this.phase === 'RELEASE') {
      this.releaseTimer = Math.max(0, this.releaseTimer - dt);
      this.tension = Math.max(12, this.tension - dt * 2.8);
      if (this.releaseTimer <= 0 && this.tension <= 24) {
        this.phase = 'CALM';
        this.peakFiredThisCycle = false;
        this.buildupCooldown = 14 + Math.random() * 6;
      }
      return;
    }

    // 5. Compute live tension delta from pacing + behavioral telemetry + enemy danger
    const enemyDanger = this.enemies.getActiveDangerLevel();
    let tensionDelta = 0.65; // slow organic dread climb while exploring

    if (p.isHidden) {
      // Hiding in darkness slows buildup unless an enemy is close
      tensionDelta = enemyDanger > 0.25 ? enemyDanger * 3.5 : -0.35;
    } else {
      if (this.sprintDuration > 1.5) {
        tensionDelta += 3.2; // sustained sprinting spikes tension faster
      }
      if (enemyDanger > 0.1) {
        tensionDelta += enemyDanger * 5.2;
      }
      if (this.campTimer > 30) {
        tensionDelta += 2.4;
        if (this.antiCampActionCooldown <= 0) {
          this.handleAntiCampDispatch(p);
        }
      }
    }

    this.tension = Math.max(0, Math.min(100, this.tension + tensionDelta * dt));

    // 6. State machine transitions & phase behaviors
    if (this.tension <= 25) {
      this.phase = 'CALM';
      // Strategic silence & scavenging — zero forced jump scares
      return;
    }

    if (this.tension < 66) {
      this.phase = 'BUILDUP';
      this.buildupCooldown -= dt;
      if (this.buildupCooldown <= 0 && !p.isHidden) {
        this.triggerBuildupAnomaly(p, false);
        this.buildupCooldown = 14.5 + Math.random() * 8.5;
      }
      return;
    }

    // PEAK (66-100): orchestrate ONE high-impact peak event, then enter RELEASE (22-38s)
    this.phase = 'PEAK';
    if (!this.peakFiredThisCycle) {
      this.peakFiredThisCycle = true;
      this.triggerPeakEvent(p);
      this.phase = 'RELEASE';
      this.releaseTimer = 22 + Math.random() * 16; // 22-38s forced cooldown
    }
  }

  private handleAntiCampDispatch(p: PlayerSenseSnapshot): void {
    this.antiCampActionCooldown = 30.0;
    if (this.isPlayerVulnerable) {
      // Vulnerable players get an eerie directional lure rather than an unfair ambush
      this.lastAnomaly = `Anti-Camp: ${this.anomalies.triggerPhantomAudio(p)}`;
      return;
    }
    const dispatched = this.enemies.directThreatNearPlayer(p.x, p.z, p.fwdX, p.fwdZ, false);
    if (dispatched) {
      this.lastAnomaly = `Anti-Camp: ${dispatched} Investigating`;
    } else {
      this.lastAnomaly = `Anti-Camp: ${this.anomalies.triggerDoorSlamOrKnocks(p)}`;
    }
  }

  private triggerBuildupAnomaly(p: PlayerSenseSnapshot, forced: boolean): string {
    const pool = this.isPlayerVulnerable ? PSYCH_BIASED_ANOMALIES : ALL_BUILDUP_ANOMALIES;

    // Pick an anomaly kind that differs from the last triggered kind (anti-repetition)
    let chosen: AnomalyKind = pool[Math.floor(Math.random() * pool.length)];
    for (let tries = 0; tries < 4 && chosen === this.lastAnomalyKind; tries++) {
      chosen = pool[Math.floor(Math.random() * pool.length)];
    }

    let label: string | null = null;
    switch (chosen) {
      case 'look_away_shift':
        label = this.anomalies.triggerLookAwayShift(p);
        break;
      case 'electrical_sabotage':
        label = this.anomalies.triggerElectricalSabotage(p);
        break;
      case 'phantom_audio':
        label = this.anomalies.triggerPhantomAudio(p);
        break;
      case 'door_event':
        label = this.anomalies.triggerDoorSlamOrKnocks(p);
        break;
      case 'watcher_sighting':
        label = this.anomalies.triggerWatcherAppearance(p);
        if (!label) label = this.anomalies.triggerRadioHijack();
        break;
      case 'radio_hijack':
        label = this.anomalies.triggerRadioHijack();
        break;
    }

    this.lastAnomalyKind = chosen;
    this.lastAnomaly = forced ? `[FORCED] ${label}` : label;
    if (!forced) {
      this.tension = Math.min(64, this.tension + 4.5);
    }
    return this.lastAnomaly;
  }

  private triggerPeakEvent(p: PlayerSenseSnapshot): void {
    // Vulnerability awareness: prefer psychological blackout + Watcher rather than instant-kill ambush
    const preferBlackout = this.isPlayerVulnerable || Math.random() < 0.42;

    if (preferBlackout) {
      this.level.triggerGlobalBlackout(8.5);
      this.sound.triggerSilenceDrop(2300);
      this.vhs.triggerInterference(0.76, 850);
      const spawnedWatcher = this.anomalies.triggerWatcherAppearance(p);
      this.lastAnomaly = spawnedWatcher
        ? 'PEAK: Breaker Blackout + Watcher'
        : 'PEAK: Breaker Blackout + Silence Drop';
      return;
    }

    const hunter = this.enemies.directThreatNearPlayer(p.x, p.z, p.fwdX, p.fwdZ, true);
    this.sound.triggerSilenceDrop(1600);
    this.vhs.triggerInterference(0.58, 620);
    if (hunter) {
      this.lastAnomaly = `PEAK: ${hunter} Ambush`;
    } else {
      this.level.triggerGlobalBlackout(7.5);
      this.lastAnomaly = 'PEAK: Corridor Blackout Surge';
    }
  }

  /** Dev hotkey [F6]: immediately fires one curated BUILDUP anomaly */
  public forceBuildupAnomaly(p: PlayerSenseSnapshot): string {
    return this.triggerBuildupAnomaly(p, true);
  }

  /** Immediately escalates or reduces tension (e.g. Zone 4 tunnel breakers, climax) */
  public addTension(delta: number): void {
    this.tension = Math.max(0, Math.min(100, this.tension + delta));
    if (this.phase === 'RELEASE' && delta >= 15) {
      this.releaseTimer = Math.min(this.releaseTimer, 4.0);
    }
  }

  /** Dev hotkey [F7]: immediately spawns The Watcher ahead of the player */
  public forceWatcherAhead(p: PlayerSenseSnapshot): boolean {
    const label = this.anomalies.triggerWatcherAppearance(p);
    if (label) {
      this.lastAnomaly = `[FORCED] ${label}`;
      return true;
    }
    this.lastAnomaly = '[FORCED] Watcher (No Clear Node)';
    return false;
  }

  public getTelemetry(): DirectorTelemetry {
    this.telemetryScratch.phase = this.phase;
    this.telemetryScratch.tension = this.tension;
    this.telemetryScratch.cooldownRemaining =
      this.phase === 'RELEASE' ? this.releaseTimer : this.phase === 'BUILDUP' ? this.buildupCooldown : 0;
    this.telemetryScratch.lastAnomaly = this.lastAnomaly;
    this.telemetryScratch.campTimer = this.campTimer;
    this.telemetryScratch.vulnerable = this.isPlayerVulnerable;
    return this.telemetryScratch;
  }

  public reset(): void {
    this.phase = 'CALM';
    this.tension = 10;
    this.lastAnomaly = 'None';
    this.releaseTimer = 0;
    this.buildupCooldown = 14.0;
    this.lastAnomalyKind = null;
    this.peakFiredThisCycle = false;
    this.campAnchorInit = false;
    this.campTimer = 0;
    this.antiCampActionCooldown = 0;
    this.sprintDuration = 0;
    this.anomalies.reset();
  }
}
