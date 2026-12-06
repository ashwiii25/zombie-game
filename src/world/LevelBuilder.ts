import * as THREE from 'three';
import { CELL_SIZE, CollisionGrid } from '../core/CollisionGrid';
import { NOISE_RADIUS, type EventBus, type HospitalZoneId, type InteractTargetPayload } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';
import type { Inventory } from '../player/Inventory';
import { createWorldTextures, type WorldTextures } from './TextureFactory';
import {
  BOLT_CUTTERS_POS,
  BREAKER_BOX_POS,
  DOORS,
  EMERGENCY_FUSE_POS,
  EXIT_LEVER_POS,
  EXIT_SHUTTER_POS,
  FLASHLIGHT_PICKUP_POS,
  getZoneForPos,
  HOSPITAL_ZONES,
  LORE_NOTES,
  MAP_COLS,
  MAP_ROWS,
  MORGUE_KEYCARD_POS,
  RADIO_POS,
  TUNNEL_BREAKERS,
  type DoorSpec,
} from './MapData';
import { createPropMaterials, type PropMaterials } from './PropFactory';
import {
  createBreakerBox,
  createDoorAssembly,
  createEmergencyFuse,
  createErExitSign,
  createLoreNoteMesh,
} from './InteractiveProps';
import {
  createAmmoBoxPickup,
  createBatteryPickup,
  createBoltCuttersPickup,
  createExitOverrideLever,
  createFlashlightPickup,
  createKeycardPickup,
  createMedkitPickup,
  updatePickupGlints,
  WORLD_CONSUMABLES,
  type GlintEntry,
} from './PickupFactory';
import type { DriftingMistCard } from './EnvDetailBuilder';
import { buildStaticRoomShell, type FlickerFixture, type StrobeWindow } from './RoomShellBuilder';
import { ElectricalSparkPool } from './WayfindingBuilder';

export interface InteractableEntry {
  id: string;
  meshes: THREE.Object3D[];
  getPrompt: () => InteractTargetPayload | null;
  interact: () => void;
}

interface DoorRuntime {
  spec: DoorSpec;
  pivots: THREE.Group[];
  statusLedMat?: THREE.MeshStandardMaterial;
  isOpen: boolean;
  locked: boolean;
  currentAngle: number;
  targetAngle: number;
  shake: number;
  colliderId: string;
  deferredCollider: boolean;
}

interface TunnelBreakerRuntime {
  id: string;
  ledMat: THREE.MeshStandardMaterial;
  flipped: boolean;
}

const CLIMAX_DURATION_SEC = 35.0;
const _doorPosScratch = new THREE.Vector3();
const _itemPosScratch = new THREE.Vector3();
const _targetFogColor = new THREE.Color(0x050908);
const _endingFogColor = new THREE.Color(0xdce6ea);

