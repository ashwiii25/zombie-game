import type { EventBus, HospitalZoneId } from '../core/EventBus';
import { keybinds, type GameAction } from '../core/Keybinds';
import { EXIT_SHUTTER_POS, PROPS } from '../world/MapData';

export type TutorialId =
  | 'flashlight'
  | 'sprint'
  | 'map_objective'
  | 'crouch_obstacle'
  | 'hiding_locker'
  | 'combat_pistol'
  | 'low_battery'
  | 'low_battery_empty'
  | 'low_health'
  | 'stalker_flash';

type HintPart = string | { action: GameAction };

const CROUCH_DUCT_COORDS: ReadonlyArray<{ x: number; z: number }> = PROPS.filter(
  (p) => p.type === 'crouch_duct'
).map((p) => ({ x: p.x, z: p.z }));

const TUTORIAL_SPECS: Readonly<Record<TutorialId, { parts: readonly HintPart[]; maxSec: number }>> = {
  flashlight: {
    parts: ['PRESS ', { action: 'flashlight' }, ' TO TOGGLE FLASHLIGHT'],
    maxSec: 8.5,
  },
  sprint: {
    parts: ['HOLD ', { action: 'sprint' }, ' TO SPRINT  ·  RUNNING DRAWS THREATS'],
    maxSec: 7.5,
  },
  map_objective: {
    parts: [
      'PRESS ',
      { action: 'toggleMap' },
      ' FOR HOSPITAL MAP  ·  ',
      { action: 'recallObjective' },
      ' TO RECALL OBJECTIVE',
    ],
    maxSec: 8.5,
  },
  crouch_obstacle: {
    parts: ['HOLD ', { action: 'crouch' }, ' TO CROUCH UNDER OBSTACLES'],
    maxSec: 7.5,
  },
  hiding_locker: {
    parts: [
      'PRESS ',
      { action: 'interact' },
      ' TO HIDE  ·  HOLD ',
      { action: 'holdBreath' },
      ' INSIDE TO QUIET BREATHING',
    ],
    maxSec: 8.0,
  },
  combat_pistol: {
    parts: [
      { action: 'equipPistol' },
      ' EQUIP PISTOL  ·  ',
      { action: 'fire' },
      ' FIRE  ·  ',
      { action: 'shove' },
      ' EMERGENCY SHOVE',
    ],
    maxSec: 9.0,
  },
  low_battery: {
    parts: ['BATTERY LOW — PRESS ', { action: 'useBattery' }, ' TO RELOAD'],
    maxSec: 7.5,
  },
  low_battery_empty: {
    parts: ['BATTERY CRITICAL — CONSERVE LIGHT OR SEARCH ROOMS'],
    maxSec: 7.0,
  },
  low_health: {
    parts: ['INJURED — PRESS ', { action: 'useBandage' }, ' TO APPLY BANDAGE'],
    maxSec: 7.5,
  },
  stalker_flash: {
    parts: ['AIM FLASHLIGHT AT ITS FACE TO FORCE IT BACK'],
    maxSec: 6.5,
  },
};

const VALID_TUTORIAL_IDS = new Set<string>(Object.keys(TUTORIAL_SPECS));

export interface TutorialTickState {
  px: number;
  pz: number;
  zoneId: HospitalZoneId;
  isPlaying: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  isHidden: boolean;
  hasFlashlight: boolean;
  battery: number;
  batteriesCount: number;
  health: number;
  medkitsCount: number;
  shutterPassable: boolean;
}

/**
 * Contextual, one-time frameless micro-tutorials.
 * - Zero hardcoded key names (queries keybinds.getLabel dynamically and refreshes on rebind).
 * - Persists completed hints to checkpoints so players are never nagged twice.
 * - Auto-dismisses immediately the instant the player performs the taught mechanic.
 * - Zero per-frame heap allocations inside update().
 */
export class TutorialHintController {
  private readonly hintEl: HTMLDivElement;
  private readonly completed = new Set<TutorialId>();
  private readonly unsubs: Array<() => void> = [];

  private activeId: TutorialId | null = null;
  private activeTimer = 0;
  private zone1Elapsed = 0;
  private lastSuppressed = false;

  constructor(
    hudRoot: HTMLElement,
    private readonly events: EventBus,
    private readonly isStalkerEnemy: (enemyId: string) => boolean
  ) {
    this.hintEl = document.createElement('div');
    this.hintEl.className = 'df-tutorial-hint';
    hudRoot.appendChild(this.hintEl);

    this.unsubs.push(
      this.events.on('ITEM_COLLECTED', ({ id }) => {
        if (id === 'item_flashlight') {
          this.trigger('flashlight', true);
        } else if (id === 'item_security_pistol') {
          this.trigger('combat_pistol', true);
        }
      }),
      this.events.on('FLASHLIGHT_TOGGLED', () => {
        this.complete('flashlight');
      }),
      this.events.on('LOCKED_INTERACT', () => {
        this.trigger('map_objective');
      }),
      this.events.on('INTERACT_TARGET', (target) => {
        if (target && target.id.startsWith('hide_')) {
          this.trigger('hiding_locker');
        }
      }),
      this.events.on('PLAYER_SPOTTED', ({ enemyId }) => {
        if (this.isStalkerEnemy(enemyId)) {
          this.trigger('stalker_flash', true);
        }
      }),
      this.events.on('ENEMY_STUNNED', ({ reason }) => {
        if (reason === 'flashlight') {
          this.complete('stalker_flash');
        }
      }),
      keybinds.onChange(() => {
        if (this.activeId) {
          this.renderHintDom(this.activeId);
        }
      })
    );
  }

