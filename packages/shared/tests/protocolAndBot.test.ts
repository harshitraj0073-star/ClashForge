import { describe, expect, it } from "vitest";
import {
  AiPracticeBot,
  ClientMessageSchema,
  FIXED_DT_MS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  createMatchState,
  createNeutralInput,
  generateRoomCode,
  isValidRoomCode,
  startMatch,
  stepMatch,
} from "../src/index.js";

describe("Room code generator", () => {
  it("generates unambiguous 6-char codes excluding O, 0, I, 1", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(isValidRoomCode(code)).toBe(true);
      expect(code).not.toMatch(/[O0I1]/);
      for (const ch of code) {
        expect(ROOM_CODE_ALPHABET).toContain(ch);
      }
    }
    expect(isValidRoomCode("O0I1AB")).toBe(false);
    expect(isValidRoomCode("ABC")).toBe(false);
  });
});

describe("Zod protocol schemas", () => {
  it("accepts valid client messages and rejects spoofed extra fields", () => {
    expect(
      ClientMessageSchema.safeParse({ type: "CREATE_ROOM", weapon: "sword_shield" }).success,
    ).toBe(true);
    expect(
      ClientMessageSchema.safeParse({
        type: "INPUT",
        input: {
          seq: 1,
          moveX: 0.5,
          moveZ: -0.5,
          attackLight: true,
          attackHeavy: false,
          blockHeld: false,
          dodge: false,
        },
      }).success,
    ).toBe(true);
    // Reject spoofed damage claim
    expect(
      ClientMessageSchema.safeParse({
        type: "INPUT",
        damage: 999,
        input: createNeutralInput(1),
      }).success,
    ).toBe(false);
    // Reject out-of-range movement
    expect(
      ClientMessageSchema.safeParse({
        type: "INPUT",
        input: { ...createNeutralInput(1), moveX: 5 },
      }).success,
    ).toBe(false);
  });
});

describe("AI practice bot", () => {
  it("produces valid PlayerInput structs across difficulties and engages in combat", () => {
    const bot = new AiPracticeBot("hard", 42);
    let state = startMatch(createMatchState("human", "sword_shield", "bot", "great_sword"));
    state.phase = "ACTIVE";
    state.phaseTimerMs = 60_000;

    let botMovedOrAttacked = false;
    for (let i = 0; i < 90; i++) {
      const botInput = bot.computeInput(state, "bot", FIXED_DT_MS);
      expect(botInput.moveX).toBeGreaterThanOrEqual(-1);
      expect(botInput.moveX).toBeLessThanOrEqual(1);
      if (botInput.attackLight || botInput.attackHeavy || Math.hypot(botInput.moveX, botInput.moveZ) > 0.1) {
        botMovedOrAttacked = true;
      }
      state = stepMatch(
        state,
        { human: createNeutralInput(i), bot: botInput },
        FIXED_DT_MS,
      ).nextState;
    }
    expect(botMovedOrAttacked).toBe(true);
  });

  it("emits skill: true when class skill is off cooldown and conditions match", () => {
    const bot = new AiPracticeBot("hard", 7);
    const state = startMatch(createMatchState("human", "sword_shield", "bot", "sword_shield", "vanguard", "duelist"));
    state.phase = "ACTIVE";
    state.phaseTimerMs = 60_000;
    state.fighters[0].x = 0;
    state.fighters[0].z = 0;
    state.fighters[1].x = 3.5;
    state.fighters[1].z = 0;

    let emittedSkill = false;
    for (let i = 0; i < 20; i++) {
      const botInput = bot.computeInput(state, "bot", FIXED_DT_MS);
      if (botInput.skill) {
        emittedSkill = true;
        break;
      }
    }
    expect(emittedSkill).toBe(true);
  });
});
