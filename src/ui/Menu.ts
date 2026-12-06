import type { EscapeStats, GameMode, GameSettings } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';
import { ControlsPanel } from './ControlsPanel';
import {
  buildSettingsScreen,
  DEFAULT_SETTINGS,
  domEl,
  loadSettings,
  renderEscapeStats,
  saveSettings,
  type SettingsScreenRefs,
} from './MenuScreens';
import { TitleEmblem } from './TitleEmblem';
import type { TitleCameraPose } from './TitleSceneDirector';

export { DEFAULT_SETTINGS, loadSettings, saveSettings };

export interface MenuHandlers {
  onContinueGame: () => void;
  onNewGame: () => void;
  onResume: () => void;
  onOpenMap: () => void;
  onOpenGuide: () => void;
  onOpenInventory: () => void;
  onReturnToTitle: () => void;
  onRetryCheckpoint: () => void;
  onSettingsChange: (settings: GameSettings) => void;
  onUiTick: () => void;
  onColdOpenAdvance: () => void;
  onTitlePoseChange: (pose: TitleCameraPose) => void;
  onEmblemCrackle: () => void;
}

type TitleSubView = 'none' | 'settings' | 'controls';

const IGNORED_GATE_KEYS = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'F9',
  'F11',
  'F12',
]);

export class Menu {
  private readonly layerEl: HTMLDivElement;
  private readonly titleEl: HTMLDivElement;
  private readonly emblem: TitleEmblem;
  private readonly gatePromptEl: HTMLDivElement;
  private readonly commandStripEl: HTMLElement;
  private readonly continueBtn: HTMLButtonElement;
  private readonly continueSubEl: HTMLSpanElement;
  private readonly titleNavButtons: HTMLButtonElement[] = [];

  private readonly pauseEl: HTMLDivElement;
  private readonly pauseZoneEl: HTMLDivElement;
  private readonly pauseMapMetaEl: HTMLSpanElement;
  private readonly pauseGuideMetaEl: HTMLSpanElement;
  private readonly pauseInvMetaEl: HTMLSpanElement;
  private readonly hintEl: HTMLDivElement;
  private readonly pauseNavButtons: HTMLButtonElement[] = [];

  private readonly settingsRefs: SettingsScreenRefs;
  private readonly controlsPanel: ControlsPanel;

  private readonly deathEl: HTMLDivElement;
  private readonly deathCauseEl: HTMLParagraphElement;
  private readonly deathNavButtons: HTMLButtonElement[] = [];

  private readonly endingEl: HTMLDivElement;
  private readonly endingStatsEl: HTMLDivElement;
  private readonly endingNavButtons: HTMLButtonElement[] = [];

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly unsubKeybinds: () => void;

  private settings: GameSettings;
  private mode: GameMode = 'title';
  private titleStage: 'gate' | 'commands' = 'gate';
  private subView: TitleSubView = 'none';
  private endingCardReady = false;
  private activeFocusBtn: HTMLButtonElement | null = null;
  private suppressKeys = false;

