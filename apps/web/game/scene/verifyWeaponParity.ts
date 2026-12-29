import * as THREE from "three";
import type { CharacterClassId } from "@clashforge/shared";
import { findMixamoBone } from "./attachWeapons";

/** Palm centres in hand-joint axes, metres at class scale 1. Must match bake_sockets.py. */
const PALM: Record<CharacterClassId, [number, number, number]> = {
  duelist: [0, 0.092, 0.028],
  vanguard: [0, 0.082, 0.03],
  juggernaut: [0, 0.135, 0.038],
};

/**
 * Compares each held weapon's grip origin with the palm point on the live bone.
 * Call after attachWeaponsToRig, at any animation frame:
 *   console.table(verifyWeaponParity(rig.knightRoot, classId))
 */
export function verifyWeaponParity(knightRoot: THREE.Object3D, classId: CharacterClassId) {
  knightRoot.updateWorldMatrix(true, true);
  const rootScale = knightRoot.getWorldScale(new THREE.Vector3()).x;
  return (["socket_sword_r", "socket_greatsword_r"] as const).map((name) => {
    const socket = knightRoot.getObjectByName(name);
    const bone = findMixamoBone(knightRoot, "RightHand");
    if (!socket || !bone) throw new Error(`[parity] missing ${name} or RightHand`);
    const boneScale = bone.getWorldScale(new THREE.Vector3()).x / rootScale;
    const palm = bone.localToWorld(new THREE.Vector3(...PALM[classId]).divideScalar(boneScale));
    const grip = socket.getWorldPosition(new THREE.Vector3());
    const errorCm = (grip.distanceTo(palm) / rootScale) * 100;
    return { socket: name, errorCm: +errorCm.toFixed(3), pass: errorCm < 1 };
  });
}
