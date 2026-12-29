"use client";

import React, { Component, Suspense, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Environment, Lightformer, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { InstancedMesh, Mesh } from "three";
import { ARENA_RADIUS } from "@clashforge/shared";
import type { ShadowQuality } from "@/lib/settingsStore";

export interface ArenaEnvironmentProps {
  /** Radius in meters; sourced from @clashforge/shared (8.0m). */
  radius?: number;
  shadowQuality?: ShadowQuality;
}

const ARENA_MODEL_URL = "/models/arena.glb?v=pbr3";

// 6 brazier world positions in Three.js (+Y up; Three.js Z = -Blender Y)
const BRAZIER_ANGLES_DEG = [-26, 26, 74, 106, 154, 206] as const;
const BRAZIER_RADIUS = 8.72;
const BRAZIER_Y = 1.48;
const EMBERS_PER_BRAZIER = 6;
const TOTAL_EMBERS = BRAZIER_ANGLES_DEG.length * EMBERS_PER_BRAZIER;

interface ErrorBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class ArenaModelErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public render(): React.ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function GreyboxArenaFallback({ radius }: { radius: number }) {
  return (
    <group name="arena_greybox_fallback">
      <mesh position={[0, -0.55, 0]} receiveShadow>
        <cylinderGeometry args={[radius + 1.8, radius + 2.4, 0.9, 64]} />
        <meshStandardMaterial color="#b9a88e" roughness={0.92} metalness={0.04} />
      </mesh>
      <mesh position={[0, -0.08, 0]} receiveShadow>
        <cylinderGeometry args={[radius, radius + 0.15, 0.16, 64]} />
        <meshStandardMaterial color="#c7b79c" roughness={0.86} metalness={0.02} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[radius - 0.12, radius + 0.02, 64]} />
        <meshStandardMaterial color="#b45309" roughness={0.38} metalness={0.72} />
      </mesh>
    </group>
  );
}

/**
 * Lightweight animated ember sparks drifting gently above the 6 brazier bowls.
 * Zero per-frame allocations, zero React setState, clean geometry/material disposal.
 */
