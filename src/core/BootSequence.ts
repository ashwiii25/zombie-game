import { SoundEngine } from '../audio/SoundEngine';
import { EnemyManager } from '../entities/EnemyManager';
import { createEnemySharedMaterialsChunked } from '../entities/EnemyRigFactory';
import { Anomalies } from '../horror/Anomalies';
import { ChaseDirector } from '../horror/ChaseDirector';
import { FearDirector } from '../horror/FearDirector';
import { ObjectiveDirector } from '../horror/ObjectiveDirector';
import { VhsEffect } from '../horror/VhsEffect';
import { CombatSystem } from '../player/CombatSystem';
import { Flashlight } from '../player/Flashlight';
import { GrabSystem } from '../player/GrabSystem';
import { Inventory } from '../player/Inventory';
import { PlayerController } from '../player/PlayerController';
import { TitleSceneDirector } from '../ui/TitleSceneDirector';
import { initUiTextures } from '../ui/uiTextures';
import { HidingSpotSystem, type HidingSpotSpec } from '../world/HidingSpot';
import { LevelBuilder } from '../world/LevelBuilder';
import { MapDiscovery } from '../world/MapDiscovery';
import { createWorldTexturesChunked } from '../world/TextureFactory';
import { Engine } from './Engine';
import { EventBus } from './EventBus';
import { InputManager } from './InputManager';

export interface BootProgressCallback {
  (progress01: number, label: string, triggerFlash?: boolean): void;
}

export interface BootedCoreSystems {
  events: EventBus;
  input: InputManager;
  engine: Engine;
  vhs: VhsEffect;
  inventory: Inventory;
  mapDiscovery: MapDiscovery;
  level: LevelBuilder;
  sound: SoundEngine;
  flashlight: Flashlight;
  player: PlayerController;
  hiding: HidingSpotSystem;
  enemies: EnemyManager;
  grabSystem: GrabSystem;
  chaseDirector: ChaseDirector;
  combat: CombatSystem;
  anomalies: Anomalies;
  director: FearDirector;
  objectiveDirector: ObjectiveDirector;
  titleDirector: TitleSceneDirector;
}

export interface BootCallbacks {
  onHidingInteract: (spot: HidingSpotSpec) => void;
  onApparitionFlash: () => void;
}

/**
 * Yields control back to the browser so the loading canvas renders at 60 FPS
 * between heavy procedural PBR texture bakes, zone geometry builds, and shader pre-warming.
 */
export function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/**
 * Executes Dead Frequency's 4-stage non-blocking cold boot pipeline, reporting real progress
 * from 0.0 -> 1.0 and cleaning up partial resources safely if unmounted mid-boot.
 */
