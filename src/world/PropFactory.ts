import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldTextures } from './TextureFactory';

export type MaterialBucket =
  | 'paintedSteel'
  | 'chrome'
  | 'rustMetal'
  | 'wood'
  | 'fabric'
  | 'darkTrim'
  | 'plastic'
  | 'fireRed'
  | 'glassGlint';

export interface PropMaterials {
  paintedSteel: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  rustMetal: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  fabric: THREE.MeshStandardMaterial;
  darkTrim: THREE.MeshStandardMaterial;
  plastic: THREE.MeshStandardMaterial;
  fireRed: THREE.MeshStandardMaterial;
  glassGlint: THREE.MeshStandardMaterial;
  wiredGlass: THREE.MeshStandardMaterial;
}

export function createPropMaterials(textures: WorldTextures): PropMaterials {
  return {
    paintedSteel: new THREE.MeshStandardMaterial({
      color: 0x7b8888,
      map: textures.metalDoor.map,
      normalMap: textures.metalDoor.normalMap,
      roughnessMap: textures.metalDoor.roughnessMap,
      roughness: 0.76,
      metalness: 0.45,
    }),
    // Brushed anisotropic stainless steel (metalness 0.82 + streaky brushed roughness)
    chrome: new THREE.MeshStandardMaterial({
      color: 0xc2ccd0,
      map: textures.stainless.map,
      normalMap: textures.stainless.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: textures.stainless.roughnessMap,
      roughness: 0.85,
      metalness: 0.82,
    }),
    rustMetal: new THREE.MeshStandardMaterial({
      color: 0x5c5854,
      map: textures.metalDoor.map,
      normalMap: textures.metalDoor.normalMap,
      roughnessMap: textures.metalDoor.roughnessMap,
      roughness: 0.85,
      metalness: 0.65,
    }),
    wood: new THREE.MeshStandardMaterial({
      color: 0x8b745e,
      map: textures.wood.map,
      normalMap: textures.wood.normalMap,
      roughnessMap: textures.wood.roughnessMap,
      roughness: 0.78,
      metalness: 0.06,
    }),
    fabric: new THREE.MeshStandardMaterial({
      color: 0xa6aba2,
      map: textures.fabric.map,
      normalMap: textures.fabric.normalMap,
      roughnessMap: textures.fabric.roughnessMap,
      roughness: 0.94,
      metalness: 0.0,
    }),
    darkTrim: new THREE.MeshStandardMaterial({ color: 0x22282a, roughness: 0.62, metalness: 0.35 }),
    plastic: new THREE.MeshStandardMaterial({ color: 0x383c3e, roughness: 0.52, metalness: 0.12 }),
    fireRed: new THREE.MeshStandardMaterial({
      color: 0x7a1d19,
      normalMap: textures.metalDoor.normalMap,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 0.44,
      metalness: 0.32,
    }),
    glassGlint: new THREE.MeshStandardMaterial({
      color: 0xb8ccd0,
      roughness: 0.08,
      metalness: 0.25,
      transparent: true,
      opacity: 0.62,
    }),
    wiredGlass: new THREE.MeshStandardMaterial({
      map: textures.wiredGlass,
      color: 0xc2d4d0,
      roughness: 0.24,
      metalness: 0.18,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  };
}

const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _tmpEuler = new THREE.Euler();

export class StaticGeometryBatcher {
  private buckets: Record<MaterialBucket, THREE.BufferGeometry[]> = {
    paintedSteel: [],
    chrome: [],
    rustMetal: [],
    wood: [],
    fabric: [],
    darkTrim: [],
    plastic: [],
    fireRed: [],
    glassGlint: [],
  };

  public addGeometry(bucket: MaterialBucket, geo: THREE.BufferGeometry, worldMatrix: THREE.Matrix4): void {
    const nonIndexed = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    nonIndexed.applyMatrix4(worldMatrix);
    if (!nonIndexed.getAttribute('normal')) nonIndexed.computeVertexNormals();
    if (!nonIndexed.getAttribute('uv')) {
      const count = nonIndexed.getAttribute('position').count;
      nonIndexed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(nonIndexed.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') nonIndexed.deleteAttribute(key);
    }
    this.buckets[bucket].push(nonIndexed);
  }

  public addBox(
    bucket: MaterialBucket,
    parentMatrix: THREE.Matrix4,
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ): void {
    _tmpPos.set(lx, ly, lz);
    _tmpEuler.set(rx, ry, rz);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale).premultiply(parentMatrix);
    this.addGeometry(bucket, new THREE.BoxGeometry(w, h, d), _tmpMat4);
  }

  public addCylinder(
    bucket: MaterialBucket,
    parentMatrix: THREE.Matrix4,
    rt: number,
    rb: number,
    h: number,
    segs: number,
    lx: number,
    ly: number,
    lz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ): void {
    _tmpPos.set(lx, ly, lz);
    _tmpEuler.set(rx, ry, rz);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale).premultiply(parentMatrix);
    this.addGeometry(bucket, new THREE.CylinderGeometry(rt, rb, h, segs), _tmpMat4);
  }

  public flushToScene(scene: THREE.Object3D, materials: PropMaterials): void {
    (Object.keys(this.buckets) as MaterialBucket[]).forEach((bucket) => {
      const list = this.buckets[bucket];
      if (list.length === 0) return;
      const merged = mergeGeometries(list, false);
      for (let i = 0; i < list.length; i++) list[i].dispose();
      list.length = 0;
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, materials[bucket]);
      mesh.castShadow = bucket !== 'darkTrim' && bucket !== 'glassGlint';
      mesh.receiveShadow = true;
      scene.add(mesh);
    });
  }
}

