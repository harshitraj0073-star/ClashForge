import { getCharacterClass } from "../classes/definitions.js";
import { distanceXZ } from "../math/geometry.js";
import type {
  Difficulty,
  FighterActionState,
  MatchState,
  PlayerInput,
} from "../types/game.js";
import { createNeutralInput } from "../types/game.js";
import { getWeaponDefinition } from "../weapons/definitions.js";

export type BotState =
  | "IDLE"
  | "APPROACH"
  | "ATTACK"
  | "DEFEND"
  | "COUNTER"
  | "RETREAT"
  | "DODGE";

interface DifficultyTuning {
  reactionDelayMs: number;
  parryChance: number;
  blockChance: number;
  dodgeChance: number;
  heavyChance: number;
  aggression: number;
  decisionCooldownMs: number;
  skillChance: number;
}

const DIFFICULTY_TUNING: Record<Difficulty, DifficultyTuning> = {
  easy: {
    reactionDelayMs: 360,
    parryChance: 0.08,
    blockChance: 0.25,
    dodgeChance: 0.14,
    heavyChance: 0.2,
    aggression: 0.38,
    decisionCooldownMs: 420,
    skillChance: 0.12,
  },
  medium: {
    reactionDelayMs: 220,
    parryChance: 0.26,
    blockChance: 0.45,
    dodgeChance: 0.28,
    heavyChance: 0.32,
    aggression: 0.58,
    decisionCooldownMs: 270,
    skillChance: 0.35,
  },
  hard: {
    reactionDelayMs: 140,
    parryChance: 0.48,
    blockChance: 0.58,
    dodgeChance: 0.42,
    heavyChance: 0.38,
    aggression: 0.72,
    decisionCooldownMs: 170,
    skillChance: 0.65,
  },
};

interface ObservedSnapshot {
  timeMs: number;
  opponentAction: FighterActionState;
  opponentX: number;
  opponentZ: number;
}

/**
 * Deterministic local AI state-machine opponent with realistic reaction delays.
 * Zero LLM calls and zero instant input-reading cheating.
 */
export class AiPracticeBot {
  public state: BotState = "IDLE";
  private difficulty: Difficulty;
  private elapsedMs = 0;
  private stateTimerMs = 0;
  private nextDecisionMs = 0;
  private seq = 0;
  private rngState = 133791;
  private strafeSign = 1;
  private history: ObservedSnapshot[] = [];

  constructor(difficulty: Difficulty = "medium", seed = 133791) {
    this.difficulty = difficulty;
    this.rngState = seed >>> 0;
  }

