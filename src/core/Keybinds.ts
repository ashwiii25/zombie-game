export type GameAction =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'sprint'
  | 'crouch'
  | 'holdBreath'
  | 'interact'
  | 'flashlight'
  | 'useBattery'
  | 'useBandage'
  | 'fire'
  | 'shove'
  | 'equipPistol'
  | 'holsterPistol'
  | 'toggleMap'
  | 'toggleGuide'
  | 'toggleInventory'
  | 'recallObjective';

export type KeybindGroupId = 'MOVEMENT' | 'SURVIVAL' | 'COMBAT' | 'ARCHIVE';

export interface KeybindActionMeta {
  action: GameAction;
  label: string;
  group: KeybindGroupId;
}

export interface KeybindGroupSpec {
  id: KeybindGroupId;
  title: string;
  actions: readonly KeybindActionMeta[];
}

export interface SetBindResult {
  ok: boolean;
  changed: boolean;
  swappedWith?: GameAction;
  blocked?: boolean;
}

const STORAGE_KEY = 'df_keybinds_v1';

export const DEFAULT_KEYBINDS: Readonly<Record<GameAction, string>> = {
  moveForward: 'KeyW',
  moveBackward: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  sprint: 'ShiftLeft',
  crouch: 'ControlLeft',
  holdBreath: 'Space',
  interact: 'KeyE',
  flashlight: 'KeyF',
  useBattery: 'KeyB',
  useBandage: 'KeyQ',
  fire: 'Mouse0',
  shove: 'Mouse2',
  equipPistol: 'Digit1',
  holsterPistol: 'KeyH',
  toggleMap: 'KeyM',
  toggleGuide: 'KeyG',
  toggleInventory: 'Tab',
  recallObjective: 'KeyO',
};

export const KEYBIND_GROUPS: readonly KeybindGroupSpec[] = [
  {
    id: 'MOVEMENT',
    title: 'MOVEMENT',
    actions: [
      { action: 'moveForward', label: 'MOVE FORWARD', group: 'MOVEMENT' },
      { action: 'moveBackward', label: 'MOVE BACKWARD', group: 'MOVEMENT' },
      { action: 'moveLeft', label: 'STRAFE LEFT', group: 'MOVEMENT' },
      { action: 'moveRight', label: 'STRAFE RIGHT', group: 'MOVEMENT' },
      { action: 'sprint', label: 'SPRINT', group: 'MOVEMENT' },
      { action: 'crouch', label: 'CROUCH', group: 'MOVEMENT' },
      { action: 'holdBreath', label: 'HOLD BREATH', group: 'MOVEMENT' },
    ],
  },
  {
    id: 'SURVIVAL',
    title: 'SURVIVAL',
    actions: [
      { action: 'interact', label: 'INTERACT / EXIT', group: 'SURVIVAL' },
      { action: 'flashlight', label: 'FLASHLIGHT', group: 'SURVIVAL' },
      { action: 'useBattery', label: 'REPLACE BATTERY', group: 'SURVIVAL' },
      { action: 'useBandage', label: 'USE BANDAGE', group: 'SURVIVAL' },
    ],
  },
  {
    id: 'COMBAT',
    title: 'COMBAT',
    actions: [
      { action: 'fire', label: 'FIRE PISTOL', group: 'COMBAT' },
      { action: 'shove', label: 'MELEE SHOVE', group: 'COMBAT' },
      { action: 'equipPistol', label: 'DRAW / TOGGLE PISTOL', group: 'COMBAT' },
      { action: 'holsterPistol', label: 'HOLSTER PISTOL', group: 'COMBAT' },
    ],
  },
  {
    id: 'ARCHIVE',
    title: 'ARCHIVE',
    actions: [
      { action: 'toggleMap', label: 'HOSPITAL MAP', group: 'ARCHIVE' },
      { action: 'toggleGuide', label: 'FIELD GUIDE', group: 'ARCHIVE' },
      { action: 'toggleInventory', label: 'INVENTORY', group: 'ARCHIVE' },
      { action: 'recallObjective', label: 'RECALL OBJECTIVE', group: 'ARCHIVE' },
    ],
  },
];

