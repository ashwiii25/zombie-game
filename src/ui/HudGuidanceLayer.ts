import type { EventBus, EventMap } from '../core/EventBus';

const DEFAULT_OBJ_DURATION = 5.5;
const RECALL_OBJ_DURATION = 4.5;
const DEFAULT_WHISPER_DURATION = 4.5;

/**
 * Frameless, event-driven typography layer for ObjectiveDirector:
 * - Upper-left single-line CURRENT LEAD strip (fades out after 4.5s–5.5s)
 * - Bottom-center first-person typewriter thought whispers (locked doors, anti-stuck nudges)
 * Zero per-frame DOM writes: classes toggle only on event arrival and timer expiry.
 */
export class HudGuidanceLayer {
  private readonly objWrapEl: HTMLDivElement;
  private readonly objKickerEl: HTMLDivElement;
  private readonly objTextEl: HTMLDivElement;
  private readonly whisperEl: HTMLDivElement;

  private readonly unsubs: Array<() => void> = [];

  private objTimer = 0;
  private objVisible = false;
  private whisperTimer = 0;
  private whisperVisible = false;

  constructor(
    hudRoot: HTMLElement,
    private readonly events: EventBus
  ) {
    this.objWrapEl = document.createElement('div');
    this.objWrapEl.className = 'df-obj-strip';
    this.objKickerEl = document.createElement('div');
    this.objKickerEl.className = 'df-obj-kicker';
    this.objKickerEl.textContent = 'CURRENT LEAD';
    this.objTextEl = document.createElement('div');
    this.objTextEl.className = 'df-obj-text';
    this.objWrapEl.append(this.objKickerEl, this.objTextEl);

    this.whisperEl = document.createElement('div');
    this.whisperEl.className = 'df-whisper-line';

    hudRoot.append(this.objWrapEl, this.whisperEl);

    this.unsubs.push(
      this.events.on('OBJECTIVE_UPDATED', (payload) => this.showObjective(payload)),
      this.events.on('THOUGHT_WHISPER', (payload) => this.showWhisper(payload))
    );
  }

  private showObjective(payload: EventMap['OBJECTIVE_UPDATED']): void {
    this.objKickerEl.textContent = payload.bearingHint
      ? `CURRENT LEAD  //  ${payload.bearingHint}`
      : 'CURRENT LEAD';
    this.objTextEl.textContent = payload.text;
    this.objTimer = payload.isRecall ? RECALL_OBJ_DURATION : DEFAULT_OBJ_DURATION;
    if (!this.objVisible) {
      this.objVisible = true;
      this.objWrapEl.classList.add('is-revealed');
    }
  }

  private showWhisper(payload: EventMap['THOUGHT_WHISPER']): void {
    this.whisperEl.textContent = payload.text;
    this.whisperEl.classList.toggle('is-map-nudge', Boolean(payload.isMapNudge));
    this.whisperTimer = payload.durationSec ?? DEFAULT_WHISPER_DURATION;
    if (!this.whisperVisible) {
      this.whisperVisible = true;
      this.whisperEl.classList.add('is-revealed');
    }
  }

  public update(dt: number): void {
    if (this.objVisible) {
      this.objTimer -= dt;
      if (this.objTimer <= 0) {
        this.objTimer = 0;
        this.objVisible = false;
        this.objWrapEl.classList.remove('is-revealed');
      }
    }

    if (this.whisperVisible) {
      this.whisperTimer -= dt;
      if (this.whisperTimer <= 0) {
        this.whisperTimer = 0;
        this.whisperVisible = false;
        this.whisperEl.classList.remove('is-revealed');
      }
    }
  }

  public reset(): void {
    this.objTimer = 0;
    this.whisperTimer = 0;
    if (this.objVisible) {
      this.objVisible = false;
      this.objWrapEl.classList.remove('is-revealed');
    }
    if (this.whisperVisible) {
      this.whisperVisible = false;
      this.whisperEl.classList.remove('is-revealed');
    }
  }

  public dispose(): void {
    for (const unsub of this.unsubs) unsub();
    this.objWrapEl.remove();
    this.whisperEl.remove();
  }
}
