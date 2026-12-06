import type { HospitalZoneId } from '../core/EventBus';
import { CELL_SIZE } from '../core/CollisionGrid';

export const WALL_HEIGHT = 3.2;

/**
 * Full 5-Zone Seamless Hospital Map (14 cols x 36 rows, CELL_SIZE = 2.0m => 28m x 72m)
 *  - Zone 1 (z1_ward):    rows 0..10  (z 0..22)  — Hospital Ward (Orientation, Flashlight, Radio, 30A Fuse, Breaker)
 *  - Zone 2 (z2_er):      rows 11..17 (z 22..36) — Emergency Dept (Boarded ambulance bay, Pistol, Morgue Keycard)
 *  - Zone 3 (z3_morgue):  rows 18..23 (z 36..48) — Underground Morgue (Autopsy loops, Stalker, Twist Lore, Bolt Cutters)
 *  - Zone 4 (z4_tunnels): rows 24..29 (z 48..60) — Maintenance Tunnels (Grated metal floors, 3 Aux Circuit Breakers)
 *  - Zone 5 (z5_exit):    rows 30..35 (z 60..72) — Hospital Exit & 35s Hydraulic Shutter Climax
 */
export const HOSPITAL_GRID: readonly string[] = [
  '##############', // r0  z 0..2   [Z1]
  '#...#...#....#', // r1  z 2..4   Ward 104 (1..3) | Exam A (5..7) | Exam B (9..12)
  '#...#...#....#', // r2  z 4..6
  '#...#...#....#', // r3  z 6..8
  '##.###.###.###', // r4  z 8..10  Doors: (2,4), (6,4), (10,4)
  '#............#', // r5  z 10..12 East Ward Corridor
  '#............#', // r6  z 12..14
  '#####....#..##', // r7  z 14..16 Nurse's Station (5..8) | Corridor Wing (10..11)
  '#####....#..##', // r8  z 16..18
  '#####.......##', // r9  z 18..20 Staff Door (9,9) | ER Double Doors @ z=20.0 (gx=10..11)
  '#####....#..##', // r10 z 20..22 Nurse's Station south wall (Breaker) | ER Entry Vestibule
  '##########..##', // r11 z 22..24 [Z2] Emergency Dept Entry
  '#............#', // r12 z 24..26 Wide Triage Hall (Ambulance Bay West Wall)
  '#............#', // r13 z 26..28 Triage Reception + Overturned Gurneys
  '#............#', // r14 z 28..30
  '##.######..###', // r15 z 30..32 Triage Office Door (2,15) | Morgue Hall (9..10)
  '#....####..###', // r16 z 32..34 Triage Office (1..4) [Morgue Keycard]
  '#....####..###', // r17 z 34..36 Morgue Keycard Door @ z=36.0 (gx=9..10)
  '#########..###', // r18 z 36..38 [Z3] Underground Morgue Entry
  '#............#', // r19 z 38..40 North Morgue Loop
  '#..###..###..#', // r20 z 40..42 Autopsy Bays (West 1..2, Center 6..7, East 11..12)
  '#..###..###..#', // r21 z 42..44
  '#............#', // r22 z 44..46 South Morgue Loop
  '#...#####..###', // r23 z 46..48 Cold Lab (1..3) [Bolt Cutters + Transcript #4] | Chained Door @ z=48.0
  '#########..###', // r24 z 48..50 [Z4] Maintenance Tunnels Entry
  '#............#', // r25 z 50..52 North Pipeway (Breaker #2 @ z=51.88)
  '#.##.####.##.#', // r26 z 52..54 4 Narrow Tunnel Branches (gx 1, 4, 9, 12)
  '#.##.####.##.#', // r27 z 54..56 Breaker #1 (West) & Breaker #3 (East)
  '#............#', // r28 z 56..58 South Collector Tunnel
  '######..######', // r29 z 58..60 Exit Lobby Blast Door @ z=60.0 (gx=6..7)
  '######..######', // r30 z 60..62 [Z5] Hospital Exit Approach
  '###........###', // r31 z 62..64 Main Exit Lobby
  '###........###', // r32 z 64..66
  '###........###', // r33 z 66..68 Manual Override Lever + Main Emergency Shutter @ z=68.0
  '#####....#####', // r34 z 68..70 Exterior Fog Threshold (z >= 68.6 triggers Escape!)
  '##############', // r35 z 70..72
];

