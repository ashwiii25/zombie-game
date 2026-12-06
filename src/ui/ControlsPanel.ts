import {
  KEYBIND_GROUPS,
  keybinds,
  mouseButtonToCode,
  type GameAction,
} from '../core/Keybinds';
import { domEl } from './MenuScreens';

export interface ControlsPanelHandlers {
  onReturn: () => void;
  onTick: () => void;
}

export class ControlsPanel {
  public readonly rootEl: HTMLDivElement;

  private readonly statusEl: HTMLDivElement;
  private readonly rowButtons: HTMLButtonElement[] = [];
  private readonly actionToRow = new Map<GameAction, HTMLButtonElement>();
  private readonly actionToKeyEl = new Map<GameAction, HTMLSpanElement>();
  private readonly backBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly resetLabelEl: HTMLSpanElement;
  private readonly resetMetaEl: HTMLSpanElement;

  private openState = false;
  private capturingAction: GameAction | null = null;
  private activeFocusBtn: HTMLButtonElement | null = null;
  private confirmResetArmed = false;
  private confirmResetTimer: number | null = null;
  private statusTimer: number | null = null;
  private captureArmTimer: number | null = null;

  private readonly unsubKeybinds: () => void;
  private readonly onCaptureKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onCaptureMouseDownBound: (e: MouseEvent) => void;
  private readonly onCaptureContextMenuBound: (e: MouseEvent) => void;

  constructor(private readonly handlers: ControlsPanelHandlers) {
    this.rootEl = domEl('div', 'df-controls-screen');
    this.rootEl.appendChild(domEl('div', 'df-film-grain'));

    const stack = domEl('div', 'df-controls-stack');
    const header = domEl('div', 'df-controls-header');
    header.append(
      domEl('h2', 'df-screen-heading', 'CONTROLS'),
      domEl('div', 'df-screen-meta', 'FIELD RECORDER INPUT MAP · SELECT ANY ROW TO REBIND')
    );

    this.statusEl = domEl('div', 'df-controls-status', '');

    const scroll = domEl('div', 'df-controls-scroll');
    for (let gIdx = 0; gIdx < KEYBIND_GROUPS.length; gIdx++) {
      const group = KEYBIND_GROUPS[gIdx];
      const section = domEl('div', 'df-controls-group');
      section.appendChild(domEl('div', 'df-controls-group-title', group.title));

      for (let aIdx = 0; aIdx < group.actions.length; aIdx++) {
        const meta = group.actions[aIdx];
        const row = domEl('button', 'df-controls-row');
        row.type = 'button';
        row.dataset.action = meta.action;

        const nameEl = domEl('span', 'df-controls-val', meta.label);
        const keyEl = domEl('span', 'df-controls-key', keybinds.getLabel(meta.action));
        row.append(nameEl, keyEl);

        row.addEventListener('pointerenter', () => {
          if (this.capturingAction !== null) return;
          if (this.activeFocusBtn !== row) {
            this.setFocusedButton(row);
            this.handlers.onTick();
          }
        });
        row.addEventListener('focus', () => {
          if (this.capturingAction === null) {
            this.setFocusedButton(row);
          }
        });
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.capturingAction !== null) return;
          this.beginCapture(meta.action);
        });

