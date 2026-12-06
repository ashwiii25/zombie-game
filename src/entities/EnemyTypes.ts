import type { HospitalZoneId } from '../core/EventBus';
import type { GridPoint } from '../core/Pathfinder';

export type EnemyArchetype = 'drifter' | 'crawler' | 'stalker' | 'watcher';

export type EnemyState =
  | 'patrol'
  | 'investigate'
  | 'chase'
  | 'flank'
  | 'bash_door'
  | 'attack'
  | 'grabbing'
  | 'stunned'
  | 'dead';

export interface EnemyConfig {
  archetype: EnemyArchetype;
  label: string;
  height: number;
  radius: number;
  maxHealth: number;
  patrolSpeed: number;
  chaseSpeed: number;
  baseVisionRange: number;
  visionCosHalfAngle: number;
  attackRange: number;
  attackDamage: number;
  attackCooldown: number;
  hearingMultiplier: number;
}

export interface EnemySpawnSpec {
  id: string;
  zoneId: HospitalZoneId;
  archetype: Exclude<EnemyArchetype, 'watcher'>;
  x: number;
  z: number;
  climaxOnly?: boolean;
  patrolPoints: readonly GridPoint[];
}

export const ENEMY_CONFIGS: Record<EnemyArchetype, EnemyConfig> = {
  drifter: {
    archetype: 'drifter',
    label: 'Ward Drifter',
    height: 1.74,
    radius: 0.36,
    maxHealth: 78,
    patrolSpeed: 1.15,
    chaseSpeed: 3.15,
    baseVisionRange: 7.2,
    visionCosHalfAngle: Math.cos((62 * Math.PI) / 180),
    attackRange: 1.38,
    attackDamage: 35,
    attackCooldown: 1.45,
    hearingMultiplier: 1.0,
  },
  crawler: {
    archetype: 'crawler',
    label: 'Shadow Crawler',
    height: 0.45,
    radius: 0.34,
    maxHealth: 62,
    patrolSpeed: 0.95,
    chaseSpeed: 3.05,
    baseVisionRange: 5.8,
    visionCosHalfAngle: Math.cos((70 * Math.PI) / 180),
    attackRange: 1.28,
    attackDamage: 34,
    attackCooldown: 1.35,
    hearingMultiplier: 1.35,
  },
  stalker: {
    archetype: 'stalker',
    label: 'Corridor Stalker',
    height: 2.22,
    radius: 0.38,
    maxHealth: 110,
    patrolSpeed: 1.35,
    chaseSpeed: 4.15,
    baseVisionRange: 8.6,
    visionCosHalfAngle: Math.cos((58 * Math.PI) / 180),
    attackRange: 1.55,
    attackDamage: 40,
    attackCooldown: 1.55,
    hearingMultiplier: 1.15,
  },
  watcher: {
    archetype: 'watcher',
    label: 'The Watcher',
    height: 2.25,
    radius: 0.35,
    maxHealth: 999,
    patrolSpeed: 0,
    chaseSpeed: 0,
    baseVisionRange: 20,
    visionCosHalfAngle: 0,
    attackRange: 0,
    attackDamage: 0,
    attackCooldown: 99,
    hearingMultiplier: 0,
  },
};

/**
 * 5-Zone Hospital Enemy Roster:
 * - Zone 1 (Hospital Ward): ZERO combat enemies (pure dread orientation + first Watcher sighting).
 * - Zone 2 (Emergency Dept): First real Drifter & Crawler encounters.
 * - Zone 3 (Underground Morgue): Stalker actively hunting looping hallways + Drifter.
 * - Zone 4 (Maintenance Tunnels): Stalker flanking tight tunnel loops + Crawler.
 * - Zone 5 (Hospital Exit Climax): 2 converging threats awakened when Override Lever is pulled.
 */
export const HOSPITAL_ENEMY_SPAWNS: readonly EnemySpawnSpec[] = [
  // Zone 2 — Emergency Department
  {
    id: 'drifter_er_01',
    zoneId: 'z2_er',
    archetype: 'drifter',
    x: 11.0,
    z: 25.4,
    patrolPoints: [
      { x: 10.0, z: 25.2 },
      { x: 19.5, z: 25.2 },
      { x: 19.5, z: 29.0 },
      { x: 8.5, z: 28.8 },
    ],
  },
  {
    id: 'crawler_er_01',
    zoneId: 'z2_er',
    archetype: 'crawler',
    x: 6.2,
    z: 28.8,
    patrolPoints: [
      { x: 4.4, z: 28.8 },
      { x: 10.8, z: 28.8 },
      { x: 5.5, z: 26.2 },
    ],
  },
  // Zone 3 — Underground Morgue
  {
    id: 'stalker_morgue_01',
    zoneId: 'z3_morgue',
    archetype: 'stalker',
    x: 14.0,
    z: 45.0,
    patrolPoints: [
      { x: 14.0, z: 45.0 },
      { x: 3.8, z: 44.8 },
      { x: 3.8, z: 39.2 },
      { x: 14.0, z: 39.2 },
      { x: 24.0, z: 39.2 },
      { x: 24.0, z: 44.8 },
    ],
  },
  {
    id: 'drifter_morgue_01',
    zoneId: 'z3_morgue',
    archetype: 'drifter',
    x: 24.0,
    z: 39.2,
    patrolPoints: [
      { x: 24.0, z: 39.2 },
      { x: 24.0, z: 44.8 },
      { x: 15.0, z: 44.8 },
    ],
  },
  // Zone 4 — Maintenance Tunnels
  {
    id: 'stalker_tunnels_01',
    zoneId: 'z4_tunnels',
    archetype: 'stalker',
    x: 9.0,
    z: 51.0,
    patrolPoints: [
      { x: 3.0, z: 51.0 },
      { x: 3.0, z: 57.0 },
      { x: 25.0, z: 57.0 },
      { x: 25.0, z: 51.0 },
    ],
  },
  {
    id: 'crawler_tunnels_01',
    zoneId: 'z4_tunnels',
    archetype: 'crawler',
    x: 19.0,
    z: 57.0,
    patrolPoints: [
      { x: 19.0, z: 57.0 },
      { x: 9.0, z: 57.0 },
      { x: 19.0, z: 51.0 },
    ],
  },
  // Zone 5 — Hospital Exit Climax (awakened on Override Lever pull)
  {
    id: 'drifter_climax_01',
    zoneId: 'z5_exit',
    archetype: 'drifter',
    x: 12.8,
    z: 61.2,
    climaxOnly: true,
    patrolPoints: [{ x: 14.0, z: 66.5 }],
  },
  {
    id: 'stalker_climax_01',
    zoneId: 'z5_exit',
    archetype: 'stalker',
    x: 15.2,
    z: 61.2,
    climaxOnly: true,
    patrolPoints: [{ x: 14.0, z: 66.5 }],
  },
];

export const WATCHER_SPAWN_ANCHORS: readonly GridPoint[] = [
  // Zone 1
  { x: 24.4, z: 12.0 },
  { x: 3.4, z: 12.0 },
  { x: 22.0, z: 19.0 },
  // Zone 2
  { x: 4.0, z: 25.5 },
  { x: 24.2, z: 28.5 },
  // Zone 3
  { x: 3.5, z: 39.2 },
  { x: 24.2, z: 45.0 },
  // Zone 4
  { x: 3.0, z: 51.0 },
  { x: 25.0, z: 57.0 },
  // Zone 5
  { x: 14.0, z: 61.5 },
];
