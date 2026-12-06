import * as THREE from 'three';
import type { DoorSpec } from './MapData';
import type { PropMaterials } from './PropFactory';

export function createCrouchDuctObstacle(
  materials: PropMaterials,
  x: number,
  z: number,
  rotY: number
): THREE.Group {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotY;
  // Collapsed ventilation duct hanging at Y = 1.44m (bottom ~1.22m: passable crouched, blocks standing)
  const duct = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.44, 0.72), materials.rustMetal);
  duct.position.set(0, 1.44, 0);
  duct.castShadow = true;
  duct.receiveShadow = true;
  duct.userData.crouchObstacle = true;
  group.add(duct);

  for (const sx of [-1.15, 1.15]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.6, 6), materials.chrome);
    rod.position.set(sx, 2.4, 0);
    group.add(rod);
  }
  return group;
}

export interface DoorVisualAssembly {
  root: THREE.Group;
  pivots: THREE.Group[];
  hitMeshes: THREE.Mesh[];
  statusLedMat?: THREE.MeshStandardMaterial;
}

export function createDoorAssembly(spec: DoorSpec, materials: PropMaterials): DoorVisualAssembly {
  const root = new THREE.Group();
  root.position.set(spec.x, 0, spec.z);
  if (spec.axis === 'z') root.rotation.y = Math.PI / 2;

  const doorH = 2.28;
  const leafThickness = 0.065;
  const openingWidth = spec.isDouble ? 4.0 : 2.0;
  const sideInfillW = Math.max(0.05, (openingWidth - spec.width) * 0.5);
  const frameMat = materials.darkTrim;

  for (const side of [-1, 1]) {
    const infill = new THREE.Mesh(
      new THREE.BoxGeometry(sideInfillW, 3.2, 0.24),
      materials.paintedSteel
    );
    infill.position.set(side * (spec.width * 0.5 + sideInfillW * 0.5), 1.6, 0);
    infill.receiveShadow = true;
    root.add(infill);

    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.075, doorH + 0.08, 0.26), frameMat);
    jamb.position.set(side * (spec.width * 0.5 + 0.03), doorH * 0.5, 0);
    root.add(jamb);
  }

  const transomH = 3.2 - doorH;
  const transom = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width + 0.14, transomH, 0.24),
    materials.paintedSteel
  );
  transom.position.set(0, doorH + transomH * 0.5, 0);
  transom.receiveShadow = true;
  root.add(transom);

  const header = new THREE.Mesh(new THREE.BoxGeometry(spec.width + 0.16, 0.08, 0.27), frameMat);
  header.position.set(0, doorH + 0.03, 0);
  root.add(header);

  const pivots: THREE.Group[] = [];
  const hitMeshes: THREE.Mesh[] = [];

  const buildLeaf = (hingeX: number, leafW: number, dirSign: 1 | -1) => {
    const pivot = new THREE.Group();
    pivot.position.set(hingeX, 0, 0);

    const w = leafW - 0.02;
    const cx = dirSign * (leafW * 0.5);
    const winW = Math.min(0.32, w * 0.34);
    const winH = 0.52;
    const winBottom = 1.32;
    const winTop = winBottom + winH;
    const sideW = Math.max(0.08, (w - winW) * 0.5);

    const addLeafPart = (pw: number, ph: number, lx: number, ly: number) => {
      const part = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, leafThickness), materials.rustMetal);
      part.position.set(lx, ly, 0);
      part.castShadow = true;
      part.receiveShadow = true;
      part.userData.interactId = spec.id;
      pivot.add(part);
      return part;
    };

    // 4-part steel leaf surrounding a real transparent wired-glass vision cutout
    const lowerPanel = addLeafPart(w, winBottom, cx, winBottom * 0.5);
    const topH = doorH - 0.02 - winTop;
    const upperPanel = addLeafPart(w, topH, cx, winTop + topH * 0.5);
    addLeafPart(sideW, winH, cx - (winW * 0.5 + sideW * 0.5), winBottom + winH * 0.5);
    addLeafPart(sideW, winH, cx + (winW * 0.5 + sideW * 0.5), winBottom + winH * 0.5);
    hitMeshes.push(lowerPanel, upperPanel);

    // Recessed dark window bezel trim + alpha-blended wired safety glass pane
    const winCenterY = winBottom + winH * 0.5;
    for (const ty of [winBottom + 0.015, winTop - 0.015]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.04, 0.03, leafThickness + 0.016), frameMat);
      bar.position.set(cx, ty, 0);
      pivot.add(bar);
    }
    for (const tx of [cx - winW * 0.5 - 0.01, cx + winW * 0.5 + 0.01]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.028, winH + 0.02, leafThickness + 0.016), frameMat);
      bar.position.set(tx, winCenterY, 0);
      pivot.add(bar);
    }
    const glassPane = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), materials.wiredGlass);
    glassPane.position.set(cx, winCenterY, 0);
    glassPane.renderOrder = 3;
    glassPane.userData.interactId = spec.id;
    pivot.add(glassPane);
    hitMeshes.push(glassPane);

    // Brushed stainless kickplates on both bottom faces + push handles
    const handleX = dirSign * (leafW - 0.14);
    for (const faceSign of [-1, 1]) {
      const kick = new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, 0.24, 0.008), materials.chrome);
      kick.position.set(cx, 0.14, faceSign * (leafThickness * 0.5 + 0.004));
      pivot.add(kick);

      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.035, 0.04), materials.chrome);
      handle.position.set(handleX, 1.02, faceSign * 0.055);
      pivot.add(handle);
    }

    root.add(pivot);
    pivots.push(pivot);
  };

  if (spec.isDouble) {
    const halfW = spec.width * 0.5;
    buildLeaf(-halfW, halfW, 1);
    buildLeaf(halfW, halfW, -1);
  } else {
    buildLeaf(-spec.width * 0.5, spec.width, 1);
  }

  // Progression Door Access Readers & Dual-Sided Transom Status LED Strips
  let statusLedMat: THREE.MeshStandardMaterial | undefined;
  if (spec.lockType) {
    statusLedMat = new THREE.MeshStandardMaterial({
      color: spec.locked ? 0xd92626 : 0x38d97c,
      emissive: spec.locked ? 0xd92626 : 0x38d97c,
      emissiveIntensity: spec.locked ? 2.2 : 2.1,
      roughness: 0.22,
      metalness: 0.1,
    });
    const ledHousingGeo = new THREE.BoxGeometry(0.68, 0.085, 0.28);
    const ledHousing = new THREE.Mesh(ledHousingGeo, frameMat);
    ledHousing.position.set(0, doorH + 0.16, 0);
    root.add(ledHousing);

    for (const faceSign of [-1, 1]) {
      // Wide overhead status LED bar readable down dark hallways from both sides
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.038, 0.018), statusLedMat);
      bar.position.set(0, doorH + 0.16, faceSign * 0.146);
      root.add(bar);

      // Wall-mounted keycard/circuit reader pad beside right jamb
      const readerX = spec.width * 0.5 + 0.18;
      const readerPad = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.18, 0.032), frameMat);
      readerPad.position.set(readerX, 1.36, faceSign * 0.132);
      readerPad.userData.interactId = spec.id;
      root.add(readerPad);
      hitMeshes.push(readerPad);

      const readerLed = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.022, 0.014), statusLedMat);
      readerLed.position.set(readerX, 1.42, faceSign * 0.152);
      root.add(readerLed);
    }
  }

  return { root, pivots, hitMeshes, statusLedMat };
}

