# DEAD FREQUENCY — ARCHITECTURE STATE (PHASES 1–13B COMPLETE)

Authoritative module inventory, 5-zone interconnected hospital map layout, Active+Adjacent zone culling architecture, Inventory & Checkpoint persistence schema, progression flags, Lore Archive, EventBus contracts, spatial audio APIs, Dynamic Fear Director, and Zone 5 Escape Climax.

---

## 1. Core & Acoustic Modules

### `src/core/`
- **`Engine.ts`** — Fixed-timestep WebGL2 renderer (`FIXED_DT = 1/60`, `dt <= 0.05s`, `ACESFilmicToneMapping`, `PCFSoftShadowMap`, `RoomEnvironment`, `FogExp2`). Methods: `setRenderPipeline`, `setFov`, `onPointerLockError`, `prewarmShaders`, `start`, `stop`, `requestPointerLock`, `exitPointerLock`, `getDrawCalls`, `dispose`.
- **`InputManager.ts`** — Keyboard state (prevents `Tab` focus jump while pointer-locked), `consumeKeyPress(code)`, `consumeMouseButton(button)` (`0`: LMB fire, `2`: RMB shove), spike-clamped mouse deltas (`<= 120px`), `onPointerLockChange`.
- **`CollisionGrid.ts`** — 2D grid (`14 × 36` cells, `CELL_SIZE = 2.0m` => `28m × 72m`), circle-vs-AABB sliding (`resolveCircle`), zero-allocation wall/closed-door raymarch (`countWallOcclusion`).
- **`Pathfinder.ts`** — Zero-allocation 8-directional grid A* with strict no-diagonal-corner-cutting, closed-door cost multipliers (`3.2x` unlocked, `Infinity` locked), `maxIterations = 250`, plus `findFlankTarget(...)` for Stalker flanking.
- **`EventBus.ts`** — Typed pub/sub + `GameMode` (`'title' | 'playing' | 'paused' | 'reading' | 'inventory' | 'dead' | 'ending'`), `HospitalZoneId` (`'z1_ward' | 'z2_er' | 'z3_morgue' | 'z4_tunnels' | 'z5_exit'`), `SurfaceType`, `EscapeStats`, `NOISE_RADIUS`.

### `src/audio/`
- **`SoundEngine.ts`**, **`SoundSynthesizer.ts`**, **`Soundscapes.ts`**, **`SoundTypes.ts`**
  - Bus chain: `DryBus + (ReverbSend -> ConvolverNode [2.2s stereo hospital IR] -> ReverbReturn) -> Submix -> DynamicsCompressorNode -> MasterGain -> destination`.
  - HRTF `PannerNode` + dynamic wall-occlusion lowpass (`14000 Hz` LOS -> `820 Hz`/`-35%` 1 wall -> `560 Hz`/`-52%` 2+ walls), 12-voice cap with `onended` disconnect.
  - Methods: `unlock`, `setMasterVolume`, `setMuted`, `setDangerLevel(0..1)`, `setRadioCarried`, `setTunnelHumLevel(0..1)`, `setClimaxState(active, progress01)`, `playEndingSting()`, `triggerSilenceDrop(durationMs)`, `triggerRadioHijack(durationMs)`, `playTapeDeath()`, `emitNoise`, `playSpatialSound`, `playLocalSound`, `update`, `dispose`.
  - Zone acoustics (`ZONE_ACOUSTICS`): tailored brown-noise rumble & detuned vent resonance across `z1_ward`, `z2_er`, `z3_morgue`, `z4_tunnels`, `z5_exit`.
  - Phase 6 procedural voices: `'bandage_heal'` (1.5s gauze wrap), `'shutter_grind'` (hydraulic emergency shutter), escalating Zone 4 generator hum, and Zone 5 Climax radio voice degrading into rhythmic distorted breathing mimicry + abrupt dead static cutoff & low-frequency sting on escape.
  - Noise radii (`NOISE_RADIUS`): `CROUCH_STEP: 2.5m`, `WALK_STEP: 7m`, `DOOR: 10m`, `SPRINT_STEP: 16m`, `BREAKER: 18m`, `GUNSHOT: 28m`, `SHUTTER_CLIMAX: 34m`.

### `src/horror/`
- **`VhsEffect.ts`** — Single unified `ShaderPass` (`VhsShader`) inside `EffectComposer` (`RenderPass` -> `VhsShader` -> `OutputPass`) with barrel distortion, shadow-weighted grain, CRT scanlines, warm halation, dynamic `uInterference`, physiological `uDamagePulse`/`uLowHealth` crimson vignette, and `'high' | 'performance'` preset.
- **`FearDirector.ts`** — 4-state anti-spam horror pacing loop (`CALM` `0–25` -> `BUILDUP` `26–65` -> `PEAK` `66–100` -> `RELEASE` `22–38s` forced cooldown). API: `update(dt, snapshot, health)`, `addTension(delta)`, `forceBuildupAnomaly(p)`, `forceWatcherAhead(p)`, `getTelemetry()`, `reset()`.
- **`Anomalies.ts`** & **`AnomalyProps.ts`** — 6 psychological anomaly modules (`look_away_shift` gated behind `dot < -0.25`, `electrical_sabotage`, `phantom_audio`, `door_event`, `watcher_sighting`, `radio_hijack`).
- Debug handle: `window.__DEAD_FREQUENCY__ = { vhs, events, sound, enemies, combat, director, anomalies, inventory, level, debug }`.

---

## 2. 5-Zone Seamless Hospital Map & Culling Architecture (`src/world/`)

All 5 zones live inside one seamless `14 × 36` grid (`X ∈ [0, 28]`, `Z ∈ [0, 72]`, `Y ∈ [0, 3.2]`). Each zone is built inside its own `THREE.Group` (`LevelBuilder.zoneGroups[zoneId]`) with merged static floor/wall/ceiling/decal/prop batches per zone (`RoomShellBuilder.ts`) and strict **Active + Adjacent Zone Culling** (`applyZoneCulling`): only meshes, lights, and AI in the player's current zone and its direct neighbor(s) render or tick. Active non-shadow `PointLight` count never exceeds 3 (plus 1 shadow `SpotLight` on the flashlight).

| Zone ID | Display Name | Rows (`Z` Range) | Fog Tint / Density | Neighbors | Checkpoint Spawn | Progression & Key Pickups |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `z1_ward` | **Zone 1 — Hospital Ward** | `0–10` (`0–22m`) | `#050908` / `0.066` | `z2_er` | `(4.9, 4.5)` | Orientation, zero combat enemies, scripted Watcher sighting on entering corridor. **Flashlight** `(5.75, 4.8)`, **Emergency Radio 104.7 MHz** `(2.75, 6.1)`, **Note #1** `(14.3, 17.8)`, **30A Fuse** `(24.2, 5.2)`, **Ward Breaker** `(12.6, 21.85)` unlocks ER Double Doors. |
| `z2_er` | **Zone 2 — Emergency Dept.** | `11–17` (`22–36m`) | `#0c0805` / `0.060` | `z1_ward`, `z3_morgue` | `(22.0, 23.0)` | Boarded ambulance bay windows with red/blue strobes, overturned gurneys, first Drifter + Crawler encounters. **Security 9mm Pistol** `(13.4, 27.6)`, **Note #2** `(17.2, 24.4)`, **Morgue Keycard** `(4.2, 33.8)` unlocks Morgue Security Door. |
| `z3_morgue` | **Zone 3 — Underground Morgue** | `18–23` (`36–48m`) | `#05080c` / `0.072` | `z2_er`, `z4_tunnels` | `(20.0, 37.2)` | Cold blue-tinted flooded autopsy loops (`puddle` footsteps), Stalker + Drifter encounters. **Note #3** `(9.0, 41.2)`, **Note #4** `(5.6, 46.8)` (evacuation signal twist), **Bolt Cutters** `(3.8, 46.4)` cuts chains to Maintenance Tunnels. |
| `z4_tunnels` | **Zone 4 — Maintenance Tunnels** | `24–29` (`48–60m`) | `#0a0605` / `0.078` | `z3_morgue`, `z5_exit` | `(20.0, 49.2)` | Cramped rust-red pipeways, grated metal floors (`metal` footsteps), Stalker + Crawler. Flip **3 Auxiliary Circuit Breakers** (`tb_west`, `tb_north`, `tb_east`) — each raises mechanical hum + `+18` FearDirector tension — unlocking the Zone 5 Exit Blast Door. |
| `z5_exit` | **Zone 5 — Hospital Exit** | `30–35` (`60–72m`) | `#070a0e` / `0.056` | `z4_tunnels` | `(14.0, 61.2)` | Grand dark lobby leading to **Main Emergency Shutter** `(14.0, 68.0)`. Pulling **Manual Override Lever** `(17.8, 66.8)` initiates the 35-second hydraulic climax (`SHUTTER_CLIMAX` `34m` noise), awakens `climaxOnly` Stalker + Drifter wave, degrades 104.7 MHz radio into player-breath mimicry, and unlocks the shutter at `>= 92%` (`1.42m` clearance). Crossing `z >= 68.35` triggers Escape. |

