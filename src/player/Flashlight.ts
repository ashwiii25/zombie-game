import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';

const BEAM_LENGTH = 8.5;
const BEAM_RADIUS = 1.95;
const DUST_COUNT = 180;
const DUST_BOX_XZ = 6.8;
const DUST_BOX_Y = 2.75;

// Module-scope scratch math objects — ZERO allocations per frame
const _camPos = new THREE.Vector3();
const _camQuat = new THREE.Quaternion();
const _targetPos = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _lagForward = new THREE.Vector3();
const _aimTarget = new THREE.Vector3();

function createDustSpriteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(240, 244, 242, 0.95)');
  grad.addColorStop(0.45, 'rgba(205, 214, 212, 0.42)');
  grad.addColorStop(1, 'rgba(200, 212, 215, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural handheld flashlight lens gobo / cookie map (SpotLight.map):
 * concentric parabolic reflector rings, warm center hotspot, subtle dirty glass smudges,
 * and smooth radial outer falloff so the beam reads unmistakably as real optics.
 */
function createFlashlightGoboTexture(): THREE.CanvasTexture {
  const S = 512;
  const half = S * 0.5;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, S, S);

  // Primary concentric reflector profile (hotspot -> slight dip -> corona ring -> soft outer spill)
  const rad = ctx.createRadialGradient(half, half, 4, half, half, half * 0.94);
  rad.addColorStop(0.0, 'rgba(255, 252, 244, 1.0)');
  rad.addColorStop(0.24, 'rgba(255, 246, 232, 0.94)');
  rad.addColorStop(0.38, 'rgba(222, 214, 198, 0.62)');
  rad.addColorStop(0.46, 'rgba(182, 178, 168, 0.44)'); // Subtle dark parabolic ring
  rad.addColorStop(0.56, 'rgba(232, 224, 206, 0.66)'); // Secondary bright reflector ring
  rad.addColorStop(0.68, 'rgba(176, 174, 166, 0.36)');
  rad.addColorStop(0.84, 'rgba(92, 96, 98, 0.14)');
  rad.addColorStop(0.95, 'rgba(20, 24, 26, 0.02)');
  rad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, S, S);

  // Subtle concentric machined-reflector micro-ring artifact
  ctx.strokeStyle = 'rgba(255, 248, 232, 0.12)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(half, half, half * 0.55, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(24, 26, 28, 0.16)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(half, half, half * 0.44, 0, Math.PI * 2);
  ctx.stroke();

  // Organic dirty lens smudges & micro-specks (deterministic pseudo-random)
  let seed = 88421;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 18; i++) {
    const a = rand() * Math.PI * 2;
    const dist = (0.14 + rand() * 0.58) * half;
    const sx = half + Math.cos(a) * dist;
    const sy = half + Math.sin(a) * dist;
    const sr = 12 + rand() * 34;
    const sm = ctx.createRadialGradient(sx, sy, 2, sx, sy, sr);
    sm.addColorStop(0, 'rgba(24, 24, 22, 0.16)');
    sm.addColorStop(1, 'rgba(24, 24, 22, 0)');
    ctx.fillStyle = sm;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let d = 0; d < 28; d++) {
    const a = rand() * Math.PI * 2;
    const dist = (0.1 + rand() * 0.68) * half;
    ctx.fillStyle = 'rgba(18, 18, 16, 0.28)';
    ctx.beginPath();
    ctx.arc(half + Math.cos(a) * dist, half + Math.sin(a) * dist, 1.2 + rand() * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export class Flashlight {
  public readonly spotLight: THREE.SpotLight;
  public readonly beamMesh: THREE.Mesh;
  public readonly dustPoints: THREE.Points;

  private readonly goboTexture: THREE.CanvasTexture;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly dustMat: THREE.ShaderMaterial;
  private readonly dustTexture: THREE.CanvasTexture;
  private readonly dustBasePositions: Float32Array;
  private readonly dustSpeeds: Float32Array;

  private readonly rigPos = new THREE.Vector3();
  private readonly rigQuat = new THREE.Quaternion();
  private readonly targetQuat = new THREE.Quaternion();
  private initialized = false;

  public hasFlashlight = false;
  public isOn = false;
  public battery = 100;
  public infiniteBattery = false;
  private glitchTimer = 0;
  private currentIntensity = 0;
  private readonly baseIntensity = 12.2;
  private elapsed = 0;

  constructor(
    scene: THREE.Scene,
    private readonly events: EventBus,
    castShadows: boolean
  ) {
    // Strictly 1 shadow-casting SpotLight across the entire scene with realistic lens gobo
    this.goboTexture = createFlashlightGoboTexture();
    this.spotLight = new THREE.SpotLight(
      0xfff1dc,
      this.baseIntensity,
      22,
      Math.PI * 0.24,
      0.52,
      1.42
    );
    this.spotLight.map = this.goboTexture;
    this.spotLight.castShadow = castShadows;
    this.spotLight.shadow.mapSize.set(1024, 1024);
    this.spotLight.shadow.camera.near = 0.15;
    this.spotLight.shadow.camera.far = 18;
    this.spotLight.shadow.radius = 3.0;
    this.spotLight.shadow.bias = -0.0004;
    this.spotLight.shadow.normalBias = 0.022;
    this.spotLight.shadow.focus = 1;

    scene.add(this.spotLight);
    scene.add(this.spotLight.target);

    // Subtle additive-blended fake volumetric cone with Fresnel edge-fade ShaderMaterial
    const coneGeo = new THREE.ConeGeometry(BEAM_RADIUS, BEAM_LENGTH, 28, 1, true);
    coneGeo.translate(0, -BEAM_LENGTH * 0.5, 0);
    coneGeo.rotateX(Math.PI * 0.5);

    this.beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xe6ecdc) },
        uOpacity: { value: 0.072 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vNormalView = normalize(normalMatrix * normal);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying vec2 vUv;
        void main() {
          vec3 viewDir = normalize(vViewPos);
          float fresnel = abs(dot(viewDir, normalize(vNormalView)));
          float edgeSoft = pow(clamp(fresnel, 0.0, 1.0), 2.35);
          float lengthFade = smoothstep(0.0, 0.55, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
          float alpha = edgeSoft * lengthFade * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
    });

    this.beamMesh = new THREE.Mesh(coneGeo, this.beamMat);
    this.beamMesh.frustumCulled = false;
    this.beamMesh.renderOrder = 4;
    scene.add(this.beamMesh);

    // Local floating dust motes illuminated naturally when swept by the flashlight beam
    const dustGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(DUST_COUNT * 3);
    const sizes = new Float32Array(DUST_COUNT);
    this.dustBasePositions = new Float32Array(DUST_COUNT * 3);
    this.dustSpeeds = new Float32Array(DUST_COUNT * 3);

    for (let i = 0; i < DUST_COUNT; i++) {
      const x = (Math.random() - 0.5) * DUST_BOX_XZ;
      const y = 0.25 + Math.random() * DUST_BOX_Y;
      const z = (Math.random() - 0.5) * DUST_BOX_XZ;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      sizes[i] = 0.7 + Math.random() * 0.9;
      this.dustBasePositions[i * 3] = x;
      this.dustBasePositions[i * 3 + 1] = y;
      this.dustBasePositions[i * 3 + 2] = z;
      this.dustSpeeds[i * 3] = (Math.random() - 0.5) * 0.085;
      this.dustSpeeds[i * 3 + 1] = (Math.random() - 0.5) * 0.04;
      this.dustSpeeds[i * 3 + 2] = (Math.random() - 0.5) * 0.085;
    }

    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dustGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.dustTexture = createDustSpriteTexture();
    this.dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.dustTexture },
        uSpotPos: { value: new THREE.Vector3() },
        uSpotDir: { value: new THREE.Vector3(0, 0, -1) },
        uSpotPower: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        uniform vec3 uSpotPos;
        uniform vec3 uSpotDir;
        uniform float uSpotPower;
        uniform float uPixelRatio;
        varying float vBeamGlow;
        varying float vAlpha;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vec3 fromSpot = worldPos.xyz - uSpotPos;
          float dist = length(fromSpot);
          vec3 dirToMote = fromSpot / max(dist, 0.001);
          float cone = smoothstep(0.76, 0.96, dot(dirToMote, uSpotDir));
          float distFade = smoothstep(9.5, 0.65, dist) * smoothstep(0.28, 0.85, dist);
          vBeamGlow = cone * distFade * uSpotPower;
          vAlpha = 0.055 + vBeamGlow * 0.58;

          vec4 mvPos = viewMatrix * worldPos;
          gl_Position = projectionMatrix * mvPos;
          gl_PointSize = clamp((19.0 * aSize * uPixelRatio) / max(-mvPos.z, 0.35), 1.5, 11.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying float vBeamGlow;
        varying float vAlpha;
        void main() {
          vec4 spr = texture2D(uMap, gl_PointCoord);
          if (spr.a < 0.02) discard;
          vec3 tint = mix(vec3(0.68, 0.76, 0.78), vec3(1.0, 0.96, 0.86), clamp(vBeamGlow * 1.4, 0.0, 1.0));
          gl_FragColor = vec4(tint, spr.a * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.dustPoints = new THREE.Points(dustGeo, this.dustMat);
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);
  }

  public setOwned(owned: boolean, autoTurnOn = false): void {
    this.hasFlashlight = owned;
    if (!owned) {
      this.isOn = false;
    } else if (autoTurnOn && this.battery > 0.1) {
      this.isOn = true;
      this.events.emit('FLASHLIGHT_TOGGLED', {
        isOn: true,
        battery: this.battery,
      });
    }
  }

  public recharge(amount = 45): number {
    const before = this.battery;
    this.battery = Math.min(100, this.battery + amount);
    return Math.round(this.battery - before);
  }

  public toggle(): void {
    if (!this.hasFlashlight) {
      this.events.emit('NOTIFICATION', {
        message: 'No flashlight equipped — check the bedside table.',
        tone: 'warning',
      });
      return;
    }
    if (this.battery <= 0.1 && !this.isOn) {
      this.events.emit('NOTIFICATION', {
        message: `Flashlight battery depleted. Press [${keybinds.getLabel('useBattery')}] to insert AA Batteries.`,
        tone: 'warning',
      });
      return;
    }
    this.isOn = !this.isOn;
    this.events.emit('FLASHLIGHT_TOGGLED', {
      isOn: this.isOn,
      battery: this.battery,
    });
  }

  public triggerGlitch(durationSec = 1.6): void {
    this.glitchTimer = Math.max(this.glitchTimer, durationSec);
  }

  public update(
    dt: number,
    camera: THREE.PerspectiveCamera,
    moveSpeedRatio: number,
    bobPhase: number,
    forceTitleBeam = false
  ): void {
    this.elapsed += dt;
    if (this.glitchTimer > 0) {
      this.glitchTimer = Math.max(0, this.glitchTimer - dt);
    }

    const effectiveOn = forceTitleBeam || (this.hasFlashlight && this.isOn);

    // 1. Battery drain + low-battery dirty-contact micro-flicker (< 22%) + electrical glitch
    let flickerFactor = 1.0;
    if (this.infiniteBattery) {
      this.battery = 100;
    }
    if (!forceTitleBeam && this.hasFlashlight && this.isOn) {
      if (!this.infiniteBattery) {
        this.battery = Math.max(0, this.battery - dt * 0.42);
      }
      if (this.battery <= 0) {
        this.isOn = false;
        this.events.emit('FLASHLIGHT_TOGGLED', { isOn: false, battery: 0 });
      } else if (this.glitchTimer > 0) {
        const strobe = Math.sin(this.elapsed * 68) * Math.cos(this.elapsed * 31.7);
        flickerFactor = strobe > 0.12 ? 0.08 : 0.92;
      } else if (this.battery < 22) {
        const severity = 1 - this.battery / 22;
        const n1 = Math.sin(this.elapsed * 37.0) * Math.sin(this.elapsed * 19.3);
        const n2 = Math.sin(this.elapsed * 73.1 + 1.4);
        const drop = n1 > 0.62 - severity * 0.25 && n2 > 0.2 ? 0.12 : 1.0;
        flickerFactor = drop * (1 - severity * 0.32 * (0.5 + 0.5 * Math.sin(this.elapsed * 14.2)));
      }
    }

    const desiredIntensity = effectiveOn ? this.baseIntensity * flickerFactor : 0;
    const lightDamp = 1 - Math.exp(-26 * dt);
    this.currentIntensity += (desiredIntensity - this.currentIntensity) * lightDamp;
    this.spotLight.intensity = this.currentIntensity;

    const beamAlpha = effectiveOn ? 0.068 * flickerFactor : 0;
    this.beamMat.uniforms.uOpacity.value = beamAlpha;
    this.beamMesh.visible = beamAlpha > 0.002;

    // 2. Handheld mounting with spring-damper rotational lag & subtle positional sway
    camera.getWorldPosition(_camPos);
    camera.getWorldQuaternion(_camQuat);

    _forward.set(0, 0, -1).applyQuaternion(_camQuat);
    _right.set(1, 0, 0).applyQuaternion(_camQuat);
    _up.set(0, 1, 0).applyQuaternion(_camQuat);

    const swayX = Math.sin(bobPhase) * 0.022 * moveSpeedRatio + Math.sin(this.elapsed * 1.3) * 0.005;
    const swayY = Math.cos(bobPhase * 2) * 0.014 * moveSpeedRatio + Math.cos(this.elapsed * 1.1) * 0.006;

    _targetPos
      .copy(_camPos)
      .addScaledVector(_right, 0.18 + swayX)
      .addScaledVector(_up, -0.14 + swayY)
      .addScaledVector(_forward, 0.12);

    this.targetQuat.copy(_camQuat);

    if (!this.initialized) {
      this.rigPos.copy(_targetPos);
      this.rigQuat.copy(this.targetQuat);
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-18 * dt);
      const rotAlpha = 1 - Math.exp(-10.5 * dt);
      this.rigPos.lerp(_targetPos, posAlpha);
      this.rigQuat.slerp(this.targetQuat, rotAlpha);
    }

    this.spotLight.position.copy(this.rigPos);
    _lagForward.set(0, 0, -1).applyQuaternion(this.rigQuat);
    _aimTarget.copy(this.rigPos).addScaledVector(_lagForward, 6.0);
    this.spotLight.target.position.copy(_aimTarget);
    this.spotLight.target.updateMatrixWorld();

    this.beamMesh.position.copy(this.rigPos);
    this.beamMesh.quaternion.copy(this.rigQuat);

    // Feed live flashlight cone into dust mote shader (zero allocations)
    (this.dustMat.uniforms.uSpotPos.value as THREE.Vector3).copy(this.rigPos);
    (this.dustMat.uniforms.uSpotDir.value as THREE.Vector3).copy(_lagForward);
    this.dustMat.uniforms.uSpotPower.value = Math.min(1, this.currentIntensity / this.baseIntensity);

    // 3. Drift local dust motes seamlessly inside the player's current room volume
    const posAttr = this.dustPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const halfXZ = DUST_BOX_XZ * 0.5;

    for (let i = 0; i < DUST_COUNT; i++) {
      const i3 = i * 3;
      this.dustBasePositions[i3] += this.dustSpeeds[i3] * dt;
      this.dustBasePositions[i3 + 1] += this.dustSpeeds[i3 + 1] * dt;
      this.dustBasePositions[i3 + 2] += this.dustSpeeds[i3 + 2] * dt;

      let rx = ((this.dustBasePositions[i3] - _camPos.x + halfXZ) % DUST_BOX_XZ);
      if (rx < 0) rx += DUST_BOX_XZ;
      let rz = ((this.dustBasePositions[i3 + 2] - _camPos.z + halfXZ) % DUST_BOX_XZ);
      if (rz < 0) rz += DUST_BOX_XZ;

      let ry = this.dustBasePositions[i3 + 1];
      if (ry < 0.2) ry = DUST_BOX_Y;
      else if (ry > DUST_BOX_Y + 0.2) ry = 0.25;
      this.dustBasePositions[i3 + 1] = ry;

      arr[i3] = _camPos.x - halfXZ + rx;
      arr[i3 + 1] = ry;
      arr[i3 + 2] = _camPos.z - halfXZ + rz;
    }
    posAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.goboTexture.dispose();
    this.beamMesh.geometry.dispose();
    this.beamMat.dispose();
    this.dustPoints.geometry.dispose();
    this.dustMat.dispose();
    this.dustTexture.dispose();
  }
}
