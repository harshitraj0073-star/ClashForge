import type { CharacterClassId } from "@clashforge/shared";

export interface WeaponFitConfig {
  swordScale: number;
  shieldScale: number;
  greatSwordScale: number;
  /** Outward offset (meters) for the kite shield along the forearm normal so it sits flush. */
  shieldInset: number;
  /** Forward offset (meters) from right wrist along forearm axis into the closed palm. */
  gripForwardOffset: number;
}

/**
 * Single source of truth for Sword, Shield & Great Sword fit across LobbyHeroScene and FighterMesh.
 */
export const WEAPON_FIT: Record<CharacterClassId, WeaponFitConfig> = {
  duelist: {
    swordScale: 0.9,
    shieldScale: 0.86,
    greatSwordScale: 0.9,
    shieldInset: 0.015,
    gripForwardOffset: 0.035,
  },
  vanguard: {
    swordScale: 1.0,
    shieldScale: 1.0,
    greatSwordScale: 1.0,
    shieldInset: 0.025,
    gripForwardOffset: 0.05,
  },
  juggernaut: {
    swordScale: 1.14,
    shieldScale: 1.14,
    greatSwordScale: 1.14,
    shieldInset: 0.03,
    gripForwardOffset: 0.06,
  },
};

export function getWeaponFit(classId: CharacterClassId | undefined | null): WeaponFitConfig {
  if (classId && classId in WEAPON_FIT) {
    return WEAPON_FIT[classId];
  }
  return WEAPON_FIT.vanguard;
}
