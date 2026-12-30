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
  const outerWedgeMeshRef = useRef<THREE.Mesh>(null);
  const outerWedgeMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const geomKeyRef = useRef<string>("");
  const currentGeomRef = useRef<THREE.CircleGeometry | null>(null);
  const currentOuterGeomRef = useRef<THREE.CircleGeometry | null>(null);

  useEffect(() => {
    return () => {
      if (currentGeomRef.current) {
        currentGeomRef.current.dispose();
        currentGeomRef.current = null;
      }
      if (currentOuterGeomRef.current) {
        currentOuterGeomRef.current.dispose();
        currentOuterGeomRef.current = null;
      }
    };
  }, []);

  useFrame(() => {
    const f = stateRef.current;
    const group = groupRef.current;
    const wedgeMesh = wedgeMeshRef.current;
    const wedgeMat = wedgeMatRef.current;
    const outerWedgeMesh = outerWedgeMeshRef.current;
    const outerWedgeMat = outerWedgeMatRef.current;
    if (!group || !wedgeMesh || !wedgeMat || !outerWedgeMesh || !outerWedgeMat) return;

    group.position.set(f.x, DEBUG_Y, f.z);
    group.rotation.y = -f.facing;

    const isStartup = f.action === "ATTACK_STARTUP";
    const isActive = f.action === "ATTACK_ACTIVE";
    const attackKind = f.activeAttack;

    if ((!isStartup && !isActive) || !attackKind) {
      wedgeMesh.visible = false;
      outerWedgeMesh.visible = false;
      return;
    }

    const key = `${f.weapon}:${attackKind}`;
    if (key !== geomKeyRef.current) {
      const spec = getWeaponDefinition(f.weapon).attacks[attackKind];
      const halfArcRad = ((spec.arcDegrees * Math.PI) / 180) * 0.5;
      const nextGeom = new THREE.CircleGeometry(spec.range, 32, -halfArcRad, halfArcRad * 2);
      const nextOuterGeom = new THREE.CircleGeometry(
        spec.range + FIGHTER_RADIUS,
        32,
        -halfArcRad,
        halfArcRad * 2,
      );
      if (currentGeomRef.current) {
        currentGeomRef.current.dispose();
      }
      if (currentOuterGeomRef.current) {
        currentOuterGeomRef.current.dispose();
      }
      currentGeomRef.current = nextGeom;
      currentOuterGeomRef.current = nextOuterGeom;
      wedgeMesh.geometry = nextGeom;
      outerWedgeMesh.geometry = nextOuterGeom;
      geomKeyRef.current = key;
    }

    wedgeMesh.visible = true;
    outerWedgeMesh.visible = true;
    if (isActive) {
      wedgeMat.color.copy(SLOT_ACTIVE_WEDGE_COLORS[slot]);
      wedgeMat.opacity = 0.52;
      outerWedgeMat.color.copy(SLOT_ACTIVE_WEDGE_COLORS[slot]);
      outerWedgeMat.opacity = 0.2;
    } else {
      wedgeMat.color.copy(STARTUP_WEDGE_COLOR);
      wedgeMat.opacity = 0.35;
      outerWedgeMat.color.copy(STARTUP_WEDGE_COLOR);
      outerWedgeMat.opacity = 0.14;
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

      {/* Outer effective target-center hit boundary (spec.range + FIGHTER_RADIUS) */}
      <mesh ref={outerWedgeMeshRef} rotation={[-Math.PI / 2, 0, 0]} visible={false} renderOrder={10}>
        <meshBasicMaterial
          ref={outerWedgeMatRef}
          color="#f59e0b"
          transparent
          opacity={0.14}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Inner actual weapon reach wedge (spec.range) */}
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
