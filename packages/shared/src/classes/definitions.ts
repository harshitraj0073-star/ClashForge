export type CharacterClassId = "duelist" | "vanguard" | "juggernaut";

export type ClassSkillId = "phantom_step" | "iron_counter" | "unstoppable";

export interface CharacterClassDefinition {
  id: CharacterClassId;
  label: string;
  weightLabel: string;
  maxHp: number;
  maxStamina: number;
  speedMult: number;
  dodgeCooldownMult: number;
  dmgDealtMult: number;
  dmgTakenMult: number;
  visualScale: number;
  skillId: ClassSkillId;
  skillLabel: string;
  skillCooldownMs: number;
  skillDurationMs: number;
  accentColor: string;
}

export const CHARACTER_CLASSES: Record<CharacterClassId, CharacterClassDefinition> = {
  duelist: {
    id: "duelist",
    label: "Duelist",
    weightLabel: "Light",
    maxHp: 160,
    maxStamina: 135,
    speedMult: 1.16,
    dodgeCooldownMult: 0.78,
    dmgDealtMult: 0.88,
    dmgTakenMult: 1.06,
    visualScale: 0.93,
    skillId: "phantom_step",
    skillLabel: "Phantom Step",
    skillCooldownMs: 7000,
    skillDurationMs: 320,
    accentColor: "#06b6d4",
  },
  vanguard: {
    id: "vanguard",
    label: "Vanguard",
    weightLabel: "Medium",
    maxHp: 220,
    maxStamina: 110,
    speedMult: 1.0,
    dodgeCooldownMult: 1.0,
    dmgDealtMult: 1.0,
    dmgTakenMult: 1.0,
    visualScale: 1.0,
    skillId: "iron_counter",
    skillLabel: "Iron Counter",
    skillCooldownMs: 8000,
    skillDurationMs: 650,
    accentColor: "#f59e0b",
  },
  juggernaut: {
    id: "juggernaut",
    label: "Juggernaut",
    weightLabel: "Heavy",
    maxHp: 300,
    maxStamina: 95,
    speedMult: 0.86,
    dodgeCooldownMult: 1.15,
    dmgDealtMult: 1.22,
    dmgTakenMult: 0.85,
    visualScale: 1.09,
    skillId: "unstoppable",
    skillLabel: "Unstoppable",
    skillCooldownMs: 10000,
    skillDurationMs: 1600,
    accentColor: "#ef4444",
  },
};

export const CHARACTER_CLASS_LIST: readonly CharacterClassDefinition[] = [
  CHARACTER_CLASSES.duelist,
  CHARACTER_CLASSES.vanguard,
  CHARACTER_CLASSES.juggernaut,
];

export function getCharacterClass(id: CharacterClassId | undefined | null): CharacterClassDefinition {
  if (id && id in CHARACTER_CLASSES) {
    return CHARACTER_CLASSES[id];
  }
  return CHARACTER_CLASSES.vanguard;
}