function makeTransform(x: number, y: number, z: number, rotY: number): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
    new THREE.Vector3(1, 1, 1)
  );
}

export function addHospitalBed(b: StaticGeometryBatcher, x: number, z: number, rotY: number): void {
  const m = makeTransform(x, 0, z, rotY);
  for (const sx of [-0.46, 0.46]) {
    for (const sz of [-0.96, 0.96]) {
      b.addCylinder('chrome', m, 0.025, 0.025, 0.48, 8, sx, 0.24, sz);
      b.addCylinder('darkTrim', m, 0.045, 0.045, 0.04, 8, sx, 0.045, sz, 0, 0, Math.PI / 2);
    }
  }
  b.addBox('paintedSteel', m, 1.0, 0.08, 2.02, 0, 0.48, 0);
  b.addBox('paintedSteel', m, 1.02, 0.56, 0.045, 0, 0.8, -0.98);
  b.addBox('paintedSteel', m, 1.02, 0.36, 0.045, 0, 0.7, 0.98);
  for (const sx of [-0.51, 0.51]) {
    b.addBox('chrome', m, 0.025, 0.025, 1.28, sx, 0.84, -0.15);
    b.addBox('chrome', m, 0.025, 0.025, 1.28, sx, 0.68, -0.15);
    for (const sz of [-0.72, -0.15, 0.42]) {
      b.addCylinder('chrome', m, 0.014, 0.014, 0.34, 6, sx, 0.68, sz);
    }
  }
  b.addBox('fabric', m, 0.92, 0.17, 1.88, 0, 0.605, 0);
  b.addBox('fabric', m, 0.88, 0.05, 1.15, 0.01, 0.705, 0.32, 0.03, 0.04, -0.02);
  b.addBox('fabric', m, 0.58, 0.11, 0.34, -0.04, 0.73, -0.68, 0.14, 0.12, 0.05);
}

export function addNightstandWithRadio(
  b: StaticGeometryBatcher,
  scene: THREE.Object3D,
  x: number,
  z: number,
  rotY: number
): THREE.Mesh {
  const m = makeTransform(x, 0, z, rotY);
  b.addBox('wood', m, 0.54, 0.64, 0.48, 0, 0.36, 0);
  b.addBox('darkTrim', m, 0.58, 0.035, 0.52, 0, 0.695, 0);
  b.addBox('wood', m, 0.46, 0.16, 0.03, 0, 0.55, 0.25);
  b.addBox('chrome', m, 0.12, 0.02, 0.03, 0, 0.55, 0.28);
  for (const sx of [-0.22, 0.22]) {
    for (const sz of [-0.19, 0.19]) b.addBox('darkTrim', m, 0.04, 0.06, 0.04, sx, 0.03, sz);
  }
  b.addBox('plastic', m, 0.28, 0.14, 0.15, 0.02, 0.78, -0.02, 0, 0.28, 0);
  b.addBox('darkTrim', m, 0.14, 0.07, 0.02, -0.02, 0.78, 0.055, 0, 0.28, 0);
  b.addCylinder('chrome', m, 0.005, 0.006, 0.36, 6, 0.11, 0.99, -0.05, 0.18, 0, -0.22);

  const ledMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.015, 8, 8),
    new THREE.MeshStandardMaterial({
      color: 0xff2a2a,
      emissive: 0xff1e1e,
      emissiveIntensity: 2.8,
      roughness: 0.2,
    })
  );
  ledMesh.position.copy(new THREE.Vector3(0.11, 0.81, 0.04).applyMatrix4(m));
  scene.add(ledMesh);
  return ledMesh;
}

export function addIVStand(b: StaticGeometryBatcher, x: number, z: number, rotY: number): void {
  const m = makeTransform(x, 0, z, rotY);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    b.addBox('chrome', m, 0.44, 0.025, 0.03, Math.cos(a) * 0.14, 0.06, Math.sin(a) * 0.14, 0, -a, 0);
    b.addCylinder('darkTrim', m, 0.028, 0.028, 0.02, 6, Math.cos(a) * 0.26, 0.028, Math.sin(a) * 0.26);
  }
  b.addCylinder('chrome', m, 0.016, 0.022, 1.92, 8, 0, 1.02, 0);
  b.addBox('chrome', m, 0.26, 0.016, 0.016, 0, 1.96, 0);
  b.addBox('plastic', m, 0.11, 0.19, 0.045, 0.1, 1.79, 0, 0, 0, 0.08);
}

