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
      startupMult: 1.1,
      recoveryMult: 1.09,
      staminaCostMult: 1.12,
      moveSpeedMult: 0.94,
      knockbackMult: 1.1,
      label: "Heavy Load",
    },
    battle_axe: {
      startupMult: 1.06,
      recoveryMult: 1.04,
      staminaCostMult: 1.06,
      moveSpeedMult: 0.98,
      knockbackMult: 1.04,
      label: "Nimble Cleave",
    },
  },
  vanguard: {
    iron_gauntlets: BALANCED,
    sword_shield: BALANCED,
    great_sword: BALANCED,
    battle_axe: BALANCED,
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
      startupMult: 0.95,
      recoveryMult: 0.97,
      staminaCostMult: 0.96,
      moveSpeedMult: 1.01,
      knockbackMult: 1.12,
      label: "Colossal Synergy",
    },
    battle_axe: {
      startupMult: 0.97,
      recoveryMult: 0.98,
      staminaCostMult: 0.97,
      moveSpeedMult: 1.0,
      knockbackMult: 1.14,
      label: "Cleaver Mastery",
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
