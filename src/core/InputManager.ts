import {
  ALL_ACTIONS,
  keybinds,
  mouseButtonToCode,
  type GameAction,
  type KeybindManager,
} from './Keybinds';

const MAX_MOUSE_DELTA = 120;

const BROWSER_CONFLICT_CODES: ReadonlySet<string> = new Set([
  'Space',
  'Tab',
  'AltLeft',
  'AltRight',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyF',
  'Slash',
  'Quote',
  'Backspace',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F10',
]);

export class InputManager {
  private readonly downCodes = new Set<string>();
  private readonly justPressedCodes = new Set<string>();
  private readonly actionToCode = new Map<GameAction, string>();
  private readonly preventDefaultCodes = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private sensitivity = 0.0021;
  private pointerLocked = false;
  private lockChangeCallbacks: Array<(locked: boolean) => void> = [];
  private readonly unsubKeybinds: () => void;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onPointerLockChangeBound: () => void;

  constructor(private readonly registry: KeybindManager = keybinds) {
    this.rebuildLookupTables();
    this.unsubKeybinds = this.registry.onChange(() => this.rebuildLookupTables());

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onContextMenuBound = this.handleContextMenu.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);
    this.onPointerLockChangeBound = this.handlePointerLockChange.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    window.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('contextmenu', this.onContextMenuBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
  }

  private rebuildLookupTables(): void {
    this.actionToCode.clear();
    this.preventDefaultCodes.clear();

    // Always block core scroll/focus keys while pointer-locked
    this.preventDefaultCodes.add('Space');
    this.preventDefaultCodes.add('Tab');
    this.preventDefaultCodes.add('ArrowUp');
    this.preventDefaultCodes.add('ArrowDown');
    this.preventDefaultCodes.add('ArrowLeft');
    this.preventDefaultCodes.add('ArrowRight');

    for (let i = 0; i < ALL_ACTIONS.length; i++) {
      const action = ALL_ACTIONS[i];
      const code = this.registry.getCode(action);
      this.actionToCode.set(action, code);
      if (BROWSER_CONFLICT_CODES.has(code)) {
        this.preventDefaultCodes.add(code);
      }
    }
  }

  public get isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public getSensitivity(): number {
    return this.sensitivity;
  }

  public setSensitivity(value: number): void {
    this.sensitivity = Math.max(0.0003, Math.min(0.008, value));
  }

  public onPointerLockChange(cb: (locked: boolean) => void): () => void {
    this.lockChangeCallbacks.push(cb);
    return () => {
      const idx = this.lockChangeCallbacks.indexOf(cb);
      if (idx !== -1) this.lockChangeCallbacks.splice(idx, 1);
    };
  }

  /** O(1), zero-allocation check whether the key/button bound to an action is currently held. */
  public isActionDown(action: GameAction): boolean {
    const code = this.actionToCode.get(action);
    return code !== undefined && this.downCodes.has(code);
  }

  /** O(1), zero-allocation edge-triggered press check for an action (consumes the press). */
  public wasActionPressed(action: GameAction): boolean {
    const code = this.actionToCode.get(action);
    if (code !== undefined && this.justPressedCodes.has(code)) {
      this.justPressedCodes.delete(code);
      return true;
    }
    return false;
  }

  /** Returns true if a specific code is held AND not bound to any other explicit action. */
  public isUnboundAliasDown(code: string): boolean {
    return !this.registry.isCodeBound(code) && this.downCodes.has(code);
  }

  /** Consumes an edge-triggered press for an unbound convenience alias key. */
  public consumeUnboundAliasPress(code: string): boolean {
    if (this.registry.isCodeBound(code)) return false;
    if (this.justPressedCodes.has(code)) {
      this.justPressedCodes.delete(code);
      return true;
    }
    return false;
  }

  public isKeyDown(code: string): boolean {
    return this.downCodes.has(code);
  }

  public consumeKeyPress(code: string): boolean {
    if (this.justPressedCodes.has(code)) {
      this.justPressedCodes.delete(code);
      return true;
    }
    return false;
  }

  public consumeMouseButton(button: number): boolean {
    const code = mouseButtonToCode(button);
    if (!code) return false;
    if (this.justPressedCodes.has(code)) {
      this.justPressedCodes.delete(code);
      return true;
    }
    return false;
  }

  public consumeMouseDelta(out: { x: number; y: number }): void {
    out.x = this.mouseDX * this.sensitivity;
    out.y = this.mouseDY * this.sensitivity;
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  public clearTransient(): void {
    this.justPressedCodes.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (
      this.pointerLocked &&
      (this.preventDefaultCodes.has(e.code) || (e.code === 'KeyC' && e.ctrlKey))
    ) {
      e.preventDefault();
    }

    if (!e.repeat && !this.downCodes.has(e.code)) {
      this.justPressedCodes.add(e.code);
    }
    this.downCodes.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.downCodes.delete(e.code);
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.pointerLocked) return;
    // Clamp extreme pointer-lock spike deltas (> 120px) to prevent camera snaps
    const dx = e.movementX;
    const dy = e.movementY;
    if (Math.abs(dx) > MAX_MOUSE_DELTA || Math.abs(dy) > MAX_MOUSE_DELTA) {
      return;
    }
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  private handleMouseDown(e: MouseEvent): void {
    if (!this.pointerLocked) return;
    const code = mouseButtonToCode(e.button);
    if (!code) return;
    if (e.button === 1 || e.button === 2 || e.button === 3 || e.button === 4) {
      e.preventDefault();
    }
    if (!this.downCodes.has(code)) {
      this.justPressedCodes.add(code);
    }
    this.downCodes.add(code);
  }

  private handleMouseUp(e: MouseEvent): void {
    const code = mouseButtonToCode(e.button);
    if (code) {
      this.downCodes.delete(code);
    }
  }

  private handleContextMenu(e: MouseEvent): void {
    if (this.pointerLocked) {
      e.preventDefault();
    }
  }

  private handleBlur(): void {
    this.downCodes.clear();
    this.justPressedCodes.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  private handlePointerLockChange(): void {
    this.pointerLocked = document.pointerLockElement !== null;
    if (!this.pointerLocked) {
      this.downCodes.clear();
      this.justPressedCodes.clear();
      this.mouseDX = 0;
      this.mouseDY = 0;
    }
    for (let i = 0; i < this.lockChangeCallbacks.length; i++) {
      this.lockChangeCallbacks[i](this.pointerLocked);
    }
  }

  public dispose(): void {
    this.unsubKeybinds();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    window.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('contextmenu', this.onContextMenuBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    this.lockChangeCallbacks.length = 0;
    this.downCodes.clear();
    this.justPressedCodes.clear();
    this.actionToCode.clear();
    this.preventDefaultCodes.clear();
  }
}
