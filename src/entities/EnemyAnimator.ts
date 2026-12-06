import type { ArticulatedEnemyRig } from './EnemyRigFactory';
import type { EnemyArchetype, EnemyState } from './EnemyTypes';

export interface EnemyAnimInput {
  archetype: EnemyArchetype;
  state: EnemyState;
  phase: number;
  speedNorm: number;
  dt: number;
  elapsed: number;
  /** Desired head yaw relative to enemy root yaw (radians, clamped internally to ±68 deg). */
  targetHeadYaw: number;
  /** Desired head pitch toward player camera (radians, clamped internally). */
  targetHeadPitch: number;
  /** Active high-frequency neck/shoulder spasm amplitude (0..1). */
  spasmAmp: number;
  /** Deterministic/per-burst sign/seed for spasm direction. */
  spasmSeed: number;
  /** Gunshot directional torso flinch decay (0..1). */
  hitFlinch: number;
  /** Lateral direction of gunshot flinch (-1..1). */
  hitFlinchDir: number;
  /** Heavy stumble impulse from melee shove / grab break-free (0..1). */
  shoveStumble: number;
  /** Target hinged jaw opening angle in radians (0..0.85). */
  jawOpenTarget: number;
  /** Flashlight tapetum lucidum eye glint intensity (0..1.4). */
  eyeGlow: number;
  /** Synchronized door-pound slam impulse (0..1, peaks at impact). */
  doorPoundImpact: number;
  /** Watcher peripheral micro-jitter scale (0..1 when outside direct gaze). */
  peripheralJitter: number;
}

