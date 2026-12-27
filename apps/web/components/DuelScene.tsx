"use client";

import { useFrame, Canvas } from "@react-three/fiber";
import type { FighterState } from "@clashforge/shared";
import { ArenaEnvironment } from "@/game/scene/ArenaEnvironment";
import { CombatVfx } from "@/game/scene/CombatVfx";
import { DuelCamera } from "@/game/scene/DuelCamera";
import type { CameraMode } from "@/game/scene/DuelCamera";
import { FighterMesh } from "@/game/scene/FighterMesh";
import { SwingTrail } from "@/game/scene/SwingTrail";
import type { CombatVfxEvent } from "@/game/scene/types";

interface SceneContentProps {
  f0Ref: React.MutableRefObject<FighterState>;
  f1Ref: React.MutableRefObject<FighterState>;
  hitStopRef: React.MutableRefObject<number>;
  shakeRef: React.MutableRefObject<number>;
  vfxEventsRef: React.MutableRefObject<CombatVfxEvent[]>;
  localSlot?: 0 | 1;
  cameraMode?: CameraMode;
  onFrame?: (deltaSec: number) => void;
}

function SceneContent({
  f0Ref,
  f1Ref,
  hitStopRef,
  shakeRef,
  vfxEventsRef,
  localSlot = 0,
  cameraMode = "third_person",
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
      <color attach="background" args={["#c7d8e8"]} />
      <fog attach="fog" args={["#dfd4c2", 22, 58]} />
      <directionalLight position={[0, 7.5, -10]} intensity={0.6} color="#dbeafe" />
      <ArenaEnvironment />
      <FighterMesh slot={0} stateRef={f0Ref} hitStopRef={hitStopRef} />
      <FighterMesh slot={1} stateRef={f1Ref} hitStopRef={hitStopRef} />
      <SwingTrail slot={0} stateRef={f0Ref} />
      <SwingTrail slot={1} stateRef={f1Ref} />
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
  return (
    <div
      className="arena-canvas-container h-full w-full bg-[#c7d8e8]"
      onContextMenu={(e) => e.preventDefault()}
    >
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: false }}
        camera={{ fov: 48, near: 0.1, far: 120, position: [-7.5, 2.35, 0.65] }}
      >
        <SceneContent {...props} />
      </Canvas>
    </div>
  );
}
