import { buildHeroDeadPath, buildSubFrequencyPath } from './TitleEmblemPaths';

const LOGICAL_W = 920;
const LOGICAL_H = 264;
const WAVE_Y = 170;
const WAVE_HALF_W = 340;
const WAVE_SAMPLES = 128;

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

/**
 * Bespoke high-DPI procedural canvas emblem for DEAD FREQUENCY.
 * Renders custom hand-sculpted Path2D vector glyphs shaded with oxidized cold-iron /
 * bone-ash pitting, a slow cold metallic light sweep, a live crimson-rust ECG/radio
 * oscilloscope trace slicing between DEAD and FREQUENCY, and organic tape-slice glitches.
 */
export class TitleEmblem {
  public readonly el: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  // Offscreen static layers generated once at startup (zero per-frame texture regen)
  private readonly baseCanvas: HTMLCanvasElement;
  private readonly maskCanvas: HTMLCanvasElement;
  private readonly sweepCanvas: HTMLCanvasElement;
  private readonly sweepCtx: CanvasRenderingContext2D;
  private readonly dpr: number;

  private readonly waveYBuf = new Float32Array(WAVE_SAMPLES);

  private visible = true;
  private elapsed = 0;
  private sweepTimer = 2.4;
  private sweepProgress = -1; // < 0 means idle between sweeps

  private glitchTimer = 5.8;
  private glitchActiveTime = 0;
  private glitchBandY = 70;
  private glitchBandH = 12;
  private glitchShiftX = 5;
  private glitchJitterY = 0;

  private wavePulse = 0;
  private waveAutoTimer = 1.6;
  private waveSpikeCenter = 0.5;
  private onGlitchCrackle: (() => void) | null = null;

  constructor(onGlitchCrackle?: () => void) {
    this.onGlitchCrackle = onGlitchCrackle ?? null;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.el = document.createElement('div');
    this.el.className = 'df-emblem-host';
    this.el.setAttribute('role', 'img');
    this.el.setAttribute('aria-label', 'DEAD FREQUENCY');

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'df-emblem-canvas';
    this.canvas.width = Math.round(LOGICAL_W * this.dpr);
    this.canvas.height = Math.round(LOGICAL_H * this.dpr);
    this.ctx = this.canvas.getContext('2d')!;
    this.el.appendChild(this.canvas);

    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.width = this.canvas.width;
    this.baseCanvas.height = this.canvas.height;

    this.maskCanvas = document.createElement('canvas');
    this.maskCanvas.width = this.canvas.width;
    this.maskCanvas.height = this.canvas.height;

    this.sweepCanvas = document.createElement('canvas');
    this.sweepCanvas.width = this.canvas.width;
    this.sweepCanvas.height = this.canvas.height;
    this.sweepCtx = this.sweepCanvas.getContext('2d')!;

    this.bakeStaticEmblem();
    this.renderFrame(0);
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
  }

  public setSettled(settled: boolean): void {
    this.el.classList.toggle('is-settled', settled);
  }

  public setDimmed(dimmed: boolean): void {
    this.el.classList.toggle('is-dimmed', dimmed);
  }

  /** Injects an immediate ECG/radio waveform surge + optional micro-glitch. */
  public triggerPulse(strength = 1.0, withGlitch = false): void {
    this.wavePulse = Math.max(this.wavePulse, Math.min(1.4, strength));
    this.waveSpikeCenter = 0.25 + Math.random() * 0.5;
    if (withGlitch) {
      this.startGlitchSlice(false);
    }
  }

