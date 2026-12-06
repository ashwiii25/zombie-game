export const CELL_SIZE = 2.0;

export interface ColliderAABB {
  id: string;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  enabled: boolean;
  dynamic: boolean;
  crouchPassable: boolean;
}

export interface GridBounds {
  cols: number;
  rows: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export class CollisionGrid {
  public readonly cellSize: number;
  public readonly cols: number;
  public readonly rows: number;

  private readonly wallCells: Uint8Array;
  private readonly staticColliders: ColliderAABB[] = [];
  private readonly dynamicColliders: ColliderAABB[] = [];
  private readonly colliderById = new Map<string, ColliderAABB>();
  private readonly scratchPush = { x: 0, z: 0 };

  constructor(cols: number, rows: number, cellSize = CELL_SIZE) {
    this.cols = cols;
    this.rows = rows;
    this.cellSize = cellSize;
    this.wallCells = new Uint8Array(cols * rows);
  }

  public setWallCell(gx: number, gz: number, isSolid = true): void {
    if (gx < 0 || gx >= this.cols || gz < 0 || gz >= this.rows) return;
    this.wallCells[gz * this.cols + gx] = isSolid ? 1 : 0;
  }

  public isWallCell(gx: number, gz: number): boolean {
    if (gx < 0 || gx >= this.cols || gz < 0 || gz >= this.rows) return true;
    return this.wallCells[gz * this.cols + gx] === 1;
  }

  public addAABB(
    id: string,
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    dynamic = false,
    crouchPassable = false
  ): void {
    const aabb: ColliderAABB = {
      id,
      minX: Math.min(minX, maxX),
      minZ: Math.min(minZ, maxZ),
      maxX: Math.max(minX, maxX),
      maxZ: Math.max(minZ, maxZ),
      enabled: true,
      dynamic,
      crouchPassable,
    };
    if (dynamic) {
      this.dynamicColliders.push(aabb);
    } else {
      this.staticColliders.push(aabb);
    }
    this.colliderById.set(id, aabb);
  }

  public setColliderEnabled(id: string, enabled: boolean): void {
    const col = this.colliderById.get(id);
    if (col) {
      col.enabled = enabled;
    }
  }

  public setColliderCrouchPassable(id: string, crouchPassable: boolean): void {
    const col = this.colliderById.get(id);
    if (col) {
      col.crouchPassable = crouchPassable;
    }
  }

  public overlapsColliderCircle(id: string, cx: number, cz: number, radius: number): boolean {
    const box = this.colliderById.get(id);
    if (!box) return false;
    const clampedX = cx < box.minX ? box.minX : cx > box.maxX ? box.maxX : cx;
    const clampedZ = cz < box.minZ ? box.minZ : cz > box.maxZ ? box.maxZ : cz;
    const dx = cx - clampedX;
    const dz = cz - clampedZ;
    return dx * dx + dz * dz < radius * radius;
  }

  public updateAABB(
    id: string,
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number
  ): void {
    const col = this.colliderById.get(id);
    if (!col) return;
    col.minX = Math.min(minX, maxX);
    col.minZ = Math.min(minZ, maxZ);
    col.maxX = Math.max(minX, maxX);
    col.maxZ = Math.max(minZ, maxZ);
  }

  public getWorldBounds(): GridBounds {
    return {
      cols: this.cols,
      rows: this.rows,
      minX: 0,
      minZ: 0,
      maxX: this.cols * this.cellSize,
      maxZ: this.rows * this.cellSize,
    };
  }

  /**
   * Resolves a 2D circle against wall cells, static prop AABBs, and dynamic door AABBs.
   * Iterative closest-point projection + corner-bevel resolution ensures smooth wall gliding
   * with zero allocations per frame.
   */
  public resolveCircle(
    inX: number,
    inZ: number,
    radius: number,
    out: { x: number; z: number },
    isCrouching = false
  ): void {
    let x = inX;
    let z = inZ;
    const cs = this.cellSize;
    const rSq = radius * radius;
    const iterations = 3;

    for (let iter = 0; iter < iterations; iter++) {
      const minGx = Math.max(0, Math.floor((x - radius) / cs) - 1);
      const maxGx = Math.min(this.cols - 1, Math.floor((x + radius) / cs) + 1);
      const minGz = Math.max(0, Math.floor((z - radius) / cs) - 1);
      const maxGz = Math.min(this.rows - 1, Math.floor((z + radius) / cs) + 1);

      for (let gz = minGz; gz <= maxGz; gz++) {
        const cellMinZ = gz * cs;
        const cellMaxZ = cellMinZ + cs;
        for (let gx = minGx; gx <= maxGx; gx++) {
          if (this.wallCells[gz * this.cols + gx] !== 1) continue;
          const cellMinX = gx * cs;
          const cellMaxX = cellMinX + cs;

          const cx = x < cellMinX ? cellMinX : x > cellMaxX ? cellMaxX : x;
          const cz = z < cellMinZ ? cellMinZ : z > cellMaxZ ? cellMaxZ : z;
          const dx = x - cx;
          const dz = z - cz;
          const distSq = dx * dx + dz * dz;

          if (distSq < rSq) {
            if (distSq > 1e-8) {
              const dist = Math.sqrt(distSq);
              const push = radius - dist;
              x += (dx / dist) * push;
              z += (dz / dist) * push;
            } else {
              const penLeft = x - cellMinX;
              const penRight = cellMaxX - x;
              const penTop = z - cellMinZ;
              const penBottom = cellMaxZ - z;
              const minPen = Math.min(penLeft, penRight, penTop, penBottom);
              if (minPen === penLeft) x = cellMinX - radius;
              else if (minPen === penRight) x = cellMaxX + radius;
              else if (minPen === penTop) z = cellMinZ - radius;
              else z = cellMaxZ + radius;
            }
          }
        }
      }

      for (let i = 0, len = this.staticColliders.length; i < len; i++) {
        const box = this.staticColliders[i];
        if (!box.enabled || (isCrouching && box.crouchPassable)) continue;
        if (
          x + radius <= box.minX ||
          x - radius >= box.maxX ||
          z + radius <= box.minZ ||
          z - radius >= box.maxZ
        ) {
          continue;
        }
        const res = this.pushOutAABB(x, z, radius, box);
        x = res.x;
        z = res.z;
      }

      for (let i = 0, len = this.dynamicColliders.length; i < len; i++) {
        const box = this.dynamicColliders[i];
        if (!box.enabled || (isCrouching && box.crouchPassable)) continue;
        if (
          x + radius <= box.minX ||
          x - radius >= box.maxX ||
          z + radius <= box.minZ ||
          z - radius >= box.maxZ
        ) {
          continue;
        }
        const res = this.pushOutAABB(x, z, radius, box);
        x = res.x;
        z = res.z;
      }
    }

    const maxW = this.cols * cs - radius;
    const maxH = this.rows * cs - radius;
    out.x = x < radius ? radius : x > maxW ? maxW : x;
    out.z = z < radius ? radius : z > maxH ? maxH : z;
  }

  private pushOutAABB(
    x: number,
    z: number,
    radius: number,
    box: ColliderAABB
  ): { x: number; z: number } {
    const cx = x < box.minX ? box.minX : x > box.maxX ? box.maxX : x;
    const cz = z < box.minZ ? box.minZ : z > box.maxZ ? box.maxZ : z;
    const dx = x - cx;
    const dz = z - cz;
    const distSq = dx * dx + dz * dz;

    if (distSq < radius * radius) {
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        this.scratchPush.x = x + (dx / dist) * push;
        this.scratchPush.z = z + (dz / dist) * push;
        return this.scratchPush;
      }
      const penLeft = x - box.minX;
      const penRight = box.maxX - x;
      const penTop = z - box.minZ;
      const penBottom = box.maxZ - z;
      const minPen = Math.min(penLeft, penRight, penTop, penBottom);
      if (minPen === penLeft) {
        this.scratchPush.x = box.minX - radius;
        this.scratchPush.z = z;
      } else if (minPen === penRight) {
        this.scratchPush.x = box.maxX + radius;
        this.scratchPush.z = z;
      } else if (minPen === penTop) {
        this.scratchPush.x = x;
        this.scratchPush.z = box.minZ - radius;
      } else {
        this.scratchPush.x = x;
        this.scratchPush.z = box.maxZ + radius;
      }
      return this.scratchPush;
    }

    this.scratchPush.x = x;
    this.scratchPush.z = z;
    return this.scratchPush;
  }

