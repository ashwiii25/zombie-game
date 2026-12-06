export type SoundId =
  | 'footstep_tile'
  | 'footstep_puddle'
  | 'footstep_metal'
  | 'footstep_concrete'
  | 'flashlight_click'
  | 'door_open'
  | 'door_close'
  | 'door_slam'
  | 'pickup'
  | 'breaker_power'
  | 'paper_rustle'
  | 'static_burst'
  | 'pipe_bang'
  | 'wet_scrape'
  | 'inhuman_groan'
  | 'muffled_scream'
  | 'stinger_impact'
  | 'gunshot'
  | 'door_knock'
  | 'electrical_arc'
  | 'phantom_whisper'
  | 'bandage_heal'
  | 'shutter_grind'
  | 'ui_relay_click'
  | 'title_gate_boom'
  | 'drifter_groan'
  | 'crawler_slap'
  | 'stalker_click'
  | 'stalker_screech'
  | 'grab_bite'
  | 'grab_shove'
  | 'adrenaline_thump'
  | 'loading_splice';

export interface SoundPosition {
  x: number;
  y: number;
  z: number;
}

export interface SpatialPlayOptions {
  volume?: number;
  pitch?: number;
  reverbSend?: number;
  refDistance?: number;
  maxDistance?: number;
  noiseRadius?: number;
  noisePriority?: number;
  noiseSource?: string;
}

export interface LocalPlayOptions {
  volume?: number;
  pitch?: number;
  reverbSend?: number;
}

export interface NoiseBuffers {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
}

export interface ZoneAcousticProfile {
  rumbleHz: number;
  ventHz: number;
  detuneHz: number;
  droneGain: number;
}

export const ZONE_ACOUSTICS: Record<string, ZoneAcousticProfile> = {
  z1_ward: { rumbleHz: 48, ventHz: 112, detuneHz: 1.6, droneGain: 0.14 },
  z2_er: { rumbleHz: 58, ventHz: 96, detuneHz: 2.4, droneGain: 0.18 },
  z3_morgue: { rumbleHz: 42, ventHz: 84, detuneHz: 2.9, droneGain: 0.2 },
  z4_tunnels: { rumbleHz: 66, ventHz: 76, detuneHz: 3.4, droneGain: 0.24 },
  z5_exit: { rumbleHz: 54, ventHz: 102, detuneHz: 1.9, droneGain: 0.17 },
};