export async function runBootSequence(
  canvasMount: HTMLElement,
  uiMount: HTMLElement,
  callbacks: BootCallbacks,
  onProgress: BootProgressCallback,
  isCancelled: () => boolean
): Promise<BootedCoreSystems | null> {
  // Stage 1 (0.00 -> 0.25): Renderer, UI textures, and chunked 1024px/512px PBR world textures
  const STAGE_1 = 'DECODING MAGNETIC TAPE // 04';
  onProgress(0.02, STAGE_1, false);
  await nextFrame();
  if (isCancelled()) return null;

  initUiTextures(uiMount);
  const events = new EventBus();
  const input = new InputManager();
  const engine = new Engine(canvasMount);
  onProgress(0.06, STAGE_1, false);
  await nextFrame();
  if (isCancelled()) {
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  const worldTextures = await createWorldTexturesChunked(
    engine.renderer,
    nextFrame,
    isCancelled,
    (frac) => onProgress(0.06 + frac * 0.19, STAGE_1, false)
  );
  if (!worldTextures || isCancelled()) {
    worldTextures?.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  // Stage 2 (0.25 -> 0.55): Ward 104 & Sub-Basement zones, props, collision grid, hiding spots
  const STAGE_2 = 'RECONSTRUCTING WARD 104 & SUB-BASEMENT';
  onProgress(0.28, STAGE_2, true);
  await nextFrame();
  if (isCancelled()) {
    worldTextures.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  const inventory = new Inventory();
  const mapDiscovery = new MapDiscovery();
  const level = new LevelBuilder(engine.scene, engine.renderer, events, inventory, worldTextures);
  onProgress(0.44, STAGE_2, false);
  await nextFrame();
  if (isCancelled()) {
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  const sound = new SoundEngine(events, level.collisionGrid);
  const flashlight = new Flashlight(engine.scene, events, !engine.isSoftwareGl);
  const player = new PlayerController(
    engine.camera,
    input,
    level.collisionGrid,
    level,
    flashlight,
    inventory,
    events
  );
  const hiding = new HidingSpotSystem(engine.scene, level, events, callbacks.onHidingInteract);
  onProgress(0.55, STAGE_2, false);
  await nextFrame();
  if (isCancelled()) {
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  // Stage 3 (0.55 -> 0.80): Sculpted enemy rigs, 512px necrotic PBR skins, combat & VHS post-FX
  const STAGE_3 = 'CATALOGUING BIOLOGICAL SPECIMENS';
  onProgress(0.58, STAGE_3, true);
  await nextFrame();
  if (isCancelled()) {
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  const vhs = new VhsEffect(
    engine.renderer,
    engine.scene,
    engine.camera,
    Math.max(canvasMount.clientWidth, 1),
    Math.max(canvasMount.clientHeight, 1)
  );
  engine.setRenderPipeline(
    () => vhs.render(),
    (w, h) => vhs.resize(w, h)
  );
  onProgress(0.66, STAGE_3, false);
  await nextFrame();
  if (isCancelled()) {
    vhs.dispose();
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  const enemyMaxAniso = Math.min(8, engine.renderer.capabilities.getMaxAnisotropy());
  const enemyMats = await createEnemySharedMaterialsChunked(
    enemyMaxAniso,
    nextFrame,
    isCancelled,
    (frac) => onProgress(0.66 + frac * 0.1, STAGE_3, false)
  );
  if (!enemyMats || isCancelled()) {
    enemyMats?.dispose();
    vhs.dispose();
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  const enemies = new EnemyManager(
    engine.scene,
    level.collisionGrid,
    level,
    sound,
    vhs,
    events,
    enemyMaxAniso,
    enemyMats
  );
  const grabSystem = new GrabSystem(level.collisionGrid, events);
  const chaseDirector = new ChaseDirector(enemies, sound, vhs, events, () => {
    player.triggerCloseCallFlinch();
  });
  const combat = new CombatSystem(
    engine.scene,
    engine.camera,
    level.collisionGrid,
    level,
    enemies,
    sound,
    events
  );
  onProgress(0.8, STAGE_3, false);
  await nextFrame();
  if (isCancelled()) {
    combat.dispose();
    chaseDirector.dispose();
    enemies.dispose();
    vhs.dispose();
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  // Stage 4 (0.80 -> 1.00): Directors, Title Cold Open framing & multi-zone shader pre-warming
  const STAGE_4 = 'PRE-WARMING OPTICS // TUNING 104.7 MHz';
  onProgress(0.84, STAGE_4, true);
  await nextFrame();
  if (isCancelled()) {
    combat.dispose();
    chaseDirector.dispose();
    enemies.dispose();
    vhs.dispose();
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  const anomalies = new Anomalies(
    engine.scene,
    level,
    flashlight,
    sound,
    vhs,
    enemies,
    (intensity) => player.triggerMicroShake(intensity)
  );
  const director = new FearDirector(anomalies, enemies, level, sound, vhs);
  const objectiveDirector = new ObjectiveDirector(inventory, level, sound, events);
  const titleDirector = new TitleSceneDirector(engine.camera, level, {
    onApparitionFlash: callbacks.onApparitionFlash,
  });
  titleDirector.snapToCurrentPose();
  onProgress(0.92, STAGE_4, false);
  await nextFrame();
  if (isCancelled()) {
    titleDirector.dispose();
    objectiveDirector.dispose();
    anomalies.dispose();
    combat.dispose();
    chaseDirector.dispose();
    enemies.dispose();
    vhs.dispose();
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }

  if (!engine.isSoftwareGl) {
    await level.prewarmAllZoneShadersAsync(
      engine.renderer,
      engine.camera,
      nextFrame,
      isCancelled,
      (frac) => onProgress(0.92 + frac * 0.08, STAGE_4, false)
    );
  }
  if (isCancelled()) {
    titleDirector.dispose();
    objectiveDirector.dispose();
    anomalies.dispose();
    combat.dispose();
    chaseDirector.dispose();
    enemies.dispose();
    vhs.dispose();
    hiding.dispose();
    player.dispose();
    flashlight.dispose();
    sound.dispose();
    level.dispose();
    input.dispose();
    events.clear();
    engine.dispose();
    return null;
  }
  onProgress(1.0, STAGE_4, false);

  return {
    events,
    input,
    engine,
    vhs,
    inventory,
    mapDiscovery,
    level,
    sound,
    flashlight,
    player,
    hiding,
    enemies,
    grabSystem,
    chaseDirector,
    combat,
    anomalies,
    director,
    objectiveDirector,
    titleDirector,
  };
}