  /**
   * Counts solid walls and closed dynamic door colliders blocking line-of-sight between
   * (ax, az) and (bx, bz). Zero per-frame allocations.
   */
  public countWallOcclusion(ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.35) return 0;

    const stepSize = 0.28;
    const steps = Math.max(1, Math.floor(dist / stepSize));
    const invSteps = 1 / steps;
    const cs = this.cellSize;

    let wallHits = 0;
    let inWall = false;

    for (let i = 1; i < steps; i++) {
      const t = i * invSteps;
      const sx = ax + dx * t;
      const sz = az + dz * t;
      const gx = Math.floor(sx / cs);
      const gz = Math.floor(sz / cs);
      const solid = this.isWallCell(gx, gz);
      if (solid && !inWall) {
        wallHits++;
        inWall = true;
      } else if (!solid) {
        inWall = false;
      }
    }

    // Check closed dynamic doors along the segment (skip crouch-passable half-open shutters)
    for (let i = 0, len = this.dynamicColliders.length; i < len; i++) {
      const box = this.dynamicColliders[i];
      if (!box.enabled || box.crouchPassable) continue;
      if (this.segmentIntersectsAABB(ax, az, bx, bz, box)) {
        wallHits++;
      }
    }

    return wallHits;
  }

  private segmentIntersectsAABB(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    box: ColliderAABB
  ): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    let tmin = 0;
    let tmax = 1;

    if (Math.abs(dx) < 1e-6) {
      if (ax < box.minX || ax > box.maxX) return false;
    } else {
      const invD = 1 / dx;
      let t1 = (box.minX - ax) * invD;
      let t2 = (box.maxX - ax) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }

    if (Math.abs(dz) < 1e-6) {
      if (az < box.minZ || az > box.maxZ) return false;
    } else {
      const invD = 1 / dz;
      let t1 = (box.minZ - az) * invD;
      let t2 = (box.maxZ - az) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }

    return tmax >= 0 && tmin <= 1;
  }
}
