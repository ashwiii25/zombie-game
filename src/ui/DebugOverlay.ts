import * as THREE from 'three';
import type { EnemyManager } from '../entities/EnemyManager';
import type { FearDirector } from '../horror/FearDirector';

export interface DebugOverlayActions {
  onForceAnomaly: () => void;
  onForceWatcher: () => void;
  onToggleGodMode: () => boolean;
  isGodMode: () => boolean;
}

/**
 * Hidden-by-default developer telemetry & Fear Director panel toggled with F9.
 * Never interrupts PointerLock; updates DOM at ~5Hz using dirty-flag checks.
 */
export class DebugOverlay {
  private readonly root: HTMLDivElement;
  private readonly fpsVal: HTMLSpanElement;
  private readonly renderVal: HTMLSpanElement;
  private readonly lightsVal: HTMLSpanElement;
  private readonly phaseVal: HTMLSpanElement;
  private readonly tensionVal: HTMLSpanElement;
  private readonly cooldownVal: HTMLSpanElement;
  private readonly anomalyVal: HTMLSpanElement;
  private readonly enemiesVal: HTMLDivElement;
  private readonly godVal: HTMLSpanElement;

  private isOpen = false;
  private accumDt = 0;
  private accumFrames = 0;
  private refreshTimer = 0;
  private smoothedFps = 60;
  private smoothedMs = 16.6;

  private prevFpsText = '';
  private prevRenderText = '';
  private prevLightsText = '';
  private prevPhaseText = '';
  private prevTensionText = '';
  private prevCooldownText = '';
  private prevAnomalyText = '';
  private prevEnemiesText = '';
  private prevGodText = '';

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(
    parent: HTMLElement,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly director: FearDirector,
    private readonly enemies: EnemyManager,
    private readonly actions: DebugOverlayActions
  ) {
    this.root = document.createElement('div');
    this.root.className = 'df-debug';
    this.root.innerHTML = `
      <div class="df-debug-head">
        <span>DEV TELEMETRY</span>
        <span>F9 TOGGLE</span>
      </div>
      <div class="df-debug-sec">
        <div class="df-debug-row"><span class="df-debug-k">FPS / FRAME</span><span class="df-debug-v" data-k="fps">--</span></div>
        <div class="df-debug-row"><span class="df-debug-k">DRAWS / TRIS</span><span class="df-debug-v" data-k="render">--</span></div>
        <div class="df-debug-row"><span class="df-debug-k">ACTIVE LIGHTS</span><span class="df-debug-v" data-k="lights">--</span></div>
      </div>
      <div class="df-debug-sec">
        <div class="df-debug-row"><span class="df-debug-k">DIRECTOR PHASE</span><span class="df-debug-v" data-k="phase">CALM</span></div>
        <div class="df-debug-row"><span class="df-debug-k">TENSION</span><span class="df-debug-v" data-k="tension">0 / 100</span></div>
        <div class="df-debug-row"><span class="df-debug-k">COOLDOWN</span><span class="df-debug-v" data-k="cooldown">0.0s</span></div>
        <div class="df-debug-row"><span class="df-debug-k">LAST ANOMALY</span><span class="df-debug-v" data-k="anomaly">None</span></div>
      </div>
      <div class="df-debug-sec">
        <div class="df-debug-row"><span class="df-debug-k">GOD / INF BATT</span><span class="df-debug-v" data-k="god">OFF</span></div>
        <div class="df-debug-k" style="margin-top:3px">ENEMIES (FSM)</div>
        <div class="df-debug-v" style="text-align:left" data-k="enemies">--</div>
      </div>
      <div class="df-debug-keys">[F6] Buildup Anomaly · [F7] Watcher · [F8] God Mode</div>
    `;
    parent.appendChild(this.root);

    const q = <T extends HTMLElement>(k: string) => this.root.querySelector(`[data-k="${k}"]`) as T;
    this.fpsVal = q('fps');
    this.renderVal = q('render');
    this.lightsVal = q('lights');
    this.phaseVal = q('phase');
    this.tensionVal = q('tension');
    this.cooldownVal = q('cooldown');
    this.anomalyVal = q('anomaly');
    this.enemiesVal = q('enemies');
    this.godVal = q('god');

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (e.code === 'F9') {
        e.preventDefault();
        this.setOpen(!this.isOpen);
        return;
      }
      if (!this.isOpen) return;

      if (e.code === 'F6') {
        e.preventDefault();
        this.actions.onForceAnomaly();
        this.refreshTimer = 0.25;
      } else if (e.code === 'F7') {
        e.preventDefault();
        this.actions.onForceWatcher();
        this.refreshTimer = 0.25;
      } else if (e.code === 'F8') {
        e.preventDefault();
        this.actions.onToggleGodMode();
        this.refreshTimer = 0.25;
      }
    };

