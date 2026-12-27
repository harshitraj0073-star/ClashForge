"use client";

import { useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { ARENA_RADIUS } from "@clashforge/shared";
import type { FighterState } from "@clashforge/shared";

export type CameraMode = "third_person" | "classic";

export interface DuelCameraProps {
  f0Ref: React.MutableRefObject<FighterState>;
  f1Ref: React.MutableRefObject<FighterState>;
  shakeRef: React.MutableRefObject<number>;
  localSlot?: 0 | 1;
  mode?: CameraMode;
}

const MAX_CAM_RADIUS = ARENA_RADIUS - 0.15; // 7.85m: strictly inside the colosseum pillar ring

/**
 * Buttery-smooth Elden Ring-style Over-the-Shoulder Third-Person Lock-On Camera (default)
 * with frame-rate-independent exponential damping and continuous edge clamping (zero A/D jitter).
 */
export function DuelCamera({
  f0Ref,
  f1Ref,
  shakeRef,
  localSlot = 0,
  mode = "third_person",
}: DuelCameraProps) {
  const { camera } = useThree();
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 1.25, 0), []);
  const targetLookAt = useMemo(() => new THREE.Vector3(0, 1.25, 0), []);
  const smoothFwd = useMemo(() => new THREE.Vector2(1, 0), []);
  const initializedRef = useMemo(() => ({ done: false }), []);

  useFrame((_state, delta) => {
    const dt = Math.min(delta, 0.05);
    const f0 = f0Ref.current;
    const f1 = f1Ref.current;
    const local = localSlot === 0 ? f0 : f1;
    const opp = localSlot === 0 ? f1 : f0;

    let targetCamX: number;
    let targetCamY: number;
    let targetCamZ: number;

    if (mode === "third_person") {
      let dx = opp.x - local.x;
      let dz = opp.z - local.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        dx /= dist;
        dz /= dist;
      } else {
        dx = Math.cos(local.facing);
        dz = Math.sin(local.facing);
      }

      // Smooth horizontal forward vector slightly so A/D orbiting is buttery-smooth
      if (!initializedRef.done) {
        smoothFwd.set(dx, dz);
      } else {
        const fwdAlpha = 1 - Math.exp(-10 * dt);
        smoothFwd.x += (dx - smoothFwd.x) * fwdAlpha;
        smoothFwd.y += (dz - smoothFwd.y) * fwdAlpha;
        const fl = Math.hypot(smoothFwd.x, smoothFwd.y);
        if (fl > 1e-4) {
          smoothFwd.x /= fl;
          smoothFwd.y /= fl;
        }
      }

      const fx = smoothFwd.x;
      const fz = smoothFwd.y;
      // Right vector = cross(fwd, up) = (-fz, 0, fx)
      const rightX = -fz;
      const rightZ = fx;

      // Continuous edge smoothing: shorten behindDist (4.6m -> 2.8m) & lift height (2.35m -> 3.2m)
      const localRad = Math.hypot(local.x, local.z);
      const edgeT = Math.max(0, Math.min(1, (localRad - 5.2) / 2.2));
      const behindDist = 4.6 - edgeT * 1.8;
      targetCamY = 2.35 + edgeT * 0.85;

      targetCamX = local.x - fx * behindDist + rightX * 0.65;
      targetCamZ = local.z - fz * behindDist + rightZ * 0.65;

      // Smooth continuous radius clamp strictly inside colosseum pillar ring (zero tangent flipping)
      const camRad = Math.hypot(targetCamX, targetCamZ);
      if (camRad > MAX_CAM_RADIUS) {
        const k = MAX_CAM_RADIUS / camRad;
        targetCamX *= k;
        targetCamZ *= k;
      }

      const midX = (local.x + opp.x) * 0.5;
      const midZ = (local.z + opp.z) * 0.5;
      const ox = opp.x * 0.75 + midX * 0.25;
      const oz = opp.z * 0.75 + midZ * 0.25;
      const pull = edgeT * 0.45;
      targetLookAt.set(
        ox * (1 - pull) + local.x * pull,
        1.25 - pull * 0.12,
        oz * (1 - pull) + local.z * pull,
      );
    } else {
      const midX = (f0.x + f1.x) * 0.5;
      const midZ = (f0.z + f1.z) * 0.5;
      const sep = Math.hypot(f1.x - f0.x, f1.z - f0.z);

      const dist = Math.max(8.5, Math.min(14.5, 7.6 + sep * 0.95));
      const height = Math.max(6.4, Math.min(10.5, 5.8 + sep * 0.55));

      targetCamX = midX * 0.55;
      targetCamY = height;
      targetCamZ = midZ * 0.4 + dist;
      targetLookAt.set(midX * 0.65, 0.95, midZ * 0.55);
    }

    if (!initializedRef.done) {
      camera.position.set(targetCamX, targetCamY, targetCamZ);
      smoothLookAt.copy(targetLookAt);
      initializedRef.done = true;
    } else {
      // Frame-rate-independent exponential damping
      const posAlpha = 1 - Math.exp(-8 * dt);
      const lookAlpha = 1 - Math.exp(-10 * dt);
      camera.position.x += (targetCamX - camera.position.x) * posAlpha;
      camera.position.y += (targetCamY - camera.position.y) * posAlpha;
      camera.position.z += (targetCamZ - camera.position.z) * posAlpha;
      smoothLookAt.lerp(targetLookAt, lookAlpha);
    }

    // Client-only impact camera shake decay
    if (shakeRef.current > 0.001) {
      const mag = shakeRef.current * 0.24;
      camera.position.x += (Math.random() - 0.5) * mag;
      camera.position.y += (Math.random() - 0.5) * mag * 0.7;
      shakeRef.current = Math.max(0, shakeRef.current - dt * 4.5);
    }

    camera.lookAt(smoothLookAt);
  });

  return null;
}
