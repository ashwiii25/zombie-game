/**
 * Event-driven HUD reveal controller.
 * Keeps the viewport almost completely clear during calm exploration and reveals
 * the camcorder strip, zone title, and vitals vignette only on meaningful events.
 * Zero per-frame DOM writes: emits state transitions strictly on dirty changes.
 */

export interface HudEventCallbacks {
  onStripVisible: (visible: boolean) => void;
  onZoneBanner: (visible: boolean, kicker: string, title: string) => void;
  onVitalsWhisper: (visible: boolean, text: string, isDamage: boolean) => void;
  onDamageVignette: (visible: boolean) => void;
}

const STRIP_HOLD_SEC = 3.5;
const ZONE_HOLD_SEC = 3.4;
const VITALS_HOLD_SEC = 3.0;
const DAMAGE_VIG_HOLD_SEC = 1.65;
const LOW_BATT_REPEAT_COOLDOWN = 22.0;

export function parseZoneTitle(zoneName: string): { kicker: string; title: string } {
  const parts = zoneName.split('—');
  if (parts.length >= 2) {
    return {
      kicker: parts[0].trim().toUpperCase(),
      title: parts.slice(1).join('—').trim().toUpperCase(),
    };
  }
  return {
    kicker: 'ST. JUDE GENERAL',
    title: zoneName.trim().toUpperCase(),
  };
}

export class HudEventController {
  private stripTimer = 0;
  private stripShown = false;

  private zoneTimer = 0;
  private zoneShown = false;
  private lastZoneKicker = '';
  private lastZoneTitle = '';

  private vitalsTimer = 0;
  private vitalsShown = false;
  private vitalsText = '';
  private vitalsIsDamage = false;

  private damageVigTimer = 0;
  private damageVigShown = false;

  private lowBattCooldown = 0;
  private wasLowBatt = false;

  constructor(private readonly cb: HudEventCallbacks) {}

  public triggerStrip(holdSec = STRIP_HOLD_SEC): void {
    this.stripTimer = Math.max(this.stripTimer, holdSec);
    if (!this.stripShown) {
      this.stripShown = true;
      this.cb.onStripVisible(true);
    }
  }

  public triggerZoneReveal(zoneName: string): void {
    const { kicker, title } = parseZoneTitle(zoneName);
    this.lastZoneKicker = kicker;
    this.lastZoneTitle = title;
    this.zoneTimer = ZONE_HOLD_SEC;
    this.zoneShown = true;
    this.cb.onZoneBanner(true, kicker, title);
    this.triggerStrip(STRIP_HOLD_SEC);
  }

  public triggerDamage(health: number, bandageKeyLabel?: string): void {
    const pct = Math.max(0, Math.round(health));
    this.vitalsText =
      bandageKeyLabel && pct <= 60
        ? `VITALS // ${pct}%  ·  [${bandageKeyLabel}] BANDAGE`
        : `VITALS // ${pct}%`;
    this.vitalsIsDamage = true;
    this.vitalsTimer = VITALS_HOLD_SEC;
    this.vitalsShown = true;
    this.cb.onVitalsWhisper(true, this.vitalsText, true);

    this.damageVigTimer = DAMAGE_VIG_HOLD_SEC;
    if (!this.damageVigShown) {
      this.damageVigShown = true;
      this.cb.onDamageVignette(true);
    }
    this.triggerStrip(STRIP_HOLD_SEC);
  }

  public triggerHeal(health: number): void {
    const pct = Math.min(100, Math.round(health));
    this.vitalsText = `DRESSING APPLIED // ${pct}%`;
    this.vitalsIsDamage = false;
    this.vitalsTimer = VITALS_HOLD_SEC;
    this.vitalsShown = true;
    this.cb.onVitalsWhisper(true, this.vitalsText, false);
    this.triggerStrip(STRIP_HOLD_SEC);
  }

  public checkLowBattery(battery: number, flashlightOn: boolean, hasFlashlight: boolean): void {
    const isLow = hasFlashlight && battery < 25;
    if (!isLow) {
      this.wasLowBatt = false;
      return;
    }
    if (!this.wasLowBatt) {
      this.wasLowBatt = true;
      this.lowBattCooldown = LOW_BATT_REPEAT_COOLDOWN;
      this.triggerStrip(STRIP_HOLD_SEC);
      return;
    }
    if (flashlightOn && this.lowBattCooldown <= 0) {
      this.lowBattCooldown = LOW_BATT_REPEAT_COOLDOWN;
      this.triggerStrip(3.0);
    }
  }

  public reset(): void {
    this.stripTimer = 0;
    this.zoneTimer = 0;
    this.vitalsTimer = 0;
    this.damageVigTimer = 0;
    this.lowBattCooldown = 0;
    this.wasLowBatt = false;

    if (this.stripShown) {
      this.stripShown = false;
      this.cb.onStripVisible(false);
    }
    if (this.zoneShown) {
      this.zoneShown = false;
      this.cb.onZoneBanner(false, this.lastZoneKicker, this.lastZoneTitle);
    }
    if (this.vitalsShown) {
      this.vitalsShown = false;
      this.cb.onVitalsWhisper(false, this.vitalsText, this.vitalsIsDamage);
    }
    if (this.damageVigShown) {
      this.damageVigShown = false;
      this.cb.onDamageVignette(false);
    }
  }

  public update(dt: number): void {
    if (this.lowBattCooldown > 0) {
      this.lowBattCooldown = Math.max(0, this.lowBattCooldown - dt);
    }

    if (this.stripTimer > 0) {
      this.stripTimer -= dt;
      if (this.stripTimer <= 0 && this.stripShown) {
        this.stripTimer = 0;
        this.stripShown = false;
        this.cb.onStripVisible(false);
      }
    }

    if (this.zoneTimer > 0) {
      this.zoneTimer -= dt;
      if (this.zoneTimer <= 0 && this.zoneShown) {
        this.zoneTimer = 0;
        this.zoneShown = false;
        this.cb.onZoneBanner(false, this.lastZoneKicker, this.lastZoneTitle);
      }
    }

    if (this.vitalsTimer > 0) {
      this.vitalsTimer -= dt;
      if (this.vitalsTimer <= 0 && this.vitalsShown) {
        this.vitalsTimer = 0;
        this.vitalsShown = false;
        this.cb.onVitalsWhisper(false, this.vitalsText, this.vitalsIsDamage);
      }
    }

    if (this.damageVigTimer > 0) {
      this.damageVigTimer -= dt;
      if (this.damageVigTimer <= 0 && this.damageVigShown) {
        this.damageVigTimer = 0;
        this.damageVigShown = false;
        this.cb.onDamageVignette(false);
      }
    }
  }
}
