import type { CollisionGrid } from '../core/CollisionGrid';
import type { HospitalZoneId } from '../core/EventBus';
import {
  BREAKER_BOX_POS,
  EXIT_LEVER_POS,
  LIGHT_FIXTURES,
  MORGUE_KEYCARD_POS,
  TUNNEL_BREAKERS,
} from '../world/MapData';
import { ZONE_ACOUSTICS, type NoiseBuffers, type SoundPosition } from './SoundTypes';

export interface VoiceBudgetController {
  tryAcquire(priority: 'normal' | 'high'): boolean;
  release(): void;
}

export interface AudioBreadcrumbState {
  hasRadio: boolean;
  hasFlashlight: boolean;
  breakerZ1Powered: boolean;
  hasKeycard: boolean;
  morgueUnlocked: boolean;
  tunnelBreakersMask: number;
  currentZoneId: HospitalZoneId;
  climaxActive: boolean;
}

const RADIO_WORLD_POS: SoundPosition = { x: 2.75, y: 0.86, z: 6.1 };

/**
 * Manages continuous procedural horror soundscapes:
 * 1. Zone-adaptive room drone (42-68 Hz brown rumble + detuned air-vent resonance)
 * 2. 3D positional fluorescent ballast 60Hz/120Hz hum + flicker crackle
 * 3. 3D/pocket Haunted Radio 104.7 MHz loop (AM static + 3-tone beacon + garbled formant voice)
 * 4. Exhausted breathing loop (< 30% stamina)
 * 5. Dynamic heartbeat dual-thump (62-138 BPM driven by danger level)
 * 6. Silence drop ducking bus
 */
export class Soundscapes {
  private readonly ambientBus: GainNode;
  private readonly droneGain: GainNode;
  private readonly rumbleFilter: BiquadFilterNode;
  private readonly ventOscA: OscillatorNode;
  private readonly ventOscB: OscillatorNode;

  private readonly buzzPanner: PannerNode;
  private readonly buzzOccl: BiquadFilterNode;
  private readonly buzzGain: GainNode;

  private readonly radioPanner: PannerNode;
  private readonly radioOccl: BiquadFilterNode;
  private readonly radioGain: GainNode;
  private readonly radioVoiceOsc: OscillatorNode;
  private readonly radioFormant1: BiquadFilterNode;
  private readonly radioFormant2: BiquadFilterNode;
  private readonly radioVoiceGain: GainNode;
  private readonly radioToneOsc: OscillatorNode;
  private readonly radioToneGain: GainNode;

  private readonly breathGain: GainNode;
  private readonly breathFilter: BiquadFilterNode;
  private readonly tunnelHumGain: GainNode;
  private readonly tunnelHumOsc: OscillatorNode;
  private readonly climaxShutterGain: GainNode;

  // Reusable single-panner HRTF bus for nearest unpowered breaker 60Hz relay hum + static ticks
  private readonly relayPanner: PannerNode;
  private readonly relayOccl: BiquadFilterNode;
  private readonly relayGain: GainNode;

  // Phase 11: Bowed-metal horror chase drone (crossfades smoothly when chaseIntensity > 0.2)
  private readonly chaseDroneGain: GainNode;
  private readonly chaseDroneBpA: BiquadFilterNode;
  private readonly chaseDroneBpB: BiquadFilterNode;

  private readonly continuousSources: AudioScheduledSourceNode[] = [];
  private readonly nodes: AudioNode[] = [];

  private radioCarried = false;
  private dangerLevel = 0;
  private chaseIntensity = 0;
  private playerHidden = false;
  private playerHoldingBreath = false;
  private tunnelHumLevel = 0;
  private climaxActive = false;
  private climaxProgress = 0;
  private climaxAlarmTimer = 0.8;
  private climaxMimicTimer = 1.4;
  private heartbeatTimer = 0.6;
  private radioBeaconTimer = 2.2;
  private radioVoiceTimer = 5.4;
  private breathPhase = 0;
  private silenceDropUntil = 0;
  private radioHijackUntil = 0;
  private occlusionAccum = 0;

  private hasActiveRelay = false;
  private relayTickTimer = 2.2;
  private nightstandBeepTimer = 2.4;
  private triageBeepTimer = 3.2;
  private leverChimeTimer = 2.0;

  constructor(
    private readonly ctx: AudioContext,
    private readonly buffers: NoiseBuffers,
    private readonly dryBus: GainNode,
    private readonly reverbSend: GainNode,
    private readonly voiceBudget?: VoiceBudgetController
  ) {
    const now = ctx.currentTime;

    // Dedicated ambient bus so triggerSilenceDrop() ducks drone + buzz cleanly
    this.ambientBus = this.track(ctx.createGain());
    this.ambientBus.gain.value = 1.0;
    this.ambientBus.connect(this.dryBus);

    // 1. Zone-adaptive brown-noise rumble (42-68 Hz) + detuned air-vent resonance
    this.droneGain = this.track(ctx.createGain());
    this.droneGain.gain.value = ZONE_ACOUSTICS.z1_ward.droneGain;
    this.droneGain.connect(this.ambientBus);

    const brownSrc = this.trackSrc(ctx.createBufferSource());
    brownSrc.buffer = buffers.brown;
    brownSrc.loop = true;
    this.rumbleFilter = this.track(ctx.createBiquadFilter());
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = ZONE_ACOUSTICS.z1_ward.rumbleHz;
    this.rumbleFilter.Q.value = 1.9;
    brownSrc.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.droneGain);
    brownSrc.start(now);

