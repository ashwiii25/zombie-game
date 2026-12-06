import type { NoiseBuffers, SoundId } from './SoundTypes';

const activeFallbackTimers = new Set<number>();

export function clearAllSynthFallbackTimers(): void {
  activeFallbackTimers.forEach((id) => window.clearTimeout(id));
  activeFallbackTimers.clear();
}

export interface VoiceSynthOptions {
  volume: number;
  pitch: number;
}

/**
 * Pre-generates white, pink (Paul Kellet), and brownian noise buffers once on AudioContext init.
 */
export function createNoiseBuffers(ctx: AudioContext): NoiseBuffers {
  const sr = ctx.sampleRate;

  const white = ctx.createBuffer(1, Math.floor(sr * 2.0), sr);
  const wData = white.getChannelData(0);
  for (let i = 0; i < wData.length; i++) {
    wData[i] = Math.random() * 2 - 1;
  }

  const pink = ctx.createBuffer(1, Math.floor(sr * 2.0), sr);
  const pData = pink.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < pData.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }

  const brown = ctx.createBuffer(1, Math.floor(sr * 4.0), sr);
  const brData = brown.getChannelData(0);
  let last = 0;
  for (let i = 0; i < brData.length; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.024 * w) / 1.024;
    brData[i] = Math.max(-1, Math.min(1, last * 3.1));
  }

  return { white, pink, brown };
}

/**
 * Generates a realistic 2.2s stereo hospital corridor synthetic impulse response
 * with discrete tiled early reflections and a dampened high-frequency late tail.
 */
export function createHospitalReverbIR(ctx: AudioContext, durationSec = 2.2): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.floor(sr * durationSec);
  const ir = ctx.createBuffer(2, length, sr);

  const earlyTaps: ReadonlyArray<[number, number, number]> = [
    [0.014, 0.44, 0.38],
    [0.027, 0.31, 0.36],
    [0.043, 0.25, 0.22],
    [0.068, 0.18, 0.21],
    [0.095, 0.14, 0.12],
  ];

  for (let ch = 0; ch < 2; ch++) {
    const out = ir.getChannelData(ch);
    let lpState = 0;

    for (let i = 0; i < length; i++) {
      const t = i / sr;
      // Progressive HF damping as tail ages (cold concrete & tiled corridor decay)
      const alpha = Math.max(0.06, 0.48 * Math.exp(-t * 1.45));
      const noise = Math.random() * 2 - 1;
      lpState += alpha * (noise - lpState);

      const env = Math.exp(-t * 2.75) * (1 - Math.exp(-t * 38));
      out[i] = lpState * env * 0.42;
    }

    // Stamp discrete corridor wall/ceiling early reflections
    for (let k = 0; k < earlyTaps.length; k++) {
      const [delaySec, gainL, gainR] = earlyTaps[k];
      const offset = ch === 1 ? 0.0018 * (k + 1) : 0;
      const idx = Math.floor((delaySec + offset) * sr);
      if (idx >= 0 && idx < length - 3) {
        const g = ch === 0 ? gainL : gainR;
        out[idx] += g;
        out[idx + 1] += g * 0.45;
        out[idx + 2] -= g * 0.2;
      }
    }
  }

  return ir;
}

/**
 * Synthesizes a procedural one-shot voice into `dest`, auto-disconnects every created node
 * when playback ends, and calls `onCleanup` exactly once to release the voice slot.
 */