export function addMedicineCabinet(b: StaticGeometryBatcher, x: number, z: number, rotY: number): void {
  const m = makeTransform(x, 0, z, rotY);
  b.addBox('paintedSteel', m, 0.92, 1.88, 0.48, 0, 0.94, 0);
  b.addBox('darkTrim', m, 0.84, 0.78, 0.03, 0, 1.38, 0.245);
  b.addBox('paintedSteel', m, 0.4, 0.76, 0.03, -0.21, 0.48, 0.245);
  b.addBox('paintedSteel', m, 0.4, 0.76, 0.03, 0.21, 0.48, 0.245);
  b.addBox('chrome', m, 0.02, 0.14, 0.035, -0.05, 0.56, 0.27);
  b.addBox('chrome', m, 0.02, 0.14, 0.035, 0.05, 0.56, 0.27);
  b.addBox('darkTrim', m, 0.96, 0.04, 0.52, 0, 1.9, 0);
}

export function addChair(
  b: StaticGeometryBatcher,
  x: number,
  z: number,
  rotY: number,
  overturned: boolean
): void {
  const m = makeTransform(x, 0, z, rotY);
  if (overturned) {
    m.multiply(
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, 0.24, 0),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI * 0.47, 0.12, 0.18)),
        new THREE.Vector3(1, 1, 1)
      )
    );
  }
  b.addBox('plastic', m, 0.46, 0.045, 0.44, 0, 0.44, 0);
  b.addBox('plastic', m, 0.44, 0.36, 0.04, 0, 0.72, -0.2);
  for (const sx of [-0.2, 0.2]) {
    for (const sz of [-0.19, 0.19]) b.addCylinder('chrome', m, 0.015, 0.015, 0.44, 6, sx, 0.22, sz);
    b.addCylinder('chrome', m, 0.014, 0.014, 0.36, 6, sx, 0.62, -0.2);
  }
}

export function addExamTable(b: StaticGeometryBatcher, x: number, z: number, rotY: number): void {
  const m = makeTransform(x, 0, z, rotY);
  b.addBox('paintedSteel', m, 0.82, 0.72, 1.65, 0, 0.36, 0);
  b.addBox('fabric', m, 0.86, 0.14, 1.72, 0, 0.79, 0);
  b.addBox('darkTrim', m, 0.88, 0.04, 1.74, 0, 0.02, 0);
  b.addBox('chrome', m, 0.18, 0.02, 0.03, 0.42, 0.56, 0.35);
  b.addBox('chrome', m, 0.18, 0.02, 0.03, 0.42, 0.56, -0.35);
}

export function addReceptionCounter(b: StaticGeometryBatcher, x: number, z: number, rotY: number): void {
  const m = makeTransform(x, 0, z, rotY);
  b.addBox('wood', m, 7.9, 1.05, 0.68, 0, 0.525, 0);
  b.addBox('darkTrim', m, 7.96, 0.06, 0.82, 0, 1.08, 0.02);
  b.addBox('darkTrim', m, 7.96, 0.12, 0.72, 0, 0.06, 0);
  for (const sx of [-3.6, -1.2, 1.2, 3.6]) b.addBox('chrome', m, 0.055, 1.32, 0.055, sx, 1.74, 0.25);
  b.addBox('paintedSteel', m, 7.96, 0.45, 0.22, 0, 2.98, 0.18);
  b.addBox('plastic', m, 0.44, 0.36, 0.38, -1.6, 1.29, -0.05, 0, 0.25, 0);
  b.addBox('darkTrim', m, 0.36, 0.26, 0.03, -1.6, 1.3, 0.13, 0, 0.25, 0);
  b.addBox('plastic', m, 0.46, 0.04, 0.18, -1.5, 1.13, 0.2, 0, 0.15, 0);
}

export function addFluorescentHousing(
  b: StaticGeometryBatcher,
  x: number,
  y: number,
  z: number,
  rotY: number
): void {
  const m = makeTransform(x, y, z, rotY);
  b.addBox('darkTrim', m, 0.28, 0.07, 1.32, 0, -0.035, 0);
  b.addBox('rustMetal', m, 0.3, 0.05, 0.06, 0, -0.09, -0.62);
  b.addBox('rustMetal', m, 0.3, 0.05, 0.06, 0, -0.09, 0.62);
  for (const sx of [-0.13, 0.13]) b.addBox('rustMetal', m, 0.014, 0.014, 1.24, sx, -0.145, 0);
  for (let i = -2; i <= 2; i++) b.addBox('rustMetal', m, 0.28, 0.014, 0.014, 0, -0.145, i * 0.26);
}