export const MAP_COLS = HOSPITAL_GRID[0].length;
export const MAP_ROWS = HOSPITAL_GRID.length;

export interface ZoneMeta {
  id: HospitalZoneId;
  name: string;
  minRow: number;
  maxRow: number;
  fogHex: number;
  fogDensity: number;
  neighbors: readonly HospitalZoneId[];
  checkpointPos: { x: number; z: number; yaw: number };
}

export const HOSPITAL_ZONES: readonly ZoneMeta[] = [
  {
    id: 'z1_ward',
    name: 'Zone 1 — Hospital Ward',
    minRow: 0,
    maxRow: 10,
    fogHex: 0x050908,
    fogDensity: 0.066,
    neighbors: ['z2_er'],
    checkpointPos: { x: 4.9, z: 4.5, yaw: Math.PI },
  },
  {
    id: 'z2_er',
    name: 'Zone 2 — Emergency Dept.',
    minRow: 11,
    maxRow: 17,
    fogHex: 0x0c0805,
    fogDensity: 0.06,
    neighbors: ['z1_ward', 'z3_morgue'],
    checkpointPos: { x: 22.0, z: 23.0, yaw: Math.PI },
  },
  {
    id: 'z3_morgue',
    name: 'Zone 3 — Underground Morgue',
    minRow: 18,
    maxRow: 23,
    fogHex: 0x05080c,
    fogDensity: 0.072,
    neighbors: ['z2_er', 'z4_tunnels'],
    checkpointPos: { x: 20.0, z: 37.2, yaw: Math.PI },
  },
  {
    id: 'z4_tunnels',
    name: 'Zone 4 — Maintenance Tunnels',
    minRow: 24,
    maxRow: 29,
    fogHex: 0x0a0605,
    fogDensity: 0.078,
    neighbors: ['z3_morgue', 'z5_exit'],
    checkpointPos: { x: 20.0, z: 49.2, yaw: Math.PI },
  },
  {
    id: 'z5_exit',
    name: 'Zone 5 — Hospital Exit',
    minRow: 30,
    maxRow: 35,
    fogHex: 0x070a0e,
    fogDensity: 0.056,
    neighbors: ['z4_tunnels'],
    checkpointPos: { x: 14.0, z: 61.2, yaw: Math.PI },
  },
];

export function getZoneForRow(gz: number): HospitalZoneId {
  for (let i = 0; i < HOSPITAL_ZONES.length; i++) {
    const z = HOSPITAL_ZONES[i];
    if (gz >= z.minRow && gz <= z.maxRow) return z.id;
  }
  return 'z1_ward';
}

export function getZoneForPos(zPos: number): ZoneMeta {
  const row = Math.max(0, Math.min(MAP_ROWS - 1, Math.floor(zPos / CELL_SIZE)));
  for (let i = 0; i < HOSPITAL_ZONES.length; i++) {
    const z = HOSPITAL_ZONES[i];
    if (row >= z.minRow && row <= z.maxRow) return z;
  }
  return HOSPITAL_ZONES[0];
}

export interface DoorSpec {
  id: string;
  zoneId: HospitalZoneId;
  label: string;
  x: number;
  z: number;
  axis: 'x' | 'z';
  width: number;
  isDouble: boolean;
  locked: boolean;
  lockType?: 'breaker_z1' | 'keycard_morgue' | 'chains_tunnels' | 'breakers_z4';
  swingDir: 1 | -1;
}

export interface LightFixtureSpec {
  id: string;
  zoneId: HospitalZoneId;
  x: number;
  z: number;
  rotationY: number;
  flickerSpeed: number;
  flickerIntensity: number;
  hasPointLight?: boolean;
  lightColor?: number;
  lightIntensity?: number;
  lightDistance?: number;
}