    this.ventOscA = this.trackSrc(ctx.createOscillator());
    this.ventOscB = this.trackSrc(ctx.createOscillator());
    this.ventOscA.type = 'sine';
    this.ventOscB.type = 'triangle';
    this.ventOscA.frequency.value = ZONE_ACOUSTICS.z1_ward.ventHz;
    this.ventOscB.frequency.value = ZONE_ACOUSTICS.z1_ward.ventHz + ZONE_ACOUSTICS.z1_ward.detuneHz;
    const ventFilter = this.track(ctx.createBiquadFilter());
    ventFilter.type = 'bandpass';
    ventFilter.frequency.value = 120;
    ventFilter.Q.value = 4.5;
    const ventGain = this.track(ctx.createGain());
    ventGain.gain.value = 0.055;
    this.ventOscA.connect(ventFilter);
    this.ventOscB.connect(ventFilter);
    ventFilter.connect(ventGain);
    ventGain.connect(this.droneGain);
    this.ventOscA.start(now);
    this.ventOscB.start(now);

    // 2. 3D positional fluorescent ballast 60Hz/120Hz hum
    this.buzzPanner = this.createHrtfPanner(1.2, 16);
    this.buzzOccl = this.track(ctx.createBiquadFilter());
    this.buzzOccl.type = 'lowpass';
    this.buzzOccl.frequency.value = 14000;
    this.buzzGain = this.track(ctx.createGain());
    this.buzzGain.gain.value = 0.048;

    const buzz60 = this.trackSrc(ctx.createOscillator());
    const buzz120 = this.trackSrc(ctx.createOscillator());
    buzz60.type = 'sawtooth';
    buzz120.type = 'square';
    buzz60.frequency.value = 60;
    buzz120.frequency.value = 120;
    const buzzBp = this.track(ctx.createBiquadFilter());
    buzzBp.type = 'bandpass';
    buzzBp.frequency.value = 240;
    buzzBp.Q.value = 2.8;
    buzz60.connect(buzzBp);
    buzz120.connect(buzzBp);
    buzzBp.connect(this.buzzOccl);
    this.buzzOccl.connect(this.buzzGain);
    this.buzzGain.connect(this.buzzPanner);
    this.buzzPanner.connect(this.ambientBus);
    buzz60.start(now);
    buzz120.start(now);

    // 3. Haunted Radio Loop (104.7 MHz)
    this.radioPanner = this.createHrtfPanner(1.4, 24);
    this.setPannerPos(this.radioPanner, RADIO_WORLD_POS.x, RADIO_WORLD_POS.y, RADIO_WORLD_POS.z, now);
    this.radioOccl = this.track(ctx.createBiquadFilter());
    this.radioOccl.type = 'lowpass';
    this.radioOccl.frequency.value = 14000;
    this.radioGain = this.track(ctx.createGain());
    this.radioGain.gain.value = 0.16;

    const staticSrc = this.trackSrc(ctx.createBufferSource());
    staticSrc.buffer = buffers.pink;
    staticSrc.loop = true;
    const amBand = this.track(ctx.createBiquadFilter());
    amBand.type = 'bandpass';
    amBand.frequency.value = 1650;
    amBand.Q.value = 1.4;
    const staticGain = this.track(ctx.createGain());
    staticGain.gain.value = 0.15;
    staticSrc.connect(amBand);
    amBand.connect(staticGain);
    staticGain.connect(this.radioOccl);
    staticSrc.start(now);

    // 3-tone evacuation beacon oscillator
    this.radioToneOsc = this.trackSrc(ctx.createOscillator());
    this.radioToneOsc.type = 'sine';
    this.radioToneOsc.frequency.value = 587;
    this.radioToneGain = this.track(ctx.createGain());
    this.radioToneGain.gain.value = 0.0001;
    this.radioToneOsc.connect(this.radioToneGain);
    this.radioToneGain.connect(this.radioOccl);
    this.radioToneOsc.start(now);

    // Garbled formant-filtered voice carrier
    this.radioVoiceOsc = this.trackSrc(ctx.createOscillator());
    this.radioVoiceOsc.type = 'sawtooth';
    this.radioVoiceOsc.frequency.value = 132;
    this.radioFormant1 = this.track(ctx.createBiquadFilter());
    this.radioFormant1.type = 'bandpass';
    this.radioFormant1.frequency.value = 540;
    this.radioFormant1.Q.value = 5.5;
    this.radioFormant2 = this.track(ctx.createBiquadFilter());
    this.radioFormant2.type = 'bandpass';
    this.radioFormant2.frequency.value = 1480;
    this.radioFormant2.Q.value = 6.0;
    this.radioVoiceGain = this.track(ctx.createGain());
    this.radioVoiceGain.gain.value = 0.0001;
    this.radioVoiceOsc.connect(this.radioFormant1);
    this.radioVoiceOsc.connect(this.radioFormant2);
    this.radioFormant1.connect(this.radioVoiceGain);
    this.radioFormant2.connect(this.radioVoiceGain);
    this.radioVoiceGain.connect(this.radioOccl);
    this.radioVoiceOsc.start(now);

