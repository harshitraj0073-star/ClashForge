import {
  ARENA_RADIUS,
  BASE_MOVE_SPEED,
  BLOCK_MOVE_MULTIPLIER,
  DODGE_COOLDOWN_MS,
  DODGE_DURATION_MS,
  DODGE_SPEED,
  DODGE_STAMINA_COST,
  FIGHTER_RADIUS,
  FIXED_DT_MS,
  PHANTOM_STEP_SPEED_MULTIPLIER,
  angleBetween,
  clampToArena,
  clampVectorLength,
  getCharacterClass,
  getEffectiveWeaponHandling,
  getWeaponDefinition,
} from "@clashforge/shared";
import type { CharacterClassId, FighterActionState, FighterState, PlayerInput, WeaponId } from "@clashforge/shared";

export const MAX_PENDING_INPUTS = 120;
export const RECONCILE_SNAP_THRESHOLD_M = 1.2;
const VISUAL_ERROR_DECAY_RATE = 14;
const FRICTION_PER_SEC = 12; // matches packages/shared/src/simulation/engine.ts

export interface PendingInputCommand {
  seq: number;
  dtMs: number;
  input: PlayerInput;
}

export interface PredictedPose {
  x: number;
  z: number;
  facing: number;
  action: FighterActionState;
}

export interface RemotePose {
  x: number;
  z: number;
  facing: number;
}

interface InternalPredictedState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  action: FighterActionState;
  weapon: WeaponId;
  classId: CharacterClassId;
  stamina: number;
  dodgeTimerMs: number;
  dodgeCooldownMs: number;
  skillCooldownMs: number;
  skillActiveMs: number;
}

/**
 * Deterministic client-side movement predictor & server-snapshot reconciler.
 * Combat outcomes (HIT, PARRY, BLOCK, GUARD_BREAK, HP, stamina) remain 100% server-authoritative.
 */
export class ClientPredictor {
  private readonly pendingInputs: PendingInputCommand[] = [];
  private state: InternalPredictedState | null = null;
  private visualOffsetX = 0;
  private visualOffsetZ = 0;
  private lastAckSeq = 0;

  public reset(): void {
    this.pendingInputs.length = 0;
    this.state = null;
    this.visualOffsetX = 0;
    this.visualOffsetZ = 0;
    this.lastAckSeq = 0;
  }

  public getPendingCount(): number {
    return this.pendingInputs.length;
  }

  public getLastAckSeq(): number {
    return this.lastAckSeq;
  }

  public getPredictedPose(): PredictedPose | null {
    if (!this.state) return null;
    return {
      x: this.state.x + this.visualOffsetX,
      z: this.state.z + this.visualOffsetZ,
      facing: this.state.facing,
      action: this.state.action,
    };
  }

  /**
   * Records a local input command into the bounded ring buffer (max 120 entries)
   * and immediately steps local prediction.
   */
  public recordAndStep(
    input: PlayerInput,
    dtMs = FIXED_DT_MS,
    remotePose?: RemotePose | null,
  ): PredictedPose | null {
    if (this.pendingInputs.length >= MAX_PENDING_INPUTS) {
      this.pendingInputs.shift();
    }
    this.pendingInputs.push({
      seq: input.seq,
      dtMs,
      input: { ...input },
    });

    if (!this.state) return null;
    this.applyInputStep(this.state, input, dtMs, remotePose);
    this.decayVisualError(dtMs);
    return this.getPredictedPose();
  }

  /**
   * Reconciles local predicted state against an authoritative server FighterState.
   * Drops acknowledged inputs <= lastProcessedInputSeq, resets to server pose,
   * and replays remaining unacknowledged inputs deterministically.
   */
  public reconcile(
    authoritative: FighterState,
    remotePose?: RemotePose | null,
  ): PredictedPose {
    const prevRenderX = this.state ? this.state.x + this.visualOffsetX : authoritative.x;
    const prevRenderZ = this.state ? this.state.z + this.visualOffsetZ : authoritative.z;

    this.lastAckSeq = Math.max(this.lastAckSeq, authoritative.lastProcessedInputSeq);

    // Drop acknowledged commands
    while (
      this.pendingInputs.length > 0 &&
      this.pendingInputs[0]!.seq <= authoritative.lastProcessedInputSeq
    ) {
      this.pendingInputs.shift();
    }

    // Initialize or reset to authoritative server state
    const nextState: InternalPredictedState = {
      x: authoritative.x,
      z: authoritative.z,
      vx: authoritative.vx,
      vz: authoritative.vz,
      facing: authoritative.facing,
      action: authoritative.action,
      weapon: authoritative.weapon,
      classId: authoritative.classId,
      stamina: authoritative.stamina,
      dodgeTimerMs:
        authoritative.action === "DODGE"
          ? Math.max(0, authoritative.actionDurationMs - authoritative.actionTimerMs)
          : 0,
      dodgeCooldownMs: authoritative.dodgeCooldownMs,
      skillCooldownMs: authoritative.skillCooldownMs,
      skillActiveMs: authoritative.skillActiveMs,
    };

    // Replay unacknowledged inputs deterministically
    for (let i = 0; i < this.pendingInputs.length; i++) {
      const cmd = this.pendingInputs[i]!;
      this.applyInputStep(nextState, cmd.input, cmd.dtMs, remotePose);
    }

    this.state = nextState;

    // Compute visual error between previous rendered pose and new reconciled pose
    const errX = prevRenderX - nextState.x;
    const errZ = prevRenderZ - nextState.z;
    const errDist = Math.hypot(errX, errZ);

    if (errDist >= RECONCILE_SNAP_THRESHOLD_M) {
      // Large desync: snap cleanly without rubber-banding
      this.visualOffsetX = 0;
      this.visualOffsetZ = 0;
    } else {
      // Small desync: preserve visual offset and decay smoothly
      this.visualOffsetX = errX;
      this.visualOffsetZ = errZ;
    }

    return this.getPredictedPose()!;
  }