export const ALL_ACTIONS: readonly GameAction[] = KEYBIND_GROUPS.flatMap((g) =>
  g.actions.map((a) => a.action)
);

const ACTION_NAME_MAP = new Map<GameAction, string>(
  KEYBIND_GROUPS.flatMap((g) => g.actions.map((a) => [a.action, a.label] as const))
);

export const RESERVED_CODES: ReadonlySet<string> = new Set([
  'Escape',
  'F9',
  'F11',
  'F12',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
  'PrintScreen',
  'ScrollLock',
  'Pause',
]);

const SPECIAL_CODE_LABELS: Readonly<Record<string, string>> = {
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  Mouse3: 'MB4',
  Mouse4: 'MB5',
  Space: 'SPACE',
  Tab: 'TAB',
  Enter: 'ENTER',
  NumpadEnter: 'NUM ENTER',
  Backspace: 'BKSP',
  Delete: 'DEL',
  Insert: 'INS',
  Home: 'HOME',
  End: 'END',
  PageUp: 'PGUP',
  PageDown: 'PGDN',
  CapsLock: 'CAPS',
  ShiftLeft: 'L-SHIFT',
  ShiftRight: 'R-SHIFT',
  ControlLeft: 'L-CTRL',
  ControlRight: 'R-CTRL',
  AltLeft: 'L-ALT',
  AltRight: 'R-ALT',
  ArrowUp: 'UP',
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'NUM +',
  NumpadSubtract: 'NUM -',
  NumpadMultiply: 'NUM *',
  NumpadDivide: 'NUM /',
  NumpadDecimal: 'NUM .',
};

export function mouseButtonToCode(button: number): string | null {
  if (button >= 0 && button <= 4) {
    return `Mouse${button}`;
  }
  return null;
}

export function isReservedCode(code: string): boolean {
  return RESERVED_CODES.has(code);
}