export interface PropPlacement {
  zoneId: HospitalZoneId;
  type:
    | 'bed'
    | 'nightstand_radio'
    | 'iv_stand'
    | 'cabinet'
    | 'chair_overturned'
    | 'chair_upright'
    | 'exam_table'
    | 'reception_counter'
    | 'crouch_duct';
  x: number;
  z: number;
  rotationY: number;
  collidable?: boolean;
}

export interface BloodDecalSpec {
  zoneId: HospitalZoneId;
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scale: number;
}

export interface TunnelBreakerSpec {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
}

export const PLAYER_SPAWN = { x: 4.9, z: 4.5, yaw: Math.PI };
export const FLASHLIGHT_PICKUP_POS = { x: 2.78, y: 0.75, z: 5.9 };
export const RADIO_POS = { x: 2.75, y: 0.86, z: 6.1 };
export const EMERGENCY_FUSE_POS = { x: 23.6, y: 0.94, z: 4.5 };
export const BREAKER_BOX_POS = { x: 13.8, y: 1.48, z: 21.88 };
export const PISTOL_PICKUP_POS = { x: 22.8, y: 0.24, z: 26.2 };
export const MORGUE_KEYCARD_POS = { x: 4.4, y: 0.96, z: 34.2 };
export const BOLT_CUTTERS_POS = { x: 5.45, y: 0.94, z: 47.0 };
export const EXIT_LEVER_POS = { x: 18.12, y: 1.4, z: 67.85 };
export const EXIT_SHUTTER_POS = { x: 14.0, z: 68.0, width: 8.0 };

export const TUNNEL_BREAKERS: readonly TunnelBreakerSpec[] = [
  { id: 'tunnel_breaker_1', label: 'Aux Breaker #1 (West)', x: 2.12, y: 1.48, z: 54.0, rotY: -Math.PI / 2 },
  { id: 'tunnel_breaker_2', label: 'Aux Breaker #2 (North)', x: 14.0, y: 1.48, z: 51.88, rotY: 0 },
  { id: 'tunnel_breaker_3', label: 'Aux Breaker #3 (East)', x: 25.88, y: 1.48, z: 54.0, rotY: Math.PI / 2 },
];

export const DOORS: readonly DoorSpec[] = [
  // Zone 1
  { id: 'door_ward_104', zoneId: 'z1_ward', label: 'Ward 104 Door', x: 5.0, z: 9.0, axis: 'x', width: 1.25, isDouble: false, locked: false, swingDir: 1 },
  { id: 'door_exam_a', zoneId: 'z1_ward', label: 'Exam Room A Door', x: 13.0, z: 9.0, axis: 'x', width: 1.25, isDouble: false, locked: false, swingDir: 1 },
  { id: 'door_exam_b', zoneId: 'z1_ward', label: 'Exam Room B Door', x: 21.0, z: 9.0, axis: 'x', width: 1.25, isDouble: false, locked: false, swingDir: 1 },
  { id: 'door_nurses_staff', zoneId: 'z1_ward', label: "Nurse's Station Door", x: 19.0, z: 19.0, axis: 'z', width: 1.25, isDouble: false, locked: false, swingDir: -1 },
  { id: 'door_er_exit', zoneId: 'z1_ward', label: 'Emergency Dept. Double Doors', x: 22.0, z: 20.0, axis: 'x', width: 2.7, isDouble: true, locked: true, lockType: 'breaker_z1', swingDir: 1 },
  // Zone 2
  { id: 'door_triage_office', zoneId: 'z2_er', label: 'Triage Office Door', x: 5.0, z: 31.0, axis: 'x', width: 1.25, isDouble: false, locked: false, swingDir: 1 },
  { id: 'door_morgue_entry', zoneId: 'z2_er', label: 'Morgue Access Doors', x: 20.0, z: 36.0, axis: 'x', width: 2.7, isDouble: true, locked: true, lockType: 'keycard_morgue', swingDir: 1 },
  // Zone 3
  { id: 'door_tunnels_entry', zoneId: 'z3_morgue', label: 'Chained Maintenance Gate', x: 20.0, z: 48.0, axis: 'x', width: 2.7, isDouble: true, locked: true, lockType: 'chains_tunnels', swingDir: 1 },
  // Zone 4 -> Zone 5
  { id: 'door_exit_lobby', zoneId: 'z4_tunnels', label: 'Main Exit Blast Door', x: 14.0, z: 60.0, axis: 'x', width: 2.9, isDouble: true, locked: true, lockType: 'breakers_z4', swingDir: 1 },
];

