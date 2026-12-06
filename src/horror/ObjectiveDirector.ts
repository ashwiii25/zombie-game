import type { SoundEngine } from '../audio/SoundEngine';
import type { EventBus, ObjectiveMapLead, ObjectiveStepId } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';
import type { Inventory } from '../player/Inventory';
import type { LevelBuilder } from '../world/LevelBuilder';
import {
  BOLT_CUTTERS_POS,
  BREAKER_BOX_POS,
  EMERGENCY_FUSE_POS,
  EXIT_LEVER_POS,
  EXIT_SHUTTER_POS,
  FLASHLIGHT_PICKUP_POS,
  MORGUE_KEYCARD_POS,
  TUNNEL_BREAKERS,
} from '../world/MapData';

interface StepMeta {
  stepId: ObjectiveStepId;
  x: number;
  z: number;
  radiusM: number;
  mapLabel: string;
}

const STEP_META: Readonly<Record<ObjectiveStepId, StepMeta>> = {
  Z1_TAKE_FLASHLIGHT: {
    stepId: 'Z1_TAKE_FLASHLIGHT',
    x: FLASHLIGHT_PICKUP_POS.x,
    z: FLASHLIGHT_PICKUP_POS.z,
    radiusM: 2.1,
    mapLabel: '104?',
  },
  Z1_FIND_FUSE: {
    stepId: 'Z1_FIND_FUSE',
    x: EMERGENCY_FUSE_POS.x,
    z: EMERGENCY_FUSE_POS.z,
    radiusM: 3.4,
    mapLabel: 'EXAM B?',
  },
  Z1_POWER_BREAKER: {
    stepId: 'Z1_POWER_BREAKER',
    x: BREAKER_BOX_POS.x,
    z: BREAKER_BOX_POS.z,
    radiusM: 2.9,
    mapLabel: 'BREAKER?',
  },
  Z2_ENTER_ER_FIND_KEYCARD: {
    stepId: 'Z2_ENTER_ER_FIND_KEYCARD',
    x: MORGUE_KEYCARD_POS.x,
    z: MORGUE_KEYCARD_POS.z,
    radiusM: 3.3,
    mapLabel: 'TRIAGE?',
  },
  Z2_UNLOCK_MORGUE: {
    stepId: 'Z2_UNLOCK_MORGUE',
    x: 20.0,
    z: 36.0,
    radiusM: 2.8,
    mapLabel: 'MORGUE?',
  },
  Z3_FIND_BOLT_CUTTERS: {
    stepId: 'Z3_FIND_BOLT_CUTTERS',
    x: BOLT_CUTTERS_POS.x,
    z: BOLT_CUTTERS_POS.z,
    radiusM: 3.2,
    mapLabel: 'COLD LAB?',
  },
  Z3_UNSEAL_TUNNELS: {
    stepId: 'Z3_UNSEAL_TUNNELS',
    x: 20.0,
    z: 48.0,
    radiusM: 2.8,
    mapLabel: 'GATE?',
  },
  Z4_RESTORE_BREAKERS: {
    stepId: 'Z4_RESTORE_BREAKERS',
    x: 14.0,
    z: 54.0,
    radiusM: 3.0,
    mapLabel: 'AUX?',
  },
  Z5_PULL_OVERRIDE: {
    stepId: 'Z5_PULL_OVERRIDE',
    x: EXIT_LEVER_POS.x,
    z: EXIT_LEVER_POS.z,
    radiusM: 2.6,
    mapLabel: 'LEVER?',
  },
  Z5_SURVIVE_SHUTTER: {
    stepId: 'Z5_SURVIVE_SHUTTER',
    x: 14.0,
    z: 65.5,
    radiusM: 3.2,
    mapLabel: 'LOBBY',
  },
  Z5_ESCAPE_SHUTTER: {
    stepId: 'Z5_ESCAPE_SHUTTER',
    x: EXIT_SHUTTER_POS.x,
    z: EXIT_SHUTTER_POS.z,
    radiusM: 3.0,
    mapLabel: 'EXIT!',
  },
};

const STEP_ORDER: readonly ObjectiveStepId[] = [
  'Z1_TAKE_FLASHLIGHT',
  'Z1_FIND_FUSE',
  'Z1_POWER_BREAKER',
  'Z2_ENTER_ER_FIND_KEYCARD',
  'Z2_UNLOCK_MORGUE',
  'Z3_FIND_BOLT_CUTTERS',
  'Z3_UNSEAL_TUNNELS',
  'Z4_RESTORE_BREAKERS',
  'Z5_PULL_OVERRIDE',
  'Z5_SURVIVE_SHUTTER',
  'Z5_ESCAPE_SHUTTER',
];

