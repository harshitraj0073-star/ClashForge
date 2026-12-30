import test from "node:test";
import assert from "node:assert/strict";
import {
  ARENA_RADIUS,
  DODGE_SPEED,
  FIGHTER_RADIUS,
  FIXED_DT_MS,
  MAX_HP,
  MAX_STAMINA,
  PHANTOM_STEP_SPEED_MULTIPLIER,
} from "@clashforge/shared";
import type { FighterState, PlayerInput } from "@clashforge/shared";
import {
  ClientPredictor,
  MAX_PENDING_INPUTS,
  RECONCILE_SNAP_THRESHOLD_M,
} from "../prediction";

const FRICTION_PER_SEC = 12; // matches packages/shared/src/simulation/engine.ts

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

function makeInput(seq: number, moveX = 0, moveZ = 0, dodge = false, skill = false): PlayerInput {
  return {
    seq,
    moveX,
    moveZ,
    attackLight: false,
    attackHeavy: false,
    blockHeld: false,
    dodge,
    skill,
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

test("predicts Duelist Phantom Step neutral forward dash and directional dash matching server speed", () => {
  const expectedStep = DODGE_SPEED * PHANTOM_STEP_SPEED_MULTIPLIER * (FIXED_DT_MS / 1000);

  // Neutral Phantom Step: dashes forward along facing (+X when facing = 0)
  const neutralPredictor = new ClientPredictor();
  neutralPredictor.reconcile(
    makeFighter({ classId: "duelist", x: 0, z: 0, facing: 0, skillCooldownMs: 0 }),
  );
  const afterNeutral = neutralPredictor.recordAndStep(
    makeInput(1, 0, 0, false, true),
    FIXED_DT_MS,
  );
  assert.ok(afterNeutral);
  assert.equal(afterNeutral.action, "DODGE");
  assert.ok(
    Math.abs(afterNeutral.x - expectedStep) < 1e-4,
    `expected x ~ ${expectedStep}, got ${afterNeutral.x}`,
  );
  assert.ok(Math.abs(afterNeutral.z) < 1e-4);

  // Directional Phantom Step: dashes along held movement (+Z)
  const dirPredictor = new ClientPredictor();
  dirPredictor.reconcile(
    makeFighter({ classId: "duelist", x: 0, z: 0, facing: 0, skillCooldownMs: 0 }),
  );
  const afterDir = dirPredictor.recordAndStep(
    makeInput(1, 0, 1, false, true),
    FIXED_DT_MS,
  );
  assert.ok(afterDir);
  assert.equal(afterDir.action, "DODGE");
  assert.ok(Math.abs(afterDir.x) < 1e-4);
  assert.ok(
    Math.abs(afterDir.z - expectedStep) < 1e-4,
    `expected z ~ ${expectedStep}, got ${afterDir.z}`,
  );
});

test("does NOT predict dash on input.skill for Vanguard or Juggernaut", () => {
  for (const classId of ["vanguard", "juggernaut"] as const) {
    const predictor = new ClientPredictor();
    predictor.reconcile(
      makeFighter({ classId, x: 0, z: 0, facing: 0, skillCooldownMs: 0 }),
    );
    const afterSkill = predictor.recordAndStep(
      makeInput(1, 0, 0, false, true),
      FIXED_DT_MS,
    );
    assert.ok(afterSkill);
    assert.equal(afterSkill.action, "IDLE", `${classId} should not enter DODGE on skill`);
    assert.equal(afterSkill.x, 0, `${classId} should not dash on skill`);
    assert.equal(afterSkill.z, 0, `${classId} should not dash on skill`);
  }
});

test("reset() after high-seq predictions clears queue so seq=1 predicts cleanly", () => {
  const predictor = new ClientPredictor();
  predictor.reconcile(makeFighter({ x: 0, z: 0, lastProcessedInputSeq: 500 }));
  predictor.recordAndStep(makeInput(501, 1, 0), FIXED_DT_MS);
  predictor.recordAndStep(makeInput(502, 1, 0), FIXED_DT_MS);
  assert.equal(predictor.getPendingCount(), 2);

  predictor.reset();
  assert.equal(predictor.getPendingCount(), 0);
  assert.equal(predictor.getLastAckSeq(), 0);

  predictor.reconcile(makeFighter({ x: 0, z: 0, lastProcessedInputSeq: 0 }));
  const pose = predictor.recordAndStep(makeInput(1, 1, 0), FIXED_DT_MS);
  assert.ok(pose);
  assert.ok(pose.x > 0, `expected forward movement on seq=1 after reset, got ${pose.x}`);
  assert.equal(predictor.getPendingCount(), 1);
});

test("applies FRICTION_PER_SEC dampening during locked attacking states", () => {
  const predictor = new ClientPredictor();
  const initialVx = 4.0;
  predictor.reconcile(
    makeFighter({
      x: 0,
      z: 0,
      vx: initialVx,
      vz: 0,
      action: "ATTACK_STARTUP",
      actionTimerMs: 0,
      actionDurationMs: 200,
      activeAttack: "light",
    }),
  );

  const pose = predictor.recordAndStep(makeInput(1, 0, 0), FIXED_DT_MS);
  assert.ok(pose);
  const dtSec = FIXED_DT_MS / 1000;
  const expectedDampedVx = initialVx * Math.max(0, 1 - FRICTION_PER_SEC * dtSec);
  const expectedX = expectedDampedVx * dtSec;
  assert.ok(
    Math.abs(pose.x - expectedX) < 1e-5,
    `expected damped x ~ ${expectedX}, got ${pose.x}`,
  );
});