### Physical 3D Pickups & Consumables (`src/world/PickupFactory.ts`)
- Every key item and world consumable (AA Batteries, Bandage/Medkit boxes, 9mm Ammo boxes) is physically modeled in 3D inside its zone's `THREE.Group` with distance-gated subtle emissive glint (`updatePickupGlints`) so nothing is ever lost in the dark.

---

## 3. Inventory, Lore Archive & Checkpoint Persistence (`src/player/Inventory.ts`, `src/ui/InventoryModal.ts`)

- **Key Items (`KeyItemId`):** `'fuse_30a'` (`30A Fuse`), `'morgue_keycard'` (`Morgue Keycard`), `'bolt_cutters'` (`Bolt Cutters`).
- **Consumables:**
  - `AA Batteries` — Press **`[B]`** or click `USE [B]` in Inventory (`+45%` flashlight battery).
  - `Bandage / Medkit` — Press **`[Q]`** (`1.5s` application timer + `'bandage_heal'` cloth audio, `+50 HP`) or click `USE [Q]` in Inventory.
  - `9mm Ammo` — Shared with `CombatSystem` (`addAmmo`, `[1]` draw, `[H]` holster, `[LMB]` fire, `[V]`/`[RMB]` shove).
- **Progression Flags:** `hasFlashlight`, `hasRadio`, `breakerZ1Powered`, `morgueUnlocked`, `tunnelsUnlocked`, `tunnelBreakersFlipped` (Set of 3 IDs), `exitLobbyUnlocked`.
- **Lore Archive (4 Narrative Twist Documents in `LORE_NOTES`):**
  1. `note_nurse_1` — *Nurse's Station Shift Log* (Zone 1): Initial outage & locked triage wing.
  2. `note_intake_2` — *ER Triage Intake Memo* (Zone 2): Patients drawn down toward Basement B2 by 104.7 MHz voices.
  3. `note_lab_3` — *Cold Lab Acoustic Report* (Zone 3): Autopsy findings — the 104.7 MHz carrier is biologically modulated mimicry.
  4. `note_transcript_4` — *104.7 MHz Signal Transcript* (Zone 3 Cold Lab): Reveals the evacuation broadcast never came from outside — the facility's own frequency lures survivors deeper inside.
- **Checkpoint Persistence (`localStorage` key `dead_frequency_checkpoint_v1`):**
  - Auto-saves on every `ZONE_ENTERED` event (`zoneId`, `health`, `battery`, `hasFlashlight`, `hasRadio`, `hasPistol`, `pistolAmmo`, `keyItems`, `batteries`, `medkits`, `collectedLoreIds`, `collectedPickupIds`, all progression flags, and run telemetry `elapsedSec`/`shotsFired`/`timesSpotted`).
  - Title Screen exposes **`CONTINUE`** (with saved zone subtitle) alongside **`NEW GAME`** and **`SETTINGS`**.
  - **`SIGNAL LOST`** death screen's **`RETRY CHECKPOINT`** restores the latest saved zone checkpoint without reloading the page.

---

## 4. Enemy Registry (`src/entities/`)

Enemies belong to specific zones (`zoneId`) and only render/update when their zone is in `LevelBuilder.getVisibleZoneIds()` (`Active + Adjacent`).

| ID | Archetype | Zone | Behavior |
| :--- | :--- | :--- | :--- |
| `watcher_anomaly` | `watcher` | Dynamic (`z1`–`z5`) | Scripted Zone 1 corridor debut + FearDirector sightings; spikes VHS static, vanishes on stare `>0.4s` or `<6m`. |
| `drifter_z2_01` | `drifter` | `z2_er` | Patrols ER triage hall & ambulance bay. |
| `crawler_z2_01` | `crawler` | `z2_er` | Floor-hugging ambush near ER reception; reacts violently to sprinting. |
| `stalker_z3_01` | `stalker` | `z3_morgue` | Flanking hunter in flooded autopsy loops; stunned by `0.6s` direct flashlight beam (`>20%` battery). |
| `drifter_z3_01` | `drifter` | `z3_morgue` | Patrols south morgue passage near Cold Lab. |
| `stalker_z4_01` | `stalker` | `z4_tunnels` | Hunts narrow grated maintenance tunnels while player flips 3 aux breakers. |
| `crawler_z4_01` | `crawler` | `z4_tunnels` | Patrols south collector tunnel. |
| `drifter_z5_climax` | `drifter` | `z5_exit` (`climaxOnly`) | Awakened on `CLIMAX_STARTED`; converges on lobby shutter. |
| `stalker_z5_climax` | `stalker` | `z5_exit` (`climaxOnly`) | Awakened on `CLIMAX_STARTED`; flanks player during 35s shutter countdown. |

---

## 5. Ending Sequence & `EventBus` Events

### Zone 5 Escape Sequence
1. Pull **Manual Override Lever** -> `CLIMAX_STARTED` -> 35s top-center **`SHUTTER OVERRIDE 00:35`** countdown, hydraulic shutter rises (`0 -> 1.42m`), `climaxOnly` enemies converge, 104.7 MHz degrades into rhythmic breathing mimicry.
2. Shutter reaches `>= 92%` -> shutter collider opens -> player ducks/walks under shutter (`z >= 68.35`) into blinding pale exterior fog (`#dce6ea`).
3. `onTriggerEscape` -> `sound.playEndingSting()` (abrupt static cutoff + sub-harmonic sting), 2.5s smooth exterior mist whiteout veil, `PLAYER_ESCAPED` event, and sleek **Escape Summary Screen** (`SIGNAL ESCAPED`: Completion Time, Documents Recovered `X / 4`, Shots Fired, Times Spotted, `PLAY AGAIN` / `TITLE SCREEN`).

### `EventBus` Events Contract
- Core/World: `PLAYER_FOOTSTEP`, `INTERACT_TARGET`, `DOOR_TOGGLED`, `DOOR_BASHED`, `FLASHLIGHT_TOGGLED`, `ITEM_COLLECTED`, `RADIO_PICKED_UP`, `NOISE_EMITTED`, `ZONE_ENTERED`, `BREAKER_POWERED`, `HUD_STATE`, `NOTIFICATION`, `LORE_OPEN`, `LORE_CLOSE`, `VHS_INTERFERENCE`.
- Survival/Combat/Climax: `PLAYER_DAMAGED`, `PLAYER_DIED`, `PLAYER_SPOTTED`, `PLAYER_HIDING_CHANGED`, `WEAPON_STATE`, `ENEMY_STUNNED`, `ENEMY_KILLED`, `CLIMAX_STARTED`, `PLAYER_ESCAPED`, `SETTINGS_CHANGED`, `GAME_STATE_CHANGED`.

---