    const radioRevSend = this.track(ctx.createGain());
    radioRevSend.gain.value = 0.34;
    this.radioOccl.connect(this.radioGain);
    this.radioGain.connect(this.radioPanner);
    this.radioPanner.connect(this.dryBus);
    this.radioGain.connect(radioRevSend);
    radioRevSend.connect(this.reverbSend);

    // 4. Exhausted breathing loop (< 30% stamina)
    const breathSrc = this.trackSrc(ctx.createBufferSource());
    breathSrc.buffer = buffers.pink;
    breathSrc.loop = true;
    this.breathFilter = this.track(ctx.createBiquadFilter());
    this.breathFilter.type = 'bandpass';
    this.breathFilter.frequency.value = 680;
    this.breathFilter.Q.value = 2.4;
    this.breathGain = this.track(ctx.createGain());
    this.breathGain.gain.value = 0.0001;
    breathSrc.connect(this.breathFilter);
    this.breathFilter.connect(this.breathGain);
    this.breathGain.connect(this.dryBus);
    breathSrc.start(now);

    // 5. Zone 4 escalating auxiliary generator hum
    this.tunnelHumOsc = this.trackSrc(ctx.createOscillator());
    this.tunnelHumOsc.type = 'sawtooth';
    this.tunnelHumOsc.frequency.value = 55;
    const humLp = this.track(ctx.createBiquadFilter());
    humLp.type = 'lowpass';
    humLp.frequency.value = 185;
    this.tunnelHumGain = this.track(ctx.createGain());
    this.tunnelHumGain.gain.value = 0.0001;
    this.tunnelHumOsc.connect(humLp);
    humLp.connect(this.tunnelHumGain);
    this.tunnelHumGain.connect(this.ambientBus);
    this.tunnelHumOsc.start(now);

    // 6. Zone 5 hydraulic emergency shutter grind bus
    const grindSrc = this.trackSrc(ctx.createBufferSource());
    grindSrc.buffer = buffers.brown;
    grindSrc.loop = true;
    const grindBp = this.track(ctx.createBiquadFilter());
    grindBp.type = 'bandpass';
    grindBp.frequency.value = 165;
    grindBp.Q.value = 2.2;
    this.climaxShutterGain = this.track(ctx.createGain());
    this.climaxShutterGain.gain.value = 0.0001;
    grindSrc.connect(grindBp);
    grindBp.connect(this.climaxShutterGain);
    this.climaxShutterGain.connect(this.dryBus);
    grindSrc.start(now);

    // 7. Directional 60Hz/180Hz unpowered breaker relay hum (single reusable HRTF PannerNode)
    this.relayPanner = this.createHrtfPanner(1.0, 9.5);
    this.relayOccl = this.track(ctx.createBiquadFilter());
    this.relayOccl.type = 'lowpass';
    this.relayOccl.frequency.value = 14000;
    this.relayGain = this.track(ctx.createGain());
    this.relayGain.gain.value = 0.0001;

    const relay60 = this.trackSrc(ctx.createOscillator());
    const relay180 = this.trackSrc(ctx.createOscillator());
    relay60.type = 'sawtooth';
    relay180.type = 'triangle';
    relay60.frequency.value = 60;
    relay180.frequency.value = 180;
    const relayBp = this.track(ctx.createBiquadFilter());
    relayBp.type = 'bandpass';
    relayBp.frequency.value = 210;
    relayBp.Q.value = 2.2;
    relay60.connect(relayBp);
    relay180.connect(relayBp);
    relayBp.connect(this.relayOccl);
    this.relayOccl.connect(this.relayGain);
    this.relayGain.connect(this.relayPanner);
    this.relayPanner.connect(this.ambientBus);
    relay60.start(now);
    relay180.start(now);

    // 8. Bowed-metal horror chase tension drone (2 detuned metallic carriers + resonant bandpass)
    const chaseOscA = this.trackSrc(ctx.createOscillator());
    const chaseOscB = this.trackSrc(ctx.createOscillator());
    chaseOscA.type = 'sawtooth';
    chaseOscB.type = 'triangle';
    chaseOscA.frequency.value = 134;
    chaseOscB.frequency.value = 191.5; // dissonant tritone/metallic interval

    this.chaseDroneBpA = this.track(ctx.createBiquadFilter());
    this.chaseDroneBpA.type = 'bandpass';
    this.chaseDroneBpA.frequency.value = 268;
    this.chaseDroneBpA.Q.value = 7.5;

    this.chaseDroneBpB = this.track(ctx.createBiquadFilter());
    this.chaseDroneBpB.type = 'bandpass';
    this.chaseDroneBpB.frequency.value = 381;
    this.chaseDroneBpB.Q.value = 8.0;

    this.chaseDroneGain = this.track(ctx.createGain());
    this.chaseDroneGain.gain.value = 0.0001;

    const chaseWet = this.track(ctx.createGain());
    chaseWet.gain.value = 0.45;

