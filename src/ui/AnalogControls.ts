/**
 * Frameless analog broadcast controls (hairline tuning tracks + phosphor text choices).
 * Zero default HTML sliders, zero bordered boxes, 100% GPU-composited needle transform.
 */

export interface AnalogTrackOptions {
  label: string;
  min: number;
  max: number;
  step: number;
  initial: number;
  ticks?: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  onTick?: () => void;
}

export interface AnalogTrackHandle {
  el: HTMLDivElement;
  setValue: (v: number) => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function snap(v: number, min: number, max: number, step: number): number {
  const steps = Math.round((v - min) / step);
  const snapped = min + steps * step;
  return clamp(Number(snapped.toFixed(4)), min, max);
}

export function createAnalogTrack(opts: AnalogTrackOptions): AnalogTrackHandle {
  const { label, min, max, step, format, onChange, onTick } = opts;
  const tickCount = opts.ticks ?? 11;

  const wrap = document.createElement('div');
  wrap.className = 'df-analog-row';

  const readout = document.createElement('div');
  readout.className = 'df-analog-readout';

  const track = document.createElement('div');
  track.className = 'df-analog-track';
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-label', label);
  track.setAttribute('aria-valuemin', String(min));
  track.setAttribute('aria-valuemax', String(max));

  const wire = document.createElement('div');
  wire.className = 'df-analog-wire';

  const ticksWrap = document.createElement('div');
  ticksWrap.className = 'df-analog-ticks';
  for (let i = 0; i < tickCount; i++) {
    const tick = document.createElement('span');
    const isMajor = i === 0 || i === tickCount - 1 || i === Math.floor(tickCount / 2);
    tick.className = isMajor ? 'df-analog-tick is-major' : 'df-analog-tick';
    ticksWrap.appendChild(tick);
  }

  const carrier = document.createElement('div');
  carrier.className = 'df-analog-carrier';
  const needle = document.createElement('span');
  needle.className = 'df-analog-needle';
  carrier.appendChild(needle);

  track.append(wire, ticksWrap, carrier);
  wrap.append(readout, track);

  let current = snap(opts.initial, min, max, step);
  let dragging = false;

  const render = (v: number) => {
    const ratio = max > min ? clamp((v - min) / (max - min), 0, 1) : 0;
    carrier.style.transform = `translateX(${(ratio * 100).toFixed(2)}%)`;
    readout.textContent = `${label} // ${format(v)}`;
    track.setAttribute('aria-valuenow', String(v));
    track.setAttribute('aria-valuetext', format(v));
  };

  const commit = (raw: number, emitAudio: boolean) => {
    const next = snap(raw, min, max, step);
    if (next === current) return;
    current = next;
    render(current);
    onChange(current);
    if (emitAudio) onTick?.();
  };

  const valueFromPointer = (clientX: number): number => {
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return current;
    const pct = clamp((clientX - rect.left) / rect.width, 0, 1);
    return min + pct * (max - min);
  };

  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    track.classList.add('is-dragging');
    track.setPointerCapture(e.pointerId);
    track.focus({ preventScroll: true });
    commit(valueFromPointer(e.clientX), true);
  });

  track.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    commit(valueFromPointer(e.clientX), true);
  });

  const endDrag = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    track.classList.remove('is-dragging');
    if (track.hasPointerCapture(e.pointerId)) {
      track.releasePointerCapture(e.pointerId);
    }
  };
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);

  track.addEventListener('keydown', (e) => {
    const bigStep = step * 5;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      commit(current + (e.shiftKey ? bigStep : step), true);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      commit(current - (e.shiftKey ? bigStep : step), true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commit(min, true);
    } else if (e.key === 'End') {
      e.preventDefault();
      commit(max, true);
    }
  });

  render(current);

  return {
    el: wrap,
    setValue: (v: number) => {
      current = snap(v, min, max, step);
      render(current);
    },
  };
}

export interface AnalogChoiceOption<T extends string> {
  value: T;
  label: string;
}

export interface AnalogChoiceHandle<T extends string> {
  el: HTMLDivElement;
  setValue: (v: T) => void;
}

export function createAnalogChoice<T extends string>(
  label: string,
  options: readonly AnalogChoiceOption<T>[],
  initial: T,
  onChange: (v: T) => void,
  onTick?: () => void
): AnalogChoiceHandle<T> {
  const wrap = document.createElement('div');
  wrap.className = 'df-analog-row';

  const readout = document.createElement('div');
  readout.className = 'df-analog-readout';

  const group = document.createElement('div');
  group.className = 'df-analog-choices';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);

  const buttons = new Map<T, HTMLButtonElement>();
  let active = initial;

  const render = () => {
    const opt = options.find((o) => o.value === active);
    readout.textContent = `${label} // ${opt ? opt.label : active}`;
    buttons.forEach((btn, val) => {
      const isAct = val === active;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-checked', String(isAct));
    });
  };

  options.forEach((opt, idx) => {
    if (idx > 0) {
      const sep = document.createElement('span');
      sep.className = 'df-analog-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '/';
      group.appendChild(sep);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'df-analog-choice';
    btn.setAttribute('role', 'radio');
    btn.textContent = opt.label;
    btn.addEventListener('click', () => {
      if (active === opt.value) return;
      active = opt.value;
      render();
      onTick?.();
      onChange(opt.value);
    });
    buttons.set(opt.value, btn);
    group.appendChild(btn);
  });

  wrap.append(readout, group);
  render();

  return {
    el: wrap,
    setValue: (v: T) => {
      active = v;
      render();
    },
  };
}