/**
 * Strictly max 1 active PointLight per zone outside Zone 1 (fluor_ward_104's PointLight
 * is dynamically disabled when currentZoneId !== 'z1_ward') so Active + Adjacent culling
 * NEVER exceeds 3 active PointLights anywhere in the hospital.
 */
export const LIGHT_FIXTURES: readonly LightFixtureSpec[] = [
  // Zone 1 (1 PointLight in corridor + 1 in Ward 104 => 2 max in Z1)
  { id: 'fluor_ward_104', zoneId: 'z1_ward', x: 5.0, z: 5.0, rotationY: 0, flickerSpeed: 13.5, flickerIntensity: 0.48, hasPointLight: true, lightColor: 0xaad2d6, lightIntensity: 2.0, lightDistance: 8.5 },
  { id: 'fluor_corridor_west', zoneId: 'z1_ward', x: 7.5, z: 12.0, rotationY: Math.PI / 2, flickerSpeed: 4.2, flickerIntensity: 0.2 },
  { id: 'fluor_corridor_mid', zoneId: 'z1_ward', x: 15.0, z: 12.0, rotationY: Math.PI / 2, flickerSpeed: 19.0, flickerIntensity: 0.62, hasPointLight: true, lightColor: 0xb7d8c8, lightIntensity: 1.85, lightDistance: 10.5 },
  { id: 'fluor_exam_b', zoneId: 'z1_ward', x: 22.0, z: 5.0, rotationY: 0, flickerSpeed: 7.0, flickerIntensity: 0.25 },
  { id: 'fluor_nurses', zoneId: 'z1_ward', x: 14.0, z: 18.0, rotationY: 0, flickerSpeed: 9.5, flickerIntensity: 0.35 },
  // Zone 2 (1 warm amber PointLight)
  { id: 'fluor_er_triage', zoneId: 'z2_er', x: 13.5, z: 27.0, rotationY: Math.PI / 2, flickerSpeed: 11.0, flickerIntensity: 0.45, hasPointLight: true, lightColor: 0xd99252, lightIntensity: 2.05, lightDistance: 12.0 },
  { id: 'fluor_er_office', zoneId: 'z2_er', x: 5.0, z: 33.8, rotationY: 0, flickerSpeed: 6.2, flickerIntensity: 0.25 },
  { id: 'fluor_er_east', zoneId: 'z2_er', x: 22.0, z: 26.5, rotationY: 0, flickerSpeed: 14.0, flickerIntensity: 0.5 },
  // Zone 3 (1 cold cyan PointLight)
  { id: 'fluor_morgue_center', zoneId: 'z3_morgue', x: 14.0, z: 42.0, rotationY: 0, flickerSpeed: 16.5, flickerIntensity: 0.55, hasPointLight: true, lightColor: 0x8cc2d8, lightIntensity: 1.95, lightDistance: 11.5 },
  { id: 'fluor_morgue_north', zoneId: 'z3_morgue', x: 8.0, z: 39.0, rotationY: Math.PI / 2, flickerSpeed: 5.8, flickerIntensity: 0.28 },
  { id: 'fluor_morgue_lab', zoneId: 'z3_morgue', x: 5.0, z: 47.0, rotationY: 0, flickerSpeed: 8.2, flickerIntensity: 0.32 },
  // Zone 4 (1 rust-red PointLight)
  { id: 'fluor_tunnels_mid', zoneId: 'z4_tunnels', x: 14.0, z: 57.0, rotationY: Math.PI / 2, flickerSpeed: 12.0, flickerIntensity: 0.5, hasPointLight: true, lightColor: 0xc25442, lightIntensity: 1.85, lightDistance: 11.0 },
  { id: 'fluor_tunnels_north', zoneId: 'z4_tunnels', x: 14.0, z: 51.0, rotationY: Math.PI / 2, flickerSpeed: 8.4, flickerIntensity: 0.4 },
  // Zone 5 (1 storm-white / climax alarm PointLight)
  { id: 'fluor_exit_lobby', zoneId: 'z5_exit', x: 14.0, z: 65.0, rotationY: Math.PI / 2, flickerSpeed: 4.5, flickerIntensity: 0.22, hasPointLight: true, lightColor: 0x9eb8cc, lightIntensity: 2.15, lightDistance: 13.0 },
];