        this.rowButtons.push(row);
        this.actionToRow.set(meta.action, row);
        this.actionToKeyEl.set(meta.action, keyEl);
        section.appendChild(row);
      }

      scroll.appendChild(section);
    }

    const footer = domEl('div', 'df-controls-footer');

    this.backBtn = domEl('button', 'df-nav-item df-controls-footer-btn');
    this.backBtn.type = 'button';
    this.backBtn.append(
      domEl('span', 'df-nav-label', 'BACK'),
      domEl('span', 'df-nav-meta', 'ESC')
    );
    this.backBtn.addEventListener('pointerenter', () => {
      if (this.capturingAction !== null) return;
      if (this.activeFocusBtn !== this.backBtn) {
        this.setFocusedButton(this.backBtn);
        this.handlers.onTick();
      }
    });
    this.backBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.capturingAction !== null) return;
      this.handlers.onTick();
      this.handlers.onReturn();
    });

    this.resetBtn = domEl('button', 'df-nav-item df-controls-footer-btn df-controls-reset');
    this.resetBtn.type = 'button';
    this.resetLabelEl = domEl('span', 'df-nav-label', 'RESET TO DEFAULTS');
    this.resetMetaEl = domEl('span', 'df-nav-meta', '');
    this.resetBtn.append(this.resetLabelEl, this.resetMetaEl);
    this.resetBtn.addEventListener('pointerenter', () => {
      if (this.capturingAction !== null) return;
      if (this.activeFocusBtn !== this.resetBtn) {
        this.setFocusedButton(this.resetBtn);
        this.handlers.onTick();
      }
    });
    this.resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.capturingAction !== null) return;
      this.handleResetClick();
    });

    footer.append(this.backBtn, this.resetBtn);
    stack.append(header, this.statusEl, scroll, footer);
    this.rootEl.appendChild(stack);

    this.onCaptureKeyDownBound = this.handleCaptureKeyDown.bind(this);
    this.onCaptureMouseDownBound = this.handleCaptureMouseDown.bind(this);
    this.onCaptureContextMenuBound = this.handleCaptureContextMenu.bind(this);

    this.unsubKeybinds = keybinds.onChange(() => this.refreshAllLabels());
  }

  public isCapturing(): boolean {
    return this.capturingAction !== null;
  }

  public setOpen(open: boolean, isTitleContext: boolean): void {
    this.openState = open;
    this.rootEl.classList.toggle('is-open', open);
    this.rootEl.classList.toggle('is-title-context', isTitleContext);

    if (open) {
      this.cancelCapture(false);
      this.disarmResetConfirm();
      this.refreshAllLabels();
      if (this.rowButtons.length > 0) {
        this.setFocusedButton(this.rowButtons[0]);
      }
    } else {
      this.cancelCapture(false);
      this.disarmResetConfirm();
      this.clearStatus();
    }
  }

  /** Handles keyboard navigation when Controls is open and NOT capturing. */
  public handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.openState) return false;
    if (this.capturingAction !== null) return true;

    if (e.code === 'Escape') {
      e.preventDefault();
      this.handlers.onTick();
      this.handlers.onReturn();
      return true;
    }

    const navList = this.getNavOrder();
    if (navList.length === 0) return false;

    if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      e.preventDefault();
      const idx = this.activeFocusBtn ? navList.indexOf(this.activeFocusBtn) : -1;
      const next = navList[(idx + 1 + navList.length) % navList.length];
      this.setFocusedButton(next);
      next.scrollIntoView({ block: 'nearest' });
      this.handlers.onTick();
      return true;
    }

    if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      const idx = this.activeFocusBtn ? navList.indexOf(this.activeFocusBtn) : 0;
      const prev = navList[idx <= 0 ? navList.length - 1 : idx - 1];
      this.setFocusedButton(prev);
      prev.scrollIntoView({ block: 'nearest' });
      this.handlers.onTick();
      return true;
    }

    if (e.code === 'Enter' || e.code === 'Space') {
      if (this.activeFocusBtn && navList.includes(this.activeFocusBtn)) {
        e.preventDefault();
        this.activeFocusBtn.click();
        return true;
      }
    }

    return false;
  }

  private getNavOrder(): HTMLButtonElement[] {
    return [...this.rowButtons, this.backBtn, this.resetBtn];
  }

  private setFocusedButton(target: HTMLButtonElement): void {
    const all = this.getNavOrder();
    for (let i = 0; i < all.length; i++) {
      all[i].classList.toggle('is-focused', all[i] === target);
    }
    this.activeFocusBtn = target;
  }

  private refreshAllLabels(): void {
    for (const [action, keyEl] of this.actionToKeyEl) {
      if (this.capturingAction === action) {
        keyEl.textContent = '[ PRESS KEY OR MOUSE... ]';
      } else {
        keyEl.textContent = keybinds.getLabel(action);
      }
    }
  }

  private beginCapture(action: GameAction): void {
    this.disarmResetConfirm();
    this.cancelCapture(false);
    this.capturingAction = action;
    this.handlers.onTick();

    const row = this.actionToRow.get(action);
    const keyEl = this.actionToKeyEl.get(action);
    if (row) {
      this.setFocusedButton(row);
      row.classList.add('is-capturing');
    }
    if (keyEl) {
      keyEl.textContent = '[ PRESS KEY OR MOUSE... ]';
    }
    this.showStatus(`REBINDING ${keybinds.getActionName(action)} · ESC TO CANCEL`, 'capture', 0);

    // Arm listeners on next microtask/frame tick so the triggering click/Enter cannot double-trigger
    this.captureArmTimer = window.setTimeout(() => {
      this.captureArmTimer = null;
      if (this.capturingAction !== action) return;
      window.addEventListener('keydown', this.onCaptureKeyDownBound, true);
      window.addEventListener('mousedown', this.onCaptureMouseDownBound, true);
      window.addEventListener('contextmenu', this.onCaptureContextMenuBound, true);
    }, 0);
  }

  private cancelCapture(showNote: boolean): void {
    if (this.captureArmTimer !== null) {
      window.clearTimeout(this.captureArmTimer);
      this.captureArmTimer = null;
    }
    window.removeEventListener('keydown', this.onCaptureKeyDownBound, true);
    window.removeEventListener('mousedown', this.onCaptureMouseDownBound, true);
    window.removeEventListener('contextmenu', this.onCaptureContextMenuBound, true);

    if (this.capturingAction !== null) {
      const prevAction = this.capturingAction;
      this.capturingAction = null;
      const row = this.actionToRow.get(prevAction);
      const keyEl = this.actionToKeyEl.get(prevAction);
      if (row) row.classList.remove('is-capturing');
      if (keyEl) keyEl.textContent = keybinds.getLabel(prevAction);
      if (showNote) {
        this.showStatus('REBIND CANCELLED', 'muted', 1600);
      }
    }
  }

  private applyCapturedCode(code: string): void {
    const action = this.capturingAction;
    if (!action) return;

    const result = keybinds.setBind(action, code);
    if (result.blocked) {
      this.handlers.onTick();
      this.showStatus('RESERVED SYSTEM KEY · PRESS ANOTHER OR ESC', 'warn', 0);
      return;
    }

    this.cancelCapture(false);
    this.handlers.onTick();

    if (result.swappedWith) {
      this.showStatus(
        `SWAPPED WITH ${keybinds.getActionName(result.swappedWith)}`,
        'swap',
        2400
      );
    } else if (result.changed) {
      this.showStatus(
        `${keybinds.getActionName(action)} → ${keybinds.getLabel(action)}`,
        'ok',
        1800
      );
    } else {
      this.clearStatus();
    }
  }

  private handleCaptureKeyDown(e: KeyboardEvent): void {
    if (this.capturingAction === null) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.repeat) return;

    if (e.code === 'Escape') {
      this.handlers.onTick();
      this.cancelCapture(true);
      return;
    }

    this.applyCapturedCode(e.code);
  }

  private handleCaptureMouseDown(e: MouseEvent): void {
    if (this.capturingAction === null) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const code = mouseButtonToCode(e.button);
    if (!code) return;
    this.applyCapturedCode(code);
  }

  private handleCaptureContextMenu(e: MouseEvent): void {
    if (this.capturingAction === null) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  private handleResetClick(): void {
    this.handlers.onTick();
    if (!this.confirmResetArmed) {
      this.confirmResetArmed = true;
      this.resetBtn.classList.add('is-armed');
      this.resetLabelEl.textContent = 'CONFIRM RESET?';
      this.resetMetaEl.textContent = 'SELECT AGAIN';
      this.confirmResetTimer = window.setTimeout(() => {
        this.disarmResetConfirm();
      }, 3600);
      return;
    }

    this.disarmResetConfirm();
    keybinds.resetDefaults();
    this.refreshAllLabels();
    this.showStatus('ALL KEYBINDS RESTORED TO DEFAULTS', 'ok', 2200);
  }

  private disarmResetConfirm(): void {
    if (this.confirmResetTimer !== null) {
      window.clearTimeout(this.confirmResetTimer);
      this.confirmResetTimer = null;
    }
    this.confirmResetArmed = false;
    this.resetBtn.classList.remove('is-armed');
    this.resetLabelEl.textContent = 'RESET TO DEFAULTS';
    this.resetMetaEl.textContent = '';
  }

  private showStatus(
    text: string,
    tone: 'ok' | 'swap' | 'warn' | 'capture' | 'muted',
    durationMs: number
  ): void {
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.statusEl.textContent = text;
    this.statusEl.dataset.tone = tone;
    this.statusEl.classList.toggle('is-visible', text.length > 0);
    if (durationMs > 0) {
      this.statusTimer = window.setTimeout(() => {
        this.clearStatus();
      }, durationMs);
    }
  }

  private clearStatus(): void {
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.statusEl.textContent = '';
    this.statusEl.classList.remove('is-visible');
  }

  public dispose(): void {
    this.cancelCapture(false);
    this.disarmResetConfirm();
    this.clearStatus();
    this.unsubKeybinds();
    this.rootEl.remove();
  }
}