export interface BreakerBoxAssembly {
  root: THREE.Group;
  hitMesh: THREE.Mesh;
  statusLedMat: THREE.MeshStandardMaterial;
  insertedFuseMesh: THREE.Mesh;
}

export function createBreakerBox(
  materials: PropMaterials,
  x: number,
  y: number,
  z: number
): BreakerBoxAssembly {
  const root = new THREE.Group();
  root.position.set(x, y, z);

  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.72, 0.18), materials.rustMetal);
  housing.castShadow = true;
  housing.receiveShadow = true;
  housing.userData.interactId = 'breaker_box';
  root.add(housing);

  const recess = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.54, 0.04), materials.darkTrim);
  recess.position.set(0, -0.02, -0.09);
  root.add(recess);

  const statusLedMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xff2820,
    emissiveIntensity: 3.0,
    roughness: 0.25,
  });
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.03), statusLedMat);
  led.position.set(0, 0.25, -0.095);
  root.add(led);

  const insertedFuseMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.032, 0.16, 10),
    new THREE.MeshStandardMaterial({
      color: 0xd8a84a,
      emissive: 0x38d890,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      metalness: 0.75,
    })
  );
  insertedFuseMesh.position.set(0, -0.05, -0.11);
  insertedFuseMesh.visible = false;
  root.add(insertedFuseMesh);

  // Forgiving invisible interaction volume (+0.18m radius padding on breaker switches)
  const hitMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.94, 1.08, 0.54),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.set(0, 0, -0.08);
  hitMesh.userData.interactId = 'breaker_box';
  root.add(hitMesh);

  return { root, hitMesh, statusLedMat, insertedFuseMesh };
}