    chaseOscA.connect(this.chaseDroneBpA);
    chaseOscB.connect(this.chaseDroneBpB);
    this.chaseDroneBpA.connect(this.chaseDroneGain);
    this.chaseDroneBpB.connect(this.chaseDroneGain);
    this.chaseDroneGain.connect(this.dryBus);
    this.chaseDroneGain.connect(chaseWet);
    chaseWet.connect(this.reverbSend);
    chaseOscA.start(now);
    chaseOscB.start(now);
  }

  public setZone(zoneId: string): void {
    const profile = ZONE_ACOUSTICS[zoneId] ?? ZONE_ACOUSTICS.z1_ward;
    const now = this.ctx.currentTime;
    this.rumbleFilter.frequency.setTargetAtTime(profile.rumbleHz, now, 0.75);
    this.ventOscA.frequency.setTargetAtTime(profile.ventHz, now, 0.85);
    this.ventOscB.frequency.setTargetAtTime(profile.ventHz + profile.detuneHz, now, 0.85);
    this.droneGain.gain.setTargetAtTime(profile.droneGain, now, 0.75);
  }

  public setRadioCarried(carried: boolean): void {
    this.radioCarried = carried;
  }

  public setDangerLevel(level01: number): void {
    this.dangerLevel = Math.max(0, Math.min(1, level01));
  }

  public setChaseState(chaseIntensity: number, isHidden: boolean, holdingBreath: boolean): void {
    this.chaseIntensity = Math.max(0, Math.min(1, chaseIntensity));
    this.playerHidden = isHidden;
    this.playerHoldingBreath = holdingBreath;
  }

  /**
   * Brief ears-ringing tinnitus tone + temporary ambient duck after a visceral grab bite.
   */
  public triggerBiteRing(): void {
    const now = this.ctx.currentTime;
    this.triggerSilenceDrop(1650);
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('high')) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(3180, now);
    osc.frequency.exponentialRampToValueAtTime(2940, now + 1.85);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.9);
    osc.connect(g);
    g.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 1.95);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
      this.voiceBudget?.release();
    };
  }

  public setTunnelHumLevel(level01: number): void {
    this.tunnelHumLevel = Math.max(0, Math.min(1, level01));
    const now = this.ctx.currentTime;
    this.tunnelHumOsc.frequency.setTargetAtTime(55 + this.tunnelHumLevel * 38, now, 0.5);
    this.tunnelHumGain.gain.setTargetAtTime(
      this.tunnelHumLevel > 0.01 ? 0.03 + this.tunnelHumLevel * 0.085 : 0.0001,
      now,
      0.45
    );
  }

  public setClimaxState(active: boolean, progress01: number): void {
    this.climaxActive = active;
    this.climaxProgress = Math.max(0, Math.min(1, progress01));
    const now = this.ctx.currentTime;
    this.climaxShutterGain.gain.setTargetAtTime(
      active ? 0.14 + this.climaxProgress * 0.08 : 0.0001,
      now,
      0.25
    );
  }

  public playEndingSting(): void {
    const now = this.ctx.currentTime;
    this.climaxActive = false;
    this.climaxShutterGain.gain.setTargetAtTime(0.0001, now, 0.08);
    this.tunnelHumGain.gain.setTargetAtTime(0.0001, now, 0.1);
    // Abrupt dead static cutoff on radio & ambient bus
    this.radioHijackUntil = now + 5.0;
    this.radioGain.gain.cancelScheduledValues(now);
    this.radioGain.gain.setValueAtTime(0.32, now);
    this.radioGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    this.triggerSilenceDrop(3800);

    // Ambiguous low-frequency sub-harmonic sting after 0.25s silence beat
    const subOsc = this.ctx.createOscillator();
    const subOsc2 = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc2.type = 'triangle';
    subOsc.frequency.setValueAtTime(52, now + 0.25);
    subOsc.frequency.exponentialRampToValueAtTime(34, now + 3.1);
    subOsc2.frequency.setValueAtTime(77.8, now + 0.25); // unsettling minor-second/tritone beating
    subOsc2.frequency.exponentialRampToValueAtTime(49, now + 3.1);
    g.gain.setValueAtTime(0.0001, now + 0.25);
    g.gain.linearRampToValueAtTime(0.36, now + 0.42);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 3.25);
    subOsc.connect(g);
    subOsc2.connect(g);
    g.connect(this.dryBus);
    g.connect(this.reverbSend);
    subOsc.start(now + 0.25);
    subOsc2.start(now + 0.25);
    subOsc.stop(now + 3.3);
    subOsc2.stop(now + 3.3);
    subOsc.onended = () => {
      subOsc.disconnect();
      subOsc2.disconnect();
      g.disconnect();
    };
  }

  public triggerSilenceDrop(durationMs: number): void {
    const durSec = Math.max(0.6, Math.min(4.0, durationMs * 0.001));
    const now = this.ctx.currentTime;
    this.silenceDropUntil = Math.max(this.silenceDropUntil, now + durSec);
    this.ambientBus.gain.cancelScheduledValues(now);
    this.ambientBus.gain.setTargetAtTime(0.05, now, 0.06);
  }

  /**
   * Hijacks the 104.7 MHz radio carrier for ~2 seconds with either reversed-cadence
   * static/breathing bursts or dead carrier silence.
   */
  public triggerRadioHijack(durationMs = 2000): 'breathing' | 'reversed_static' | 'dead_carrier' {
    const now = this.ctx.currentTime;
    const durSec = Math.max(1.2, Math.min(3.5, durationMs * 0.001));
    this.radioHijackUntil = Math.max(this.radioHijackUntil, now + durSec);
    this.radioBeaconTimer = Math.max(this.radioBeaconTimer, durSec + 1.5);
    this.radioVoiceTimer = Math.max(this.radioVoiceTimer, durSec + 2.0);

    const roll = Math.random();
    if (roll < 0.34) {
      // Dead carrier drop — eerie sudden cutoff
      this.radioGain.gain.cancelScheduledValues(now);
      this.radioGain.gain.setTargetAtTime(0.001, now, 0.03);
      return 'dead_carrier';
    }

    if (roll < 0.68) {
      // Heavy breathing over the speaker (2 slow rasping breaths routed into radioOccl)
      for (let i = 0; i < 2; i++) {
        if (this.voiceBudget && !this.voiceBudget.tryAcquire('normal')) continue;
        const t0 = now + i * 0.92;
        const src = this.ctx.createBufferSource();
        src.buffer = this.buffers.pink;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(760, t0);
        bp.frequency.linearRampToValueAtTime(1180, t0 + 0.45);
        bp.Q.value = 3.2;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.55, t0 + 0.36);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.84);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.radioOccl);
        src.start(t0, Math.random() * 0.6, 0.88);
        src.onended = () => {
          src.disconnect();
          bp.disconnect();
          g.disconnect();
          this.voiceBudget?.release();
        };
      }
      return 'breathing';
    }

    // Reversed-envelope static cadence swells
    for (let i = 0; i < 3; i++) {
      if (this.voiceBudget && !this.voiceBudget.tryAcquire('normal')) continue;
      const t0 = now + i * 0.56;
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffers.white;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1250 + i * 320, t0);
      bp.Q.value = 2.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.45, t0 + 0.42);
      g.gain.linearRampToValueAtTime(0.0001, t0 + 0.46);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.radioOccl);
      src.start(t0, Math.random() * 0.8, 0.48);
      src.onended = () => {
        src.disconnect();
        bp.disconnect();
        g.disconnect();
        this.voiceBudget?.release();
      };
    }
    return 'reversed_static';
  }

  public update(
    dt: number,
    elapsed: number,
    listenerX: number,
    listenerY: number,
    listenerZ: number,
    stamina: number,
    collisionGrid: CollisionGrid,
    isFixtureBlackedOut?: (index: number) => boolean,
    breadcrumbs?: AudioBreadcrumbState
  ): void {
    const now = this.ctx.currentTime;

    // Restore ambient bus after silence drop expires
    if (this.silenceDropUntil > 0 && now >= this.silenceDropUntil) {
      this.silenceDropUntil = 0;
      this.ambientBus.gain.setTargetAtTime(1.0, now, 0.45);
    }

    // Throttle occlusion updates to ~10Hz (zero allocations)
    this.occlusionAccum += dt;
    if (this.occlusionAccum >= 0.1) {
      this.occlusionAccum = 0;
      this.updateFixtureBuzz(elapsed, listenerX, listenerZ, collisionGrid, now, isFixtureBlackedOut);
      this.updateRadioSpatial(listenerX, listenerY, listenerZ, collisionGrid, now);
      this.updateRelaySpatial(listenerX, listenerZ, collisionGrid, now, breadcrumbs);
    }

    // Spatial Audio Breadcrumbs (subtly draw ear toward uncollected key objectives)
    if (breadcrumbs) {
      if (this.hasActiveRelay) {
        this.relayTickTimer -= dt;
        if (this.relayTickTimer <= 0) {
          this.relayTickTimer = 2.6 + Math.random() * 1.8;
          this.triggerRelayStaticTick(now);
        }
      }

      if (!breadcrumbs.hasFlashlight && !breadcrumbs.hasRadio) {
        const rdx = RADIO_WORLD_POS.x - listenerX;
        const rdz = RADIO_WORLD_POS.z - listenerZ;
        if (rdx * rdx + rdz * rdz <= 10 * 10) {
          this.nightstandBeepTimer -= dt;
          if (this.nightstandBeepTimer <= 0) {
            this.nightstandBeepTimer = 3.4;
            this.triggerNightstandCarrierBeep(now);
          }
        }
      }

      if (
        breadcrumbs.currentZoneId === 'z2_er' &&
        !breadcrumbs.hasKeycard &&
        !breadcrumbs.morgueUnlocked
      ) {
        const kdx = MORGUE_KEYCARD_POS.x - listenerX;
        const kdz = MORGUE_KEYCARD_POS.z - listenerZ;
        if (kdx * kdx + kdz * kdz <= 14 * 14) {
          this.triageBeepTimer -= dt;
          if (this.triageBeepTimer <= 0) {
            this.triageBeepTimer = 4.5;
            this.triggerTriageTerminalBeep(listenerX, listenerZ, collisionGrid, now);
          }
        }
      }

      if (breadcrumbs.currentZoneId === 'z5_exit' && !breadcrumbs.climaxActive) {
        const ldx = EXIT_LEVER_POS.x - listenerX;
        const ldz = EXIT_LEVER_POS.z - listenerZ;
        if (ldx * ldx + ldz * ldz <= 16 * 16) {
          this.leverChimeTimer -= dt;
          if (this.leverChimeTimer <= 0) {
            this.leverChimeTimer = 3.6;
            this.triggerLeverStandbyChime(listenerX, listenerZ, collisionGrid, now);
          }
        }
      }
    }

    // Haunted radio 3-tone evacuation beacon & garbled voice bursts
    if (this.climaxActive) {
      // During Zone 5 Climax: evacuation voice degrades into rhythmic distorted mimicry of player's breathing + lobby alarm
      this.climaxAlarmTimer -= dt;
      if (this.climaxAlarmTimer <= 0) {
        this.climaxAlarmTimer = 2.2 - this.climaxProgress * 0.7;
        this.triggerClimaxAlarmPulse(now);
      }
      this.climaxMimicTimer -= dt;
      if (this.climaxMimicTimer <= 0) {
        this.climaxMimicTimer = 1.55 - this.climaxProgress * 0.35;
        this.triggerRadioBreathMimic(now, 0.32 + this.climaxProgress * 0.38);
      }
    } else {
      this.radioBeaconTimer -= dt;
      if (this.radioBeaconTimer <= 0) {
        this.radioBeaconTimer = 6.2 + Math.random() * 2.8;
        this.scheduleRadioBeacon(now);
      }

      this.radioVoiceTimer -= dt;
      if (this.radioVoiceTimer <= 0) {
        this.radioVoiceTimer = 7.5 + Math.random() * 5.0;
        this.scheduleGarbledVoice(now);
      }
    }

    // Bowed-metal chase drone crossfade (> 0.2 chaseIntensity), ducking sharply into breathless stillness when hiding & holding breath
    const rawChase = Math.max(0, (this.chaseIntensity - 0.2) / 0.8);
    const hideDuck = this.playerHidden && this.playerHoldingBreath ? 0.16 : this.playerHidden ? 0.42 : 1.0;
    const targetDrone = rawChase > 0.01 ? rawChase * 0.115 * hideDuck : 0.0001;
    this.chaseDroneGain.gain.setTargetAtTime(Math.max(0.0001, targetDrone), now, 0.18);
    if (rawChase > 0.01) {
      const lfo = Math.sin(elapsed * (1.2 + rawChase * 2.4));
      this.chaseDroneBpA.frequency.setTargetAtTime(268 + rawChase * 115 + lfo * 24, now, 0.12);
      this.chaseDroneBpB.frequency.setTargetAtTime(381 + rawChase * 165 - lfo * 31, now, 0.12);
    }

    // Exhausted & frantic chase breathing loop (silenced cleanly while holding breath in a locker)
    const fatigue = stamina < 30 ? (30 - stamina) / 30 : 0;
    const chaseBreath = this.playerHidden ? this.chaseIntensity * 0.35 : this.chaseIntensity * 0.78;
    const breathDrive = this.playerHoldingBreath ? 0 : Math.max(fatigue, chaseBreath);
    if (breathDrive > 0.08) {
      this.breathPhase += dt * (2.6 + breathDrive * 2.5);
      const cycle = Math.max(0, Math.sin(this.breathPhase));
      const targetGain = breathDrive * 0.105 * (cycle * cycle);
      this.breathFilter.frequency.setTargetAtTime(520 + cycle * (420 + breathDrive * 160), now, 0.08);
      this.breathGain.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, 0.06);
    } else {
      this.breathGain.gain.setTargetAtTime(0.0001, now, 0.18);
    }

    // Dynamic heartbeat lub-dub (62..148 BPM) driven by dangerLevel + chaseIntensity
    const baseDanger = Math.max(this.dangerLevel, this.chaseIntensity);
    const effDanger = this.climaxActive ? Math.max(baseDanger, 0.65 + this.climaxProgress * 0.3) : baseDanger;
    if (effDanger > 0.05) {
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        const bpm = 62 + effDanger * 86;
        this.heartbeatTimer = 60 / bpm;
        this.triggerHeartbeatPulse(now, 0.14 + effDanger * 0.38);
      }
    }
  }

  private updateRelaySpatial(
    lx: number,
    lz: number,
    grid: CollisionGrid,
    now: number,
    breadcrumbs?: AudioBreadcrumbState
  ): void {
    if (!breadcrumbs) {
      this.hasActiveRelay = false;
      this.relayGain.gain.setTargetAtTime(0.0001, now, 0.12);
      return;
    }

    let found = false;
    let bestD2 = 8.5 * 8.5;
    let tx = 0;
    let ty = 1.5;
    let tz = 0;

    if (!breadcrumbs.breakerZ1Powered) {
      const dx = BREAKER_BOX_POS.x - lx;
      const dz = BREAKER_BOX_POS.z - lz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        tx = BREAKER_BOX_POS.x;
        ty = BREAKER_BOX_POS.y;
        tz = BREAKER_BOX_POS.z;
        found = true;
      }
    }

    for (let i = 0; i < TUNNEL_BREAKERS.length; i++) {
      if ((breadcrumbs.tunnelBreakersMask & (1 << i)) !== 0) continue;
      const tb = TUNNEL_BREAKERS[i];
      const dx = tb.x - lx;
      const dz = tb.z - lz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        tx = tb.x;
        ty = tb.y;
        tz = tb.z;
        found = true;
      }
    }

    this.hasActiveRelay = found;
    if (!found) {
      this.relayGain.gain.setTargetAtTime(0.0001, now, 0.14);
      return;
    }

    this.setPannerPos(this.relayPanner, tx, ty, tz, now);
    const walls = grid.countWallOcclusion(lx, lz, tx, tz);
    const cutoff = walls === 0 ? 14000 : walls === 1 ? 820 : 520;
    const occlMul = walls === 0 ? 1.0 : walls === 1 ? 0.65 : 0.42;
    const dist = Math.sqrt(bestD2);
    const distFade = Math.max(0, 1 - dist / 8.5);
    this.relayOccl.frequency.setTargetAtTime(cutoff, now, 0.08);
    this.relayGain.gain.setTargetAtTime(0.036 * occlMul * distFade, now, 0.1);
  }

  private triggerRelayStaticTick(now: number): void {
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('normal')) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.white;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.relayOccl);
    src.start(now, Math.random() * 0.7, 0.052);
    src.onended = () => {
      src.disconnect();
      hp.disconnect();
      g.disconnect();
      this.voiceBudget?.release();
    };
  }

  private triggerNightstandCarrierBeep(now: number): void {
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('normal')) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1480, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.042, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    g.gain.setValueAtTime(0.0001, now + 0.11);
    g.gain.linearRampToValueAtTime(0.034, now + 0.118);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.165);
    osc.connect(g);
    g.connect(this.radioOccl);
    osc.start(now);
    osc.stop(now + 0.18);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
      this.voiceBudget?.release();
    };
  }

  private triggerTriageTerminalBeep(
    lx: number,
    lz: number,
    grid: CollisionGrid,
    now: number
  ): void {
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('normal')) return;
    const walls = grid.countWallOcclusion(lx, lz, MORGUE_KEYCARD_POS.x, MORGUE_KEYCARD_POS.z);
    const cutoff = walls === 0 ? 12000 : walls === 1 ? 1400 : 880;
    const occlMul = walls === 0 ? 1.0 : walls === 1 ? 0.65 : 0.42;

    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.4;
    panner.maxDistance = 15;
    panner.rolloffFactor = 1.2;
    this.setPannerPos(panner, MORGUE_KEYCARD_POS.x, MORGUE_KEYCARD_POS.y + 0.14, MORGUE_KEYCARD_POS.z, now);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.045 * occlMul, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(lp);
    lp.connect(g);
    g.connect(panner);
    panner.connect(this.dryBus);
    osc.start(now);
    osc.stop(now + 0.09);
    osc.onended = () => {
      osc.disconnect();
      lp.disconnect();
      g.disconnect();
      panner.disconnect();
      this.voiceBudget?.release();
    };
  }

  private triggerLeverStandbyChime(
    lx: number,
    lz: number,
    grid: CollisionGrid,
    now: number
  ): void {
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('normal')) return;
    const walls = grid.countWallOcclusion(lx, lz, EXIT_LEVER_POS.x, EXIT_LEVER_POS.z);
    const cutoff = walls === 0 ? 12000 : walls === 1 ? 1200 : 760;
    const occlMul = walls === 0 ? 1.0 : walls === 1 ? 0.65 : 0.45;

    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const wet = this.ctx.createGain();
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.8;
    panner.maxDistance = 18;
    panner.rolloffFactor = 1.1;
    this.setPannerPos(panner, EXIT_LEVER_POS.x, EXIT_LEVER_POS.y, EXIT_LEVER_POS.z, now);

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.setValueAtTime(660, now + 0.11);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.052 * occlMul, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.018 * occlMul, now + 0.105);
    g.gain.linearRampToValueAtTime(0.052 * occlMul, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    wet.gain.value = 0.35;

    osc.connect(lp);
    lp.connect(g);
    g.connect(panner);
    panner.connect(this.dryBus);
    panner.connect(wet);
    wet.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 0.26);
    osc.onended = () => {
      osc.disconnect();
      lp.disconnect();
      g.disconnect();
      wet.disconnect();
      panner.disconnect();
      this.voiceBudget?.release();
    };
  }

  private triggerClimaxAlarmPulse(now: number): void {
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('high')) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.linearRampToValueAtTime(340, now + 0.42);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 620;
    bp.Q.value = 2.6;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.dryBus);
    g.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 0.48);
    osc.onended = () => {
      osc.disconnect();
      bp.disconnect();
      g.disconnect();
      this.voiceBudget?.release();
    };
  }

  private triggerRadioBreathMimic(now: number, amp: number): void {
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('high')) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.pink;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(640, now);
    bp.frequency.linearRampToValueAtTime(1180, now + 0.34);
    bp.frequency.linearRampToValueAtTime(520, now + 0.78);
    bp.Q.value = 3.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.28);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.82);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.radioOccl);
    src.start(now, Math.random() * 0.8, 0.86);
    src.onended = () => {
      src.disconnect();
      bp.disconnect();
      g.disconnect();
      this.voiceBudget?.release();
    };
  }

  private updateFixtureBuzz(
    elapsed: number,
    lx: number,
    lz: number,
    grid: CollisionGrid,
    now: number,
    isFixtureBlackedOut?: (index: number) => boolean
  ): void {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < LIGHT_FIXTURES.length; i++) {
      const f = LIGHT_FIXTURES[i];
      const dx = f.x - lx;
      const dz = f.z - lz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    const f = LIGHT_FIXTURES[bestIdx];
    this.setPannerPos(this.buzzPanner, f.x, 3.05, f.z, now);

    // Silence ballast hum cleanly when the nearest overhead fluorescent fixture is blacked out
    if (isFixtureBlackedOut?.(bestIdx)) {
      this.buzzGain.gain.setTargetAtTime(0.0001, now, 0.08);
      return;
    }

    const walls = grid.countWallOcclusion(lx, lz, f.x, f.z);
    const cutoff = walls === 0 ? 14000 : walls === 1 ? 820 : 560;
    const occlMul = walls === 0 ? 1.0 : 0.65;

    // Sync subtle ballast dip/crackle to fixture flicker formula
    const phase = f.x * 0.7 + f.z * 1.1;
    const wave =
      Math.sin(elapsed * f.flickerSpeed + phase) * 0.5 +
      Math.sin(elapsed * f.flickerSpeed * 2.7 + phase * 1.9) * 0.35;
    const flickerJitter = wave < -0.52 ? 1.65 : 0.92;

    this.buzzOccl.frequency.setTargetAtTime(cutoff, now, 0.08);
    this.buzzGain.gain.setTargetAtTime(0.042 * occlMul * flickerJitter, now, 0.05);
  }

  private updateRadioSpatial(
    lx: number,
    ly: number,
    lz: number,
    grid: CollisionGrid,
    now: number
  ): void {
    if (now < this.radioHijackUntil) {
      if (this.radioCarried) {
        this.setPannerPos(this.radioPanner, lx + 0.18, ly - 0.32, lz, now);
      }
      return;
    }
    if (this.radioCarried) {
      this.setPannerPos(this.radioPanner, lx + 0.18, ly - 0.32, lz, now);
      this.radioOccl.frequency.setTargetAtTime(6500, now, 0.12);
      this.radioGain.gain.setTargetAtTime(0.075, now, 0.15);
      return;
    }
    this.setPannerPos(this.radioPanner, RADIO_WORLD_POS.x, RADIO_WORLD_POS.y, RADIO_WORLD_POS.z, now);
    const walls = grid.countWallOcclusion(lx, lz, RADIO_WORLD_POS.x, RADIO_WORLD_POS.z);
    const cutoff = walls === 0 ? 14000 : walls === 1 ? 780 : 550;
    const gain = walls === 0 ? 0.17 : walls === 1 ? 0.11 : 0.075;
    this.radioOccl.frequency.setTargetAtTime(cutoff, now, 0.12);
    this.radioGain.gain.setTargetAtTime(gain, now, 0.12);
  }

  private scheduleRadioBeacon(now: number): void {
    const notes = [587.3, 523.2, 440.0];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.42;
      this.radioToneOsc.frequency.setValueAtTime(notes[i], t);
      this.radioToneGain.gain.setValueAtTime(0.0001, t);
      this.radioToneGain.gain.linearRampToValueAtTime(0.085, t + 0.03);
      this.radioToneGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    }
  }

  private scheduleGarbledVoice(now: number): void {
    const syllables = 3 + Math.floor(Math.random() * 4);
    let t = now;
    for (let i = 0; i < syllables; i++) {
      const dur = 0.11 + Math.random() * 0.14;
      const f0 = 108 + Math.random() * 58;
      this.radioVoiceOsc.frequency.setTargetAtTime(f0, t, 0.025);
      this.radioFormant1.frequency.setTargetAtTime(420 + Math.random() * 360, t, 0.02);
      this.radioFormant2.frequency.setTargetAtTime(1100 + Math.random() * 1000, t, 0.02);
      this.radioVoiceGain.gain.setValueAtTime(0.0001, t);
      this.radioVoiceGain.gain.linearRampToValueAtTime(0.11, t + 0.025);
      this.radioVoiceGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      t += dur + 0.05 + Math.random() * 0.09;
    }
  }

  private triggerHeartbeatPulse(now: number, peak: number): void {
    if (this.voiceBudget && !this.voiceBudget.tryAcquire('high')) return;
    let pending = 2;
    const releaseOnce = () => {
      pending--;
      if (pending === 0) this.voiceBudget?.release();
    };
    const beats: ReadonlyArray<[number, number, number, number]> = [
      [0, 58, 34, peak],
      [0.16, 48, 30, peak * 0.72],
    ];
    for (let i = 0; i < beats.length; i++) {
      const [delay, f0, f1, amp] = beats[i];
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t0 = now + delay;
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.exponentialRampToValueAtTime(f1, t0 + 0.12);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(amp, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      osc.connect(g);
      g.connect(this.dryBus);
      osc.start(t0);
      osc.stop(t0 + 0.16);
      osc.onended = () => {
        osc.disconnect();
        g.disconnect();
        releaseOnce();
      };
    }
  }

  private createHrtfPanner(refDistance: number, maxDistance: number): PannerNode {
    const p = this.track(this.ctx.createPanner());
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = refDistance;
    p.maxDistance = maxDistance;
    p.rolloffFactor = 1.2;
    return p;
  }

  private setPannerPos(p: PannerNode, x: number, y: number, z: number, now: number): void {
    if (p.positionX) {
      p.positionX.setTargetAtTime(x, now, 0.03);
      p.positionY.setTargetAtTime(y, now, 0.03);
      p.positionZ.setTargetAtTime(z, now, 0.03);
    } else {
      p.setPosition(x, y, z);
    }
  }

  private track<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  private trackSrc<T extends AudioScheduledSourceNode>(s: T): T {
    this.continuousSources.push(s);
    this.nodes.push(s);
    return s;
  }

  public dispose(): void {
    for (let i = 0; i < this.continuousSources.length; i++) {
      try {
        this.continuousSources[i].stop();
      } catch {
        // ignore
      }
    }
    for (let i = 0; i < this.nodes.length; i++) {
      try {
        this.nodes[i].disconnect();
      } catch {
        // ignore
      }
    }
  }
}
