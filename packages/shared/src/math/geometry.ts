import { ARENA_RADIUS, FIGHTER_RADIUS } from "../constants/arena.js";
import type { Vec2XZ } from "../types/game.js";

export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function angleBetween(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(toZ - fromZ, toX - fromX);
}

export function distanceXZ(ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.hypot(dx, dz);
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function clampVectorLength(x: number, z: number, maxLen = 1): Vec2XZ {
  const len = Math.hypot(x, z);
  if (len <= maxLen || len === 0) {
    return { x, z };
  }
  const scale = maxLen / len;
  return { x: x * scale, z: z * scale };
}

/**
 * Keeps a fighter's center strictly inside the circular arena boundary,
 * accounting for the fighter capsule radius.
 */
export function clampToArena(x: number, z: number, radius = ARENA_RADIUS, entityRadius = FIGHTER_RADIUS): Vec2XZ {
  const maxDist = Math.max(0, radius - entityRadius);
  const dist = Math.hypot(x, z);
  if (dist <= maxDist || dist === 0) {
    return { x, z };
  }
  const scale = maxDist / dist;
  return { x: x * scale, z: z * scale };
}

/**
 * Separates two overlapping fighter capsules symmetrically along their axis.
 */
export function separateFighters(
  a: { x: number; z: number },
  b: { x: number; z: number },
  minDist = FIGHTER_RADIUS * 2,
): void {
  let dx = b.x - a.x;
  let dz = b.z - a.z;
  let dist = Math.hypot(dx, dz);

  if (dist >= minDist) return;

  if (dist < 1e-5) {
    dx = 1;
    dz = 0;
    dist = 1;
  }

  const overlap = (minDist - dist) * 0.5;
  const nx = dx / dist;
  const nz = dz / dist;

  a.x -= nx * overlap;
  a.z -= nz * overlap;
  b.x += nx * overlap;
  b.z += nz * overlap;

  const ca = clampToArena(a.x, a.z);
  const cb = clampToArena(b.x, b.z);
  a.x = ca.x;
  a.z = ca.z;
  b.x = cb.x;
  b.z = cb.z;
}

/**
 * Sector/arc melee hit test in the XZ plane.
 * Accounts for defender's capsule radius so swings feel fair at edge range.
 */
export function isInHitArc(
  attacker: { x: number; z: number; facing: number },
  defender: { x: number; z: number },
  range: number,
  arcDegrees: number,
  defenderRadius = FIGHTER_RADIUS,
): boolean {
  const dist = distanceXZ(attacker.x, attacker.z, defender.x, defender.z);
  if (dist > range + defenderRadius) {
    return false;
  }
  // Point-blank hits always connect regardless of tiny angle variance.
  if (dist <= defenderRadius * 1.15) {
    return true;
  }
  const toTarget = angleBetween(attacker.x, attacker.z, defender.x, defender.z);
  const diff = Math.abs(normalizeAngle(toTarget - attacker.facing));
  const halfArcRad = ((arcDegrees * Math.PI) / 180) * 0.5;
  return diff <= halfArcRad;
}
