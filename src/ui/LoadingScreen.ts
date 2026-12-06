import {
  createBloodSplatterLayer,
  createBloodyHandprintLayer,
  createFlashFrames,
  createGrainTile,
  disposeCanvas,
  type DripOrigin,
} from './LoadingCanvasArt';

interface DripState {
  x: number;
  startY: number;
  length: number;
  maxLength: number;
  speed: number;
  wobblePhase: number;
  wobbleAmp: number;
  width: number;
  pauseTimer: number;
  delay: number;
}

interface ScratchState {
  x: number;
  alpha: number;
  life: number;
  width: number;
}

const CLINICAL_WARNINGS: readonly string[] = [
  'Headphones strongly advised. Sound travels through concrete.',
  'Light keeps the dark back. It also shows them where you are.',
  'If the hallway goes quiet, do not turn around immediately.',
  'Hold your breath in the dark. Something in Ward 104 listens.',
  'The radio on 104.7 MHz is not asking for rescue.',
];

const ECG_SAMPLES = 220;

/**
 * Evaluates a realistic P-QRS-T cardiac monitor pulse waveform at normalized beat phase [0..1).
 */
function sampleEcgBeat(phase: number, stress01: number): number {
  let y = 0;
  // P wave
  if (phase >= 0.08 && phase < 0.2) {
    const t = (phase - 0.08) / 0.12;
    y += Math.sin(t * Math.PI) * 0.16;
  }
  // Q dip
  else if (phase >= 0.24 && phase < 0.28) {
    const t = (phase - 0.24) / 0.04;
    y -= Math.sin(t * Math.PI) * 0.22;
  }
  // R sharp arterial spike
  else if (phase >= 0.28 && phase < 0.34) {
    const t = (phase - 0.28) / 0.06;
    y += Math.sin(t * Math.PI) * (1.0 + stress01 * 0.24);
  }
  // S trough
  else if (phase >= 0.34 && phase < 0.39) {
    const t = (phase - 0.34) / 0.05;
    y -= Math.sin(t * Math.PI) * 0.36;
  }
  // T recovery wave
  else if (phase >= 0.46 && phase < 0.64) {
    const t = (phase - 0.46) / 0.18;
    y += Math.sin(t * Math.PI) * 0.26;
  }

  // Subtle ventricular tremor near high progress
  if (stress01 > 0.35) {
    y += Math.sin(phase * 64.0) * 0.055 * (stress01 - 0.35);
  }
  return y;
}

/**
 * Full-viewport procedural analog-horror loading screen & post-click tape-splice transition.
 * Zero website boxes, zero spinners, zero external assets, zero per-frame allocations,
 * and 100% teardown (rAF, listeners, offscreen canvases, and DOM node) on finish.
 */
export class LoadingScreen {
  private root: HTMLDivElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  private splatterCanvas: HTMLCanvasElement | null = null;
  private handprintCanvas: HTMLCanvasElement | null = null;
  private grainTile: HTMLCanvasElement | null = null;
  private grainPattern: CanvasPattern | null = null;
  private bgGlowGradient: CanvasGradient | null = null;
  private vigGradient: CanvasGradient | null = null;
  private barGradient: CanvasGradient | null = null;
  private flashFrames: HTMLCanvasElement[] = [];

  private width = 1280;
  private height = 720;

  private rafId = 0;
  private readonly timers = new Set<number>();
  private mountedAt = 0;
  private lastTickAt = 0;
  private disposed = false;

  private targetProgress = 0;
  private displayProgress = 0;
  private statusText = 'DECODING MAGNETIC TAPE // 04';
  private warningIndex = 0;
  private warningTimer = 0;

  private phase: 'loading' | 'spike' | 'flatline' | 'collapse' = 'loading';
  private phaseElapsed = 0;
  private collapseAmount = 0;

  private flashFrameIdx = 0;
  private flashRemaining = 0;
  private flashDuration = 0.095;
  private nextFlashIndex = 0;
  private rollBarY = 0;

  private readonly drips: DripState[] = [];
  private readonly scratches: ScratchState[] = [];
  private readonly ecgWave = new Float32Array(ECG_SAMPLES);
  private ecgPhase = 0;

  private readonly onResizeBound: () => void;

  constructor(private readonly mountParent: HTMLElement) {
    this.onResizeBound = () => this.handleResize();
    this.warningIndex = Math.floor(Math.random() * CLINICAL_WARNINGS.length);

    for (let i = 0; i < 6; i++) {
      this.scratches.push({ x: Math.random(), alpha: 0, life: Math.random() * 1.4, width: 1 });
    }

    this.mount();
  }

