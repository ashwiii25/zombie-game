/**
 * Procedural one-time UI textures (35mm silver-halide grain + weathered clinical paper)
 * and SVG ink-erosion filter for Dead Frequency's diegetic interface.
 */

export interface UiTexturePack {
  filmGrainUrl: string;
  paperTextureUrl: string;
}

let cachedPack: UiTexturePack | null = null;
let svgFilterInjected = false;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateFilmGrainDataUrl(): string {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(size, size);
  const d = img.data;
  const rand = mulberry32(104704);

  for (let i = 0; i < d.length; i += 4) {
    // Organic bi-modal silver-halide grain distribution
    const r = (rand() + rand() - 1) * 0.5 + 0.5;
    const v = Math.floor(r * 255);
    d[i] = v;
    d[i + 1] = Math.max(0, v - 3);
    d[i + 2] = Math.max(0, v - 8);
    d[i + 3] = Math.floor(14 + Math.abs(r - 0.5) * 46);
  }
  ctx.putImageData(img, 0, 0);

  // Subtle horizontal hairline scratches
  ctx.strokeStyle = 'rgba(230, 224, 210, 0.05)';
  ctx.lineWidth = 1;
  for (let k = 0; k < 5; k++) {
    const y = Math.floor(rand() * size) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  return canvas.toDataURL('image/png');
}

function generateWeatheredPaperDataUrl(): string {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const rand = mulberry32(198709);

  // Aged clinical ivory-grey base
  ctx.fillStyle = '#cdc5b4';
  ctx.fillRect(0, 0, w, h);

  // Broad damp discoloration mottling
  for (let i = 0; i < 28; i++) {
    const cx = rand() * w;
    const cy = rand() * h;
    const radius = 65 + rand() * 150;
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
    const warm = rand() > 0.4;
    grad.addColorStop(0, warm ? 'rgba(132, 114, 88, 0.11)' : 'rgba(92, 96, 90, 0.09)');
    grad.addColorStop(1, 'rgba(132, 114, 88, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  }

  // Faint water / mug rings
  for (let r = 0; r < 3; r++) {
    const rx = 80 + rand() * (w - 160);
    const ry = 80 + rand() * (h - 160);
    const rad = 42 + rand() * 54;
    ctx.save();
    ctx.strokeStyle = 'rgba(104, 84, 62, 0.14)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(rx, ry, rad, rad * (0.9 + rand() * 0.18), rand() * Math.PI, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(104, 84, 62, 0.06)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.restore();
  }

  // Creased fold lines (horizontal & vertical paper creases)
  const folds: ReadonlyArray<[number, number, number, number]> = [
    [0, h * 0.34, w, h * 0.346],
    [0, h * 0.67, w, h * 0.662],
    [w * 0.49, 0, w * 0.496, h],
  ];
  for (const [x1, y1, x2, y2] of folds) {
    ctx.strokeStyle = 'rgba(46, 40, 32, 0.15)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(248, 242, 228, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1 + 1.5, y1 + 1.5);
    ctx.lineTo(x2 + 1.5, y2 + 1.5);
    ctx.stroke();
  }

  // Fine organic paper fiber noise & occasional ink-bleed flecks
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const grain = (rand() - 0.5) * 18;
    const fleck = rand() > 0.997 ? -34 : 0;
    data[i] = Math.max(0, Math.min(255, data[i] + grain + fleck));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + grain + fleck));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + grain * 0.9 + fleck));
  }
  ctx.putImageData(img, 0, 0);

  // Subtle weathered edge darkening
  const edgeGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.28, w * 0.5, h * 0.5, w * 0.72);
  edgeGrad.addColorStop(0, 'rgba(34, 28, 22, 0)');
  edgeGrad.addColorStop(1, 'rgba(34, 28, 22, 0.24)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, w, h);

  return canvas.toDataURL('image/png');
}

function ensureInkErosionSvgFilter(host: HTMLElement): void {
  if (svgFilterInjected && document.getElementById('df-ink-erosion')) return;
  svgFilterInjected = true;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.style.pointerEvents = 'none';
  svg.style.opacity = '0';

  const defs = document.createElementNS(ns, 'defs');
  const filter = document.createElementNS(ns, 'filter');
  filter.setAttribute('id', 'df-ink-erosion');
  filter.setAttribute('x', '-4%');
  filter.setAttribute('y', '-8%');
  filter.setAttribute('width', '108%');
  filter.setAttribute('height', '116%');

  const turb = document.createElementNS(ns, 'feTurbulence');
  turb.setAttribute('type', 'fractalNoise');
  turb.setAttribute('baseFrequency', '0.036 0.13');
  turb.setAttribute('numOctaves', '2');
  turb.setAttribute('seed', '7');
  turb.setAttribute('result', 'noise');

  const disp = document.createElementNS(ns, 'feDisplacementMap');
  disp.setAttribute('in', 'SourceGraphic');
  disp.setAttribute('in2', 'noise');
  disp.setAttribute('scale', '1.45');
  disp.setAttribute('xChannelSelector', 'R');
  disp.setAttribute('yChannelSelector', 'G');

  filter.append(turb, disp);
  defs.appendChild(filter);
  svg.appendChild(defs);
  host.appendChild(svg);
}

/**
 * Generates (once) and binds the procedural grain & stained paper CSS variables
 * plus the subtle SVG ink-erosion filter onto the UI root container.
 */
export function initUiTextures(uiRoot: HTMLElement): UiTexturePack {
  if (!cachedPack) {
    cachedPack = {
      filmGrainUrl: generateFilmGrainDataUrl(),
      paperTextureUrl: generateWeatheredPaperDataUrl(),
    };
  }
  if (cachedPack.filmGrainUrl) {
    uiRoot.style.setProperty('--df-grain-tex', `url("${cachedPack.filmGrainUrl}")`);
  }
  if (cachedPack.paperTextureUrl) {
    uiRoot.style.setProperty('--df-paper-tex', `url("${cachedPack.paperTextureUrl}")`);
  }
  ensureInkErosionSvgFilter(uiRoot);
  return cachedPack;
}