/** Zero-allocation visibility check walking up the Three.js parent chain. */
export function isObjectChainVisible(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

export class LevelBuilder {
  public readonly collisionGrid: CollisionGrid;
  public readonly zoneGroups: Record<HospitalZoneId, THREE.Group>;
  public readonly interactables = new Map<string, InteractableEntry>();
  public readonly interactMeshes: THREE.Object3D[] = [];
  public readonly crouchObstacles: THREE.Object3D[] = [];

  private readonly textures: WorldTextures;
  private readonly doors: DoorRuntime[] = [];
  private readonly fixtures: FlickerFixture[];
  private readonly strobeWindows: StrobeWindow[];
  private readonly mistCards: DriftingMistCard[];
  private readonly extraTextures: THREE.Texture[];
  private readonly glints: GlintEntry[] = [];
  private readonly pickupNodes = new Map<string, THREE.Object3D>();
  private readonly tunnelBreakers: TunnelBreakerRuntime[] = [];
  private readonly visibleZoneSet = new Set<HospitalZoneId>(['z1_ward', 'z2_er']);
  private readonly sparkPool: ElectricalSparkPool;

  private radioLedMat: THREE.MeshStandardMaterial | null;
  private breakerLedMat: THREE.MeshStandardMaterial | null = null;
  private breakerFuseMesh: THREE.Mesh | null = null;
  private erSignMat: THREE.MeshStandardMaterial | null = null;
  private exitShutterMesh!: THREE.Mesh;
  private exitLeverPivot!: THREE.Group;
  private exitLeverLedMat!: THREE.MeshStandardMaterial;
  private exitLeverBezelMat!: THREE.MeshStandardMaterial;
  private exteriorMistMat!: THREE.MeshBasicMaterial;

  public currentZoneId: HospitalZoneId = 'z1_ward';
  private currentZoneName: string = HOSPITAL_ZONES[0].name;
  public climaxActive = false;
  public climaxElapsed = 0;
  public endingActive = false;
  private climaxNoiseTimer = 0;

  private onAcquireFlashlight: (() => void) | null = null;
  private onAddAmmo: ((amount: number) => void) | null = null;
  private onTunnelBreakerFlipped: ((count: number) => void) | null = null;
  private onTriggerEscape: (() => void) | null = null;
  public onFinalBreakerUnseal: ((pos: THREE.Vector3) => void) | null = null;
  public isLightHijacked: ((light: THREE.PointLight) => boolean) | null = null;
  private readonly titleFixtureOverrides = new Map<string, { mult: number; colorHex?: number }>();

  constructor(
    private readonly scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    private readonly events: EventBus,
    private readonly inventory: Inventory,
    prebakedTextures?: WorldTextures
  ) {
    this.collisionGrid = new CollisionGrid(MAP_COLS, MAP_ROWS, CELL_SIZE);
    this.textures = prebakedTextures ?? createWorldTextures(renderer);
    this.scene.add(new THREE.HemisphereLight(0x324656, 0x101418, 0.36));

    const propMats = createPropMaterials(this.textures);
    const shell = buildStaticRoomShell(
      this.scene,
      this.collisionGrid,
      this.textures,
      propMats,
      renderer.capabilities.getMaxAnisotropy()
    );
    this.zoneGroups = shell.zoneGroups;
    this.fixtures = shell.fixtures;
    this.crouchObstacles.push(...shell.crouchObstacles);
    this.radioLedMat = shell.radioLedMat;
    this.strobeWindows = shell.strobeWindows;
    this.mistCards = shell.mistCards;
    this.extraTextures = shell.extraTextures;
    this.sparkPool = new ElectricalSparkPool(this.scene);

    for (const spec of DOORS) this.buildDoor(spec, propMats);

    const erSign = createErExitSign(22.0, 2.65, 19.86);
    this.erSignMat = erSign.signMat;
    this.zoneGroups.z1_ward.add(erSign.root);

    this.buildKeyItemsAndBreakers(propMats);
    this.buildConsumables();
    this.buildLoreNotes();
    this.buildRadioInteractable();
    this.buildExitShutterAndLever(propMats);
    this.applyZoneCulling('z1_ward');
  }

  public bindCallbacks(cbs: {
    onAcquireFlashlight: () => void;
    onAddAmmo: (amount: number) => void;
    onTunnelBreakerFlipped: (count: number) => void;
    onTriggerEscape: () => void;
  }): void {
    this.onAcquireFlashlight = cbs.onAcquireFlashlight;
    this.onAddAmmo = cbs.onAddAmmo;
    this.onTunnelBreakerFlipped = cbs.onTunnelBreakerFlipped;
    this.onTriggerEscape = cbs.onTriggerEscape;
  }

  public getVisibleZoneIds(): ReadonlySet<HospitalZoneId> {
    return this.visibleZoneSet;
  }

  public getZoneGroup(zoneId: HospitalZoneId): THREE.Group {
    return this.zoneGroups[zoneId];
  }

  public setTitleDoorAjar(doorId: string, angleRad: number): void {
    const d = this.doors.find((item) => item.spec.id === doorId);
    if (!d || d.spec.isDouble) return;
    d.currentAngle = angleRad;
    d.targetAngle = angleRad;
    if (d.pivots.length > 0) d.pivots[0].rotation.y = angleRad;
  }

  public setTitleFixtureOverride(fixtureId: string, mult: number | null, colorHex?: number): void {
    if (mult === null) {
      this.titleFixtureOverrides.delete(fixtureId);
    } else {
      this.titleFixtureOverrides.set(fixtureId, { mult, colorHex });
    }
  }

  public getTextures(): WorldTextures {
    return this.textures;
  }

  /**
   * Temporarily unhides all 5 zones while WebGL compiles shader programs so entering
   * Morgue/Tunnels/Exit later triggers zero mid-game shader compilation hitches.
   */
  public prewarmAllZoneShaders(compileFn: () => void): void {
    const restoreZone = this.currentZoneId;
    try {
      for (let i = 0; i < HOSPITAL_ZONES.length; i++) {
        this.zoneGroups[HOSPITAL_ZONES[i].id].visible = true;
      }
      compileFn();
    } finally {
      this.applyZoneCulling(restoreZone);
    }
  }

  /**
   * Non-blocking per-zone shader prewarm: compiles one hospital zone per animation frame
   * so the loading screen animates smoothly at 60 FPS on integrated GPUs, and guarantees
   * strict Active+Adjacent zone culling restoration in `finally`.
   */
  public async prewarmAllZoneShadersAsync(
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera,
    yieldFrame: () => Promise<void>,
    isCancelled?: () => boolean,
    onZoneDone?: (frac01: number) => void
  ): Promise<void> {
    const restoreZone = this.currentZoneId;
    try {
      const total = HOSPITAL_ZONES.length;
      for (let i = 0; i < total; i++) {
        if (isCancelled?.()) return;
        const targetId = HOSPITAL_ZONES[i].id;
        for (let z = 0; z < total; z++) {
          this.zoneGroups[HOSPITAL_ZONES[z].id].visible = HOSPITAL_ZONES[z].id === targetId;
        }
        renderer.compile(this.scene, camera);
        onZoneDone?.((i + 1) / total);
        if (i < total - 1) {
          await yieldFrame();
        }
      }
    } finally {
      this.applyZoneCulling(restoreZone);
    }
  }

  public getClimaxRemainingSec(): number {
    return this.climaxActive ? Math.max(0, CLIMAX_DURATION_SEC - this.climaxElapsed) : 0;
  }

  public isShutterPassable(): boolean {
    return this.climaxActive && this.climaxElapsed / CLIMAX_DURATION_SEC >= 0.92;
  }

  public getDoorStatus(doorId: string): { locked: boolean; isOpen: boolean } | null {
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.spec.id === doorId) {
        return { locked: d.locked, isOpen: d.isOpen };
      }
    }
    return null;
  }

  public applyZoneCulling(activeZoneId: HospitalZoneId): void {
    this.currentZoneId = activeZoneId;
    this.visibleZoneSet.clear();
    this.visibleZoneSet.add(activeZoneId);
    const meta = HOSPITAL_ZONES.find((z) => z.id === activeZoneId) ?? HOSPITAL_ZONES[0];
    this.currentZoneName = meta.name;
    for (let i = 0; i < meta.neighbors.length; i++) {
      this.visibleZoneSet.add(meta.neighbors[i]);
    }
    for (let i = 0; i < HOSPITAL_ZONES.length; i++) {
      const id = HOSPITAL_ZONES[i].id;
      this.zoneGroups[id].visible = this.visibleZoneSet.has(id);
    }
    // Enforce strict <= 3 active PointLights everywhere: disable Ward 104's secondary PointLight outside Zone 1
    for (let i = 0; i < this.fixtures.length; i++) {
      const f = this.fixtures[i];
      if (f.id === 'fluor_ward_104' && f.pointLight) {
        f.pointLight.visible = activeZoneId === 'z1_ward';
      }
    }
  }

  public isFixtureIndexBlackedOut(index: number): boolean {
    const f = this.fixtures[index];
    return f ? f.blackoutTimer > 0 : false;
  }

  public resetClimaxState(): void {
    this.climaxActive = false;
    this.climaxElapsed = 0;
    this.endingActive = false;
    this.climaxNoiseTimer = 0;
    this.exitShutterMesh.position.y = 1.6;
    this.exitLeverPivot.rotation.x = -0.35;
    this.exitLeverLedMat.color.setHex(0xffb838);
    this.exitLeverLedMat.emissive.setHex(0xe69820);
    if (this.exitLeverBezelMat) {
      this.exitLeverBezelMat.color.setHex(0x3a2016);
      this.exitLeverBezelMat.emissive.setHex(0xe8501c);
      this.exitLeverBezelMat.emissiveIntensity = 0;
    }
    this.collisionGrid.setColliderEnabled('exit_shutter_leaf', true);
    this.collisionGrid.setColliderCrouchPassable('exit_shutter_leaf', false);
  }

  public syncFromInventory(): void {
    this.resetClimaxState();

    // Clear any lingering electrical sabotage or blackout timers on checkpoint reload
    for (let i = 0; i < this.fixtures.length; i++) {
      this.fixtures[i].blackoutTimer = 0;
      this.fixtures[i].arcTimer = 0;
    }

    const setVis = (id: string, visible: boolean) => {
      const node = this.pickupNodes.get(id);
      if (node) node.visible = visible;
    };
    setVis('item_flashlight', !this.inventory.hasFlashlight);
    setVis('item_haunted_radio', !this.inventory.hasRadio);
    setVis('item_emergency_fuse', !this.inventory.hasKeyItem('fuse_30a') && !this.inventory.breakerZ1Powered);
    setVis('item_morgue_keycard', !this.inventory.hasKeyItem('morgue_keycard') && !this.inventory.morgueUnlocked);
    setVis('item_bolt_cutters', !this.inventory.hasKeyItem('bolt_cutters') && !this.inventory.tunnelsUnlocked);
    for (const c of WORLD_CONSUMABLES) {
      setVis(c.id, !this.inventory.collectedPickupIds.has(c.id));
    }

    if (this.radioLedMat) this.radioLedMat.emissiveIntensity = this.inventory.hasRadio ? 0 : 2.2;
    if (this.breakerFuseMesh) this.breakerFuseMesh.visible = this.inventory.breakerZ1Powered;
    if (this.breakerLedMat) {
      this.breakerLedMat.color.setHex(this.inventory.breakerZ1Powered ? 0x30e88a : 0xff3b30);
      this.breakerLedMat.emissive.setHex(this.inventory.breakerZ1Powered ? 0x20d878 : 0xff2820);
    }
    if (this.erSignMat) {
      this.erSignMat.color.setHex(this.inventory.breakerZ1Powered ? 0x3ef09a : 0xff4038);
      this.erSignMat.emissive.setHex(this.inventory.breakerZ1Powered ? 0x1ac872 : 0xd62420);
    }

    for (const tb of this.tunnelBreakers) {
      tb.flipped = this.inventory.tunnelBreakersFlipped.has(tb.id);
      tb.ledMat.color.setHex(tb.flipped ? 0x30e88a : 0xff3b30);
      tb.ledMat.emissive.setHex(tb.flipped ? 0x20d878 : 0xff2820);
    }

    for (const d of this.doors) {
      let locked = d.spec.locked;
      if (d.spec.lockType === 'breaker_z1' && this.inventory.breakerZ1Powered) locked = false;
      if (d.spec.lockType === 'keycard_morgue' && this.inventory.morgueUnlocked) locked = false;
      if (d.spec.lockType === 'chains_tunnels' && this.inventory.tunnelsUnlocked) locked = false;
      if (d.spec.lockType === 'breakers_z4' && this.inventory.exitLobbyUnlocked) locked = false;
      d.locked = locked;
      if (d.statusLedMat) {
        d.statusLedMat.color.setHex(locked ? 0xd92626 : 0x38d97c);
        d.statusLedMat.emissive.setHex(locked ? 0xd92626 : 0x24c86c);
        d.statusLedMat.emissiveIntensity = locked ? 2.0 : 1.9;
      }
      const shouldStartOpen = !locked && Boolean(d.spec.lockType);
      d.isOpen = shouldStartOpen;
      d.deferredCollider = false;
      d.targetAngle = shouldStartOpen ? Math.PI * 0.52 * d.spec.swingDir : 0;
      d.currentAngle = d.targetAngle;
      if (d.spec.isDouble && d.pivots.length === 2) {
        d.pivots[0].rotation.y = d.currentAngle;
        d.pivots[1].rotation.y = -d.currentAngle;
      } else if (d.pivots.length > 0) {
        d.pivots[0].rotation.y = d.currentAngle;
      }
      this.collisionGrid.setColliderEnabled(d.colliderId, !shouldStartOpen);
    }

    this.applyZoneCulling(this.inventory.currentZoneId);
  }

  private buildRadioInteractable(): void {
    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.76, 0.56, 0.68),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.position.set(RADIO_POS.x, RADIO_POS.y, RADIO_POS.z);
    hitMesh.userData.interactId = 'item_haunted_radio';
    this.zoneGroups.z1_ward.add(hitMesh);
    this.pickupNodes.set('item_haunted_radio', hitMesh);

    this.registerInteractable({
      id: 'item_haunted_radio',
      meshes: [hitMesh],
      getPrompt: () =>
        this.inventory.hasRadio
          ? null
          : { id: 'item_haunted_radio', label: '104.7 MHz Radio', actionText: `[${keybinds.getLabel('interact')}] Take Pocket Radio` },
      interact: () => {
        if (this.inventory.hasRadio) return;
        this.inventory.hasRadio = true;
        hitMesh.visible = false;
        if (this.radioLedMat) this.radioLedMat.emissiveIntensity = 0;
        _itemPosScratch.set(RADIO_POS.x, RADIO_POS.y, RADIO_POS.z);
        this.events.emit('RADIO_PICKED_UP', { position: _itemPosScratch });
        this.events.emit('NOTIFICATION', {
          message: '104.7 MHz: "Unit 7... proceed to South Exit... extraction active."',
          tone: 'info',
        });
      },
    });
  }

  private buildLoreNotes(): void {
    for (const note of LORE_NOTES) {
      const meshGroup = createLoreNoteMesh(note.id, note.style, note.x, note.y, note.z, note.rotY);
      this.zoneGroups[note.zoneId].add(meshGroup);
      this.registerInteractable({
        id: note.id,
        meshes: meshGroup.children,
        getPrompt: () => ({ id: note.id, label: note.label, actionText: `[${keybinds.getLabel('interact')}] Read ${note.label}` }),
        interact: () => {
          this.inventory.addLore(note.id);
          this.events.emit('LORE_OPEN', {
            id: note.id,
            title: note.title,
            subtitle: note.subtitle,
            date: note.date,
            body: note.body,
            style: note.style,
          });
        },
      });
    }
  }

  private buildKeyItemsAndBreakers(propMats: PropMaterials): void {
    // 1. Tactical Flashlight in Ward Room 104
    const fl = createFlashlightPickup(FLASHLIGHT_PICKUP_POS.x, FLASHLIGHT_PICKUP_POS.y, FLASHLIGHT_PICKUP_POS.z);
    this.zoneGroups.z1_ward.add(fl.root);
    this.pickupNodes.set('item_flashlight', fl.root);
    this.glints.push({ mat: fl.glintMat, x: FLASHLIGHT_PICKUP_POS.x, z: FLASHLIGHT_PICKUP_POS.z, baseEmissive: 1.5, pulseSpeed: 2.8, group: fl.root });
    this.registerInteractable({
      id: 'item_flashlight',
      meshes: fl.root.children,
      getPrompt: () => (this.inventory.hasFlashlight ? null : { id: 'item_flashlight', label: 'Tactical Flashlight', actionText: `[${keybinds.getLabel('interact')}] Take Flashlight` }),
      interact: () => {
        if (this.inventory.hasFlashlight) return;
        this.inventory.hasFlashlight = true;
        fl.root.visible = false;
        this.onAcquireFlashlight?.();
        _itemPosScratch.set(FLASHLIGHT_PICKUP_POS.x, FLASHLIGHT_PICKUP_POS.y, FLASHLIGHT_PICKUP_POS.z);
        this.events.emit('ITEM_COLLECTED', { id: 'item_flashlight', name: 'Tactical Flashlight', position: _itemPosScratch });
        this.events.emit('NOTIFICATION', { message: `Picked up: Tactical Flashlight ([${keybinds.getLabel('flashlight')}] Toggle, [${keybinds.getLabel('useBattery')}] Replace Battery)`, tone: 'info' });
      },
    });

    // 2. 30A Emergency Fuse (Zone 1 Exam Room B)
    const fuse = createEmergencyFuse(EMERGENCY_FUSE_POS.x, EMERGENCY_FUSE_POS.y, EMERGENCY_FUSE_POS.z);
    this.zoneGroups.z1_ward.add(fuse.root);
    this.pickupNodes.set('item_emergency_fuse', fuse.root);
    this.glints.push({ mat: fuse.glintMat, x: EMERGENCY_FUSE_POS.x, z: EMERGENCY_FUSE_POS.z, baseEmissive: 2.3, pulseSpeed: 4.2, group: fuse.root });
    this.registerInteractable({
      id: 'item_emergency_fuse',
      meshes: fuse.root.children,
      getPrompt: () => (this.inventory.hasKeyItem('fuse_30a') || this.inventory.breakerZ1Powered ? null : { id: 'item_emergency_fuse', label: '30A Fuse', actionText: `[${keybinds.getLabel('interact')}] Take 30A Fuse` }),
      interact: () => {
        if (this.inventory.hasKeyItem('fuse_30a')) return;
        this.inventory.addKeyItem('fuse_30a');
        fuse.root.visible = false;
        _itemPosScratch.set(EMERGENCY_FUSE_POS.x, EMERGENCY_FUSE_POS.y, EMERGENCY_FUSE_POS.z);
        this.events.emit('ITEM_COLLECTED', { id: 'item_emergency_fuse', name: '30A Fuse', position: _itemPosScratch });
        this.events.emit('NOTIFICATION', { message: "Picked up: 30A Fuse — install in Nurse's Station breaker.", tone: 'info' });
      },
    });

    // 3. Zone 1 Ward Breaker Box
    const breaker = createBreakerBox(propMats, BREAKER_BOX_POS.x, BREAKER_BOX_POS.y, BREAKER_BOX_POS.z);
    this.breakerLedMat = breaker.statusLedMat;
    this.breakerFuseMesh = breaker.insertedFuseMesh;
    this.zoneGroups.z1_ward.add(breaker.root);
    this.registerInteractable({
      id: 'breaker_box',
      meshes: [breaker.hitMesh],
      getPrompt: () => {
        if (this.inventory.breakerZ1Powered) return { id: 'breaker_box', label: 'Ward Breaker Panel', actionText: 'Auxiliary Power Online' };
        return this.inventory.hasKeyItem('fuse_30a')
          ? { id: 'breaker_box', label: 'Ward Breaker Panel', actionText: `[${keybinds.getLabel('interact')}] Insert 30A Fuse` }
          : { id: 'breaker_box', label: 'Ward Breaker Panel', actionText: 'Missing 30A Fuse — Search Exam Room B', locked: true };
      },
      interact: () => {
        if (this.inventory.breakerZ1Powered) return;
        if (!this.inventory.hasKeyItem('fuse_30a')) {
          this.events.emit('LOCKED_INTERACT', { id: 'breaker_box', lockType: 'breaker_no_fuse' });
          return;
        }
        this.inventory.breakerZ1Powered = true;
        if (this.breakerFuseMesh) this.breakerFuseMesh.visible = true;
        if (this.breakerLedMat) {
          this.breakerLedMat.color.setHex(0x30e88a);
          this.breakerLedMat.emissive.setHex(0x20d878);
        }
        if (this.erSignMat) {
          this.erSignMat.color.setHex(0x3ef09a);
          this.erSignMat.emissive.setHex(0x1ac872);
        }
        this.unlockAndOpenDoor('door_er_exit');
        _itemPosScratch.set(BREAKER_BOX_POS.x, BREAKER_BOX_POS.y, BREAKER_BOX_POS.z);
        this.events.emit('BREAKER_POWERED', { id: 'breaker_box', position: _itemPosScratch });
        this.events.emit('VHS_INTERFERENCE', { strength: 0.72, durationMs: 600 });
        this.events.emit('NOTIFICATION', { message: 'Power restored — Emergency Dept. double doors unlocked.', tone: 'success' });
      },
    });

    // 4. Morgue Keycard (Zone 2 Triage Office)
    const kc = createKeycardPickup('item_morgue_keycard', MORGUE_KEYCARD_POS.x, MORGUE_KEYCARD_POS.y, MORGUE_KEYCARD_POS.z);
    this.zoneGroups.z2_er.add(kc.root);
    this.pickupNodes.set('item_morgue_keycard', kc.root);
    this.glints.push({ mat: kc.glintMat, x: MORGUE_KEYCARD_POS.x, z: MORGUE_KEYCARD_POS.z, baseEmissive: 2.4, pulseSpeed: 4.5, group: kc.root });
    this.registerInteractable({
      id: 'item_morgue_keycard',
      meshes: kc.root.children,
      getPrompt: () => (this.inventory.hasKeyItem('morgue_keycard') || this.inventory.morgueUnlocked ? null : { id: 'item_morgue_keycard', label: 'Morgue Keycard', actionText: `[${keybinds.getLabel('interact')}] Take Morgue Keycard` }),
      interact: () => {
        if (this.inventory.hasKeyItem('morgue_keycard')) return;
        this.inventory.addKeyItem('morgue_keycard');
        kc.root.visible = false;
        _itemPosScratch.set(MORGUE_KEYCARD_POS.x, MORGUE_KEYCARD_POS.y, MORGUE_KEYCARD_POS.z);
        this.events.emit('ITEM_COLLECTED', { id: 'item_morgue_keycard', name: 'Morgue Keycard', position: _itemPosScratch });
        this.events.emit('NOTIFICATION', { message: 'Picked up: Morgue Keycard — unlocks South Morgue Access.', tone: 'info' });
      },
    });

    // 5. Bolt Cutters (Zone 3 Morgue Cold Lab)
    const bc = createBoltCuttersPickup('item_bolt_cutters', BOLT_CUTTERS_POS.x, BOLT_CUTTERS_POS.y, BOLT_CUTTERS_POS.z);
    this.zoneGroups.z3_morgue.add(bc.root);
    this.pickupNodes.set('item_bolt_cutters', bc.root);
    this.glints.push({ mat: bc.glintMat, x: BOLT_CUTTERS_POS.x, z: BOLT_CUTTERS_POS.z, baseEmissive: 1.0, pulseSpeed: 2.2, group: bc.root });
    this.registerInteractable({
      id: 'item_bolt_cutters',
      meshes: bc.root.children,
      getPrompt: () => (this.inventory.hasKeyItem('bolt_cutters') || this.inventory.tunnelsUnlocked ? null : { id: 'item_bolt_cutters', label: 'Bolt Cutters', actionText: `[${keybinds.getLabel('interact')}] Take Bolt Cutters` }),
      interact: () => {
        if (this.inventory.hasKeyItem('bolt_cutters')) return;
        this.inventory.addKeyItem('bolt_cutters');
        bc.root.visible = false;
        _itemPosScratch.set(BOLT_CUTTERS_POS.x, BOLT_CUTTERS_POS.y, BOLT_CUTTERS_POS.z);
        this.events.emit('ITEM_COLLECTED', { id: 'item_bolt_cutters', name: 'Bolt Cutters', position: _itemPosScratch });
        this.events.emit('NOTIFICATION', { message: 'Picked up: Bolt Cutters — cuts chains sealing Maintenance Tunnels.', tone: 'info' });
      },
    });

    // 6. Zone 4 — 3 Auxiliary Circuit Breakers
    for (const tb of TUNNEL_BREAKERS) {
      const box = createBreakerBox(propMats, tb.x, tb.y, tb.z);
      box.root.rotation.y = tb.rotY;
      box.hitMesh.userData.interactId = tb.id;
      this.zoneGroups.z4_tunnels.add(box.root);
      const rt: TunnelBreakerRuntime = { id: tb.id, ledMat: box.statusLedMat, flipped: false };
      this.tunnelBreakers.push(rt);

      this.registerInteractable({
        id: tb.id,
        meshes: [box.hitMesh],
        getPrompt: () =>
          rt.flipped
            ? { id: tb.id, label: tb.label, actionText: 'Circuit Engaged' }
            : { id: tb.id, label: tb.label, actionText: `[${keybinds.getLabel('interact')}] Flip ${tb.label}` },
        interact: () => {
          if (rt.flipped) return;
          rt.flipped = true;
          this.inventory.tunnelBreakersFlipped.add(tb.id);
          rt.ledMat.color.setHex(0x30e88a);
          rt.ledMat.emissive.setHex(0x20d878);
          const count = this.inventory.tunnelBreakersFlipped.size;
          _itemPosScratch.set(tb.x, tb.y, tb.z);
          this.events.emit('BREAKER_POWERED', { id: tb.id, position: _itemPosScratch });
          this.events.emit('VHS_INTERFERENCE', { strength: 0.48, durationMs: 420 });
          this.onTunnelBreakerFlipped?.(count);

          if (count >= 3) {
            this.inventory.exitLobbyUnlocked = true;
            this.unlockAndOpenDoor('door_exit_lobby');
            _doorPosScratch.set(14.0, 1.5, 60.0);
            this.onFinalBreakerUnseal?.(_doorPosScratch);
            this.events.emit('NOTIFICATION', { message: '3/3 Breakers online — Main Exit Lobby blast door unlocked!', tone: 'success' });
          } else {
            this.events.emit('NOTIFICATION', { message: `Auxiliary Breaker engaged (${count}/3). Tunnel power rising...`, tone: 'info' });
          }
        },
      });
    }
  }

  private buildConsumables(): void {
    for (const c of WORLD_CONSUMABLES) {
      const built =
        c.kind === 'battery'
          ? createBatteryPickup(c.id, c.x, c.y, c.z)
          : c.kind === 'medkit'
            ? createMedkitPickup(c.id, c.x, c.y, c.z)
            : createAmmoBoxPickup(c.id, c.x, c.y, c.z);
      this.zoneGroups[c.zoneId].add(built.root);
      this.pickupNodes.set(c.id, built.root);
      this.glints.push({ mat: built.glintMat, x: c.x, z: c.z, baseEmissive: 0.9, pulseSpeed: 2.6, group: built.root });

      const label = c.kind === 'battery' ? 'AA Batteries' : c.kind === 'medkit' ? 'Bandage / Medkit' : `9mm Ammo (+${c.amount})`;
      this.registerInteractable({
        id: c.id,
        meshes: built.root.children,
        getPrompt: () => (this.inventory.collectedPickupIds.has(c.id) ? null : { id: c.id, label, actionText: `[${keybinds.getLabel('interact')}] Take ${label}` }),
        interact: () => {
          if (this.inventory.collectedPickupIds.has(c.id)) return;
          this.inventory.collectedPickupIds.add(c.id);
          built.root.visible = false;
          if (c.kind === 'battery') this.inventory.batteries += c.amount;
          else if (c.kind === 'medkit') this.inventory.medkits += c.amount;
          else this.onAddAmmo?.(c.amount);
          _itemPosScratch.set(c.x, c.y, c.z);
          this.events.emit('ITEM_COLLECTED', { id: c.id, name: label, position: _itemPosScratch });
          this.events.emit('NOTIFICATION', { message: `Picked up: ${label}`, tone: 'info' });
        },
      });
    }
  }

  private buildExitShutterAndLever(propMats: PropMaterials): void {
    // Heavy corrugated Main Emergency Shutter at z=68.0
    this.exitShutterMesh = new THREE.Mesh(
      new THREE.BoxGeometry(EXIT_SHUTTER_POS.width, 3.2, 0.24),
      propMats.rustMetal
    );
    this.exitShutterMesh.position.set(EXIT_SHUTTER_POS.x, 1.6, EXIT_SHUTTER_POS.z);
    this.exitShutterMesh.castShadow = true;
    this.exitShutterMesh.receiveShadow = true;
    this.zoneGroups.z5_exit.add(this.exitShutterMesh);
    this.crouchObstacles.push(this.exitShutterMesh);

    this.collisionGrid.addAABB(
      'exit_shutter_leaf',
      EXIT_SHUTTER_POS.x - EXIT_SHUTTER_POS.width * 0.5,
      EXIT_SHUTTER_POS.z - 0.22,
      EXIT_SHUTTER_POS.x + EXIT_SHUTTER_POS.width * 0.5,
      EXIT_SHUTTER_POS.z + 0.22,
      true
    );

    // Blinding pale exterior fog plane beyond the shutter
    this.exteriorMistMat = new THREE.MeshBasicMaterial({ color: 0xcbd8de });
    const mistWall = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 3.4), this.exteriorMistMat);
    mistWall.position.set(EXIT_SHUTTER_POS.x, 1.7, 69.85);
    mistWall.rotation.y = Math.PI;
    this.zoneGroups.z5_exit.add(mistWall);

    // Manual Override Lever
    const lever = createExitOverrideLever(EXIT_LEVER_POS.x, EXIT_LEVER_POS.y, EXIT_LEVER_POS.z);
    this.exitLeverPivot = lever.armPivot;
    this.exitLeverLedMat = lever.ledMat;
    this.exitLeverBezelMat = lever.bezelMat;
    this.zoneGroups.z5_exit.add(lever.root);

    this.registerInteractable({
      id: 'exit_override_lever',
      meshes: lever.root.children,
      getPrompt: () =>
        this.climaxActive
          ? { id: 'exit_override_lever', label: 'Main Emergency Shutter', actionText: `SHUTTER OPENING — ${Math.ceil(this.getClimaxRemainingSec())}s` }
          : { id: 'exit_override_lever', label: 'Manual Override Lever', actionText: `[${keybinds.getLabel('interact')}] Pull Override Lever (Open Exit Shutter)` },
      interact: () => {
        if (this.climaxActive || this.endingActive) return;
        this.climaxActive = true;
        this.climaxElapsed = 0;
        this.climaxNoiseTimer = 0;
        this.exitLeverPivot.rotation.x = 0.72;
        this.exitLeverLedMat.color.setHex(0xff3028);
        this.exitLeverLedMat.emissive.setHex(0xff2018);
        this.events.emit('CLIMAX_STARTED', { durationSec: CLIMAX_DURATION_SEC });
        this.events.emit('NOTIFICATION', {
          message: 'HYDRAULIC OVERRIDE ENGAGED — Hold the lobby until the shutter clears!',
          tone: 'warning',
        });
      },
    });
  }

  private buildDoor(spec: DoorSpec, propMats: PropMaterials): void {
    const assembly = createDoorAssembly(spec, propMats);
    this.zoneGroups[spec.zoneId].add(assembly.root);

    const openingW = spec.isDouble ? 4.0 : 2.0;
    const infillW = Math.max(0.05, (openingW - spec.width) * 0.5);
    for (const side of [-1, 1]) {
      const offset = side * (spec.width * 0.5 + infillW * 0.5);
      if (spec.axis === 'x') {
        this.collisionGrid.addAABB(`${spec.id}_jamb_${side}`, spec.x + offset - infillW * 0.5, spec.z - 0.14, spec.x + offset + infillW * 0.5, spec.z + 0.14);
      } else {
        this.collisionGrid.addAABB(`${spec.id}_jamb_${side}`, spec.x - 0.14, spec.z + offset - infillW * 0.5, spec.x + 0.14, spec.z + offset + infillW * 0.5);
      }
    }

    const colliderId = `${spec.id}_leaf`;
    const halfSpan = spec.width * 0.5;
    if (spec.axis === 'x') {
      this.collisionGrid.addAABB(colliderId, spec.x - halfSpan, spec.z - 0.1, spec.x + halfSpan, spec.z + 0.1, true);
    } else {
      this.collisionGrid.addAABB(colliderId, spec.x - 0.1, spec.z - halfSpan, spec.x + 0.1, spec.z + halfSpan, true);
    }

    const runtime: DoorRuntime = {
      spec,
      pivots: assembly.pivots,
      statusLedMat: assembly.statusLedMat,
      isOpen: false,
      locked: spec.locked,
      currentAngle: 0,
      targetAngle: 0,
      shake: 0,
      colliderId,
      deferredCollider: false,
    };
    this.doors.push(runtime);

    this.registerInteractable({
      id: spec.id,
      meshes: assembly.hitMeshes,
      getPrompt: () => {
        const useKey = keybinds.getLabel('interact');
        if (!runtime.locked) {
          return { id: spec.id, label: spec.label, actionText: runtime.isOpen ? `[${useKey}] Close Door` : `[${useKey}] Open Door`, locked: false };
        }
        if (spec.lockType === 'keycard_morgue') {
          return this.inventory.hasKeyItem('morgue_keycard')
            ? { id: spec.id, label: spec.label, actionText: `[${useKey}] Swipe Morgue Keycard`, locked: false }
            : { id: spec.id, label: spec.label, actionText: 'LOCKED — Requires Morgue Keycard (Triage Office)', locked: true };
        }
        if (spec.lockType === 'chains_tunnels') {
          return this.inventory.hasKeyItem('bolt_cutters')
            ? { id: spec.id, label: spec.label, actionText: `[${useKey}] Cut Heavy Chains (Bolt Cutters)`, locked: false }
            : { id: spec.id, label: spec.label, actionText: 'CHAINED — Requires Bolt Cutters (Morgue Cold Lab)', locked: true };
        }
        if (spec.lockType === 'breakers_z4') {
          const n = this.inventory.tunnelBreakersFlipped.size;
          return { id: spec.id, label: spec.label, actionText: `UNPOWERED — Flip Tunnel Circuit Breakers (${n}/3)`, locked: true };
        }
        return { id: spec.id, label: spec.label, actionText: "LOCKED — Restore Power at Nurse's Station Breaker", locked: true };
      },
      interact: () => {
        if (runtime.locked) {
          if (spec.lockType === 'keycard_morgue' && this.inventory.hasKeyItem('morgue_keycard')) {
            this.inventory.morgueUnlocked = true;
            this.unlockAndOpenDoor(spec.id);
            this.events.emit('NOTIFICATION', { message: 'Morgue Keycard accepted — Underground Morgue unlocked.', tone: 'success' });
            return;
          }
          if (spec.lockType === 'chains_tunnels' && this.inventory.hasKeyItem('bolt_cutters')) {
            this.inventory.tunnelsUnlocked = true;
            this.unlockAndOpenDoor(spec.id);
            this.events.emit('NOTIFICATION', { message: 'Chains snapped — Maintenance Tunnels accessible.', tone: 'success' });
            return;
          }
          this.events.emit('LOCKED_INTERACT', { id: spec.id, lockType: spec.lockType ?? 'breaker_z1' });
          return;
        }
        runtime.isOpen = !runtime.isOpen;
        runtime.targetAngle = runtime.isOpen ? Math.PI * 0.52 * spec.swingDir : 0;
        _doorPosScratch.set(spec.x, 1.2, spec.z);
        this.events.emit('DOOR_TOGGLED', { id: spec.id, isOpen: runtime.isOpen, position: _doorPosScratch, isDouble: spec.isDouble });
      },
    });
  }

  private unlockAndOpenDoor(doorId: string): void {
    for (const d of this.doors) {
      if (d.spec.id !== doorId) continue;
      d.locked = false;
      if (d.statusLedMat) {
        d.statusLedMat.color.setHex(0x38d97c);
        d.statusLedMat.emissive.setHex(0x24c86c);
        d.statusLedMat.emissiveIntensity = 1.9;
      }
      d.isOpen = true;
      d.targetAngle = Math.PI * 0.52 * d.spec.swingDir;
      _doorPosScratch.set(d.spec.x, 1.2, d.spec.z);
      this.events.emit('DOOR_TOGGLED', { id: d.spec.id, isOpen: true, position: _doorPosScratch, isDouble: d.spec.isDouble });
    }
  }

  public registerInteractable(entry: InteractableEntry): void {
    this.interactables.set(entry.id, entry);
    for (let i = 0; i < entry.meshes.length; i++) this.interactMeshes.push(entry.meshes[i]);
  }

  public registerPickupGlint(
    mat: THREE.MeshStandardMaterial,
    x: number,
    z: number,
    baseEmissive: number,
    pulseSpeed: number,
    group: THREE.Object3D
  ): void {
    this.glints.push({ mat, x, z, baseEmissive, pulseSpeed, group });
  }

  public getDoorCellCost(gx: number, gz: number): number {
    const cellMinX = gx * CELL_SIZE;
    const cellMaxX = cellMinX + CELL_SIZE;
    const cellMinZ = gz * CELL_SIZE;
    const cellMaxZ = cellMinZ + CELL_SIZE;
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      const halfSpan = d.spec.width * 0.5;
      const overlaps =
        d.spec.axis === 'x'
          ? cellMinX < d.spec.x + halfSpan &&
            cellMaxX > d.spec.x - halfSpan &&
            Math.floor(d.spec.z / CELL_SIZE) === gz
          : cellMinZ < d.spec.z + halfSpan &&
            cellMaxZ > d.spec.z - halfSpan &&
            Math.floor(d.spec.x / CELL_SIZE) === gx;
      if (overlaps) {
        return d.locked ? Infinity : d.isOpen ? 1.0 : 3.2;
      }
    }
    return 1.0;
  }

  public getClosedDoorNear(x: number, z: number, maxDist: number): { id: string; x: number; z: number } | null {
    const maxSq = maxDist * maxDist;
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.isOpen || d.locked) continue;
      const dx = d.spec.x - x;
      const dz = d.spec.z - z;
      if (dx * dx + dz * dz <= maxSq) return { id: d.spec.id, x: d.spec.x, z: d.spec.z };
    }
    return null;
  }

  public bashDoor(doorId: string, forceOpen: boolean): boolean {
    for (const d of this.doors) {
      if (d.spec.id !== doorId || d.locked || d.isOpen) continue;
      _doorPosScratch.set(d.spec.x, 1.2, d.spec.z);
      if (forceOpen) {
        d.isOpen = true;
        d.targetAngle = Math.PI * 0.56 * d.spec.swingDir;
        d.shake = 0.22;
        this.events.emit('DOOR_TOGGLED', { id: d.spec.id, isOpen: true, position: _doorPosScratch, isDouble: true });
        this.events.emit('DOOR_BASHED', { id: d.spec.id, position: _doorPosScratch, brokenOpen: true });
      } else {
        d.shake = 0.16;
        this.events.emit('DOOR_BASHED', { id: d.spec.id, position: _doorPosScratch, brokenOpen: false });
      }
      return true;
    }
    return false;
  }

  public getFirstActivePointLight(): THREE.PointLight | null {
    for (let i = 0; i < this.fixtures.length; i++) {
      const f = this.fixtures[i];
      if (f.pointLight && f.pointLight.visible && this.visibleZoneSet.has(f.zoneId)) {
        return f.pointLight;
      }
    }
    return null;
  }

  public sabotageNearestLight(px: number, pz: number, blackoutSec = 12): { id: string; x: number; y: number; z: number } | null {
    let best: FlickerFixture | null = null;
    let bestDistSq = 13 * 13;
    for (const f of this.fixtures) {
      if (!this.visibleZoneSet.has(f.zoneId) || f.blackoutTimer > 0.5) continue;
      const d2 = (f.x - px) * (f.x - px) + (f.z - pz) * (f.z - pz);
      if (d2 < bestDistSq) { bestDistSq = d2; best = f; }
    }
    if (!best) return null;
    best.arcTimer = 1.15;
    best.blackoutTimer = blackoutSec;
    return { id: best.id, x: best.x, y: 3.05, z: best.z };
  }

  public triggerGlobalBlackout(durationSec = 8.5): void {
    for (const f of this.fixtures) {
      if (!this.visibleZoneSet.has(f.zoneId)) continue;
      f.arcTimer = Math.max(f.arcTimer, 0.45);
      f.blackoutTimer = Math.max(f.blackoutTimer, durationSec);
    }
  }

  public crackClosedDoorBehind(px: number, pz: number, fwdX: number, fwdZ: number): { id: string; x: number; z: number } | null {
    for (const d of this.doors) {
      if (d.locked || d.isOpen || Math.abs(d.targetAngle) > 0.05) continue;
      const dx = d.spec.x - px;
      const dz = d.spec.z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist < 2.2 || dist > 14.0 || (dx * fwdX + dz * fwdZ) / dist >= -0.25) continue;
      // Keep d.isOpen = false so prompt stays "[E] Open Door" and collider state matches ajar angle
      d.targetAngle = Math.PI * 0.14 * d.spec.swingDir;
      return { id: d.spec.id, x: d.spec.x, z: d.spec.z };
    }
    return null;
  }

  public slamOpenDoorBehind(px: number, pz: number, fwdX: number, fwdZ: number): { id: string; x: number; y: number; z: number } | null {
    for (const d of this.doors) {
      if (d.locked || !d.isOpen) continue;
      const dx = d.spec.x - px;
      const dz = d.spec.z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.8 || dist > 14.5 || (dx * fwdX + dz * fwdZ) / dist >= -0.25) continue;
      d.isOpen = false;
      d.targetAngle = 0;
      d.shake = 0.24;
      _doorPosScratch.set(d.spec.x, 1.2, d.spec.z);
      this.events.emit('DOOR_BASHED', { id: d.spec.id, position: _doorPosScratch, brokenOpen: false });
      return { id: d.spec.id, x: d.spec.x, y: 1.2, z: d.spec.z };
    }
    return null;
  }

  public getDoorForKnocks(px: number, pz: number, maxDist = 9.0): { id: string; x: number; y: number; z: number } | null {
    for (const d of this.doors) {
      if (d.isOpen && !d.locked) continue;
      const dist = Math.hypot(d.spec.x - px, d.spec.z - pz);
      if (dist >= 1.2 && dist <= maxDist) return { id: d.spec.id, x: d.spec.x, y: 1.35, z: d.spec.z };
    }
    return null;
  }

  public update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    isTitleMode = false,
    playerFwdX = 0,
    playerFwdZ = -1
  ): void {
    const dampAlpha = 1 - Math.exp(-6.5 * dt);
    const lockLedPulse = 1.2 + 1.45 * (0.5 + 0.5 * Math.sin(elapsed * 4.4));
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (!this.visibleZoneSet.has(d.spec.zoneId)) continue;
      if (d.statusLedMat) {
        d.statusLedMat.emissiveIntensity = d.locked ? lockLedPulse : 1.9;
      }
      const angleMoving = Math.abs(d.targetAngle - d.currentAngle) > 0.001;
      const shaking = d.shake > 0.002;
      if (angleMoving || shaking || d.deferredCollider) {
        if (angleMoving || shaking) {
          d.currentAngle += (d.targetAngle - d.currentAngle) * dampAlpha;
          d.shake *= Math.exp(-12 * dt);
          const finalAngle = d.currentAngle + (shaking ? Math.sin(elapsed * 58) * d.shake : 0);
          if (d.spec.isDouble && d.pivots.length === 2) {
            d.pivots[0].rotation.y = finalAngle;
            d.pivots[1].rotation.y = -finalAngle;
          } else if (d.pivots.length > 0) {
            d.pivots[0].rotation.y = finalAngle;
          }
        }
        const wantsClosedCollider = Math.abs(d.currentAngle) < 0.56;
        if (wantsClosedCollider) {
          // Defer enabling collider while player overlaps doorway so closing leaf never snags against jambs
          if (!isTitleMode && this.collisionGrid.overlapsColliderCircle(d.colliderId, playerX, playerZ, 0.4)) {
            this.collisionGrid.setColliderEnabled(d.colliderId, false);
            d.deferredCollider = true;
          } else {
            this.collisionGrid.setColliderEnabled(d.colliderId, true);
            d.deferredCollider = false;
          }
        } else {
          this.collisionGrid.setColliderEnabled(d.colliderId, false);
          d.deferredCollider = false;
        }
      }
    }

    // Update visible zone lights (plus crimson emergency pulse during Zone 4 breakers & Zone 5 climax)
    const tunnelBreakers = this.inventory.tunnelBreakersFlipped.size;
    for (let i = 0; i < this.fixtures.length; i++) {
      const f = this.fixtures[i];
      if (!this.visibleZoneSet.has(f.zoneId)) continue;
      let dip = 1.0;
      if (f.arcTimer > 0) {
        f.arcTimer = Math.max(0, f.arcTimer - dt);
        dip = Math.sin(elapsed * 95 + f.phase) > 0.25 ? 1.45 : 0.04;
      } else if (f.blackoutTimer > 0) {
        f.blackoutTimer = Math.max(0, f.blackoutTimer - dt);
        dip = 0.0;
      } else {
        const wave = Math.sin(elapsed * f.speed + f.phase) * 0.5 + Math.sin(elapsed * f.speed * 2.7 + f.phase * 1.9) * 0.35;
        dip = wave < -0.58 ? 1 - f.depth : 1 - Math.max(0, -wave) * f.depth * 0.35;
      }
      const titleOv = isTitleMode ? this.titleFixtureOverrides.get(f.id) : undefined;
      if (titleOv) {
        dip *= titleOv.mult;
      }
      const lightHijacked = f.pointLight !== null && Boolean(this.isLightHijacked?.(f.pointLight));
      if (!lightHijacked) {
        if (f.zoneId === 'z5_exit' && this.climaxActive && f.pointLight) {
          const alarm = 0.45 + 0.55 * Math.sin(elapsed * 8.5);
          f.pointLight.color.setHex(0xd8342a);
          f.pointLight.intensity = f.baseIntensity * (0.7 + alarm * 0.9);
        } else if (f.zoneId === 'z4_tunnels' && tunnelBreakers > 0 && f.pointLight) {
          f.pointLight.color.setHex(0xd63a2c);
          f.pointLight.intensity = f.baseIntensity * dip * (1 + tunnelBreakers * 0.14);
        } else if (f.pointLight) {
          f.pointLight.color.setHex(titleOv?.colorHex ?? f.baseColorHex);
          f.pointLight.intensity = f.baseIntensity * dip;
        }
      }
      f.tubeMat.emissiveIntensity = 1.65 * dip;
    }

    // Zone 2 Ambulance Bay flickering red/blue exterior strobes
    if (this.visibleZoneSet.has('z2_er')) {
      const strobePhase = Math.floor(elapsed * 5.2) % 4;
      for (let i = 0; i < this.strobeWindows.length; i++) {
        this.strobeWindows[i].redMat.emissiveIntensity = strobePhase === 0 || strobePhase === 1 ? 2.8 : 0.12;
        this.strobeWindows[i].blueMat.emissiveIntensity = strobePhase === 2 || strobePhase === 3 ? 2.8 : 0.12;
      }
    }

    // Distance & gaze-reactive emissive glints on key items and pickups
    updatePickupGlints(this.glints, elapsed, playerX, playerZ, playerFwdX, playerFwdZ);

    // Pooled blue-white electrical sparks at nearest unpowered breaker box (0 extra lights)
    if (!isTitleMode) {
      this.sparkPool.update(
        dt,
        playerX,
        playerZ,
        this.inventory.breakerZ1Powered,
        this.inventory.tunnelBreakersFlipped,
        this.visibleZoneSet
      );
    }

    // Gentle zero-allocation horizontal drift for Morgue & Tunnel low-lying floor mist
    for (let i = 0; i < this.mistCards.length; i++) {
      const mc = this.mistCards[i];
      if (!this.visibleZoneSet.has(mc.zoneId)) continue;
      const t = elapsed * mc.speed + mc.phase;
      mc.mesh.position.x = mc.baseX + Math.sin(t) * mc.ampX;
      mc.mesh.position.z = mc.baseZ + Math.cos(t * 0.82) * mc.ampZ;
    }

    if (this.radioLedMat && !this.inventory.hasRadio) {
      this.radioLedMat.emissiveIntensity = 1.2 + Math.pow(0.5 + 0.5 * Math.sin(elapsed * 3.4), 3) * 3.2;
    }
    if (this.breakerLedMat && !this.inventory.breakerZ1Powered) {
      this.breakerLedMat.emissiveIntensity = Math.sin(elapsed * 6.5) > 0.1 ? 3.2 : 0.45;
    }
    if (this.visibleZoneSet.has('z4_tunnels')) {
      for (let i = 0; i < this.tunnelBreakers.length; i++) {
        const tb = this.tunnelBreakers[i];
        if (!tb.flipped) {
          tb.ledMat.emissiveIntensity = Math.sin(elapsed * 6.2 + i * 1.3) > 0.05 ? 3.0 : 0.45;
        }
      }
    }

    // Zone 5 Override Lever glowing emergency bezel (catches VHS halation from across lobby)
    if (this.exitLeverBezelMat && this.visibleZoneSet.has('z5_exit')) {
      if (!isTitleMode && this.climaxActive) {
        this.exitLeverBezelMat.color.setHex(0xff2820);
        this.exitLeverBezelMat.emissive.setHex(0xff1c16);
        this.exitLeverBezelMat.emissiveIntensity = 1.6 + 1.4 * (0.5 + 0.5 * Math.sin(elapsed * 9.0));
      } else if (!isTitleMode && this.currentZoneId === 'z5_exit') {
        this.exitLeverBezelMat.color.setHex(0xff6e2e);
        this.exitLeverBezelMat.emissive.setHex(0xe8501c);
        this.exitLeverBezelMat.emissiveIntensity = 1.15 + 0.65 * (0.5 + 0.5 * Math.sin(elapsed * 3.2));
      } else {
        this.exitLeverBezelMat.emissiveIntensity = 0;
      }
    }

    // Zone 5 — 35-Second Hydraulic Exit Shutter Climax (paused on title screen)
    if (!isTitleMode && this.climaxActive && !this.endingActive) {
      this.climaxElapsed += dt;
      const prog = Math.min(1, this.climaxElapsed / CLIMAX_DURATION_SEC);
      // Rises agonizingly slowly from closed (Y=1.6) to half-open (Y=3.02 => 1.42m clearance under shutter!)
      const jitter = prog < 1 ? Math.sin(elapsed * 42) * 0.008 : 0;
      this.exitShutterMesh.position.y = 1.6 + prog * 1.42 + jitter;
      if (prog >= 0.92) {
        this.collisionGrid.setColliderCrouchPassable('exit_shutter_leaf', true);
      }
      this.climaxNoiseTimer -= dt;
      if (this.climaxNoiseTimer <= 0) {
        this.climaxNoiseTimer = 3.2;
        _doorPosScratch.set(EXIT_SHUTTER_POS.x, 1.4, EXIT_SHUTTER_POS.z);
        this.events.emit('NOISE_EMITTED', { source: 'exit_shutter', position: _doorPosScratch, radius: NOISE_RADIUS.SHUTTER_CLIMAX, priority: 5 });
      }
      if (prog >= 0.92 && playerZ >= 68.35) {
        this.endingActive = true;
        this.onTriggerEscape?.();
      }
    }

    // Zone transition detection + Active/Adjacent culling + smooth FogExp2 tint transition
    const zoneMeta = isTitleMode ? HOSPITAL_ZONES[0] : getZoneForPos(playerZ);
    if (!isTitleMode && this.currentZoneId !== zoneMeta.id) {
      this.applyZoneCulling(zoneMeta.id);
      this.inventory.currentZoneId = zoneMeta.id;
      this.events.emit('ZONE_ENTERED', { zoneId: zoneMeta.id, zoneName: zoneMeta.name });
    }

    if (this.scene.fog instanceof THREE.FogExp2) {
      if (!isTitleMode && this.endingActive) {
        this.scene.fog.color.lerp(_endingFogColor, Math.min(1, dt * 1.4));
        this.scene.fog.density += (0.24 - this.scene.fog.density) * Math.min(1, dt * 1.2);
      } else {
        _targetFogColor.setHex(zoneMeta.fogHex);
        this.scene.fog.color.lerp(_targetFogColor, Math.min(1, dt * 1.8));
        this.scene.fog.density += (zoneMeta.fogDensity - this.scene.fog.density) * Math.min(1, dt * 1.8);
      }
    }
  }

  public getCurrentZoneName(): string {
    return this.currentZoneName;
  }

  public dispose(): void {
    this.sparkPool.dispose();
    for (let i = 0; i < this.extraTextures.length; i++) {
      this.extraTextures[i].dispose();
    }
    this.textures.dispose();
  }
}