const CARDINALS = ['EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST', 'NORTH', 'NORTH-EAST'] as const;

const STAGE1_NUDGE_SEC = 45.0;
const STAGE2_NUDGE_SEC = 90.0;
const FLASHLIGHT_REMIND_SEC = 18.0;

/**
 * Live 11-Beat Objective State Machine & Adaptive Anti-Stuck Nudge Director.
 * Zero per-frame allocations inside update(); pre-allocates scratch state and map lead buffers.
 */
export class ObjectiveDirector {
  private currentStep: ObjectiveStepId = 'Z1_TAKE_FLASHLIGHT';
  private lastBreakerCount = 0;
  private timeSinceLastProgress = 0;
  private flashlightRemindTimer = 0;
  private flashlightReminded = false;
  private stage1Sent = false;
  private stage2Sent = false;

  private readonly openedDoors = new Set<string>();
  private readonly revealedLeadSteps = new Set<ObjectiveStepId>();
  private readonly mapLeadScratch: ObjectiveMapLead[] = [];
  private readonly targetScratch = { x: 0, z: 0 };
  private readonly unsubs: Array<() => void> = [];

  constructor(
    private readonly inventory: Inventory,
    private readonly level: LevelBuilder,
    private readonly sound: SoundEngine,
    private readonly events: EventBus
  ) {
    // Pre-allocate scratch entries for map leads (11 steps + 3 individual tunnel breakers = 14 max)
    for (let i = 0; i < 14; i++) {
      this.mapLeadScratch.push({
        id: '',
        stepId: 'Z1_TAKE_FLASHLIGHT',
        x: 0,
        z: 0,
        radiusM: 2.5,
        label: '',
        completed: false,
      });
    }

    this.unsubs.push(
      this.events.on('ITEM_COLLECTED', () => this.recordProgress()),
      this.events.on('RADIO_PICKED_UP', () => this.recordProgress()),
      this.events.on('BREAKER_POWERED', () => this.recordProgress()),
      this.events.on('ZONE_ENTERED', () => this.recordProgress()),
      this.events.on('DOOR_TOGGLED', ({ id, isOpen }) => {
        if (isOpen && !this.openedDoors.has(id)) {
          this.openedDoors.add(id);
          this.recordProgress();
        }
      }),
      this.events.on('LORE_OPEN', () => this.recordProgress()),
      this.events.on('LORE_CLOSE', ({ id }) => this.handleLoreClue(id)),
      this.events.on('LOCKED_INTERACT', ({ lockType }) => this.handleLockedInteract(lockType))
    );
  }

  public getCurrentStepId(): ObjectiveStepId {
    return this.currentStep;
  }

  public getCurrentObjectiveText(): string {
    return this.formatObjectiveText(this.currentStep);
  }

  public getTimeSinceLastProgress(): number {
    return this.timeSinceLastProgress;
  }

  public serializeRevealedLeads(): string[] {
    return Array.from(this.revealedLeadSteps);
  }

  public reset(savedLeads?: readonly string[], announceCurrent = true): void {
    this.openedDoors.clear();
    this.revealedLeadSteps.clear();
    if (savedLeads) {
      for (let i = 0; i < savedLeads.length; i++) {
        const s = savedLeads[i] as ObjectiveStepId;
        if (STEP_META[s]) this.revealedLeadSteps.add(s);
      }
    }
    this.timeSinceLastProgress = 0;
    this.flashlightRemindTimer = 0;
    this.flashlightReminded = this.inventory.hasFlashlight;
    this.stage1Sent = false;
    this.stage2Sent = false;
    this.currentStep = this.computeStepId();
    this.lastBreakerCount = this.inventory.tunnelBreakersFlipped.size;
    if (announceCurrent) {
      this.emitObjectiveReveal(false);
    }
  }

  public recordProgress(): void {
    this.timeSinceLastProgress = 0;
    this.stage1Sent = false;
    this.stage2Sent = false;
  }

  public unlockMapLead(stepId: ObjectiveStepId, silent = false): void {
    if (this.revealedLeadSteps.has(stepId)) return;
    this.revealedLeadSteps.add(stepId);
    this.events.emit('MAP_LEAD_UNLOCKED', { stepId });
    if (!silent) {
      this.sound.playLocalSound('static_burst', { volume: 0.16, pitch: 1.06, reverbSend: 0.08 });
    }
  }