  private decayVisualError(dtMs: number): void {
    const dtSec = Math.max(0, dtMs) / 1000;
    const factor = Math.exp(-VISUAL_ERROR_DECAY_RATE * dtSec);
    this.visualOffsetX *= factor;
    this.visualOffsetZ *= factor;
    if (Math.hypot(this.visualOffsetX, this.visualOffsetZ) < 0.001) {
      this.visualOffsetX = 0;
      this.visualOffsetZ = 0;
    }
  }

  private applyInputStep(
    f: InternalPredictedState,
    input: PlayerInput,
    dtMs: number,
    remotePose?: RemotePose | null,
  ): void {
    const dtSec = Math.max(0, dtMs) / 1000;
    const weaponDef = getWeaponDefinition(f.weapon);

    if (f.dodgeCooldownMs > 0) {
      f.dodgeCooldownMs = Math.max(0, f.dodgeCooldownMs - dtMs);
    }
    if (f.skillCooldownMs > 0) {
      f.skillCooldownMs = Math.max(0, f.skillCooldownMs - dtMs);
    }
    if (f.skillActiveMs > 0) {
      f.skillActiveMs = Math.max(0, f.skillActiveMs - dtMs);
    }

    if (
      input.skill &&
      f.skillCooldownMs <= 0 &&
      (f.action === "IDLE" || f.action === "MOVE" || f.action === "BLOCK")
    ) {
      const classDef = getCharacterClass(f.classId);
      if (classDef.skillId === "phantom_step") {
        const dir = clampVectorLength(input.moveX, input.moveZ, 1);
        const len = Math.hypot(dir.x, dir.z);
        const dx = len > 0.1 ? dir.x : Math.cos(f.facing);
        const dz = len > 0.1 ? dir.z : Math.sin(f.facing);
        f.vx = dx * DODGE_SPEED * PHANTOM_STEP_SPEED_MULTIPLIER;
        f.vz = dz * DODGE_SPEED * PHANTOM_STEP_SPEED_MULTIPLIER;
        f.action = "DODGE";
        f.dodgeTimerMs = classDef.skillDurationMs;
        f.skillCooldownMs = classDef.skillCooldownMs;
        f.skillActiveMs = classDef.skillDurationMs;
      }
    }

    if (f.action === "DODGE") {
      f.dodgeTimerMs = Math.max(0, f.dodgeTimerMs - dtMs);
      if (f.dodgeTimerMs === 0) {
        f.action = "IDLE";
      }
    } else if (
      input.dodge &&
      f.dodgeCooldownMs <= 0 &&
      f.stamina >= DODGE_STAMINA_COST &&
      (f.action === "IDLE" || f.action === "MOVE" || f.action === "BLOCK")
    ) {
      const dir = clampVectorLength(input.moveX, input.moveZ, 1);
      const len = Math.hypot(dir.x, dir.z);
      let dx: number;
      let dz: number;
      if (len > 0.1) {
        dx = dir.x;
        dz = dir.z;
      } else if (remotePose) {
        const rx = f.x - remotePose.x;
        const rz = f.z - remotePose.z;
        const rLen = Math.hypot(rx, rz) || 1;
        dx = rx / rLen;
        dz = rz / rLen;
      } else {
        dx = -Math.cos(f.facing);
        dz = -Math.sin(f.facing);
      }
      f.vx = dx * DODGE_SPEED;
      f.vz = dz * DODGE_SPEED;
      f.action = "DODGE";
      f.dodgeTimerMs = DODGE_DURATION_MS;
      f.dodgeCooldownMs = DODGE_COOLDOWN_MS * weaponDef.dodgeCooldownMultiplier * getCharacterClass(f.classId).dodgeCooldownMult;
      f.stamina = Math.max(0, f.stamina - DODGE_STAMINA_COST);
    }

    if (remotePose && f.action !== "DODGE" && f.action !== "KO" && f.action !== "GUARD_BROKEN") {
      f.facing = angleBetween(f.x, f.z, remotePose.x, remotePose.z);
    }

    if (
      f.action === "IDLE" ||
      f.action === "MOVE" ||
      f.action === "BLOCK" ||
      f.action === "PARRY_WINDOW"
    ) {
      const move = clampVectorLength(input.moveX, input.moveZ, 1);
      const speedMult =
        weaponDef.moveSpeedMultiplier *
        getCharacterClass(f.classId).speedMult *
        getEffectiveWeaponHandling(f.classId, f.weapon).moveSpeedMult *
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
      // Apply friction to knockback / attack drift (matches engine.ts)
      const damp = Math.max(0, 1 - FRICTION_PER_SEC * dtSec);
      f.vx *= damp;
      f.vz *= damp;
    }

    let nextX = f.x + f.vx * dtSec;
    let nextZ = f.z + f.vz * dtSec;

    // Soft separation from remote fighter
    if (remotePose) {
      const minDist = FIGHTER_RADIUS * 2;
      const dx = nextX - remotePose.x;
      const dz = nextZ - remotePose.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.0001 && dist < minDist) {
        const push = minDist - dist;
        nextX += (dx / dist) * push;
        nextZ += (dz / dist) * push;
      }
    }

    const clamped = clampToArena(nextX, nextZ, ARENA_RADIUS, FIGHTER_RADIUS);
    f.x = clamped.x;
    f.z = clamped.z;
  }
}
