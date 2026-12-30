import type { CharacterClassId } from "../classes/definitions.js";

export type WeaponId = "sword_shield" | "great_sword" | "iron_gauntlets" | "battle_axe";

export type AttackKind = "light" | "heavy";

export type Difficulty = "easy" | "medium" | "hard";

export type FighterActionState =
  | "IDLE"
  | "MOVE"
  | "DODGE"
  | "ATTACK_STARTUP"
  | "ATTACK_ACTIVE"
  | "ATTACK_RECOVERY"
  | "BLOCK"
  | "PARRY_WINDOW"
  | "HIT_STUN"
  | "GUARD_BROKEN"
  | "PARRY_STAGGER"
  | "KO"
  | "VICTORY";

export type MatchPhase =
  | "LOBBY"
  | "COUNTDOWN"
  | "ACTIVE"
  | "ROUND_END"
  | "MATCH_END";

export type PlayerSlot = 0 | 1;

export interface Vec2XZ {
  x: number;
  z: number;
}

/**
 * Device-independent input struct.
 * Both desktop keyboard/mouse and future mobile touch controls map into this.
 */
export interface PlayerInput {
  /** Monotonically increasing sequence number for client reconciliation. */
  seq: number;
  /** Movement vector X in [-1, 1] (right positive). */
  moveX: number;
  /** Movement vector Z in [-1, 1] (down/towards camera positive). */
  moveZ: number;
  /** Edge- or level-triggered light attack request. */
  attackLight: boolean;
  /** Edge- or level-triggered heavy attack request. */
  attackHeavy: boolean;
  /** Held block button. Pressing transitions through PARRY_WINDOW first. */
  blockHeld: boolean;
  /** Edge-triggered dodge request. */
  dodge: boolean;
  /** Edge-triggered class active skill request (E key). */
  skill?: boolean;
}

export interface FighterState {
  id: string;
  slot: PlayerSlot;
  weapon: WeaponId;
  classId: CharacterClassId;
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Facing yaw in radians (0 = +X, PI/2 = +Z). */
  facing: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  /** Remaining class skill cooldown (ms). */
  skillCooldownMs: number;
  /** Remaining active duration of the class skill (ms). */
  skillActiveMs: number;
  action: FighterActionState;
  /** Elapsed time inside the current action state (ms). */
  actionTimerMs: number;
  /** Total duration of the current timed state (ms), 0 for open-ended states. */
  actionDurationMs: number;
  /** Current attack kind if in ATTACK_* state. */
  activeAttack: AttackKind | null;
  /** Ensures a single attack swing can only hit its opponent once. */
  hasHitThisSwing: boolean;
  /** Remaining dodge cooldown (ms). */
  dodgeCooldownMs: number;
  /** Remaining delay before stamina begins regenerating (ms). */
  staminaRegenDelayMs: number;
  /** Remaining parry cooldown to prevent spam-holding/tapping cheese (ms). */
  parryCooldownMs: number;
  /** Whether block button was held on the previous tick (for rising-edge parry). */
  prevBlockHeld: boolean;
  /** Direction vector locked at dodge start. */
  dodgeDirX: number;
  dodgeDirZ: number;
  /** Last input sequence processed by the simulation. */
  lastProcessedInputSeq: number;
  /** Rounds won in the current Best-of-3 match. */
  roundsWon: number;
  /** Deterministic 100ms input buffer for responsive combat chains. */
  bufferedAction?: "light" | "heavy" | "dodge" | "block" | null;
  /** Remaining lifetime (ms) of the buffered action. */
  bufferedActionTimerMs?: number;
}

export type CombatEventType =
  | "ATTACK_START"
  | "HIT"
  | "BLOCKED"
  | "PARRY"
  | "GUARD_BREAK"
  | "DODGE"
  | "KO";

export interface CombatEvent {
  eventId: number;
  tick: number;
  type: CombatEventType;
  actorId: string;
  targetId: string | null;
  attackKind?: AttackKind;
  damage?: number;
  staminaDelta?: number;
  x: number;
  z: number;
}

export interface MatchState {
  phase: MatchPhase;
  tick: number;
  roundNumber: number;
  /** Remaining time for COUNTDOWN, ACTIVE, or ROUND_END (ms). */
  phaseTimerMs: number;
  fighters: [FighterState, FighterState];
  /** Winner player ID for the most recent round (null on draw). */
  lastRoundWinnerId: string | null;
  /** Reason the most recent round ended. */
  lastRoundReason: "KO" | "TIMEOUT" | "DRAW" | "FORFEIT" | null;
  /** Winner player ID for the entire match. */
  matchWinnerId: string | null;
  /** Monotonic combat event counter. */
  nextEventId: number;
  /** Ready flags for between-round or rematch progression. */
  betweenRoundReady: [boolean, boolean];
}

export interface RoomPlayerInfo {
  id: string;
  slot: PlayerSlot;
  weapon: WeaponId;
  classId?: CharacterClassId;
  ready: boolean;
  connected: boolean;
  roundsWon: number;
}

export interface RoomStateSnapshot {
  roomCode: string;
  phase: MatchPhase;
  roundNumber: number;
  players: RoomPlayerInfo[];
  hostId: string;
  spectatorCount: number;
}

export function createNeutralInput(seq = 0): PlayerInput {
  return {
    seq,
    moveX: 0,
    moveZ: 0,
    attackLight: false,
    attackHeavy: false,
    blockHeld: false,
    dodge: false,
    skill: false,
  };
}