export function synthesizeOneShot(
  ctx: AudioContext,
  buffers: NoiseBuffers,
  type: SoundId,
  dest: AudioNode,
  opts: VoiceSynthOptions,
  onCleanup: () => void
): void {
  const now = ctx.currentTime;
  const vol = opts.volume;
  const pitch = opts.pitch;
  const nodes: AudioNode[] = [];
  let maxEnd = now + 0.15;
  let cleaned = false;

  const track = <T extends AudioNode>(n: T): T => {
    nodes.push(n);
    return n;
  };

  let fallbackTimerId = 0;

  const finalize = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimerId !== 0) {
      window.clearTimeout(fallbackTimerId);
      activeFallbackTimers.delete(fallbackTimerId);
      fallbackTimerId = 0;
    }
    for (let i = 0; i < nodes.length; i++) {
      try {
        nodes[i].disconnect();
      } catch {
        // already disconnected
      }
    }
    onCleanup();
  };

  const addNoise = (
    buf: AudioBuffer,
    startDelay: number,
    dur: number,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    peakGain: number,
    attack = 0.008
  ): AudioBufferSourceNode => {
    const src = track(ctx.createBufferSource());
    src.buffer = buf;
    const flt = track(ctx.createBiquadFilter());
    flt.type = filterType;
    flt.frequency.setValueAtTime(Math.max(40, freq * pitch), now + startDelay);
    flt.Q.value = q;

    const g = track(ctx.createGain());
    const t0 = now + startDelay;
    const tEnd = t0 + dur;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain * vol), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    src.connect(flt);
    flt.connect(g);
    g.connect(dest);
    const offset = Math.random() * Math.max(0.05, buf.duration - dur - 0.05);
    src.start(t0, offset, dur + 0.02);
    if (tEnd + 0.04 > maxEnd) maxEnd = tEnd + 0.04;
    return src;
  };

  const addOsc = (
    wave: OscillatorType,
    startDelay: number,
    dur: number,
    fStart: number,
    fEnd: number,
    peakGain: number,
    attack = 0.006,
    filterHz?: number
  ): OscillatorNode => {
    const osc = track(ctx.createOscillator());
    osc.type = wave;
    const t0 = now + startDelay;
    const tEnd = t0 + dur;
    osc.frequency.setValueAtTime(Math.max(20, fStart * pitch), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd * pitch), tEnd);

    const g = track(ctx.createGain());
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain * vol), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    if (filterHz) {
      const flt = track(ctx.createBiquadFilter());
      flt.type = 'bandpass';
      flt.frequency.value = filterHz * pitch;
      flt.Q.value = 3.2;
      osc.connect(flt);
      flt.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(dest);
    osc.start(t0);
    osc.stop(tEnd + 0.02);
    if (tEnd + 0.04 > maxEnd) maxEnd = tEnd + 0.04;
    return osc;
  };

  let tailSource: AudioScheduledSourceNode;

  switch (type) {
    case 'footstep_tile':
      addOsc('triangle', 0, 0.055, 195 + Math.random() * 45, 72, 0.24, 0.004);
      tailSource = addNoise(buffers.white, 0, 0.09, 'bandpass', 1250 + Math.random() * 420, 1.8, 0.26, 0.004);
      break;

    case 'footstep_puddle':
      addOsc('sine', 0, 0.075, 130, 58, 0.2, 0.006);
      addNoise(buffers.pink, 0.004, 0.14, 'bandpass', 680 + Math.random() * 180, 1.1, 0.34, 0.01);
      tailSource = addNoise(buffers.white, 0.012, 0.22, 'bandpass', 2350 + Math.random() * 650, 1.4, 0.32, 0.014);
      break;

    case 'footstep_metal':
      addOsc('triangle', 0, 0.14, 185, 148, 0.28, 0.003);
      addOsc('sine', 0, 0.22, 294, 286, 0.16, 0.004);
      addOsc('sine', 0, 0.24, 442, 434, 0.11, 0.004);
      tailSource = addNoise(buffers.white, 0, 0.11, 'highpass', 1750, 0.8, 0.22, 0.003);
      break;

    case 'footstep_concrete':
      addOsc('sine', 0, 0.065, 135, 52, 0.26, 0.005);
      tailSource = addNoise(buffers.pink, 0, 0.11, 'bandpass', 520 + Math.random() * 160, 1.3, 0.3, 0.006);
      break;

    case 'flashlight_click':
      addOsc('square', 0, 0.018, 2200, 680, 0.18, 0.0015);
      addNoise(buffers.white, 0, 0.022, 'highpass', 2400, 1.0, 0.24, 0.0015);
      tailSource = addOsc('triangle', 0.022, 0.026, 1550, 420, 0.16, 0.0015);
      break;

    case 'door_open':
    case 'door_close': {
      const opening = type === 'door_open';
      addOsc('triangle', 0, 0.14, opening ? 210 : 155, 68, 0.34, 0.004);
      addNoise(buffers.white, 0, 0.08, 'bandpass', 980, 2.0, 0.24, 0.003);
      tailSource = addOsc('sawtooth', 0.05, 0.48, opening ? 290 : 395, opening ? 470 : 240, 0.085, 0.06, 920);
      break;
    }

    case 'door_slam':
      addOsc('sawtooth', 0, 0.26, 145, 36, 0.56, 0.003);
      tailSource = addNoise(buffers.pink, 0, 0.34, 'lowpass', 720, 0.9, 0.52, 0.004);
      break;

    case 'pickup':
      addOsc('sine', 0, 0.11, 560, 820, 0.22, 0.005);
      tailSource = addOsc('triangle', 0.04, 0.14, 1180, 1420, 0.12, 0.005);
      break;

    case 'breaker_power':
      addOsc('square', 0, 0.18, 118, 40, 0.42, 0.003);
      addNoise(buffers.white, 0.01, 0.12, 'bandpass', 1600, 1.5, 0.26, 0.004);
      tailSource = addOsc('sawtooth', 0.14, 0.85, 82, 184, 0.18, 0.14, 420);
      break;

    case 'paper_rustle':
      addNoise(buffers.white, 0, 0.12, 'highpass', 2100, 0.9, 0.14, 0.02);
      tailSource = addNoise(buffers.pink, 0.06, 0.16, 'bandpass', 2600, 1.3, 0.12, 0.02);
      break;

    case 'static_burst':
      tailSource = addNoise(buffers.white, 0, 0.28, 'bandpass', 1480, 1.1, 0.24, 0.012);
      break;

    case 'pipe_bang':
      addOsc('triangle', 0, 0.62, 248, 236, 0.36, 0.003);
      addOsc('sine', 0, 0.85, 392, 386, 0.22, 0.004);
      addOsc('sine', 0, 0.95, 614, 608, 0.14, 0.004);
      tailSource = addNoise(buffers.white, 0, 0.14, 'bandpass', 1800, 1.8, 0.3, 0.002);
      break;

    case 'wet_scrape':
      addOsc('sawtooth', 0, 0.95, 92, 64, 0.14, 0.15, 310);
      tailSource = addNoise(buffers.pink, 0.04, 1.05, 'bandpass', 1120, 2.8, 0.22, 0.16);
      break;

    case 'inhuman_groan':
      addOsc('sawtooth', 0, 1.35, 98, 62, 0.24, 0.22, 260);
      addOsc('triangle', 0.05, 1.25, 146, 94, 0.14, 0.25, 580);
      tailSource = addNoise(buffers.brown, 0, 1.4, 'bandpass', 320, 2.4, 0.26, 0.24);
      break;

    case 'muffled_scream':
      addOsc('sawtooth', 0, 0.92, 620, 410, 0.16, 0.07, 1380);
      tailSource = addNoise(buffers.pink, 0.02, 0.95, 'bandpass', 1180, 3.6, 0.22, 0.08);
      break;

    case 'stinger_impact':
      addOsc('sine', 0, 1.15, 86, 26, 0.68, 0.005);
      addOsc('sawtooth', 0, 0.72, 415, 378, 0.22, 0.008, 1650);
      tailSource = addNoise(buffers.brown, 0, 1.05, 'lowpass', 380, 0.8, 0.54, 0.008);
      break;

    case 'gunshot':
      addOsc('sine', 0, 0.28, 165, 34, 0.72, 0.002);
      addNoise(buffers.white, 0, 0.14, 'highpass', 1200, 0.7, 0.75, 0.0015);
      tailSource = addNoise(buffers.pink, 0.015, 0.58, 'lowpass', 950, 0.7, 0.56, 0.004);
      break;

    case 'door_knock':
      addOsc('triangle', 0, 0.09, 168 + Math.random() * 22, 68, 0.44, 0.003);
      tailSource = addNoise(buffers.pink, 0, 0.12, 'bandpass', 480 + Math.random() * 90, 2.6, 0.42, 0.004);
      break;

    case 'electrical_arc':
      addOsc('sawtooth', 0, 0.12, 1850, 320, 0.28, 0.002, 2400);
      addNoise(buffers.white, 0, 0.16, 'highpass', 2200, 1.2, 0.46, 0.002);
      addNoise(buffers.white, 0.18, 0.12, 'bandpass', 3100, 2.2, 0.38, 0.003);
      tailSource = addOsc('sawtooth', 0.26, 0.55, 120, 42, 0.22, 0.02, 340);
      break;

    case 'phantom_whisper':
      addNoise(buffers.pink, 0, 0.52, 'bandpass', 1850 + Math.random() * 240, 4.8, 0.34, 0.12);
      addNoise(buffers.white, 0.16, 0.58, 'bandpass', 2950 + Math.random() * 320, 6.2, 0.26, 0.14);
      tailSource = addNoise(buffers.pink, 0.42, 0.48, 'bandpass', 1420, 4.2, 0.28, 0.1);
      break;

    case 'bandage_heal':
      // 1.5s cloth/gauze wrapping + adhesive rip
      addNoise(buffers.pink, 0, 0.36, 'bandpass', 1550, 1.8, 0.22, 0.05);
      addNoise(buffers.white, 0.38, 0.34, 'bandpass', 2200, 2.2, 0.18, 0.04);
      addNoise(buffers.pink, 0.78, 0.38, 'bandpass', 1380, 1.7, 0.24, 0.05);
      tailSource = addNoise(buffers.white, 1.18, 0.26, 'highpass', 2400, 1.2, 0.2, 0.02);
      break;

    case 'shutter_grind':
      addOsc('sawtooth', 0, 1.4, 72, 54, 0.34, 0.08, 220);
      addOsc('triangle', 0.05, 1.35, 138, 122, 0.2, 0.12, 460);
      tailSource = addNoise(buffers.brown, 0, 1.45, 'bandpass', 340, 1.6, 0.36, 0.1);
      break;

    case 'ui_relay_click':
      // Crisp, subtle low mechanical tape-deck relay tick
      addOsc('triangle', 0, 0.022, 240, 96, 0.24, 0.0015);
      tailSource = addNoise(buffers.white, 0, 0.018, 'bandpass', 1480, 2.4, 0.18, 0.001);
      break;

    case 'title_gate_boom':
      // Deep sub-bass resonance + short analog radio static sweep on Cold Open transition
      addOsc('sine', 0, 1.55, 58, 27, 0.62, 0.035);
      addOsc('triangle', 0.02, 1.15, 114, 52, 0.18, 0.06, 210);
      addNoise(buffers.white, 0, 0.34, 'bandpass', 1950, 1.4, 0.22, 0.018);
      tailSource = addNoise(buffers.brown, 0, 1.45, 'lowpass', 240, 0.9, 0.38, 0.05);
      break;

    case 'drifter_groan':
      // Wet phlegmy formant-filtered rasping groan + choked wet gasp
      addOsc('sawtooth', 0, 1.05, 108 + Math.random() * 18, 72, 0.22, 0.14, 340);
      addOsc('sawtooth', 0.08, 0.92, 162, 118, 0.13, 0.18, 860);
      addNoise(buffers.pink, 0.04, 0.65, 'bandpass', 620, 4.2, 0.28, 0.12);
      tailSource = addNoise(buffers.white, 0.56, 0.42, 'bandpass', 1420, 3.8, 0.18, 0.09);
      break;

    case 'crawler_slap':
      // Rapid wet floor palm-slap + guttural wheezing throat click
      addOsc('sine', 0, 0.065, 148, 56, 0.28, 0.004);
      addNoise(buffers.pink, 0, 0.11, 'bandpass', 940 + Math.random() * 240, 1.6, 0.36, 0.006);
      addNoise(buffers.white, 0.14, 0.09, 'bandpass', 1750, 2.2, 0.26, 0.006);
      tailSource = addNoise(buffers.pink, 0.22, 0.34, 'bandpass', 1180, 4.6, 0.22, 0.05);
      break;

    case 'stalker_click':
      // Chilling hollow wood/bone throat-clicking chatter
      addOsc('triangle', 0, 0.032, 680 + Math.random() * 120, 210, 0.32, 0.002, 1120);
      addOsc('triangle', 0.085, 0.028, 740, 240, 0.26, 0.002, 1280);
      addOsc('triangle', 0.165, 0.034, 620, 195, 0.29, 0.002, 980);
      addOsc('triangle', 0.29, 0.03, 710, 220, 0.24, 0.002, 1160);
      tailSource = addNoise(buffers.white, 0.02, 0.36, 'bandpass', 1950, 3.8, 0.18, 0.03);
      break;

    case 'stalker_screech':
      // Sharp agonized flashlight recoil shriek + wet hiss
      addOsc('sawtooth', 0, 0.72, 980, 520, 0.28, 0.018, 1780);
      addOsc('sawtooth', 0.03, 0.66, 1420, 810, 0.2, 0.025, 2450);
      tailSource = addNoise(buffers.white, 0, 0.85, 'bandpass', 2650, 2.2, 0.34, 0.02);
      break;

    case 'grab_bite':
      // Visceral wet crunch + deep low-end impact thud
      addOsc('sine', 0, 0.28, 125, 32, 0.75, 0.004);
      addOsc('sawtooth', 0.01, 0.16, 260, 78, 0.42, 0.004, 520);
      addNoise(buffers.white, 0, 0.14, 'bandpass', 1850, 1.5, 0.64, 0.003);
      tailSource = addNoise(buffers.pink, 0.04, 0.32, 'bandpass', 880, 1.8, 0.56, 0.008);
      break;

    case 'grab_shove':
      // Explosive break-free shove impact + staggered grunt
      addOsc('sine', 0, 0.22, 145, 42, 0.68, 0.003);
      addOsc('sawtooth', 0.04, 0.36, 155, 86, 0.24, 0.02, 420);
      tailSource = addNoise(buffers.pink, 0, 0.28, 'lowpass', 920, 0.9, 0.52, 0.005);
      break;

    case 'adrenaline_thump':
      // Crisp sub-bass close-call thump + brief ragged player exhale
      addOsc('sine', 0, 0.36, 74, 28, 0.62, 0.006);
      addNoise(buffers.brown, 0, 0.22, 'lowpass', 220, 1.1, 0.38, 0.008);
      tailSource = addNoise(buffers.pink, 0.12, 0.46, 'bandpass', 860, 2.4, 0.22, 0.08);
      break;

    case 'loading_splice':
      // Wet tape-drag static swell + two urgent muffled heartbeats -> brief clinical flatline tone
      addOsc('sine', 0.06, 0.14, 64, 29, 0.56, 0.008);
      addOsc('sine', 0.18, 0.12, 54, 26, 0.42, 0.008);
      addOsc('sine', 0.38, 0.14, 68, 30, 0.62, 0.008);
      addOsc('sine', 0.49, 0.12, 56, 26, 0.46, 0.008);
      addNoise(buffers.brown, 0.0, 0.62, 'lowpass', 320, 1.1, 0.34, 0.06);
      addNoise(buffers.white, 0.04, 0.56, 'bandpass', 1750, 2.0, 0.18, 0.05);
      addOsc('sine', 0.64, 0.28, 985, 980, 0.11, 0.014, 1400);
      tailSource = addNoise(buffers.pink, 0.62, 0.34, 'bandpass', 1200, 1.8, 0.14, 0.02);
      break;
  }

  tailSource.onended = finalize;
  const fallbackMs = Math.max(150, Math.ceil((maxEnd - now) * 1000) + 120);
  fallbackTimerId = window.setTimeout(finalize, fallbackMs);
  activeFallbackTimers.add(fallbackTimerId);
}