  private mount(): void {
    const root = document.createElement('div');
    root.className = 'df-loading-root';
    root.setAttribute('aria-live', 'polite');

    const canvas = document.createElement('canvas');
    canvas.className = 'df-loading-canvas';
    root.appendChild(canvas);
    this.mountParent.appendChild(root);

    this.root = root;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });

    this.grainTile = createGrainTile();
    this.grainPattern = this.ctx && this.grainTile ? this.ctx.createPattern(this.grainTile, 'repeat') : null;
    this.flashFrames = createFlashFrames();
    this.handleResize();

    window.addEventListener('resize', this.onResizeBound);
    this.mountedAt = performance.now();
    this.lastTickAt = this.mountedAt;
    this.rafId = requestAnimationFrame((now) => this.tick(now));
  }

  private handleResize(): void {
    if (!this.canvas || !this.ctx || this.disposed) return;
    const w = Math.max(window.innerWidth, 320);
    const h = Math.max(window.innerHeight, 240);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    disposeCanvas(this.splatterCanvas);
    disposeCanvas(this.handprintCanvas);

    const seed = 0x104700 ^ ((w * 31) ^ (h * 17));
    const splatter = createBloodSplatterLayer(w, h, seed);
    this.splatterCanvas = splatter.canvas;
    this.handprintCanvas = createBloodyHandprintLayer(w, h, seed);
    this.initDrips(splatter.dripOrigins);

    // Pre-cache static radial & tracking gradients so render() performs zero per-frame allocations
    const bgGlow = this.ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      18,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.62
    );
    bgGlow.addColorStop(0, 'rgba(36, 6, 8, 0.35)');
    bgGlow.addColorStop(0.55, 'rgba(12, 5, 6, 0.16)');
    bgGlow.addColorStop(1, 'rgba(2, 2, 3, 0.92)');
    this.bgGlowGradient = bgGlow;

    const vig = this.ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.24,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.74
    );
    vig.addColorStop(0, 'rgba(4, 3, 4, 0)');
    vig.addColorStop(0.72, 'rgba(4, 3, 4, 0.48)');
    vig.addColorStop(1, 'rgba(2, 1, 2, 0.94)');
    this.vigGradient = vig;

    const barGrad = this.ctx.createLinearGradient(0, 0, 0, 56);
    barGrad.addColorStop(0, 'rgba(199, 195, 184, 0)');
    barGrad.addColorStop(0.45, 'rgba(199, 195, 184, 0.045)');
    barGrad.addColorStop(0.55, 'rgba(122, 17, 22, 0.06)');
    barGrad.addColorStop(1, 'rgba(199, 195, 184, 0)');
    this.barGradient = barGrad;
  }

  private initDrips(origins: DripOrigin[]): void {
    this.drips.length = 0;
    for (let i = 0; i < origins.length; i++) {
      const o = origins[i];
      this.drips.push({
        x: o.x,
        startY: o.y,
        length: 4 + (i % 4) * 5,
        maxLength: o.maxLength,
        speed: 14 + (i % 5) * 6.5,
        wobblePhase: i * 1.37,
        wobbleAmp: 1.4 + (i % 3) * 1.1,
        width: o.width,
        pauseTimer: (i % 3) * 0.25,
        delay: i * 0.08,
      });
    }
  }

  public setStage(progress01: number, statusLabel: string, triggerFlash = false): void {
    if (this.disposed) return;
    this.targetProgress = Math.max(this.targetProgress, Math.min(1, progress01));
    this.statusText = statusLabel;
    if (triggerFlash) {
      this.triggerSubliminalFlash();
    }
  }

  public triggerSubliminalFlash(frameIndex?: number, durationSec = 0.092): void {
    if (this.disposed || this.flashFrames.length === 0) return;
    this.flashFrameIdx =
      frameIndex !== undefined
        ? frameIndex % this.flashFrames.length
        : this.nextFlashIndex++ % this.flashFrames.length;
    this.flashDuration = durationSec;
    this.flashRemaining = durationSec;
  }

  private waitMs(ms: number): Promise<void> {
    if (this.disposed || ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const id = window.setTimeout(() => {
        this.timers.delete(id);
        resolve();
      }, ms);
      this.timers.add(id);
    });
  }

  /**
   * Completes the initial cold boot with a minimum ~1.8s floor, violent final ECG spike,
   * 350ms dead flatline, CRT collapse fade, and complete resource disposal.
   */
  public async finishColdBoot(minDurationMs = 1800): Promise<void> {
    if (this.disposed) return;
    this.targetProgress = 1;
    const elapsed = performance.now() - this.mountedAt;
    const waitFloor = Math.max(0, minDurationMs - elapsed);
    if (waitFloor > 0) {
      await this.waitMs(waitFloor);
    }
    if (this.disposed) return;

    this.displayProgress = 1;
    this.phase = 'spike';
    this.phaseElapsed = 0;
    this.triggerSubliminalFlash(undefined, 0.105);
    await this.waitMs(170);
    if (this.disposed) return;

    this.phase = 'flatline';
    this.phaseElapsed = 0;
    this.statusText = 'SIGNAL FLATLINED // 104.7 MHz';
    await this.waitMs(350);
    if (this.disposed) return;

    this.phase = 'collapse';
    this.phaseElapsed = 0;
    await this.waitMs(280);
    this.dispose();
  }

  /**
   * Compact ~0.95s post-click bloody tape-splice transition for NEW GAME / CONTINUE / RETRY.
   * Executes `task` smoothly mid-splice, triggers optional audio stinger, then disposes completely.
   */
  public async runTransition(
    label: string,
    task: () => void,
    onAudioCue?: () => void
  ): Promise<void> {
    if (this.disposed) return;
    this.setStage(0.18, label, false);
    onAudioCue?.();

    await this.waitMs(120);
    if (this.disposed) return;

    this.setStage(0.56, label, true);
    await this.waitMs(110);
    if (this.disposed) return;

    task();
    this.setStage(0.92, label, false);
    await this.waitMs(220);
    if (this.disposed) return;

    this.displayProgress = 1;
    this.phase = 'spike';
    this.phaseElapsed = 0;
    this.triggerSubliminalFlash(undefined, 0.085);
    await this.waitMs(110);
    if (this.disposed) return;

    this.phase = 'flatline';
    this.phaseElapsed = 0;
    this.statusText = 'SIGNAL LOCKED // 104.7 MHz';
    await this.waitMs(210);
    if (this.disposed) return;

    this.phase = 'collapse';
    this.phaseElapsed = 0;
    await this.waitMs(220);
    this.dispose();
  }

  public static async playTransition(
    mountParent: HTMLElement,
    label: string,
    task: () => void,
    onAudioCue?: () => void
  ): Promise<void> {
    const screen = new LoadingScreen(mountParent);
    await screen.runTransition(label, task, onAudioCue);
  }

  private tick(now: number): void {
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTickAt) * 0.001));
    this.lastTickAt = now;

    this.updateSimulation(dt, (now - this.mountedAt) * 0.001);
    this.render((now - this.mountedAt) * 0.001);

    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  private updateSimulation(dt: number, elapsed: number): void {
    // Smooth progress chase so ECG sweep never teleports awkwardly
    const diff = this.targetProgress - this.displayProgress;
    this.displayProgress += diff * Math.min(1, dt * 6.5);
    if (this.targetProgress >= 1 && this.displayProgress > 0.992) {
      this.displayProgress = 1;
    }

    this.phaseElapsed += dt;
    if (this.phase === 'collapse') {
      this.collapseAmount = Math.min(1, this.phaseElapsed / 0.25);
    }

    if (this.flashRemaining > 0) {
      this.flashRemaining = Math.max(0, this.flashRemaining - dt);
    }

    this.warningTimer += dt;
    if (this.warningTimer >= 3.4) {
      this.warningTimer = 0;
      this.warningIndex = (this.warningIndex + 1) % CLINICAL_WARNINGS.length;
    }

    // Slow rolling VHS tracking interference band
    this.rollBarY = (this.rollBarY + dt * this.height * 0.22) % (this.height + 120);

    // Viscous gravity drips with sticky-slip uneven creeping
    for (let i = 0; i < this.drips.length; i++) {
      const d = this.drips[i];
      if (d.delay > 0) {
        d.delay -= dt;
        continue;
      }
      if (d.length >= d.maxLength) continue;
      if (d.pauseTimer > 0) {
        d.pauseTimer -= dt;
        continue;
      }
      const surge = 0.55 + 0.45 * Math.sin(elapsed * 2.1 + d.wobblePhase);
      d.length = Math.min(d.maxLength, d.length + d.speed * surge * dt);
      if (Math.sin(elapsed * 5.7 + d.wobblePhase * 3.1) > 0.965) {
        d.pauseTimer = 0.18 + (i % 3) * 0.14;
      }
    }

    // Vertical cellulose film scratches
    for (let i = 0; i < this.scratches.length; i++) {
      const s = this.scratches[i];
      s.life -= dt;
      if (s.life <= 0) {
        s.x = Math.random();
        s.alpha = Math.random() < 0.42 ? 0.06 + Math.random() * 0.12 : 0;
        s.life = 0.14 + Math.random() * 0.55;
        s.width = Math.random() < 0.25 ? 1.4 : 0.7;
      }
    }

    // Advance cardiac ECG trace (accelerating & erratic near 90%, violent on spike, flatline at end)
    const stress = Math.max(0, Math.min(1, (this.displayProgress - 0.35) / 0.6));
    const beatHz = this.phase === 'spike' ? 3.8 : 1.15 + stress * 1.35;
    this.ecgPhase = (this.ecgPhase + dt * beatHz) % 1;

    for (let i = 0; i < ECG_SAMPLES; i++) {
      const u = i / (ECG_SAMPLES - 1);
      if (this.phase === 'flatline' || this.phase === 'collapse') {
        this.ecgWave[i] = 0;
      } else if (this.phase === 'spike') {
        const spikeDist = Math.abs(u - 0.88);
        const burst = spikeDist < 0.12 ? Math.sin((u - 0.76) * 84) * (1.45 - spikeDist * 10) : 0;
        this.ecgWave[i] = burst + Math.sin(u * 130 + elapsed * 45) * 0.14;
      } else {
        const p = (u * 2.35 - this.ecgPhase * 1.0 + 4.0) % 1.0;
        this.ecgWave[i] = sampleEcgBeat(p, stress);
      }
    }
  }

  private render(elapsed: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.width;
    const h = this.height;

    ctx.clearRect(0, 0, w, h);

    // Apply sharp CRT horizontal collapse fade during final 280ms
    const globalAlpha = this.phase === 'collapse' ? Math.max(0, 1 - this.collapseAmount * 1.08) : 1;
    if (globalAlpha <= 0.004) return;

    ctx.save();
    ctx.globalAlpha = globalAlpha;

    // 1. Damaged darkroom substrate (#040304)
    ctx.fillStyle = '#040304';
    ctx.fillRect(0, 0, w, h);

    if (this.phase === 'collapse') {
      const squashY = Math.max(0.015, 1 - this.collapseAmount * 0.96);
      ctx.translate(0, h * 0.5);
      ctx.scale(1, squashY);
      ctx.translate(0, -h * 0.5);
    }

    // Subtle bruised crimson-charcoal darkroom glow in deep center (cached gradient)
    if (this.bgGlowGradient) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 1.65);
      ctx.save();
      ctx.globalAlpha *= 0.8 + pulse * 0.2;
      ctx.fillStyle = this.bgGlowGradient;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // 2. Partial smeared bloody handprint subtly revealed by flickering cold lens illumination
    if (this.handprintCanvas) {
      const handFlicker =
        0.38 +
        0.22 * Math.sin(elapsed * 2.4) +
        (Math.sin(elapsed * 19.3) > 0.92 ? 0.24 : 0) +
        (this.flashRemaining > 0 ? 0.25 : 0);
      ctx.save();
      ctx.globalAlpha *= Math.min(0.86, handFlicker);
      ctx.drawImage(this.handprintCanvas, 0, 0, w, h);
      ctx.restore();
    }

    // 3. Pre-rendered arterial blood splatters + live creeping viscous gravity drips
    if (this.splatterCanvas) {
      ctx.drawImage(this.splatterCanvas, 0, 0, w, h);
    }
    this.renderGravityDrips(ctx);

    // 4. Subliminal clinical horror micro-cut (70-110ms) with horizontal RGB tear
    if (this.flashRemaining > 0 && this.flashFrames.length > 0) {
      this.renderSubliminalFlash(ctx, w, h);
    }

    // 5. Animated high-ISO film grain, vertical cellulose scratches, rolling VHS tracking bar & lens vignette
    this.renderAnalogArtifacts(ctx, w, h, elapsed);

    // 6. Live arterial-crimson cardiac ECG progress trace & restrained clinical typography
    this.renderCardiacHud(ctx, w, h, elapsed);

    // Brief phosphor line flash right as CRT collapses shut
    if (this.phase === 'collapse' && this.collapseAmount > 0.45 && this.collapseAmount < 0.92) {
      ctx.fillStyle = `rgba(210, 198, 190, ${(1 - this.collapseAmount) * 0.55})`;
      ctx.fillRect(0, h * 0.5 - 1, w, 2);
    }

    ctx.restore();
  }

  private renderGravityDrips(ctx: CanvasRenderingContext2D): void {
    for (let i = 0; i < this.drips.length; i++) {
      const d = this.drips[i];
      if (d.length <= 2) continue;

      const endY = d.startY + d.length;
      const midY = d.startY + d.length * 0.5;
      const sway1 = Math.sin(d.wobblePhase + d.length * 0.025) * d.wobbleAmp;
      const sway2 = Math.cos(d.wobblePhase * 1.4 + d.length * 0.032) * d.wobbleAmp * 0.85;
      const endX = d.x + sway2;

      // Tapering dark-crimson trail
      ctx.beginPath();
      ctx.moveTo(d.x, d.startY);
      ctx.quadraticCurveTo(d.x + sway1, midY, endX, endY);
      ctx.strokeStyle = 'rgba(84, 9, 13, 0.82)';
      ctx.lineWidth = Math.max(0.9, d.width * 0.72);
      ctx.lineCap = 'round';
      ctx.stroke();

      // Heavy viscous teardrop bead at bottom tip
      const beadR = d.width * 1.05;
      ctx.beginPath();
      ctx.ellipse(endX, endY, beadR * 0.88, beadR * 1.32, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#5c0a0e';
      ctx.fill();

      // Tiny pale wet glass meniscus glint on bead
      ctx.beginPath();
      ctx.arc(endX - beadR * 0.28, endY - beadR * 0.25, Math.max(0.6, beadR * 0.28), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(226, 200, 194, 0.26)';
      ctx.fill();
    }
  }

  private renderSubliminalFlash(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const frame = this.flashFrames[this.flashFrameIdx];
    if (!frame) return;

    const norm = Math.min(1, this.flashRemaining / Math.max(0.01, this.flashDuration));
    const intensity = Math.sin(norm * Math.PI) * 0.78;
    const tearX = (Math.random() - 0.5) * 18;

    ctx.save();
    // Main ghostly clinical flash
    ctx.globalAlpha *= intensity;
    ctx.drawImage(frame, tearX, 0, w, h);

    // Chromatic horizontal RGB tear pass (crimson shift)
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha *= 0.42;
    ctx.drawImage(frame, tearX - 9, 2, w, h);
    ctx.fillStyle = 'rgba(130, 18, 22, 0.34)';
    ctx.fillRect(0, h * (0.28 + Math.random() * 0.36), w, 10 + Math.random() * 24);
    ctx.restore();
  }

  private renderAnalogArtifacts(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    elapsed: number
  ): void {
    // High-ISO tiled grain stamped with frame-shifting offset (cached pattern, zero per-frame alloc)
    if (this.grainPattern) {
      ctx.save();
      const ox = Math.floor(Math.sin(elapsed * 97.3) * 64);
      const oy = Math.floor(Math.cos(elapsed * 73.1) * 64);
      ctx.translate(ox, oy);
      ctx.fillStyle = this.grainPattern;
      ctx.globalAlpha *= 0.65;
      ctx.fillRect(-ox, -oy, w, h);
      ctx.restore();
    }

    // Slow rolling VHS tracking interference band (cached gradient translated vertically)
    if (this.barGradient) {
      const barY = this.rollBarY - 60;
      ctx.save();
      ctx.translate(0, barY);
      ctx.fillStyle = this.barGradient;
      ctx.fillRect(0, 0, w, 56);
      ctx.restore();
    }

    // Vertical cellulose film scratches
    for (let i = 0; i < this.scratches.length; i++) {
      const s = this.scratches[i];
      if (s.alpha <= 0.005) continue;
      ctx.fillStyle = `rgba(210, 204, 192, ${s.alpha})`;
      ctx.fillRect(s.x * w, 0, s.width, h);
    }

    // Dark pulsing wet-lens vignette (cached gradient modulated via globalAlpha)
    if (this.vigGradient) {
      const vigPulse = 0.88 + 0.1 * Math.sin(elapsed * 2.2);
      ctx.save();
      ctx.globalAlpha *= vigPulse;
      ctx.fillStyle = this.vigGradient;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  private renderCardiacHud(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    elapsed: number
  ): void {
    const traceW = Math.min(540, w * 0.74);
    const leftX = (w - traceW) * 0.5;
    const baseY = h * 0.68;
    const amp = Math.min(44, h * 0.062);

    // Faint unlit oscilloscope baseline wire
    ctx.strokeStyle = 'rgba(122, 17, 22, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftX, baseY);
    ctx.lineTo(leftX + traceW, baseY);
    ctx.stroke();

    // Active glowing arterial-crimson ECG polyline sweeping proportionally to real progress
    const progress = Math.max(0.02, Math.min(1, this.displayProgress));
    const activeSamples = Math.max(2, Math.floor(progress * (ECG_SAMPLES - 1)));

    ctx.save();
    ctx.strokeStyle = this.phase === 'flatline' ? '#8c161c' : '#a81c22';
    ctx.lineWidth = 1.5;
    ctx.shadowColor = 'rgba(154, 24, 30, 0.85)';
    ctx.shadowBlur = this.phase === 'spike' ? 16 : 9;
    ctx.beginPath();

    let headX = leftX;
    let headY = baseY;
    for (let i = 0; i <= activeSamples; i++) {
      const u = i / (ECG_SAMPLES - 1);
      const px = leftX + u * traceW;
      const py = baseY - this.ecgWave[i] * amp;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
      headX = px;
      headY = py;
    }
    ctx.stroke();

    // Phosphor-ash leading cardiac dot
    ctx.shadowBlur = 12;
    ctx.shadowColor = 'rgba(220, 90, 86, 0.9)';
    ctx.fillStyle = '#e8d8d0';
    ctx.beginPath();
    ctx.arc(headX, headY, this.phase === 'flatline' ? 2.0 : 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Restrained Share Tech Mono telemetry header & trembling clinical status
    const jitterX = this.flashRemaining > 0 || this.phase === 'spike' ? (Math.random() - 0.5) * 4.5 : Math.sin(elapsed * 29) > 0.97 ? 1 : 0;
    const pct = Math.round(progress * 100);

    ctx.save();
    ctx.font = '10.5px "Share Tech Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(199, 195, 184, 0.44)';
    ctx.textAlign = 'left';
    ctx.fillText('ST. JUDE MEMORIAL // TAPE 04', leftX, baseY - amp - 12);

    ctx.textAlign = 'right';
    ctx.fillStyle = this.phase === 'flatline' ? 'rgba(168, 34, 38, 0.86)' : 'rgba(199, 195, 184, 0.56)';
    ctx.fillText(`${String(pct).padStart(2, '0')}%  //  104.7 MHz`, leftX + traceW, baseY - amp - 12);

    // Status line beneath trace
    ctx.textAlign = 'center';
    ctx.font = '12px "Share Tech Mono", ui-monospace, monospace';
    ctx.fillStyle = this.phase === 'flatline' ? 'rgba(182, 42, 46, 0.92)' : 'rgba(199, 195, 184, 0.82)';
    ctx.fillText(this.statusText, w * 0.5 + jitterX, baseY + 34);

    // Quiet rotating scratched clinical warning in Special Elite along lower margin
    const warnAlpha = Math.sin(Math.min(1, this.warningTimer / 3.4) * Math.PI);
    const clampedWarn = Math.max(0.28, Math.min(0.68, warnAlpha * 0.78));
    ctx.font = '13px "Special Elite", "Courier New", monospace';
    ctx.fillStyle = `rgba(199, 195, 184, ${clampedWarn})`;
    ctx.fillText(CLINICAL_WARNINGS[this.warningIndex], w * 0.5, h - Math.max(36, h * 0.075));
    ctx.restore();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.timers.forEach((id) => window.clearTimeout(id));
    this.timers.clear();
    window.removeEventListener('resize', this.onResizeBound);

    disposeCanvas(this.splatterCanvas);
    disposeCanvas(this.handprintCanvas);
    disposeCanvas(this.grainTile);
    this.splatterCanvas = null;
    this.handprintCanvas = null;
    this.grainTile = null;
    this.grainPattern = null;
    this.bgGlowGradient = null;
    this.vigGradient = null;
    this.barGradient = null;

    for (let i = 0; i < this.flashFrames.length; i++) {
      disposeCanvas(this.flashFrames[i]);
    }
    this.flashFrames.length = 0;

    disposeCanvas(this.canvas);
    this.canvas = null;
    this.ctx = null;

    if (this.root && this.root.parentNode) {
      this.root.parentNode.removeChild(this.root);
    }
    this.root = null;
  }
}
