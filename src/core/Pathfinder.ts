import { CELL_SIZE, type CollisionGrid } from './CollisionGrid';

const _flankOffsets = new Float32Array(10);

export interface GridPoint {
  x: number;
  z: number;
}

export type DoorCellCostFn = (gx: number, gz: number) => number;

const DIRS: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1.0],
  [-1, 0, 1.0],
  [0, 1, 1.0],
  [0, -1, 1.0],
  [1, 1, 1.4142],
  [1, -1, 1.4142],
  [-1, 1, 1.4142],
  [-1, -1, 1.4142],
];

/**
 * Zero-allocation grid A* pathfinder with 8-directional movement, strict
 * no-diagonal-corner-cutting, closed-door traversal costing, and 250-node budget cap.
 */
export class Pathfinder {
  private readonly cols: number;
  private readonly rows: number;
  private readonly total: number;
  private readonly cellSize: number;

  // Pre-allocated scratch buffers (zero GC pressure per search)
  private readonly gScore: Float32Array;
  private readonly fScore: Float32Array;
  private readonly cameFrom: Int32Array;
  private readonly closedStamp: Uint32Array;
  private readonly openStamp: Uint32Array;
  private readonly openList: Int32Array;
  private readonly reversePath: Int32Array;
  private searchStamp = 1;

  constructor(
    private readonly grid: CollisionGrid,
    private readonly getDoorCost?: DoorCellCostFn
  ) {
    this.cols = grid.cols;
    this.rows = grid.rows;
    this.total = this.cols * this.rows;
    this.cellSize = grid.cellSize || CELL_SIZE;

    this.gScore = new Float32Array(this.total);
    this.fScore = new Float32Array(this.total);
    this.cameFrom = new Int32Array(this.total);
    this.closedStamp = new Uint32Array(this.total);
    this.openStamp = new Uint32Array(this.total);
    this.openList = new Int32Array(this.total);
    this.reversePath = new Int32Array(this.total);
  }

  public isCellWalkable(gx: number, gz: number): boolean {
    if (gx < 0 || gx >= this.cols || gz < 0 || gz >= this.rows) return false;
    if (this.grid.isWallCell(gx, gz)) return false;
    if (this.getDoorCost) {
      const cost = this.getDoorCost(gx, gz);
      if (!Number.isFinite(cost)) return false;
    }
    return true;
  }

