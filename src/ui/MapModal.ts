import { CELL_SIZE } from '../core/CollisionGrid';
import type { HospitalZoneId } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';
import type { ObjectiveDirector } from '../horror/ObjectiveDirector';
import type { Inventory } from '../player/Inventory';
import type { HidingSpotSpec } from '../world/HidingSpot';
import type { LevelBuilder } from '../world/LevelBuilder';
import {
  BOLT_CUTTERS_POS,
  DOORS,
  EMERGENCY_FUSE_POS,
  EXIT_SHUTTER_POS,
  HOSPITAL_GRID,
  HOSPITAL_ZONES,
  MAP_COLS,
  MAP_ROWS,
  MORGUE_KEYCARD_POS,
  PISTOL_PICKUP_POS,
  TUNNEL_BREAKERS,
} from '../world/MapData';
import type { MapDiscovery } from '../world/MapDiscovery';

export interface MapPlayerPose {
  x: number;
  z: number;
  fwdX: number;
  fwdZ: number;
  hasPistol: boolean;
}

const ZONE_SHORT_LABELS: Record<HospitalZoneId, string> = {
  z1_ward: 'WARD 104',
  z2_er: 'EMERGENCY DEPT',
  z3_morgue: 'UNDERGROUND MORGUE',
  z4_tunnels: 'MAINTENANCE TUNNELS',
  z5_exit: 'SOUTH EXIT',
};

const CANVAS_W = 420;
const CANVAS_H = 610;
const PAD_LEFT = 22;
const PAD_TOP = 18;
const CELL_PX = 16; // 14*16 = 224w, 36*16 = 576h -> leaves crisp 174px architectural label margin on right!

/**
 * Physical St. Jude General Evacuation Blueprint Map.
 * Renders onto Canvas 2D strictly while open (at 10Hz) — zero cost during 3D gameplay.
 */
export class MapModal {
  private readonly overlayEl: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly objectiveEl: HTMLParagraphElement;
  private readonly footerLeadEl: HTMLDivElement;
  private readonly footerStatusEl: HTMLDivElement;
  private readonly breakerNoteEl: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly unsubKeybinds: () => void;

  private openState = false;
  private refreshAccum = 0;

