import type { EscapeStats, GameSettings } from '../core/EventBus';
import type { GraphicsPreset } from '../horror/VhsEffect';
import {
  createAnalogChoice,
  createAnalogTrack,
  type AnalogChoiceHandle,
  type AnalogTrackHandle,
} from './AnalogControls';

const STORAGE_KEY = 'dead_frequency_settings_v1';

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1.0,
  masterVolume: 80,
  fov: 72,
  graphicsPreset: 'high',
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function formatRunTime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function loadSettings(): GameSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      sensitivity: clamp(
        typeof parsed.sensitivity === 'number' ? parsed.sensitivity : DEFAULT_SETTINGS.sensitivity,
        0.2,
        2.5
      ),
      masterVolume: clamp(
        typeof parsed.masterVolume === 'number' ? parsed.masterVolume : DEFAULT_SETTINGS.masterVolume,
        0,
        100
      ),
      fov: clamp(typeof parsed.fov === 'number' ? parsed.fov : DEFAULT_SETTINGS.fov, 65, 90),
      graphicsPreset: parsed.graphicsPreset === 'performance' ? 'performance' : 'high',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function domEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface SettingsScreenRefs {
  rootEl: HTMLDivElement;
  sensTrack: AnalogTrackHandle;
  volTrack: AnalogTrackHandle;
  fovTrack: AnalogTrackHandle;
  renderChoice: AnalogChoiceHandle<GraphicsPreset>;
}

export function buildSettingsScreen(
  initial: GameSettings,
  onUpdate: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void,
  onReturn: () => void,
  onTick: () => void
): SettingsScreenRefs {
  const rootEl = domEl('div', 'df-settings-screen');
  rootEl.appendChild(domEl('div', 'df-film-grain'));
  const stack = domEl('div', 'df-settings-stack');
  const trackList = domEl('div', 'df-analog-list');

  const sensTrack = createAnalogTrack({
    label: 'SENSITIVITY',
    min: 0.2,
    max: 2.5,
    step: 0.05,
    initial: initial.sensitivity,
    format: (v) => v.toFixed(2),
    onChange: (v) => onUpdate('sensitivity', v),
    onTick,
  });
  const volTrack = createAnalogTrack({
    label: 'AUDIO',
    min: 0,
    max: 100,
    step: 2,
    initial: initial.masterVolume,
    format: (v) => `${Math.round(v)}%`,
    onChange: (v) => onUpdate('masterVolume', Math.round(v)),
    onTick,
  });
  const fovTrack = createAnalogTrack({
    label: 'FOV',
    min: 65,
    max: 90,
    step: 1,
    initial: initial.fov,
    format: (v) => `${Math.round(v)}°`,
    onChange: (v) => onUpdate('fov', Math.round(v)),
    onTick,
  });
  const renderChoice = createAnalogChoice<GraphicsPreset>(
    'RENDER',
    [
      { value: 'high', label: 'HIGH' },
      { value: 'performance', label: 'PERFORMANCE' },
    ],
    initial.graphicsPreset,
    (v) => onUpdate('graphicsPreset', v),
    onTick
  );

  trackList.append(sensTrack.el, volTrack.el, fovTrack.el, renderChoice.el);
  const backBtn = domEl('button', 'df-nav-item df-settings-back');
  backBtn.type = 'button';
  backBtn.appendChild(domEl('span', 'df-nav-label', 'BACK'));
  backBtn.appendChild(domEl('span', 'df-nav-meta', 'ESC'));
  backBtn.addEventListener('pointerenter', onTick);
  backBtn.addEventListener('click', () => {
    onTick();
    onReturn();
  });

  stack.append(
    domEl('h2', 'df-screen-heading', 'SETTINGS'),
    domEl('div', 'df-screen-meta', 'RECEIVER CALIBRATION — 104.7 MHz'),
    trackList,
    backBtn
  );
  rootEl.appendChild(stack);

  return { rootEl, sensTrack, volTrack, fovTrack, renderChoice };
}

export function renderEscapeStats(container: HTMLElement, stats: EscapeStats): void {
  container.innerHTML = '';
  const rows: ReadonlyArray<[string, string]> = [
    ['COMPLETION TIME', formatRunTime(stats.elapsedSec)],
    ['DOCUMENTS RECOVERED', `${stats.notesFound} / ${stats.totalNotes}`],
    ['SHOTS FIRED', String(stats.shotsFired)],
    ['TIMES SPOTTED', String(stats.timesSpotted)],
  ];
  for (const [k, v] of rows) {
    const row = domEl('div', 'df-ending-stat-row');
    row.append(domEl('span', 'df-ending-stat-k', k), domEl('span', 'df-ending-stat-v', v));
    container.appendChild(row);
  }
}
