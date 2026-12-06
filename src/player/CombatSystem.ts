import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { CollisionGrid } from '../core/CollisionGrid';
import type { EventBus } from '../core/EventBus';
import { keybinds } from '../core/Keybinds';
import type { EnemyManager } from '../entities/EnemyManager';
import { isObjectChainVisible, type LevelBuilder } from '../world/LevelBuilder';
import { PISTOL_PICKUP_POS } from '../world/MapData';

const PISTOL_POS_VEC = new THREE.Vector3(PISTOL_PICKUP_POS.x, PISTOL_PICKUP_POS.y, PISTOL_PICKUP_POS.z);
const INITIAL_AMMO = 6;
const SHOVE_STAMINA_COST = 28;
const BLOOD_PARTICLES = 36;

const _raycaster = new THREE.Raycaster();
const _ndcCenter = new THREE.Vector2(0, 0);
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _hitNormal = new THREE.Vector3();

/**
 * Tactile Survival Combat:
 * - Emergency Melee Shove (V or Right-Click): 28 stamina, <1.85m stagger, 45ms hit-stop, camera punch.
 * - Scarce Security Pistol (Pickup -> Equip 1 / Holster H / Fire LMB):
 *   Procedural 3D viewmodel with damped walk sway, recoil kick + slide blowback, 80ms pooled muzzle flash,
 *   wall-checked hitscan headshot/body raycast, blood mist particle burst, and 28m NOISE_EMITTED alert.
 */
export class CombatSystem {
  public hasPistol = false;
  public pistolEquipped = false;
  public ammo = 0;
  public hitStopTimer = 0;
  public onShotFired: (() => void) | null = null;

  private readonly viewmodel = new THREE.Group();
  private readonly slideMesh: THREE.Mesh;
  private readonly muzzleMesh: THREE.Mesh;
  private readonly pickupGroup = new THREE.Group();

  private readonly bloodPoints: THREE.Points;
  private readonly bloodPosAttr: THREE.BufferAttribute;
  private readonly bloodVel = new Float32Array(BLOOD_PARTICLES * 3);
  private bloodLife = 0;

  private fireCooldown = 0;
  private shoveCooldown = 0;
  private recoilKick = 0;
  private slideBack = 0;
  private muzzleTimer = 0;
  private swayX = 0;
  private swayY = 0;

