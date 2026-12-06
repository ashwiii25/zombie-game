import * as THREE from 'three';
import type { CollisionGrid } from '../core/CollisionGrid';
import { NOISE_RADIUS, type EventBus, type HospitalZoneId, type SurfaceType } from '../core/EventBus';
import { Soundscapes, type AudioBreadcrumbState, type VoiceBudgetController } from './Soundscapes';
import {
  clearAllSynthFallbackTimers,
  createHospitalReverbIR,
  createNoiseBuffers,
  synthesizeOneShot,
} from './SoundSynthesizer';
import type {
  LocalPlayOptions,
  NoiseBuffers,
  SoundId,
  SoundPosition,
  SpatialPlayOptions,
} from './SoundTypes';

const MAX_CONCURRENT_VOICES = 12;
const NORMAL_VOICE_CAP = MAX_CONCURRENT_VOICES - 2; // Reserve 2 high-priority slots for heartbeat & climax pulses

// Pre-allocated scratch math objects for zero per-frame GC allocations
const _listenerPos = new THREE.Vector3();
const _listenerForward = new THREE.Vector3();
const _listenerUp = new THREE.Vector3();
const _listenerQuat = new THREE.Quaternion();
const _noisePosScratch = new THREE.Vector3();

const AMBIENT_CUE_SPOTS: ReadonlyArray<{ zoneId: HospitalZoneId; type: SoundId; pos: SoundPosition }> = [
  { zoneId: 'z1_ward', type: 'pipe_bang', pos: { x: 13.0, y: 2.8, z: 10.6 } },
  { zoneId: 'z1_ward', type: 'wet_scrape', pos: { x: 22.0, y: 0.4, z: 12.2 } },
  { zoneId: 'z2_er', type: 'wet_scrape', pos: { x: 16.0, y: 0.4, z: 26.4 } },
  { zoneId: 'z3_morgue', type: 'inhuman_groan', pos: { x: 14.0, y: 1.5, z: 42.0 } },
  { zoneId: 'z4_tunnels', type: 'pipe_bang', pos: { x: 14.0, y: 2.6, z: 54.0 } },
  { zoneId: 'z5_exit', type: 'muffled_scream', pos: { x: 14.0, y: 1.5, z: 64.0 } },
];

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private dryBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private submix: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private buffers: NoiseBuffers | null = null;
  private soundscapes: Soundscapes | null = null;

  private readonly unsubs: Array<() => void> = [];
  private activeVoices = 0;
  private masterVolume = 0.8;
  private muted = false;
  private currentZoneId = 'z1_ward';
  private radioCarried = false;
  private dangerLevel = 0;
  private tunnelHumLevel = 0;
  private ambientCueTimer = 20;
  private readonly ambientCandidateIdx: number[] = [];
  private getVisibleZones: (() => ReadonlySet<HospitalZoneId>) | null = null;
  private isFixtureBlackedOut: ((index: number) => boolean) | null = null;
  private readonly voiceBudget: VoiceBudgetController = {
    tryAcquire: (priority) => {
      const cap = priority === 'high' ? MAX_CONCURRENT_VOICES : NORMAL_VOICE_CAP;
      if (this.activeVoices >= cap) return false;
      this.activeVoices++;
      return true;
    },
    release: () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    },
  };

  private readonly onGestureBound: () => void;

  constructor(
    private readonly events: EventBus,
    private readonly collisionGrid: CollisionGrid
  ) {
    this.onGestureBound = () => this.unlock();
    window.addEventListener('pointerdown', this.onGestureBound, { passive: true });
    window.addEventListener('keydown', this.onGestureBound, { passive: true });

    this.unsubs.push(
      this.events.on('PLAYER_FOOTSTEP', (e) => {
        const soundId = this.surfaceToFootstepId(e.surface);
        const stanceVol = e.isCrouching ? 0.25 : e.isSprinting ? 1.0 : 0.65;
        this.playLocalSound(soundId, {
          volume: stanceVol,
          pitch: 0.92 + Math.random() * 0.16,
          reverbSend: e.isCrouching ? 0.16 : e.isSprinting ? 0.36 : 0.24,
        });
        const radius = e.isCrouching
          ? NOISE_RADIUS.CROUCH_STEP
          : e.isSprinting
            ? NOISE_RADIUS.SPRINT_STEP
            : NOISE_RADIUS.WALK_STEP;
        this.emitNoise('player_footstep', e.position, radius, e.isSprinting ? 3 : e.isCrouching ? 1 : 2);
      }),
      this.events.on('FLASHLIGHT_TOGGLED', () => {
        this.playLocalSound('flashlight_click', { volume: 0.72, pitch: 0.96 + Math.random() * 0.08, reverbSend: 0.08 });
      }),
      this.events.on('DOOR_TOGGLED', (e) => {
        const id: SoundId = e.isDouble ? 'door_slam' : e.isOpen ? 'door_open' : 'door_close';
        this.playSpatialSound(id, e.position, {
          volume: e.isDouble ? 0.95 : 0.8,
          pitch: 0.95 + Math.random() * 0.1,
          reverbSend: 0.45,
          noiseRadius: NOISE_RADIUS.DOOR,
          noisePriority: e.isDouble ? 4 : 3,
          noiseSource: e.id,
        });
      }),
      this.events.on('ITEM_COLLECTED', (e) => {
        this.playSpatialSound('pickup', e.position, { volume: 0.75, reverbSend: 0.2 });
      }),
      this.events.on('RADIO_PICKED_UP', (e) => {
        this.setRadioCarried(true);
        this.playSpatialSound('pickup', e.position, { volume: 0.8, reverbSend: 0.18 });
      }),
      this.events.on('BREAKER_POWERED', (e) => {
        this.triggerSilenceDrop(1500);
        this.playSpatialSound('breaker_power', e.position, {
          volume: 0.95,
          reverbSend: 0.52,
          noiseRadius: NOISE_RADIUS.BREAKER,
          noisePriority: 5,
          noiseSource: e.id,
        });
      }),
      this.events.on('LORE_OPEN', () => {
        this.playLocalSound('paper_rustle', { volume: 0.85, reverbSend: 0.06 });
      }),
      this.events.on('VHS_INTERFERENCE', (e) => {
        if (e.strength >= 0.35) {
          this.playLocalSound('static_burst', { volume: Math.min(0.85, e.strength * 0.75), reverbSend: 0.12 });
        }
      }),
      this.events.on('ZONE_ENTERED', (e) => {
        this.currentZoneId = e.zoneId;
        this.soundscapes?.setZone(e.zoneId);
      })
    );
  }

  public unlock(): boolean {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return false;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Master bus chain: Submix -> DynamicsCompressorNode -> MasterGain -> destination
      this.dryBus = ctx.createGain();
      this.reverbSend = ctx.createGain();
      this.convolver = ctx.createConvolver();
      this.convolver.buffer = createHospitalReverbIR(ctx, 2.2);
      this.reverbReturn = ctx.createGain();
      this.reverbReturn.gain.value = 0.42;

      this.submix = ctx.createGain();
      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.16;

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;

      this.dryBus.connect(this.submix);
      this.reverbSend.connect(this.convolver);
      this.convolver.connect(this.reverbReturn);
      this.reverbReturn.connect(this.submix);

      this.submix.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(ctx.destination);

      this.buffers = createNoiseBuffers(ctx);
      this.soundscapes = new Soundscapes(ctx, this.buffers, this.dryBus, this.reverbSend, this.voiceBudget);
      this.soundscapes.setZone(this.currentZoneId);
      this.soundscapes.setRadioCarried(this.radioCarried);
      this.soundscapes.setDangerLevel(this.dangerLevel);
      this.soundscapes.setTunnelHumLevel(this.tunnelHumLevel);
    }

    const detachGestureListeners = () => {
      window.removeEventListener('pointerdown', this.onGestureBound);
      window.removeEventListener('keydown', this.onGestureBound);
    };

    if (this.ctx.state === 'running') {
      detachGestureListeners();
      return true;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx
        .resume()
        .then(() => {
          if (this.ctx?.state === 'running') detachGestureListeners();
        })
        .catch(() => {});
    }
    return false;
  }

  public setEnvironmentProviders(
    getVisibleZones: () => ReadonlySet<HospitalZoneId>,
    isFixtureBlackedOut: (index: number) => boolean
  ): void {
    this.getVisibleZones = getVisibleZones;
    this.isFixtureBlackedOut = isFixtureBlackedOut;
  }

  public setMasterVolume(volume01: number): void {
    this.masterVolume = Math.max(0, Math.min(1, volume01));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        mute ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setDangerLevel(level01: number): void {
    this.dangerLevel = Math.max(0, Math.min(1, level01));
    this.soundscapes?.setDangerLevel(this.dangerLevel);
  }

  public setChaseState(chaseIntensity: number, isHidden: boolean, holdingBreath: boolean): void {
    this.soundscapes?.setChaseState(chaseIntensity, isHidden, holdingBreath);
  }

  public triggerBiteRing(): void {
    this.soundscapes?.triggerBiteRing();
  }

  public setRadioCarried(carried: boolean): void {
    this.radioCarried = carried;
    this.soundscapes?.setRadioCarried(carried);
  }

  public triggerSilenceDrop(durationMs = 2000): void {
    this.soundscapes?.triggerSilenceDrop(durationMs);
  }

  public triggerRadioHijack(
    durationMs = 2000
  ): 'breathing' | 'reversed_static' | 'dead_carrier' | null {
    if (!this.soundscapes) return null;
    return this.soundscapes.triggerRadioHijack(durationMs);
  }

  public setTunnelHumLevel(level01: number): void {
    this.tunnelHumLevel = Math.max(0, Math.min(1, level01));
    this.soundscapes?.setTunnelHumLevel(this.tunnelHumLevel);
  }

  public setClimaxState(active: boolean, progress01: number): void {
    this.soundscapes?.setClimaxState(active, progress01);
  }

  public playEndingSting(): void {
    this.soundscapes?.playEndingSting();
  }

  /**
   * Plays the post-click bloody tape-splice loading stinger ONLY when AudioContext is already
   * running (strictly never attempts cold-boot autoplay unlock).
   */
  public playLoadingSplice(): void {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    this.playLocalSound('loading_splice', { volume: 0.72, reverbSend: 0.24 });
  }

  /**
   * Plays a visceral VHS tape-drag pitch slowdown + heavy static tear on player death.
   */
  public playTapeDeath(): void {
    if (!this.ctx || !this.dryBus || !this.buffers || this.muted) return;
    if (this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    this.triggerSilenceDrop(2600);

    // Descending tape-motor drag drone
    const dragOsc = this.ctx.createOscillator();
    const dragGain = this.ctx.createGain();
    dragOsc.type = 'sawtooth';
    dragOsc.frequency.setValueAtTime(165, now);
    dragOsc.frequency.exponentialRampToValueAtTime(24, now + 1.45);
    dragGain.gain.setValueAtTime(0.32, now);
    dragGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, now);
    lp.frequency.exponentialRampToValueAtTime(120, now + 1.4);
    dragOsc.connect(lp);
    lp.connect(dragGain);
    dragGain.connect(this.dryBus);
    dragOsc.start(now);
    dragOsc.stop(now + 1.52);
    dragOsc.onended = () => {
      dragOsc.disconnect();
      lp.disconnect();
      dragGain.disconnect();
    };

    // Static tape tear burst
    this.playLocalSound('static_burst', { volume: 0.95, pitch: 0.7, reverbSend: 0.25 });
    this.playLocalSound('stinger_impact', { volume: 0.9, pitch: 0.8, reverbSend: 0.4 });
  }

  public emitNoise(source: string, position: SoundPosition, radius: number, priority = 2): void {
    _noisePosScratch.set(position.x, position.y, position.z);
    this.events.emit('NOISE_EMITTED', {
      source,
      position: _noisePosScratch,
      radius,
      priority,
    });
  }

  /**
   * Plays a 3D HRTF-spatialized sound with dynamic wall-occlusion lowpass filtering
   * and wet hospital corridor reverb send. Strictly caps active voices at 12.
   */
  public playSpatialSound(
    type: SoundId,
    position: SoundPosition,
    options: SpatialPlayOptions = {}
  ): void {
    if (options.noiseRadius && options.noiseRadius > 0) {
      this.emitNoise(
        options.noiseSource ?? type,
        position,
        options.noiseRadius,
        options.noisePriority ?? 3
      );
    } else if (type === 'gunshot') {
      this.emitNoise('gunshot', position, NOISE_RADIUS.GUNSHOT, 5);
    }

    if (!this.ctx || !this.dryBus || !this.reverbSend || !this.buffers || this.muted) return;
    if (this.ctx.state !== 'running') return;
    if (!this.voiceBudget.tryAcquire('normal')) return;

    const now = this.ctx.currentTime;

    // Dynamic wall-occlusion check between listener and sound origin
    const walls = this.collisionGrid.countWallOcclusion(
      _listenerPos.x,
      _listenerPos.z,
      position.x,
      position.z
    );
    const cutoffHz = walls === 0 ? 14000 : walls === 1 ? 820 : 560;
    const occlGain = walls === 0 ? 1.0 : walls === 1 ? 0.65 : 0.48;

    const occlFilter = this.ctx.createBiquadFilter();
    occlFilter.type = 'lowpass';
    occlFilter.frequency.setValueAtTime(cutoffHz, now);

    const voiceGain = this.ctx.createGain();
    voiceGain.gain.setValueAtTime((options.volume ?? 0.85) * occlGain, now);

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = options.refDistance ?? 1.5;
    panner.maxDistance = options.maxDistance ?? 28;
    panner.rolloffFactor = 1.15;
    if (panner.positionX) {
      panner.positionX.setValueAtTime(position.x, now);
      panner.positionY.setValueAtTime(position.y, now);
      panner.positionZ.setValueAtTime(position.z, now);
    } else {
      panner.setPosition(position.x, position.y, position.z);
    }

    const wetSend = this.ctx.createGain();
    wetSend.gain.setValueAtTime((options.reverbSend ?? 0.4) * (walls > 0 ? 1.25 : 1.0), now);

    occlFilter.connect(voiceGain);
    voiceGain.connect(panner);
    panner.connect(this.dryBus);
    panner.connect(wetSend);
    wetSend.connect(this.reverbSend);

    synthesizeOneShot(
      this.ctx,
      this.buffers,
      type,
      occlFilter,
      { volume: 1.0, pitch: options.pitch ?? 1.0 },
      () => {
        try {
          occlFilter.disconnect();
          voiceGain.disconnect();
          panner.disconnect();
          wetSend.disconnect();
        } catch {
          // ignore
        }
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
    );
  }

  public playLocalSound(type: SoundId, options: LocalPlayOptions = {}): void {
    if (!this.ctx || !this.dryBus || !this.reverbSend || !this.buffers || this.muted) return;
    if (this.ctx.state !== 'running') return;
    if (!this.voiceBudget.tryAcquire('normal')) return;

    const dryGain = this.ctx.createGain();
    dryGain.gain.value = options.volume ?? 0.8;
    dryGain.connect(this.dryBus);

    const wetGain = this.ctx.createGain();
    wetGain.gain.value = (options.volume ?? 0.8) * (options.reverbSend ?? 0.15);
    wetGain.connect(this.reverbSend);

    const inputBus = this.ctx.createGain();
    inputBus.connect(dryGain);
    inputBus.connect(wetGain);

    synthesizeOneShot(
      this.ctx,
      this.buffers,
      type,
      inputBus,
      { volume: 1.0, pitch: options.pitch ?? 1.0 },
      () => {
        try {
          inputBus.disconnect();
          dryGain.disconnect();
          wetGain.disconnect();
        } catch {
          // ignore
        }
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
    );
  }

  /**
   * Syncs 3D AudioListener to the Three.js camera with zero allocations and updates
   * continuous soundscapes (drone, ballast buzz, haunted radio, breathing, heartbeat).
   */
  public update(
    dt: number,
    elapsed: number,
    camera: THREE.Camera,
    stamina: number,
    isPlaying: boolean,
    breadcrumbs?: AudioBreadcrumbState
  ): void {
    camera.getWorldPosition(_listenerPos);
    camera.getWorldQuaternion(_listenerQuat);
    _listenerForward.set(0, 0, -1).applyQuaternion(_listenerQuat).normalize();
    _listenerUp.set(0, 1, 0).applyQuaternion(_listenerQuat).normalize();

    if (!this.ctx || this.ctx.state !== 'running') return;

    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;
    if (listener.positionX) {
      listener.positionX.setTargetAtTime(_listenerPos.x, now, 0.02);
      listener.positionY.setTargetAtTime(_listenerPos.y, now, 0.02);
      listener.positionZ.setTargetAtTime(_listenerPos.z, now, 0.02);
      listener.forwardX.setTargetAtTime(_listenerForward.x, now, 0.02);
      listener.forwardY.setTargetAtTime(_listenerForward.y, now, 0.02);
      listener.forwardZ.setTargetAtTime(_listenerForward.z, now, 0.02);
      listener.upX.setTargetAtTime(_listenerUp.x, now, 0.02);
      listener.upY.setTargetAtTime(_listenerUp.y, now, 0.02);
      listener.upZ.setTargetAtTime(_listenerUp.z, now, 0.02);
    } else {
      listener.setPosition(_listenerPos.x, _listenerPos.y, _listenerPos.z);
      listener.setOrientation(
        _listenerForward.x,
        _listenerForward.y,
        _listenerForward.z,
        _listenerUp.x,
        _listenerUp.y,
        _listenerUp.z
      );
    }

    this.soundscapes?.update(
      dt,
      elapsed,
      _listenerPos.x,
      _listenerPos.y,
      _listenerPos.z,
      isPlaying ? stamina : 100,
      this.collisionGrid,
      this.isFixtureBlackedOut ?? undefined,
      breadcrumbs
    );

    // Subtle restrained distant spatial horror ambience strictly within active/adjacent zones (9..22m)
    if (isPlaying) {
      this.ambientCueTimer -= dt;
      if (this.ambientCueTimer <= 0) {
        this.ambientCueTimer = 24 + Math.random() * 18;
        const visZones = this.getVisibleZones?.();
        this.ambientCandidateIdx.length = 0;
        for (let i = 0; i < AMBIENT_CUE_SPOTS.length; i++) {
          const spot = AMBIENT_CUE_SPOTS[i];
          if (visZones && !visZones.has(spot.zoneId)) continue;
          const dist = Math.hypot(spot.pos.x - _listenerPos.x, spot.pos.z - _listenerPos.z);
          if (dist >= 9.0 && dist <= 22.0) {
            this.ambientCandidateIdx.push(i);
          }
        }
        if (this.ambientCandidateIdx.length > 0) {
          const chosen =
            this.ambientCandidateIdx[Math.floor(Math.random() * this.ambientCandidateIdx.length)];
          const cue = AMBIENT_CUE_SPOTS[chosen];
          this.playSpatialSound(cue.type, cue.pos, {
            volume: 0.65,
            pitch: 0.9 + Math.random() * 0.2,
            reverbSend: 0.62,
          });
        }
      }
    }
  }

  private surfaceToFootstepId(surface: SurfaceType): SoundId {
    switch (surface) {
      case 'puddle':
        return 'footstep_puddle';
      case 'metal':
        return 'footstep_metal';
      case 'concrete':
        return 'footstep_concrete';
      default:
        return 'footstep_tile';
    }
  }

  public dispose(): void {
    clearAllSynthFallbackTimers();
    window.removeEventListener('pointerdown', this.onGestureBound);
    window.removeEventListener('keydown', this.onGestureBound);
    for (let i = 0; i < this.unsubs.length; i++) this.unsubs[i]();
    this.unsubs.length = 0;
    this.soundscapes?.dispose();
    this.soundscapes = null;
    this.dryBus?.disconnect();
    this.reverbSend?.disconnect();
    this.convolver?.disconnect();
    this.reverbReturn?.disconnect();
    this.submix?.disconnect();
    this.compressor?.disconnect();
    this.masterGain?.disconnect();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