## 6. Phase 7A — Critical QA & Stability Hardening
- **Zone 4 → Zone 5 Blast Door Seal (`MapData.ts`, `EnemyTypes.ts`):** Narrowed Rows 29–30 to `######..######` (`x = 12..16`) matching `door_exit_lobby`'s 4.0m span; relocated the colliding Zone 4 cabinet into Row 28 (`z = 57.5`) and shifted Zone 5 climax spawns (`x = 12.8`, `15.2`) clear of narrowed walls.
- **Hiding Locker Alignment & Safe Exit (`HidingSpot.ts`, `PlayerController.ts`):** Relocated `hide_locker_morgue_e` to the unobstructed South Morgue Loop east wall (`x = 25.55, z = 44.8`); exiting any hiding spot now runs `CollisionGrid.resolveCircle(...)` and syncs `yaw = spot.lookYaw` with zero allocations.
- **Strict 3-PointLight Cap & Accurate Telemetry (`LevelBuilder.ts`, `DebugOverlay.ts`):** `applyZoneCulling()` disables `fluor_ward_104`'s secondary PointLight outside `z1_ward` (guaranteeing `<= 3` active PointLights everywhere), and `DebugOverlay` counts lights via `scene.traverseVisible(...)`.
- **Raycast Visibility, State & Wall-Occlusion Filtering (`LevelBuilder.ts`, `CombatSystem.ts`, `PlayerController.ts`, `EnemyManager.ts`):** Exported zero-allocation `isObjectChainVisible()`; weapon hitscan filters hidden/dead/unawakened/culled meshes and stops at walls; interaction raycast skips invisible/null prompts and verifies `countWallOcclusion === 0` with `0.12m` endpoint pullback; enemy LOS & shove gate on alive/awakened/visible zones.
- **Title Screen Reset & Door A* Accuracy (`App.tsx`, `LevelBuilder.ts`):** `onReturnToTitle` calls `level.resetClimaxState()` and `level.applyZoneCulling('z1_ward')`, and `level.update(..., isTitleMode)` pauses climax/zone transitions on the title screen; `crackClosedDoorBehind` keeps `d.isOpen = false`; `getDoorCellCost` spans full door width across both double-door grid cells.
- **GPU Disposal & Muzzle-Flash Light Guard (`EnemyManager.ts`, `Anomalies.ts`, `HidingSpot.ts`, `CombatSystem.ts`, `LevelBuilder.ts`):** Parented Zone 1 anomaly meshes under `zoneGroups.z1_ward`; all disposers detach from actual `.parent` and free geometries/materials; `CombatSystem` exposes `isLightHijacked(light)` / `restoreHijackedLight()` so `LevelBuilder.update()` never overwrites active muzzle flashes and lights always restore on flash end, pause, reset, or dispose.

---

## 7. Phase 7B — Medium & Polish Hardening
- **Tunnel Breaker Orientations (`MapData.ts`):** Corrected `tunnel_breaker_1` (`rotY: -Math.PI/2`) and `tunnel_breaker_3` (`rotY: Math.PI/2`) so recessed panels and red/green status LEDs face cleanly into the tunnels.
- **Crouch-Gated Ducts & Rising Shutter (`CollisionGrid.ts`, `RoomShellBuilder.ts`, `LevelBuilder.ts`, `PlayerController.ts`):** Added `crouchPassable` AABB support; `crouch_duct` props and `exit_shutter_leaf` (at `prog >= 0.92`) block standing players and require crouching underneath while `hasOverheadClearance()` prevents uncrouching below them.
- **Safe Swinging Door Closing (`CollisionGrid.ts`, `LevelBuilder.ts`):** Added `overlapsColliderCircle()` and `DoorRuntime.deferredCollider` so closing doors defer collider re-enable until the player steps clear, preventing jamb snags without staying intangible.
- **Zone-Gated Horror & Ambient Audio (`FearDirector.ts`, `Anomalies.ts`, `EnemyManager.ts`, `SoundEngine.ts`):** Paused random `FearDirector` events during `level.climaxActive`; gated Zone 1 look-away prop shifts to `z1_ward` within `18m`; filtered Watcher spawns and `AMBIENT_CUE_SPOTS` to active/adjacent zones within `9..22m` using scratch index arrays.
- **Blackout Reset, Priority Voice Cap & Timer Cleanup (`LevelBuilder.ts`, `SoundSynthesizer.ts`, `Soundscapes.ts`, `SoundEngine.ts`, `Hud.ts`):** Zeroed `blackoutTimer`/`arcTimer` in `syncFromInventory()`; tracked/cleared synth fallback timers on `dispose()`; spliced completed HUD notification timers; reserved top 2 of 12 voice slots for high-priority heartbeat/climax pulses.
- **Zero Hot-Path Allocations (`PlayerController.ts`, `Pathfinder.ts`, `LevelBuilder.ts`, `EnemyManager.ts`):** Hoisted `OVERHEAD_OFFSETS` and `_flankOffsets`, cached `currentZoneName` in `applyZoneCulling()`, reused mutable `hudStateScratch` and `_damageHitScratch`.
- **Prop Grounding, Locker Grace & Final Breaker Telegraph (`MapData.ts`, `PickupFactory.ts`, `EnemyManager.ts`, `Soundscapes.ts`, `LevelBuilder.ts`, `App.tsx`):** Grounded flashlight on Ward 104 nightstand (`2.78, 0.75, 5.9`), Bolt Cutters on Cold Lab table (`5.45, 0.94, 47.0`), and Exit Override Lever on a grounded steel stanchion (`18.12, 1.4, 67.85`); added `0.6s` `repelEnemiesNear()` grace push on hiding exit; silenced fluorescent ballast buzz during blackouts; deduplicated Watcher vanish VHS spike; added spatial hydraulic blast-door unseal cue at `(14.0, 1.5, 60.0)` on Tunnel Breaker `3/3`.

---

## 8. Phase 8A — Diegetic 35mm UI, Haunting Typography & Event-Driven HUD
- **Typography & Procedural Paper/Film Textures (`index.html`, `src/ui/uiTextures.ts`):** Loaded `'Cormorant Garamond'`, `'Special Elite'`, and `'IBM Plex Mono'` (`display=swap`). One-time startup `initUiTextures(uiRoot)` generates cached procedural 35mm film grain (`--df-grain-tex`), weathered stained clinical paper with water rings/creased folds (`--df-paper-tex`), and injects SVG `#df-ink-erosion` (`feTurbulence` + `feDisplacementMap`) for the eroded serif title/death wordmarks.
- **Frameless Cinema Menus & Analog Settings (`src/ui/Menu.ts`, `src/ui/AnalogControls.ts`, `src/ui/FieldDocuments.ts`, `src/ui/menu.css`, `src/audio/SoundSynthesizer.ts`):**
  - Enforced strict zero-website-UI rules (`border-radius: 0`, zero bordered `<button>` boxes, zero pill buttons, zero rounded cards, zero `backdrop-filter`, zero HTML `<input type="range">` sliders).
  - Left-aligned Title Screen over unobstructed right 60% live 3D ward (`CONTINUE`, `ENTER HOSPITAL`, `SURVIVAL GUIDE`, `SETTINGS`), Pause screen (`RESUME`, `MAP [M]`, `SURVIVAL GUIDE [G]`, `INVENTORY [TAB]`, `SETTINGS`, `ABANDON SIGNAL`), stark static `SIGNAL LOST` death overlay, and frameless `SIGNAL ESCAPED` summary. Hover and Up/Down navigation animate a `2px` trembling crimson-ash vertical bar + `6px` slide + ghostly double-exposure shadow and trigger procedural `'ui_relay_click'` audio.
  - Custom hairline analog tuning tracks (`SENSITIVITY`, `AUDIO`, `FOV`) use GPU-composited `translateX` needle positioning with pointer-capture drag and arrow-key support; `RENDER` (`HIGH` / `PERFORMANCE`) uses frameless phosphor text choices.
  - `FieldDocuments` provides physical weathered-paper **Survival Guide (`[G]`)** and live **Hospital Wing Floor Plan (`[M]`)** overlays.
