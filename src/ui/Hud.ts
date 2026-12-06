import type {
  EventBus,
  HudStatePayload,
  InteractTargetPayload,
  LoreDocumentPayload,
} from '../core/EventBus';
import { keybinds } from '../core/Keybinds';
import { HudEventController } from './HudEventController';
import { HudGuidanceLayer } from './HudGuidanceLayer';
import { LoreSheet } from './LoreSheet';

const TAPE_FPS = 30;
const FEED_MAX_ITEMS = 2;

export class Hud {
  private readonly hudEl: HTMLDivElement;
  private readonly camStripEl: HTMLDivElement;
  private readonly timecodeEl: HTMLSpanElement;
  private readonly batteryEl: HTMLSpanElement;
  private readonly radioFreqEl: HTMLSpanElement;
  private readonly climaxBannerEl: HTMLDivElement;
  private readonly feedEl: HTMLDivElement;
  private readonly staminaWrapEl: HTMLDivElement;
  private readonly staminaFillEl: HTMLDivElement;
  private readonly reticleEl: HTMLDivElement;
  private readonly promptEl: HTMLDivElement;
  private readonly ammoEl: HTMLDivElement;
  private readonly hideHintEl: HTMLDivElement;
  private readonly zoneRevealEl: HTMLDivElement;
  private readonly zoneKickerEl: HTMLDivElement;
  private readonly zoneTitleEl: HTMLDivElement;
  private readonly damageVigEl: HTMLDivElement;
  private readonly vitalsEl: HTMLDivElement;
  private readonly grabWrapEl: HTMLDivElement;
  private readonly grabPrimaryEl: HTMLDivElement;
  private readonly grabSecondaryEl: HTMLDivElement;
  private readonly grabFillEl: HTMLDivElement;
  private readonly endingVeilEl: HTMLDivElement;

  private readonly loreSheet: LoreSheet;
  private readonly eventCtrl: HudEventController;
  private readonly guidance: HudGuidanceLayer;
  private readonly unsubs: Array<() => void> = [];
  private readonly timers: number[] = [];

  // Dirty-flag caches (zero unnecessary DOM writes per frame)
  private hudVisible = false;
  private stripVisible = false;
  private tapeElapsedSec = 0;
  private lastTotalFrames = -1;
  private lastBatteryText = '';
  private lastBattTone = '';
  private lastRadioText = '';
  private lastStaminaVisible = false;
  private lastStaminaExhausted = false;
  private lastStaminaScale = -1;
  private lastPromptKey = '';
  private lastAmmoKey = '';
  private lastClimaxKey = '';
  private lastHideKey = '';
  private lastHealth = 100;
  private lastMedkitsCount = 0;
  private lastGrabKey = '';
  private lastGrabScale = -1;
  private grabActive = false;
  private grabCanShove = false;

