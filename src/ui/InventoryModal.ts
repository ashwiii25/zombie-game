import { keybinds } from '../core/Keybinds';
import type { Inventory, KeyItemId } from '../player/Inventory';
import { LORE_NOTES, type LoreNoteSpec } from '../world/MapData';

export interface InventoryModalHandlers {
  onUseBattery: () => boolean;
  onUseMedkit: () => boolean;
  onClose: () => void;
  onUiTick?: () => void;
  getTelemetry: () => {
    health: number;
    battery: number;
    hasPistol: boolean;
    ammo: number;
    zoneName: string;
  };
}

interface KeyItemMeta {
  id: KeyItemId;
  name: string;
  hint: string;
}

const KEY_ITEMS_META: readonly KeyItemMeta[] = [
  { id: 'fuse_30a', name: '30A Emergency Fuse', hint: 'Restores Zone 1 Nurse Station Breaker' },
  { id: 'morgue_keycard', name: 'Morgue Access Keycard', hint: 'Unlocks Underground Morgue Security Door' },
  { id: 'bolt_cutters', name: 'Heavy Bolt Cutters', hint: 'Cuts padlocked chains into Maintenance Tunnels' },
];

/**
 * Frameless field pack & clinical document archive.
 * Uses hairline rules and weathered clinical paper — zero bordered cards or rounded buttons.
 */
export class InventoryModal {
  private readonly overlayEl: HTMLDivElement;
  private readonly vitalsEl: HTMLDivElement;
  private readonly keyListEl: HTMLDivElement;
  private readonly consListEl: HTMLDivElement;
  private readonly loreListEl: HTMLDivElement;
  private readonly loreReaderEl: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly unsubKeybinds: () => void;

  private openState = false;
  private selectedLoreId: string | null = null;