function BrazierEmbers({ scale }: { scale: number }) {
  const meshRef = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const geom = useMemo(() => new THREE.OctahedronGeometry(0.035, 0), []);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#fb923c",
        transparent: true,
        opacity: 0.85,
      }),
    [],
  );

  const seeds = useMemo(() => {
    const arr: Array<{
      bx: number;
      bz: number;
      phase: number;
      speed: number;
      radius: number;
      swirl: number;
    }> = [];
    BRAZIER_ANGLES_DEG.forEach((deg, bIdx) => {
      const rad = (deg * Math.PI) / 180;
      const bx = Math.cos(rad) * BRAZIER_RADIUS * scale;
      const bz = -Math.sin(rad) * BRAZIER_RADIUS * scale;
      for (let i = 0; i < EMBERS_PER_BRAZIER; i++) {
        const idx = bIdx * EMBERS_PER_BRAZIER + i;
        arr.push({
          bx,
          bz,
          phase: (idx * 0.37) % 1,
          speed: 0.32 + ((idx * 17) % 7) * 0.04,
          radius: 0.08 + ((idx * 13) % 5) * 0.045,
          swirl: ((idx % 2 === 0 ? 1 : -1) * (1.2 + (idx % 4) * 0.35)),
        });
      }
    });
    return arr;
  }, [scale]);

  useEffect(() => {
    return () => {
      geom.dispose();
      mat.dispose();
    };
  }, [geom, mat]);

  useFrame((state) => {
    const inst = meshRef.current;
    if (!inst) return;
    const t = state.clock.elapsedTime;
    for (let i = 0; i < TOTAL_EMBERS; i++) {
      const s = seeds[i]!;
      const life = (t * s.speed + s.phase) % 1;
      const y = BRAZIER_Y * scale + life * 1.15 * scale;
      const angle = t * s.swirl + s.phase * Math.PI * 2;
      const r = s.radius * (0.6 + life * 0.8);
      dummy.position.set(s.bx + Math.cos(angle) * r, y, s.bz + Math.sin(angle) * r);
      const shrink = Math.sin(life * Math.PI);
      dummy.scale.setScalar(Math.max(0.001, shrink * 1.1));
      dummy.rotation.set(t * 2 + i, t * 1.5, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[geom, mat, TOTAL_EMBERS]}
      frustumCulled={false}
      name="arena_brazier_ember_particles"
    />
  );
}

function BlenderArenaMesh({ radius }: { radius: number }) {
  const { scene } = useGLTF(ARENA_MODEL_URL);

  const clonedScene = useMemo(() => {
    const clone = scene.clone(true);
    clone.traverse((child) => {
      if ((child as Mesh).isMesh) {
        const mesh = child as Mesh;
        const name = mesh.name.toLowerCase();
        const isNoCast =
          name.includes("ember") ||
          name.includes("rim") ||
          name.includes("inlay") ||
          name.includes("floor");
        mesh.receiveShadow = !name.includes("ember");
        mesh.castShadow = !isNoCast;
      }
    });
    return clone;
  }, [scene]);

  const scale = radius / ARENA_RADIUS;

  return (
    <group>
      <primitive
        object={clonedScene}
        name="arena_blender_glb"
        scale={[scale, scale, scale]}
      />
      <BrazierEmbers scale={scale} />
    </group>
  );
}

/**
 * Sunlit golden-hour medieval sandstone colosseum loaded from Blender arena.glb,
 * with Suspense + ErrorBoundary fallback to a matching sandstone greybox deck.
 */
export function ArenaEnvironment({
  radius = ARENA_RADIUS,
  shadowQuality = "high",
}: ArenaEnvironmentProps) {
  const shadowRes: [number, number] =
    shadowQuality === "medium" ? [1024, 1024] : [2048, 2048];
  const castShadows = shadowQuality !== "off";

  return (
    <group name="arena_environment_root">
      <color attach="background" args={["#c7d8e8"]} />
      <fog attach="fog" args={["#dfd4c2", 22, 58]} />

      {/* Zero-CDN procedural IBL environment so high-metalness Paladin armor & weapons gleam in daylight */}
      <Environment resolution={256} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.6}
          color="#fff4dc"
          position={[8, 12, 8]}
          scale={[16, 16, 1]}
          target={[0, 0, 0]}
        />
        <Lightformer
          form="ring"
          intensity={1.6}
          color="#a8ccf0"
          position={[0, 14, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={24}
        />
        <Lightformer
          form="rect"
          intensity={1.15}
          color="#d4bfa0"
          position={[0, -6, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[26, 26, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.2}
          color="#dbeafe"
          position={[-10, 5, -10]}
          scale={[14, 8, 1]}
          target={[0, 1, 0]}
        />
      </Environment>

      {/* Warm afternoon golden-hour daylight lighting rig */}
      <hemisphereLight args={["#bfd7ed", "#9c876c", 0.95]} />
      <directionalLight
        key={shadowQuality}
        position={[11, 14, 9]}
        intensity={2.25}
        color="#fff1d6"
        castShadow={castShadows}
        shadow-mapSize={shadowRes}
        shadow-normalBias={0.03}
        shadow-bias={-0.0004}
        shadow-camera-left={-11}
        shadow-camera-right={11}
        shadow-camera-top={11}
        shadow-camera-bottom={-11}
      />
      <directionalLight position={[-10, 7, -10]} intensity={0.65} color="#cfe2f3" />

      <ArenaModelErrorBoundary fallback={<GreyboxArenaFallback radius={radius} />}>
        <Suspense fallback={<GreyboxArenaFallback radius={radius} />}>
          <BlenderArenaMesh radius={radius} />
        </Suspense>
      </ArenaModelErrorBoundary>
    </group>
  );
}

useGLTF.preload(ARENA_MODEL_URL);