  public setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
  }

  public reset(): void {
    this.state = "IDLE";
    this.elapsedMs = 0;
    this.stateTimerMs = 0;
    this.nextDecisionMs = 0;
    this.history = [];
    this.strafeSign = this.nextRandom() > 0.5 ? 1 : -1;
  }

  private nextRandom(): number {
    // Deterministic Mulberry32 step.
    this.rngState = (this.rngState + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.rngState ^ (this.rngState >>> 15), 1 | this.rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private getDelayedObservation(delayMs: number): ObservedSnapshot | null {
    const targetTime = this.elapsedMs - delayMs;
    for (let i = this.history.length - 1; i >= 0; i--) {
      const snap = this.history[i];
      if (snap && snap.timeMs <= targetTime) {
        return snap;
      }
    }
    return null;
  }

  public computeInput(match: MatchState, botId: string, dtMs: number): PlayerInput {
    this.seq += 1;
    if (match.phase !== "ACTIVE") {
      return createNeutralInput(this.seq);
    }

    const bot = match.fighters.find((f) => f.id === botId);
    const opp = match.fighters.find((f) => f.id !== botId);
    if (!bot || !opp) {
      return createNeutralInput(this.seq);
    }

    const tuning = DIFFICULTY_TUNING[this.difficulty];
    this.elapsedMs += dtMs;
    this.stateTimerMs += dtMs;

    this.history.push({
      timeMs: this.elapsedMs,
      opponentAction: opp.action,
      opponentX: opp.x,
      opponentZ: opp.z,
    });
    if (this.history.length > 60) {
      this.history.shift();
    }

    const observed = this.getDelayedObservation(tuning.reactionDelayMs);
    const obsX = observed?.opponentX ?? opp.x;
    const obsZ = observed?.opponentZ ?? opp.z;
    const obsAction = observed?.opponentAction ?? "IDLE";

    const dx = obsX - bot.x;
    const dz = obsZ - bot.z;
    const dist = distanceXZ(bot.x, bot.z, obsX, obsZ);
    const nx = dist > 0.01 ? dx / dist : 1;
    const nz = dist > 0.01 ? dz / dist : 0;

    const weaponDef = getWeaponDefinition(bot.weapon);
    const lightRange = weaponDef.attacks.light.range;
    const oppLightRange = getWeaponDefinition(opp.weapon).attacks.light.range;
    const input = createNeutralInput(this.seq);

    // Opportunistic class [E] skill usage when off cooldown and eligible.
    const canCastSkill =
      bot.skillCooldownMs <= 0 &&
      (bot.action === "IDLE" || bot.action === "MOVE" || bot.action === "BLOCK");
    if (canCastSkill) {
      const skillId = getCharacterClass(bot.classId).skillId;
      const incomingStartup = obsAction === "ATTACK_STARTUP";
      let wantsSkill = false;
      if (skillId === "phantom_step") {
        wantsSkill =
          (incomingStartup && dist <= oppLightRange + 1.2) ||
          (dist >= 2.8 && dist <= 4.5);
      } else if (skillId === "iron_counter") {
        wantsSkill = incomingStartup && dist <= oppLightRange + 1.1;
      } else if (skillId === "unstoppable") {
        wantsSkill = dist >= 1.8 && dist <= 2.8 && bot.hp > bot.maxHp * 0.3;
      }
      if (wantsSkill && this.nextRandom() < tuning.skillChance) {
        input.skill = true;
      }
    }

    // Opportunistic counter if opponent is staggered/broken (only after reaction delay).
    const opponentVulnerable =
      obsAction === "PARRY_STAGGER" || obsAction === "GUARD_BROKEN";

    if (opponentVulnerable && dist <= lightRange + 0.6) {
      this.state = "COUNTER";
      this.stateTimerMs = 0;
    }

    // Reactive defense when observing opponent starting an attack.
    const opponentAttacking =
      obsAction === "ATTACK_STARTUP" || obsAction === "ATTACK_ACTIVE";

    if (
      this.elapsedMs >= this.nextDecisionMs &&
      !opponentVulnerable
    ) {
      this.nextDecisionMs =
        this.elapsedMs + tuning.decisionCooldownMs * (0.75 + this.nextRandom() * 0.5);

      if (opponentAttacking && dist <= lightRange + 1.2) {
        const roll = this.nextRandom();
        if (roll < tuning.dodgeChance && bot.dodgeCooldownMs <= 0 && bot.stamina >= 28) {
          this.state = "DODGE";
        } else if (roll < tuning.dodgeChance + tuning.parryChance + tuning.blockChance) {
          this.state = "DEFEND";
        } else {
          this.state = "RETREAT";
        }
        this.stateTimerMs = 0;
      } else if (bot.stamina < 24) {
        this.state = "RETREAT";
        this.stateTimerMs = 0;
      } else if (dist > lightRange + 0.45) {
        this.state = "APPROACH";
        this.stateTimerMs = 0;
      } else if (this.nextRandom() < tuning.aggression) {
        this.state = "ATTACK";
        this.stateTimerMs = 0;
      } else {
        this.state = this.nextRandom() < 0.5 ? "RETREAT" : "IDLE";
        this.strafeSign = this.nextRandom() < 0.5 ? -1 : 1;
        this.stateTimerMs = 0;
      }
    }

    switch (this.state) {
      case "APPROACH": {
        input.moveX = nx;
        input.moveZ = nz;
        break;
      }
      case "ATTACK": {
        if (dist > lightRange + 0.2) {
          input.moveX = nx;
          input.moveZ = nz;
        }
        if (this.stateTimerMs <= dtMs * 2) {
          if (this.nextRandom() < tuning.heavyChance && bot.stamina >= 35) {
            input.attackHeavy = true;
          } else {
            input.attackLight = true;
          }
        }
        break;
      }
      case "COUNTER": {
        if (dist > lightRange) {
          input.moveX = nx;
          input.moveZ = nz;
        } else {
          input.attackHeavy = bot.stamina >= 36;
          input.attackLight = !input.attackHeavy;
        }
        break;
      }
      case "DEFEND": {
        input.blockHeld = true;
        input.moveX = -nx * 0.25 + -nz * 0.35 * this.strafeSign;
        input.moveZ = -nz * 0.25 + nx * 0.35 * this.strafeSign;
        if (this.stateTimerMs > 420) {
          this.state = "IDLE";
        }
        break;
      }
      case "DODGE": {
        input.dodge = true;
        input.moveX = -nz * this.strafeSign;
        input.moveZ = nx * this.strafeSign;
        this.state = "IDLE";
        break;
      }
      case "RETREAT": {
        input.moveX = -nx * 0.8 + -nz * 0.4 * this.strafeSign;
        input.moveZ = -nz * 0.8 + nx * 0.4 * this.strafeSign;
        break;
      }
      case "IDLE":
      default: {
        // Light footsies strafing
        input.moveX = -nz * 0.35 * this.strafeSign;
        input.moveZ = nx * 0.35 * this.strafeSign;
        break;
      }
    }

    return input;
  }
}