  constructor(
    container: HTMLElement,
    private readonly discovery: MapDiscovery,
    private readonly level: LevelBuilder,
    private readonly inventory: Inventory,
    private readonly objectiveDirector: ObjectiveDirector,
    private readonly hidingSpots: readonly HidingSpotSpec[],
    private readonly getPlayerPose: () => MapPlayerPose,
    private readonly onClose: () => void,
    private readonly onPaperSound: (pitch: number) => void
  ) {
    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'df-doc-overlay';

    const sheet = document.createElement('div');
    sheet.className = 'df-blueprint-sheet';

    // Stamped hospital header
    const head = document.createElement('div');
    head.className = 'df-paper-head';
    head.append(
      this.span('df-paper-stamp', 'ST. JUDE GENERAL — EMERGENCY EVACUATION PLAN'),
      this.span('df-paper-code', 'FLOOR B1–01 // N ↑')
    );

    const body = document.createElement('div');
    body.className = 'df-map-body';

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'df-map-canvas-wrap';
    this.canvas = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = CANVAS_W * dpr;
    this.canvas.height = CANVAS_H * dpr;
    this.canvas.className = 'df-map-canvas';
    this.ctx = this.canvas.getContext('2d');
    if (this.ctx) this.ctx.scale(dpr, dpr);
    canvasWrap.appendChild(this.canvas);

    // Side margin notes, breaker tally, legend & handwritten lead
    const aside = document.createElement('div');
    aside.className = 'df-map-aside';

    const leadSec = document.createElement('div');
    leadSec.className = 'df-map-aside-sec';
    leadSec.appendChild(this.div('df-map-aside-k', 'MARGIN NOTE // CURRENT LEAD'));
    this.objectiveEl = document.createElement('p');
    this.objectiveEl.className = 'df-map-objective';
    leadSec.appendChild(this.objectiveEl);

    this.breakerNoteEl = this.div('df-map-aside-sec df-map-breakers');

    const legendSec = document.createElement('div');
    legendSec.className = 'df-map-aside-sec';
    legendSec.appendChild(this.div('df-map-aside-k', 'MAP SYMBOLS'));
    const legendRows: ReadonlyArray<[string, string, string]> = [
      ['df-leg-red', '✕', 'Sealed / Unpowered Door'],
      ['df-leg-ink', '/', 'Unlocked / Open Door'],
      ['df-leg-ink', '□', 'Hiding Locker / Bed'],
      ['df-leg-ink', '○', 'Key Item (Struck = Taken)'],
      ['df-leg-red', '◌?', 'Penciled Search Lead'],
      ['df-leg-ink', '✓', 'Engaged Tunnel Breaker'],
      ['df-leg-red', '➤', 'Current Position & Facing'],
    ];
    for (const [cls, sym, desc] of legendRows) {
      const row = this.div('df-map-leg-row');
      row.append(this.span(`df-map-leg-sym ${cls}`, sym), this.span('df-map-leg-txt', desc));
      legendSec.appendChild(row);
    }

    const foot = document.createElement('div');
    foot.className = 'df-paper-foot df-map-foot';
    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'df-paper-close';
    this.closeBtn.textContent = `FOLD MAP  [${keybinds.getLabel('toggleMap')} / ESC]`;
    this.closeBtn.addEventListener('click', () => this.close());
    foot.append(this.span('df-paper-foot-note', 'SCALE 1 : 125'), this.closeBtn);

    aside.append(leadSec, this.breakerNoteEl, legendSec, foot);
    body.append(canvasWrap, aside);

    // Bottom architectural objective & key-item status footer across the blueprint margin
    const objFooter = this.div('df-map-obj-footer');
    this.footerLeadEl = this.div('df-map-footer-lead');
    this.footerStatusEl = this.div('df-map-footer-status');
    objFooter.append(this.footerLeadEl, this.footerStatusEl);

    sheet.append(head, body, objFooter);
    this.overlayEl.appendChild(sheet);
    container.appendChild(this.overlayEl);

    this.overlayEl.addEventListener('click', (e) => {
      if (e.target === this.overlayEl) this.close();
    });

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.openState) return;
      if (e.code === 'Escape' || e.code === keybinds.getCode('toggleMap')) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    };
    window.addEventListener('keydown', this.onKeyDownBound, true);
    this.unsubKeybinds = keybinds.onChange(() => {
      this.closeBtn.textContent = `FOLD MAP  [${keybinds.getLabel('toggleMap')} / ESC]`;
    });
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public open(): void {
    if (this.openState) return;
    this.openState = true;
    this.refreshAccum = 0;
    this.onPaperSound(0.92);
    this.render();
    this.overlayEl.classList.add('is-open');
  }

  public close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.overlayEl.classList.remove('is-open');
    this.onPaperSound(1.12);
    this.onClose();
  }

  /** Called from App frame loop: zero work when closed, throttled to 10Hz while open. */
  public update(dt: number): void {
    if (!this.openState) return;
    this.refreshAccum += dt;
    if (this.refreshAccum >= 0.1) {
      this.refreshAccum = 0;
      this.render();
    }
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const pose = this.getPlayerPose();

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    // 1. Faint blueprint drafting frame & subtle guide hairlines across whole sheet
    const mapW = MAP_COLS * CELL_PX;
    const mapH = MAP_ROWS * CELL_PX;
    ctx.strokeStyle = 'rgba(42, 36, 30, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD_LEFT - 4, PAD_TOP - 4, mapW + 8, mapH + 8);

    ctx.strokeStyle = 'rgba(48, 42, 36, 0.06)';
    for (let c = 1; c < MAP_COLS; c++) {
      const x = PAD_LEFT + c * CELL_PX + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, PAD_TOP);
      ctx.lineTo(x, PAD_TOP + mapH);
      ctx.stroke();
    }
    for (let r = 1; r < MAP_ROWS; r++) {
      const y = PAD_TOP + r * CELL_PX + 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, y);
      ctx.lineTo(PAD_LEFT + mapW, y);
      ctx.stroke();
    }

    // 2. Subtle warm pen-light radial glow around player's current coordinates
    const pCanvasX = PAD_LEFT + (pose.x / CELL_SIZE) * CELL_PX;
    const pCanvasY = PAD_TOP + (pose.z / CELL_SIZE) * CELL_PX;
    const glow = ctx.createRadialGradient(pCanvasX, pCanvasY, 6, pCanvasX, pCanvasY, 108);
    glow.addColorStop(0, 'rgba(255, 244, 212, 0.34)');
    glow.addColorStop(0.55, 'rgba(255, 238, 198, 0.12)');
    glow.addColorStop(1, 'rgba(255, 238, 198, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(PAD_LEFT, PAD_TOP, mapW, mapH);

    // 3. Draw explored floor cells, crosshatched explored solid walls, and smudged unexplored fog
    for (let gz = 0; gz < MAP_ROWS; gz++) {
      const rowStr = HOSPITAL_GRID[gz];
      const py = PAD_TOP + gz * CELL_PX;
      for (let gx = 0; gx < MAP_COLS; gx++) {
        const px = PAD_LEFT + gx * CELL_PX;
        if (!this.discovery.isExplored(gx, gz)) {
          // Subtle smudged blank blueprint tone on unexplored cells
          ctx.fillStyle = 'rgba(132, 122, 104, 0.14)';
          ctx.fillRect(px, py, CELL_PX, CELL_PX);
          continue;
        }
        const isWall = rowStr[gx] === '#';
        if (isWall) {
          ctx.fillStyle = 'rgba(34, 30, 26, 0.18)';
          ctx.fillRect(px, py, CELL_PX, CELL_PX);
          // Architectural diagonal hatching
          ctx.strokeStyle = 'rgba(32, 28, 24, 0.34)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(px + 2, py + CELL_PX - 2);
          ctx.lineTo(px + CELL_PX - 2, py + 2);
          ctx.moveTo(px + 2, py + CELL_PX * 0.5);
          ctx.lineTo(px + CELL_PX * 0.5, py + 2);
          ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(246, 240, 226, 0.32)';
          ctx.fillRect(px, py, CELL_PX, CELL_PX);
        }
      }
    }

    // 4. Crisp charcoal architectural ink outlines along floor-to-wall boundaries
    ctx.strokeStyle = '#1f1b18';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    for (let gz = 0; gz < MAP_ROWS; gz++) {
      const py = PAD_TOP + gz * CELL_PX;
      for (let gx = 0; gx < MAP_COLS; gx++) {
        if (!this.discovery.isExplored(gx, gz) || HOSPITAL_GRID[gz][gx] === '#') continue;
        const px = PAD_LEFT + gx * CELL_PX;
        if (gz === 0 || HOSPITAL_GRID[gz - 1][gx] === '#') {
          ctx.moveTo(px, py);
          ctx.lineTo(px + CELL_PX, py);
        }
        if (gz === MAP_ROWS - 1 || HOSPITAL_GRID[gz + 1][gx] === '#') {
          ctx.moveTo(px, py + CELL_PX);
          ctx.lineTo(px + CELL_PX, py + CELL_PX);
        }
        if (gx === 0 || HOSPITAL_GRID[gz][gx - 1] === '#') {
          ctx.moveTo(px, py);
          ctx.lineTo(px, py + CELL_PX);
        }
        if (gx === MAP_COLS - 1 || HOSPITAL_GRID[gz][gx + 1] === '#') {
          ctx.moveTo(px + CELL_PX, py);
          ctx.lineTo(px + CELL_PX, py + CELL_PX);
        }
      }
    }
    ctx.stroke();

    // 5. Explored Hiding Lockers / Beds (subtle hollow squares)
    ctx.strokeStyle = 'rgba(32, 28, 24, 0.78)';
    ctx.lineWidth = 1.2;
    for (const spot of this.hidingSpots) {
      if (!this.discovery.isWorldPosExplored(spot.exitPos.x, spot.exitPos.z)) continue;
      const sx = PAD_LEFT + (spot.meshPos.x / CELL_SIZE) * CELL_PX;
      const sy = PAD_TOP + (spot.meshPos.z / CELL_SIZE) * CELL_PX;
      ctx.strokeRect(sx - 3, sy - 3, 6, 6);
    }

    // 6. Dynamic Doors (dried-red X if locked, charcoal slash if unlocked)
    for (const d of DOORS) {
      const gx = Math.floor(d.x / CELL_SIZE);
      const gz = Math.floor(d.z / CELL_SIZE);
      const seen =
        this.discovery.isExplored(gx, gz) ||
        this.discovery.isExplored(gx, gz - 1) ||
        this.discovery.isExplored(gx, gz + 1) ||
        this.discovery.isExplored(gx - 1, gz) ||
        this.discovery.isExplored(gx + 1, gz);
      if (!seen) continue;

      const dx = PAD_LEFT + (d.x / CELL_SIZE) * CELL_PX;
      const dy = PAD_TOP + (d.z / CELL_SIZE) * CELL_PX;
      const status = this.level.getDoorStatus(d.id);
      const locked = status ? status.locked : d.locked;

      if (locked) {
        ctx.strokeStyle = '#8b1e19';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(dx - 5, dy - 5);
        ctx.lineTo(dx + 5, dy + 5);
        ctx.moveTo(dx + 5, dy - 5);
        ctx.lineTo(dx - 5, dy + 5);
        ctx.stroke();
      } else {
        ctx.strokeStyle = '#2b2622';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(dx - 4.5, dy + 3.5);
        ctx.lineTo(dx + 4.5, dy - 3.5);
        ctx.stroke();
      }
    }

    // Main Emergency Exit Shutter line at z = 68.0
    if (this.discovery.isZoneEntered('z5_exit')) {
      const shX = PAD_LEFT + ((EXIT_SHUTTER_POS.x - EXIT_SHUTTER_POS.width * 0.5) / CELL_SIZE) * CELL_PX;
      const shY = PAD_TOP + (EXIT_SHUTTER_POS.z / CELL_SIZE) * CELL_PX;
      const shW = (EXIT_SHUTTER_POS.width / CELL_SIZE) * CELL_PX;
      ctx.strokeStyle = this.level.climaxActive ? '#2d4a36' : '#8b1e19';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(shX, shY);
      ctx.lineTo(shX + shW, shY);
      ctx.stroke();
    }

    // 7. Discovered Key Items (crossed out once collected)
    const keyMarkers: ReadonlyArray<{ x: number; z: number; tag: string; taken: boolean }> = [
      {
        x: EMERGENCY_FUSE_POS.x,
        z: EMERGENCY_FUSE_POS.z,
        tag: 'FUSE',
        taken: this.inventory.hasKeyItem('fuse_30a') || this.inventory.breakerZ1Powered,
      },
      {
        x: PISTOL_PICKUP_POS.x,
        z: PISTOL_PICKUP_POS.z,
        tag: '9MM',
        taken: pose.hasPistol,
      },
      {
        x: MORGUE_KEYCARD_POS.x,
        z: MORGUE_KEYCARD_POS.z,
        tag: 'CARD',
        taken: this.inventory.hasKeyItem('morgue_keycard') || this.inventory.morgueUnlocked,
      },
      {
        x: BOLT_CUTTERS_POS.x,
        z: BOLT_CUTTERS_POS.z,
        tag: 'CUT',
        taken: this.inventory.hasKeyItem('bolt_cutters') || this.inventory.tunnelsUnlocked,
      },
    ];

    ctx.font = '8.5px "Share Tech Mono", monospace';
    for (const km of keyMarkers) {
      if (!this.discovery.isWorldPosExplored(km.x, km.z)) continue;
      const ix = PAD_LEFT + (km.x / CELL_SIZE) * CELL_PX;
      const iy = PAD_TOP + (km.z / CELL_SIZE) * CELL_PX;
      ctx.strokeStyle = km.taken ? 'rgba(38, 34, 30, 0.45)' : '#1e1a17';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(ix, iy, 3.2, 0, Math.PI * 2);
      ctx.stroke();
      if (km.taken) {
        ctx.beginPath();
        ctx.moveTo(ix - 5, iy - 3);
        ctx.lineTo(ix + 5, iy + 3);
        ctx.stroke();
      }
      ctx.fillStyle = km.taken ? 'rgba(38, 34, 30, 0.45)' : '#211d19';
      ctx.fillText(km.tag, ix + 5, iy + 3);
    }

    // 8. Zone 4 Tunnel Breakers (pencil checkmarks once Zone 4 entered)
    const z4Entered = this.discovery.isZoneEntered('z4_tunnels');
    if (z4Entered) {
      for (let i = 0; i < TUNNEL_BREAKERS.length; i++) {
        const tb = TUNNEL_BREAKERS[i];
        const flipped = this.inventory.tunnelBreakersFlipped.has(tb.id);
        const bx = PAD_LEFT + (tb.x / CELL_SIZE) * CELL_PX;
        const by = PAD_TOP + (tb.z / CELL_SIZE) * CELL_PX;
        ctx.strokeStyle = flipped ? '#264430' : '#8b1e19';
        ctx.lineWidth = 1.6;
        if (flipped) {
          ctx.beginPath();
          ctx.moveTo(bx - 4, by);
          ctx.lineTo(bx - 1, by + 3.5);
          ctx.lineTo(bx + 5, by - 4);
          ctx.stroke();
        } else {
          ctx.strokeRect(bx - 3, by - 3, 6, 6);
        }
      }
    }

    // 9. Right-margin architectural zone callouts (appear once each zone is entered)
    const labelX = PAD_LEFT + mapW + 14;
    for (const z of HOSPITAL_ZONES) {
      if (!this.discovery.isZoneEntered(z.id)) continue;
      const topY = PAD_TOP + z.minRow * CELL_PX + 2;
      const botY = PAD_TOP + (z.maxRow + 1) * CELL_PX - 2;
      const midY = (topY + botY) * 0.5;
      const isCurrent = this.inventory.currentZoneId === z.id;

      ctx.strokeStyle = isCurrent ? 'rgba(139, 30, 25, 0.55)' : 'rgba(40, 35, 30, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(labelX - 6, topY);
      ctx.lineTo(labelX - 2, topY);
      ctx.lineTo(labelX - 2, botY);
      ctx.lineTo(labelX - 6, botY);
      ctx.stroke();

      ctx.fillStyle = isCurrent ? '#7a1c17' : 'rgba(30, 26, 22, 0.76)';
      ctx.font = '10.5px "Special Elite", monospace';
      ctx.fillText(ZONE_SHORT_LABELS[z.id], labelX + 3, midY + 3);
    }

    // 9B. Unlocked Penciled Search Leads (visible even through unexplored fog-of-war)
    this.drawPenciledLeads(ctx);

    // 9C. Stamped Blueprint Compass Rose in Top-Right Margin
    this.drawCompassRose(ctx, CANVAS_W - 44, 44);

    // 10. Crisp Red Pencil Circle & Directional Facing Arrow for Player
    const angle = Math.atan2(pose.fwdZ, pose.fwdX);
    ctx.save();
    ctx.translate(pCanvasX, pCanvasY);
    ctx.strokeStyle = '#991f19';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 5.4, 0, Math.PI * 2);
    ctx.stroke();

    ctx.rotate(angle);
    ctx.fillStyle = '#991f19';
    ctx.beginPath();
    ctx.moveTo(9.5, 0);
    ctx.lineTo(2.5, -3.6);
    ctx.lineTo(4.0, 0);
    ctx.lineTo(2.5, 3.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Update right-column scribble, breaker checklist & bottom blueprint objective footer
    const liveLead = this.objectiveDirector.getCurrentObjectiveText();
    this.objectiveEl.textContent = liveLead;
    this.footerLeadEl.textContent = `CURRENT LEAD:  ${liveLead}`;
    this.renderKeyItemFooter(z4Entered);
    this.renderBreakerChecklist(z4Entered);
  }

  private drawPenciledLeads(ctx: CanvasRenderingContext2D): void {
    const { items, count } = this.objectiveDirector.getMapLeads();
    if (count === 0) return;

    ctx.save();
    for (let i = 0; i < count; i++) {
      const lead = items[i];
      const cx = PAD_LEFT + (lead.x / CELL_SIZE) * CELL_PX;
      const cy = PAD_TOP + (lead.z / CELL_SIZE) * CELL_PX;
      const rPx = Math.max(10, Math.min(26, (lead.radiusM / CELL_SIZE) * CELL_PX));

      if (lead.completed) {
        // Muted graphite circle with crisp completed checkmark
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(44, 48, 42, 0.36)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(cx, cy, rPx * 0.72, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.strokeStyle = 'rgba(38, 68, 48, 0.78)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx - 4.5, cy);
        ctx.lineTo(cx - 1.2, cy + 3.8);
        ctx.lineTo(cx + 5.2, cy - 4.2);
        ctx.stroke();
        continue;
      }

      // Faint crimson-graphite hand-drawn dashed search ring + "?" tag
      ctx.fillStyle = 'rgba(138, 32, 26, 0.065)';
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.fill();

      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(138, 32, 26, 0.72)';
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rPx, rPx * 0.92, -0.18, 0, Math.PI * 2);
      ctx.stroke();

      // Secondary offset pencil pass for tactile hand-sketched quality
      ctx.strokeStyle = 'rgba(62, 34, 28, 0.32)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.ellipse(cx + 0.8, cy - 0.6, rPx + 1.1, rPx * 0.88, 0.14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#7e1e19';
      ctx.font = '10px "Special Elite", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', cx, cy + 0.5);

      ctx.font = '8px "Share Tech Mono", monospace';
      ctx.fillStyle = 'rgba(116, 28, 24, 0.86)';
      ctx.fillText(lead.label, cx, cy - rPx - 6);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    ctx.restore();
  }

  private drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const r = 18;
    ctx.save();
    ctx.translate(cx, cy);

    // Outer drafting ring
    ctx.strokeStyle = 'rgba(34, 29, 24, 0.32)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    // Inner crosshairs
    ctx.strokeStyle = 'rgba(34, 29, 24, 0.42)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(-r + 3, 0);
    ctx.lineTo(r - 3, 0);
    ctx.moveTo(0, -r + 3);
    ctx.lineTo(0, r - 3);
    ctx.stroke();

    // Crimson-ink North pointer triangle
    ctx.fillStyle = '#8b1e19';
    ctx.beginPath();
    ctx.moveTo(0, -r + 1);
    ctx.lineTo(-3.4, -2);
    ctx.lineTo(3.4, -2);
    ctx.closePath();
    ctx.fill();

    // Charcoal South tail
    ctx.fillStyle = 'rgba(34, 29, 24, 0.58)';
    ctx.beginPath();
    ctx.moveTo(0, r - 2);
    ctx.lineTo(-2.6, 2);
    ctx.lineTo(2.6, 2);
    ctx.closePath();
    ctx.fill();

    // Cardinal stamps
    ctx.font = '8.5px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#8b1e19';
    ctx.fillText('N', 0, -r - 7);
    ctx.fillStyle = 'rgba(34, 29, 24, 0.72)';
    ctx.fillText('S', 0, r + 7);
    ctx.fillText('E', r + 7, 0.5);
    ctx.fillText('W', -r - 7, 0.5);
    ctx.restore();
  }

  private renderKeyItemFooter(z4Entered: boolean): void {
    const fuseState = this.inventory.breakerZ1Powered
      ? 'USED'
      : this.inventory.hasKeyItem('fuse_30a')
        ? 'HELD'
        : '—';
    const cardState = this.inventory.morgueUnlocked
      ? 'USED'
      : this.inventory.hasKeyItem('morgue_keycard')
        ? 'HELD'
        : '—';
    const cutState = this.inventory.tunnelsUnlocked
      ? 'USED'
      : this.inventory.hasKeyItem('bolt_cutters')
        ? 'HELD'
        : '—';
    const breakerSeg =
      z4Entered || this.inventory.tunnelBreakersFlipped.size > 0
        ? `   ·   BREAKERS: ${this.inventory.tunnelBreakersFlipped.size}/3`
        : '';

    this.footerStatusEl.textContent =
      `30A FUSE: ${fuseState}   ·   MORGUE KEYCARD: ${cardState}   ·   BOLT CUTTERS: ${cutState}${breakerSeg}`;
  }

  private renderBreakerChecklist(z4Entered: boolean): void {
    if (!z4Entered) {
      this.breakerNoteEl.style.display = 'none';
      return;
    }
    this.breakerNoteEl.style.display = '';
    const count = this.inventory.tunnelBreakersFlipped.size;
    this.breakerNoteEl.innerHTML = '';
    this.breakerNoteEl.appendChild(
      this.div('df-map-aside-k', `AUXILIARY BREAKERS  (${count}/3)`)
    );
    for (let i = 0; i < TUNNEL_BREAKERS.length; i++) {
      const tb = TUNNEL_BREAKERS[i];
      const done = this.inventory.tunnelBreakersFlipped.has(tb.id);
      const row = this.div(`df-map-breaker-row${done ? ' is-done' : ''}`);
      row.textContent = `${done ? '✓' : '☐'}  ${tb.label}`;
      this.breakerNoteEl.appendChild(row);
    }
  }

  private div(className: string, text?: string): HTMLDivElement {
    const n = document.createElement('div');
    n.className = className;
    if (text !== undefined) n.textContent = text;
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
