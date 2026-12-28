import type { CharacterClassId } from "@clashforge/shared";

export interface GauntletFitConfig {
  /** Non-uniform [width, length, thickness] scale derived from measured Mixamo hand bbox. */
  scale: readonly [number, number, number];
  /** Slight forward offset (meters) along the fist axis so bare knuckles stay encased. */
  forwardOffset: number;
  /** Local bone-space rotation [rx, ry, rz] (radians) aligning gauntlet +Y to Hand bone. */
  localRotR: readonly [number, number, number];
  localRotL: readonly [number, number, number];
}

/**
 * Single source of truth for Iron Gauntlets fitting across LobbyHeroScene and FighterMesh.
 * Derived from blender/scripts/measure_character_hands.py:
 *   raw iron_gauntlets.glb bbox: 0.2962 m (X) × 0.3720 m (Y len) × 0.2391 m (Z thick)
 *   duelist (Maria):             0.121 m × 0.205 m × 0.117 m
 *   vanguard (Paladin):          0.126 m × 0.195 m × 0.091 m
 *   juggernaut (Castle Guard):   0.261 m × 0.367 m × 0.231 m
 */
export const GAUNTLET_FIT: Record<CharacterClassId, GauntletFitConfig> = {
  duelist: {
    scale: [0.56, 0.72, 0.64],
    forwardOffset: 0.025,
    localRotR: [0, 0, 0],
    localRotL: [0, 0, 0],
  },
  vanguard: {
    scale: [0.68, 0.78, 0.72],
    forwardOffset: 0.035,
    localRotR: [0, 0, 0],
    localRotL: [0, 0, 0],
  },
  juggernaut: {
    scale: [1.02, 1.1, 1.1],
    forwardOffset: 0.045,
    localRotR: [0, 0, 0],
    localRotL: [0, 0, 0],
  },
};

export function getGauntletFit(classId: CharacterClassId | undefined | null): GauntletFitConfig {
  if (classId && classId in GAUNTLET_FIT) {
    return GAUNTLET_FIT[classId];
  }
  return GAUNTLET_FIT.vanguard;
}