  /** On-demand objective recall triggered by [O] (or custom recallObjective bind). */
  public recall(px: number, pz: number): void {
    const next = this.computeStepId();
    this.currentStep = next;
    this.lastBreakerCount = this.inventory.tunnelBreakersFlipped.size;
    this.resolveActiveTarget(px, pz, this.targetScratch);

    const dx = this.targetScratch.x - px;
    const dz = this.targetScratch.z - pz;
    const dist = Math.round(Math.hypot(dx, dz));
    const mapKey = keybinds.getLabel('toggleMap');
    const bearingHint =
      dist <= 3
        ? `NEARBY  ·  PRESS [${mapKey}] FOR MAP`
        : `~${dist}M ${this.computeCardinal(dx, dz)}  ·  PRESS [${mapKey}] FOR MAP`;

    this.sound.playLocalSound('ui_relay_click', { volume: 0.24, pitch: 0.78, reverbSend: 0.08 });
    this.events.emit('OBJECTIVE_UPDATED', {
      stepId: this.currentStep,
      text: this.formatObjectiveText(this.currentStep),
      bearingHint,
      isRecall: true,
    });
  }

  /** Zero-allocation per-tick progression & anti-stuck timer update. */
  public update(
    dt: number,
    _px: number,
    _pz: number,
    isPlaying: boolean,
    isHidden: boolean,
    isChased: boolean
  ): void {
    if (!isPlaying) return;

    const nextStep = this.computeStepId();
    const breakerCount = this.inventory.tunnelBreakersFlipped.size;

    if (nextStep !== this.currentStep || (nextStep === 'Z4_RESTORE_BREAKERS' && breakerCount !== this.lastBreakerCount)) {
      this.currentStep = nextStep;
      this.lastBreakerCount = breakerCount;
      this.recordProgress();
      if (this.inventory.hasFlashlight) this.flashlightReminded = true;
      this.emitObjectiveReveal(false);
      return;
    }

    // Never accumulate anti-stuck timers while hiding, being chased, or during final escape climax
    if (isHidden || isChased || this.currentStep === 'Z5_SURVIVE_SHUTTER' || this.currentStep === 'Z5_ESCAPE_SHUTTER') {
      return;
    }

    // Special 18s bedside flashlight reminder in Ward 104
    if (this.currentStep === 'Z1_TAKE_FLASHLIGHT' && !this.flashlightReminded) {
      this.flashlightRemindTimer += dt;
      if (this.flashlightRemindTimer >= FLASHLIGHT_REMIND_SEC) {
        this.flashlightReminded = true;
        this.events.emit('THOUGHT_WHISPER', {
          text: 'Too dark past the doorway... check the bedside nightstand beside the radio for a flashlight.',
          durationSec: 5.0,
        });
      }
    }

    this.timeSinceLastProgress += dt;

    if (!this.stage1Sent && this.timeSinceLastProgress >= STAGE1_NUDGE_SEC) {
      this.stage1Sent = true;
      this.events.emit('THOUGHT_WHISPER', {
        text: this.getStage1Whisper(this.currentStep),
        durationSec: 5.2,
      });
    }

    if (!this.stage2Sent && this.timeSinceLastProgress >= STAGE2_NUDGE_SEC) {
      this.stage2Sent = true;
      this.unlockMapLead(this.currentStep, false);
      this.events.emit('THOUGHT_WHISPER', {
        text: `Map updated — press [${keybinds.getLabel('toggleMap')}] to review lead.`,
        durationSec: 5.0,
        isMapNudge: true,
      });
    }
  }

  /**
   * Populates and returns a zero-allocation view of unlocked map leads for MapModal.
   */
  public getMapLeads(): { items: readonly ObjectiveMapLead[]; count: number } {
    let count = 0;
    const curIdx = STEP_ORDER.indexOf(this.currentStep);

    for (let i = 0; i < STEP_ORDER.length; i++) {
      const stepId = STEP_ORDER[i];
      if (!this.revealedLeadSteps.has(stepId)) continue;
      const completed = i < curIdx;

      if (stepId === 'Z4_RESTORE_BREAKERS') {
        for (let b = 0; b < TUNNEL_BREAKERS.length; b++) {
          const tb = TUNNEL_BREAKERS[b];
          const entry = this.mapLeadScratch[count++];
          entry.id = tb.id;
          entry.stepId = stepId;
          entry.x = tb.x;
          entry.z = tb.z;
          entry.radiusM = 2.6;
          entry.label = `AUX ${b + 1}?`;
          entry.completed = completed || this.inventory.tunnelBreakersFlipped.has(tb.id);
        }
        continue;
      }

      const meta = STEP_META[stepId];
      const entry = this.mapLeadScratch[count++];
      entry.id = stepId;
      entry.stepId = stepId;
      entry.x = meta.x;
      entry.z = meta.z;
      entry.radiusM = meta.radiusM;
      entry.label = meta.mapLabel;
      entry.completed = completed;
    }

    return { items: this.mapLeadScratch, count };
  }

