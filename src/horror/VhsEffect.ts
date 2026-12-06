import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export type GraphicsPreset = 'high' | 'performance';

const BASELINE_INTERFERENCE = 0.04;

const VhsShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uCurvature: { value: 0.035 },
    uInterference: { value: BASELINE_INTERFERENCE },
    uDamagePulse: { value: 0 },
    uLowHealth: { value: 0 },
    uChase: { value: 0 },
    uPerformance: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uCurvature;
    uniform float uInterference;
    uniform float uDamagePulse;
    uniform float uLowHealth;
    uniform float uChase;
    uniform float uPerformance;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float hash11(float p) {
      p = fract(p * 0.1031);
      p *= p + 33.33;
      p *= p + p;
      return fract(p);
    }

    vec2 barrelDistort(vec2 uv, float k) {
      vec2 centered = uv * 2.0 - 1.0;
      float r2 = dot(centered, centered);
      centered *= 1.0 + k * r2 + (k * 0.45) * r2 * r2;
      return centered * 0.5 + 0.5;
    }

    void main() {
      // 1. Subtle camcorder lens curvature (barrel distortion + soft edge falloff)
      vec2 uv = barrelDistort(vUv, uCurvature);
      vec2 edgeDist = min(uv, 1.0 - uv);
      float edgeMask = smoothstep(0.0, 0.018, edgeDist.x) * smoothstep(0.0, 0.018, edgeDist.y);
      if (edgeMask <= 0.001) {
        gl_FragColor = vec4(0.01, 0.012, 0.014, 1.0);
        return;
      }

      // 2. Dynamic tape-tracking shear bands driven by uInterference
      float spike = max(0.0, uInterference - 0.04);
      float bandPos = fract(uTime * 0.24);
      float bandDist = abs(uv.y - bandPos);
      float trackingBand = smoothstep(0.075 + spike * 0.14, 0.0, bandDist);

      float rowId = floor(uv.y * 190.0);
      float rowNoise = hash11(rowId + floor(uTime * 36.0) * 13.7) - 0.5;
      float chaseFlutter = smoothstep(0.72, 1.0, uChase) * sin(uv.y * 140.0 + uTime * 54.0) * 0.0022;
      float shear =
        trackingBand * sin(uv.y * 95.0 + uTime * 42.0) * (0.0005 + spike * 0.042) +
        step(0.93 - spike * 0.44, abs(rowNoise * 2.0)) * rowNoise * spike * 0.052 +
        chaseFlutter;

      vec2 sampleUv = vec2(clamp(uv.x + shear, 0.001, 0.999), uv.y);

      // 3. Chromatic aberration (subtle optical edge CA + dramatic dynamic VHS tracking RGB split)
      vec2 fromCenter = sampleUv - 0.5;
      float caAmount = 0.00045 + spike * 0.015 + trackingBand * spike * 0.012;
      vec2 caOffset = vec2(caAmount + fromCenter.x * 0.0014, fromCenter.y * 0.0006);

      float r = texture2D(tDiffuse, clamp(sampleUv + caOffset, 0.001, 0.999)).r;
      float g = texture2D(tDiffuse, sampleUv).g;
      float b = texture2D(tDiffuse, clamp(sampleUv - caOffset, 0.001, 0.999)).b;
      vec3 col = vec3(r, g, b);

      // 4. 5-tap thresholded filmic emissive halation (red EXIT signs, breaker LEDs, fluorescents)
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec3 halo = vec3(0.0);
      if (uPerformance < 0.5) {
        vec3 h1 = texture2D(tDiffuse, clamp(sampleUv + vec2(texel.x * 4.2, texel.y * 2.4), 0.001, 0.999)).rgb;
        vec3 h2 = texture2D(tDiffuse, clamp(sampleUv + vec2(-texel.x * 4.2, texel.y * 2.4), 0.001, 0.999)).rgb;
        vec3 h3 = texture2D(tDiffuse, clamp(sampleUv + vec2(texel.x * 4.2, -texel.y * 2.4), 0.001, 0.999)).rgb;
        vec3 h4 = texture2D(tDiffuse, clamp(sampleUv + vec2(-texel.x * 4.2, -texel.y * 2.4), 0.001, 0.999)).rgb;
        vec3 avg = (col * 1.2 + h1 + h2 + h3 + h4) * 0.192;
        float avgLuma = dot(avg, vec3(0.2126, 0.7152, 0.0722));
        float redPeak = max(0.0, avg.r - max(avg.g, avg.b) * 1.15);
        float bright = max(0.0, avgLuma - 0.54) + redPeak * 0.55;
        halo = avg * bright * vec3(1.24, 0.95, 0.78) * 0.46;
      } else {
        vec3 h1 = texture2D(tDiffuse, clamp(sampleUv + vec2(texel.x * 4.2, 0.0), 0.001, 0.999)).rgb;
        vec3 h2 = texture2D(tDiffuse, clamp(sampleUv - vec2(texel.x * 4.2, 0.0), 0.001, 0.999)).rgb;
        vec3 avg = (col + h1 + h2) * 0.333;
        float bright = max(0.0, dot(avg, vec3(0.2126, 0.7152, 0.0722)) - 0.58);
        halo = avg * bright * vec3(1.20, 0.95, 0.80) * 0.36;
      }
      col += halo;

      // 4.5. Filmic split-tone color grading (deep slate-teal shadows, desaturated midtones, sickly sodium highlights)
      float gradeLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(gradeLuma), col, 0.78);
      float shadowW = 1.0 - smoothstep(0.02, 0.38, gradeLuma);
      float highW = smoothstep(0.32, 0.96, gradeLuma);
      col *= mix(vec3(1.0), vec3(0.88, 0.98, 1.10), shadowW * 0.48);
      col *= mix(vec3(1.0), vec3(1.07, 1.01, 0.89), highW * 0.42);
      // Gentle S-curve film contrast with subtle slate toe lift (ACES-friendly)
      col = pow(max(col, 0.0), vec3(1.035)) * 1.05 + vec3(0.0016, 0.0024, 0.0032);

      // 5. Brief luma flicker & tape snow streaks during interference spikes
      float flicker = 1.0 - spike * (0.16 * sin(uTime * 57.0) * sin(uTime * 23.0));
      col *= flicker;
      float staticSnow = hash12(floor(sampleUv * uResolution * 0.5) + fract(uTime * 60.0) * 19.3);
      col += vec3(staticSnow) * (trackingBand * (0.012 + spike * 0.28));

      // 6. Calibrated CRT scanlines (razor-sharp during calm exploration, surging on horror spikes)
      float scan = sin(uv.y * uResolution.y * 1.05) * 0.5 + 0.5;
      col *= 1.0 - (0.026 + spike * 0.088) * (1.0 - scan);

      // 7. Organic 35mm shadow-weighted grain (reduced ~40% idle, surges on spikes & high chase)
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      float shadowWeight = mix(1.25, 0.24, smoothstep(0.02, 0.55, luma));
      vec2 grainCoord = floor(vUv * uResolution * (uPerformance > 0.5 ? 0.5 : 0.78));
      float grain = hash12(grainCoord + vec2(fract(uTime * 47.3) * 137.0, fract(uTime * 29.1) * 91.0)) - 0.5;
      float grainStrength = (uPerformance > 0.5 ? 0.024 : 0.032) + spike * 0.135 + uChase * 0.042;
      col += vec3(grain * grainStrength * shadowWeight);

      // 8. Camcorder + physiological injury/low-health + subtle chase tunnel vignette
      float radial = length((uv - 0.5) * vec2(1.18, 1.0));
      float physio = clamp(uDamagePulse + uLowHealth * 0.55, 0.0, 1.0);
      float pulseWave = 0.5 + 0.5 * sin(uTime * 4.8);
      float vigStart = mix(0.46, 0.31, physio) - uChase * 0.055;
      float vig = smoothstep(vigStart, 0.96, radial);
      col *= 1.0 - vig * (0.46 + physio * 0.28 + uChase * 0.1);

      // Subtle arterial dark-crimson edge pulse when injured
      float crimsonMask = smoothstep(0.38, 0.95, radial) * (uDamagePulse * 0.65 + uLowHealth * 0.28 * pulseWave);
      col = mix(col, vec3(0.24, 0.02, 0.025), clamp(crimsonMask, 0.0, 0.72));

      // Apply curved bezel edge falloff
      col *= edgeMask;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