export function createEnemyAnimInput(archetype: EnemyArchetype): EnemyAnimInput {
  return {
    archetype,
    state: 'patrol',
    phase: 0,
    speedNorm: 0,
    dt: 0.016,
    elapsed: 0,
    targetHeadYaw: 0,
    targetHeadPitch: 0,
    spasmAmp: 0,
    spasmSeed: 1,
    hitFlinch: 0,
    hitFlinchDir: 1,
    shoveStumble: 0,
    jawOpenTarget: 0.1,
    eyeGlow: 0,
    doorPoundImpact: 0,
    peripheralJitter: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function dampVal(cur: number, target: number, lambda: number, dt: number): number {
  return cur + (target - cur) * (1 - Math.exp(-lambda * dt));
}

/**
 * Uncanny procedural horror animation engine — zero per-frame allocations.
 * Drives asymmetric stuttered gaits, independent head-lock tracking, neck/shoulder spasms,
 * hinged jaw snapping, damped hanging cloth sway, door-pound slams, flashlight recoil,
 * visceral close-up grabbing, and grounded slumped death poses.
 */
export function updateEnemyAnimation(rig: ArticulatedEnemyRig, inp: EnemyAnimInput): void {
  const dt = Math.min(0.05, inp.dt);
  const arch = inp.archetype;
  const st = inp.state;
  const p = inp.phase;
  const sp = clamp(inp.speedNorm, 0, 1.5);
  const t = inp.elapsed;

  // Flashlight tapetum lucidum eye glint (smooth micro-damp so beam sweep glints naturally)
  rig.eyeMat.emissiveIntensity = dampVal(rig.eyeMat.emissiveIntensity, inp.eyeGlow, 18, dt);

  // 1. DEATH — grounded floor slump clamped cleanly above y = 0, jaw slack, limbs splayed
  if (st === 'dead') {
    rig.pelvis.position.x = dampVal(rig.pelvis.position.x, 0, 7, dt);
    rig.pelvis.position.z = dampVal(rig.pelvis.position.z, 0, 7, dt);
    rig.pelvis.position.y = dampVal(rig.pelvis.position.y, 0.14, 7.5, dt);
    rig.pelvis.rotation.x = dampVal(rig.pelvis.rotation.x, 1.54, 7.5, dt);
    rig.pelvis.rotation.z = dampVal(rig.pelvis.rotation.z, 0.24, 6, dt);
    rig.spine.rotation.x = dampVal(rig.spine.rotation.x, 0.18, 6, dt);
    rig.spine.rotation.y = dampVal(rig.spine.rotation.y, 0.12, 6, dt);
    rig.spine.rotation.z = dampVal(rig.spine.rotation.z, -0.14, 6, dt);
    rig.neck.rotation.x = dampVal(rig.neck.rotation.x, -0.12, 6, dt);
    rig.neck.rotation.y = dampVal(rig.neck.rotation.y, 0.22, 6, dt);
    rig.head.rotation.set(
      dampVal(rig.head.rotation.x, 0.18, 6, dt),
      dampVal(rig.head.rotation.y, 0.18, 6, dt),
      dampVal(rig.head.rotation.z, 0.42, 6, dt)
    );
    if (rig.jawPivot) {
      rig.jawPivot.rotation.x = dampVal(rig.jawPivot.rotation.x, 0.42, 6, dt);
    }
    rig.leftShoulder.rotation.set(
      dampVal(rig.leftShoulder.rotation.x, -0.35, 6, dt),
      0,
      dampVal(rig.leftShoulder.rotation.z, -0.68, 6, dt)
    );
    rig.rightShoulder.rotation.set(
      dampVal(rig.rightShoulder.rotation.x, -0.22, 6, dt),
      0,
      dampVal(rig.rightShoulder.rotation.z, 0.78, 6, dt)
    );
    rig.leftElbow.rotation.x = dampVal(rig.leftElbow.rotation.x, -0.42, 6, dt);
    rig.rightElbow.rotation.x = dampVal(rig.rightElbow.rotation.x, -0.28, 6, dt);
    rig.leftHip.rotation.x = dampVal(rig.leftHip.rotation.x, -0.14, 6, dt);
    rig.rightHip.rotation.x = dampVal(rig.rightHip.rotation.x, 0.18, 6, dt);
    rig.leftKnee.rotation.x = dampVal(rig.leftKnee.rotation.x, 0.26, 6, dt);
    rig.rightKnee.rotation.x = dampVal(rig.rightKnee.rotation.x, 0.34, 6, dt);
    for (let i = 0; i < rig.clothStrips.length; i++) {
      rig.clothStrips[i].rotation.x = dampVal(rig.clothStrips[i].rotation.x, -0.45, 5, dt);
    }
    return;
  }

  // 2. THE WATCHER — motionless unnatural silhouette + orbiting static halo + ±0.008m peripheral micro-jitter
  if (arch === 'watcher') {
    const jitter = inp.peripheralJitter;
    const jx = jitter > 0 ? Math.sin(t * 47.3) * 0.008 * jitter : 0;
    const jz = jitter > 0 ? Math.cos(t * 53.7) * 0.008 * jitter : 0;
    rig.pelvis.position.set(jx, 1.04 + Math.sin(t * 1.1) * 0.006, jz);
    rig.pelvis.rotation.set(0, 0, 0);
    rig.spine.rotation.set(0.04, 0, Math.sin(t * 0.65) * 0.015);
    rig.neck.rotation.set(0, 0, 0);
    rig.head.rotation.set(0, 0, 0.15 + Math.sin(t * 1.9) * 0.025 + inp.spasmAmp * 0.18);
    rig.leftShoulder.rotation.set(0.04, 0, -0.05);
    rig.rightShoulder.rotation.set(0.04, 0, 0.05);
    rig.leftElbow.rotation.x = -0.12;
    rig.rightElbow.rotation.x = -0.12;
    rig.leftHip.rotation.set(0, 0, 0);
    rig.rightHip.rotation.set(0, 0, 0);
    rig.leftKnee.rotation.set(0, 0, 0);
    rig.rightKnee.rotation.set(0, 0, 0);
    if (rig.watcherHalo) {
      rig.watcherHalo.rotation.y += dt * 0.85;
      rig.watcherHalo.rotation.z = Math.sin(t * 3.1) * 0.14;
      rig.watcherHalo.position.x = Math.sin(t * 29.0) * 0.012;
    }
    return;
  }

  // Shared high-frequency spasm oscillator (0.12..0.22s violent jitter bursts)
  const spasmOsc =
    inp.spasmAmp > 0.005
      ? Math.sin(t * 62.0 + inp.spasmSeed * 9.3) * inp.spasmAmp
      : 0;
  const breath = Math.sin(t * (st === 'chase' || st === 'attack' || st === 'grabbing' ? 5.6 : 2.1));

  // Target head-lock angles (head snaps faster than torso toward player camera)
  const headYawClamped = clamp(inp.targetHeadYaw, -1.18, 1.18);
  const headPitchClamped = clamp(inp.targetHeadPitch, -0.62, 0.56);

  // 3. CRAWLER — violent horizontal floor-pulling heave-and-slide + upturned snapping jaw
  if (arch === 'crawler') {
    // Asymmetric surge-pull gait curve: sharp pull forward, heavy drag pause
    const wPhase = p + 0.42 * Math.sin(p);
    const pull = Math.sin(wPhase);
    const heave = Math.max(0, Math.cos(wPhase));

    let pelvisY = 0.24 + heave * 0.032 * sp;
    let pelvisPitch = 1.48 - heave * 0.08 * sp;
    let spinePitch = -0.12 + breath * 0.04;
    let lShX = -1.68 + pull * 0.68 * sp;
    let rShX = -1.68 - pull * 0.68 * sp;
    let lShZ = -0.34 - Math.max(0, pull) * 0.16 * sp;
    let rShZ = 0.34 + Math.max(0, -pull) * 0.16 * sp;
    let lElb = -0.45 - Math.max(0, -pull) * 0.72 * sp;
    let rElb = -0.45 - Math.max(0, pull) * 0.72 * sp;

    if (st === 'grabbing') {
      pelvisY = 0.54;
      pelvisPitch = 0.72 + Math.sin(t * 14) * 0.05;
      spinePitch = -0.22;
      lShX = -1.45 + Math.sin(t * 19) * 0.14;
      rShX = -1.45 - Math.sin(t * 19) * 0.14;
      lShZ = -0.28;
      rShZ = 0.28;
      lElb = -0.95;
      rElb = -0.95;
    } else if (st === 'stunned') {
      pelvisY = 0.22;
      pelvisPitch = 1.24;
      spinePitch = -0.28 + Math.sin(t * 28) * 0.06;
      lShX = -2.2;
      rShX = -2.1;
      lElb = -1.35;
      rElb = -1.35;
    } else if (st === 'attack' || st === 'bash_door') {
      const slam = st === 'bash_door' ? inp.doorPoundImpact : 0.5 + 0.5 * Math.sin(p * 2.2);
      pelvisY = 0.34 + slam * 0.12;
      pelvisPitch = 1.15 - slam * 0.26;
      lShX = -2.1 + slam * 0.9;
      rShX = -2.1 + slam * 0.9;
      lElb = -0.55;
      rElb = -0.55;
    }

    // Apply gunshot flinch & shove stumble
    spinePitch -= inp.hitFlinch * 0.38 + inp.shoveStumble * 0.32;
    const flinchYaw = inp.hitFlinch * inp.hitFlinchDir * 0.34;

    rig.pelvis.position.set(Math.sin(wPhase) * 0.04 * sp, pelvisY, 0);
    rig.pelvis.rotation.set(
      dampVal(rig.pelvis.rotation.x, pelvisPitch, 14, dt),
      0,
      Math.cos(wPhase) * 0.16 * sp
    );
    rig.spine.rotation.set(
      dampVal(rig.spine.rotation.x, spinePitch, 15, dt),
      dampVal(rig.spine.rotation.y, flinchYaw + pull * 0.18 * sp, 14, dt),
      Math.sin(wPhase) * 0.14 * sp
    );

    // Upturned twisted skull snapping toward the player
    const neckPitch = st === 'grabbing' ? -0.45 : -1.16;
    rig.neck.rotation.set(
      dampVal(rig.neck.rotation.x, neckPitch + headPitchClamped * 0.45, 15, dt),
      dampVal(rig.neck.rotation.y, headYawClamped * 0.42 + spasmOsc * 0.28, 16, dt),
      0
    );
    rig.head.rotation.set(
      dampVal(rig.head.rotation.x, headPitchClamped * 0.55, 16, dt),
      dampVal(rig.head.rotation.y, headYawClamped * 0.58 + spasmOsc * 0.24, 16, dt),
      dampVal(rig.head.rotation.z, 0.22 + spasmOsc * 0.48, 18, dt)
    );

    rig.leftShoulder.rotation.set(dampVal(rig.leftShoulder.rotation.x, lShX, 16, dt), 0, lShZ);
    rig.rightShoulder.rotation.set(dampVal(rig.rightShoulder.rotation.x, rShX, 16, dt), 0, rShZ + spasmOsc * 0.16);
    rig.leftElbow.rotation.x = dampVal(rig.leftElbow.rotation.x, lElb, 16, dt);
    rig.rightElbow.rotation.x = dampVal(rig.rightElbow.rotation.x, rElb, 16, dt);

    // Broken legs dragging heavily behind
    rig.leftHip.rotation.set(0.28 + Math.sin(wPhase) * 0.12 * sp, 0, -0.18);
    rig.rightHip.rotation.set(0.32 - Math.sin(wPhase) * 0.12 * sp, 0, 0.22);
    rig.leftKnee.rotation.x = 0.16;
    rig.rightKnee.rotation.x = 0.22;

    if (rig.jawPivot) {
      const jawNoise = Math.sin(t * 21) * 0.04;
      rig.jawPivot.rotation.x = dampVal(rig.jawPivot.rotation.x, inp.jawOpenTarget + jawNoise, 20, dt);
    }
    for (let i = 0; i < rig.clothStrips.length; i++) {
      rig.clothStrips[i].rotation.x = dampVal(rig.clothStrips[i].rotation.x, -0.55 - heave * 0.22, 8, dt);
    }
    return;
  }

  // 4. BIPEDAL HORROR ARCHETYPES — WARD DRIFTER & CORRIDOR STALKER
  const isStalker = arch === 'stalker';
  const baseHipY = isStalker ? 1.12 : 0.88;

  // Asymmetric warped gait phase: Drifter limps heavily on crippled left leg; Stalker surges in predatory strides
  const warp = isStalker ? 0.22 : 0.38;
  const wPhase = p + warp * Math.sin(p);
  const stride = Math.sin(wPhase);
  const stepLift = Math.max(0, Math.cos(wPhase));

  // Heavy asymmetric pelvis drop during Drifter drag-step
  const limpDrop = isStalker
    ? Math.abs(Math.sin(wPhase)) * 0.055 * sp
    : Math.max(0, -stride) * 0.095 * sp + Math.abs(stride) * 0.025 * sp;

  let pelvisY = baseHipY - limpDrop + (isStalker && (st === 'chase' || st === 'flank') ? -0.07 : 0);
  let pelvisRoll = isStalker ? stride * 0.06 * sp : 0.08 + Math.max(0, -stride) * 0.14 * sp;
  let pelvisPitch = 0;

  let spinePitch = isStalker
    ? (st === 'chase' || st === 'flank' ? 0.42 : 0.24) + breath * 0.035
    : 0.18 + Math.max(0, -stride) * 0.08 * sp + breath * 0.04;
  let spineYaw = stride * (isStalker ? 0.14 : 0.18) * sp;
  let spineRoll = isStalker ? -stride * 0.05 * sp : 0.15 + Math.sin(wPhase) * 0.06 * sp; // Drifter right shoulder slump

  // Default walking/chasing legs
  let lHipX = isStalker ? stride * 0.72 * sp : -0.14 + Math.max(0, stride) * 0.24 * sp; // Drifter left leg drags stiff!
  let lHipZ = isStalker ? -0.03 : -0.11;
  let rHipX = isStalker ? -stride * 0.72 * sp : -stride * 0.66 * sp;
  let lKneeX = isStalker ? Math.max(0, -Math.cos(wPhase)) * 0.92 * sp + 0.08 : 0.16;
  let rKneeX = Math.max(0, Math.cos(wPhase)) * (isStalker ? 0.92 : 0.84) * sp + 0.1;

  // Default arm poses by archetype & state
  let lShX = isStalker ? -0.25 - stride * 0.62 * sp : -0.22 - stride * 0.36 * sp;
  let rShX = isStalker ? -0.25 + stride * 0.62 * sp : 0.08 + stride * 0.24 * sp;
  let lShZ = isStalker ? -0.18 : -0.14;
  let rShZ = isStalker ? 0.18 : 0.22; // Drifter slumped hanging right arm
  let lElb = isStalker ? -0.68 : -0.58;
  let rElb = isStalker ? -0.68 : -0.32;

  // State-specific upper-body physicality
  if (st === 'chase' || st === 'flank') {
    if (isStalker) {
      // Wide spider-like predatory reach while hunting
      lShX = -1.05 - stride * 0.34 * sp;
      rShX = -1.05 + stride * 0.34 * sp;
      lShZ = -0.38;
      rShZ = 0.38;
      lElb = -0.54;
      rElb = -0.54;
    } else {
      // Desperate clawing forward reach
      lShX = -1.18 - stride * 0.24 * sp;
      rShX = -0.96 + stride * 0.28 * sp;
      lShZ = -0.12;
      rShZ = 0.18;
      lElb = -0.48;
      rElb = -0.62;
    }
  } else if (st === 'bash_door') {
    // Synchronized dual-fist slam timed with doorPoundImpact (1 at smash, 0 on wind-up)
    const windUp = Math.sin(p * 1.4) * 0.5 + 0.5;
    const slam = inp.doorPoundImpact;
    spinePitch = 0.06 + slam * 0.42 - windUp * 0.18;
    lShX = -2.28 + slam * 1.38 + (1 - windUp) * 0.32;
    rShX = -2.18 + slam * 1.38 + (1 - windUp) * 0.32;
    lShZ = -0.18;
    rShZ = 0.18;
    lElb = -0.78 + slam * 0.45;
    rElb = -0.78 + slam * 0.45;
    lHipX = -0.18;
    rHipX = 0.22;
    lKneeX = 0.24;
    rKneeX = 0.28;
  } else if (st === 'attack') {
    const swipe = Math.sin(p * 3.1);
    spinePitch = 0.34 + swipe * 0.18;
    lShX = -1.55 + swipe * 0.82;
    rShX = -1.45 - swipe * 0.82;
    lShZ = -0.25;
    rShZ = 0.25;
    lElb = -0.42;
    rElb = -0.42;
  } else if (st === 'grabbing') {
    // Visceral close-quarters struggle: locked shoulders gripping camera edges, lunging torso & jaw snap
    const thrash = Math.sin(t * 17.5);
    pelvisY = baseHipY - (isStalker ? 0.16 : 0.04);
    spinePitch = (isStalker ? 0.38 : 0.22) + Math.sin(t * 11) * 0.05;
    spineYaw = thrash * 0.08;
    spineRoll = thrash * 0.06;
    lShX = -1.48 + thrash * 0.12;
    rShX = -1.48 - thrash * 0.12;
    lShZ = -0.26;
    rShZ = 0.26;
    lElb = -0.82 + Math.cos(t * 15) * 0.12;
    rElb = -0.82 - Math.cos(t * 15) * 0.12;
    lHipX = -0.24;
    rHipX = 0.22;
    lKneeX = 0.36;
    rKneeX = 0.32;
  } else if (st === 'stunned') {
    // Recoiling backward + arms flung across face shielding from flashlight / shove
    const shudder = Math.sin(t * 28.0) * 0.07;
    pelvisY = baseHipY - 0.08;
    pelvisPitch = -0.12;
    spinePitch = -0.28 + shudder;
    spineRoll = shudder * 1.4;
    lShX = -2.18 + shudder;
    rShX = -2.06 - shudder;
    lShZ = 0.34;
    rShZ = -0.34;
    lElb = -1.42;
    rElb = -1.36;
    lHipX = -0.22;
    rHipX = 0.24;
    lKneeX = 0.35;
    rKneeX = 0.32;
  }

  // Layer directional gunshot torso flinch & heavy shove stumble seamlessly on top
  if (inp.hitFlinch > 0.01) {
    spinePitch -= inp.hitFlinch * 0.44;
    spineYaw += inp.hitFlinch * inp.hitFlinchDir * 0.46;
    lShX -= inp.hitFlinch * 0.35;
    rShX -= inp.hitFlinch * 0.35;
  }
  if (inp.shoveStumble > 0.01) {
    pelvisPitch -= inp.shoveStumble * 0.18;
    spinePitch -= inp.shoveStumble * 0.42;
    lShZ -= inp.shoveStumble * 0.45;
    rShZ += inp.shoveStumble * 0.45;
  }

  // Crooked unnatural neck + independent head-lock tracking
  const baseHeadRoll = isStalker
    ? (st === 'patrol' || st === 'investigate' ? Math.sin(t * 1.45) * 0.32 : 0.16)
    : 0.31; // Drifter's iconic ~18-deg crooked broken neck tilt
  const neckYawTarget = st === 'stunned' ? spasmOsc * 0.3 : headYawClamped * 0.42;
  const headYawTarget = st === 'stunned' ? Math.sin(t * 19) * 0.18 : headYawClamped * 0.58;
  const neckPitchTarget =
    (isStalker ? -0.18 : -0.06) + headPitchClamped * 0.42 + (st === 'stunned' ? -0.28 : 0);
  const headPitchTarget = headPitchClamped * 0.58 + (st === 'grabbing' ? Math.sin(t * 16) * 0.08 : 0);

  // Smoothly apply all joint transforms (zero GC allocations)
  rig.pelvis.position.set(
    dampVal(rig.pelvis.position.x, isStalker ? 0 : Math.sin(wPhase) * 0.03 * sp, 12, dt),
    dampVal(rig.pelvis.position.y, pelvisY, 14, dt),
    0
  );
  rig.pelvis.rotation.set(
    dampVal(rig.pelvis.rotation.x, pelvisPitch, 14, dt),
    0,
    dampVal(rig.pelvis.rotation.z, pelvisRoll, 14, dt)
  );
  rig.spine.rotation.set(
    dampVal(rig.spine.rotation.x, spinePitch, 14, dt),
    dampVal(rig.spine.rotation.y, spineYaw, 14, dt),
    dampVal(rig.spine.rotation.z, spineRoll + spasmOsc * 0.08, 14, dt)
  );

  // Head locks onto player faster than torso rotation!
  rig.neck.rotation.set(
    dampVal(rig.neck.rotation.x, neckPitchTarget, 16, dt),
    dampVal(rig.neck.rotation.y, neckYawTarget + spasmOsc * 0.25, 18, dt),
    0
  );
  rig.head.rotation.set(
    dampVal(rig.head.rotation.x, headPitchTarget, 18, dt),
    dampVal(rig.head.rotation.y, headYawTarget + spasmOsc * 0.22, 18, dt),
    dampVal(rig.head.rotation.z, baseHeadRoll + spasmOsc * 0.52, 20, dt)
  );

  // Hinged jaw snaps wide on snarls/chases/grabs & trembles on idle
  if (rig.jawPivot) {
    const tremor = Math.sin(t * 24.0 + inp.spasmSeed) * (st === 'grabbing' ? 0.065 : 0.025);
    rig.jawPivot.rotation.x = dampVal(
      rig.jawPivot.rotation.x,
      clamp(inp.jawOpenTarget + tremor, 0, 0.88),
      22,
      dt
    );
  }

  rig.leftShoulder.rotation.set(
    dampVal(rig.leftShoulder.rotation.x, lShX, 15, dt),
    0,
    dampVal(rig.leftShoulder.rotation.z, lShZ - spasmOsc * 0.12, 15, dt)
  );
  rig.rightShoulder.rotation.set(
    dampVal(rig.rightShoulder.rotation.x, rShX, 15, dt),
    0,
    dampVal(rig.rightShoulder.rotation.z, rShZ + spasmOsc * 0.28, 15, dt)
  );
  rig.leftElbow.rotation.x = dampVal(rig.leftElbow.rotation.x, lElb, 16, dt);
  rig.rightElbow.rotation.x = dampVal(rig.rightElbow.rotation.x, rElb, 16, dt);

  rig.leftHip.rotation.set(
    dampVal(rig.leftHip.rotation.x, lHipX, 15, dt),
    0,
    dampVal(rig.leftHip.rotation.z, lHipZ, 12, dt)
  );
  rig.rightHip.rotation.set(dampVal(rig.rightHip.rotation.x, rHipX, 15, dt), 0, 0.03);
  rig.leftKnee.rotation.x = dampVal(rig.leftKnee.rotation.x, lKneeX, 15, dt);
  rig.rightKnee.rotation.x = dampVal(rig.rightKnee.rotation.x, rKneeX, 15, dt);

  // Damped secondary cloth sway lagging behind torso movement
  if (rig.clothStrips.length > 0) {
    const clothTargetX = -0.08 - sp * 0.16 - stepLift * 0.09 * sp;
    const clothTargetZ = -pelvisRoll * 1.15 - Math.cos(wPhase) * 0.1 * sp;
    for (let i = 0; i < rig.clothStrips.length; i++) {
      const strip = rig.clothStrips[i];
      strip.rotation.x = dampVal(strip.rotation.x, clothTargetX, 6.5, dt);
      strip.rotation.z = dampVal(strip.rotation.z, clothTargetZ, 6.5, dt);
    }
  }
}