export function formatBindLabel(code: string): string {
  const direct = SPECIAL_CODE_LABELS[code];
  if (direct) return direct;
  if (code.startsWith('Key') && code.length === 4) {
    return code.charAt(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.charAt(5);
  }
  if (code.startsWith('Numpad') && code.length === 7) {
    return `NUM ${code.charAt(6)}`;
  }
  return code.toUpperCase();
}

export class KeybindManager {
  private readonly actionToCode = new Map<GameAction, string>();
  private readonly codeToAction = new Map<string, GameAction>();
  private readonly actionToLabel = new Map<GameAction, string>();
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.loadFromStorage();
  }

  public getCode(action: GameAction): string {
    return this.actionToCode.get(action) ?? DEFAULT_KEYBINDS[action];
  }

  public getLabel(action: GameAction): string {
    return this.actionToLabel.get(action) ?? formatBindLabel(DEFAULT_KEYBINDS[action]);
  }

  public getActionName(action: GameAction): string {
    return ACTION_NAME_MAP.get(action) ?? action.toUpperCase();
  }

  public getActionForCode(code: string): GameAction | undefined {
    return this.codeToAction.get(code);
  }

  public isCodeBound(code: string): boolean {
    return this.codeToAction.has(code);
  }

  public getActionToCodeMap(): ReadonlyMap<GameAction, string> {
    return this.actionToCode;
  }

  public getCodeToActionMap(): ReadonlyMap<string, GameAction> {
    return this.codeToAction;
  }

  public setBind(action: GameAction, code: string): SetBindResult {
    if (!code || isReservedCode(code)) {
      return { ok: false, changed: false, blocked: true };
    }

    const prevCode = this.getCode(action);
    if (prevCode === code) {
      return { ok: true, changed: false };
    }

    const existingAction = this.codeToAction.get(code);
    let swappedWith: GameAction | undefined;

    if (existingAction && existingAction !== action) {
      this.actionToCode.set(existingAction, prevCode);
      swappedWith = existingAction;
    }

    this.actionToCode.set(action, code);
    this.rebuildReverseLookups();
    this.saveToStorage();
    this.notify();

    return { ok: true, changed: true, swappedWith };
  }

  public resetDefaults(): void {
    let anyChanged = false;
    for (let i = 0; i < ALL_ACTIONS.length; i++) {
      const action = ALL_ACTIONS[i];
      if (this.actionToCode.get(action) !== DEFAULT_KEYBINDS[action]) {
        anyChanged = true;
      }
      this.actionToCode.set(action, DEFAULT_KEYBINDS[action]);
    }
    this.rebuildReverseLookups();
    this.saveToStorage();
    if (anyChanged) {
      this.notify();
    }
  }

  public isDefault(): boolean {
    for (let i = 0; i < ALL_ACTIONS.length; i++) {
      const action = ALL_ACTIONS[i];
      if (this.actionToCode.get(action) !== DEFAULT_KEYBINDS[action]) {
        return false;
      }
    }
    return true;
  }

  public onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getSnapshot(): Record<GameAction, string> {
    const out = {} as Record<GameAction, string>;
    for (let i = 0; i < ALL_ACTIONS.length; i++) {
      const action = ALL_ACTIONS[i];
      out[action] = this.getCode(action);
    }
    return out;
  }

  private loadFromStorage(): void {
    // Start with defaults
    for (let i = 0; i < ALL_ACTIONS.length; i++) {
      const action = ALL_ACTIONS[i];
      this.actionToCode.set(action, DEFAULT_KEYBINDS[action]);
    }

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
        if (parsed && typeof parsed === 'object') {
          const usedCodes = new Set<string>();
          const overrides = new Map<GameAction, string>();

          for (let i = 0; i < ALL_ACTIONS.length; i++) {
            const action = ALL_ACTIONS[i];
            const val = parsed[action];
            if (
              typeof val === 'string' &&
              val.length > 0 &&
              !isReservedCode(val) &&
              !usedCodes.has(val)
            ) {
              overrides.set(action, val);
              usedCodes.add(val);
            }
          }

          // Apply valid overrides, resolving any collisions with unoverridden defaults
          for (const [action, code] of overrides) {
            this.actionToCode.set(action, code);
          }

          // Ensure every action has a unique code (in case a saved override stole an unoverridden default)
          const claimed = new Set<string>();
          for (const [action, code] of overrides) {
            claimed.add(code);
            void action;
          }
          for (let i = 0; i < ALL_ACTIONS.length; i++) {
            const action = ALL_ACTIONS[i];
            if (overrides.has(action)) continue;
            const current = this.actionToCode.get(action) ?? DEFAULT_KEYBINDS[action];
            if (!claimed.has(current)) {
              claimed.add(current);
            } else {
              // Pick the first unclaimed default code as a safe fallback
              for (let j = 0; j < ALL_ACTIONS.length; j++) {
                const candidate = DEFAULT_KEYBINDS[ALL_ACTIONS[j]];
                if (!claimed.has(candidate)) {
                  this.actionToCode.set(action, candidate);
                  claimed.add(candidate);
                  break;
                }
              }
            }
          }
        }
      }
    } catch {
      // Ignore corrupt localStorage and keep defaults
    }

    this.rebuildReverseLookups();
  }

  private rebuildReverseLookups(): void {
    this.codeToAction.clear();
    this.actionToLabel.clear();
    for (let i = 0; i < ALL_ACTIONS.length; i++) {
      const action = ALL_ACTIONS[i];
      const code = this.actionToCode.get(action) ?? DEFAULT_KEYBINDS[action];
      this.codeToAction.set(code, action);
      this.actionToLabel.set(action, formatBindLabel(code));
    }
  }

  private saveToStorage(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.getSnapshot()));
    } catch {
      // Ignore storage quota errors
    }
  }

  private notify(): void {
    for (const cb of this.listeners) {
      cb();
    }
  }
}

export const keybinds = new KeybindManager();