  private el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  constructor(
    container: HTMLElement,
    private readonly events: EventBus,
    onLoreClosed: () => void
  ) {
    this.hudEl = this.el('div', 'df-hud');

    // Contextual Camcorder Strip (hidden at opacity 0 during calm exploration)
    this.camStripEl = this.el('div', 'df-cam-strip');
    const tl = this.el('div', 'df-cam-tl');
    const recRow = this.el('div', 'df-rec-row');
    recRow.append(this.el('span', 'df-rec-dot'), this.el('span', undefined, 'REC'));
    this.timecodeEl = this.el('span', 'df-timecode', '00:00:00:00');
    tl.append(recRow, this.timecodeEl);

    const tr = this.el('div', 'df-cam-tr');
    this.batteryEl = this.el('span', 'df-battery-readout', 'LIGHT // 100%');
    this.radioFreqEl = this.el('span', 'df-radio-readout', '104.7 MHz');
    tr.append(this.batteryEl, this.radioFreqEl);
    this.camStripEl.append(tl, tr);

    this.climaxBannerEl = this.el('div', 'df-climax-banner', 'SHUTTER OVERRIDE  00:35');
    this.damageVigEl = this.el('div', 'df-damage-vignette');
    this.vitalsEl = this.el('div', 'df-vitals-whisper');

    this.zoneRevealEl = this.el('div', 'df-zone-reveal');
    this.zoneKickerEl = this.el('div', 'df-zone-reveal-kicker');
    this.zoneTitleEl = this.el('div', 'df-zone-reveal-title');
    this.zoneRevealEl.append(this.zoneKickerEl, this.zoneTitleEl);

    this.feedEl = this.el('div', 'df-feed');
    this.staminaWrapEl = this.el('div', 'df-stamina-wrap');
    this.staminaFillEl = this.el('div', 'df-stamina-fill');
    this.staminaWrapEl.appendChild(this.staminaFillEl);

    this.reticleEl = this.el('div', 'df-reticle-anchor');
    this.promptEl = this.el('div', 'df-prompt-text');
    this.reticleEl.append(this.el('div', 'df-reticle-dot'), this.promptEl);

    this.ammoEl = this.el('div', 'df-cam-br-ammo', '9MM // 06');
    this.hideHintEl = this.el(
      'div',
      'df-hide-hint',
      `[${keybinds.getLabel('holdBreath')}] HOLD BREATH  ·  [${keybinds.getLabel('interact')}] EXIT`
    );

    // Phase 11: Frameless trembling grab struggle prompt + raw 2px crimson hairline tension bar
    this.grabWrapEl = this.el('div', 'df-grab-wrap');
    this.grabPrimaryEl = this.el('div', 'df-grab-primary');
    this.grabSecondaryEl = this.el('div', 'df-grab-secondary');
    const grabTrack = this.el('div', 'df-grab-track');
    this.grabFillEl = this.el('div', 'df-grab-fill');
    grabTrack.appendChild(this.grabFillEl);
    this.grabWrapEl.append(this.grabPrimaryEl, this.grabSecondaryEl, grabTrack);

    this.endingVeilEl = this.el('div', 'df-ending-veil');

    this.hudEl.append(
      this.damageVigEl,
      this.camStripEl,
      this.climaxBannerEl,
      this.vitalsEl,
      this.zoneRevealEl,
      this.feedEl,
      this.staminaWrapEl,
      this.reticleEl,
      this.ammoEl,
      this.hideHintEl,
      this.grabWrapEl
    );
    container.append(this.hudEl, this.endingVeilEl);
    this.loreSheet = new LoreSheet(container, events, onLoreClosed);
    this.guidance = new HudGuidanceLayer(this.hudEl, events);

    this.eventCtrl = new HudEventController({
      onStripVisible: (visible) => {
        this.stripVisible = visible;
        this.camStripEl.classList.toggle('is-revealed', visible);
        if (visible) this.writeTimecode(true);
      },
      onZoneBanner: (visible, kicker, title) => {
        this.zoneKickerEl.textContent = kicker;
        this.zoneTitleEl.textContent = title;
        this.zoneRevealEl.classList.toggle('is-revealed', visible);
      },
      onVitalsWhisper: (visible, text, isDamage) => {
        this.vitalsEl.textContent = text;
        this.vitalsEl.classList.toggle('is-damage', isDamage);
        this.vitalsEl.classList.toggle('is-revealed', visible);
      },
      onDamageVignette: (visible) => {
        this.damageVigEl.classList.toggle('is-revealed', visible);
      },
    });

    this.unsubs.push(
      this.events.on('HUD_STATE', (state) => this.applyHudState(state)),
      this.events.on('INTERACT_TARGET', (target) => this.applyInteractTarget(target)),
      this.events.on('NOTIFICATION', (n) => this.pushFeed(n.message, n.tone)),
      this.events.on('ZONE_ENTERED', ({ zoneName }) => this.eventCtrl.triggerZoneReveal(zoneName)),
      this.events.on('FLASHLIGHT_TOGGLED', () => this.eventCtrl.triggerStrip(3.5)),
      this.events.on('VHS_INTERFERENCE', ({ strength }) => {
        if (strength > 0.25) this.eventCtrl.triggerStrip(3.5);
      }),
      this.events.on('PLAYER_DAMAGED', ({ health }) =>
        this.eventCtrl.triggerDamage(
          health,
          this.lastMedkitsCount > 0 ? keybinds.getLabel('useBandage') : undefined
        )
      ),
      this.events.on('ITEM_COLLECTED', () => this.eventCtrl.triggerStrip(3.2)),
      this.events.on('RADIO_PICKED_UP', () => this.eventCtrl.triggerStrip(3.5)),
      this.events.on('GRAB_STATE', (g) => this.applyGrabState(g.active, g.progress, g.timeLeftNorm, g.canShove)),
      keybinds.onChange(() => {
        this.lastHideKey = '';
        this.lastBatteryText = '';
        this.lastPromptKey = '';
        this.lastGrabKey = '';
        if (this.grabActive) {
          this.refreshGrabLabels(this.grabCanShove);
        }
      })
    );
  }

  public getRootElement(): HTMLDivElement {
    return this.hudEl;
  }

  public setVisible(visible: boolean): void {
    if (this.hudVisible === visible) return;
    this.hudVisible = visible;
    this.hudEl.classList.toggle('is-visible', visible);
    if (!visible) {
      this.applyInteractTarget(null);
      this.applyGrabState(false, 0, 0, false);
      this.eventCtrl.reset();
      this.guidance.reset();
    }
  }

  public revealZone(zoneName: string): void {
    this.eventCtrl.triggerZoneReveal(zoneName);
  }

