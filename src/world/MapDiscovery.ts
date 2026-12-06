import { CELL_SIZE, type CollisionGrid } from '../core/CollisionGrid';
import type { HospitalZoneId } from '../core/EventBus';
import { getZoneForRow, HOSPITAL_ZONES, MAP_COLS, MAP_ROWS } from './MapData';

const REVEAL_RADIUS_M = 4.5;
const REVEAL_RADIUS_SQ = REVEAL_RADIUS_M * REVEAL_RADIUS_M;
const MOVE_THRESHOLD_SQ = 0.52 * 0.52;

/**
 * Lightweight Uint8Array fog-of-war exploration tracker matching CollisionGrid (14 x 36).
 * Zero per-frame allocations; only runs LOS checks when the player moves >= 0.52m.
 */
export class MapDiscovery {
  public readonly cols = MAP_COLS;
  public readonly rows = MAP_ROWS;
  public readonly explored: Uint8Array;

  private lastRevealX = -999;
  private lastRevealZ = -999;
  private dirtyRevision = 1;

  constructor() {
    this.explored = new Uint8Array(this.cols * this.rows);
  }

  public getRevision(): number {
    return this.dirtyRevision;
  }

  public isExplored(gx: number, gz: number): boolean {
    if (gx < 0 || gx >= this.cols || gz < 0 || gz >= this.rows) return false;
    return this.explored[gz * this.cols + gx] === 1;
  }

  public isWorldPosExplored(x: number, z: number): boolean {
    const gx = Math.floor(x / CELL_SIZE);
    const gz = Math.floor(z / CELL_SIZE);
    return this.isExplored(gx, gz);
  }

  public isZoneEntered(zoneId: HospitalZoneId): boolean {
    const meta = HOSPITAL_ZONES.find((z) => z.id === zoneId);
    if (!meta) return false;
    for (let gz = meta.minRow; gz <= meta.maxRow; gz++) {
      const rowOffset = gz * this.cols;
      for (let gx = 0; gx < this.cols; gx++) {
        if (this.explored[rowOffset + gx] === 1 && getZoneForRow(gz) === zoneId) {
          return true;
        }
      }
    }
    return false;
  }

  public reset(): void {
    this.explored.fill(0);
    this.lastRevealX = -999;
    this.lastRevealZ = -999;
    this.dirtyRevision++;
  }

  /**
   * Marks open floor tiles within 4.5m unobstructed line-of-sight as explored,
   * plus their immediately bordering architectural wall cells.
   */
  public revealAround(px: number, pz: number, grid: CollisionGrid, force = false): void {
    if (!force) {
      const dx = px - this.lastRevealX;
      const dz = pz - this.lastRevealZ;
      if (dx * dx + dz * dz < MOVE_THRESHOLD_SQ) return;
    }
    this.lastRevealX = px;
    this.lastRevealZ = pz;

    const pGx = Math.floor(px / CELL_SIZE);
    const pGz = Math.floor(pz / CELL_SIZE);
    const rCells = Math.ceil(REVEAL_RADIUS_M / CELL_SIZE);
    const minGx = Math.max(0, pGx - rCells);
    const maxGx = Math.min(this.cols - 1, pGx + rCells);
    const minGz = Math.max(0, pGz - rCells);
    const maxGz = Math.min(this.rows - 1, pGz + rCells);

    let changed = false;

    for (let gz = minGz; gz <= maxGz; gz++) {
      const cz = (gz + 0.5) * CELL_SIZE;
      for (let gx = minGx; gx <= maxGx; gx++) {
        if (grid.isWallCell(gx, gz)) continue;
        const cx = (gx + 0.5) * CELL_SIZE;
        const ddx = cx - px;
        const ddz = cz - pz;
        if (ddx * ddx + ddz * ddz > REVEAL_RADIUS_SQ) continue;

        if (grid.countWallOcclusion(px, pz, cx, cz) > 0) continue;

        const idx = gz * this.cols + gx;
        if (this.explored[idx] === 0) {
          this.explored[idx] = 1;
          changed = true;
        }

        // Reveal adjacent wall cells so room outlines draw crisply around explored floors
        for (let oz = -1; oz <= 1; oz++) {
          const nz = gz + oz;
          if (nz < 0 || nz >= this.rows) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = gx + ox;
            if (nx < 0 || nx >= this.cols) continue;
            if (!grid.isWallCell(nx, nz)) continue;
            const wIdx = nz * this.cols + nx;
            if (this.explored[wIdx] === 0) {
              this.explored[wIdx] = 1;
              changed = true;
            }
          }
        }
      }
    }

    if (changed) {
      this.dirtyRevision++;
    }
  }

  /** Packs the 504-tile bitmask into a compact hex string for localStorage checkpoints. */
  public serializeHex(): string {
    const byteLen = Math.ceil(this.explored.length / 8);
    let out = '';
    for (let b = 0; b < byteLen; b++) {
      let byte = 0;
      const base = b * 8;
      for (let bit = 0; bit < 8; bit++) {
        if (base + bit < this.explored.length && this.explored[base + bit] === 1) {
          byte |= 1 << bit;
        }
      }
      out += (byte < 16 ? '0' : '') + byte.toString(16);
    }
    return out;
  }

  /** Restores the explored bitmask from a checkpoint hex string. */
  public deserializeHex(hex: string | undefined): void {
    this.explored.fill(0);
    this.lastRevealX = -999;
    this.lastRevealZ = -999;
    if (!hex || typeof hex !== 'string') {
      this.dirtyRevision++;
      return;
    }
    const maxBytes = Math.min(Math.floor(hex.length / 2), Math.ceil(this.explored.length / 8));
    for (let b = 0; b < maxBytes; b++) {
      const byte = parseInt(hex.slice(b * 2, b * 2 + 2), 16);
      if (Number.isNaN(byte)) continue;
      const base = b * 8;
      for (let bit = 0; bit < 8; bit++) {
        if (base + bit < this.explored.length) {
          this.explored[base + bit] = (byte & (1 << bit)) !== 0 ? 1 : 0;
        }
      }
    }
    this.dirtyRevision++;
  }
}
