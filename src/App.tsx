import { useEffect, useRef } from 'react';
import type { SoundEngine } from './audio/SoundEngine';
import type { AudioBreadcrumbState } from './audio/Soundscapes';
import type { BootedCoreSystems } from './core/BootSequence';
import type { EventBus, GameMode, GameSettings } from './core/EventBus';
import { keybinds, mouseButtonToCode, type KeybindManager } from './core/Keybinds';
import type { PlayerSenseSnapshot } from './entities/EnemyBase';
import type { EnemyManager } from './entities/EnemyManager';
import type { Anomalies } from './horror/Anomalies';
import type { ChaseDirector } from './horror/ChaseDirector';
import type { FearDirector } from './horror/FearDirector';
import type { ObjectiveDirector } from './horror/ObjectiveDirector';
import type { VhsEffect } from './horror/VhsEffect';
import type { CombatSystem } from './player/CombatSystem';
import type { GrabSystem } from './player/GrabSystem';
import {
  clearCheckpointStorage,
  type Inventory,
  loadCheckpointFromStorage,
  saveCheckpointToStorage,
} from './player/Inventory';
import { DebugOverlay } from './ui/DebugOverlay';
import { GuideModal } from './ui/GuideModal';
import { Hud } from './ui/Hud';
import { InventoryModal } from './ui/InventoryModal';
import { LoadingScreen } from './ui/LoadingScreen';
import { MapModal, type MapPlayerPose } from './ui/MapModal';
import { loadSettings, Menu } from './ui/Menu';
import { TutorialHintController, type TutorialTickState } from './ui/TutorialHintController';
import type { LevelBuilder } from './world/LevelBuilder';
import { HOSPITAL_ZONES, LORE_NOTES, TUNNEL_BREAKERS } from './world/MapData';
import type { MapDiscovery } from './world/MapDiscovery';

const BASE_MOUSE_SENSITIVITY = 0.0021;

const _senseSnapshot: PlayerSenseSnapshot = {
  x: 0,
  y: 0,
  z: 0,
  fwdX: 0,
  fwdY: 0,
  fwdZ: -1,
  isCrouching: false,
  isSprinting: false,
  isHidden: false,
  hiddenSpotted: false,
  holdingBreath: false,
  flashlightOn: false,
  flashlightBattery: 100,
};

const _mapPoseScratch: MapPlayerPose = {
  x: 0,
  z: 0,
  fwdX: 0,
  fwdZ: -1,
  hasPistol: false,
};

const _tutorialTickScratch: TutorialTickState = {
  px: 0,
  pz: 0,
  zoneId: 'z1_ward',
  isPlaying: false,
  isSprinting: false,
  isCrouching: false,
  isHidden: false,
  hasFlashlight: false,
  battery: 100,
  batteriesCount: 0,
  health: 100,
  medkitsCount: 0,
  shutterPassable: false,
};

const _breadcrumbScratch: AudioBreadcrumbState = {
  hasRadio: false,
  hasFlashlight: false,
  breakerZ1Powered: false,
  hasKeycard: false,
  morgueUnlocked: false,
  tunnelBreakersMask: 0,
  currentZoneId: 'z1_ward',
  climaxActive: false,
};

declare global {
  interface Window {
    __DEAD_FREQUENCY__?: {
      vhs: VhsEffect;
      events: EventBus;
      sound: SoundEngine;
      enemies: EnemyManager;
      combat: CombatSystem;
      grab: GrabSystem;
      chase: ChaseDirector;
      director: FearDirector;
      objectives: ObjectiveDirector;
      tutorials: TutorialHintController;
      anomalies: Anomalies;
      inventory: Inventory;
      level: LevelBuilder;
      mapDiscovery: MapDiscovery;
      keybinds: KeybindManager;
      debug: DebugOverlay;
    };
  }
}