  public notifyMapOpened(): void {
    this.complete('map_objective');
  }

  public notifyObjectiveRecalled(): void {
    this.complete('map_objective');
  }

  public notifyBatteryReloaded(): void {
    this.complete('low_battery');
    this.complete('low_battery_empty');
  }

  public notifyBandageUsed(): void {
    this.complete('low_health');
  }

  public notifyCombatAction(): void {
    this.complete('combat_pistol');
  }

  public serializeCompleted(): string[] {
    return Array.from(this.completed);
  }

  public reset(savedDismissed?: readonly string[]): void {
    this.completed.clear();
    if (savedDismissed) {
      for (let i = 0; i < savedDismissed.length; i++) {
        const id = savedDismissed[i];
        if (VALID_TUTORIAL_IDS.has(id)) {
          this.completed.add(id as TutorialId);
        }
      }
    }
    this.zone1Elapsed = 0;
    this.hideActive();
  }

  /** Zero-allocation per-tick trigger & auto-dismiss evaluator. */
  public update(dt: number, state: TutorialTickState): void {
    if (!state.isPlaying) return;

    // Suppress bottom-center micro-hint while inside a hiding spot so it never collides with hide controls
    if (state.isHidden !== this.lastSuppressed) {
      this.lastSuppressed = state.isHidden;
      this.hintEl.classList.toggle('is-suppressed', state.isHidden);
    }

    // Immediate action-based auto-dismissals
    if (state.isSprinting) this.complete('sprint');
    if (state.isCrouching) this.complete('crouch_obstacle');
    if (state.isHidden) this.complete('hiding_locker');

    // Countdown active hint (auto-hides & marks done after maxSec so it never lingers forever)
    if (this.activeId !== null) {
      this.activeTimer -= dt;
      if (this.activeTimer <= 0) {
        this.completed.add(this.activeId);
        this.hideActive();
      }
    }

    // Do not interrupt an active hint unless an event-driven high-priority hint overrides it
    if (this.activeId !== null || state.isHidden) return;

    // 1. Zone 1 timed Map & Objective hint (20s in Zone 1 if not yet triggered)
    if (state.zoneId === 'z1_ward' && !this.completed.has('map_objective')) {
      this.zone1Elapsed += dt;
      if (this.zone1Elapsed >= 20.0) {
        this.trigger('map_objective');
        return;
      }
    }

    // 2. First time entering the Zone 1 Ward corridor -> Sprint hint
    if (
      !this.completed.has('sprint') &&
      state.zoneId === 'z1_ward' &&
      state.pz > 9.5 &&
      state.pz < 20.0
    ) {
      this.trigger('sprint');
      return;
    }

    // 3. Standing near a crouch duct or passable Zone 5 exit shutter -> Crouch hint
    if (!this.completed.has('crouch_obstacle') && !state.isCrouching) {
      let nearObstacle = false;
      for (let i = 0; i < CROUCH_DUCT_COORDS.length; i++) {
        const d = CROUCH_DUCT_COORDS[i];
        const dx = state.px - d.x;
        const dz = state.pz - d.z;
        if (dx * dx + dz * dz < 2.6 * 2.6) {
          nearObstacle = true;
          break;
        }
      }
      if (!nearObstacle && state.shutterPassable) {
        const dx = state.px - EXIT_SHUTTER_POS.x;
        const dz = state.pz - EXIT_SHUTTER_POS.z;
        if (dx * dx + dz * dz < 2.9 * 2.9) {
          nearObstacle = true;
        }
      }
      if (nearObstacle) {
        this.trigger('crouch_obstacle');
        return;
      }
    }

    // 4. Low battery hint (with spare batteries vs empty)
    if (state.hasFlashlight && state.battery < 22) {
      if (state.batteriesCount > 0 && !this.completed.has('low_battery')) {
        this.trigger('low_battery');
        return;
      }
      if (state.batteriesCount === 0 && !this.completed.has('low_battery_empty')) {
        this.trigger('low_battery_empty');
        return;
      }
    }

    // 5. Injured with spare bandage
    if (state.health < 55 && state.medkitsCount > 0 && !this.completed.has('low_health')) {
      this.trigger('low_health');
    }
  }

  private trigger(id: TutorialId, forceOverride = false): void {
    if (this.completed.has(id)) return;
    if (this.activeId === id) return;
    if (this.activeId !== null && !forceOverride) return;

    this.activeId = id;
    this.activeTimer = TUTORIAL_SPECS[id].maxSec;
    this.renderHintDom(id);
    this.hintEl.classList.add('is-revealed');
  }

  private complete(id: TutorialId): void {
    this.completed.add(id);
    if (this.activeId === id) {
      this.hideActive();
    }
  }

  private hideActive(): void {
    this.activeId = null;
    this.activeTimer = 0;
    this.hintEl.classList.remove('is-revealed');
  }

  private renderHintDom(id: TutorialId): void {
    const parts = TUTORIAL_SPECS[id].parts;
    this.hintEl.textContent = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (typeof part === 'string') {
        this.hintEl.appendChild(document.createTextNode(part));
      } else {
        const tag = document.createElement('span');
        tag.className = 'df-tut-key';
        tag.textContent = `[${keybinds.getLabel(part.action)}]`;
        this.hintEl.appendChild(tag);
      }
    }
  }

  public dispose(): void {
    for (const unsub of this.unsubs) unsub();
    this.hintEl.remove();
  }
}
