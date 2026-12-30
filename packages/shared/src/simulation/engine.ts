import {
  BASE_MOVE_SPEED,
  BLOCK_MOVE_MULTIPLIER,
  BLOCK_STAMINA_REGEN_MULTIPLIER,
  COUNTDOWN_DURATION_MS,
  DODGE_COOLDOWN_MS,
  DODGE_DURATION_MS,
  DODGE_IFRAME_MS,
  DODGE_SPEED,
  DODGE_STAMINA_COST,
  GUARD_BREAK_STUN_MS,
  PARRY_REWARD_STAMINA,
  PARRY_STAMINA_COST,
  PARRY_WINDOW_MS,
  PHANTOM_STEP_SPEED_MULTIPLIER,
  ROUNDS_TO_WIN,
  ROUND_DURATION_MS,
  ROUND_END_DURATION_MS,
  SPAWN_DISTANCE,
  STAMINA_REGEN_DELAY_MS,
  STAMINA_REGEN_PER_SEC,
} from "../constants/arena.js";
import { getCharacterClass } from "../classes/definitions.js";
import type { CharacterClassId } from "../classes/definitions.js";
import {
  angleBetween,
  clamp,
  clampToArena,
  clampVectorLength,
  isInHitArc,
  separateFighters,
} from "../math/geometry.js";
import type {
  AttackKind,
  CombatEvent,
  CombatEventType,
  FighterState,
  MatchState,
  PlayerInput,
  PlayerSlot,
  WeaponId,
} from "../types/game.js";
import { createNeutralInput } from "../types/game.js";
import { getWeaponDefinition } from "../weapons/definitions.js";
import { getEffectiveWeaponHandling } from "../weapons/handling.js";

const PARRY_RETRY_COOLDOWN_MS = 280;
const FRICTION_PER_SEC = 12;

export function createFighter(
  id: string,
  slot: PlayerSlot,
  weapon: WeaponId,
  roundsWon = 0,
  classId: CharacterClassId = "vanguard",
): FighterState {
  const cls = getCharacterClass(classId);
  const x = slot === 0 ? -SPAWN_DISTANCE : SPAWN_DISTANCE;
  const facing = slot === 0 ? 0 : Math.PI;
  return {
    id,
    slot,
    weapon,
    classId: cls.id,
    x,
    z: 0,
    vx: 0,
    vz: 0,
    facing,
    hp: cls.maxHp,
    maxHp: cls.maxHp,
    stamina: cls.maxStamina,
    maxStamina: cls.maxStamina,
    skillCooldownMs: 0,
    skillActiveMs: 0,
    action: "IDLE",
    actionTimerMs: 0,
    actionDurationMs: 0,
    activeAttack: null,
    hasHitThisSwing: false,
    dodgeCooldownMs: 0,
    staminaRegenDelayMs: 0,
    parryCooldownMs: 0,
    prevBlockHeld: false,
    dodgeDirX: 0,
    dodgeDirZ: 0,
    lastProcessedInputSeq: 0,
    roundsWon,
  };
}

export function createMatchState(
  p0Id: string,
  p0Weapon: WeaponId,
  p1Id: string,
  p1Weapon: WeaponId,
  p0Class: CharacterClassId = "vanguard",
  p1Class: CharacterClassId = "vanguard",
): MatchState {
  return {
    phase: "LOBBY",
    tick: 0,
    roundNumber: 1,
    phaseTimerMs: 0,
    fighters: [
      createFighter(p0Id, 0, p0Weapon, 0, p0Class),
      createFighter(p1Id, 1, p1Weapon, 0, p1Class),
    ],
    lastRoundWinnerId: null,
    lastRoundReason: null,
    matchWinnerId: null,
    nextEventId: 1,
    betweenRoundReady: [false, false],
  };
}

export function cloneMatchState(state: MatchState): MatchState {
  return {
    ...state,
    fighters: [{ ...state.fighters[0] }, { ...state.fighters[1] }],
    betweenRoundReady: [state.betweenRoundReady[0], state.betweenRoundReady[1]],
  };
}

