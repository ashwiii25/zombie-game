import type * as THREE from 'three';
import type { GraphicsPreset } from '../horror/VhsEffect';

export type GameMode = 'title' | 'playing' | 'paused' | 'reading' | 'inventory' | 'dead' | 'ending';
export type SurfaceType = 'tile' | 'puddle' | 'metal' | 'concrete';
export type HospitalZoneId = 'z1_ward' | 'z2_er' | 'z3_morgue' | 'z4_tunnels' | 'z5_exit';
export type ObjectiveStepId =
  | 'Z1_TAKE_FLASHLIGHT'
  | 'Z1_FIND_FUSE'
  | 'Z1_POWER_BREAKER'
  | 'Z2_ENTER_ER_FIND_KEYCARD'
  | 'Z2_UNLOCK_MORGUE'
  | 'Z3_FIND_BOLT_CUTTERS'
  | 'Z3_UNSEAL_TUNNELS'
  | 'Z4_RESTORE_BREAKERS'
  | 'Z5_PULL_OVERRIDE'
  | 'Z5_SURVIVE_SHUTTER'
  | 'Z5_ESCAPE_SHUTTER';

export interface ObjectiveMapLead {
  id: string;
  stepId: ObjectiveStepId;
  x: number;
  z: number;
  radiusM: number;
  label: string;
  completed: boolean;
}

export const NOISE_RADIUS = {
  CROUCH_STEP: 2.5,
  WALK_STEP: 7.0,
  SPRINT_STEP: 16.0,
  DOOR: 10.0,
  BREAKER: 18.0,
  GUNSHOT: 28.0,
  SHUTTER_CLIMAX: 34.0,
} as const;

export interface GameSettings {
  sensitivity: number; // 0.2 - 2.5 multiplier
  masterVolume: number; // 0 - 100
  fov: number; // 65 - 90
  graphicsPreset: GraphicsPreset;
}

export interface LoreDocumentPayload {
  id: string;
  title: string;
  subtitle: string;
  date: string;
  body: string;
  style: 'typed' | 'handwritten';
}

export interface InteractTargetPayload {
  id: string;
  label: string;
  actionText: string;
  locked?: boolean;
}

export interface EscapeStats {
  elapsedSec: number;
  notesFound: number;
  totalNotes: number;
  shotsFired: number;
  timesSpotted: number;
}

export interface HudStatePayload {
  stamina: number;
  isExhausted: boolean;
  battery: number;
  flashlightOn: boolean;
  hasFlashlight?: boolean;
  isCrouching: boolean;
  hasFuse: boolean;
  breakerPowered: boolean;
  erDoorUnlocked: boolean;
  zoneName: string;
  signalStrength: number; // 1 - 4 bars
  radioFrequency: string;
  health?: number;
  isHidden?: boolean;
  holdingBreath?: boolean;
  hasPistol?: boolean;
  pistolEquipped?: boolean;
  pistolAmmo?: number;
  batteriesCount?: number;
  medkitsCount?: number;
  climaxRemainingSec?: number;
}

export interface EventMap {
  PLAYER_FOOTSTEP: {
    position: THREE.Vector3;
    speed: number;
    isSprinting: boolean;
    isCrouching: boolean;
    surface: SurfaceType;
  };
  INTERACT_TARGET: InteractTargetPayload | null;
  DOOR_TOGGLED: {
    id: string;
    isOpen: boolean;
    position: THREE.Vector3;
    isDouble?: boolean;
  };
  DOOR_BASHED: {
    id: string;
    position: THREE.Vector3;
    brokenOpen: boolean;
  };
  FLASHLIGHT_TOGGLED: {
    isOn: boolean;
    battery: number;
  };
  ITEM_COLLECTED: {
    id: string;
    name: string;
    position: THREE.Vector3;
  };
  RADIO_PICKED_UP: {
    position: THREE.Vector3;
  };
  NOISE_EMITTED: {
    source: string;
    position: THREE.Vector3;
    radius: number;
    priority: number;
  };
  ZONE_ENTERED: {
    zoneId: HospitalZoneId;
    zoneName: string;
  };
  BREAKER_POWERED: {
    id: string;
    position: THREE.Vector3;
  };
  HUD_STATE: HudStatePayload;
  NOTIFICATION: {
    message: string;
    tone: 'info' | 'warning' | 'success';
  };
  LORE_OPEN: LoreDocumentPayload;
  LORE_CLOSE: { id: string };
  VHS_INTERFERENCE: { strength: number; durationMs?: number };
  SETTINGS_CHANGED: GameSettings;
  GAME_STATE_CHANGED: { mode: GameMode };
  PLAYER_DAMAGED: {
    amount: number;
    health: number;
    source: string;
    position: THREE.Vector3;
  };
  PLAYER_DIED: { cause: string };
  PLAYER_HIDING_CHANGED: {
    hidden: boolean;
    spotId: string | null;
    holdingBreath: boolean;
  };
  WEAPON_STATE: {
    hasPistol: boolean;
    equipped: boolean;
    ammo: number;
    maxAmmo: number;
  };
  ENEMY_STUNNED: {
    id: string;
    archetype: string;
    reason: 'shove' | 'flashlight' | 'headshot';
  };
  ENEMY_KILLED: {
    id: string;
    archetype: string;
    position: THREE.Vector3;
  };
  PLAYER_SPOTTED: { enemyId: string };
  CLIMAX_STARTED: { durationSec: number };
  PLAYER_ESCAPED: EscapeStats;
  OBJECTIVE_UPDATED: {
    stepId: ObjectiveStepId;
    text: string;
    bearingHint?: string;
    isRecall: boolean;
  };
  THOUGHT_WHISPER: {
    text: string;
    durationSec?: number;
    isMapNudge?: boolean;
  };
  LOCKED_INTERACT: {
    id: string;
    lockType: 'breaker_z1' | 'breaker_no_fuse' | 'keycard_morgue' | 'chains_tunnels' | 'breakers_z4';
  };
  MAP_LEAD_UNLOCKED: {
    stepId: ObjectiveStepId;
  };
  GRAB_STATE: {
    active: boolean;
    progress: number;
    timeLeftNorm: number;
    canShove: boolean;
    enemyLabel: string;
    outcome?: 'escaped' | 'bitten';
  };
}

export type EventKey = keyof EventMap;
export type EventHandler<K extends EventKey> = (payload: EventMap[K]) => void;

export class EventBus {
  private listeners: { [K in EventKey]?: Array<EventHandler<K>> } = {};

  public on<K extends EventKey>(event: K, handler: EventHandler<K>): () => void {
    let list = this.listeners[event];
    if (!list) {
      list = [];
      this.listeners[event] = list;
    }
    list.push(handler);
    return () => this.off(event, handler);
  }

  public off<K extends EventKey>(event: K, handler: EventHandler<K>): void {
    const list = this.listeners[event];
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
  }

  public emit<K extends EventKey>(event: K, payload: EventMap[K]): void {
    const list = this.listeners[event];
    if (!list) return;
    for (let i = 0, len = list.length; i < len; i++) {
      list[i](payload);
    }
  }

  public clear(): void {
    this.listeners = {};
  }
}
