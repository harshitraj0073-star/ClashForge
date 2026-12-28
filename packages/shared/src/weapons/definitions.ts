import type { AttackKind, WeaponId } from "../types/game.js";

export interface AttackSpec {
  startupMs: number;
  activeMs: number;
  recoveryMs: number;
  damage: number;
  chipDamage: number;
  staminaCost: number;
  range: number;
  arcDegrees: number;
  knockback: number;
  guardDamage: number;
  hitStunMs: number;
}

export interface WeaponDefinition {
  id: WeaponId;
  name: string;
  shortName: string;
  tagline: string;
  accentHex: string;
  blockReduction: number;
  parryStaggerMs: number;
  moveSpeedMultiplier: number;
  dodgeCooldownMultiplier: number;
  attacks: Record<AttackKind, AttackSpec>;
}

/**
 * Single source of truth for all weapon timing, damage, range, and stamina rules.
 *
 * Balance intent:
 * - Sword & Shield: fast startup, forgiving parry punish, crisp mobility.
 * - Great Sword: slow windup, extended reach, brutal damage, devastating guard-break pressure.
 * - Iron Gauntlets: shortest reach, fastest jab/uppercut tempo, lowest stamina cost, high mobility.
 */
export const WEAPON_DEFINITIONS: Record<WeaponId, WeaponDefinition> = {
  sword_shield: {
    id: "sword_shield",
    name: "Sword & Shield",
    shortName: "SWORD",
    tagline: "Balanced tempo · Reliable block · Strong parry punish",
    accentHex: "#22d3ee",
    blockReduction: 0.85,
    parryStaggerMs: 850,
    moveSpeedMultiplier: 1.05,
    dodgeCooldownMultiplier: 0.95,
    attacks: {
      light: {
        startupMs: 130,
        activeMs: 110,
        recoveryMs: 210,
        damage: 14,
        chipDamage: 2,
        staminaCost: 11,
        range: 2.15,
        arcDegrees: 95,
        knockback: 2.8,
        guardDamage: 12,
        hitStunMs: 220,
      },
      heavy: {
        startupMs: 270,
        activeMs: 140,
        recoveryMs: 320,
        damage: 25,
        chipDamage: 4,
        staminaCost: 22,
        range: 2.4,
        arcDegrees: 110,
        knockback: 4.5,
        guardDamage: 24,
        hitStunMs: 340,
      },
    },
  },
  great_sword: {
    id: "great_sword",
    name: "Great Sword",
    shortName: "GREATSWORD",
    tagline: "Colossal reach · Heavy cleave · Crushing guard-break",
    accentHex: "#f59e0b",
    blockReduction: 0.72,
    parryStaggerMs: 1020,
    moveSpeedMultiplier: 0.92,
    dodgeCooldownMultiplier: 1.12,
    attacks: {
      light: {
        startupMs: 225,
        activeMs: 135,
        recoveryMs: 295,
        damage: 21,
        chipDamage: 5,
        staminaCost: 18,
        range: 2.65,
        arcDegrees: 120,
        knockback: 4.5,
        guardDamage: 26,
        hitStunMs: 310,
      },
      heavy: {
        startupMs: 400,
        activeMs: 165,
        recoveryMs: 440,
        damage: 36,
        chipDamage: 9,
        staminaCost: 32,
        range: 2.95,
        arcDegrees: 140,
        knockback: 7.0,
        guardDamage: 50,
        hitStunMs: 450,
      },
    },
  },
  iron_gauntlets: {
    id: "iron_gauntlets",
    name: "Iron Gauntlets",
    shortName: "GAUNTLETS",
    tagline: "Blistering jab & uppercut tempo · Lowest stamina · Agile footwork",
    accentHex: "#b91c1c",
    blockReduction: 0.65,
    parryStaggerMs: 920,
    moveSpeedMultiplier: 1.14,
    dodgeCooldownMultiplier: 0.82,
    attacks: {
      light: {
        startupMs: 90,
        activeMs: 95,
        recoveryMs: 150,
        damage: 11,
        chipDamage: 1,
        staminaCost: 8,
        range: 1.65,
        arcDegrees: 80,
        knockback: 1.9,
        guardDamage: 9,
        hitStunMs: 185,
      },
      heavy: {
        startupMs: 210,
        activeMs: 120,
        recoveryMs: 240,
        damage: 23,
        chipDamage: 4,
        staminaCost: 16,
        range: 1.85,
        arcDegrees: 95,
        knockback: 4.2,
        guardDamage: 26,
        hitStunMs: 360,
      },
    },
  },
};

export const WEAPON_LIST: WeaponDefinition[] = [
  WEAPON_DEFINITIONS.sword_shield,
  WEAPON_DEFINITIONS.great_sword,
  WEAPON_DEFINITIONS.iron_gauntlets,
];

export function getWeaponDefinition(id: WeaponId): WeaponDefinition {
  return WEAPON_DEFINITIONS[id];
}