export function resetForNextRound(
  state: MatchState,
  roundNumber: number,
  resetScores = false,
): MatchState {
  const f0 = state.fighters[0];
  const f1 = state.fighters[1];
  return {
    ...state,
    phase: "COUNTDOWN",
    roundNumber,
    phaseTimerMs: COUNTDOWN_DURATION_MS,
    fighters: [
      createFighter(f0.id, 0, f0.weapon, resetScores ? 0 : f0.roundsWon, f0.classId),
      createFighter(f1.id, 1, f1.weapon, resetScores ? 0 : f1.roundsWon, f1.classId),
    ],
    lastRoundWinnerId: null,
    lastRoundReason: null,
    matchWinnerId: resetScores ? null : state.matchWinnerId,
    betweenRoundReady: [false, false],
  };
}

export function startMatch(state: MatchState): MatchState {
  return resetForNextRound(state, 1, true);
}

export function applyWeaponSwap(
  state: MatchState,
  playerId: string,
  weapon: WeaponId,
  classId?: CharacterClassId,
): MatchState {
  const next = cloneMatchState(state);
  if (next.phase !== "LOBBY" && next.phase !== "ROUND_END" && next.phase !== "MATCH_END") {
    return next;
  }
  const target = next.fighters.find((f) => f.id === playerId);
  if (target) {
    target.weapon = weapon;
    if (classId) {
      const cls = getCharacterClass(classId);
      target.classId = cls.id;
      target.maxHp = cls.maxHp;
      target.hp = cls.maxHp;
      target.maxStamina = cls.maxStamina;
      target.stamina = cls.maxStamina;
    }
  }
  return next;
}

export interface StepMatchResult {
  nextState: MatchState;
  events: CombatEvent[];
}

function pushEvent(
  state: MatchState,
  events: CombatEvent[],
  type: CombatEventType,
  actor: FighterState,
  target: FighterState | null,
  extra?: Pick<CombatEvent, "attackKind" | "damage" | "staminaDelta">,
): void {
  events.push({
    eventId: state.nextEventId++,
    tick: state.tick,
    type,
    actorId: actor.id,
    targetId: target ? target.id : null,
    ...(extra ?? {}),
    x: actor.x,
    z: actor.z,
  });
}

function canStartAction(f: FighterState): boolean {
  return f.action === "IDLE" || f.action === "MOVE" || f.action === "BLOCK";
}

function spendStamina(f: FighterState, cost: number): void {
  f.stamina = clamp(f.stamina - cost, 0, f.maxStamina);
  f.staminaRegenDelayMs = STAMINA_REGEN_DELAY_MS;
}

function startAttack(
  state: MatchState,
  events: CombatEvent[],
  f: FighterState,
  opponent: FighterState,
  kind: AttackKind,
): void {
  const spec = getWeaponDefinition(f.weapon).attacks[kind];
  const handling = getEffectiveWeaponHandling(f.classId, f.weapon);
  const staminaCost = Math.round(spec.staminaCost * handling.staminaCostMult);
  if (f.stamina < staminaCost) {
    return;
  }
  spendStamina(f, staminaCost);
  f.action = "ATTACK_STARTUP";
  f.actionTimerMs = 0;
  f.actionDurationMs = Math.round(spec.startupMs * handling.startupMult);
  f.activeAttack = kind;
  f.hasHitThisSwing = false;
  f.facing = angleBetween(f.x, f.z, opponent.x, opponent.z);
  f.vx *= 0.25;
  f.vz *= 0.25;

  pushEvent(state, events, "ATTACK_START", f, opponent, {
    attackKind: kind,
    staminaDelta: -staminaCost,
  });
}

function startDodge(
  state: MatchState,
  events: CombatEvent[],
  f: FighterState,
  input: PlayerInput,
  opponent: FighterState,
): void {
  const weaponDef = getWeaponDefinition(f.weapon);
  const classDef = getCharacterClass(f.classId);
  if (f.dodgeCooldownMs > 0 || f.stamina < DODGE_STAMINA_COST) {
    return;
  }
  spendStamina(f, DODGE_STAMINA_COST);
  f.dodgeCooldownMs = DODGE_COOLDOWN_MS * weaponDef.dodgeCooldownMultiplier * classDef.dodgeCooldownMult;

  const move = clampVectorLength(input.moveX, input.moveZ, 1);
  if (Math.hypot(move.x, move.z) > 0.1) {
    f.dodgeDirX = move.x;
    f.dodgeDirZ = move.z;
  } else {
    // Default backstep away from opponent when no movement direction is held.
    const dx = f.x - opponent.x;
    const dz = f.z - opponent.z;
    const len = Math.hypot(dx, dz) || 1;
    f.dodgeDirX = dx / len;
    f.dodgeDirZ = dz / len;
  }

  f.action = "DODGE";
  f.actionTimerMs = 0;
  f.actionDurationMs = DODGE_DURATION_MS;
  f.activeAttack = null;
  f.hasHitThisSwing = false;

  pushEvent(state, events, "DODGE", f, null, {
    staminaDelta: -DODGE_STAMINA_COST,
  });
}