export const PROPS: readonly PropPlacement[] = [
  // Zone 1 — Ward
  { zoneId: 'z1_ward', type: 'bed', x: 3.3, z: 4.1, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z1_ward', type: 'nightstand_radio', x: 2.75, z: 6.1, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z1_ward', type: 'chair_upright', x: 5.55, z: 5.75, rotationY: -0.4, collidable: false },
  { zoneId: 'z1_ward', type: 'iv_stand', x: 3.1, z: 2.6, rotationY: 0.4 },
  { zoneId: 'z1_ward', type: 'cabinet', x: 7.45, z: 3.2, rotationY: -Math.PI / 2, collidable: true },
  { zoneId: 'z1_ward', type: 'exam_table', x: 13.0, z: 3.8, rotationY: 0, collidable: true },
  { zoneId: 'z1_ward', type: 'cabinet', x: 10.55, z: 3.2, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z1_ward', type: 'crouch_duct', x: 13.0, z: 6.6, rotationY: 0 },
  { zoneId: 'z1_ward', type: 'exam_table', x: 23.6, z: 4.5, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z1_ward', type: 'bed', x: 19.6, z: 3.6, rotationY: 0, collidable: true },
  { zoneId: 'z1_ward', type: 'cabinet', x: 25.4, z: 6.6, rotationY: -Math.PI / 2, collidable: true },
  { zoneId: 'z1_ward', type: 'chair_overturned', x: 4.2, z: 13.0, rotationY: 1.4 },
  { zoneId: 'z1_ward', type: 'iv_stand', x: 18.2, z: 10.8, rotationY: 0.8 },
  { zoneId: 'z1_ward', type: 'reception_counter', x: 14.0, z: 14.5, rotationY: 0, collidable: true },
  { zoneId: 'z1_ward', type: 'cabinet', x: 10.55, z: 18.5, rotationY: Math.PI / 2, collidable: true },
  // Zone 2 — Emergency Dept
  { zoneId: 'z2_er', type: 'reception_counter', x: 13.2, z: 27.0, rotationY: 0, collidable: true },
  { zoneId: 'z2_er', type: 'bed', x: 6.8, z: 25.5, rotationY: 0.35, collidable: true },
  { zoneId: 'z2_er', type: 'bed', x: 18.8, z: 28.4, rotationY: -0.4, collidable: true },
  { zoneId: 'z2_er', type: 'chair_overturned', x: 8.6, z: 28.6, rotationY: 1.1 },
  { zoneId: 'z2_er', type: 'iv_stand', x: 17.2, z: 25.2, rotationY: 0.2 },
  { zoneId: 'z2_er', type: 'exam_table', x: 4.4, z: 34.2, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z2_er', type: 'cabinet', x: 9.4, z: 33.6, rotationY: -Math.PI / 2, collidable: true },
  // Zone 3 — Underground Morgue
  { zoneId: 'z3_morgue', type: 'exam_table', x: 14.0, z: 41.6, rotationY: 0, collidable: true },
  { zoneId: 'z3_morgue', type: 'exam_table', x: 3.6, z: 42.0, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z3_morgue', type: 'exam_table', x: 24.4, z: 41.8, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z3_morgue', type: 'exam_table', x: 5.0, z: 47.0, rotationY: Math.PI / 2, collidable: true },
  { zoneId: 'z3_morgue', type: 'cabinet', x: 2.55, z: 47.0, rotationY: Math.PI / 2, collidable: true },
  // Zone 4 — Maintenance Tunnels
  { zoneId: 'z4_tunnels', type: 'crouch_duct', x: 14.0, z: 57.0, rotationY: Math.PI / 2 },
  { zoneId: 'z4_tunnels', type: 'cabinet', x: 10.6, z: 57.5, rotationY: 0, collidable: true },
  // Zone 5 — Exit Lobby
  { zoneId: 'z5_exit', type: 'chair_overturned', x: 8.4, z: 65.2, rotationY: 0.9 },
  { zoneId: 'z5_exit', type: 'chair_overturned', x: 19.6, z: 64.4, rotationY: -1.2 },
  { zoneId: 'z5_exit', type: 'iv_stand', x: 8.8, z: 63.0, rotationY: 0.4 },
];

export interface LoreNoteSpec {
  id: string;
  zoneId: HospitalZoneId;
  label: string;
  title: string;
  subtitle: string;
  date: string;
  style: 'typed' | 'handwritten';
  x: number;
  y: number;
  z: number;
  rotY: number;
  body: string;
}

export const LORE_NOTES: readonly LoreNoteSpec[] = [
  {
    id: 'note_nurse_1',
    zoneId: 'z1_ward',
    label: "Nurse's Note #1",
    title: 'SHIFT HANDOFF — AUXILIARY BREAKER DOWN',
    subtitle: 'NURSE M. ALVAREZ · WARD 01 LOG',
    date: 'OCT 14, 1998 — 01:40 AM',
    style: 'handwritten',
    x: 14.55,
    y: 1.12,
    z: 14.42,
    rotY: -0.26,
    body: [
      'Whoever wakes up in 104 —',
      '',
      'The Emergency Dept. magnetic doors tripped when the ward breaker blew.',
      'Maintenance left the spare 30A Fuse on the table inside Examination Room B.',
      'Slot it into the breaker box on the back wall of this station and head south.',
      '',
      'Take the pocket radio from 104. It keeps looping "Unit 7... proceed to',
      'South Exit... extraction active" on 104.7 MHz. Stay quiet once you reach',
      'Triage—whatever came through the ambulance bay listens for footsteps.',
    ].join('\n'),
  },
  {
    id: 'note_intake_2',
    zoneId: 'z2_er',
    label: 'Patient Intake Log #2',
    title: 'TRIAGE INCIDENT REPORT #418',
    subtitle: 'EMERGENCY DEPARTMENT · DR. R. KESSLER',
    date: 'OCT 14, 1998 — 03:12 AM',
    style: 'typed',
    x: 13.2,
    y: 1.12,
    z: 26.95,
    rotY: 0.18,
    body: [
      'TRIAGE SUMMARY: 14 admissions from East Wing presenting acute acoustic',
      'disorientation, dilated pupils, and rhythmic vocal mimicry.',
      '',
      'ANOMALY NOTE:',
      'Every patient claimed they were following an evacuation broadcast on',
      '104.7 MHz directing them toward the South Exit. Hospital comms checked',
      'all municipal VHF/FM bands — NO county agency is broadcasting on 104.7.',
      '',
      'Security sealed the Morgue stairwell. Keycard locked inside Triage Office.',
    ].join('\n'),
  },
  {
    id: 'note_lab_3',
    zoneId: 'z3_morgue',
    label: 'Lab Memo #3',
    title: 'SUB-LEVEL ACOUSTIC CARRIER AUDIT',
    subtitle: 'PATHOLOGY & TELEMETRY · INTERNAL MEMO',
    date: 'OCT 11, 1998 — 19:05',
    style: 'typed',
    x: 14.0,
    y: 0.95,
    z: 41.3,
    rotY: -0.35,
    body: [
      'DATE STAMP VERIFIED: OCT 11 (72 HOURS PRIOR TO WARD QUARANTINE).',
      '',
      'Directional triangulation confirmed the 104.7 MHz evacuation loop did NOT',
      'originate from Ridgeview Relay or Civil Defense. Signal strength peaks',
      'directly beneath Cold Storage — inside St. Jude Memorial sub-basement.',
      '',
      'The carrier began transmitting three full days BEFORE the first patient',
      'collapsed. Do not trust the extraction voice. Something built a lure.',
    ].join('\n'),
  },
  {
    id: 'note_transcript_4',
    zoneId: 'z3_morgue',
    label: 'Basement Audio Transcript #4',
    title: 'TAPE #09 — SUB-BASEMENT CARRIER CAPTURE',
    subtitle: 'COLD LAB ARCHIVE · SIGNAL ANALYSIS',
    date: 'OCT 14, 1998 — 04:02 AM',
    style: 'handwritten',
    x: 4.5,
    y: 0.95,
    z: 47.0,
    rotY: 0.22,
    body: [
      '[00:00] "Unit 7... proceed to South Exit... extraction active..."',
      '[00:14] (Metallic scrape inside ventilation duct. Carrier pitch drops.)',
      '[00:21] Technician: "It is not a recording. It just copied my cough."',
      '[00:29] "Unit... seven... [rasping inhale]... proceed... south..."',
      '',
      'NOTES IN MARGIN:',
      'Grabbed the Bolt Cutters to break into the Maintenance Tunnels.',
      'Three auxiliary circuit breakers down there feed the South Exit shutter.',
      'Even if the signal is a trap, the street outside is our only way out.',
    ].join('\n'),
  },
];

export const BLOOD_DECALS: readonly BloodDecalSpec[] = [
  { zoneId: 'z1_ward', x: 5.4, y: 0.015, z: 11.4, rotX: -Math.PI / 2, rotY: 0, rotZ: 0.5, scale: 1.6 },
  { zoneId: 'z1_ward', x: 18.8, y: 1.45, z: 10.03, rotX: 0, rotY: 0, rotZ: 0.15, scale: 1.15 },
  { zoneId: 'z2_er', x: 22.4, y: 0.015, z: 26.2, rotX: -Math.PI / 2, rotY: 0, rotZ: 0.9, scale: 1.8 },
  { zoneId: 'z2_er', x: 9.8, y: 0.015, z: 27.6, rotX: -Math.PI / 2, rotY: 0, rotZ: -0.4, scale: 1.5 },
  { zoneId: 'z3_morgue', x: 14.0, y: 0.015, z: 44.6, rotX: -Math.PI / 2, rotY: 0, rotZ: 1.2, scale: 1.9 },
  { zoneId: 'z3_morgue', x: 4.2, y: 0.015, z: 40.4, rotX: -Math.PI / 2, rotY: 0, rotZ: 0.3, scale: 1.4 },
  { zoneId: 'z4_tunnels', x: 14.0, y: 0.015, z: 57.6, rotX: -Math.PI / 2, rotY: 0, rotZ: -0.8, scale: 1.6 },
  { zoneId: 'z5_exit', x: 14.0, y: 0.015, z: 66.2, rotX: -Math.PI / 2, rotY: 0, rotZ: 0.2, scale: 2.0 },
];

export function getFloorSurfaceAt(x: number, z: number): 'tile' | 'puddle' | 'metal' | 'concrete' {
  // Zone 4 Maintenance Tunnels: grated metal walkways everywhere!
  if (z >= 48.0 && z < 60.0) return 'metal';
  // Zone 5 Exit Lobby: cold concrete
  if (z >= 60.0) return 'concrete';
  // Zone 3 Morgue wet puddles around autopsy tables
  if (z >= 36.0 && z < 48.0) {
    if (
      (x >= 12.0 && x <= 16.0 && z >= 40.0 && z <= 45.2) ||
      (x >= 2.2 && x <= 5.8 && z >= 40.0 && z <= 43.8) ||
      (x >= 22.0 && x <= 25.8 && z >= 40.0 && z <= 43.8)
    ) {
      return 'puddle';
    }
    return 'tile';
  }
  // Zone 1 puddles & Exam A duct metal
  if (
    (x >= 4.4 && x <= 7.4 && z >= 10.6 && z <= 12.8) ||
    (x >= 13.4 && x <= 17.2 && z >= 10.6 && z <= 12.8)
  ) {
    return 'puddle';
  }
  if (x >= 11.2 && x <= 14.8 && z >= 5.6 && z <= 7.6) return 'metal';
  return 'tile';
}
