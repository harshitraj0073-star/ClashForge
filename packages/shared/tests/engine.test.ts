import { describe, expect, it } from "vitest";
import {
  ARENA_RADIUS,
  COUNTDOWN_DURATION_MS,
  FIGHTER_RADIUS,
  FIXED_DT_MS,
  MAX_HP,
  MAX_STAMINA,
  PARRY_WINDOW_MS,
  ROUND_DURATION_MS,
  ROUND_END_DURATION_MS,
  WEAPON_DEFINITIONS,
  applyWeaponSwap,
  createMatchState,
  createNeutralInput,
  isInHitArc,
  startMatch,
  stepMatch,
} from "../src/index.js";
import type { CombatEvent, MatchState, PlayerInput } from "../src/index.js";

function advanceActive(state: MatchState): MatchState {
  let s = startMatch(state);
  const ticks = Math.ceil((COUNTDOWN_DURATION_MS + 100) / FIXED_DT_MS);
  for (let i = 0; i < ticks; i++) {
    s = stepMatch(s, {}, FIXED_DT_MS).nextState;
    if (s.phase === "ACTIVE") break;
  }
  return s;
}

function runTicks(
  state: MatchState,
  ticks: number,
  inputFn: (s: MatchState, tickIdx: number) => Record<string, PlayerInput>,
): { state: MatchState; events: CombatEvent[] } {
  let s = state;
  const allEvents: CombatEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const res = stepMatch(s, inputFn(s, i), FIXED_DT_MS);
    s = res.nextState;
    allEvents.push(...res.events);
  }
  return { state: s, events: allEvents };
}

function placeClose(state: MatchState, distance = 1.6): MatchState {
  const s = structuredClone(state);
  s.fighters[0].x = -distance / 2;
  s.fighters[0].z = 0;
  s.fighters[1].x = distance / 2;
  s.fighters[1].z = 0;
  s.fighters[0].facing = 0;
  s.fighters[1].facing = Math.PI;
  return s;
}