  private computeStepId(): ObjectiveStepId {
    if (!this.inventory.hasFlashlight) return 'Z1_TAKE_FLASHLIGHT';
    if (!this.inventory.breakerZ1Powered) {
      return this.inventory.hasKeyItem('fuse_30a') ? 'Z1_POWER_BREAKER' : 'Z1_FIND_FUSE';
    }
    if (!this.inventory.morgueUnlocked) {
      return this.inventory.hasKeyItem('morgue_keycard') ? 'Z2_UNLOCK_MORGUE' : 'Z2_ENTER_ER_FIND_KEYCARD';
    }
    if (!this.inventory.tunnelsUnlocked) {
      return this.inventory.hasKeyItem('bolt_cutters') ? 'Z3_UNSEAL_TUNNELS' : 'Z3_FIND_BOLT_CUTTERS';
    }
    if (!this.inventory.exitLobbyUnlocked) return 'Z4_RESTORE_BREAKERS';
    if (!this.level.climaxActive) return 'Z5_PULL_OVERRIDE';
    if (!this.level.isShutterPassable()) return 'Z5_SURVIVE_SHUTTER';
    return 'Z5_ESCAPE_SHUTTER';
  }

  private formatObjectiveText(stepId: ObjectiveStepId): string {
    switch (stepId) {
      case 'Z1_TAKE_FLASHLIGHT':
        return 'Find a light source in Ward 104.';
      case 'Z1_FIND_FUSE':
        return 'Locate a 30A fuse in the Ward exam rooms to restore power to the ER doors.';
      case 'Z1_POWER_BREAKER':
        return "Insert the 30A fuse into the Nurse's Station breaker box.";
      case 'Z2_ENTER_ER_FIND_KEYCARD':
        return 'Search the Emergency Department triage wing for the Morgue Keycard.';
      case 'Z2_UNLOCK_MORGUE':
        return 'Use the Morgue Keycard to unlock the Underground Morgue access door.';
      case 'Z3_FIND_BOLT_CUTTERS':
        return 'Search the Morgue cold labs for a tool to break the tunnel chains.';
      case 'Z3_UNSEAL_TUNNELS':
        return 'Use the Bolt Cutters on the chained Maintenance Tunnels entrance.';
      case 'Z4_RESTORE_BREAKERS':
        return `Flip all 3 Auxiliary Circuit Breakers in the Maintenance Tunnels (${this.inventory.tunnelBreakersFlipped.size}/3).`;
      case 'Z5_PULL_OVERRIDE':
        return 'Reach the South Exit Lobby and pull the Manual Shutter Override.';
      case 'Z5_SURVIVE_SHUTTER':
        return 'Hold out while the emergency shutter rises.';
      case 'Z5_ESCAPE_SHUTTER':
        return 'Crouch beneath the open shutter to escape.';
    }
  }

  private getStage1Whisper(stepId: ObjectiveStepId): string {
    const mapKey = keybinds.getLabel('toggleMap');
    switch (stepId) {
      case 'Z1_TAKE_FLASHLIGHT':
        return 'There has to be a flashlight near my bed in Ward 104... check the nightstand.';
      case 'Z1_FIND_FUSE':
        return `Maintenance leaves spare 30A fuses in the northern exam rooms—try Exam Room B. Press [${mapKey}] to check the map.`;
      case 'Z1_POWER_BREAKER':
        return `The Nurse's Station breaker box is right by the Ward corridor junction. Press [${mapKey}] to check the map.`;
      case 'Z2_ENTER_ER_FIND_KEYCARD':
        return `Security kept the Morgue Keycard inside the Triage Office off the west side of the ER. Press [${mapKey}] for the map.`;
      case 'Z2_UNLOCK_MORGUE':
        return `The Morgue security doors sit along the south-east hall of the Emergency Dept. Press [${mapKey}] to orient.`;
      case 'Z3_FIND_BOLT_CUTTERS':
        return `Check the Cold Lab alcove in the south-west corner of the Morgue for heavy cutters. Press [${mapKey}] for the map.`;
      case 'Z3_UNSEAL_TUNNELS':
        return `The chained maintenance gate is on the south-east side of the Morgue loop. Press [${mapKey}] to check the map.`;
      case 'Z4_RESTORE_BREAKERS':
        return `Trace the West, North, and East pipeway branches for the remaining red breaker LEDs. Press [${mapKey}] for the map.`;
      case 'Z5_PULL_OVERRIDE':
        return `Head south through the unsealed blast door—the manual shutter override lever is on the east lobby wall.`;
      case 'Z5_SURVIVE_SHUTTER':
      case 'Z5_ESCAPE_SHUTTER':
        return `Keep moving—crouch under the south emergency shutter as soon as it clears!`;
    }
  }

