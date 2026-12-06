import type { EventBus, LoreDocumentPayload } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';

/**
 * Physical weathered clinical paper inspection sheet for world lore notes.
 */
export class LoreSheet {
  private readonly overlayEl: HTMLDivElement;
  private readonly sheetEl: HTMLDivElement;
  private readonly subEl: HTMLSpanElement;
  private readonly dateEl: HTMLSpanElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly bodyEl: HTMLPreElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly unsubKeybinds: () => void;

  private activeId: string | null = null;

  constructor(
    container: HTMLElement,
    private readonly events: EventBus,
    private readonly onClosed: () => void
  ) {
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'df-paper-overlay';
    this.sheetEl = document.createElement('div');
    this.sheetEl.className = 'df-paper-sheet';

    const meta = document.createElement('div');
    meta.className = 'df-paper-head';
    this.subEl = document.createElement('span');
    this.subEl.className = 'df-paper-stamp';
    this.dateEl = document.createElement('span');
    this.dateEl.className = 'df-paper-code';
    meta.append(this.subEl, this.dateEl);

    this.titleEl = document.createElement('h2');
    this.titleEl.className = 'df-paper-title';
    this.bodyEl = document.createElement('pre');
    this.bodyEl.className = 'df-lore-body';

    const footer = document.createElement('div');
    footer.className = 'df-paper-foot';
    const footNote = document.createElement('span');
    footNote.className = 'df-paper-foot-note';
    footNote.textContent = 'RECOVERED FIELD RECORD';

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'df-paper-close';
    this.closeBtn.textContent = `PUT DOWN  [${keybinds.getLabel('interact')} / ESC]`;
    this.closeBtn.addEventListener('click', () => this.close());
    footer.append(footNote, this.closeBtn);

    this.sheetEl.append(meta, this.titleEl, this.bodyEl, footer);
    this.overlayEl.appendChild(this.sheetEl);
    container.appendChild(this.overlayEl);

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.activeId) return;
      if (e.code === keybinds.getCode('interact') || e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this.onKeyDownBound, true);
    this.unsubKeybinds = keybinds.onChange(() => {
      this.closeBtn.textContent = `PUT DOWN  [${keybinds.getLabel('interact')} / ESC]`;
    });
  }

  public open(doc: LoreDocumentPayload): void {
    this.activeId = doc.id;
    this.sheetEl.classList.toggle('is-handwritten', doc.style === 'handwritten');
    this.subEl.textContent = doc.subtitle;
    this.dateEl.textContent = doc.date;
    this.titleEl.textContent = doc.title;
    this.bodyEl.textContent = doc.body;
    this.overlayEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.activeId) return;
    const closedId = this.activeId;
    this.activeId = null;
    this.overlayEl.classList.remove('is-open');
    this.events.emit('LORE_CLOSE', { id: closedId });
    this.onClosed();
  }

  public isOpen(): boolean {
    return this.activeId !== null;
  }

  public dispose(): void {
    this.unsubKeybinds();
    window.removeEventListener('keydown', this.onKeyDownBound, true);
    this.overlayEl.remove();
  }
}