  constructor(
    container: HTMLElement,
    private readonly inventory: Inventory,
    private readonly handlers: InventoryModalHandlers
  ) {
    this.overlayEl = this.el('div', 'df-inv-overlay');
    this.overlayEl.appendChild(this.el('div', 'df-film-grain'));
    const surface = this.el('div', 'df-inv-surface');

    const header = this.el('div', 'df-inv-head');
    const titleWrap = this.el('div');
    titleWrap.append(
      this.el('h2', 'df-inv-title', 'FIELD PACK'),
      this.el('div', 'df-inv-kicker', 'EQUIPMENT // RECOVERED RECORDS')
    );
    this.vitalsEl = this.el('div', 'df-inv-vitals');
    this.closeBtn = this.el('button', 'df-text-action', `CLOSE  [${keybinds.getLabel('toggleInventory')}]`);
    this.closeBtn.type = 'button';
    this.closeBtn.addEventListener('click', () => this.close());
    header.append(titleWrap, this.vitalsEl, this.closeBtn);

    const grid = this.el('div', 'df-inv-grid');

    // Left column: Key Items + Supplies (unboxed hairline ledger)
    const leftCol = this.el('div', 'df-inv-col');
    leftCol.appendChild(this.el('div', 'df-inv-section-label', 'KEY ITEMS'));
    this.keyListEl = this.el('div', 'df-inv-list');
    leftCol.appendChild(this.keyListEl);

    leftCol.appendChild(this.el('div', 'df-inv-section-label', 'SUPPLIES'));
    this.consListEl = this.el('div', 'df-inv-list');
    leftCol.appendChild(this.consListEl);

    // Right column: Recovered Records list + weathered paper reader
    const rightCol = this.el('div', 'df-inv-col df-inv-lore-col');
    rightCol.appendChild(this.el('div', 'df-inv-section-label', 'RECOVERED DOCUMENTS'));
    this.loreListEl = this.el('div', 'df-inv-lore-tabs');
    this.loreReaderEl = this.el('div', 'df-inv-lore-paper');
    rightCol.append(this.loreListEl, this.loreReaderEl);

    grid.append(leftCol, rightCol);
    surface.append(header, grid);
    this.overlayEl.appendChild(surface);
    container.appendChild(this.overlayEl);

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.openState) return;
      if (e.code === 'Escape' || e.code === keybinds.getCode('toggleInventory')) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.code === keybinds.getCode('useBattery')) {
        e.preventDefault();
        if (this.handlers.onUseBattery()) this.refresh();
      } else if (e.code === keybinds.getCode('useBandage')) {
        e.preventDefault();
        if (this.handlers.onUseMedkit()) this.refresh();
      }
    };
    window.addEventListener('keydown', this.onKeyDownBound, true);
    this.unsubKeybinds = keybinds.onChange(() => {
      this.closeBtn.textContent = `CLOSE  [${keybinds.getLabel('toggleInventory')}]`;
      if (this.openState) this.refresh();
    });
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    this.openState = true;
    const collected = this.inventory.getCollectedLoreDocs();
    if (!this.selectedLoreId || !this.inventory.collectedLoreIds.has(this.selectedLoreId)) {
      this.selectedLoreId = collected.length > 0 ? collected[collected.length - 1].id : null;
    }
    this.refresh();
    this.overlayEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.overlayEl.classList.remove('is-open');
    this.handlers.onClose();
  }

  public refresh(): void {
    const t = this.handlers.getTelemetry();
    this.vitalsEl.textContent = `VITALS ${Math.round(t.health)}%  ·  LIGHT ${
      this.inventory.hasFlashlight ? `${Math.round(t.battery)}%` : 'NONE'
    }  ·  ${t.zoneName.toUpperCase()}`;

    // Key Items
    this.keyListEl.innerHTML = '';
    for (const meta of KEY_ITEMS_META) {
      const owned = this.inventory.hasKeyItem(meta.id);
      const row = this.el('div', `df-inv-row${owned ? ' is-owned' : ''}`);
      const left = this.el('div');
      left.append(
        this.el('div', 'df-inv-item-name', meta.name),
        this.el('div', 'df-inv-item-sub', owned ? meta.hint : 'Not yet located')
      );
      row.append(left, this.el('span', 'df-inv-tag', owned ? 'HELD' : '—'));
      this.keyListEl.appendChild(row);
    }

    // Consumables
    this.closeBtn.textContent = `CLOSE  [${keybinds.getLabel('toggleInventory')}]`;
    this.consListEl.innerHTML = '';
    this.consListEl.appendChild(
      this.buildConsumableRow(
        'AA Batteries',
        'Restores +45% flashlight charge',
        `×${this.inventory.batteries}`,
        `USE [${keybinds.getLabel('useBattery')}]`,
        this.inventory.batteries > 0 && this.inventory.hasFlashlight && t.battery < 99,
        () => {
          if (this.handlers.onUseBattery()) {
            this.handlers.onUiTick?.();
            this.refresh();
          }
        }
      )
    );

    this.consListEl.appendChild(
      this.buildConsumableRow(
        'Bandage / Medkit',
        'Heals +50 HP over 1.5s',
        `×${this.inventory.medkits}`,
        `USE [${keybinds.getLabel('useBandage')}]`,
        this.inventory.medkits > 0 && t.health < 99,
        () => {
          if (this.handlers.onUseMedkit()) {
            this.handlers.onUiTick?.();
            this.refresh();
          }
        }
      )
    );

    const ammoRow = this.el('div', `df-inv-row${t.hasPistol ? ' is-owned' : ''}`);
    const ammoLeft = this.el('div');
    ammoLeft.append(
      this.el('div', 'df-inv-item-name', '9mm Security Rounds'),
      this.el(
        'div',
        'df-inv-item-sub',
        t.hasPistol
          ? `[${keybinds.getLabel('equipPistol')}] Draw pistol · [${keybinds.getLabel('holsterPistol')}] Holster · [${keybinds.getLabel('fire')}] Fire`
          : 'Requires Security Pistol (Zone 2)'
      )
    );
    ammoRow.append(ammoLeft, this.el('span', 'df-inv-tag', `${t.ammo} RDS`));
    this.consListEl.appendChild(ammoRow);

    // Lore Archive
    this.loreListEl.innerHTML = '';
    const collected = this.inventory.getCollectedLoreDocs();
    if (collected.length === 0) {
      this.loreReaderEl.classList.add('is-empty');
      this.loreReaderEl.innerHTML = '';
      this.loreReaderEl.appendChild(
        this.el(
          'div',
          'df-inv-empty',
          `No medical logs or radio transcripts recovered yet (0 / ${LORE_NOTES.length}). Inspect clipboards and notebooks throughout St. Jude General.`
        )
      );
      return;
    }

    this.loreReaderEl.classList.remove('is-empty');
    for (const doc of collected) {
      const btn = this.el(
        'button',
        `df-inv-lore-tab${doc.id === this.selectedLoreId ? ' is-active' : ''}`,
        doc.title
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.selectedLoreId = doc.id;
        this.handlers.onUiTick?.();
        this.refresh();
      });
      this.loreListEl.appendChild(btn);
    }

    const activeDoc: LoreNoteSpec | undefined =
      collected.find((d) => d.id === this.selectedLoreId) ?? collected[0];
    this.loreReaderEl.innerHTML = '';
    if (activeDoc) {
      const meta = this.el('div', 'df-paper-head');
      meta.append(
        this.el('span', 'df-paper-stamp', activeDoc.subtitle),
        this.el('span', 'df-paper-code', activeDoc.date)
      );
      const body = this.el(
        'pre',
        `df-lore-body${activeDoc.style === 'handwritten' ? ' is-handwritten' : ''}`,
        activeDoc.body
      );
      this.loreReaderEl.append(meta, body);
    }
  }

  private buildConsumableRow(
    name: string,
    sub: string,
    countText: string,
    btnText: string,
    enabled: boolean,
    onClick: () => void
  ): HTMLDivElement {
    const row = this.el('div', `df-inv-row${enabled ? ' is-owned' : ''}`);
    const left = this.el('div');
    left.append(
      this.el('div', 'df-inv-item-name', `${name}  ${countText}`),
      this.el('div', 'df-inv-item-sub', sub)
    );
    const btn = this.el('button', 'df-text-action df-inv-use', btnText);
    btn.type = 'button';
    btn.disabled = !enabled;
    btn.addEventListener('click', onClick);
    row.append(left, btn);
    return row;
  }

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

  public dispose(): void {
    this.unsubKeybinds();
    window.removeEventListener('keydown', this.onKeyDownBound, true);
    this.overlayEl.remove();
  }
}