function enterRoundEnd(
  state: MatchState,
  winner: FighterState | null,
  reason: "KO" | "TIMEOUT" | "DRAW" | "FORFEIT",
): void {
  if (winner) {
    winner.roundsWon += 1;
    winner.action = "VICTORY";
    winner.actionTimerMs = 0;
    winner.actionDurationMs = 0;
    const loser = state.fighters[winner.slot === 0 ? 1 : 0];
    if (reason === "KO") {
      loser.action = "KO";
    }
  }

  state.lastRoundWinnerId = winner ? winner.id : null;
  state.lastRoundReason = reason;
  state.betweenRoundReady = [false, false];

  if (winner && winner.roundsWon >= ROUNDS_TO_WIN) {
    state.phase = "MATCH_END";
    state.matchWinnerId = winner.id;
    state.phaseTimerMs = 0;
  } else {
    state.phase = "ROUND_END";
    state.phaseTimerMs = ROUND_END_DURATION_MS;
  }
}

function updateFighterState(
  state: MatchState,
  events: CombatEvent[],
  f: FighterState,
  opponent: FighterState,
  input: PlayerInput,
  dtMs: number,
): void {
  const dtSec = dtMs / 1000;
  const weaponDef = getWeaponDefinition(f.weapon);

  // Tick cooldowns & regen delay
  f.dodgeCooldownMs = Math.max(0, f.dodgeCooldownMs - dtMs);
  f.parryCooldownMs = Math.max(0, f.parryCooldownMs - dtMs);
  f.skillCooldownMs = Math.max(0, f.skillCooldownMs - dtMs);
  f.skillActiveMs = Math.max(0, f.skillActiveMs - dtMs);
  f.staminaRegenDelayMs = Math.max(0, f.staminaRegenDelayMs - dtMs);
  f.lastProcessedInputSeq = Math.max(f.lastProcessedInputSeq, input.seq);

  // Server-authoritative class skill activation (E key)
  if (input.skill && f.skillCooldownMs <= 0 && canStartAction(f)) {
    const classDef = getCharacterClass(f.classId);
    f.skillCooldownMs = classDef.skillCooldownMs;
    f.skillActiveMs = classDef.skillDurationMs;
    if (classDef.skillId === "phantom_step") {
      // High-speed forward/move-direction blink dash with i-frames
      const move = clampVectorLength(input.moveX, input.moveZ, 1);
      if (Math.hypot(move.x, move.z) > 0.1) {
        f.dodgeDirX = move.x;
        f.dodgeDirZ = move.z;
      } else {
        f.dodgeDirX = Math.cos(f.facing);
        f.dodgeDirZ = Math.sin(f.facing);
      }
      f.action = "DODGE";
      f.actionTimerMs = 0;
      f.actionDurationMs = classDef.skillDurationMs;
      f.vx = f.dodgeDirX * DODGE_SPEED * PHANTOM_STEP_SPEED_MULTIPLIER;
      f.vz = f.dodgeDirZ * DODGE_SPEED * PHANTOM_STEP_SPEED_MULTIPLIER;
      pushEvent(state, events, "DODGE", f, null);
    }
  }

  // Stamina regeneration when allowed
  if (
    f.staminaRegenDelayMs <= 0 &&
    f.action !== "ATTACK_STARTUP" &&
    f.action !== "ATTACK_ACTIVE" &&
    f.action !== "DODGE" &&
    f.action !== "GUARD_BROKEN" &&
    f.action !== "KO"
  ) {
    const rate =
      f.action === "BLOCK" || f.action === "PARRY_WINDOW"
        ? STAMINA_REGEN_PER_SEC * BLOCK_STAMINA_REGEN_MULTIPLIER
        : STAMINA_REGEN_PER_SEC;
    f.stamina = clamp(f.stamina + rate * dtSec, 0, f.maxStamina);
  }

  const blockRisingEdge = input.blockHeld && !f.prevBlockHeld;
  f.prevBlockHeld = input.blockHeld;

  // Advance timed action states
  switch (f.action) {
    case "ATTACK_STARTUP": {
      f.actionTimerMs += dtMs;
      if (f.actionTimerMs >= f.actionDurationMs) {
        const spec = weaponDef.attacks[f.activeAttack ?? "light"];
        f.action = "ATTACK_ACTIVE";
        f.actionTimerMs -= f.actionDurationMs;
        f.actionDurationMs = spec.activeMs;
      }
      break;
    }
    case "ATTACK_ACTIVE": {
      f.actionTimerMs += dtMs;
      if (f.actionTimerMs >= f.actionDurationMs) {
        const spec = weaponDef.attacks[f.activeAttack ?? "light"];
        const handling = getEffectiveWeaponHandling(f.classId, f.weapon);
        f.action = "ATTACK_RECOVERY";
        f.actionTimerMs -= f.actionDurationMs;
        f.actionDurationMs = Math.round(spec.recoveryMs * handling.recoveryMult);
      }
      break;
    }
    case "ATTACK_RECOVERY": {
      f.actionTimerMs += dtMs;
      if (f.actionTimerMs >= f.actionDurationMs) {
        f.action = "IDLE";
        f.actionTimerMs = 0;
        f.actionDurationMs = 0;
        f.activeAttack = null;
        f.hasHitThisSwing = false;
      }
      break;
    }
    case "DODGE": {
      f.actionTimerMs += dtMs;
      const dash = f.classId === "duelist" && f.skillActiveMs > 0 ? PHANTOM_STEP_SPEED_MULTIPLIER : 1;
      f.vx = f.dodgeDirX * DODGE_SPEED * dash;
      f.vz = f.dodgeDirZ * DODGE_SPEED * dash;
      if (f.actionTimerMs >= f.actionDurationMs) {
        f.action = "IDLE";
        f.actionTimerMs = 0;
        f.actionDurationMs = 0;
        f.vx *= 0.2;
        f.vz *= 0.2;
      }
      break;
    }
    case "PARRY_WINDOW": {
      f.actionTimerMs += dtMs;
      if (f.actionTimerMs >= f.actionDurationMs) {
        if (input.blockHeld) {
          f.action = "BLOCK";
          f.actionTimerMs = 0;
          f.actionDurationMs = 0;
        } else {
          f.action = "IDLE";
          f.actionTimerMs = 0;
          f.actionDurationMs = 0;
        }
      }
      break;
    }
    case "HIT_STUN":
    case "GUARD_BROKEN":
    case "PARRY_STAGGER": {
      f.actionTimerMs += dtMs;
      if (f.actionTimerMs >= f.actionDurationMs) {
        f.action = "IDLE";
        f.actionTimerMs = 0;
        f.actionDurationMs = 0;
        f.activeAttack = null;
        f.hasHitThisSwing = false;
      }
      break;
    }
    default:
      break;
  }

  // Tick 100ms deterministic input buffer
  if (f.action === "KO" || f.action === "VICTORY") {
    f.bufferedAction = null;
    f.bufferedActionTimerMs = 0;
  } else if ((f.bufferedActionTimerMs ?? 0) > 0) {
    f.bufferedActionTimerMs = Math.max(0, (f.bufferedActionTimerMs ?? 0) - dtMs);
    if (f.bufferedActionTimerMs <= 0) {
      f.bufferedAction = null;
    }
  }

  // Capture pressed inputs while locked in recovery/startup/stun into the 100ms buffer
  if (!canStartAction(f) && f.action !== "KO" && f.action !== "VICTORY") {
    if (input.dodge) {
      f.bufferedAction = "dodge";
      f.bufferedActionTimerMs = 100;
    } else if (input.attackHeavy) {
      f.bufferedAction = "heavy";
      f.bufferedActionTimerMs = 100;
    } else if (input.attackLight) {
      f.bufferedAction = "light";
      f.bufferedActionTimerMs = 100;
    } else if (blockRisingEdge) {
      f.bufferedAction = "block";
      f.bufferedActionTimerMs = 100;
    }
  }

  // Handle player intent when free to act (consuming buffered action if present)
  if (canStartAction(f)) {
    const wantDodge = input.dodge || f.bufferedAction === "dodge";
    const wantHeavy = input.attackHeavy || f.bufferedAction === "heavy";
    const wantLight = input.attackLight || f.bufferedAction === "light";
    const wantParry = blockRisingEdge || f.bufferedAction === "block";

    if (wantDodge) {
      f.bufferedAction = null;
      f.bufferedActionTimerMs = 0;
      startDodge(state, events, f, input, opponent);
    } else if (wantHeavy) {
      f.bufferedAction = null;
      f.bufferedActionTimerMs = 0;
      startAttack(state, events, f, opponent, "heavy");
    } else if (wantLight) {
      f.bufferedAction = null;
      f.bufferedActionTimerMs = 0;
      startAttack(state, events, f, opponent, "light");
    } else if (wantParry && f.parryCooldownMs <= 0 && f.stamina >= PARRY_STAMINA_COST) {
      f.bufferedAction = null;
      f.bufferedActionTimerMs = 0;
      spendStamina(f, PARRY_STAMINA_COST);
      f.action = "PARRY_WINDOW";
      f.actionTimerMs = 0;
      f.actionDurationMs = PARRY_WINDOW_MS;
      f.parryCooldownMs = PARRY_WINDOW_MS + PARRY_RETRY_COOLDOWN_MS;
    } else if (input.blockHeld) {
      f.action = "BLOCK";
      f.actionTimerMs = 0;
      f.actionDurationMs = 0;
    } else {
      f.action = "IDLE";
    }
  }

  // Soft auto-orientation toward opponent when not dodging or KO'd
  if (f.action !== "DODGE" && f.action !== "KO" && f.action !== "GUARD_BROKEN") {
    f.facing = angleBetween(f.x, f.z, opponent.x, opponent.z);
  }

  // Movement velocity application
  if (f.action === "IDLE" || f.action === "MOVE" || f.action === "BLOCK" || f.action === "PARRY_WINDOW") {
    const move = clampVectorLength(input.moveX, input.moveZ, 1);
    const classDef = getCharacterClass(f.classId);
    const handling = getEffectiveWeaponHandling(f.classId, f.weapon);
    const speedMult =
      weaponDef.moveSpeedMultiplier *
      classDef.speedMult *
      handling.moveSpeedMult *
      (f.action === "BLOCK" || f.action === "PARRY_WINDOW" ? BLOCK_MOVE_MULTIPLIER : 1);
    const speed = BASE_MOVE_SPEED * speedMult;
    f.vx = move.x * speed;
    f.vz = move.z * speed;
    if ((f.action === "IDLE" || f.action === "MOVE") && Math.hypot(move.x, move.z) > 0.05) {
      f.action = "MOVE";
    } else if (f.action === "MOVE" && Math.hypot(move.x, move.z) <= 0.05) {
      f.action = "IDLE";
    }
  } else if (f.action !== "DODGE") {
    // Apply friction to knockback / attack drift
    const damp = Math.max(0, 1 - FRICTION_PER_SEC * dtSec);
    f.vx *= damp;
    f.vz *= damp;
  }

  // Integrate position and clamp to arena circle
  const clamped = clampToArena(f.x + f.vx * dtSec, f.z + f.vz * dtSec);
  f.x = clamped.x;
  f.z = clamped.z;
}

