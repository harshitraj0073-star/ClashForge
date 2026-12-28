import type { CharacterClassId } from "../classes/definitions.js";
import type { WeaponId } from "../types/game.js";

export interface EffectiveWeaponHandling {
  startupMult: number;
  recoveryMult: number;
  staminaCostMult: number;
  moveSpeedMult: number;
  knockbackMult: number;
  label: string;
}

const BALANCED: EffectiveWeaponHandling = {
  startupMult: 1.0,
  recoveryMult: 1.0,
  staminaCostMult: 1.0,
  moveSpeedMult: 1.0,
  knockbackMult: 1.0,
  label: "Balanced",
};

const HANDLING_MATRIX: Record<CharacterClassId, Record<WeaponId, EffectiveWeaponHandling>> = {
  duelist: {
    iron_gauntlets: {
      startupMult: 0.9,
      recoveryMult: 0.92,
      staminaCostMult: 0.9,
      moveSpeedMult: 1.04,
      knockbackMult: 0.95,
      label: "Agile Synergy",
    },
    sword_shield: BALANCED,
    great_sword: {
      startupMult: 1.22,
      recoveryMult: 1.18,
      staminaCostMult: 1.25,
      moveSpeedMult: 0.88,
      knockbackMult: 1.1,
      label: "Heavy Load",
    },
  },
  vanguard: {
    iron_gauntlets: BALANCED,
    sword_shield: BALANCED,
    great_sword: BALANCED,
  },
  juggernaut: {
    iron_gauntlets: {
      startupMult: 1.06,
      recoveryMult: 1.0,
      staminaCostMult: 0.95,
      moveSpeedMult: 1.0,
      knockbackMult: 1.15,
      label: "Heavy Strikes",
    },
    sword_shield: BALANCED,
    great_sword: {
      startupMult: 0.88,
      recoveryMult: 0.92,
      staminaCostMult: 0.9,
      moveSpeedMult: 1.05,
      knockbackMult: 1.12,
      label: "Colossal Synergy",
    },
  },
};

export function getEffectiveWeaponHandling(
  classId: CharacterClassId | undefined | null,
  weaponId: WeaponId,
): EffectiveWeaponHandling {
  const c = classId && classId in HANDLING_MATRIX ? classId : "vanguard";
  return HANDLING_MATRIX[c][weaponId] ?? BALANCED;
}