export function createEmergencyFuse(
  x: number,
  y: number,
  z: number
): { root: THREE.Group; glintMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xdca03a,
    emissive: 0xc26a18,
    emissiveIntensity: 0.65,
    roughness: 0.28,
    metalness: 0.58,
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: 0xd8e0e4,
    roughness: 0.18,
    metalness: 0.92,
  });
  // Tiny blinking green diagnostic indicator bead on the 30A fuse cartridge
  const glintMat = new THREE.MeshStandardMaterial({
    color: 0x48f29e,
    emissive: 0x30e088,
    emissiveIntensity: 2.1,
    roughness: 0.2,
  });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.18, 12), bodyMat);
  body.rotation.z = Math.PI / 2;
  body.rotation.y = 0.45;
  body.userData.interactId = 'item_emergency_fuse';
  root.add(body);

  const ledBead = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.016, 0.016), glintMat);
  ledBead.position.set(0, 0.038, 0);
  ledBead.rotation.y = 0.45;
  ledBead.userData.interactId = 'item_emergency_fuse';
  root.add(ledBead);

  for (const sx of [-0.095, 0.095]) {
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.035, 12), capMat);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(sx * Math.cos(0.45), 0, -sx * Math.sin(0.45));
    cap.userData.interactId = 'item_emergency_fuse';
    root.add(cap);
  }

  // Enlarged invisible trigger volume (+0.18m radius) so players never pixel-hunt on dark exam tables
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.42, 0.52),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hit.position.set(0, 0.04, 0);
  hit.userData.interactId = 'item_emergency_fuse';
  root.add(hit);

  return { root, glintMat };
}

export function createErExitSign(
  x: number,
  y: number,
  z: number
): { root: THREE.Group; signMat: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  root.position.set(x, y, z);

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.26, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x1c2124, roughness: 0.55, metalness: 0.5 })
  );
  root.add(box);

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#180c0c';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('EMERGENCY DEPT', 128, 34);

  const signTex = new THREE.CanvasTexture(canvas);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    color: 0xff4038,
    emissive: 0xd62420,
    emissiveMap: signTex,
    emissiveIntensity: 2.0,
    roughness: 0.35,
  });

  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.2), signMat);
  panel.position.set(0, 0, -0.064);
  panel.rotation.y = Math.PI;
  root.add(panel);

  return { root, signMat };
}

export function createLoreNoteMesh(
  id: string,
  style: 'typed' | 'handwritten',
  x: number,
  y: number,
  z: number,
  rotY: number
): THREE.Group {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.rotation.y = rotY;

  // Procedural paper canvas texture with visible clinical/handwritten ink lines
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = style === 'typed' ? '#d4cfc0' : '#cfc2a6';
  ctx.fillRect(0, 0, 128, 160);
  ctx.fillStyle = style === 'typed' ? '#2c3235' : '#2e1d18';
  ctx.fillRect(14, 16, 78, 5);
  for (let row = 0; row < 10; row++) {
    const w = 52 + ((row * 37) % 48);
    ctx.fillRect(14, 34 + row * 10, w, style === 'typed' ? 2 : 2.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  if (style === 'typed') {
    // Dark wooden clipboard backing + chrome clip + crisp chart paper
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.012, 0.34),
      new THREE.MeshStandardMaterial({ color: 0x3a2c22, roughness: 0.78, metalness: 0.08 })
    );
    board.userData.interactId = id;
    root.add(board);

    const clip = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.016, 0.036),
      new THREE.MeshStandardMaterial({ color: 0xb6c0c4, roughness: 0.28, metalness: 0.85 })
    );
    clip.position.set(0, 0.012, -0.145);
    clip.userData.interactId = id;
    root.add(clip);
  }

  const sheet = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.004, 0.29),
    new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0x26241d,
      emissiveIntensity: 0.25,
      roughness: 0.9,
      metalness: 0.0,
    })
  );
  sheet.position.set(0, style === 'typed' ? 0.009 : 0.004, 0.008);
  sheet.userData.interactId = id;
  root.add(sheet);

  return root;
}