  public setEndingFade(alpha01: number): void {
    this.endingVeilEl.style.opacity = Math.max(0, Math.min(1, alpha01)).toFixed(3);
  }

  public resetTapeTimer(elapsedSec = 0): void {
    this.tapeElapsedSec = elapsedSec;
    this.lastTotalFrames = -1;
    this.lastHealth = 100;
    this.eventCtrl.reset();
    this.guidance.reset();
  }

  public update(dt: number, isRecording: boolean): void {
    if (!isRecording) return;
    this.tapeElapsedSec += dt;
    this.eventCtrl.update(dt);
    this.guidance.update(dt);
    if (this.stripVisible) this.writeTimecode(false);
  }

  private writeTimecode(force: boolean): void {
    const totalFrames = Math.floor(this.tapeElapsedSec * TAPE_FPS);
    if (!force && totalFrames === this.lastTotalFrames) return;
    this.lastTotalFrames = totalFrames;

    const frames = totalFrames % TAPE_FPS;
    const totalSec = Math.floor(totalFrames / TAPE_FPS);
    const secs = totalSec % 60;
    const mins = Math.floor(totalSec / 60) % 60;
    const hrs = Math.floor(totalSec / 3600) % 100;
    this.timecodeEl.textContent =
      `${hrs < 10 ? '0' : ''}${hrs}:${mins < 10 ? '0' : ''}${mins}:` +
      `${secs < 10 ? '0' : ''}${secs}:${frames < 10 ? '0' : ''}${frames}`;
  }

  public openLore(doc: LoreDocumentPayload): void {
    this.loreSheet.open(doc);
    this.applyInteractTarget(null);
  }

  public closeLore(): void {
    this.loreSheet.close();
  }

  public isLoreOpen(): boolean {
    return this.loreSheet.isOpen();
  }

  private applyHudState(state: HudStatePayload): void {
    if (typeof state.health === 'number') {
      if (state.health > this.lastHealth + 2) this.eventCtrl.triggerHeal(state.health);
      this.lastHealth = state.health;
    }
    if (typeof state.medkitsCount === 'number') {
      this.lastMedkitsCount = state.medkitsCount;
    }

    const hasLight = state.hasFlashlight ?? true;
    const pct = Math.max(0, Math.round(state.battery));
    const hasSpareBatt = (state.batteriesCount ?? 0) > 0;
    const battReloadHint = hasLight && pct < 25 && hasSpareBatt ? `  [${keybinds.getLabel('useBattery')}]` : '';
    const battText = !hasLight
      ? 'LIGHT // NONE'
      : state.flashlightOn
        ? `LIGHT // ${pct}%${battReloadHint}`
        : `LIGHT // OFF (${pct}%)${battReloadHint}`;
    if (battText !== this.lastBatteryText) {
      this.lastBatteryText = battText;
      this.batteryEl.textContent = battText;
    }

    const battTone = !hasLight ? 'dim' : pct < 10 ? 'crit' : pct < 25 ? 'amber' : state.flashlightOn ? 'on' : 'dim';
    if (battTone !== this.lastBattTone) {
      this.lastBattTone = battTone;
      this.batteryEl.classList.toggle('is-amber', battTone === 'amber');
      this.batteryEl.classList.toggle('is-crit', battTone === 'crit');
      this.batteryEl.classList.toggle('is-dim', battTone === 'dim');
    }
    this.eventCtrl.checkLowBattery(state.battery, state.flashlightOn, hasLight);

    const radioText = `${state.radioFrequency}  ${'|'.repeat(Math.max(1, Math.min(4, state.signalStrength)))}`;
    if (radioText !== this.lastRadioText) {
      this.lastRadioText = radioText;
      this.radioFreqEl.textContent = radioText;
    }

    const climaxSec = state.climaxRemainingSec ?? 0;
    const showClimax = climaxSec > 0.05;
    const ceilSec = Math.ceil(climaxSec);
    const climaxKey = `${showClimax ? 1 : 0}|${ceilSec}`;
    if (climaxKey !== this.lastClimaxKey) {
      this.lastClimaxKey = climaxKey;
      this.climaxBannerEl.classList.toggle('is-visible', showClimax);
      if (showClimax) {
        this.climaxBannerEl.textContent = `SHUTTER OVERRIDE  00:${ceilSec < 10 ? '0' : ''}${ceilSec}`;
      }
    }

    const showStamina = state.stamina < 85 || state.isExhausted;
    if (showStamina !== this.lastStaminaVisible) {
      this.lastStaminaVisible = showStamina;
      this.staminaWrapEl.classList.toggle('is-visible', showStamina);
    }
    if (state.isExhausted !== this.lastStaminaExhausted) {
      this.lastStaminaExhausted = state.isExhausted;
      this.staminaWrapEl.classList.toggle('is-exhausted', state.isExhausted);
    }
    const roundedScale = Math.round(Math.max(0, Math.min(100, state.stamina)) * 2) / 200;
    if (roundedScale !== this.lastStaminaScale) {
      this.lastStaminaScale = roundedScale;
      this.staminaFillEl.style.transform = `scaleX(${roundedScale})`;
    }

    const showAmmo = Boolean(state.hasPistol && state.pistolEquipped && !state.isHidden);
    const ammoVal = state.pistolAmmo ?? 0;
    const ammoKey = `${showAmmo ? 1 : 0}|${ammoVal}`;
    if (ammoKey !== this.lastAmmoKey) {
      this.lastAmmoKey = ammoKey;
      this.ammoEl.classList.toggle('is-visible', showAmmo);
      this.ammoEl.textContent = `9MM // ${ammoVal < 10 ? '0' : ''}${ammoVal}`;
    }

    const isHidden = Boolean(state.isHidden);
    const holding = Boolean(state.holdingBreath);
    const hideKey = `${isHidden ? 1 : 0}|${holding ? 1 : 0}`;
    if (hideKey !== this.lastHideKey) {
      this.lastHideKey = hideKey;
      this.hideHintEl.classList.toggle('is-visible', isHidden);
      this.hideHintEl.classList.toggle('is-holding', holding);
      const exitKey = keybinds.getLabel('interact');
      const breathKey = keybinds.getLabel('holdBreath');
      this.hideHintEl.textContent = holding
        ? `HOLDING BREATH  ·  [${exitKey}] EXIT`
        : `[${breathKey}] HOLD BREATH  ·  [${exitKey}] EXIT`;
    }
  }

