import { keybinds } from '../core/Keybinds';
import { createThreatSketchSvg, type ThreatSketchId } from './GuideSketches';

type GuideTabId = 'controls' | 'survival' | 'threats' | 'signal';

interface TabMeta {
  id: GuideTabId;
  label: string;
}

const GUIDE_TABS: readonly TabMeta[] = [
  { id: 'controls', label: '01 // CONTROLS' },
  { id: 'survival', label: '02 // SURVIVAL' },
  { id: 'threats', label: '03 // THREATS' },
  { id: 'signal', label: '04 // SIGNAL' },
];

/**
 * In-world weathered, blood-smudged Emergency Quarantine Field Manual [G].
 * Split two-column physical spread with raw stamped index tabs and page-turn foley.
 */
export class GuideModal {
  private readonly overlayEl: HTMLDivElement;
  private readonly tabButtons = new Map<GuideTabId, HTMLButtonElement>();
  private readonly spreadEl: HTMLDivElement;
  private readonly pageStampEl: HTMLSpanElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly unsubKeybinds: () => void;

  private openState = false;
  private activeTab: GuideTabId = 'controls';

  constructor(
    container: HTMLElement,
    private readonly onClose: () => void,
    private readonly onPageTurn: (pitch: number) => void
  ) {
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'df-doc-overlay';

    const manual = document.createElement('div');
    manual.className = 'df-guide-manual';

    const head = document.createElement('div');
    head.className = 'df-paper-head';
    head.append(
      this.span('df-paper-stamp', 'ST. JUDE GENERAL // EMERGENCY QUARANTINE FIELD MANUAL'),
      (this.pageStampEl = this.span('df-paper-code', 'DOC-Q04 // PAGE 01'))
    );

    const tabsNav = document.createElement('div');
    tabsNav.className = 'df-guide-tabs';
    tabsNav.setAttribute('role', 'tablist');
    for (const tab of GUIDE_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'df-guide-tab';
      btn.setAttribute('role', 'tab');
      btn.textContent = tab.label;
      btn.addEventListener('click', () => this.selectTab(tab.id, true));
      this.tabButtons.set(tab.id, btn);
      tabsNav.appendChild(btn);
    }

    this.spreadEl = document.createElement('div');
    this.spreadEl.className = 'df-guide-spread';

    const foot = document.createElement('div');
    foot.className = 'df-paper-foot';
    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'df-paper-close';
    this.closeBtn.addEventListener('click', () => this.close());
    foot.append(
      this.span('df-paper-foot-note', '[← / →] OR [1–4] TURN PAGE'),
      this.closeBtn
    );

    manual.append(head, tabsNav, this.spreadEl, foot);
    this.overlayEl.appendChild(manual);
    container.appendChild(this.overlayEl);

    this.overlayEl.addEventListener('click', (e) => {
      if (e.target === this.overlayEl) this.close();
    });

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.openState) return;
      if (e.code === 'Escape' || e.code === keybinds.getCode('toggleGuide')) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault();
        const idx = GUIDE_TABS.findIndex((t) => t.id === this.activeTab);
        this.selectTab(GUIDE_TABS[(idx + 1) % GUIDE_TABS.length].id, true);
      } else if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault();
        const idx = GUIDE_TABS.findIndex((t) => t.id === this.activeTab);
        this.selectTab(GUIDE_TABS[(idx - 1 + GUIDE_TABS.length) % GUIDE_TABS.length].id, true);
      } else if (e.code === 'Digit1') {
        this.selectTab('controls', true);
      } else if (e.code === 'Digit2') {
        this.selectTab('survival', true);
      } else if (e.code === 'Digit3') {
        this.selectTab('threats', true);
      } else if (e.code === 'Digit4') {
        this.selectTab('signal', true);
      }
    };
    window.addEventListener('keydown', this.onKeyDownBound, true);
    this.unsubKeybinds = keybinds.onChange(() => {
      this.syncKeyLabels();
      if (this.activeTab === 'controls' || this.activeTab === 'survival') {
        this.renderPage();
      }
    });
    this.syncKeyLabels();
    this.renderPage();
  }

  private syncKeyLabels(): void {
    this.closeBtn.textContent = `CLOSE MANUAL  [${keybinds.getLabel('toggleGuide')} / ESC]`;
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(initialTab?: GuideTabId): void {
    if (initialTab) this.activeTab = initialTab;
    this.openState = true;
    this.onPageTurn(0.95);
    this.renderPage();
    this.overlayEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.overlayEl.classList.remove('is-open');
    this.onPageTurn(1.1);
    this.onClose();
  }

  private selectTab(tab: GuideTabId, playSound: boolean): void {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    if (playSound) this.onPageTurn(0.98 + Math.random() * 0.14);
    this.renderPage();
  }

  private renderPage(): void {
    const idx = GUIDE_TABS.findIndex((t) => t.id === this.activeTab);
    this.pageStampEl.textContent = `DOC-Q04 // PAGE 0${idx + 1}`;
    this.tabButtons.forEach((btn, id) => {
      const act = id === this.activeTab;
      btn.classList.toggle('is-active', act);
      btn.setAttribute('aria-selected', String(act));
    });

    this.spreadEl.innerHTML = '';
    if (this.activeTab === 'controls') this.renderControlsPage();
    else if (this.activeTab === 'survival') this.renderSurvivalPage();
    else if (this.activeTab === 'threats') this.renderThreatsPage();
    else this.renderSignalPage();
  }

  private renderControlsPage(): void {
    const moveKeys = `${keybinds.getLabel('moveForward')} ${keybinds.getLabel('moveLeft')} ${keybinds.getLabel('moveBackward')} ${keybinds.getLabel('moveRight')}`;
    const left = this.col('MOVEMENT & INTERACTION');
    const moveRows: ReadonlyArray<[string, string]> = [
      [moveKeys, 'Move across hospital wings'],
      [keybinds.getLabel('sprint'), 'Sprint (loud steps carry 16m)'],
      [keybinds.getLabel('crouch'), 'Crouch & crawl under low ducts / shutters'],
      [keybinds.getLabel('interact'), 'Interact, open doors, read logs, enter hiding'],
      [keybinds.getLabel('holdBreath'), 'Hold breath while concealed in locker / bed'],
      [keybinds.getLabel('toggleMap'), 'Unfurl St. Jude Evacuation Blueprint Map'],
    ];
    for (const [k, v] of moveRows) left.appendChild(this.keyRow(k, v));

    const right = this.col('GEAR, SELF-DEFENSE & ARCHIVE');
    const gearRows: ReadonlyArray<[string, string]> = [
      [keybinds.getLabel('flashlight'), 'Toggle camcorder flashlight beam'],
      [keybinds.getLabel('useBattery'), 'Load spare AA battery (+45% charge)'],
      [keybinds.getLabel('useBandage'), 'Wrap sterile bandage (+50 HP over 1.5s)'],
      [
        `${keybinds.getLabel('equipPistol')} / ${keybinds.getLabel('holsterPistol')} / ${keybinds.getLabel('fire')}`,
        'Draw / holster / fire Security 9mm (scarce ammo)',
      ],
      [keybinds.getLabel('shove'), 'Emergency Shove — stagger grabbing threats'],
      [
        `${keybinds.getLabel('toggleInventory')} / ${keybinds.getLabel('toggleGuide')}`,
        'Field Pack & Notes  /  Quarantine Field Manual',
      ],
      [keybinds.getLabel('recallObjective'), 'Recall active objective lead & compass bearing'],
    ];
    for (const [k, v] of gearRows) right.appendChild(this.keyRow(k, v));

    this.spreadEl.append(left, right);
  }

  private renderSurvivalPage(): void {
    const lightKey = keybinds.getLabel('flashlight');
    const breathKey = keybinds.getLabel('holdBreath');
    const shoveKey = keybinds.getLabel('shove');

    const left = this.col('OPTICS & ACOUSTIC DISCIPLINE');
    left.append(
      this.noteBlock(
        'LIGHT BETRAYS YOU',
        `An active flashlight doubles hostile visual detection range down darkened corridors. Kill the beam [${lightKey}] and crouch in deep shadow to slip past patrols unnoticed.`
      ),
      this.noteBlock(
        'SOUND CARRIES THROUGH WALLS',
        'Sprinting (16m), slamming doors (10m), resetting breakers (18m), and 9mm gunfire (28m) propagate through concrete partitions and draw infected from adjacent wings.'
      )
    );

    const right = this.col('CONCEALMENT & CLOSE ESCAPE');
    right.append(
      this.noteBlock(
        'LOCKERS & HOSPITAL BEDS',
        `Metal lockers and ward bedframes conceal you completely — unless a hostile watches you climb inside. Kill your beam first, and hold [${breathKey}] to mute panicked breathing.`
      ),
      this.noteBlock(
        'CORNER ESCAPE PROTOCOL',
        `When pinned in narrow pipeways or autopsy bays, strike with Emergency Shove [${shoveKey}] to stagger grabbing threats and break past their reach.`
      )
    );

    this.spreadEl.append(left, right);
  }

  private renderThreatsPage(): void {
    const grid = document.createElement('div');
    grid.className = 'df-threats-grid';

    const specs: ReadonlyArray<{
      kind: ThreatSketchId;
      name: string;
      code: string;
      note: string;
      redacted?: boolean;
    }> = [
      {
        kind: 'drifter',
        name: 'CLASS I — DRIFTER',
        code: 'WARDS / ER / MORGUE',
        note: 'Disoriented upright wanderer. Tracks corridor light and loud footsteps. Crouch in darkness or slip through side rooms to evade.',
      },
      {
        kind: 'crawler',
        name: 'CLASS II — CRAWLER',
        code: 'TRIAGE / TUNNELS',
        note: 'Floor-hugging ambush specimen. Reacts violently to sprinting vibration. Listen for wet floor scrapes and avoid running blind corners.',
      },
      {
        kind: 'stalker',
        name: 'CLASS III — STALKER',
        code: 'MORGUE / SUB-LEVELS',
        note: 'Relentless flanking hunter. Acute photophobia observed: holding a direct flashlight beam (>20% battery) on its face for 0.6s forces violent recoil.',
      },
      {
        kind: 'watcher',
        name: '[REDACTED // STATIC ANOMALY]',
        code: 'BAND 104.7 MHz',
        note: 'Appears in peripheral corridors accompanied by severe tape tracking shear. DO NOT MAINTAIN VISUAL CONTACT. Break line of sight immediately.',
        redacted: true,
      },
    ];

    for (const s of specs) {
      const entry = document.createElement('div');
      entry.className = `df-threat-entry${s.redacted ? ' is-redacted' : ''}`;
      const sketchWrap = document.createElement('div');
      sketchWrap.className = 'df-threat-sketch';
      sketchWrap.appendChild(createThreatSketchSvg(s.kind));

      const copy = document.createElement('div');
      copy.className = 'df-threat-copy';
      copy.append(
        this.div('df-threat-name', s.name),
        this.div('df-threat-code', s.code),
        this.div('df-threat-note', s.note)
      );
      entry.append(sketchWrap, copy);
      grid.appendChild(entry);
    }

    this.spreadEl.appendChild(grid);
  }

  private renderSignalPage(): void {
    const left = this.col('EVACUATION PROTOCOL & MAP SYMBOLS');
    const symRows: ReadonlyArray<[string, string]> = [
      ['RED  ✕', 'Locked or unpowered security bulkhead / double door'],
      ['SLASH  /', 'Unlocked passage — open quietly to limit noise'],
      ['SQUARE  □', 'Identified hiding locker or low ward bedframe'],
      ['CIRCLE  ○', 'Key access item (crossed out once collected)'],
      ['CHECK  ✓', 'Engaged auxiliary tunnel circuit breaker (1/3 – 3/3)'],
    ];
    for (const [k, v] of symRows) left.appendChild(this.keyRow(k, v));

    const right = this.col('104.7 MHz EMERGENCY CARRIER');
    right.append(
      this.noteBlock(
        'BROADCAST NOTICE',
        'An automated distress loop continues transmitting on FM 104.7 MHz: "Unit 7... proceed to South Exit... extraction active." Hospital handsets lock onto the carrier automatically.'
      ),
      this.noteBlock(
        'FIELD CAUTION',
        'Signal clarity fluctuates erratically across lower wards, and interference spikes coincide with electrical outages and corridor anomalies. Inspect staff logs in each wing before reaching the South Exit.'
      )
    );

    this.spreadEl.append(left, right);
  }

  private col(heading: string): HTMLDivElement {
    const c = document.createElement('div');
    c.className = 'df-guide-col';
    c.appendChild(this.div('df-guide-col-title', heading));
    return c;
  }

  private keyRow(key: string, desc: string): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'df-key-row';
    row.append(this.span('df-key-code', key), this.span('df-key-desc', desc));
    return row;
  }

  private noteBlock(title: string, body: string): HTMLDivElement {
    const b = document.createElement('div');
    b.className = 'df-note-block';
    b.append(this.div('df-note-title', title), this.div('df-note-body', body));
    return b;
  }

  private div(className: string, text: string): HTMLDivElement {
    const n = document.createElement('div');
    n.className = className;
    n.textContent = text;
    return n;
  }

  private span(className: string, text: string): HTMLSpanElement {
    const n = document.createElement('span');
    n.className = className;
    n.textContent = text;
    return n;
  }

  public dispose(): void {
    this.unsubKeybinds();
    window.removeEventListener('keydown', this.onKeyDownBound, true);
    this.overlayEl.remove();
  }
}