    window.addEventListener('keydown', this.onKeyDownBound);
  }

  public setOpen(open: boolean): void {
    this.isOpen = open;
    this.root.classList.toggle('is-open', open);
    if (open) {
      this.refreshTimer = 0.25;
    }
  }

  public isVisible(): boolean {
    return this.isOpen;
  }

  public update(dt: number): void {
    this.accumDt += dt;
    this.accumFrames++;
    if (this.accumDt >= 0.35) {
      this.smoothedFps = this.accumFrames / this.accumDt;
      this.smoothedMs = (this.accumDt / this.accumFrames) * 1000;
      this.accumDt = 0;
      this.accumFrames = 0;
    }

    if (!this.isOpen) return;
    this.refreshTimer += dt;
    if (this.refreshTimer < 0.2) return;
    this.refreshTimer = 0;

    const fpsText = `${Math.round(this.smoothedFps)} fps / ${this.smoothedMs.toFixed(1)} ms`;
    if (fpsText !== this.prevFpsText) {
      this.prevFpsText = fpsText;
      this.fpsVal.textContent = fpsText;
    }

    const info = this.renderer.info.render;
    const renderText = `${info.calls} calls / ${info.triangles.toLocaleString()} tris`;
    if (renderText !== this.prevRenderText) {
      this.prevRenderText = renderText;
      this.renderVal.textContent = renderText;
    }

    let spotCount = 0;
    let pointCount = 0;
    let hemiCount = 0;
    this.scene.traverseVisible((obj) => {
      if (obj instanceof THREE.SpotLight && obj.intensity > 0.01) spotCount++;
      else if (obj instanceof THREE.PointLight && obj.intensity > 0.01) pointCount++;
      else if (obj instanceof THREE.HemisphereLight && obj.intensity > 0.01) hemiCount++;
    });
    const lightsText = `${spotCount + pointCount + hemiCount} (Spot:${spotCount} Pt:${pointCount} Hemi:${hemiCount})`;
    if (lightsText !== this.prevLightsText) {
      this.prevLightsText = lightsText;
      this.lightsVal.textContent = lightsText;
    }

    const tel = this.director.getTelemetry();
    if (tel.phase !== this.prevPhaseText) {
      this.prevPhaseText = tel.phase;
      this.phaseVal.textContent = tel.phase;
      this.phaseVal.className = `df-debug-v is-phase-${tel.phase.toLowerCase()}`;
    }

    const tensionText = `${tel.tension.toFixed(1)} / 100${tel.vulnerable ? ' [VULN]' : ''}`;
    if (tensionText !== this.prevTensionText) {
      this.prevTensionText = tensionText;
      this.tensionVal.textContent = tensionText;
    }

    const cdText = `${tel.cooldownRemaining.toFixed(1)}s (camp ${Math.floor(tel.campTimer)}s)`;
    if (cdText !== this.prevCooldownText) {
      this.prevCooldownText = cdText;
      this.cooldownVal.textContent = cdText;
    }

    if (tel.lastAnomaly !== this.prevAnomalyText) {
      this.prevAnomalyText = tel.lastAnomaly;
      this.anomalyVal.textContent = tel.lastAnomaly;
    }

    const list = this.enemies.getEnemyTelemetry();
    let aliveCount = 0;
    const parts: string[] = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].alive) aliveCount++;
      parts.push(`${list[i].archetype}:${list[i].state}`);
    }
    const enemiesText = `${aliveCount}/${list.length} · ${parts.join(' | ')}`;
    if (enemiesText !== this.prevEnemiesText) {
      this.prevEnemiesText = enemiesText;
      this.enemiesVal.textContent = enemiesText;
    }

    const god = this.actions.isGodMode();
    const godText = god ? 'ON (INVULN + INF BATT)' : 'OFF';
    if (godText !== this.prevGodText) {
      this.prevGodText = godText;
      this.godVal.textContent = godText;
      this.godVal.classList.toggle('is-god', god);
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    this.root.remove();
  }
}
