import { describe, expect, it } from "vitest";
import { createNeutralInput } from "@clashforge/shared";
import { Room } from "../src/rooms/Room.js";

const room = () => {
  const r = new Room("ABCDEF", "a", "sword_shield", "tokenaaaa", () => {}, () => {});
  r.addPlayer("b", "sword_shield", "tokenbbbb");
  return r;
};

describe("audit regressions", () => {
  it("accepts inputs again after a page reload restarts seq", () => {
    const r = room();
    r.submitInput("a", createNeutralInput(900));
    r.markDisconnected("a"); r.reconnectPlayer("a");
    r.submitInput("a", { ...createNeutralInput(1), moveX: 1 });
    expect(r.getMember("a")!.lastInput.moveX).toBe(1);
  });
  it("stops moving a disconnected player", () => {
    const r = room();
    r.submitInput("a", { ...createNeutralInput(5), moveX: 1, blockHeld: true });
    r.markDisconnected("a");
    expect(r.getMember("a")!.lastInput.moveX).toBe(0);
    expect(r.getMember("a")!.lastInput.blockHeld).toBe(false);
  });
  it("latches one-frame skill press when followed by skill: false before next tick", () => {
    const r = room();
    r.setReady("a", true);
    r.setReady("b", true);
    r.stopTickLoop();
    r.match!.phase = "ACTIVE";
    r.match!.phaseTimerMs = 60_000;

    r.submitInput("a", { ...createNeutralInput(1), skill: true });
    r.submitInput("a", { ...createNeutralInput(2), skill: false });
    r.stepOnce();

    expect(r.match!.fighters[0].skillCooldownMs).toBeGreaterThan(0);
    expect(r.getMember("a")!.pendingSkill).toBe(false);
    expect(r.getMember("a")!.lastInput.skill).toBe(false);
    r.dispose();
  });
});

it("carries each player's chosen class into the match", () => {
  const r = new Room("ABCDEF", "a", "sword_shield", "tokenaaaa", () => {}, () => {}, Date.now(), "duelist");
  r.addPlayer("b", "sword_shield", "tokenbbbb", Date.now(), "juggernaut");
  r.setReady("a", true); r.setReady("b", true);
  expect(r.match!.fighters.map((f) => f.classId)).toEqual(["duelist", "juggernaut"]);
  r.dispose();
});