  private applyInteractTarget(target: InteractTargetPayload | null): void {
    const key = target ? `${target.actionText}|${target.locked ? 1 : 0}` : '';
    if (key === this.lastPromptKey) return;
    this.lastPromptKey = key;

    if (!target) {
      this.reticleEl.classList.remove('has-target');
      return;
    }
    this.promptEl.textContent = target.actionText;
    this.promptEl.classList.toggle('is-locked', Boolean(target.locked));
    this.reticleEl.classList.add('has-target');
  }

  private refreshGrabLabels(canShove: boolean): void {
    const shoveKey = keybinds.getLabel('shove');
    const interactKey = keybinds.getLabel('interact');
    if (canShove) {
      this.grabPrimaryEl.textContent = `[${shoveKey}] SHOVE FREE`;
      this.grabSecondaryEl.textContent = `OR TAP [${interactKey}] TO BREAK FREE`;
    } else {
      this.grabPrimaryEl.textContent = `TAP [${interactKey}] TO BREAK FREE`;
      this.grabSecondaryEl.textContent = '';
    }
  }

  private applyGrabState(active: boolean, progress: number, timeLeftNorm: number, canShove: boolean): void {
    this.grabActive = active;
    this.grabCanShove = canShove;
    const key = `${active ? 1 : 0}|${canShove ? 1 : 0}`;
    if (key !== this.lastGrabKey) {
      this.lastGrabKey = key;
      this.grabWrapEl.classList.toggle('is-active', active);
      this.reticleEl.classList.toggle('is-suppressed', active);
      if (active) this.refreshGrabLabels(canShove);
    }
    if (!active) return;

    const fillVal = Math.max(0.04, Math.min(1, progress > 0.01 ? progress : timeLeftNorm));
    const rounded = Math.round(fillVal * 100) / 100;
    if (rounded !== this.lastGrabScale) {
      this.lastGrabScale = rounded;
      this.grabFillEl.style.transform = `scaleX(${rounded})`;
    }
  }

  private pushFeed(message: string, tone: 'info' | 'warning' | 'success'): void {
    const item = document.createElement('div');
    item.className = `df-feed-item${tone !== 'info' ? ` is-${tone}` : ''}`;
    item.textContent = message;
    this.feedEl.appendChild(item);

    while (this.feedEl.children.length > FEED_MAX_ITEMS) {
      this.feedEl.firstElementChild?.remove();
    }

    const removeTimer = (id: number) => {
      const idx = this.timers.indexOf(id);
      if (idx !== -1) this.timers.splice(idx, 1);
    };

    const fadeId = window.setTimeout(() => {
      removeTimer(fadeId);
      item.classList.add('is-leaving');
      const rmId = window.setTimeout(() => {
        removeTimer(rmId);
        item.remove();
      }, 420);
      this.timers.push(rmId);
    }, 3000);
    this.timers.push(fadeId);
  }

  public dispose(): void {
    for (const unsub of this.unsubs) unsub();
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.length = 0;
    this.guidance.dispose();
    this.loreSheet.dispose();
    this.hudEl.remove();
    this.endingVeilEl.remove();
  }
}