function resolveAttackHit(
  state: MatchState,
  events: CombatEvent[],
  attacker: FighterState,
  defender: FighterState,
): void {
  if (attacker.action !== "ATTACK_ACTIVE" || attacker.hasHitThisSwing || !attacker.activeAttack) {
    return;
  }
  if (defender.action === "KO") {
    return;
  }

  const attackerWeapon = getWeaponDefinition(attacker.weapon);
  const defenderWeapon = getWeaponDefinition(defender.weapon);
  const spec = attackerWeapon.attacks[attacker.activeAttack];

  if (!isInHitArc(attacker, defender, spec.range, spec.arcDegrees)) {
    return;
  }

  const attackerClass = getCharacterClass(attacker.classId);
  const defenderClass = getCharacterClass(defender.classId);

  // 1. Dodge i-frames (including Duelist Phantom Step) avoid damage completely.
  if (defender.action === "DODGE" && (defender.actionTimerMs <= DODGE_IFRAME_MS || (defender.classId === "duelist" && defender.skillActiveMs > 0))) {
    return;
  }

  // Mark swing as resolved so it can never hit twice.
  attacker.hasHitThisSwing = true;

  const dirX = Math.cos(attacker.facing);
  const dirZ = Math.sin(attacker.facing);

  // 1b. Vanguard Iron Counter active stance -> 0 dmg, +25 stamina, 900ms PARRY_STAGGER on attacker
  if (defender.classId === "vanguard" && defender.skillActiveMs > 0) {
    defender.skillActiveMs = 0;
    defender.stamina = clamp(defender.stamina + 25, 0, defender.maxStamina);
    attacker.action = "PARRY_STAGGER";
    attacker.actionTimerMs = 0;
    attacker.actionDurationMs = 900;
    const parried = attacker.activeAttack;
    attacker.activeAttack = null;
    attacker.vx = -dirX * 3.4;
    attacker.vz = -dirZ * 3.4;
    pushEvent(state, events, "PARRY", defender, attacker, {
      attackKind: parried,
      staminaDelta: 25,
    });
    return;
  }

  // 2. Parry Window -> negates damage, staggers attacker, rewards defender stamina.
  if (defender.action === "PARRY_WINDOW") {
    attacker.action = "PARRY_STAGGER";
    attacker.actionTimerMs = 0;
    attacker.actionDurationMs = attackerWeapon.parryStaggerMs;
    attacker.activeAttack = null;
    attacker.vx = -dirX * 3.2;
    attacker.vz = -dirZ * 3.2;

    defender.stamina = clamp(defender.stamina + PARRY_REWARD_STAMINA, 0, defender.maxStamina);
    defender.action = "IDLE";
    defender.actionTimerMs = 0;
    defender.actionDurationMs = 0;

    pushEvent(state, events, "PARRY", defender, attacker, {
      attackKind: spec === attackerWeapon.attacks.heavy ? "heavy" : "light",
      staminaDelta: PARRY_REWARD_STAMINA,
    });
    return;
  }

  // 3. Block -> chip damage + guard stamina drain -> possible GUARD_BREAK.
  if (defender.action === "BLOCK") {
    defender.stamina = clamp(defender.stamina - spec.guardDamage, 0, defender.maxStamina);
    defender.staminaRegenDelayMs = STAMINA_REGEN_DELAY_MS;
    const chip = Math.max(1, Math.round(spec.chipDamage * (1 - defenderWeapon.blockReduction * 0.35)));
    defender.hp = clamp(defender.hp - chip, 0, defender.maxHp);
    defender.vx = dirX * spec.knockback * 0.45;
    defender.vz = dirZ * spec.knockback * 0.45;

    if (defender.stamina <= 0) {
      defender.action = "GUARD_BROKEN";
      defender.actionTimerMs = 0;
      defender.actionDurationMs = GUARD_BREAK_STUN_MS;
      defender.activeAttack = null;
      pushEvent(state, events, "GUARD_BREAK", attacker, defender, {
        attackKind: attacker.activeAttack,
        damage: chip,
        staminaDelta: -spec.guardDamage,
      });
    } else {
      pushEvent(state, events, "BLOCKED", attacker, defender, {
        attackKind: attacker.activeAttack,
        damage: chip,
        staminaDelta: -spec.guardDamage,
      });
    }

    if (defender.hp <= 0) {
      defender.action = "KO";
      pushEvent(state, events, "KO", attacker, defender);
    }
    return;
  }

  // 4. Clean unblocked HIT (with class damage dealt/taken multipliers + Juggernaut Unstoppable).
  const attackerHandling = getEffectiveWeaponHandling(attacker.classId, attacker.weapon);
  const scaledDamage = Math.max(1, Math.round(spec.damage * attackerClass.dmgDealtMult * defenderClass.dmgTakenMult));
  const kbMult =
    attackerHandling.knockbackMult *
    (attacker.classId === "juggernaut" && attacker.skillActiveMs > 0 ? 1.15 : 1.0);
  defender.hp = clamp(defender.hp - scaledDamage, 0, defender.maxHp);
  defender.vx = dirX * spec.knockback * kbMult;
  defender.vz = dirZ * spec.knockback * kbMult;
  const ignoreLightStun =
    defender.classId === "juggernaut" &&
    defender.skillActiveMs > 0 &&
    attacker.activeAttack === "light";
  if (!ignoreLightStun) {
    defender.action = "HIT_STUN";
    defender.actionTimerMs = 0;
    defender.actionDurationMs = spec.hitStunMs;
    defender.activeAttack = null;
    defender.hasHitThisSwing = false;
  }

  pushEvent(state, events, "HIT", attacker, defender, {
    attackKind: attacker.activeAttack ?? undefined,
    damage: scaledDamage,
  });

  if (defender.hp <= 0) {
    defender.action = "KO";
    pushEvent(state, events, "KO", attacker, defender);
  }
}