  private createOxidizedMetalCanvas(): HTMLCanvasElement {
    const tex = document.createElement('canvas');
    tex.width = LOGICAL_W;
    tex.height = LOGICAL_H;
    const tctx = tex.getContext('2d')!;
    const rand = mulberry32(4041047);

    // Base oxidized cold-iron / dried bone-ash vertical patina
    const grad = tctx.createLinearGradient(0, 26, 0, 232);
    grad.addColorStop(0.0, '#e4dfd3');
    grad.addColorStop(0.32, '#c8c2b6');
    grad.addColorStop(0.56, '#9d988f');
    grad.addColorStop(0.76, '#6e645c');
    grad.addColorStop(1.0, '#443632');
    tctx.fillStyle = grad;
    tctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Subtle cold-slate directional mottle clouds
    for (let i = 0; i < 42; i++) {
      const cx = rand() * LOGICAL_W;
      const cy = 24 + rand() * 210;
      const rad = 28 + rand() * 75;
      const rg = tctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
      const dark = rand() > 0.35;
      rg.addColorStop(0, dark ? 'rgba(26, 22, 22, 0.24)' : 'rgba(232, 230, 222, 0.16)');
      rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      tctx.fillStyle = rg;
      tctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }

    // Bottom-edge dark iron rust pitting concentrated under DEAD (y 110..150) & FREQUENCY (y 212..232)
    for (let i = 0; i < 520; i++) {
      const inHero = i < 360;
      const x = 90 + rand() * (LOGICAL_W - 180);
      const y = inHero ? 104 + Math.pow(rand(), 0.55) * 44 : 210 + rand() * 22;
      const w = 1.5 + rand() * 7;
      const h = 1 + rand() * 4.5;
      tctx.fillStyle = rand() > 0.38 ? 'rgba(48, 22, 18, 0.42)' : 'rgba(18, 14, 14, 0.56)';
      tctx.fillRect(x, y, w, h);
    }

    // Fine vertical emulsion drips & oxidized hairline scratches
    for (let i = 0; i < 165; i++) {
      const x = 80 + rand() * (LOGICAL_W - 160);
      const y = 26 + rand() * 204;
      const len = 8 + rand() * 44;
      tctx.fillStyle = rand() > 0.5 ? 'rgba(24, 22, 20, 0.22)' : 'rgba(240, 236, 228, 0.14)';
      tctx.fillRect(x, y, 0.8 + rand() * 0.9, len);
    }

    // Horizontal micro-scratches across metal face
    for (let i = 0; i < 90; i++) {
      const x = 90 + rand() * (LOGICAL_W - 220);
      const y = 30 + rand() * 195;
      tctx.fillStyle = rand() > 0.4 ? 'rgba(238, 234, 226, 0.12)' : 'rgba(20, 16, 16, 0.25)';
      tctx.fillRect(x, y, 14 + rand() * 68, 0.8);
    }

    // Pitted emulsion micro-grain across entire metal texture
    const img = tctx.getImageData(0, 0, LOGICAL_W, LOGICAL_H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rand() - 0.5) * 28;
      const pit = rand() > 0.985 ? -56 : 0;
      d[i] = Math.max(0, Math.min(255, d[i] + n + pit));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n * 0.95 + pit));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.9 + pit));
    }
    tctx.putImageData(img, 0, 0);
    return tex;
  }

  private bakeStaticEmblem(): void {
    const dpr = this.dpr;
    const cx = LOGICAL_W * 0.5;
    const dead = buildHeroDeadPath(cx, 28, 118, 46);
    const freq = buildSubFrequencyPath(cx, 196, 30, 34);

    // 1. Build pure crisp vector alpha mask (including micro-fissure shear slices on DEAD)
    const mctx = this.maskCanvas.getContext('2d')!;
    mctx.save();
    mctx.scale(dpr, dpr);
    mctx.fillStyle = '#ffffff';
    mctx.fill(dead.path, 'evenodd');
    mctx.fill(freq.path, 'evenodd');
    mctx.restore();

    // Carve micro-fissures and displace the narrow band slightly horizontally for fractured static look
    if (dead.fissures.length > 0) {
      const snap = document.createElement('canvas');
      snap.width = this.maskCanvas.width;
      snap.height = this.maskCanvas.height;
      snap.getContext('2d')!.drawImage(this.maskCanvas, 0, 0);

      for (const f of dead.fissures) {
        const sx = Math.max(0, Math.floor(f.x * dpr));
        const sy = Math.max(0, Math.floor(f.y * dpr));
        const sw = Math.min(this.maskCanvas.width - sx, Math.ceil(f.w * dpr));
        const sh = Math.max(2, Math.ceil(f.h * dpr));
        mctx.clearRect(sx, sy, sw, sh);
        // Leave a razor 1px void at top of fracture, then redraw displaced sliver
        mctx.drawImage(snap, sx, sy, sw, sh, sx + Math.round(f.dx * dpr), sy + Math.round(dpr), sw, Math.max(1, sh - dpr));
      }
    }

    // 2. Shade masked glyphs with oxidized iron / dried bone-ash / pitted emulsion (source-atop)
    const shaded = document.createElement('canvas');
    shaded.width = this.maskCanvas.width;
    shaded.height = this.maskCanvas.height;
    const sctx = shaded.getContext('2d')!;
    sctx.drawImage(this.maskCanvas, 0, 0);
    sctx.globalCompositeOperation = 'source-atop';
    const metalTex = this.createOxidizedMetalCanvas();
    sctx.drawImage(metalTex, 0, 0, shaded.width, shaded.height);

    // Subtle razor top-edge metallic specular bevel
    sctx.globalCompositeOperation = 'source-atop';
    sctx.save();
    sctx.scale(dpr, dpr);
    sctx.strokeStyle = 'rgba(248, 244, 234, 0.36)';
    sctx.lineWidth = 1.15;
    sctx.translate(0, 0.8);
    sctx.stroke(dead.path);
    sctx.strokeStyle = 'rgba(232, 226, 214, 0.24)';
    sctx.lineWidth = 0.8;
    sctx.stroke(freq.path);
    sctx.restore();

    // 3. Composite faint dark photographic ink-bleed / shadow bloom behind letters (no box/banner!)
    const bctx = this.baseCanvas.getContext('2d')!;
    bctx.clearRect(0, 0, this.baseCanvas.width, this.baseCanvas.height);

    // Multi-pass soft dark shadow bloom derived from exact letter shapes
    bctx.save();
    bctx.scale(dpr, dpr);
    bctx.fillStyle = 'rgba(2, 3, 4, 0.86)';
    bctx.shadowColor = 'rgba(0, 0, 0, 0.96)';
    bctx.shadowBlur = 26;
    bctx.shadowOffsetY = 4;
    bctx.fill(dead.path, 'evenodd');
    bctx.shadowBlur = 16;
    bctx.fill(freq.path, 'evenodd');
    // Second tight ink-bleed pass
    bctx.shadowBlur = 8;
    bctx.shadowOffsetY = 1;
    bctx.fillStyle = 'rgba(6, 5, 5, 0.72)';
    bctx.fill(dead.path, 'evenodd');
    bctx.restore();

    // Paint the shaded oxidized-iron glyphs on top of the ink bloom
    bctx.drawImage(shaded, 0, 0);
  }

  private startGlitchSlice(playAudio: boolean): void {
    this.glitchActiveTime = 0.072;
    this.glitchBandY = 26 + Math.random() * 192;
    this.glitchBandH = 8 + Math.random() * 6;
    this.glitchShiftX = (Math.random() > 0.5 ? 1 : -1) * (4 + Math.random() * 2.5);
    this.glitchJitterY = (Math.random() - 0.5) * 2.4;
    if (playAudio) {
      this.onGlitchCrackle?.();
    }
  }

  public update(dt: number): void {
    if (!this.visible) return;
    this.elapsed += dt;

    // Slow cold metallic light sweep every 6–9s
    if (this.sweepProgress >= 0) {
      this.sweepProgress += dt * 0.48;
      if (this.sweepProgress > 1.35) {
        this.sweepProgress = -1;
        this.sweepTimer = 6.0 + Math.random() * 3.0;
      }
    } else {
      this.sweepTimer -= dt;
      if (this.sweepTimer <= 0) {
        this.sweepProgress = 0;
      }
    }

    // Organic horizontal tape-slice glitch every 5–11s
    if (this.glitchActiveTime > 0) {
      this.glitchActiveTime = Math.max(0, this.glitchActiveTime - dt);
    } else {
      this.glitchTimer -= dt;
      if (this.glitchTimer <= 0) {
        this.glitchTimer = 5.0 + Math.random() * 6.0;
        this.startGlitchSlice(true);
        this.wavePulse = Math.max(this.wavePulse, 0.75);
        this.waveSpikeCenter = 0.2 + Math.random() * 0.6;
      }
    }

    // Ambient radio hiss ECG/frequency bursts
    this.waveAutoTimer -= dt;
    if (this.waveAutoTimer <= 0) {
      this.waveAutoTimer = 2.4 + Math.random() * 3.8;
      this.wavePulse = Math.max(this.wavePulse, 0.45 + Math.random() * 0.55);
      this.waveSpikeCenter = 0.18 + Math.random() * 0.64;
    }
    this.wavePulse *= Math.exp(-3.1 * dt);
    if (this.wavePulse < 0.005) this.wavePulse = 0;

    this.renderFrame(this.elapsed);
  }

  private renderFrame(t: number): void {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const pw = this.canvas.width;
    const ph = this.canvas.height;

    ctx.clearRect(0, 0, pw, ph);

    const jitterPx = this.glitchActiveTime > 0 ? Math.round(this.glitchJitterY * dpr) : 0;
    ctx.drawImage(this.baseCanvas, 0, jitterPx);

    // 1. Slow cold metallic light sweep across the vector glyph surfaces
    if (this.sweepProgress >= 0) {
      const sctx = this.sweepCtx;
      sctx.clearRect(0, 0, pw, ph);
      sctx.drawImage(this.maskCanvas, 0, 0);
      sctx.globalCompositeOperation = 'source-atop';

      const sweepX = (-0.25 + this.sweepProgress * 1.45) * pw;
      const bandW = pw * 0.22;
      const grad = sctx.createLinearGradient(sweepX - bandW, 0, sweepX + bandW, ph * 0.35);
      grad.addColorStop(0.0, 'rgba(200, 220, 228, 0)');
      grad.addColorStop(0.42, 'rgba(218, 232, 238, 0.28)');
      grad.addColorStop(0.5, 'rgba(244, 248, 250, 0.54)');
      grad.addColorStop(0.58, 'rgba(214, 228, 234, 0.22)');
      grad.addColorStop(1.0, 'rgba(200, 220, 228, 0)');
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, pw, ph);
      sctx.globalCompositeOperation = 'source-over';

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.65;
      ctx.drawImage(this.sweepCanvas, 0, jitterPx);
      ctx.restore();
    }

    // 2. Live haunted crimson-rust oscilloscope trace slicing between DEAD and FREQUENCY
    this.drawFrequencyWaveform(ctx, t, dpr);

    // 3. Brief 70ms horizontal tape-slice glitch with ±5px red/cyan chromatic shift
    if (this.glitchActiveTime > 0) {
      const sy = Math.max(0, Math.floor(this.glitchBandY * dpr));
      const sh = Math.min(ph - sy, Math.max(2, Math.floor(this.glitchBandH * dpr)));
      const dx = Math.round(this.glitchShiftX * dpr);

      // Copy current band into sweepCanvas temporarily as scratch slice
      const sctx = this.sweepCtx;
      sctx.clearRect(0, 0, pw, sh);
      sctx.drawImage(this.canvas, 0, sy, pw, sh, 0, 0, pw, sh);

      ctx.clearRect(0, sy, pw, sh);
      // Shifted primary slice
      ctx.drawImage(this.sweepCanvas, 0, 0, pw, sh, dx, sy, pw, sh);

      // Chromatic red & cyan ghost fringes
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.58;
      ctx.fillStyle = '#b4342e';
      ctx.fillRect(0, sy, pw, Math.max(1, Math.round(dpr * 1.2)));
      ctx.drawImage(this.sweepCanvas, 0, 0, pw, sh, dx + Math.round(4.5 * dpr), sy, pw, sh);
      ctx.globalAlpha = 0.44;
      ctx.drawImage(this.sweepCanvas, 0, 0, pw, sh, dx - Math.round(4.5 * dpr), sy, pw, sh);
      ctx.restore();
    }
  }

  private drawFrequencyWaveform(ctx: CanvasRenderingContext2D, t: number, dpr: number): void {
    const startX = LOGICAL_W * 0.5 - WAVE_HALF_W;
    const width = WAVE_HALF_W * 2;
    const pulse = this.wavePulse;

    for (let i = 0; i < WAVE_SAMPLES; i++) {
      const u = i / (WAVE_SAMPLES - 1);
      // Taper cleanly to zero at left/right margins
      const edgeFade = Math.sin(u * Math.PI);
      const edgeEnv = edgeFade * edgeFade;

      // Quiet dead-flatline micro-static baseline
      const micro =
        (Math.sin(i * 1.9 + t * 38.0) * 0.38 + Math.sin(i * 4.7 - t * 61.0) * 0.28) * edgeEnv;

      // Violent localized ECG + radio interference spike envelope
      const dist = u - this.waveSpikeCenter;
      const ecgEnv = Math.exp(-dist * dist * 165.0);
      const ecgWave =
        (Math.sin(dist * 74.0 + t * 24.0) * 0.65 -
          Math.cos(dist * 150.0 - t * 46.0) * 0.45 +
          Math.sin(i * 9.3 + t * 88.0) * 0.35) *
        ecgEnv *
        pulse *
        23.5;

      // Secondary high-frequency carrier static scatter across the line during pulses
      const scatter = Math.sin(i * 13.7 + t * 96.0) * pulse * 3.2 * edgeEnv;
      this.waveYBuf[i] = WAVE_Y + micro + ecgWave + scatter;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';

    // Soft muted crimson-rust bleed glow
    ctx.beginPath();
    for (let i = 0; i < WAVE_SAMPLES; i++) {
      const x = startX + (i / (WAVE_SAMPLES - 1)) * width;
      if (i === 0) ctx.moveTo(x, this.waveYBuf[i]);
      else ctx.lineTo(x, this.waveYBuf[i]);
    }
    ctx.strokeStyle = `rgba(154, 42, 36, ${(0.24 + pulse * 0.32).toFixed(3)})`;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // Razor-thin 1px core trace with subtle gradient fade at ends
    const lineGrad = ctx.createLinearGradient(startX, 0, startX + width, 0);
    lineGrad.addColorStop(0.0, 'rgba(148, 46, 40, 0)');
    lineGrad.addColorStop(0.14, 'rgba(156, 48, 42, 0.72)');
    lineGrad.addColorStop(0.5, `rgba(196, 62, 54, ${(0.82 + pulse * 0.18).toFixed(3)})`);
    lineGrad.addColorStop(0.86, 'rgba(156, 48, 42, 0.72)');
    lineGrad.addColorStop(1.0, 'rgba(148, 46, 40, 0)');
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 1.05;
    ctx.stroke();
    ctx.restore();
  }

  public dispose(): void {
    this.el.remove();
  }
}
