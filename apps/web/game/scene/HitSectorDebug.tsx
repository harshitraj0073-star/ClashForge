"use client";

import React, { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { FIGHTER_RADIUS, getWeaponDefinition } from "@clashforge/shared";
import type { FighterState } from "@clashforge/shared";

export interface HitSectorDebugProps {
  f0Ref: React.MutableRefObject<FighterState>;
  f1Ref: React.MutableRefObject<FighterState>;
}

const SLOT_RING_COLORS = {
  0: "#0284c7", // Royal Cobalt
  1: "#d97706", // Burnt Amber
} as const;

const SLOT_ACTIVE_WEDGE_COLORS = {
  0: new THREE.Color("#06b6d4"), // Bright Cyan
  1: new THREE.Color("#ef4444"), // Bright Crimson
} as const;

const STARTUP_WEDGE_COLOR = new THREE.Color("#f59e0b"); // Amber translucent
const DEBUG_Y = 0.045;

function FighterHitDebug({
  slot,
  stateRef,
}: {
  slot: 0 | 1;
  stateRef: React.MutableRefObject<FighterState>;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const wedgeMeshRef = useRef<THREE.Mesh>(null);
  const wedgeMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const geomKeyRef = useRef<string>("");
  const currentGeomRef = useRef<THREE.CircleGeometry | null>(null);

  useEffect(() => {
    return () => {
      if (currentGeomRef.current) {
        currentGeomRef.current.dispose();
        currentGeomRef.current = null;
      }
    };
  }, []);

  useFrame(() => {
    const f = stateRef.current;
    const group = groupRef.current;
    const wedgeMesh = wedgeMeshRef.current;
    const wedgeMat = wedgeMatRef.current;
    if (!group || !wedgeMesh || !wedgeMat) return;

    group.position.set(f.x, DEBUG_Y, f.z);
    group.rotation.y = -f.facing;

    const isStartup = f.action === "ATTACK_STARTUP";
    const isActive = f.action === "ATTACK_ACTIVE";
    const attackKind = f.activeAttack;

    if ((!isStartup && !isActive) || !attackKind) {
      wedgeMesh.visible = false;
      return;
    }

    const key = `${f.weapon}:${attackKind}`;
    if (key !== geomKeyRef.current) {
      const spec = getWeaponDefinition(f.weapon).attacks[attackKind];
      const halfArcRad = ((spec.arcDegrees * Math.PI) / 180) * 0.5;
      const nextGeom = new THREE.CircleGeometry(spec.range, 32, -halfArcRad, halfArcRad * 2);
      if (currentGeomRef.current) {
        currentGeomRef.current.dispose();
      }
      currentGeomRef.current = nextGeom;
      wedgeMesh.geometry = nextGeom;
      geomKeyRef.current = key;
    }

    wedgeMesh.visible = true;
    if (isActive) {
      wedgeMat.color.copy(SLOT_ACTIVE_WEDGE_COLORS[slot]);
      wedgeMat.opacity = 0.52;
    } else {
      wedgeMat.color.copy(STARTUP_WEDGE_COLOR);
      wedgeMat.opacity = 0.35;
    }
  });

  return (
    <group ref={groupRef} position={[0, DEBUG_Y, 0]}>
      {/* Ground collision radius ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={10}>
        <ringGeometry args={[FIGHTER_RADIUS - 0.04, FIGHTER_RADIUS, 40]} />
        <meshBasicMaterial
          color={SLOT_RING_COLORS[slot]}
          transparent
          opacity={0.75}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Attack hit-sector floor wedge (centered on +X, rotated flat into XZ) */}
      <mesh ref={wedgeMeshRef} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={11}>
        <meshBasicMaterial
          ref={wedgeMatRef}
          color="#f59e0b"
          transparent
          opacity={0.35}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}

export function HitSectorDebug({ f0Ref, f1Ref }: HitSectorDebugProps) {
  return (
    <group name="hit_sector_debug">
      <FighterHitDebug slot={0} stateRef={f0Ref} />
      <FighterHitDebug slot={1} stateRef={f1Ref} />
    </group>
  );
}