/** Both swings are judged as they stood before either landed, so slot order gives no advantage. */
function resolveTrade(state: MatchState, events: CombatEvent[], f0: FighterState, f1: FighterState): void {
  const { action, activeAttack, hasHitThisSwing } = f1;
  resolveAttackHit(state, events, f0, f1);
  const interrupted = action === "ATTACK_ACTIVE" && (f1.action === "HIT_STUN" || f1.action === "KO");
  if (!interrupted) {
    resolveAttackHit(state, events, f1, f0);
    return;
  }
  const stun = { action: f1.action, actionTimerMs: f1.actionTimerMs, actionDurationMs: f1.actionDurationMs };
  Object.assign(f1, { action, activeAttack, hasHitThisSwing });
  resolveAttackHit(state, events, f1, f0);
  Object.assign(f1, stun, { activeAttack: null, hasHitThisSwing: false });
}

/**
 * Pure deterministic simulation step shared identically between local Practice-vs-Bot
 * and the 30 Hz authoritative WebSocket server.
 */
export function stepMatch(
  state: MatchState,
  inputsByPlayerId: Record<string, PlayerInput | undefined>,
  dtMs: number,
): StepMatchResult {
  const next = cloneMatchState(state);
  const events: CombatEvent[] = [];
  next.tick += 1;

  if (next.phase === "LOBBY" || next.phase === "MATCH_END") {
    return { nextState: next, events };
  }

  if (next.phase === "COUNTDOWN") {
    next.phaseTimerMs -= dtMs;
    if (next.phaseTimerMs <= 0) {
      next.phase = "ACTIVE";
      next.phaseTimerMs = ROUND_DURATION_MS;
    }
    return { nextState: next, events };
  }

  if (next.phase === "ROUND_END") {
    next.phaseTimerMs -= dtMs;
    if (next.phaseTimerMs <= 0) {
      return {
        nextState: resetForNextRound(next, next.roundNumber + 1, false),
        events,
      };
    }
    return { nextState: next, events };
  }

  // ACTIVE phase
  const f0 = next.fighters[0];
  const f1 = next.fighters[1];
  const i0 = inputsByPlayerId[f0.id] ?? createNeutralInput(f0.lastProcessedInputSeq);
  const i1 = inputsByPlayerId[f1.id] ?? createNeutralInput(f1.lastProcessedInputSeq);

  updateFighterState(next, events, f0, f1, i0, dtMs);
  updateFighterState(next, events, f1, f0, i1, dtMs);

  separateFighters(f0, f1);

  resolveTrade(next, events, f0, f1);

  // Check KO win condition
  if (f0.hp <= 0 && f1.hp <= 0) {
    enterRoundEnd(next, null, "DRAW");
    return { nextState: next, events };
  }
  if (f0.hp <= 0) {
    enterRoundEnd(next, f1, "KO");
    return { nextState: next, events };
  }
  if (f1.hp <= 0) {
    enterRoundEnd(next, f0, "KO");
    return { nextState: next, events };
  }

  // Check round timer timeout
  next.phaseTimerMs = Math.max(0, next.phaseTimerMs - dtMs);
  if (next.phaseTimerMs <= 0) {
    if (f0.hp > f1.hp) {
      enterRoundEnd(next, f0, "TIMEOUT");
    } else if (f1.hp > f0.hp) {
      enterRoundEnd(next, f1, "TIMEOUT");
    } else {
      enterRoundEnd(next, null, "DRAW");
    }
  }

  return { nextState: next, events };
}
