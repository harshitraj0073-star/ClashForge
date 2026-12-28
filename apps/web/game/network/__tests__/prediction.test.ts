import test from "node:test";
import assert from "node:assert/strict";
import {
  ARENA_RADIUS,
  FIGHTER_RADIUS,
  FIXED_DT_MS,
  MAX_HP,
  MAX_STAMINA,
} from "@clashforge/shared";
import type { FighterState, PlayerInput } from "@clashforge/shared";
import {
  ClientPredictor,
  MAX_PENDING_INPUTS,
  RECONCILE_SNAP_THRESHOLD_M,
} from "../prediction";

function makeFighter(overrides: Partial<FighterState> = {}): FighterState {
  return {
    id: "p1",
    slot: 0,
    weapon: "sword_shield",
    classId: "vanguard",
    skillCooldownMs: 0,
    skillActiveMs: 0,
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
    facing: 0,
    hp: MAX_HP,
    maxHp: MAX_HP,
    stamina: MAX_STAMINA,
    maxStamina: MAX_STAMINA,
    action: "IDLE",
    actionTimerMs: 0,
    actionDurationMs: 0,
    activeAttack: null,
    hasHitThisSwing: false,
    dodgeCooldownMs: 0,
    dodgeDirX: 0,
    dodgeDirZ: 0,
    parryCooldownMs: 0,
    staminaRegenDelayMs: 0,
    prevBlockHeld: false,
    roundsWon: 0,
    lastProcessedInputSeq: 0,
    ...overrides,
  };
}

function makeInput(seq: number, moveX = 0, moveZ = 0, dodge = false): PlayerInput {
  return {
    seq,
    moveX,
    moveZ,
    attackLight: false,
    attackHeavy: false,
    blockHeld: false,
    dodge,
  };
}

test("drops acknowledged inputs and replays pending inputs deterministically", () => {
  const predictor = new ClientPredictor();
  predictor.reconcile(makeFighter({ x: 0, z: 0, lastProcessedInputSeq: 0 }));

  predictor.recordAndStep(makeInput(1, 1, 0), FIXED_DT_MS);
  predictor.recordAndStep(makeInput(2, 1, 0), FIXED_DT_MS);
  const predictedAfter3 = predictor.recordAndStep(makeInput(3, 1, 0), FIXED_DT_MS);
  assert.ok(predictedAfter3);
  assert.equal(predictor.getPendingCount(), 3);

  // Server acknowledges seq 1 and reports exact position after 1 step
  const oneStepX = predictedAfter3.x / 3;
  const reconciled = predictor.reconcile(
    makeFighter({ x: oneStepX, z: 0, lastProcessedInputSeq: 1 }),
  );

  assert.equal(predictor.getPendingCount(), 2);
  assert.equal(predictor.getLastAckSeq(), 1);
  assert.ok(Math.abs(reconciled.x - predictedAfter3.x) < 0.01);
});

test("clamps predicted position inside arena radius minus fighter radius", () => {
  const predictor = new ClientPredictor();
  predictor.reconcile(makeFighter({ x: ARENA_RADIUS - FIGHTER_RADIUS - 0.1, z: 0 }));

  for (let seq = 1; seq <= 30; seq++) {
    predictor.recordAndStep(makeInput(seq, 1, 0), FIXED_DT_MS);
  }

  const pose = predictor.getPredictedPose();
  assert.ok(pose);
  const dist = Math.hypot(pose.x, pose.z);
  assert.ok(dist <= ARENA_RADIUS - FIGHTER_RADIUS + 1e-6);
});

test("caps pending input ring buffer at 120 entries", () => {
  const predictor = new ClientPredictor();
  predictor.reconcile(makeFighter());

  for (let seq = 1; seq <= MAX_PENDING_INPUTS + 25; seq++) {
    predictor.recordAndStep(makeInput(seq, 0, 1), FIXED_DT_MS);
  }

  assert.equal(predictor.getPendingCount(), MAX_PENDING_INPUTS);
});

test("snaps cleanly when reconciliation error >= 1.2 m", () => {
  const predictor = new ClientPredictor();
  predictor.reconcile(makeFighter({ x: 0, z: 0, lastProcessedInputSeq: 0 }));
  predictor.recordAndStep(makeInput(1, 1, 0), FIXED_DT_MS);

  // Server teleports player by more than RECONCILE_SNAP_THRESHOLD_M
  const pose = predictor.reconcile(
    makeFighter({
      x: RECONCILE_SNAP_THRESHOLD_M + 1.5,
      z: 0,
      lastProcessedInputSeq: 1,
    }),
  );

  assert.equal(pose.x, RECONCILE_SNAP_THRESHOLD_M + 1.5);
  assert.equal(pose.z, 0);
});

test("neutral dodge backsteps along -X when opponent is at +X and cooldown survives reconcile", () => {
  const predictor = new ClientPredictor();
  const remoteAtPosX = { x: 2.5, z: 0, facing: Math.PI };
  predictor.reconcile(
    makeFighter({ x: 0, z: 0, facing: 0, dodgeCooldownMs: 0, lastProcessedInputSeq: 0 }),
    remoteAtPosX,
  );

  // Neutral dodge with no movement held -> should backstep away from opponent (+X) along -X
  const afterDodge = predictor.recordAndStep(makeInput(1, 0, 0, true), FIXED_DT_MS, remoteAtPosX);
  assert.ok(afterDodge);
  assert.ok(afterDodge.x < 0, `expected x < 0 on neutral backstep, got ${afterDodge.x}`);
  assert.equal(afterDodge.action, "DODGE");

  // Authoritative snapshot says player is still on cooldown -> second dodge attempt must be ignored
  predictor.reconcile(
    makeFighter({
      x: afterDodge.x,
      z: 0,
      facing: 0,
      action: "IDLE",
      actionTimerMs: 0,
      actionDurationMs: 0,
      dodgeCooldownMs: 500,
      lastProcessedInputSeq: 1,
    }),
    remoteAtPosX,
  );
  const afterBlockedDodge = predictor.recordAndStep(
    makeInput(2, 0, 0, true),
    FIXED_DT_MS,
    remoteAtPosX,
  );
  assert.ok(afterBlockedDodge);
  assert.equal(afterBlockedDodge.action, "IDLE");
});