  /**
   * Finds a path from (startX, startZ) to (goalX, goalZ) and writes world waypoints
   * into `outWaypoints` (reusing existing entries to avoid per-call allocations).
   * Returns the number of waypoints written.
   */
  public findPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    outWaypoints: GridPoint[],
    maxIterations = 250
  ): number {
    const cs = this.cellSize;
    const startGx = this.clampCol(Math.floor(startX / cs));
    const startGz = this.clampRow(Math.floor(startZ / cs));
    let goalGx = this.clampCol(Math.floor(goalX / cs));
    let goalGz = this.clampRow(Math.floor(goalZ / cs));

    if (!this.isCellWalkable(goalGx, goalGz)) {
      const nearest = this.findNearestWalkable(goalGx, goalGz);
      if (nearest === -1) return 0;
      goalGx = nearest % this.cols;
      goalGz = Math.floor(nearest / this.cols);
    }

    const startIdx = startGz * this.cols + startGx;
    const goalIdx = goalGz * this.cols + goalGx;

    if (startIdx === goalIdx) {
      this.writePoint(outWaypoints, 0, goalX, goalZ);
      return 1;
    }

    this.searchStamp++;
    if (this.searchStamp >= 0xfffffffe) {
      this.closedStamp.fill(0);
      this.openStamp.fill(0);
      this.searchStamp = 1;
    }
    const stamp = this.searchStamp;

    let openCount = 1;
    this.openList[0] = startIdx;
    this.openStamp[startIdx] = stamp;
    this.gScore[startIdx] = 0;
    this.fScore[startIdx] = this.octile(startGx, startGz, goalGx, goalGz);
    this.cameFrom[startIdx] = -1;

    let bestNode = startIdx;
    let bestH = this.fScore[startIdx];
    let iterations = 0;
    let found = false;

    while (openCount > 0 && iterations < maxIterations) {
      iterations++;

      // Find lowest fScore in openList (grid is <= 182 cells, linear scan is cache-hot & zero alloc)
      let bestPos = 0;
      let current = this.openList[0];
      let currentF = this.fScore[current];
      for (let i = 1; i < openCount; i++) {
        const idx = this.openList[i];
        const f = this.fScore[idx];
        if (f < currentF) {
          currentF = f;
          current = idx;
          bestPos = i;
        }
      }

      // Pop current from openList
      openCount--;
      this.openList[bestPos] = this.openList[openCount];
      this.closedStamp[current] = stamp;

      if (current === goalIdx) {
        bestNode = current;
        found = true;
        break;
      }

      const cx = current % this.cols;
      const cz = Math.floor(current / this.cols);
      const curG = this.gScore[current];

      for (let d = 0; d < 8; d++) {
        const dx = DIRS[d][0];
        const dz = DIRS[d][1];
        const nx = cx + dx;
        const nz = cz + dz;
        if (!this.isCellWalkable(nx, nz)) continue;

        // Strictly prohibit diagonal corner-cutting across walls or closed doors
        if (dx !== 0 && dz !== 0) {
          if (!this.isCellWalkable(cx + dx, cz) || !this.isCellWalkable(cx, cz + dz)) {
            continue;
          }
        }

        const nIdx = nz * this.cols + nx;
        if (this.closedStamp[nIdx] === stamp) continue;

        const doorMul = this.getDoorCost ? this.getDoorCost(nx, nz) : 1.0;
        const tentativeG = curG + DIRS[d][2] * doorMul;

        const inOpen = this.openStamp[nIdx] === stamp;
        if (!inOpen || tentativeG < this.gScore[nIdx]) {
          this.cameFrom[nIdx] = current;
          this.gScore[nIdx] = tentativeG;
          const h = this.octile(nx, nz, goalGx, goalGz);
          this.fScore[nIdx] = tentativeG + h;
          if (h < bestH) {
            bestH = h;
            bestNode = nIdx;
          }
          if (!inOpen) {
            this.openStamp[nIdx] = stamp;
            this.openList[openCount++] = nIdx;
          }
        }
      }
    }

    const endNode = found ? goalIdx : bestNode;
    let revLen = 0;
    let trace = endNode;
    while (trace !== -1 && trace !== startIdx && revLen < this.total) {
      this.reversePath[revLen++] = trace;
      trace = this.cameFrom[trace];
    }

    let count = 0;
    for (let i = revLen - 1; i >= 0; i--) {
      const idx = this.reversePath[i];
      const gx = idx % this.cols;
      const gz = Math.floor(idx / this.cols);
      if (i === 0 && found) {
        this.writePoint(outWaypoints, count++, goalX, goalZ);
      } else {
        this.writePoint(outWaypoints, count++, gx * cs + cs * 0.5, gz * cs + cs * 0.5);
      }
    }
    return count;
  }

  /**
   * Computes a walkable flanking cell behind or to the side of the player for the Stalker archetype.
   */
  public findFlankTarget(
    playerX: number,
    playerZ: number,
    playerFwdX: number,
    playerFwdZ: number,
    out: GridPoint
  ): boolean {
    const cs = this.cellSize;
    // Sample candidates behind (-fwd) and flanking left/right behind the player (zero allocations)
    const rightX = -playerFwdZ;
    const rightZ = playerFwdX;
    _flankOffsets[0] = -playerFwdX * 4.5;
    _flankOffsets[1] = -playerFwdZ * 4.5;
    _flankOffsets[2] = -playerFwdX * 3.5 + rightX * 3.0;
    _flankOffsets[3] = -playerFwdZ * 3.5 + rightZ * 3.0;
    _flankOffsets[4] = -playerFwdX * 3.5 - rightX * 3.0;
    _flankOffsets[5] = -playerFwdZ * 3.5 - rightZ * 3.0;
    _flankOffsets[6] = rightX * 4.2;
    _flankOffsets[7] = rightZ * 4.2;
    _flankOffsets[8] = -rightX * 4.2;
    _flankOffsets[9] = -rightZ * 4.2;

    for (let i = 0; i < 10; i += 2) {
      const tx = playerX + _flankOffsets[i];
      const tz = playerZ + _flankOffsets[i + 1];
      const gx = Math.floor(tx / cs);
      const gz = Math.floor(tz / cs);
      if (this.isCellWalkable(gx, gz)) {
        out.x = gx * cs + cs * 0.5;
        out.z = gz * cs + cs * 0.5;
        return true;
      }
    }
    return false;
  }

  private findNearestWalkable(gx: number, gz: number): number {
    for (let r = 1; r <= 2; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = gx + dx;
          const nz = gz + dz;
          if (this.isCellWalkable(nx, nz)) return nz * this.cols + nx;
        }
      }
    }
    return -1;
  }

  private octile(ax: number, az: number, bx: number, bz: number): number {
    const dx = Math.abs(ax - bx);
    const dz = Math.abs(az - bz);
    return dx > dz ? dx + 0.4142 * dz : dz + 0.4142 * dx;
  }

  private clampCol(gx: number): number {
    return gx < 0 ? 0 : gx >= this.cols ? this.cols - 1 : gx;
  }

  private clampRow(gz: number): number {
    return gz < 0 ? 0 : gz >= this.rows ? this.rows - 1 : gz;
  }

  private writePoint(arr: GridPoint[], index: number, x: number, z: number): void {
    if (index < arr.length) {
      arr[index].x = x;
      arr[index].z = z;
    } else {
      arr.push({ x, z });
    }
  }
}
