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
  const smoothLookAt = useMemo(() => new THREE.Vector3(0, 1.2, 0), []);
  const targetLookAt = useMemo(() => new THREE.Vector3(0, 1.2, 0), []);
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
      // Read local.x/local.z directly so camera tracks the exact same position as FighterMesh (zero phase-lag jitter)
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

      // Single clean angle damp (1 - exp(-8 * dt)), clamped max turn rate 2.4 rad/s
      if (!initializedRef.done) {
        smoothFwd.set(dx, dz);
      } else {
        const curAngle = Math.atan2(smoothFwd.y, smoothFwd.x);
        const tgtAngle = Math.atan2(dz, dx);
        let diff = tgtAngle - curAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const maxStep = 2.4 * dt;
        const step = Math.max(-maxStep, Math.min(maxStep, diff * (1 - Math.exp(-8 * dt))));
        const nextAngle = curAngle + step;
        smoothFwd.set(Math.cos(nextAngle), Math.sin(nextAngle));
      }

      const fx = smoothFwd.x;
      const fz = smoothFwd.y;
      // Right vector = cross(fwd, up) = (-fz, 0, fx)
      const rightX = -fz;
      const rightZ = fx;

      // Edge-aware elevation: keep behindDist >= 2.8m and lift Y cleanly (2.4m -> 4.1m) near the ring edge
      const localRad = Math.hypot(local.x, local.z);
      const edgeT = Math.max(0, Math.min(1, (localRad - 4.8) / 2.6));
      const behindDist = Math.max(2.8, 4.6 - edgeT * 1.4);
      targetCamY = 2.4 + edgeT * 1.7;

      targetCamX = local.x - fx * behindDist + rightX * 0.65;
      targetCamZ = local.z - fz * behindDist + rightZ * 0.65;

      // Clamp radius strictly inside pillar ring while lifting height slightly if clamped
      const camRad = Math.hypot(targetCamX, targetCamZ);
      if (camRad > MAX_CAM_RADIUS) {
        const k = MAX_CAM_RADIUS / camRad;
        targetCamX *= k;
        targetCamZ *= k;
        targetCamY = Math.max(targetCamY, 3.6);
      }

      // Keep local knight framed in the lower-center third (local * 0.48 + opp * 0.52)
      targetLookAt.set(
        local.x * 0.48 + opp.x * 0.52,
        1.15 - edgeT * 0.1,
        local.z * 0.48 + opp.z * 0.52,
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
      // Tight frame-rate-independent damping for locked-in A/D strafing at 60 FPS
      const posAlpha = 1 - Math.exp(-18 * dt);
      const lookAlpha = 1 - Math.exp(-16 * dt);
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
