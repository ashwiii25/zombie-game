import type { HospitalZoneId } from '../core/EventBus';
import { LORE_NOTES, type LoreNoteSpec } from '../world/MapData';

const CHECKPOINT_STORAGE_KEY = 'dead_frequency_checkpoint_v1';

export type KeyItemId = 'fuse_30a' | 'morgue_keycard' | 'bolt_cutters';

export interface CheckpointData {
  zoneId: HospitalZoneId;
  health: number;
  battery: number;
  hasFlashlight: boolean;
  hasRadio: boolean;
  hasPistol: boolean;
  pistolAmmo: number;
  keyItems: KeyItemId[];
  batteries: number;
  medkits: number;
  collectedLoreIds: string[];
  collectedPickupIds: string[];
  breakerZ1Powered: boolean;
  morgueUnlocked: boolean;
  tunnelsUnlocked: boolean;
  tunnelBreakersFlipped: string[];
  exitLobbyUnlocked: boolean;
  elapsedSec: number;
  shotsFired: number;
  timesSpotted: number;
  exploredMapHex?: string;
  dismissedTutorials?: string[];
  revealedMapLeads?: string[];
}

export class Inventory {
  public hasFlashlight = false;
  public hasRadio = false;
  public readonly keyItems = new Set<KeyItemId>();
  public batteries = 0;
  public medkits = 0;

  public readonly collectedLoreIds = new Set<string>();
  public readonly collectedPickupIds = new Set<string>();

  // Progression flags
  public currentZoneId: HospitalZoneId = 'z1_ward';
  public breakerZ1Powered = false;
  public morgueUnlocked = false;
  public tunnelsUnlocked = false;
  public readonly tunnelBreakersFlipped = new Set<string>();
  public exitLobbyUnlocked = false;

  // Run telemetry for Escape Summary
  public elapsedSec = 0;
  public shotsFired = 0;
  public timesSpotted = 0;

  public addKeyItem(id: KeyItemId): void {
    this.keyItems.add(id);
  }

  public hasKeyItem(id: KeyItemId): boolean {
    return this.keyItems.has(id);
  }

  public addLore(id: string): void {
    this.collectedLoreIds.add(id);
  }

  public getCollectedLoreDocs(): LoreNoteSpec[] {
    return LORE_NOTES.filter((n) => this.collectedLoreIds.has(n.id));
  }

  public resetNewGame(): void {
    this.hasFlashlight = false;
    this.hasRadio = false;
    this.keyItems.clear();
    this.batteries = 0;
    this.medkits = 0;
    this.collectedLoreIds.clear();
    this.collectedPickupIds.clear();
    this.currentZoneId = 'z1_ward';
    this.breakerZ1Powered = false;
    this.morgueUnlocked = false;
    this.tunnelsUnlocked = false;
    this.tunnelBreakersFlipped.clear();
    this.exitLobbyUnlocked = false;
    this.elapsedSec = 0;
    this.shotsFired = 0;
    this.timesSpotted = 0;
  }

  public toCheckpoint(
    health: number,
    battery: number,
    hasPistol: boolean,
    pistolAmmo: number,
    exploredMapHex?: string,
    dismissedTutorials?: string[],
    revealedMapLeads?: string[]
  ): CheckpointData {
    return {
      zoneId: this.currentZoneId,
      health: Math.max(40, Math.round(health)),
      battery: Math.max(25, Math.round(battery)),
      hasFlashlight: this.hasFlashlight,
      hasRadio: this.hasRadio,
      hasPistol,
      pistolAmmo,
      keyItems: Array.from(this.keyItems),
      batteries: this.batteries,
      medkits: this.medkits,
      collectedLoreIds: Array.from(this.collectedLoreIds),
      collectedPickupIds: Array.from(this.collectedPickupIds),
      breakerZ1Powered: this.breakerZ1Powered,
      morgueUnlocked: this.morgueUnlocked,
      tunnelsUnlocked: this.tunnelsUnlocked,
      tunnelBreakersFlipped: Array.from(this.tunnelBreakersFlipped),
      exitLobbyUnlocked: this.exitLobbyUnlocked,
      elapsedSec: this.elapsedSec,
      shotsFired: this.shotsFired,
      timesSpotted: this.timesSpotted,
      exploredMapHex,
      dismissedTutorials,
      revealedMapLeads,
    };
  }

