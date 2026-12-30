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
  it("resets fighter.lastProcessedInputSeq on reconnect so seq=1 is acked cleanly", () => {
    const r = room();
    r.setReady("a", true);
    r.setReady("b", true);
    r.stopTickLoop();
    r.match!.phase = "ACTIVE";
    r.match!.phaseTimerMs = 60_000;

    r.submitInput("a", { ...createNeutralInput(500), moveX: 1 });
    r.stepOnce();
    expect(r.match!.fighters[0].lastProcessedInputSeq).toBe(500);

    r.markDisconnected("a");
    r.reconnectPlayer("a");
    expect(r.match!.fighters[0].lastProcessedInputSeq).toBe(0);

    r.submitInput("a", { ...createNeutralInput(1), moveX: -1 });
    r.stepOnce();
    expect(r.match!.fighters[0].lastProcessedInputSeq).toBe(1);
    r.dispose();
  });
  it("rejects duplicate input seq while accepting the very first seq=0 packet after join or reconnect", () => {
    const r = room();
    // First packet with seq=0 is accepted
    r.submitInput("a", { ...createNeutralInput(0), moveX: 1 });
    expect(r.getMember("a")!.lastInput.moveX).toBe(1);

    // Duplicate seq=10 packet is ignored
    r.submitInput("a", { ...createNeutralInput(10), moveX: 1, attackLight: true });
    r.getMember("a")!.pendingLight = false;
    r.submitInput("a", { ...createNeutralInput(10), moveX: -1, attackLight: true });
    expect(r.getMember("a")!.lastInput.moveX).toBe(1);
    expect(r.getMember("a")!.pendingLight).toBe(false);

    // After reconnect, seq=0 is accepted again
    r.markDisconnected("a");
    r.reconnectPlayer("a");
    r.submitInput("a", { ...createNeutralInput(0), moveZ: 1 });
    expect(r.getMember("a")!.lastInput.moveZ).toBe(1);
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
