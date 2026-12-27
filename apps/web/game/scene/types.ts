import type React from "react";
import type { CombatEventType, FighterState, WeaponId } from "@clashforge/shared";

export interface CombatVfxEvent {
  id: number;
  type: CombatEventType;
  weapon?: WeaponId;
  x: number;
  y: number;
  z: number;
  dirX?: number;
  dirZ?: number;
  isHeavy?: boolean;
  createdAtMs: number;
}

export interface CombatVfxProps {
  /** Mutable ref of active VFX events read directly in useFrame (zero React re-renders). */
  eventsRef: React.MutableRefObject<CombatVfxEvent[]>;
}

export interface SwingTrailProps {
  slot: 0 | 1;
  /** Mutable ref read directly in useFrame so zero React re-renders happen per frame. */
  stateRef: React.MutableRefObject<FighterState>;
}