describe("Clashforge shared combat engine", () => {
  it("clamps fighters strictly inside circular arena boundary", () => {
    let s = advanceActive(createMatchState("p1", "sword_shield", "p2", "war_hammer"));
    const res = runTicks(s, 120, (_st, i) => ({
      p1: { ...createNeutralInput(i), moveX: -1, moveZ: 0 },
      p2: { ...createNeutralInput(i), moveX: 1, moveZ: 1 },
    }));
    const [f0, f1] = res.state.fighters;
    const maxDist = ARENA_RADIUS - FIGHTER_RADIUS;
    expect(Math.hypot(f0.x, f0.z)).toBeLessThanOrEqual(maxDist + 1e-4);
    expect(Math.hypot(f1.x, f1.z)).toBeLessThanOrEqual(maxDist + 1e-4);
  });

  it("is deterministic given identical inputs", () => {
    const base = placeClose(advanceActive(createMatchState("p1", "sword_shield", "p2", "war_hammer")));
    const script = (_st: MatchState, i: number): Record<string, PlayerInput> => ({
      p1: { ...createNeutralInput(i), moveX: i < 10 ? 1 : 0, attackLight: i === 5 },
      p2: { ...createNeutralInput(i), blockHeld: i >= 8 && i <= 15 },
    });
    const runA = runTicks(base, 40, script);
    const runB = runTicks(base, 40, script);
    expect(runA.state).toEqual(runB.state);
    expect(runA.events).toEqual(runB.events);
  });

  it("detects melee arc hits accurately and ignores targets out of range or behind", () => {
    expect(isInHitArc({ x: 0, z: 0, facing: 0 }, { x: 1.8, z: 0 }, 2.0, 95)).toBe(true);
    expect(isInHitArc({ x: 0, z: 0, facing: 0 }, { x: 3.5, z: 0 }, 2.0, 95)).toBe(false);
    expect(isInHitArc({ x: 0, z: 0, facing: 0 }, { x: -1.8, z: 0 }, 2.0, 95)).toBe(false);
  });

  it("executes light attack timeline and guarantees a single hit per swing", () => {
    const s = placeClose(advanceActive(createMatchState("p1", "sword_shield", "p2", "sword_shield")), 1.6);
    const res = runTicks(s, 25, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackLight: i === 0 },
      p2: createNeutralInput(i),
    }));
    const hits = res.events.filter((e) => e.type === "HIT" && e.actorId === "p1");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.damage).toBe(WEAPON_DEFINITIONS.sword_shield.attacks.light.damage);
    expect(res.state.fighters[1].hp).toBe(
      MAX_HP - WEAPON_DEFINITIONS.sword_shield.attacks.light.damage,
    );
  });

  it("drains stamina on attack and regenerates after delay", () => {
    const s = advanceActive(createMatchState("p1", "war_hammer", "p2", "sword_shield"));
    const afterSwing = runTicks(s, 2, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackHeavy: i === 0 },
      p2: createNeutralInput(i),
    }));
    expect(afterSwing.state.fighters[0].stamina).toBe(
      MAX_STAMINA - WEAPON_DEFINITIONS.war_hammer.attacks.heavy.staminaCost,
    );
    const afterRegen = runTicks(afterSwing.state, 80, (_st, i) => ({
      p1: createNeutralInput(i + 10),
      p2: createNeutralInput(i + 10),
    }));
    expect(afterRegen.state.fighters[0].stamina).toBeGreaterThan(
      MAX_STAMINA - WEAPON_DEFINITIONS.war_hammer.attacks.heavy.staminaCost,
    );
  });

  it("triggers PARRY inside 200ms parry window and staggers attacker with zero damage", () => {
    const s = placeClose(advanceActive(createMatchState("p1", "sword_shield", "p2", "sword_shield")), 1.6);
    // sword_shield light startup is 130ms -> active around tick 4 (133ms).
    // p2 taps block on tick 2 (66ms before active) so it is firmly inside the 200ms PARRY_WINDOW.
    const parryTicks = Math.round(PARRY_WINDOW_MS / FIXED_DT_MS);
    expect(parryTicks).toBe(6);

    const res = runTicks(s, 12, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackLight: i === 0 },
      p2: { ...createNeutralInput(i), blockHeld: i >= 2 && i <= 5 },
    }));
    const parries = res.events.filter((e) => e.type === "PARRY");
    expect(parries).toHaveLength(1);
    expect(parries[0]?.actorId).toBe("p2");
    expect(res.state.fighters[1].hp).toBe(MAX_HP);
    expect(res.state.fighters[0].action).toBe("PARRY_STAGGER");
  });

  it("transitions to BLOCK after parry window expires, deals chip damage, and triggers GUARD_BREAK at 0 stamina", () => {
    let s = placeClose(advanceActive(createMatchState("p1", "war_hammer", "p2", "sword_shield")), 1.8);
    // Exhaust p2's stamina slightly so war_hammer heavy triggers GUARD_BREAK
    s.fighters[1].stamina = 30;
    const res = runTicks(s, 22, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackHeavy: i === 0 },
      // p2 holds block from tick 0 so the 200ms parry window expires long before hammer heavy (420ms startup) lands.
      p2: { ...createNeutralInput(i), blockHeld: true },
    }));
    const guardBreaks = res.events.filter((e) => e.type === "GUARD_BREAK");
    expect(guardBreaks).toHaveLength(1);
    expect(res.state.fighters[1].action).toBe("GUARD_BROKEN");
    expect(res.state.fighters[1].hp).toBeLessThan(MAX_HP);
  });

  it("awards dodge i-frames so well-timed dodge avoids incoming damage", () => {
    const s = placeClose(advanceActive(createMatchState("p1", "sword_shield", "p2", "sword_shield")), 1.6);
    const res = runTicks(s, 15, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackLight: i === 0 },
      p2: { ...createNeutralInput(i), dodge: i === 2, moveX: 0, moveZ: 1 },
    }));
    expect(res.events.filter((e) => e.type === "HIT")).toHaveLength(0);
    expect(res.state.fighters[1].hp).toBe(MAX_HP);
  });

  it("completes a Best-of-3 match via KOs and allows weapon swap between rounds", () => {
    let s = advanceActive(createMatchState("p1", "war_hammer", "p2", "sword_shield"));
    s = placeClose(s, 1.5);
    s.fighters[1].hp = 10;

    // Round 1 KO
    let r = runTicks(s, 18, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackLight: i === 0 },
      p2: createNeutralInput(i),
    }));
    expect(r.state.phase).toBe("ROUND_END");
    expect(r.state.fighters[0].roundsWon).toBe(1);
    expect(r.state.lastRoundReason).toBe("KO");

    // Swap p2 weapon between rounds
    let swapped = applyWeaponSwap(r.state, "p2", "war_hammer");
    expect(swapped.fighters[1].weapon).toBe("war_hammer");

    // Finish ROUND_END + COUNTDOWN
    const waitTicks = Math.ceil((ROUND_END_DURATION_MS + COUNTDOWN_DURATION_MS + 200) / FIXED_DT_MS);
    swapped = runTicks(swapped, waitTicks, (_st, i) => ({
      p1: createNeutralInput(i),
      p2: createNeutralInput(i),
    })).state;
    expect(swapped.phase).toBe("ACTIVE");
    expect(swapped.roundNumber).toBe(2);

    // Round 2 KO -> MATCH_END
    swapped = placeClose(swapped, 1.5);
    swapped.fighters[1].hp = 10;
    const end = runTicks(swapped, 18, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackLight: i === 0 },
      p2: createNeutralInput(i),
    }));
    expect(end.state.phase).toBe("MATCH_END");
    expect(end.state.matchWinnerId).toBe("p1");
    expect(end.state.fighters[0].roundsWon).toBe(2);
  });

  it("awards TIMEOUT win to fighter with higher HP", () => {
    let s = advanceActive(createMatchState("p1", "sword_shield", "p2", "sword_shield"));
    s.fighters[0].hp = 60;
    s.fighters[1].hp = 85;
    s.phaseTimerMs = 100;
    const res = runTicks(s, 6, (_st, i) => ({
      p1: createNeutralInput(i),
      p2: createNeutralInput(i),
    }));
    expect(res.state.phase).toBe("ROUND_END");
    expect(res.state.lastRoundReason).toBe("TIMEOUT");
    expect(res.state.lastRoundWinnerId).toBe("p2");
    expect(ROUND_DURATION_MS).toBe(75_000);
  });

  it("refuses to start an attack when stamina is below the full staminaCost", () => {
    let s = advanceActive(createMatchState("p1", "war_hammer", "p2", "sword_shield"));
    const heavyCost = WEAPON_DEFINITIONS.war_hammer.attacks.heavy.staminaCost;
    s.fighters[0].stamina = heavyCost - 1;
    const res = runTicks(s, 3, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackHeavy: i === 0 },
      p2: createNeutralInput(i),
    }));
    expect(res.events.filter((e) => e.type === "ATTACK_START" && e.actorId === "p1")).toHaveLength(0);
    expect(res.state.fighters[0].action).toBe("IDLE");
  });

  it("supports iron_gauntlets with fastest startup, lowest stamina cost, and close-range jab hits", () => {
    const gauntlets = WEAPON_DEFINITIONS.iron_gauntlets;
    const sword = WEAPON_DEFINITIONS.sword_shield;
    expect(gauntlets.attacks.light.startupMs).toBeLessThan(sword.attacks.light.startupMs);
    expect(gauntlets.attacks.light.staminaCost).toBeLessThan(sword.attacks.light.staminaCost);
    expect(gauntlets.attacks.light.range).toBeLessThan(sword.attacks.light.range);

    let s = advanceActive(createMatchState("p1", "iron_gauntlets", "p2", "sword_shield"));
    s = placeClose(s, 1.35);
    const res = runTicks(s, 10, (_st, i) => ({
      p1: { ...createNeutralInput(i), attackLight: i === 0 },
      p2: createNeutralInput(i),
    }));
    const hit = res.events.find((e) => e.type === "HIT" && e.actorId === "p1");
    expect(hit).toBeDefined();
    expect(res.state.fighters[1].hp).toBe(100 - gauntlets.attacks.light.damage);
  });
});