  private handleLockedInteract(
    lockType: 'breaker_z1' | 'breaker_no_fuse' | 'keycard_morgue' | 'chains_tunnels' | 'breakers_z4'
  ): void {
    let text = '';
    if (lockType === 'breaker_z1') {
      if (this.inventory.hasKeyItem('fuse_30a')) {
        text = "Magnetic lock is dead. Slot the 30A fuse into the Nurse's Station breaker box.";
        this.unlockMapLead('Z1_POWER_BREAKER', true);
      } else {
        text = "Power's out on these doors. Needs a 30A fuse for the Nurse's Station breaker—check the Ward exam rooms.";
        this.unlockMapLead('Z1_FIND_FUSE', true);
      }
    } else if (lockType === 'breaker_no_fuse') {
      text = 'Dead switch. Needs a 30A fuse—check the Ward exam rooms across the corridor.';
      this.unlockMapLead('Z1_FIND_FUSE', true);
    } else if (lockType === 'keycard_morgue') {
      text = 'Electronic strike is locked. Need a Morgue Keycard—check the ER Triage Office.';
      this.unlockMapLead('Z2_ENTER_ER_FIND_KEYCARD', true);
    } else if (lockType === 'chains_tunnels') {
      text = 'Heavy chain. Bolt cutters from the Morgue cold labs should snap it.';
      this.unlockMapLead('Z3_FIND_BOLT_CUTTERS', true);
    } else if (lockType === 'breakers_z4') {
      const n = this.inventory.tunnelBreakersFlipped.size;
      text = `Blast door has no power (${n}/3). Flip all three auxiliary breakers in the West, North, and East tunnel branches.`;
      this.unlockMapLead('Z4_RESTORE_BREAKERS', true);
    }

    if (text) {
      this.events.emit('THOUGHT_WHISPER', { text, durationSec: 4.4 });
    }
  }

  private handleLoreClue(loreId: string): void {
    if (loreId === 'note_nurse_1' && !this.inventory.breakerZ1Powered) {
      this.unlockMapLead(this.inventory.hasKeyItem('fuse_30a') ? 'Z1_POWER_BREAKER' : 'Z1_FIND_FUSE', true);
    } else if (loreId === 'note_intake_2' && !this.inventory.morgueUnlocked) {
      this.unlockMapLead('Z2_ENTER_ER_FIND_KEYCARD', true);
    } else if (loreId === 'note_transcript_4' && !this.inventory.exitLobbyUnlocked) {
      this.unlockMapLead('Z4_RESTORE_BREAKERS', true);
    }
  }

  private emitObjectiveReveal(isRecall: boolean): void {
    this.sound.playLocalSound('ui_relay_click', { volume: 0.22, pitch: 0.66, reverbSend: 0.14 });
    this.events.emit('OBJECTIVE_UPDATED', {
      stepId: this.currentStep,
      text: this.formatObjectiveText(this.currentStep),
      isRecall,
    });
  }

  private resolveActiveTarget(px: number, pz: number, out: { x: number; z: number }): void {
    if (this.currentStep === 'Z4_RESTORE_BREAKERS') {
      let bestDistSq = Infinity;
      let bx = 14.0;
      let bz = 54.0;
      for (let i = 0; i < TUNNEL_BREAKERS.length; i++) {
        const tb = TUNNEL_BREAKERS[i];
        if (this.inventory.tunnelBreakersFlipped.has(tb.id)) continue;
        const dx = tb.x - px;
        const dz = tb.z - pz;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bx = tb.x;
          bz = tb.z;
        }
      }
      out.x = bx;
      out.z = bz;
      return;
    }
    const meta = STEP_META[this.currentStep];
    out.x = meta.x;
    out.z = meta.z;
  }

  private computeCardinal(dx: number, dz: number): string {
    // Map coordinates: +X is EAST, +Z is SOUTH, -Z is NORTH
    const octant = Math.round(Math.atan2(dz, dx) / (Math.PI / 4));
    return CARDINALS[(octant + 8) % 8];
  }

  public dispose(): void {
    for (let i = 0; i < this.unsubs.length; i++) this.unsubs[i]();
    this.unsubs.length = 0;
  }
}
