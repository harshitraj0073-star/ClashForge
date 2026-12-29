import { describe, expect, it } from "vitest";
import { createMatchState, createNeutralInput, startMatch, stepMatch, FIXED_DT_MS } from "../src/index.js";

const live = () => {
  const m = startMatch(createMatchState("a", "sword_shield", "b", "sword_shield"));
  m.phase = "ACTIVE"; m.phaseTimerMs = 60000;
  m.fighters[0].x = -0.8; m.fighters[1].x = 0.8;
  return m;
};

describe("audit regressions", () => {
  it("same-tick attacks trade instead of slot 0 winning", () => {
    let m = live();
    const hit = { ...createNeutralInput(1), attackLight: true };
    for (let i = 0; i < 12; i++) m = stepMatch(m, i ? {} : { a: hit, b: hit }, FIXED_DT_MS).nextState;
    expect(m.fighters[1].hp).toBeLessThan(m.fighters[1].maxHp);
    expect(m.fighters[0].hp).toBe(m.fighters[1].hp);
  });
  it("class skill cannot be used to escape hit stun", () => {
    const m = live();
    Object.assign(m.fighters[0], { action: "HIT_STUN", actionDurationMs: 300, classId: "duelist" });
    const n = stepMatch(m, { a: { ...createNeutralInput(1), skill: true } }, FIXED_DT_MS).nextState;
    expect(n.fighters[0].action).toBe("HIT_STUN");
  });
});