  // Pooled light boost for 80ms muzzle flash (zero extra PointLights added!)
  private pooledLight: THREE.PointLight | null = null;
  private savedLightPos = new THREE.Vector3();
  private savedLightColor = 0xffffff;
  private savedLightIntensity = 1.8;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly collisionGrid: CollisionGrid,
    private readonly level: LevelBuilder,
    private readonly enemies: EnemyManager,
    private readonly sound: SoundEngine,
    private readonly events: EventBus
  ) {
    _raycaster.far = 30;

    // Build sleek low-poly procedural 9mm security pistol viewmodel attached to camera
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x20252a, roughness: 0.42, metalness: 0.85 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x121416, roughness: 0.9, metalness: 0.1 });
    const sightMat = new THREE.MeshBasicMaterial({ color: 0x5ef29d });

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.036, 0.2), darkSteel);
    frame.position.set(0, 0, -0.04);

    this.slideMesh = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.032, 0.21), darkSteel);
    this.slideMesh.position.set(0, 0.026, -0.042);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.05, 8), darkSteel);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.024, -0.155);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.052), gripMat);
    grip.position.set(0, -0.058, 0.03);
    grip.rotation.x = 0.24;

    const sightDot = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.005, 0.004), sightMat);
    sightDot.position.set(0, 0.045, -0.135);

    const muzzleMat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.muzzleMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.055, 0), muzzleMat);
    this.muzzleMesh.position.set(0, 0.026, -0.2);
    this.muzzleMesh.visible = false;

    this.viewmodel.add(frame, this.slideMesh, barrel, grip, sightDot, this.muzzleMesh);
    this.viewmodel.position.set(0.21, -0.2, -0.36);
    this.viewmodel.visible = false;
    this.camera.add(this.viewmodel);
    if (!this.camera.parent) {
      this.scene.add(this.camera);
    }

    // Build blood mist particle burst pool (pre-allocated)
    const bGeo = new THREE.BufferGeometry();
    const bPos = new Float32Array(BLOOD_PARTICLES * 3);
    this.bloodPosAttr = new THREE.BufferAttribute(bPos, 3);
    bGeo.setAttribute('position', this.bloodPosAttr);
    const bMat = new THREE.PointsMaterial({
      color: 0x7c0f14,
      size: 0.09,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.bloodPoints = new THREE.Points(bGeo, bMat);
    this.bloodPoints.visible = false;
    this.bloodPoints.frustumCulled = false;
    this.scene.add(this.bloodPoints);

    // Build test Security Pistol pickup inside Ward Room 104 (on cabinet shelf edge)
    this.buildPistolPickup(darkSteel, gripMat);
  }

  private buildPistolPickup(steelMat: THREE.Material, gripMat: THREE.Material): void {
    const brushedSlideMat = new THREE.MeshStandardMaterial({
      color: 0x626c74,
      roughness: 0.2,
      metalness: 0.92,
    });
    const tritiumMat = new THREE.MeshStandardMaterial({
      color: 0x5ef29d,
      emissive: 0x36e488,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.22), steelMat);
    const slideTop = new THREE.Mesh(new THREE.BoxGeometry(0.041, 0.018, 0.215), brushedSlideMat);
    slideTop.position.set(0, 0.022, 0);
    const tritiumDot = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.014), tritiumMat);
    tritiumDot.position.set(0, 0.036, -0.095);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.1, 0.05), gripMat);
    grip.position.set(0, -0.055, 0.06);
    grip.rotation.x = 0.24;

    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.46, 0.72),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    body.userData.interactId = 'item_security_pistol';
    slideTop.userData.interactId = 'item_security_pistol';
    tritiumDot.userData.interactId = 'item_security_pistol';
    grip.userData.interactId = 'item_security_pistol';
    hitMesh.userData.interactId = 'item_security_pistol';

    this.pickupGroup.add(body, slideTop, tritiumDot, grip, hitMesh);
    this.pickupGroup.position.copy(PISTOL_POS_VEC);
    this.pickupGroup.rotation.set(0, 0.65, Math.PI / 2);
    this.level.getZoneGroup('z2_er').add(this.pickupGroup);
    this.level.registerPickupGlint(tritiumMat, PISTOL_POS_VEC.x, PISTOL_POS_VEC.z, 2.0, 3.6, this.pickupGroup);

    this.level.registerInteractable({
      id: 'item_security_pistol',
      meshes: [hitMesh, body, slideTop, grip],
      getPrompt: () =>
        this.hasPistol
          ? null
          : {
              id: 'item_security_pistol',
              label: 'Security 9mm Pistol',
              actionText: `[${keybinds.getLabel('interact')}] Take Security Pistol (6)`,
            },
      interact: () => {
        if (this.hasPistol) return;
        this.hasPistol = true;
        this.ammo += INITIAL_AMMO;
        this.pickupGroup.visible = false;
        this.setEquipped(true);
        this.events.emit('ITEM_COLLECTED', {
          id: 'item_security_pistol',
          name: 'Security 9mm Pistol',
          position: PISTOL_POS_VEC,
        });
        this.events.emit('NOTIFICATION', {
          message: `Picked up: Security 9mm Pistol (6 rounds) — [${keybinds.getLabel('equipPistol')}] Equip / [${keybinds.getLabel('holsterPistol')}] Holster`,
          tone: 'info',
        });
      },
    });
  }

  public addAmmo(amount: number): void {
    this.ammo += amount;
    this.events.emit('WEAPON_STATE', {
      hasPistol: this.hasPistol,
      equipped: this.pistolEquipped,
      ammo: this.ammo,
      maxAmmo: INITIAL_AMMO,
    });
  }

  public syncFromCheckpoint(hasPistol: boolean, ammo: number): void {
    this.hasPistol = hasPistol;
    this.ammo = ammo;
    this.pickupGroup.visible = !hasPistol;
    this.setEquipped(hasPistol);
  }

  public setEquipped(equipped: boolean): void {
    if (!this.hasPistol) {
      this.pistolEquipped = false;
      this.viewmodel.visible = false;
      return;
    }
    this.pistolEquipped = equipped;
    this.viewmodel.visible = equipped;
    this.events.emit('WEAPON_STATE', {
      hasPistol: this.hasPistol,
      equipped: this.pistolEquipped,
      ammo: this.ammo,
      maxAmmo: INITIAL_AMMO,
    });
  }

  public tryShove(stamina: number, onCameraKick: (pitch: number, roll: number) => void): number {
    if (this.shoveCooldown > 0 || stamina < SHOVE_STAMINA_COST) return stamina;
    this.shoveCooldown = 0.62;

    this.camera.getWorldPosition(_camPos);
    this.camera.getWorldDirection(_camDir);
    const len = Math.hypot(_camDir.x, _camDir.z) || 1;
    const hitCount = this.enemies.shoveEnemiesInFront(_camPos.x, _camPos.z, _camDir.x / len, _camDir.z / len);

    onCameraKick(0.085, (Math.random() - 0.5) * 0.08);
    this.sound.playLocalSound(hitCount > 0 ? 'door_slam' : 'footstep_concrete', {
      volume: hitCount > 0 ? 0.72 : 0.45,
      pitch: hitCount > 0 ? 0.85 : 1.15,
    });
    if (hitCount > 0) {
      this.hitStopTimer = 0.045; // crisp 45ms tactile hit-stop
    }
    return Math.max(0, stamina - SHOVE_STAMINA_COST);
  }

  public tryFire(onCameraKick: (pitch: number, roll: number) => void): boolean {
    if (!this.hasPistol || !this.pistolEquipped || this.fireCooldown > 0) return false;
    if (this.ammo <= 0) {
      this.fireCooldown = 0.35;
      this.sound.playLocalSound('flashlight_click', { volume: 0.75, pitch: 1.35 });
      this.events.emit('NOTIFICATION', { message: 'Security Pistol — Empty', tone: 'warning' });
      return false;
    }

    this.ammo--;
    this.onShotFired?.();
    this.fireCooldown = 0.34;
    this.recoilKick = 1.0;
    this.slideBack = 0.048;
    this.triggerMuzzleFlash();
    onCameraKick(0.075, (Math.random() - 0.5) * 0.035);

    this.camera.getWorldPosition(_camPos);
    this.camera.getWorldDirection(_camDir);

    // Spatial gunshot + 28m NOISE_EMITTED alert
    this.sound.playSpatialSound('gunshot', _camPos, { volume: 1.0, reverbSend: 0.65 });

    // Hitscan raycast against articulated enemy head/body hitboxes with visibility, state & wall occlusion verification
    _raycaster.setFromCamera(_ndcCenter, this.camera);
    const hits = _raycaster.intersectObjects(this.enemies.hitMeshes, false);
    const visZones = this.level.getVisibleZoneIds();
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];

      // Stop immediately once ray passes behind any solid wall
      if (this.collisionGrid.countWallOcclusion(_camPos.x, _camPos.z, hit.point.x, hit.point.z) > 0) {
        break;
      }

      if (!isObjectChainVisible(hit.object)) continue;

      const enemyId = hit.object.userData.enemyId as string | undefined;
      const hitZone = (hit.object.userData.enemyHitZone as 'head' | 'body' | undefined) ?? 'body';
      if (!enemyId) continue;

      const enemy = this.enemies.getEnemyById(enemyId);
      if (!enemy || !enemy.isAlive() || !enemy.climaxAwakened || !visZones.has(enemy.zoneId)) {
        continue;
      }

      const res = this.enemies.damageEnemyHit(enemyId, hitZone, 32, _camDir.x, _camDir.z);
      if (res) {
        this.spawnBloodMist(hit.point, _camDir);
        if (hitZone === 'head') {
          this.hitStopTimer = 0.04;
        }
      }
      break;
    }

    this.events.emit('WEAPON_STATE', {
      hasPistol: this.hasPistol,
      equipped: this.pistolEquipped,
      ammo: this.ammo,
      maxAmmo: INITIAL_AMMO,
    });
    return true;
  }

  public update(dt: number, bobPhase: number, moveSpeedRatio: number, isHidden: boolean): void {
    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    if (this.shoveCooldown > 0) this.shoveCooldown -= dt;

    // Hide viewmodel while squeezed inside a hiding spot
    this.viewmodel.visible = this.hasPistol && this.pistolEquipped && !isHidden;

    // Muzzle flash 80ms timer + restore pooled PointLight
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      this.muzzleMesh.rotation.z += dt * 40;
      if (this.muzzleTimer <= 0) {
        this.restoreHijackedLight();
      }
    }

    // Damped viewmodel sway, recoil recovery, and slide blowback
    if (this.viewmodel.visible) {
      this.recoilKick *= Math.exp(-14 * dt);
      this.slideBack *= Math.exp(-22 * dt);
      const targetSwayX = Math.cos(bobPhase) * 0.012 * moveSpeedRatio;
      const targetSwayY = Math.sin(bobPhase * 2) * 0.008 * moveSpeedRatio;
      this.swayX += (targetSwayX - this.swayX) * Math.min(1, dt * 10);
      this.swayY += (targetSwayY - this.swayY) * Math.min(1, dt * 10);

      this.viewmodel.position.set(
        0.21 + this.swayX,
        -0.2 + this.swayY + this.recoilKick * 0.025,
        -0.36 + this.recoilKick * 0.065
      );
      this.viewmodel.rotation.set(this.recoilKick * 0.28, 0, -this.swayX * 1.4);
      this.slideMesh.position.z = -0.042 + this.slideBack;
    }

    // Update blood mist particle burst
    if (this.bloodLife > 0) {
      this.bloodLife -= dt;
      const arr = this.bloodPosAttr.array as Float32Array;
      for (let i = 0; i < BLOOD_PARTICLES; i++) {
        const idx = i * 3;
        this.bloodVel[idx + 1] -= 4.8 * dt;
        arr[idx] += this.bloodVel[idx] * dt;
        arr[idx + 1] += this.bloodVel[idx + 1] * dt;
        arr[idx + 2] += this.bloodVel[idx + 2] * dt;
      }
      this.bloodPosAttr.needsUpdate = true;
      (this.bloodPoints.material as THREE.PointsMaterial).opacity = Math.max(0, this.bloodLife * 1.6);
      if (this.bloodLife <= 0) {
        this.bloodPoints.visible = false;
      }
    }
  }

  public isLightHijacked(light: THREE.PointLight): boolean {
    return this.pooledLight === light && this.muzzleTimer > 0;
  }

  public restoreHijackedLight(): void {
    this.muzzleTimer = 0;
    this.muzzleMesh.visible = false;
    if (this.pooledLight) {
      this.pooledLight.position.copy(this.savedLightPos);
      this.pooledLight.color.setHex(this.savedLightColor);
      this.pooledLight.intensity = this.savedLightIntensity;
      this.pooledLight = null;
    }
  }

  public reset(): void {
    this.restoreHijackedLight();
    this.fireCooldown = 0;
    this.shoveCooldown = 0;
    this.hitStopTimer = 0;
    this.recoilKick = 0;
    this.slideBack = 0;
    this.bloodLife = 0;
    this.bloodPoints.visible = false;
    if (this.hasPistol) {
      this.setEquipped(this.pistolEquipped);
    }
  }

  private triggerMuzzleFlash(): void {
    this.muzzleMesh.visible = true;
    this.muzzleTimer = 0.08; // 80ms flash
    if (!this.pooledLight) {
      const light = this.level.getFirstActivePointLight();
      if (light) {
        this.pooledLight = light;
        this.savedLightPos.copy(light.position);
        this.savedLightColor = light.color.getHex();
        this.savedLightIntensity = light.intensity;
        this.camera.getWorldPosition(_camPos);
        this.camera.getWorldDirection(_camDir);
        light.position.copy(_camPos).addScaledVector(_camDir, 0.6);
        light.color.setHex(0xffc978);
        light.intensity = 6.5;
      }
    }
  }

  private spawnBloodMist(point: THREE.Vector3, shotDir: THREE.Vector3): void {
    const arr = this.bloodPosAttr.array as Float32Array;
    _hitNormal.copy(shotDir).multiplyScalar(-1);
    for (let i = 0; i < BLOOD_PARTICLES; i++) {
      const idx = i * 3;
      arr[idx] = point.x;
      arr[idx + 1] = point.y;
      arr[idx + 2] = point.z;
      this.bloodVel[idx] = (_hitNormal.x + (Math.random() - 0.5) * 1.4) * (1.2 + Math.random() * 1.8);
      this.bloodVel[idx + 1] = (0.4 + Math.random() * 1.4);
      this.bloodVel[idx + 2] = (_hitNormal.z + (Math.random() - 0.5) * 1.4) * (1.2 + Math.random() * 1.8);
    }
    this.bloodPosAttr.needsUpdate = true;
    this.bloodPoints.visible = true;
    this.bloodLife = 0.52;
  }

  public dispose(): void {
    this.restoreHijackedLight();
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposeGroup = (grp: THREE.Object3D) => {
      if (grp.parent) grp.parent.remove(grp);
      grp.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.geometry && !disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
          if (Array.isArray(obj.material)) {
            for (let i = 0; i < obj.material.length; i++) {
              const m = obj.material[i];
              if (!disposedMats.has(m)) {
                disposedMats.add(m);
                m.dispose();
              }
            }
          } else if (obj.material && !disposedMats.has(obj.material)) {
            disposedMats.add(obj.material);
            obj.material.dispose();
          }
        }
      });
    };
    disposeGroup(this.viewmodel);
    disposeGroup(this.pickupGroup);
    if (this.bloodPoints.parent) this.bloodPoints.parent.remove(this.bloodPoints);
    this.bloodPoints.geometry.dispose();
    (this.bloodPoints.material as THREE.Material).dispose();
  }
}