- **Event-Driven Minimal Gameplay HUD & VHS Calibration (`src/ui/Hud.ts`, `src/ui/HudEventController.ts`, `src/ui/InventoryModal.ts`, `src/ui/hud.css`, `src/horror/VhsEffect.ts`):**
  - Removed static corner viewfinder brackets and permanent telemetry chrome; calm exploration displays only a barely-visible `2px` center focus dot (`opacity: 0.22`).
  - `HudEventController` reveals the camcorder strip (`opacity: 0 -> 0.72`, 3.5s hold, 1.4s fade) strictly on zone transitions (paired with bottom-center `Cormorant Garamond` zone reveal), `VHS_INTERFERENCE > 0.25`, flashlight toggle / `< 25%` low battery, damage/heal (with subtle arterial crimson vignette), and item/clue pickups (`Special Elite` bottom-left fade line).
  - Interaction prompt uses frameless uppercase micro-typography with a hairline fade underline; stamina appears only as a `1.5px` bottom-center hairline while below `85%`.
  - Calibrated `VhsEffect.ts` to reduce baseline idle scanlines/grain/shear by ~40% while amplifying horror interference surges.

---

## 9. Phase 8B — Physical Hospital Map & Clinical Survival Guide
- **Fog-of-War Tile Discovery & Checkpoint Sync (`src/world/MapDiscovery.ts`, `src/player/Inventory.ts`):**
  - Pre-allocated `Uint8Array(14 * 36)` fog-of-war bitmask matching `CollisionGrid` (`14×36` cells) with zero per-frame allocations.
  - Distance-throttled `revealAround(px, pz, grid, force)` executes only after moving `>= 0.52m` (or on spawn/restore), revealing open floor cells within `4.5m` unobstructed LOS (`countWallOcclusion === 0`) plus their 8 neighboring wall boundaries.
  - Serialized as compact hex (`exploredMapHex`) inside `CheckpointData` in `localStorage` via `serializeHex()` / `deserializeHex()` and exposed on `window.__DEAD_FREQUENCY__.mapDiscovery`.
- **Physical St. Jude General Evacuation Blueprint (`src/ui/MapModal.ts`, `src/world/LevelBuilder.ts`):**
  - Toggled via **`[M]`** during gameplay or Pause Menu (`MAP [M]`), with synthesized Web Audio `'paper_rustle'` unfold/fold foley (`0.92` / `1.12` pitch).
  - Dedicated DPR-scaled Canvas 2D (`420×610px`, North=Up / South=Down) renders **only while open** (10Hz throttle via `update(dt)`) — zero cost during active 3D gameplay.
  - Renders weathered drafting hairlines, warm radial pen-light glow around the player, smudged unexplored fog, crosshatched explored solid walls, charcoal architectural wall ink, hollow squares (`□`) for discovered hiding lockers/beds, live door states via `LevelBuilder.getDoorStatus()` (dried-red `✕` locked vs charcoal `/` unlocked), Zone 5 exterior shutter line, discovered key items (`FUSE`, `9MM`, `CARD`, `CUT`, struck through once collected), Zone 4 tunnel breaker checkmarks (`✓`) + right-column tally (`0/3`–`3/3`), right-margin `'Special Elite'` zone callouts revealed upon entering each wing, crisp red pencil position circle + directional facing arrow, and a live handwritten Active Objective Scribble.
- **4-Page Emergency Quarantine Field Manual (`src/ui/GuideModal.ts`, `src/ui/GuideSketches.ts`, `src/ui/documents.css`):**
  - Toggled via **`[G]`** during gameplay, Pause Menu (`SURVIVAL GUIDE [G]`), or Title Screen (`SURVIVAL GUIDE`), replacing temporary `FieldDocuments.ts`.
  - Weathered, spine-creased, blood-smudged two-column physical manual with frameless stamped index tabs (`01 // CONTROLS`, `02 // SURVIVAL`, `03 // THREATS`, `04 // SIGNAL`), click + `ArrowLeft`/`ArrowRight`/`A`/`D`/`1`–`4` navigation, and `'paper_rustle'` page-turn foley.
  - `GuideSketches.ts` renders minimalist hand-drawn charcoal & dried-crimson SVG diagrams for `Drifter`, `Crawler`, `Stalker` (including direct-beam photophobic recoil cue), and `[REDACTED // STATIC ANOMALY]` (`Watcher`) without spoiling the Zone 3 narrative twist.

---

## 10. Phase 8C — Premium 3D Visual Fidelity, PBR Craft & Atmosphere Pass
- **1024px Layered Procedural PBR Textures & Optional CC0 Hook (`src/world/TextureHelpers.ts`, `src/world/TexturePbrSets.ts`, `src/world/TextureFactory.ts`):**
  - Upgraded architectural textures (`linoleum`, `wall`, `morgueTile`, `tunnelConcrete`, `tunnelGrate`) to **1024×1024** tileable 4-octave FBM PBR sets (`map`, Sobel `normalMap`, calibrated `roughnessMap`, baked `aoMap`) plus **512×512** brushed anisotropic `stainless` (`metalness: 0.82`), transparent chicken-wire `wiredGlass`, and soft radial `mistSprite`.
  - Corridor floors feature realistic specular wet puddles (`roughness 0.14–0.22`) contrasting dry matte vinyl (`0.78`), cracked grout AO, and faded yellow/red quarantine stripes; walls feature two-tone flaking plaster, dark wainscot, bumper rail, vertical damp streaks, and ceiling/baseboard crevice AO (`uv2` copied onto merged room shell geometries in `RoomShellBuilder.ts`).
  - Added clean, unused-by-default `loadExternalPbrOverride(textures, key, basePath, renderer)` helper for dropping in external CC0 PBR texture packs without triggering 404s.