export default function App() {
  const appRootRef = useRef<HTMLElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const uiMountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const appRoot = appRootRef.current;
    const canvasMount = canvasMountRef.current;
    const uiMount = uiMountRef.current;
    if (!appRoot || !canvasMount || !uiMount) return;

    let disposed = false;
    let cleanupScene: (() => void) | null = null;
    let activeLoading: LoadingScreen | null = new LoadingScreen(appRoot);

    const boot = async () => {
      let mode: GameMode = 'title';
      let isTransitioning = false;
      let menuRef: Menu | null = null;
      let systemsRef: BootedCoreSystems | null = null;

      // Dynamically import heavy 3D/audio boot pipeline AFTER LoadingScreen has mounted
      const { runBootSequence } = await import('./core/BootSequence');
      if (disposed) {
        activeLoading?.dispose();
        activeLoading = null;
        return;
      }

      const booted = await runBootSequence(
        canvasMount,
        uiMount,
        {
          onHidingInteract: (spot) => {
            if (mode !== 'playing' || isTransitioning || !systemsRef) return;
            systemsRef.player.getSenseSnapshot(_senseSnapshot);
            const wasSpotted = systemsRef.enemies.hasLineOfSightToPlayer(_senseSnapshot);
            systemsRef.hiding.enter(spot, systemsRef.engine.camera.position, wasSpotted);
            systemsRef.sound.playLocalSound('door_close', { volume: 0.45, pitch: 1.1 });
          },
          onApparitionFlash: () => {
            if (!systemsRef) return;
            systemsRef.vhs.triggerInterference(0.28, 220);
            menuRef?.triggerEmblemPulse(1.05, true);
            systemsRef.sound.playLocalSound('static_burst', {
              volume: 0.22,
              pitch: 0.82,
              reverbSend: 0.24,
            });
          },
        },
        (progress01, label, triggerFlash) => {
          activeLoading?.setStage(progress01, label, triggerFlash);
        },
        () => disposed
      );

      if (!booted || disposed) {
        activeLoading?.dispose();
        activeLoading = null;
        return;
      }
      systemsRef = booted;

      const {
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
      } = booted;

      let lastBatteryFlickerSpike = 0;
      let firstWatcherTriggered = false;
      let endingSequenceActive = false;
      let endingTimer = 0;
      let endingSummaryShown = false;

      combat.onShotFired = () => {
        inventory.shotsFired++;
      };
      level.isLightHijacked = (light) => combat.isLightHijacked(light);
      level.onFinalBreakerUnseal = (doorPos) => {
        sound.playSpatialSound('shutter_grind', doorPos, {
          volume: 1.0,
          pitch: 0.78,
          reverbSend: 0.72,
          maxDistance: 36,
        });
        sound.playSpatialSound('door_slam', doorPos, {
          volume: 1.0,
          pitch: 0.72,
          reverbSend: 0.68,
          maxDistance: 36,
        });
      };
      sound.setEnvironmentProviders(
        () => level.getVisibleZoneIds(),
        (idx) => level.isFixtureIndexBlackedOut(idx)
      );

      const debugOverlay = new DebugOverlay(
        uiMount,
        engine.renderer,
        engine.scene,
        director,
        enemies,
        {
          onForceAnomaly: () => {
            player.getSenseSnapshot(_senseSnapshot);
            director.forceBuildupAnomaly(_senseSnapshot);
          },
          onForceWatcher: () => {
            player.getSenseSnapshot(_senseSnapshot);
            director.forceWatcherAhead(_senseSnapshot);
          },
          onToggleGodMode: () => {
            const next = !player.godMode;
            player.godMode = next;
            flashlight.infiniteBattery = next;
            if (next) {
              player.health = 100;
              player.stamina = 100;
              flashlight.battery = 100;
            }
            return next;
          },
          isGodMode: () => player.godMode,
        }
      );

      let menu!: Menu;

    const getZoneDisplayName = (zoneId: string): string => {
      const meta = HOSPITAL_ZONES.find((z) => z.id === zoneId);
      return meta ? meta.name : 'Zone 1 — Hospital Ward';
    };

    const syncTitleContinue = () => {
      const saved = loadCheckpointFromStorage();
      menu.setContinueInfo(saved ? getZoneDisplayName(saved.zoneId) : null);
    };

    let tutorialHints!: TutorialHintController;

    const persistCheckpoint = () => {
      const data = inventory.toCheckpoint(
        player.health,
        flashlight.battery,
        combat.hasPistol,
        combat.ammo,
        mapDiscovery.serializeHex(),
        tutorialHints?.serializeCompleted(),
        objectiveDirector.serializeRevealedLeads()
      );
      saveCheckpointToStorage(data);
      menu.setContinueInfo(getZoneDisplayName(data.zoneId));
    };

    let currentSettings = loadSettings();

    const getShortZoneTitle = (zoneId: string): string => {
      const full = getZoneDisplayName(zoneId);
      const sepIdx = full.indexOf('—');
      return sepIdx >= 0 ? full.slice(sepIdx + 1).trim() : full;
    };

    const syncDocumentTitle = (activeMode: GameMode, zoneId = inventory.currentZoneId) => {
      const nextTitle =
        activeMode === 'title'
          ? 'DEAD FREQUENCY — 3D Psychological Survival Horror'
          : activeMode === 'dead'
            ? 'SIGNAL LOST — DEAD FREQUENCY'
            : `DEAD FREQUENCY — ${getShortZoneTitle(zoneId)}`;
      if (document.title !== nextTitle) {
        document.title = nextTitle;
      }
    };
    syncDocumentTitle('title');

    const setMode = (next: GameMode) => {
      if (next !== 'playing') {
        combat.restoreHijackedLight();
        grabSystem.forceReleaseGrab(next === 'title' || next === 'dead');
      }
      mode = next;
      titleDirector.setActive(next === 'title');
      if (next !== 'title') {
        engine.setFov(currentSettings.fov);
      }
      player.setActive(next === 'playing');
      hud.setVisible(next === 'playing' || next === 'paused' || next === 'reading' || next === 'inventory');
      menu?.setMode(next);
      syncDocumentTitle(next);
      events.emit('GAME_STATE_CHANGED', { mode: next });
    };

    const handleLockFailure = (reason: string) => {
      if (mode === 'playing') {
        setMode('paused');
        menu.setResumeHint(reason);
      } else if (mode === 'paused') {
        menu.setResumeHint(reason);
      }
    };

    const requestPlayLock = (failureHint: string) => {
      engine.requestPointerLock(() => {
        handleLockFailure(failureHint);
      });
    };

    const hud = new Hud(uiMount, events, () => {
      if (mode !== 'reading') return;
      input.clearTransient();
      setMode('playing');
      requestPlayLock('Document closed — click RESUME to re-engage mouse look.');
    });

    tutorialHints = new TutorialHintController(hud.getRootElement(), events, (enemyId) => {
      for (let i = 0; i < enemies.enemies.length; i++) {
        const e = enemies.enemies[i];
        if (e.id === enemyId) return e.config.archetype === 'stalker';
      }
      return false;
    });

    const playUiTick = () => {
      sound.playLocalSound('ui_relay_click', { volume: 0.3, reverbSend: 0.04 });
    };

    const playPaperRustle = (pitch = 1.0) => {
      sound.playLocalSound('paper_rustle', { volume: 0.48, pitch, reverbSend: 0.08 });
    };

    const onFirstUiGesture = () => {
      if (sound.unlock()) {
        window.removeEventListener('pointerdown', onFirstUiGesture);
        window.removeEventListener('keydown', onFirstUiGesture);
      }
    };
    window.addEventListener('pointerdown', onFirstUiGesture, { passive: true });
    window.addEventListener('keydown', onFirstUiGesture, { passive: true });

    let docReturnMode: GameMode | null = null;
    const onDocClosed = (hint: string) => {
      menu?.setSuppressKeys(false);
      menu?.notifyTitleDocumentClosed();
      if (docReturnMode === 'playing') {
        docReturnMode = null;
        input.clearTransient();
        setMode('playing');
        requestPlayLock(hint);
      } else {
        docReturnMode = null;
      }
    };

    const mapModal = new MapModal(
      uiMount,
      mapDiscovery,
      level,
      inventory,
      objectiveDirector,
      hiding.spots,
      () => {
        player.getSenseSnapshot(_senseSnapshot);
        _mapPoseScratch.x = _senseSnapshot.x;
        _mapPoseScratch.z = _senseSnapshot.z;
        _mapPoseScratch.fwdX = _senseSnapshot.fwdX;
        _mapPoseScratch.fwdZ = _senseSnapshot.fwdZ;
        _mapPoseScratch.hasPistol = combat.hasPistol;
        return _mapPoseScratch;
      },
      () => onDocClosed('Map folded — click RESUME to re-engage mouse look.'),
      playPaperRustle
    );

    const guideModal = new GuideModal(
      uiMount,
      () => onDocClosed('Manual closed — click RESUME to re-engage mouse look.'),
      playPaperRustle
    );

    const openDocument = (kind: 'guide' | 'map', fromMode: GameMode) => {
      docReturnMode = fromMode;
      menu.setSuppressKeys(true);
      if (fromMode === 'playing') {
        setMode('reading');
        engine.exitPointerLock();
      }
      if (kind === 'guide') {
        guideModal.open();
      } else {
        tutorialHints.notifyMapOpened();
        mapModal.open();
      }
    };

    const inventoryModal = new InventoryModal(uiMount, inventory, {
      onUseBattery: () => player.useBattery(),
      onUseMedkit: () => {
        const ok = player.useMedkit(true);
        if (ok) {
          vhs.setLowHealth(player.health <= 45 ? (45 - player.health) / 45 : 0);
        }
        return ok;
      },
      onClose: () => {
        menu.setSuppressKeys(false);
        if (mode !== 'inventory') return;
        input.clearTransient();
        setMode('playing');
        requestPlayLock('Field pack closed — click RESUME to re-engage mouse look.');
      },
      onUiTick: playUiTick,
      getTelemetry: () => ({
        health: player.health,
        battery: flashlight.battery,
        hasPistol: combat.hasPistol,
        ammo: combat.ammo,
        zoneName: level.getCurrentZoneName(),
      }),
    });

    player.attachSurvivalSystems(
      hiding,
      combat,
      sound,
      () => {
        if (mode !== 'playing' || grabSystem.isGrabbed) return;
        menu.setSuppressKeys(true);
        setMode('inventory');
        engine.exitPointerLock();
        inventoryModal.open();
      },
      (exitX, exitZ) => {
        enemies.repelEnemiesNear(exitX, exitZ, 1.2, 0.6);
      },
      grabSystem,
      vhs
    );
    player.attachGuidanceCallbacks({
      onRecallObjective: () => {
        objectiveDirector.recall(player.position.x, player.position.z);
        tutorialHints.notifyObjectiveRecalled();
      },
      onBatteryUsed: () => tutorialHints.notifyBatteryReloaded(),
      onBandageUsed: () => tutorialHints.notifyBandageUsed(),
      onCombatAction: () => tutorialHints.notifyCombatAction(),
    });
    player.setActive(false);

    level.bindCallbacks({
      onAcquireFlashlight: () => {
        flashlight.setOwned(true, true);
      },
      onAddAmmo: (amount) => {
        combat.addAmmo(amount);
      },
      onTunnelBreakerFlipped: (count) => {
        sound.setTunnelHumLevel(count / 3);
        director.addTension(18);
      },
      onTriggerEscape: () => {
        if (endingSequenceActive) return;
        endingSequenceActive = true;
        endingTimer = 0;
        endingSummaryShown = false;
        sound.playEndingSting();
        vhs.triggerInterference(0.88, 950);
        engine.exitPointerLock();
        setMode('ending');
      },
    });

    const applyFreshRunState = () => {
      clearCheckpointStorage();
      inventory.resetNewGame();
      endingSequenceActive = false;
      endingTimer = 0;
      endingSummaryShown = false;
      firstWatcherTriggered = false;
      hud.setEndingFade(0);
      hud.resetTapeTimer(0);
      level.syncFromInventory();
      combat.syncFromCheckpoint(false, 0);
      sound.setRadioCarried(false);
      sound.setTunnelHumLevel(0);
      sound.setClimaxState(false, 0);
      player.spawnAtZoneCheckpoint('z1_ward', 100, 100, false);
      mapDiscovery.reset();
      mapDiscovery.revealAround(player.position.x, player.position.z, level.collisionGrid, true);
      enemies.resetAll();
      grabSystem.forceReleaseGrab(true);
      chaseDirector.reset();
      director.reset();
      vhs.setLowHealth(0);
      vhs.triggerInterference(0.75, 550);
      syncTitleContinue();
      tutorialHints.reset(undefined);
      objectiveDirector.reset(undefined, true);
      hud.revealZone(getZoneDisplayName('z1_ward'));
    };

    const applySavedCheckpointState = () => {
      const cp = loadCheckpointFromStorage();
      if (!cp) {
        applyFreshRunState();
        return;
      }
      inventory.applyCheckpoint(cp);
      endingSequenceActive = false;
      endingTimer = 0;
      endingSummaryShown = false;
      firstWatcherTriggered = cp.zoneId !== 'z1_ward';
      hud.setEndingFade(0);
      hud.resetTapeTimer(cp.elapsedSec);
      level.syncFromInventory();
      combat.syncFromCheckpoint(cp.hasPistol, cp.pistolAmmo);
      sound.setRadioCarried(cp.hasRadio);
      sound.setTunnelHumLevel(cp.tunnelBreakersFlipped.length / 3);
      sound.setClimaxState(false, 0);
      player.spawnAtZoneCheckpoint(cp.zoneId, cp.health, cp.battery, cp.hasFlashlight);
      mapDiscovery.deserializeHex(cp.exploredMapHex);
      mapDiscovery.revealAround(player.position.x, player.position.z, level.collisionGrid, true);
      enemies.resetAll();
      grabSystem.forceReleaseGrab(true);
      chaseDirector.reset();
      director.reset();
      vhs.setLowHealth(cp.health <= 45 ? (45 - cp.health) / 45 : 0);
      vhs.triggerInterference(0.65, 450);
      tutorialHints.reset(cp.dismissedTutorials);
      objectiveDirector.reset(cp.revealedMapLeads, true);
      hud.revealZone(getZoneDisplayName(cp.zoneId));
    };

    const runPostClickTransition = (
      label: string,
      applyState: () => void,
      lockHint: string
    ) => {
      if (isTransitioning || disposed) return;
      isTransitioning = true;
      sound.unlock();
      menu.setSuppressKeys(true);
      // Acquire PointerLock synchronously within the user's click gesture so browser activation persists
      requestPlayLock(lockHint);

      activeLoading?.dispose();
      const transitionOverlay = new LoadingScreen(appRoot);
      activeLoading = transitionOverlay;

      void transitionOverlay
        .runTransition(label, applyState, () => sound.playLoadingSplice())
        .then(() => {
          if (activeLoading === transitionOverlay) {
            activeLoading = null;
          }
          if (disposed) return;
          player.syncCameraImmediate();
          isTransitioning = false;
          menu.setSuppressKeys(false);
          input.clearTransient();
          setMode('playing');
          if (!input.isPointerLocked) {
            requestPlayLock(lockHint);
          }
        });
    };

    const startFreshRun = () => {
      runPostClickTransition(
        'SPLICING TAPE 04 // WARD 104',
        applyFreshRunState,
        'Click RESUME to lock cursor and begin.'
      );
    };

    const restoreSavedCheckpoint = (label = 'RESTORING SIGNAL // LAST CHECKPOINT') => {
      runPostClickTransition(
        label,
        applySavedCheckpointState,
        'Click RESUME to re-engage mouse look.'
      );
    };

    const applySettings = (s: GameSettings) => {
      currentSettings = { ...s };
      input.setSensitivity(BASE_MOUSE_SENSITIVITY * s.sensitivity);
      sound.setMasterVolume(s.masterVolume / 100);
      if (mode !== 'title') {
        engine.setFov(s.fov);
      }
      vhs.setGraphicsPreset(s.graphicsPreset);
      events.emit('SETTINGS_CHANGED', s);
    };

    const menuInst = new Menu(uiMount, currentSettings, {
      onContinueGame: () => restoreSavedCheckpoint(),
      onNewGame: () => startFreshRun(),
      onResume: () => {
        sound.unlock();
        input.clearTransient();
        menuInst.setResumeHint('');
        requestPlayLock('Pointer lock cooling down — wait a moment and click RESUME again.');
      },
      onOpenMap: () => openDocument('map', mode),
      onOpenGuide: () => openDocument('guide', mode),
      onOpenInventory: () => {
        if (mode !== 'paused' && mode !== 'playing') return;
        menuInst.setSuppressKeys(true);
        setMode('inventory');
        engine.exitPointerLock();
        inventoryModal.open();
      },
      onReturnToTitle: () => {
        engine.exitPointerLock();
        combat.restoreHijackedLight();
        grabSystem.forceReleaseGrab(true);
        chaseDirector.reset();
        docReturnMode = null;
        hud.closeLore();
        mapModal.close();
        guideModal.close();
        inventoryModal.close();
        menuInst.setSuppressKeys(false);
        hud.setEndingFade(0);
        endingSequenceActive = false;
        level.resetClimaxState();
        level.applyZoneCulling('z1_ward');
        sound.setClimaxState(false, 0);
        syncTitleContinue();
        setMode('title');
        menuInst.resetToColdOpen();
        titleDirector.snapToCurrentPose();
      },
      onRetryCheckpoint: () => restoreSavedCheckpoint('REWINDING TAPE // RETRY CHECKPOINT'),
      onSettingsChange: (updated) => applySettings(updated),
      onUiTick: playUiTick,
      onColdOpenAdvance: () => {
        sound.unlock();
        sound.playLocalSound('title_gate_boom', { volume: 0.82, reverbSend: 0.42 });
        vhs.triggerInterference(0.32, 360);
        titleDirector.setPose('commands');
      },
      onTitlePoseChange: (pose) => titleDirector.setPose(pose),
      onEmblemCrackle: () => {
        sound.playLocalSound('static_burst', { volume: 0.14, pitch: 1.22, reverbSend: 0.12 });
      },
    });
    menu = menuInst;
    menuRef = menuInst;
    menuInst.setSuppressKeys(true);

    const triggerDocCode = (code: string, e: Event): void => {
      if (grabSystem.isGrabbed) return;
      if (mapModal.isOpen() || guideModal.isOpen() || hud.isLoreOpen() || inventoryModal.isOpen()) return;
      if (menu.isSubViewOpen() || menu.isControlsCapturing()) return;

      if (code === keybinds.getCode('toggleMap') && (mode === 'playing' || mode === 'paused')) {
        e.preventDefault();
        openDocument('map', mode);
      } else if (code === keybinds.getCode('toggleGuide') && (mode === 'playing' || mode === 'paused')) {
        e.preventDefault();
        openDocument('guide', mode);
      } else if (code === keybinds.getCode('toggleInventory') && mode === 'paused') {
        e.preventDefault();
        menu.setSuppressKeys(true);
        setMode('inventory');
        inventoryModal.open();
      }
    };

    const onDocHotkeys = (e: KeyboardEvent) => {
      if (e.repeat) return;
      triggerDocCode(e.code, e);
    };
    const onDocMouseHotkeys = (e: MouseEvent) => {
      if (mode !== 'playing' || !input.isPointerLocked) return;
      const code = mouseButtonToCode(e.button);
      if (code) triggerDocCode(code, e);
    };
    window.addEventListener('keydown', onDocHotkeys);
    window.addEventListener('mousedown', onDocMouseHotkeys);

    applySettings(currentSettings);
    syncTitleContinue();

    const onCanvasClick = () => {
      if (mode === 'playing' && !input.isPointerLocked) {
        sound.unlock();
        requestPlayLock('Click RESUME to re-engage cursor.');
      }
    };
    engine.renderer.domElement.addEventListener('click', onCanvasClick);

    const unsubLock = input.onPointerLockChange((locked) => {
      if (isTransitioning) return;
      if (locked) {
        if (mode === 'paused' || mode === 'playing') {
          setMode('playing');
          menu.setResumeHint('');
        }
      } else if (mode === 'playing') {
        menu.setPauseZone(level.getCurrentZoneName());
        setMode('paused');
        menu.setResumeHint('');
      }
    });

    const unsubLockError = engine.onPointerLockError(() => {
      if (isTransitioning) return;
      handleLockFailure('Pointer lock cooling down — click RESUME again in a moment.');
    });

    const unsubLoreOpen = events.on('LORE_OPEN', (doc) => {
      if (mode !== 'playing') return;
      setMode('reading');
      engine.exitPointerLock();
      hud.openLore(doc);
    });

    const unsubVhs = events.on('VHS_INTERFERENCE', ({ strength, durationMs }) => {
      vhs.triggerInterference(strength, durationMs ?? 600);
    });

    const unsubDamage = events.on('PLAYER_DAMAGED', ({ health, position }) => {
      vhs.triggerDamagePulse(0.95);
      vhs.triggerInterference(0.62, 420);
      vhs.setLowHealth(health <= 45 ? (45 - health) / 45 : 0);
      sound.playSpatialSound('stinger_impact', position, { volume: 0.9, reverbSend: 0.3 });
    });

    const unsubDied = events.on('PLAYER_DIED', ({ cause }) => {
      if (mode === 'dead') return;
      sound.playTapeDeath();
      sound.setClimaxState(false, 0);
      vhs.triggerInterference(1.0, 1400);
      vhs.triggerDamagePulse(1.0);
      menu.setDeathCause(cause, getZoneDisplayName(inventory.currentZoneId));
      engine.exitPointerLock();
      setMode('dead');
    });

    const unsubSpotted = events.on('PLAYER_SPOTTED', () => {
      inventory.timesSpotted++;
    });

    const unsubClimax = events.on('CLIMAX_STARTED', () => {
      enemies.activateClimaxWave(player.position.x, player.position.z);
      sound.setClimaxState(true, 0);
      vhs.triggerInterference(0.7, 750);
    });

    const unsubZone = events.on('ZONE_ENTERED', ({ zoneId, zoneName }) => {
      if (mode !== 'playing') return;
      inventory.currentZoneId = zoneId;
      syncDocumentTitle(mode, zoneId);
      persistCheckpoint();
      events.emit('NOTIFICATION', {
        message: `Checkpoint Saved — ${zoneName}`,
        tone: 'info',
      });
      if (zoneId === 'z2_er') {
        sound.triggerSilenceDrop(1800);
        vhs.triggerInterference(0.45, 520);
      } else if (zoneId === 'z3_morgue') {
        sound.triggerSilenceDrop(2000);
        vhs.triggerInterference(0.55, 620);
      } else if (zoneId === 'z4_tunnels') {
        vhs.triggerInterference(0.48, 520);
      } else if (zoneId === 'z5_exit') {
        sound.triggerSilenceDrop(1600);
        vhs.triggerInterference(0.6, 650);
      }
    });

    window.__DEAD_FREQUENCY__ = {
      vhs,
      events,
      sound,
      enemies,
      combat,
      grab: grabSystem,
      chase: chaseDirector,
      director,
      objectives: objectiveDirector,
      tutorials: tutorialHints,
      anomalies,
      inventory,
      level,
      mapDiscovery,
      keybinds,
      debug: debugOverlay,
    };

    engine.start({
      onFixedUpdate: (fixedDt) => {
        if (mode !== 'playing' || isTransitioning) return;
        inventory.elapsedSec += fixedDt;

        // Zone 1 scripted Watcher sighting when player first steps into the Ward Corridor
        if (!firstWatcherTriggered && player.position.z > 10.2 && inventory.currentZoneId === 'z1_ward') {
          firstWatcherTriggered = true;
          enemies.triggerFirstCorridorWatcher(player.position.x, player.position.z);
        }

        // Brief tactile hit-stop (45ms) on melee shove / headshot
        if (combat.hitStopTimer > 0) {
          combat.hitStopTimer -= fixedDt;
          return;
        }
        player.fixedUpdate(fixedDt);
        mapDiscovery.revealAround(player.position.x, player.position.z, level.collisionGrid);
        player.getSenseSnapshot(_senseSnapshot);
        enemies.update(
          fixedDt,
          _senseSnapshot,
          (dmg, source, pos) => {
            player.takeDamage(dmg, source, pos);
          },
          (enemy) => grabSystem.tryStartGrab(enemy, player, hiding, sound, vhs),
          () => chaseDirector.triggerCloseCall()
        );
        chaseDirector.update(fixedDt, _senseSnapshot, grabSystem.isGrabbed);
        player.setChaseRollBoost(chaseDirector.turnRollBoost);
        engine.setFov(currentSettings.fov + chaseDirector.fovOffset);
        director.update(fixedDt, _senseSnapshot, player.getHealth());
        objectiveDirector.update(
          fixedDt,
          _senseSnapshot.x,
          _senseSnapshot.z,
          true,
          _senseSnapshot.isHidden,
          enemies.isAnyEnemyChasing()
        );
        _tutorialTickScratch.px = _senseSnapshot.x;
        _tutorialTickScratch.pz = _senseSnapshot.z;
        _tutorialTickScratch.zoneId = inventory.currentZoneId;
        _tutorialTickScratch.isPlaying = true;
        _tutorialTickScratch.isSprinting = _senseSnapshot.isSprinting;
        _tutorialTickScratch.isCrouching = _senseSnapshot.isCrouching;
        _tutorialTickScratch.isHidden = _senseSnapshot.isHidden;
        _tutorialTickScratch.hasFlashlight = flashlight.hasFlashlight;
        _tutorialTickScratch.battery = flashlight.battery;
        _tutorialTickScratch.batteriesCount = inventory.batteries;
        _tutorialTickScratch.health = player.health;
        _tutorialTickScratch.medkitsCount = inventory.medkits;
        _tutorialTickScratch.shutterPassable = level.isShutterPassable();
        tutorialHints.update(fixedDt, _tutorialTickScratch);
      },
      onFrameUpdate: (dt, elapsed) => {
        if (mode === 'title' && !isTransitioning) {
          titleDirector.update(dt, elapsed);
          menuInst.update(dt);
        } else if (mode === 'playing' && !isTransitioning) {
          if (flashlight.isOn && flashlight.battery < 12 && elapsed - lastBatteryFlickerSpike > 4.5) {
            lastBatteryFlickerSpike = elapsed;
            vhs.triggerInterference(0.32, 260);
          }
          if (level.climaxActive) {
            sound.setClimaxState(true, Math.min(1, level.climaxElapsed / 35));
          }
        } else if (mode === 'ending' && endingSequenceActive) {
          endingTimer += dt;
          // Smooth whiteout into pale exterior fog (0 -> 2.6s), then reveal Escape Summary (3.0s)
          hud.setEndingFade(Math.min(1, endingTimer / 2.5));
          if (endingTimer >= 3.0 && !endingSummaryShown) {
            endingSummaryShown = true;
            const stats = {
              elapsedSec: inventory.elapsedSec,
              notesFound: inventory.collectedLoreIds.size,
              totalNotes: LORE_NOTES.length,
              shotsFired: inventory.shotsFired,
              timesSpotted: inventory.timesSpotted,
            };
            events.emit('PLAYER_ESCAPED', stats);
            menu.showEscapeSummary(stats);
          }
        }

        const isTitle = mode === 'title' && !isTransitioning;
        const isPlaying = mode === 'playing' && !isTransitioning;
        if (isPlaying) {
          let tbMask = 0;
          for (let i = 0; i < TUNNEL_BREAKERS.length; i++) {
            if (inventory.tunnelBreakersFlipped.has(TUNNEL_BREAKERS[i].id)) {
              tbMask |= 1 << i;
            }
          }
          _breadcrumbScratch.hasRadio = inventory.hasRadio;
          _breadcrumbScratch.hasFlashlight = inventory.hasFlashlight;
          _breadcrumbScratch.breakerZ1Powered = inventory.breakerZ1Powered;
          _breadcrumbScratch.hasKeycard = inventory.hasKeyItem('morgue_keycard');
          _breadcrumbScratch.morgueUnlocked = inventory.morgueUnlocked;
          _breadcrumbScratch.tunnelBreakersMask = tbMask;
          _breadcrumbScratch.currentZoneId = level.currentZoneId;
          _breadcrumbScratch.climaxActive = level.climaxActive;
        }
        level.update(
          dt,
          elapsed,
          isTitle ? engine.camera.position.x : player.position.x,
          isTitle ? engine.camera.position.z : player.position.z,
          isTitle || isTransitioning,
          isTitle ? 0 : _senseSnapshot.fwdX,
          isTitle ? -1 : _senseSnapshot.fwdZ
        );
        sound.update(
          dt,
          elapsed,
          engine.camera,
          player.getStamina(),
          isPlaying,
          isPlaying ? _breadcrumbScratch : undefined
        );
        hud.update(dt, isPlaying);
        mapModal.update(dt);
        vhs.update(dt, elapsed);
        debugOverlay.update(dt);
      },
    });

      cleanupScene = () => {
        delete window.__DEAD_FREQUENCY__;
        activeLoading?.dispose();
        activeLoading = null;
        window.removeEventListener('pointerdown', onFirstUiGesture);
        window.removeEventListener('keydown', onFirstUiGesture);
        window.removeEventListener('keydown', onDocHotkeys);
        window.removeEventListener('mousedown', onDocMouseHotkeys);
        engine.renderer.domElement.removeEventListener('click', onCanvasClick);
        unsubLock();
        unsubLockError();
        unsubLoreOpen();
        unsubVhs();
        unsubDamage();
        unsubDied();
        unsubSpotted();
        unsubClimax();
        unsubZone();
        engine.stop();
        grabSystem.forceReleaseGrab(true);
        chaseDirector.dispose();
        debugOverlay.dispose();
        objectiveDirector.dispose();
        tutorialHints.dispose();
        anomalies.dispose();
        mapModal.dispose();
        guideModal.dispose();
        inventoryModal.dispose();
        hud.dispose();
        menuInst.dispose();
        titleDirector.dispose();
        player.dispose();
        combat.dispose();
        hiding.dispose();
        enemies.dispose();
        vhs.dispose();
        flashlight.dispose();
        level.dispose();
        sound.dispose();
        input.dispose();
        events.clear();
        engine.dispose();
      };

      // Complete minimum ~1.8s atmospheric floor, violent final ECG spike, 350ms dead flatline,
      // and sharp CRT collapse directly into the live Phase 9A TitleSceneDirector corridor.
      const bootOverlay = activeLoading;
      if (bootOverlay) {
        await bootOverlay.finishColdBoot(1800);
        if (activeLoading === bootOverlay) {
          activeLoading = null;
        }
      }
      if (!disposed) {
        menuInst.setSuppressKeys(false);
      }
    };

    void boot();

    return () => {
      disposed = true;
      activeLoading?.dispose();
      activeLoading = null;
      cleanupScene?.();
    };
  }, []);

  return (
    <main ref={appRootRef} className="relative h-screen w-screen overflow-hidden bg-[#040304]">
      <div ref={canvasMountRef} className="h-full w-full" />
      <div ref={uiMountRef} className="df-root" />
    </main>
  );
}