export class VhsEffect {
  private readonly composer: EffectComposer;
  private readonly vhsPass: ShaderPass;
  private readonly renderer: THREE.WebGLRenderer;

  private preset: GraphicsPreset = 'high';
  private baseWidth = 1;
  private baseHeight = 1;

  private interference = BASELINE_INTERFERENCE;
  private interferencePeak = BASELINE_INTERFERENCE;
  private interferenceHold = 0;
  private interferenceDecayRate = 2.6;

  private damagePulse = 0;
  private lowHealth = 0;
  private chaseIntensity = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number
  ) {
    this.renderer = renderer;
    this.baseWidth = Math.max(1, width);
    this.baseHeight = Math.max(1, height);

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));

    this.vhsPass = new ShaderPass(VhsShader);
    this.composer.addPass(this.vhsPass);

    // OutputPass performs final ACESFilmic tone mapping + linear->sRGB encoding once
    this.composer.addPass(new OutputPass());

    this.applyResolution();
  }

  /**
   * Spikes VHS tracking distortion & chromatic aberration, holding briefly then decaying smoothly.
   */
  public triggerInterference(strength: number, durationMs = 600): void {
    const clamped = Math.max(BASELINE_INTERFERENCE, Math.min(1.0, strength));
    this.interference = Math.max(this.interference, clamped);
    this.interferencePeak = Math.max(this.interferencePeak, clamped);
    const durSec = Math.max(0.12, durationMs * 0.001);
    this.interferenceHold = Math.max(this.interferenceHold, durSec * 0.32);
    this.interferenceDecayRate = 3.2 / Math.max(0.25, durSec * 0.68);
  }

  public triggerDamagePulse(strength: number): void {
    this.damagePulse = Math.max(this.damagePulse, Math.max(0, Math.min(1, strength)));
  }

  public setLowHealth(amount: number): void {
    this.lowHealth = Math.max(0, Math.min(1, amount));
  }

  public setChaseIntensity(amount: number): void {
    this.chaseIntensity = Math.max(0, Math.min(1, amount));
  }

  public getGraphicsPreset(): GraphicsPreset {
    return this.preset;
  }

  public setGraphicsPreset(preset: GraphicsPreset): void {
    if (this.preset === preset) return;
    this.preset = preset;
    this.vhsPass.uniforms.uPerformance.value = preset === 'performance' ? 1.0 : 0.0;
    this.applyResolution();
  }

  public resize(width: number, height: number): void {
    this.baseWidth = Math.max(1, width);
    this.baseHeight = Math.max(1, height);
    this.applyResolution();
  }

  private applyResolution(): void {
    const scale = this.preset === 'performance' ? 0.85 : 1.0;
    const w = Math.max(1, Math.round(this.baseWidth * scale));
    const h = Math.max(1, Math.round(this.baseHeight * scale));
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.vhsPass.uniforms.uResolution.value.set(w * pr, h * pr);
  }

  public update(dt: number, elapsed: number): void {
    if (this.interferenceHold > 0) {
      this.interferenceHold = Math.max(0, this.interferenceHold - dt);
    } else if (this.interference > BASELINE_INTERFERENCE) {
      this.interference +=
        (BASELINE_INTERFERENCE - this.interference) * (1 - Math.exp(-this.interferenceDecayRate * dt));
      if (this.interference - BASELINE_INTERFERENCE < 0.001) {
        this.interference = BASELINE_INTERFERENCE;
      }
    }

    if (this.damagePulse > 0) {
      this.damagePulse *= Math.exp(-3.4 * dt);
      if (this.damagePulse < 0.002) this.damagePulse = 0;
    }

    const u = this.vhsPass.uniforms;
    u.uTime.value = elapsed;
    u.uInterference.value = this.interference;
    u.uDamagePulse.value = this.damagePulse;
    u.uLowHealth.value = this.lowHealth;
    u.uChase.value = this.chaseIntensity;
  }

  public render(): void {
    this.composer.render();
  }

  public dispose(): void {
    this.composer.dispose();
  }
}