- **Cinematic Split-Tone Grading, 5-Tap Emissive Halation & Flashlight Realism (`src/horror/VhsEffect.ts`, `src/player/Flashlight.ts`, `src/core/Engine.ts`):**
  - Extended the single `VhsShader` post-process pass (zero extra render passes) with 5-tap thresholded filmic halation (weighted toward emissive red signs/LEDs) and A24/*Resident Evil* split-tone color grading (desaturated `0.78` midtones, cool slate-teal shadows, warm amber highlights, gentle S-curve contrast).
  - Added a cached 512px procedural lens gobo (`spotLight.map`) with concentric reflector rings, subtle smudged glass, and soft hotspot falloff; tightened shadow frustum (`near: 0.15, far: 18`, `shadow.radius: 3.0`) and calibrated `Engine` `toneMappingExposure = 1.06` / `environmentIntensity = 0.22`.
  - Upgraded floating dust motes (`180` sprites) to a zero-allocation custom `ShaderMaterial` that warmly illuminates motes swept inside the active flashlight cone (`uSpotPos`, `uSpotDir`, `uSpotPower`).
- **Architectural Micro-Detail, Wired-Glass Doors & Drifting Mist (`src/world/EnvDetailBuilder.ts`, `src/world/InteractiveProps.ts`, `src/world/PropFactory.ts`, `src/world/HidingSpot.ts`, `src/world/LevelBuilder.ts`):**
  - Upgraded all single and double doors in `InteractiveProps.ts` with brushed stainless kickplates on both bottom faces and true 4-part framed see-through wired-glass vision windows; applied PBR brushed metal + steel latch plates to hiding lockers.
  - Added `EnvDetailBuilder.ts` to batch per-zone architectural storytelling details into existing zone batchers + 3 shared atlas draw calls per zone (zero extra PointLights): glowing red overhead `EXIT →` / `QUARANTINE` / `BIOHAZARD` / `EMERGENCY EXIT` lightboxes, mounted enamel wing plaques (`WARD 104`, `NURSE'S STATION`, `COLD STORAGE`, `SUB-BASEMENT`, etc.), wall electrical conduits & junction boxes, red fire extinguisher cabinets, overturned IV poles, fallen clipboards, scattered papers, broken glass shards, and 10 drifting low-lying floor mist cards across Zone 3 (Morgue) & Zone 4 (Tunnels).
- **Clinical Boot & Full-Zone Shader Pre-Warm (`src/App.tsx`, `src/world/LevelBuilder.ts`, `src/ui/menu.css`):**
  - Added a minimal pitch-black `#030405` boot veil (`INITIALIZING SIGNAL...` in `Share Tech Mono`, zero spinners) that yields two animation frames before texture synthesis and runs `level.prewarmAllZoneShaders(() => engine.prewarmShaders())` across all 5 zone groups to eliminate mid-game shader compilation stutters, then fades smoothly into the live 3D Ward 104 title screen.

---

## 11. Phase 9A — Bespoke Haunting Title Emblem & True Game Title Screen
- **Locally Bundled Cinematic Fonts (`index.html`, `src/main.tsx`, `src/ui/hud.css`, `src/ui/menu.css`):**
  - Removed external Google Fonts `<link>` tags and `Cormorant Garamond` completely.
  - Installed and bundled `@fontsource/barlow-condensed` (`300`/`400`/`500`, wide-tracked uppercase cinema commands, zone reveals, HUD prompts), `@fontsource/share-tech-mono` (`400`, CRT/oscilloscope readouts, frequencies, keybind labels), and `@fontsource/special-elite` (`400`, weathered clinical paper notes, map annotations, field manual prose) directly into Vite's bundle with zero external font fallbacks.
- **Bespoke Procedural Haunted Emblem (`src/ui/TitleEmblemPaths.ts`, `src/ui/TitleEmblem.ts`):**
  - Replaced HTML `<h1>` title text with a dedicated high-DPI procedural `<canvas>` emblem built from custom hand-sculpted `Path2D` vector contours for `D E A D` (tall razor-cut architectural uppercase with fractured horizontal static fissures and eroded serif spurs) and `F R E Q U E N C Y` (slender clinical stenciled sub-glyphs) — zero `ctx.fillText`.
  - Pre-bakes a multi-layer oxidized cold-iron / dried bone-ash / bottom-edge rust-pitted emulsion shader (`source-atop`) over dark photographic ink-bleed bloom so the emblem separates cleanly from the dark corridor with zero background boxes or banners.
  - Renders a live `1px` muted crimson-rust ECG/radio oscilloscope trace slicing through the negative space between `DEAD` and `FREQUENCY`, a slow cold metallic light sweep every `6–9s`, and `70ms` horizontal tape-slice glitches (`±5px` red/cyan ghosting + subtle vertical jitter + radio crackle) every `5–11s`.
- **Two-Stage Title Screen & Live 3D Camera Choreography (`src/ui/TitleSceneDirector.ts`, `src/ui/Menu.ts`, `src/ui/MenuScreens.ts`, `src/world/LevelBuilder.ts`, `src/audio/SoundSynthesizer.ts`, `src/App.tsx`):**
  - **Stage 1 (Cold Open Gate):** Low-angle handheld breathing camera (`FOV 62`) looking straight down the wet, fog-choked Ward 104 East Corridor past slightly ajar wired-glass doors (`door_ward_104`, `door_exam_a`) toward a sputtering cold-blue fluorescent (`fluor_corridor_mid`), with a dedicated title-only cracked hospital radio on a rusted metal stand pulsing crimson in the lower-right foreground. Shows ONLY the suspended `DEAD FREQUENCY` emblem upper-center and breathing `PRESS ANY KEY` along the bottom edge.
  - **Subliminal Hallway Apparition:** Every `10–16s`, forces `fluor_corridor_mid` dark for `0.26s` and briefly reveals The Watcher's tall silhouette standing motionless far down the corridor for `0.18s` (paired with subtle VHS interference, waveform surge, and distant crackle), vanishing the instant the tube stabilizes. Zero extra PointLights.
  - **Stage 2 (Command Strip & Diegetic Camera Pans):** Any key or click triggers `'title_gate_boom'` (deep sub-bass resonance + short radio static sweep), smoothly dollys the 3D camera `1.8m` deeper down the corridor, scales/settles the emblem higher, and reveals a minimal bottom-left game command strip (`CONTINUE`, `NEW GAME`, `CONTROLS`, `SETTINGS`, `FIELD GUIDE`) with full `W/S`/`↑/↓`/`Enter`/`Space`/`ESC` + mouse navigation and `'ui_relay_click'` foley. Opening `SETTINGS`, `CONTROLS`, or `FIELD GUIDE` smoothly pans the live 3D camera to dedicated architectural/radio close-up framings and glides back cleanly on `ESC`/`BACK`.

---

## 12. Phase 9B — Full Control Remapping & Dynamic UI Prompt Sync
- **Centralized Persistent Keybind Registry (`src/core/Keybinds.ts`):**
  - Added `KeybindManager` + exported `keybinds` singleton persisted to `localStorage` (`df_keybinds_v1`), covering all 18 remappable `GameAction` entries across 4 groups (`MOVEMENT`, `SURVIVAL`, `COMBAT`, `ARCHIVE`): `moveForward`, `moveBackward`, `moveLeft`, `moveRight`, `sprint`, `crouch`, `holdBreath`, `interact`, `flashlight`, `useBattery`, `useBandage`, `fire`, `shove`, `equipPistol`, `holsterPistol`, `toggleMap`, `toggleGuide`, and `toggleInventory`.
  - Supports both `KeyboardEvent.code` and mouse button tokens (`Mouse0`–`Mouse4`), human-readable `formatBindLabel()` output (`LMB`, `RMB`, `MB4`, `L-SHIFT`, `L-CTRL`, `SPACE`, `UP`, etc.), reserved system key protection (`Escape`, `F9`, `F11`, `F12`, `Meta*`), automatic conflict swap (`setBind()` swaps colliding actions and reports `{ swappedWith }`), and instant listener notification (`onChange()`).
- **Zero-Allocation Action-Driven Input (`src/core/InputManager.ts`, `src/player/PlayerController.ts`, `src/App.tsx`):**
  - Refactored `InputManager` to store keyboard codes and mouse button tokens in unified `downCodes`/`justPressedCodes` Sets with pre-built O(1) `actionToCode` and `preventDefaultCodes` lookup tables rebuilt strictly on keybind change (zero per-frame allocations).
  - Exposed `isActionDown(action)` and edge-triggered `wasActionPressed(action)`, plus conflict-free unbound convenience alias checks (`isUnboundAliasDown` / `consumeUnboundAliasPress`) and pointer-locked `preventDefault()` / `contextmenu` suppression.
  - Refactored `PlayerController.ts` and `App.tsx` document hotkeys (including mouse-bound document toggles during pointer-locked gameplay) to query `InputManager` / `keybinds`, with hotkey guards while Menu sub-views or key capture are active.
- **Frameless Interactive Controls Remapping Screen (`src/ui/ControlsPanel.ts`, `src/ui/Menu.ts`, `src/ui/MenuScreens.ts`, `src/ui/menu.css`):**
  - Replaced the static controls table with an interactive frameless `ControlsPanel` accessible from both Title Screen (preserving smooth 3D camera pan) and Pause Menu (without losing run progress or breaking PointerLock on resume).
  - Features 4 grouped typographic sections (`Barlow Condensed` action names + `Share Tech Mono` key readouts separated by `1px rgba(255,255,255,0.08)` hairlines, minimal hairline scrollbar), full keyboard/mouse navigation, capture-phase rebinding (`[ PRESS KEY OR MOUSE... ]` crimson-ash pulse, `Escape` cancels capture cleanly, right-click `contextmenu` suppressed during capture), inline conflict swap feedback (`SWAPPED WITH ...`), and a two-step `RESET TO DEFAULTS` → `CONFIRM RESET?` safeguard.
- **Global Dynamic Prompt Synchronization (`LevelBuilder.ts`, `HidingSpot.ts`, `CombatSystem.ts`, `Flashlight.ts`, `Hud.ts`, `HudEventController.ts`, `Menu.ts`, `MapModal.ts`, `GuideModal.ts`, `InventoryModal.ts`, `LoreSheet.ts`):**
  - Eliminated all hardcoded key labels across world interact prompts, notifications, hiding prompts, low-battery/low-health HUD hints, Pause menu shortcuts, Map/Lore/Inventory close buttons & hotkeys, and Field Guide Controls + Survival pages—every prompt queries `keybinds.getLabel(...)` dynamically and refreshes immediately on rebind.

---

## 13. Phase 10A — Live Objective Director, Anti-Stuck Guidance & Contextual Tutorials
- **Live 11-Beat Progression Director (`src/horror/ObjectiveDirector.ts`, `src/core/EventBus.ts`, `src/core/Keybinds.ts`, `src/entities/EnemyManager.ts`):**
  - Implemented `ObjectiveDirector` tracking all 11 sequential hospital beats (`Z1_TAKE_FLASHLIGHT` → `Z1_FIND_FUSE` → `Z1_POWER_BREAKER` → `Z2_ENTER_ER_FIND_KEYCARD` → `Z2_UNLOCK_MORGUE` → `Z3_FIND_BOLT_CUTTERS` → `Z3_UNSEAL_TUNNELS` → `Z4_RESTORE_BREAKERS` → `Z5_PULL_OVERRIDE` → `Z5_SURVIVE_SHUTTER` → `Z5_ESCAPE_SHUTTER`) synced with `Inventory`, `LevelBuilder.isShutterPassable()`, and `localStorage` checkpoints (`revealedMapLeads`).
  - Added `recallObjective` remappable action (default `KeyO`, under `ARCHIVE` in `Keybinds.ts` & `GuideModal.ts`) allowing players to press `[O]` (or custom bind) at any time without pausing to fade in their active lead plus distance & 8-way cardinal bearing (`~14M NORTH-EAST · PRESS [M] FOR MAP`).
  - Wired `LOCKED_INTERACT` emissions on sealed doors and unpowered Zone 1 breaker box in `LevelBuilder.ts` so bumping any locked progression gate immediately triggers a diegetic first-person thought whisper and unlocks the corresponding search zone lead on the Map.
  - Added the adaptive **Anti-Stuck Nudge Engine** (`timeSinceLastProgress` paused cleanly during menus, reading, hiding, or active enemy chases via `EnemyManager.isAnyEnemyChasing()`): triggers an `18s` bedside flashlight whisper in Ward 104, a `45s` Stage 1 first-person clue whisper, and a `90s` Stage 2 radio static cue + penciled Map search-zone reveal + quiet map-updated whisper. Zero per-frame heap allocations (`mapLeadScratch` and `targetScratch` pre-allocated).
- **Frameless Event-Driven Guidance Layer & Contextual One-Time Micro-Tutorials (`src/ui/HudGuidanceLayer.ts`, `src/ui/TutorialHintController.ts`, `src/ui/Hud.ts`, `src/ui/hud.css`):**
  - Added `HudGuidanceLayer` inside `Hud`: renders the frameless upper-left `CURRENT LEAD` objective strip (`Share Tech Mono` kicker + `Barlow Condensed` objective text, fades cleanly after `4.5s–5.5s`) and bottom-center italic `Special Elite` thought whispers with zero per-frame DOM writes.
  - Built `TutorialHintController` covering all contextual one-time micro-tutorials (`flashlight`, `sprint`, `map_objective`, `crouch_obstacle`, `hiding_locker`, `combat_pistol`, `low_battery`, `low_battery_empty`, `low_health`, `stalker_flash`): strictly zero hardcoded keys (queries `keybinds.getLabel(...)` dynamically and updates live on rebind), auto-dismisses the instant the player performs the mechanic, suppresses cleanly while hiding, and persists completed IDs in `localStorage` checkpoints (`dismissedTutorials`).
- **Upgraded Evacuation Blueprint Map (`src/ui/MapModal.ts`, `src/ui/documents.css`):**
  - Renders unlocked `ObjectiveDirector` leads as hand-sketched crimson-graphite dashed search rings with `?` annotations even through fog-of-war (crossing them off with a muted pencil `✓` once completed).
  - Added a stamped top-right `N / E / S / W` blueprint Compass Rose on the map canvas, switched canvas mono font to `Share Tech Mono`, added the `◌?` Penciled Search Lead symbol to the legend, and added an unmistakable bottom blueprint margin footer displaying the live objective lead, key-item status (`30A FUSE` / `MORGUE KEYCARD` / `BOLT CUTTERS`), and Zone 4 auxiliary breaker tally (`X/3`).

---

## 14. Phase 10B — Diegetic 3D Wayfinding, Sightlines & Audio Breadcrumbs
- **Hospital Wayfinding Signage & Floor Guide Lines (`src/world/WayfindingBuilder.ts`, `src/world/RoomShellBuilder.ts`, `src/world/LevelBuilder.ts`):**
  - Added procedural 512px weathered institutional floor stripe atlas and 1024px backlit directional sign atlas (cached & freed in `LevelBuilder.dispose()`), merged into at most 2 static draw calls per zone with **zero additional `PointLight`s or `SpotLight`s** (strictly preserving `<= 1` shadow SpotLight + `<= 3` active PointLights and `< 95` draw calls).
  - Painted color-coded hospital navigation corridors across all 5 zones: Zone 1 faded teal/ivory Ward lines branching to Exam Room B & Nurse's Station; Zone 2 amber Triage Office & Morgue B1 runs; Zone 3 slate-blue Morgue loop & Cold Lab spur; Zone 4 yellow-black industrial hazard power conduits + vertical wall conduit pipes visually tracing from all 3 Auxiliary Circuit Breakers directly back to the South Exit Blast Door; Zone 5 Exit Lobby approach stripe leading to the Manual Override Lever.
  - Placed faintly backlit weathered directional wall & overhead hanging plaques (`emissiveIntensity: 0.58`, caught naturally by `VhsShader` halation) at every major T-junction and zone transition.
- **Unmistakable Visual State Feedback (`src/world/InteractiveProps.ts`, `src/world/PickupFactory.ts`, `src/player/CombatSystem.ts`, `src/world/WayfindingBuilder.ts`, `src/world/LevelBuilder.ts`):**
  - Added dual-sided overhead status LED bars and wall keypad reader diodes to all progression doors (`door_er_exit`, `door_morgue_entry`, `door_tunnels_entry`, `door_exit_lobby`): pulsing crimson (`0xd92626`) while locked and steady phosphor-green (`0x38d97c`) once unlocked.
  - Built pooled zero-allocation `ElectricalSparkPool` (16 particles, 1 draw call, 0 lights) firing intermittent blue-white arc bursts from the nearest unpowered Ward or Tunnel breaker box until repaired, paired with blinking red breaker LEDs.
  - Upgraded key item darkness readability: diagnostic LED bead on 30A Emergency Fuse, RFID corner micro-LED on Morgue Keycard, tritium iron-sight micro-dot & brushed steel highlights on Security Pistol (`registerPickupGlint()`), gaze-reactive shimmer boost within `5.5m` in `updatePickupGlints()`, and a vertical red-amber glowing emergency bezel on the Zone 5 Manual Override Lever (lights up on entering Zone 5, strobes crimson once pulled).
- **Spatial Audio Breadcrumbs (`src/audio/Soundscapes.ts`, `src/audio/SoundEngine.ts`, `src/App.tsx`):**
  - Added zero-allocation `AudioBreadcrumbState` feeding voice-budgeted HRTF spatial audio breadcrumbs with wall occlusion and full node teardown:
    - Ward 104 nightstand carrier double-pip (`every 3.4s`) until Flashlight or Radio is collected.
    - Single reusable HRTF `PannerNode` directional `60Hz/180Hz` relay hum + intermittent highpass static arc ticks within `8.5m` of the nearest unpowered Ward or Tunnel breaker (silenced cleanly once fixed).
    - Zone 2 Triage Office clinical terminal beep (`every 4.5s`) until the Morgue Keycard is collected.
    - Zone 5 Exit Lobby Override Lever hydraulic standby chime (`every 3.6s`) until pulled for the climax.
- **Forgiving Interaction Reach & Reticle Affordance (`src/player/PlayerController.ts`, `src/world/PickupFactory.ts`, `src/world/InteractiveProps.ts`, `src/player/CombatSystem.ts`, `src/world/LevelBuilder.ts`, `src/ui/hud.css`):**
  - Extended `INTERACT_DISTANCE` from `2.4m` to `2.75m` and expanded invisible hit-box padding (`+0.18m` radius) on small pickups, radio, breaker panels, pistol, and override lever.
  - Added a subtle frameless bone-ivory focus halo to `.df-reticle-anchor.has-target .df-reticle-dot`.
  - Fixed `TutorialHintController.ts` pistol pickup listener to match `'item_security_pistol'`.

---

## 15. Phase 11 — Enemy Realism, Uncanny Animation, Visceral Grabs & Chase Tension
- **Sculpted Organic Anatomy & 512px Wet Necrotic PBR (`src/entities/EnemyMeshSculptor.ts`, `src/entities/EnemyRigFactory.ts`, `src/entities/EnemyTypes.ts`, `src/ui/TitleSceneDirector.ts`):**
  - Built a cached procedural archetype sculptor generating sculpted `LatheGeometry` and deterministically displaced `BufferGeometry` rigs ONCE per archetype inside `EnemySharedMaterials` (single clean `dispose()` in `EnemyManager.dispose()` and `TitleSceneDirector.dispose()` with zero geometry leaks or double-disposals).
  - Kept every enemy rig strictly under **< 1,850 triangles** (`< 2,200` budget) and **<= 12 sub-meshes**, preserving `< 95` total draw calls and `<= 1` shadow SpotLight + `<= 3` PointLights.
  - Added gaunt sculpted ribcages, dorsal spine ridges, clavicles, trailing Drifter IV drip tube, Stalker dorsal bone spurs (`2.22m` height), recessed orbital eye sockets, separate hinged lower jaws (`jawPivot`) with jagged teeth on Drifter/Crawler/Stalker, splayed clawed forearms, hanging tattered hospital gown/bandage cloth strips with damped sway, and orbiting dark alpha static-halo planes on The Watcher.
  - Synthesized 512×512 necrotic PBR texture bundles (mottled pale-grey/charred dermis, branching bruised veins, surgical scars, Sobel normal maps, and wet blood/ichor specular streaks with roughness `0.16–0.28`) plus flashlight-reactive tapetum lucidum eye glint (`24°` beam cone, `0.0 -> 1.4`).
- **Uncanny Horror Animation Engine (`src/entities/EnemyAnimator.ts`, `src/entities/EnemyBase.ts`, `src/entities/EnemyManager.ts`):**
  - Implemented zero-allocation procedural animation with asymmetric warped gait curves (limping stiff-leg drag-step Drifter with `18°` crooked neck & slumped right shoulder; violent floor-pulling heave-and-slide Crawler with upturned snapping jaw; predatory hunched Stalker with curious listening head tilts; motionless Watcher with orbiting static halo & `±0.008m` peripheral micro-jitter).
  - Added independent head-lock tracking (`neck` + `head` snapping toward player camera faster than torso rotation, clamped `±68°`), involuntary `0.12–0.22s` damped neck/shoulder spasms every `3–7s` (faster when agitated or lit), hinged jaw tremor/snapping, damped secondary cloth sway, synchronized `bash_door` dual-fist slams, flashlight/shove face-shielding recoil, directional gunshot torso flinch, and grounded floor-slumped death poses (`y = 0`).
- **Visceral Close-Quarters Grab & Struggle System (`src/player/GrabSystem.ts`, `src/player/PlayerController.ts`, `src/core/EventBus.ts`, `src/ui/Hud.ts`, `src/ui/hud.css`, `src/App.tsx`):**
  - Triggers at `<= 1.15m` with clear LOS (or rips the player violently out of a spotted hiding locker) when `grabCooldown <= 0` and `grabImmunity <= 0` (`5.5s` post-escape/post-bite immunity).
  - Performs wall-checked safe framing (`0.62m` in front of camera without clipping walls), wrestles camera yaw/pitch toward the snapping jaw with handheld roll jitter, crimson arterial pulse, and VHS chromatic tear (`0.65`), and blocks Map/Guide/Inventory hotkeys during the struggle.
  - Dual live-keybind break-free controls (`[SHOVE]` instant break-free when stamina `>= 15` OR 4 rapid `[INTERACT]` taps within `2.1s`) rendered via a frameless trembling `Barlow Condensed` prompt and raw `2px` crimson hairline tension bar (zero boxes/borders).
  - Escape triggers a `50ms` hit-stop, explosive shove punch, `2.0s` enemy stun, `12 HP` scuff damage, `1.4s` adrenaline sprint burst (`+22%` speed, zero stamina drain), and `5.5s` immunity; failure deals a `42 HP` jaw lunge bite with tinnitus ring/audio duck (and a `0.35s` close-up static-tear cut into `SIGNAL LOST` if lethal). Guaranteed clean `forceReleaseGrab()` abort on Pause, Death, Checkpoint Reload, New Game, and Return to Title.
- **Dynamic Chase Tension & Procedural Horror Vocalizations (`src/horror/ChaseDirector.ts`, `src/horror/VhsEffect.ts`, `src/audio/SoundTypes.ts`, `src/audio/SoundSynthesizer.ts`, `src/audio/Soundscapes.ts`, `src/audio/SoundEngine.ts`):**
  - Added zero-allocation `ChaseDirector` driving smooth `chaseIntensity` (`0..1` within `16m`, peaking `< 6m`, `4.5s` LOS-break decay), dynamic FOV surge (`+4.5°` max), frantic turn-roll boost, subtle VHS instability (`uChase` vignette tightening, shadow-grain surge, `< 4.5m` behind-player micro-tracking flutter), and close-call adrenaline triggers (lunge misses `< 1.5m` or doors bashed within `1.2s` of slamming shut).
  - Synthesized procedural 3D horror vocalizations (`drifter_groan`, `crawler_slap`, `stalker_click`, `stalker_screech`, `grab_bite`, `grab_shove`, `adrenaline_thump`) and a continuous bowed-metal horror chase drone + frantic breathing escalation in `Soundscapes.ts` that ducks sharply into trembling breathless stillness when hiding and holding breath.

---

## 16. Phase 12 — Haunting & Gory Loading Screen (Non-Blocking Boot Pipeline)
- **Chunked Non-Blocking Boot Pipeline (`src/core/BootSequence.ts`, `src/world/TextureFactory.ts`, `src/world/LevelBuilder.ts`, `src/App.tsx`):**
  - Replaced synchronous cold-boot blocking and the static `.df-boot-veil` with an async 4-stage yielding boot pipeline (`nextFrame()` via `requestAnimationFrame`) driving real progress (`0.00 -> 1.00`):
    - `0.00 -> 0.25`: `DECODING MAGNETIC TAPE // 04` (`Engine`, UI textures, and `createWorldTexturesChunked()` yielding between each heavy 1024px PBR texture set).
    - `0.25 -> 0.55`: `RECONSTRUCTING WARD 104 & SUB-BASEMENT` (`LevelBuilder` accepting prebaked `WorldTextures`, `SoundEngine`, `Flashlight`, `PlayerController`, `HidingSpotSystem`).
    - `0.55 -> 0.80`: `CATALOGUING BIOLOGICAL SPECIMENS` (`VhsEffect` pipeline, `EnemyManager` cached sculpted rigs & 512px necrotic PBR skins, `GrabSystem`, `ChaseDirector`, `CombatSystem`).
    - `0.80 -> 1.00`: `PRE-WARMING OPTICS // TUNING 104.7 MHz` (`Anomalies`, `FearDirector`, `ObjectiveDirector`, `TitleSceneDirector`, and `level.prewarmAllZoneShaders(() => engine.prewarmShaders())`).
  - Supports clean mid-boot cancellation (`isCancelled()`) disposing any partial WebGL textures/systems if unmounted early, plus a smooth `~1.8s` atmospheric display floor before cutting into the live Phase 9A Cold Open corridor.
- **Procedural Gory & Haunted Analog-Horror Canvas (`src/ui/LoadingCanvasArt.ts`, `src/ui/LoadingScreen.ts`, `src/ui/menu.css`):**
  - 100% procedural HTML5 `<canvas>` (`dpr` capped at `1.5`, zero external assets, zero website boxes/spinners/neon red, zero per-frame heap allocations) compositing 5 analog-horror layers:
    1. Bruised pitch-black darkroom substrate (`#040304`), cached high-ISO film grain pattern with frame-shifting UV offsets, vertical cellulose scratches, slow rolling VHS tracking interference band, and pulsing wet-lens vignette.
    2. Pre-rendered dark arterial blood splatters (`#5c0a0e`, `#7a1116`, `#240406`), dried rust-brown corner crusts, directional edge spray streaks with pale wet specular rims, 12 live uneven sticky-slip creeping gravity drips, and an off-center smeared dark-crimson bloody handprint revealed by flickering lens light.
    3. `70–110ms` subliminal horror micro-cuts triggered on stage transitions with horizontal chromatic RGB tear (distorted hospital chest X-ray ribcage with creeping pulmonary necrosis; stark unhinged jaw & elongated Stalker fingers silhouette; corrupted `PATIENT 04 — EXPIRED` / `DO NOT ANSWER THE RADIO` institutional stamps).
    4. Live `1.5px` arterial-crimson **Cardiac ECG Progress Trace** sweeping proportionally to real boot progress with realistic P-QRS-T heartbeat spikes accelerating & jittering near `90%`, restrained `Share Tech Mono` telemetry, and rotating scratched `Special Elite` clinical survival warnings.
    5. **Flatline Cut-Out & Full Teardown:** At `100%`, triggers one violent ECG spike + crimson flash, holds a chilling `350ms` dead flatline, executes a `280ms` dark CRT horizontal collapse directly into the live 3D corridor, and immediately cancels rAF, clears all timers, removes listeners, zeros/nulls every offscreen canvas, and removes the loading overlay DOM node (`0` residual gameplay overhead).
- **Post-Click Bloody Tape-Splice Transitions & Autoplay-Safe Audio (`src/ui/LoadingScreen.ts`, `src/audio/SoundTypes.ts`, `src/audio/SoundSynthesizer.ts`, `src/audio/SoundEngine.ts`, `src/App.tsx`):**
  - Added compact `~0.95s` `LoadingScreen.runTransition(...)` (`NEW GAME`, `CONTINUE`, `RETRY CHECKPOINT`) that requests `PointerLock` synchronously inside the user click gesture (preserving seamless mouse-look handoff while guarding pause/simulation during the splice).
  - Synthesized `'loading_splice'` (wet tape-drag static + two urgent muffled heartbeats -> brief clinical flatline tone) played strictly via `SoundEngine.playLoadingSplice()` ONLY when `AudioContext.state === 'running'` post-click — zero cold-boot browser autoplay warnings.

---

## 17. Phase 13 — Production SEO, Auto-Generated Social Cards & Discoverability
- **Build-Time Origin Injection & Three.js Vendor Splitting (`vite.config.ts`, `.env.example`):**
  - Added `dead-frequency-seo-injector` Vite plugin resolving `VITE_SITE_URL` (falling back to `APP_URL` or `https://dead-frequency.example.com` with a build-time console note when unset) and current ISO date (`YYYY-MM-DD`).
  - Replaces `%SITE_URL%` and `%BUILD_DATE%` inside `index.html` (`transformIndexHtml`) and stamps `dist/robots.txt` and `dist/sitemap.xml` during `closeBundle` so canonical URLs, Open Graph/Twitter images, and crawler directives always emit valid absolute HTTPS URLs.
  - Documented `VITE_SITE_URL` in `.env.example` and configured `build.rollupOptions.output.manualChunks` to isolate `three` into a dedicated `vendor-three` chunk for improved Core Web Vitals and long-term browser caching.
- **Zero-Dependency Procedural Social Cards & App Icons (`scripts/generate-seo-assets.mjs`, `public/favicon.svg`, `package.json`):**
  - Added pure-Node PNG rasterizer/encoder (`node:fs`, `node:path`, `node:zlib`, IEEE 802.3 CRC32) wired to `npm run generate:seo` and executed automatically on `prebuild`:
    - `public/og-image.png` (`1200×630`): Dark bruised charcoal card (`#040304`), subtle film grain & VHS scanlines, crimson blood-mist corner accents, geometric vector-rasterized `DEAD FREQUENCY` wordmark with red/cyan chromatic aberration ghosting, glowing arterial-crimson ECG pulse-to-flatline trace, and bottom clinical broadcast micro-strip.
    - `public/apple-touch-icon.png` (`180×180`) & `public/icon-512.png` (`512×512`): High-contrast dark crimson static ring, ash-white broken corner brackets, and glowing arterial ECG spike on `#040304`.
  - Added crisp scalable vector favicon (`public/favicon.svg`, `64×64`) matching the same visual identity down to `16×16` browser tabs.
- **Search Metadata, Social Graph, VideoGame JSON-LD & Crawler Assets (`index.html`, `public/robots.txt`, `public/sitemap.xml`, `public/site.webmanifest`, `src/App.tsx`):**
  - Configured `<title>`, `<meta name="description">`, `robots` (`index, follow, max-image-preview:large`), `theme-color` (`#040304`), `color-scheme`, canonical link, Open Graph tags (`og:image` `1200×630`), `summary_large_image` Twitter/X card, and complete Schema.org `VideoGame` JSON-LD (`SinglePlayer`, `WebGL2`, free `$0 USD` Offer, `dateModified`).
  - Added clean, non-cloaked `<noscript>` fallback in `index.html` (renders only when JavaScript is disabled) detailing WebGL2 desktop requirements and the 5-zone abandoned hospital experience.
  - Added event-driven live browser tab title sync in `src/App.tsx` (`DEAD FREQUENCY — 3D Psychological Survival Horror` on title, `DEAD FREQUENCY — <Zone Name>` during exploration, `SIGNAL LOST — DEAD FREQUENCY` on death).

---

## 18. Phase 13B — Final Release QA, SEO & 60 FPS Hardening
- **Transition Camera & Zone-Culling Integrity (`src/App.tsx`, `src/player/PlayerController.ts`):** Added `PlayerController.syncCameraImmediate()`, guarded `titleDirector.update()` and `isTitle` culling with `!isTransitioning`, and snapped the player camera right before ending post-click transitions while preserving `RETURN TO TITLE` handoff.
- **Grab Escape & Close-Quarters Framing Polish (`src/player/GrabSystem.ts`, `src/entities/EnemyBase.ts`):** Cleared transient input and returned `true` on grab-escape ticks (`[SHOVE]` / 4th `[INTERACT]` tap) to prevent same-tick camera whip or queued input leaks; enforced full `enemy.config.radius` collision resolution + post-resolve `countWallOcclusion === 0` checks with an unobstructed `>= 0.54m` vector fallback; added `2.8 m/s` separation recoil impulse in `EnemyBase.endGrabHold()` for non-lethal bite timeouts, integrated and damped across active states.
- **Non-Blocking Multi-Zone Prewarm & Chunked Enemy Assets (`src/world/LevelBuilder.ts`, `src/entities/EnemyRigFactory.ts`, `src/entities/EnemyManager.ts`, `src/core/BootSequence.ts`):** Added `LevelBuilder.prewarmAllZoneShadersAsync()` (one zone compiled per frame inside `try/finally` zone-culling restore) and `createEnemySharedMaterialsChunked()` (yielding after necrotic PBR baking and between each sculpted archetype pack).
- **SEO Origin Safety, Vendor Chunking & Asset Compression (`vite.config.ts`, `src/App.tsx`, `scripts/generate-seo-assets.mjs`, `package.json`):** Rejected ephemeral `ais-dev-*`/`ais-pre-*`/`localhost`/`127.0.0.1` hosts in `resolveSiteUrl()`; split `react`/`react-dom`/`scheduler` into `vendor-react` alongside `vendor-three` and dynamically imported `BootSequence` after `LoadingScreen` mounts; upgraded `encodePng()` to PNG Filter Type 1 (`Sub`) with coherent low-entropy vignette grain for a compact `og-image.png`; pruned unreferenced template dependencies (`@google/genai`, `lucide-react`, `motion`, `express`, `dotenv`, `@types/express`).
- **Audio & Canvas Micro-Polish (`src/ui/LoadingScreen.ts`, `src/audio/Soundscapes.ts`, `src/audio/SoundEngine.ts`, `src/App.tsx`):** Cached `bgGlow`, `vig`, and `rollBar` `CanvasGradient` instances on resize; checked `voiceBudget.tryAcquire('normal')` before creating Web Audio nodes in `Soundscapes.triggerRadioHijack()`; detached window first-gesture unlock listeners immediately once `AudioContext` is running.
