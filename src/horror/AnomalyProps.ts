import * as THREE from 'three';

export const WHEELCHAIR_POS = { x: 11.6, z: 10.65 };
export const WALL_WRITING_POS = { x: 8.6, y: 1.56, z: 10.035 };

export function createBloodWritingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 176;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  // Dried arterial smear backing
  ctx.fillStyle = 'rgba(72, 10, 12, 0.24)';
  for (let i = 0; i < 18; i++) {
    ctx.beginPath();
    ctx.ellipse(40 + i * 24, 86 + Math.sin(i * 1.7) * 18, 22, 9, (i % 3) * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Hand-scrawled jagged strokes: "DON'T ANSWER THE RADIO"
  ctx.font = '700 42px "Courier New", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(92, 11, 14, 0.92)';
  ctx.save();
  ctx.translate(256, 62);
  ctx.rotate(-0.025);
  ctx.fillText("DON'T ANSWER", 0, 0);
  ctx.restore();

  ctx.save();
  ctx.translate(262, 116);
  ctx.rotate(0.018);
  ctx.font = '700 46px "Courier New", ui-monospace, monospace';
  ctx.fillText('THE RADIO', 0, 0);
  ctx.restore();

  // Vertical dried blood drips from letters
  ctx.strokeStyle = 'rgba(78, 9, 12, 0.72)';
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 14; i++) {
    const dx = 68 + i * 28 + Math.sin(i * 4.1) * 8;
    const startY = i % 2 === 0 ? 78 : 130;
    const len = 14 + (i % 4) * 10;
    ctx.beginPath();
    ctx.moveTo(dx, startY);
    ctx.lineTo(dx + Math.sin(i) * 2, Math.min(172, startY + len));
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createProceduralWheelchair(): THREE.Group {
  const root = new THREE.Group();
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0x626b6e,
    roughness: 0.42,
    metalness: 0.72,
  });
  const vinylMat = new THREE.MeshStandardMaterial({
    color: 0x1d2326,
    roughness: 0.85,
    metalness: 0.08,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x121416,
    roughness: 0.92,
    metalness: 0.04,
  });

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.48), vinylMat);
  seat.position.set(0, 0.5, 0);
  root.add(seat);

  const back = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.48, 0.05), vinylMat);
  back.position.set(0, 0.76, -0.22);
  root.add(back);

  for (const side of [-0.28, 0.28]) {
    const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.04, 0.48), chromeMat);
    armrest.position.set(side, 0.72, 0.0);
    root.add(armrest);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.78, 6), chromeMat);
    post.position.set(side, 0.62, -0.22);
    root.add(post);

    const frontLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.54, 6), chromeMat);
    frontLeg.position.set(side, 0.36, 0.22);
    root.add(frontLeg);

    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.022, 6, 16), rubberMat);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(side * 1.12, 0.33, -0.08);
    root.add(wheel);

    const spokeA = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.62, 4), chromeMat);
    spokeA.position.set(side * 1.12, 0.33, -0.08);
    root.add(spokeA);

    const spokeB = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.62, 4), chromeMat);
    spokeB.rotation.x = Math.PI / 2;
    spokeB.position.set(side * 1.12, 0.33, -0.08);
    root.add(spokeB);

    const caster = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.016, 6, 12), rubberMat);
    caster.rotation.y = Math.PI / 2;
    caster.position.set(side, 0.1, 0.24);
    root.add(caster);
  }

  root.position.set(WHEELCHAIR_POS.x, 0, WHEELCHAIR_POS.z);
  root.rotation.y = Math.PI; // Initially faces away toward the north corridor wall
  return root;
}