  private createNavItem(
    label: string,
    list: HTMLButtonElement[],
    onClick: () => void,
    subEl?: HTMLSpanElement
  ): HTMLButtonElement {
    const btn = domEl('button', 'df-nav-item');
    btn.type = 'button';
    btn.appendChild(domEl('span', 'df-nav-label', label));
    if (subEl) btn.appendChild(subEl);

    btn.addEventListener('pointerenter', () => {
      if (this.activeFocusBtn !== btn) {
        this.setFocusedButton(list, btn);
        this.handlers.onUiTick();
      }
    });
    btn.addEventListener('focus', () => this.setFocusedButton(list, btn));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiTick();
      onClick();
    });

    list.push(btn);
    return btn;
  }

  constructor(
    container: HTMLElement,
    initialSettings: GameSettings,
    private readonly handlers: MenuHandlers
  ) {
    this.settings = { ...initialSettings };
    this.layerEl = domEl('div', 'df-menu-layer');

    // 1. Two-Stage Atmospheric Game Title Screen (Cold Open Gate -> Bottom-Left Command Strip)
    this.titleEl = domEl('div', 'df-title-screen is-open');
    this.titleEl.appendChild(domEl('div', 'df-film-grain'));

    this.emblem = new TitleEmblem(() => this.handlers.onEmblemCrackle());
    this.gatePromptEl = domEl('div', 'df-gate-prompt is-open', 'PRESS ANY KEY');

    const titleNav = domEl('nav', 'df-title-commands');
    titleNav.setAttribute('aria-label', 'Main Menu');
    this.commandStripEl = titleNav;

    this.continueSubEl = domEl('span', 'df-nav-meta');
    this.continueBtn = this.createNavItem(
      'CONTINUE',
      this.titleNavButtons,
      () => {
        this.subView = 'none';
        this.handlers.onContinueGame();
      },
      this.continueSubEl
    );
    this.continueBtn.style.display = 'none';

    titleNav.append(
      this.continueBtn,
      this.createNavItem('NEW GAME', this.titleNavButtons, () => {
        this.subView = 'none';
        this.handlers.onNewGame();
      }),
      this.createNavItem('CONTROLS', this.titleNavButtons, () => {
        this.subView = 'controls';
        this.syncVisibility();
      }),
      this.createNavItem('SETTINGS', this.titleNavButtons, () => {
        this.subView = 'settings';
        this.syncVisibility();
      }),
      this.createNavItem('FIELD GUIDE', this.titleNavButtons, () => {
        this.handlers.onTitlePoseChange('guide');
        this.handlers.onOpenGuide();
      })
    );

    this.titleEl.append(this.emblem.el, this.gatePromptEl, titleNav);
    this.titleEl.addEventListener('pointerdown', () => {
      if (this.mode === 'title' && this.titleStage === 'gate' && !this.suppressKeys) {
        this.advanceFromColdOpen();
      }
    });

    // 2. Frameless Cinematic Pause Screen
    this.pauseEl = domEl('div', 'df-pause-screen');
    this.pauseEl.appendChild(domEl('div', 'df-film-grain'));
    const pauseStack = domEl('div', 'df-pause-stack');
    this.pauseZoneEl = domEl('div', 'df-screen-meta', 'ST. JUDE GENERAL — RECORDING SUSPENDED');
    const pauseNav = domEl('nav', 'df-nav-list');
    pauseNav.setAttribute('aria-label', 'Pause Menu');

    this.pauseMapMetaEl = domEl('span', 'df-nav-meta');
    this.pauseGuideMetaEl = domEl('span', 'df-nav-meta');
    this.pauseInvMetaEl = domEl('span', 'df-nav-meta');
    this.syncPauseShortcutLabels();

    pauseNav.append(
      this.createNavItem('RESUME', this.pauseNavButtons, () => this.handlers.onResume()),
      this.createNavItem('MAP', this.pauseNavButtons, () => this.handlers.onOpenMap(), this.pauseMapMetaEl),
      this.createNavItem('FIELD GUIDE', this.pauseNavButtons, () => this.handlers.onOpenGuide(), this.pauseGuideMetaEl),
      this.createNavItem('INVENTORY', this.pauseNavButtons, () => this.handlers.onOpenInventory(), this.pauseInvMetaEl),
      this.createNavItem('CONTROLS', this.pauseNavButtons, () => {
        this.subView = 'controls';
        this.syncVisibility();
      }),
      this.createNavItem('SETTINGS', this.pauseNavButtons, () => {
        this.subView = 'settings';
        this.syncVisibility();
      }),
      this.createNavItem('TITLE SCREEN', this.pauseNavButtons, () => this.handlers.onReturnToTitle())
    );
    this.hintEl = domEl('div', 'df-pause-hint');
    pauseStack.append(
      domEl('h2', 'df-screen-heading', 'PAUSED'),
      this.pauseZoneEl,
      pauseNav,
      this.hintEl
    );
    this.pauseEl.appendChild(pauseStack);

    // 3. Frameless Diegetic Analog Settings & Interactive Controls Remapping Sub-Screens
    this.settingsRefs = buildSettingsScreen(
      this.settings,
      (k, v) => this.updateSetting(k, v),
      () => {
        this.subView = 'none';
        this.syncVisibility();
      },
      () => this.handlers.onUiTick()
    );
    this.controlsPanel = new ControlsPanel({
      onReturn: () => {
        this.subView = 'none';
        this.syncVisibility();
      },
      onTick: () => this.handlers.onUiTick(),
    });

    // 4. Stark Cold-Static Death Screen (SIGNAL LOST)
    this.deathEl = domEl('div', 'df-death-screen');
    this.deathEl.appendChild(domEl('div', 'df-film-grain is-heavy'));
    const deathStack = domEl('div', 'df-death-stack');
    this.deathCauseEl = domEl('p', 'df-death-cause', 'Recording interrupted. Vital telemetry lost.');
    const deathNav = domEl('nav', 'df-nav-list');
    deathNav.append(
      this.createNavItem('RETRY CHECKPOINT', this.deathNavButtons, () =>
        this.handlers.onRetryCheckpoint()
      ),
      this.createNavItem('TITLE SCREEN', this.deathNavButtons, () => this.handlers.onReturnToTitle())
    );
    deathStack.append(
      domEl('div', 'df-death-kicker', 'CH 03 · TAPE SIGNAL INTERRUPTED'),
      domEl('h2', 'df-death-title', 'SIGNAL LOST'),
      this.deathCauseEl,
      deathNav
    );
    this.deathEl.appendChild(deathStack);

    // 5. Frameless Escape Summary Screen (SIGNAL ESCAPED)
    this.endingEl = domEl('div', 'df-ending-screen');
    this.endingEl.appendChild(domEl('div', 'df-film-grain'));
    const endingStack = domEl('div', 'df-ending-stack');
    this.endingStatsEl = domEl('div', 'df-ending-stats');
    const endingNav = domEl('nav', 'df-nav-list df-nav-row');
    endingNav.append(
      this.createNavItem('NEW GAME', this.endingNavButtons, () => this.handlers.onNewGame()),
      this.createNavItem('TITLE SCREEN', this.endingNavButtons, () => this.handlers.onReturnToTitle())
    );
    endingStack.append(
      domEl('div', 'df-ending-kicker', '104.7 MHz · CARRIER TERMINATED'),
      domEl('h2', 'df-ending-title', 'SIGNAL ESCAPED'),
      domEl(
        'p',
        'df-ending-sub',
        'You cleared the main shutter into the cold exterior mist. The instant your boots crossed the threshold, 104.7 MHz cut to dead static—the evacuation loop was never calling for rescue.'
      ),
      this.endingStatsEl,
      endingNav
    );
    this.endingEl.appendChild(endingStack);

    this.layerEl.append(
      this.titleEl,
      this.pauseEl,
      this.settingsRefs.rootEl,
      this.controlsPanel.rootEl,
      this.deathEl,
      this.endingEl
    );
    container.appendChild(this.layerEl);

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    window.addEventListener('keydown', this.onKeyDownBound);
    this.unsubKeybinds = keybinds.onChange(() => this.syncPauseShortcutLabels());

    this.syncControls();
    this.syncVisibility();
  }

  private syncPauseShortcutLabels(): void {
    this.pauseMapMetaEl.textContent = `[${keybinds.getLabel('toggleMap')}]`;
    this.pauseGuideMetaEl.textContent = `[${keybinds.getLabel('toggleGuide')}]`;
    this.pauseInvMetaEl.textContent = `[${keybinds.getLabel('toggleInventory')}]`;
  }

  public isSubViewOpen(): boolean {
    return this.subView !== 'none';
  }

  public isControlsCapturing(): boolean {
    return this.subView === 'controls' && this.controlsPanel.isCapturing();
  }

  private advanceFromColdOpen(): void {
    this.titleStage = 'commands';
    this.emblem.triggerPulse(1.25, true);
    this.handlers.onColdOpenAdvance();
    this.syncVisibility();
  }

  public update(dt: number): void {
    if (this.mode === 'title') {
      this.emblem.update(dt);
    }
  }

  public triggerEmblemPulse(strength = 1.0, withGlitch = false): void {
    this.emblem.triggerPulse(strength, withGlitch);
  }

  public notifyTitleDocumentClosed(): void {
    if (this.mode === 'title') {
      this.handlers.onTitlePoseChange(this.titleStage === 'gate' ? 'cold_open' : 'commands');
    }
  }

  public resetToColdOpen(): void {
    this.titleStage = 'gate';
    this.subView = 'none';
    this.syncVisibility();
  }

  public setSuppressKeys(suppressed: boolean): void {
    this.suppressKeys = suppressed;
    this.emblem.setDimmed(suppressed);
  }

  public setContinueInfo(zoneName: string | null): void {
    const hasSave = Boolean(zoneName);
    this.continueBtn.style.display = hasSave ? '' : 'none';
    this.continueSubEl.textContent = hasSave ? `${zoneName?.toUpperCase()}` : '';
  }

  public setPauseZone(zoneName: string): void {
    this.pauseZoneEl.textContent = `${zoneName.toUpperCase()} · RECORDING SUSPENDED`;
  }

  public setDeathCause(cause: string, checkpointZone = 'Zone 1 — Hospital Ward'): void {
    this.deathCauseEl.textContent = `${cause}. Tape rewound to ${checkpointZone}.`;
  }

  public showEscapeSummary(stats: EscapeStats): void {
    renderEscapeStats(this.endingStatsEl, stats);
    this.endingCardReady = true;
    this.syncVisibility();
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    if (mode !== 'title' && mode !== 'paused') this.subView = 'none';
    if (mode !== 'ending') this.endingCardReady = false;
    if (mode === 'playing') this.setResumeHint('');
    this.emblem.setVisible(mode === 'title');
    this.syncVisibility();
  }

  public setResumeHint(text: string): void {
    if (this.hintEl.textContent !== text) this.hintEl.textContent = text;
  }

  private getActiveNavList(): HTMLButtonElement[] | null {
    if (this.subView !== 'none') return null;
    if (this.mode === 'title') return this.titleStage === 'commands' ? this.titleNavButtons : null;
    if (this.mode === 'paused') return this.pauseNavButtons;
    if (this.mode === 'dead') return this.deathNavButtons;
    if (this.mode === 'ending' && this.endingCardReady) return this.endingNavButtons;
    return null;
  }

  private setFocusedButton(list: HTMLButtonElement[], target: HTMLButtonElement): void {
    for (const btn of list) btn.classList.toggle('is-focused', btn === target);
    this.activeFocusBtn = target;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.suppressKeys) return;

    if (this.subView === 'controls') {
      if (this.controlsPanel.isCapturing()) return;
      this.controlsPanel.handleKeyDown(e);
      return;
    }

    // Stage 1 Cold Open Gate: any intentional key advances into Stage 2
    if (this.mode === 'title' && this.titleStage === 'gate' && this.subView === 'none') {
      if (!IGNORED_GATE_KEYS.has(e.code)) {
        e.preventDefault();
        this.advanceFromColdOpen();
      }
      return;
    }

    if (e.code === 'Escape') {
      if (this.subView !== 'none') {
        e.preventDefault();
        this.handlers.onUiTick();
        this.subView = 'none';
        this.syncVisibility();
        return;
      }
      if (this.mode === 'title' && this.titleStage === 'commands') {
        e.preventDefault();
        this.handlers.onUiTick();
        this.titleStage = 'gate';
        this.syncVisibility();
        return;
      }
    }

    const list = this.getActiveNavList();
    if (!list) return;
    const visible = list.filter((b) => b.style.display !== 'none');
    if (visible.length === 0) return;

    if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      const idx = visible.indexOf(this.activeFocusBtn as HTMLButtonElement);
      const next = visible[(idx + 1 + visible.length) % visible.length];
      this.setFocusedButton(list, next);
      next.focus({ preventScroll: true });
      this.handlers.onUiTick();
    } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      const idx = visible.indexOf(this.activeFocusBtn as HTMLButtonElement);
      const prev = visible[idx <= 0 ? visible.length - 1 : idx - 1];
      this.setFocusedButton(list, prev);
      prev.focus({ preventScroll: true });
      this.handlers.onUiTick();
    } else if (e.code === 'Enter' || e.code === 'Space') {
      if (this.activeFocusBtn && visible.includes(this.activeFocusBtn)) {
        e.preventDefault();
        this.activeFocusBtn.click();
      }
    }
  }

  private updateSetting<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    this.settings = { ...this.settings, [key]: value };
    saveSettings(this.settings);
    this.handlers.onSettingsChange(this.settings);
  }

  private syncControls(): void {
    this.settingsRefs.sensTrack.setValue(this.settings.sensitivity);
    this.settingsRefs.volTrack.setValue(this.settings.masterVolume);
    this.settingsRefs.fovTrack.setValue(this.settings.fov);
    this.settingsRefs.renderChoice.setValue(this.settings.graphicsPreset);
  }

  private syncVisibility(): void {
    const canSub = this.mode === 'title' || this.mode === 'paused';
    const showSettings = canSub && this.subView === 'settings';
    const showControls = canSub && this.subView === 'controls';
    const showTitle = this.mode === 'title' && !showSettings && !showControls;
    const showPause = this.mode === 'paused' && !showSettings && !showControls;
    const showDeath = this.mode === 'dead';
    const showEnding = this.mode === 'ending' && this.endingCardReady;

    this.titleEl.classList.toggle('is-open', showTitle);
    this.titleEl.classList.toggle('is-gate', this.titleStage === 'gate');
    this.emblem.setSettled(this.titleStage === 'commands');
    this.gatePromptEl.classList.toggle('is-open', showTitle && this.titleStage === 'gate');
    this.commandStripEl.classList.toggle('is-open', showTitle && this.titleStage === 'commands');

    this.pauseEl.classList.toggle('is-open', showPause);
    this.settingsRefs.rootEl.classList.toggle('is-open', showSettings);
    this.settingsRefs.rootEl.classList.toggle('is-title-context', this.mode === 'title');
    this.controlsPanel.setOpen(showControls, this.mode === 'title');
    this.deathEl.classList.toggle('is-open', showDeath);
    this.endingEl.classList.toggle('is-open', showEnding);

    if (this.mode === 'title' && !this.suppressKeys) {
      if (showSettings) this.handlers.onTitlePoseChange('settings');
      else if (showControls) this.handlers.onTitlePoseChange('controls');
      else this.handlers.onTitlePoseChange(this.titleStage === 'gate' ? 'cold_open' : 'commands');
    }

    const list = this.getActiveNavList();
    if (list) {
      const visible = list.filter((b) => b.style.display !== 'none');
      if (visible.length > 0 && (!this.activeFocusBtn || !visible.includes(this.activeFocusBtn))) {
        this.setFocusedButton(list, visible[0]);
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    this.unsubKeybinds();
    this.controlsPanel.dispose();
    this.emblem.dispose();
    this.layerEl.remove();
  }
}