  public applyCheckpoint(data: CheckpointData): void {
    this.currentZoneId = data.zoneId;
    this.hasFlashlight = data.hasFlashlight;
    this.hasRadio = data.hasRadio;
    this.keyItems.clear();
    for (const k of data.keyItems) this.keyItems.add(k);
    this.batteries = data.batteries;
    this.medkits = data.medkits;
    this.collectedLoreIds.clear();
    for (const l of data.collectedLoreIds) this.collectedLoreIds.add(l);
    this.collectedPickupIds.clear();
    for (const p of data.collectedPickupIds) this.collectedPickupIds.add(p);
    this.breakerZ1Powered = data.breakerZ1Powered;
    this.morgueUnlocked = data.morgueUnlocked;
    this.tunnelsUnlocked = data.tunnelsUnlocked;
    this.tunnelBreakersFlipped.clear();
    for (const b of data.tunnelBreakersFlipped) this.tunnelBreakersFlipped.add(b);
    this.exitLobbyUnlocked = data.exitLobbyUnlocked;
    this.elapsedSec = data.elapsedSec ?? 0;
    this.shotsFired = data.shotsFired ?? 0;
    this.timesSpotted = data.timesSpotted ?? 0;
  }
}

export function saveCheckpointToStorage(data: CheckpointData): void {
  try {
    window.localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore sandboxed storage quota errors
  }
}

export function loadCheckpointFromStorage(): CheckpointData | null {
  try {
    const raw = window.localStorage.getItem(CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CheckpointData>;
    if (!parsed || typeof parsed.zoneId !== 'string') return null;
    return {
      zoneId: parsed.zoneId as HospitalZoneId,
      health: typeof parsed.health === 'number' ? parsed.health : 100,
      battery: typeof parsed.battery === 'number' ? parsed.battery : 100,
      hasFlashlight: Boolean(parsed.hasFlashlight),
      hasRadio: Boolean(parsed.hasRadio),
      hasPistol: Boolean(parsed.hasPistol),
      pistolAmmo: typeof parsed.pistolAmmo === 'number' ? parsed.pistolAmmo : 0,
      keyItems: Array.isArray(parsed.keyItems) ? (parsed.keyItems as KeyItemId[]) : [],
      batteries: typeof parsed.batteries === 'number' ? parsed.batteries : 0,
      medkits: typeof parsed.medkits === 'number' ? parsed.medkits : 0,
      collectedLoreIds: Array.isArray(parsed.collectedLoreIds) ? parsed.collectedLoreIds : [],
      collectedPickupIds: Array.isArray(parsed.collectedPickupIds) ? parsed.collectedPickupIds : [],
      breakerZ1Powered: Boolean(parsed.breakerZ1Powered),
      morgueUnlocked: Boolean(parsed.morgueUnlocked),
      tunnelsUnlocked: Boolean(parsed.tunnelsUnlocked),
      tunnelBreakersFlipped: Array.isArray(parsed.tunnelBreakersFlipped)
        ? parsed.tunnelBreakersFlipped
        : [],
      exitLobbyUnlocked: Boolean(parsed.exitLobbyUnlocked),
      elapsedSec: typeof parsed.elapsedSec === 'number' ? parsed.elapsedSec : 0,
      shotsFired: typeof parsed.shotsFired === 'number' ? parsed.shotsFired : 0,
      timesSpotted: typeof parsed.timesSpotted === 'number' ? parsed.timesSpotted : 0,
      exploredMapHex: typeof parsed.exploredMapHex === 'string' ? parsed.exploredMapHex : undefined,
      dismissedTutorials: Array.isArray(parsed.dismissedTutorials)
        ? parsed.dismissedTutorials.filter((v): v is string => typeof v === 'string')
        : undefined,
      revealedMapLeads: Array.isArray(parsed.revealedMapLeads)
        ? parsed.revealedMapLeads.filter((v): v is string => typeof v === 'string')
        : undefined,
    };
  } catch {
    return null;
  }
}

export function clearCheckpointStorage(): void {
  try {
    window.localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
  } catch {
    // ignore
  }
}
