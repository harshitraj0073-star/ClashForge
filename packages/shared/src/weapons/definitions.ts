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
 * - War Hammer: slow windup, brutal damage, devastating guard-break pressure.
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
  war_hammer: {
    id: "war_hammer",
    name: "War Hammer",
    shortName: "HAMMER",
    tagline: "Heavy impact · Extended reach · Crushing guard-break",
    accentHex: "#f59e0b",
    blockReduction: 0.7,
    parryStaggerMs: 1050,
    moveSpeedMultiplier: 0.91,
    dodgeCooldownMultiplier: 1.15,
    attacks: {
      light: {
        startupMs: 240,
        activeMs: 130,
        recoveryMs: 310,
        damage: 22,
        chipDamage: 5,
        staminaCost: 19,
        range: 2.55,
        arcDegrees: 115,
        knockback: 4.8,
        guardDamage: 28,
        hitStunMs: 320,
      },
      heavy: {
        startupMs: 420,
        activeMs: 160,
        recoveryMs: 460,
        damage: 38,
        chipDamage: 10,
        staminaCost: 34,
        range: 2.85,
        arcDegrees: 135,
        knockback: 7.4,
        guardDamage: 52,
        hitStunMs: 460,
      },
    },
  },
};

export const WEAPON_LIST: WeaponDefinition[] = [
  WEAPON_DEFINITIONS.sword_shield,
  WEAPON_DEFINITIONS.war_hammer,
];

export function getWeaponDefinition(id: WeaponId): WeaponDefinition {
  return WEAPON_DEFINITIONS[id];
}
