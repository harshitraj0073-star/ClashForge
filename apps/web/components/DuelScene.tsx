"use client";

import { useEffect } from "react";
import * as THREE from "three";
import { useFrame, useThree, Canvas } from "@react-three/fiber";
import type { FighterState } from "@clashforge/shared";
import { ArenaEnvironment } from "@/game/scene/ArenaEnvironment";
import type { ArenaId } from "@/game/scene/arenaRegistry";
import { CombatVfx } from "@/game/scene/CombatVfx";
import { DuelCamera } from "@/game/scene/DuelCamera";
import type { CameraMode } from "@/game/scene/DuelCamera";
import { FighterMesh } from "@/game/scene/FighterMesh";
import { HitSectorDebug } from "@/game/scene/HitSectorDebug";
import { SwingTrail } from "@/game/scene/SwingTrail";
import type { CombatVfxEvent } from "@/game/scene/types";
import type { ShadowQuality } from "@/lib/settingsStore";

interface SceneContentProps {
  f0Ref: React.MutableRefObject<FighterState>;
  f1Ref: React.MutableRefObject<FighterState>;
  hitStopRef: React.MutableRefObject<number>;
  shakeRef: React.MutableRefObject<number>;
  vfxEventsRef: React.MutableRefObject<CombatVfxEvent[]>;
  localSlot?: 0 | 1;
  cameraMode?: CameraMode;
  resolutionScale?: number;
  shadowQuality?: ShadowQuality;
  fov?: number;
  slot0Color?: string;
  slot1Color?: string;
  showHitDebug?: boolean;
  arenaId?: ArenaId;
  onFrame?: (deltaSec: number) => void;
}

function CameraFovSync({ fov }: { fov: number }) {
  const { camera } = useThree();
  useEffect(() => {
    const persp = camera as THREE.PerspectiveCamera;
    if (typeof persp.fov === "number" && persp.fov !== fov) {
      persp.fov = fov;
      persp.updateProjectionMatrix();
    }
  }, [camera, fov]);
  return null;
}

function SceneContent({
  f0Ref,
  f1Ref,
  hitStopRef,
  shakeRef,
  vfxEventsRef,
  localSlot = 0,
  cameraMode = "third_person",
  shadowQuality = "high",
  fov = 48,
  slot0Color,
  slot1Color,
  showHitDebug = false,
  arenaId = "colosseum",
  onFrame,
}: SceneContentProps) {
  useFrame((_state, delta) => {
    const clamped = Math.min(delta, 0.05);
    if (hitStopRef.current > 0) {
      hitStopRef.current = Math.max(0, hitStopRef.current - clamped);
    }
    onFrame?.(clamped);
  });

  return (
    <>
      <CameraFovSync fov={fov} />
      <directionalLight position={[0, 7.5, -10]} intensity={0.65} color="#dbeafe" />
      <ArenaEnvironment shadowQuality={shadowQuality} arenaId={arenaId} />
      <FighterMesh slot={0} stateRef={f0Ref} hitStopRef={hitStopRef} teamColor={slot0Color} />
      <FighterMesh slot={1} stateRef={f1Ref} hitStopRef={hitStopRef} teamColor={slot1Color} />
      <SwingTrail slot={0} stateRef={f0Ref} />
      <SwingTrail slot={1} stateRef={f1Ref} />
      {showHitDebug && <HitSectorDebug f0Ref={f0Ref} f1Ref={f1Ref} />}
      <CombatVfx eventsRef={vfxEventsRef} />
      <DuelCamera
        f0Ref={f0Ref}
        f1Ref={f1Ref}
        shakeRef={shakeRef}
        localSlot={localSlot}
        mode={cameraMode}
      />
    </>
  );
}

export function DuelScene(props: SceneContentProps) {
  const resScale = props.resolutionScale ?? 1.0;
  const shadowsProp = props.shadowQuality === "off" ? false : "percentage";
  const initialFov = props.fov ?? 48;

  return (
    <div
      className="arena-canvas-container h-full w-full bg-[#c7d8e8]"
      onContextMenu={(e) => e.preventDefault()}
    >
      <Canvas
        shadows={shadowsProp}
        dpr={[Math.max(0.5, resScale), Math.max(0.75, resScale * 2)]}
        gl={{
          antialias: true,
          alpha: false,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
        camera={{ fov: initialFov, near: 0.1, far: 120, position: [-7.5, 2.35, 0.65] }}
      >
        <SceneContent {...props} />
      </Canvas>
    </div>
  );
}
