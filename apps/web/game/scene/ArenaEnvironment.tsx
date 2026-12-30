"use client";

import React, { Component, Suspense, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Environment, Lightformer, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { InstancedMesh, Mesh } from "three";
import { ARENA_RADIUS } from "@clashforge/shared";
import type { ShadowQuality } from "@/lib/settingsStore";
import { ARENA_REGISTRY, getArenaConfig } from "@/game/scene/arenaRegistry";
import type { ArenaConfig, ArenaId } from "@/game/scene/arenaRegistry";

export interface ArenaEnvironmentProps {
  /** Radius in meters; sourced from @clashforge/shared (8.0m). */
  radius?: number;
  shadowQuality?: ShadowQuality;
  arenaId?: ArenaId;
}

const ARENA_MODEL_URL = ARENA_REGISTRY.colosseum.modelUrl;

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

const TOTAL_SNOW = 220;
const BLIZZARD_PERIOD_SEC = 35;
const AURORA_GREEN = new THREE.Color("#34d399");
const AURORA_CYAN = new THREE.Color("#65dfff");
const AURORA_BLUE = new THREE.Color("#3b82f6");
const _auroraScratch = new THREE.Color();

/**
 * Lightweight falling snow for Frostfall Citadel with a gentle ~35s dynamic blizzard swell.
 * Sparser in the central r < 5.5m duel zone so fighters and attack telegraphs stay crystal clear.
 * Zero per-frame allocations.
 */
function SnowParticles({ scale }: { scale: number }) {
  const meshRef = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const geom = useMemo(() => new THREE.OctahedronGeometry(0.03, 0), []);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#e9f4ff",
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      }),
    [],
  );

  const seeds = useMemo(() => {
    const arr: Array<{ x: number; z: number; phase: number; speed: number; drift: number; size: number }> = [];
    for (let i = 0; i < TOTAL_SNOW; i++) {
      // Keep central r < 5.5m duel zone sparse (~12% of flakes); concentrate rest along outer ring
      const ang = (i * 2.39996) % (Math.PI * 2);
      const u = (i * 0.6180339) % 1;
      const r = (i % 8 === 0 ? 1.8 + u * 3.7 : 5.5 + Math.sqrt(u) * 9.0) * scale;
      arr.push({
        x: Math.cos(ang) * r,
        z: Math.sin(ang) * r,
        phase: (i * 0.19) % 1,
        speed: 0.12 + (i % 7) * 0.018,
        drift: 0.35 + (i % 5) * 0.14,
        size: 0.7 + (i % 4) * 0.22,
      });
    }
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
    // Gentle ~35s blizzard swell modulating drift amplitude & opacity
    const swell = 0.5 + 0.5 * Math.sin(t * ((Math.PI * 2) / BLIZZARD_PERIOD_SEC));
    const driftAmp = 0.45 + swell * 0.65;
    const speedBoost = 1.0 + swell * 0.25;
    mat.opacity = 0.58 + swell * 0.24;

    for (let i = 0; i < TOTAL_SNOW; i++) {
      const s = seeds[i]!;
      const fall = (t * s.speed * speedBoost + s.phase) % 1;
      const y = (1 - fall) * 11.5 * scale;
      const wx = s.x + Math.sin(t * s.drift + s.phase * 6.28) * driftAmp;
      const wz = s.z + Math.cos(t * s.drift * 0.8 + s.phase * 6.28) * driftAmp;
      dummy.position.set(wx, y, wz);
      dummy.scale.setScalar(s.size * Math.sin(fall * Math.PI));
      dummy.rotation.set(t + i, t * 0.7, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[geom, mat, TOTAL_SNOW]}
      frustumCulled={false}
      name="arena_snow_particles"
    />
  );
}

/** Subtle northern aurora sky ribbon shimmering across green-cyan-blue behind Frostfall Citadel. */
function AuroraRibbon() {
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  useFrame((state) => {
    const mat = matRef.current;
    if (!mat) return;
    const t = state.clock.elapsedTime;
    const wave = 0.5 + 0.5 * Math.sin(t * 0.28);
    if (wave < 0.5) {
      _auroraScratch.copy(AURORA_GREEN).lerp(AURORA_CYAN, wave * 2);
    } else {
      _auroraScratch.copy(AURORA_CYAN).lerp(AURORA_BLUE, (wave - 0.5) * 2);
    }
    mat.color.copy(_auroraScratch);
    mat.opacity = 0.18 + Math.sin(t * 0.45) * 0.06;
  });
  return (
    <mesh position={[0, 14, -28]} rotation={[0.18, 0, 0.04]} name="frostfall_aurora">
      <planeGeometry args={[52, 8, 1, 1]} />
      <meshBasicMaterial
        ref={matRef}
        color="#65dfff"
        transparent
        opacity={0.2}
        depthWrite={false}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

const TOTAL_FORGE_EMBERS = 140;
const INFERNAL_HIDDEN_ARCHES = new Set([
  "if_overhead_arch_2",
  "if_overhead_arch_3",
  "if_overhead_arch_4",
  "if_overhead_arch_5",
  "if_overhead_arch_6",
]);

/**
 * Rising volcanic ember sparks around the outer Infernal Forge perimeter (r > 5.5m)
 * so the central duel circle stays crystal clear. Zero per-frame allocations.
 */
function ForgeEmbers({ scale }: { scale: number }) {
  const meshRef = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const geom = useMemo(() => new THREE.OctahedronGeometry(0.036, 0), []);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#fb923c",
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      }),
    [],
  );

  const seeds = useMemo(() => {
    const arr: Array<{ x: number; z: number; phase: number; speed: number; swirl: number; size: number }> = [];
    for (let i = 0; i < TOTAL_FORGE_EMBERS; i++) {
      const ang = (i * 2.39996) % (Math.PI * 2);
      const u = (i * 0.6180339) % 1;
      const r = (5.8 + Math.sqrt(u) * 7.8) * scale;
      arr.push({
        x: Math.cos(ang) * r,
        z: Math.sin(ang) * r,
        phase: (i * 0.23) % 1,
        speed: 0.14 + (i % 7) * 0.025,
        swirl: (i % 2 === 0 ? 1 : -1) * (0.6 + (i % 5) * 0.22),
        size: 0.65 + (i % 4) * 0.25,
      });
    }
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
    for (let i = 0; i < TOTAL_FORGE_EMBERS; i++) {
      const s = seeds[i]!;
      const life = (t * s.speed + s.phase) % 1;
      const y = (-0.6 + life * 9.5) * scale;
      const angle = t * s.swirl + s.phase * 6.28;
      const driftR = 0.28 + life * 0.55;
      dummy.position.set(s.x + Math.cos(angle) * driftR, y, s.z + Math.sin(angle) * driftR);
      dummy.scale.setScalar(Math.max(0.001, s.size * Math.sin(life * Math.PI)));
      dummy.rotation.set(t * 1.8 + i, t * 1.2, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[geom, mat, TOTAL_FORGE_EMBERS]}
      frustumCulled={false}
      name="arena_forge_ember_particles"
    />
  );
}

function BlenderArenaMesh({ radius, config }: { radius: number; config: ArenaConfig }) {
  const { scene } = useGLTF(config.modelUrl);
  const crystalMatsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const furnaceMatsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const lavaMatsRef = useRef<THREE.MeshStandardMaterial[]>([]);

  const clonedScene = useMemo(() => {
    const clone = scene.clone(true);
    const crystals: THREE.MeshStandardMaterial[] = [];
    const furnaces: THREE.MeshStandardMaterial[] = [];
    const lavas: THREE.MeshStandardMaterial[] = [];
    const isInfernal = config.id === "infernal_forge";

    clone.traverse((child) => {
      if ((child as Mesh).isMesh) {
        const mesh = child as Mesh;
        const name = mesh.name.toLowerCase();
        const parentName = (mesh.parent?.name ?? "").toLowerCase();

        // Camera occlusion guard: hide center overhead arch slabs on Infernal Forge
        if (isInfernal && (INFERNAL_HIDDEN_ARCHES.has(name) || INFERNAL_HIDDEN_ARCHES.has(parentName))) {
          mesh.visible = false;
          return;
        }

        const isNoCast =
          name.includes("ember") ||
          name.includes("rim") ||
          name.includes("inlay") ||
          name.includes("floor");
        mesh.receiveShadow = !name.includes("ember");
        mesh.castShadow = !isNoCast;
        const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
        const matName = mat?.name?.toLowerCase() ?? "";
        if (mat && matName.includes("mat_ice_crystal")) {
          crystals.push(mat);
        } else if (mat && matName.includes("mat_furnace_glow")) {
          furnaces.push(mat);
        } else if (mat && matName.includes("mat_lava_flow")) {
          lavas.push(mat);
        }
      }
    });
    crystalMatsRef.current = crystals;
    furnaceMatsRef.current = furnaces;
    lavaMatsRef.current = lavas;
    return clone;
  }, [scene, config.id]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const crystals = crystalMatsRef.current;
    if (crystals.length > 0) {
      const pulse = 1.15 + Math.sin(t * 1.6) * 0.35;
      for (let i = 0; i < crystals.length; i++) {
        crystals[i]!.emissiveIntensity = pulse;
      }
    }
    const furnaces = furnaceMatsRef.current;
    if (furnaces.length > 0) {
      // Periodic furnace ignition pulse (visual-only)
      const base = Math.sin(t * 0.9);
      const ignition = Math.pow(Math.max(0, base), 4);
      const intensity = 1.05 + ignition * 0.85;
      for (let i = 0; i < furnaces.length; i++) {
        furnaces[i]!.emissiveIntensity = intensity;
      }
    }
    const lavas = lavaMatsRef.current;
    if (lavas.length > 0) {
      const swell = 1.1 + Math.sin(t * 0.55) * 0.25;
      for (let i = 0; i < lavas.length; i++) {
        lavas[i]!.emissiveIntensity = swell;
      }
    }
  });

  const scale = radius / ARENA_RADIUS;

  return (
    <group>
      <primitive
        object={clonedScene}
        name="arena_blender_glb"
        scale={[scale, scale, scale]}
      />
      {config.vfx.enabled && config.id === "colosseum" && <BrazierEmbers scale={scale} />}
      {config.vfx.enabled && config.id === "infernal_forge" && <ForgeEmbers scale={scale} />}
      {config.vfx.enabled && config.vfx.type === "snow" && (
        <>
          <SnowParticles scale={scale} />
          <AuroraRibbon />
        </>
      )}
    </group>
  );
}

/**
 * Data-driven medieval arena loader backed by arenaRegistry.ts (defaults to sunlit Colosseum),
 * with Suspense + ErrorBoundary fallback to a matching greybox deck.
 */
export function ArenaEnvironment({
  radius = ARENA_RADIUS,
  shadowQuality = "high",
  arenaId = "colosseum",
}: ArenaEnvironmentProps) {
  const config = getArenaConfig(arenaId);
  const shadowRes: [number, number] =
    shadowQuality === "medium" ? [1024, 1024] : [2048, 2048];
  const castShadows = config.shadows && shadowQuality !== "off";

  return (
    <group name="arena_environment_root">
      <color attach="background" args={[config.background]} />
      <fog attach="fog" args={[config.fog.color, config.fog.near, config.fog.far]} />

      {/* Zero-CDN procedural IBL environment so high-metalness Paladin armor & weapons gleam */}
      <Environment key={config.id} resolution={256} frames={1}>
        {config.id === "frostfall_citadel" ? (
          <>
            <Lightformer
              form="rect"
              intensity={2.4}
              color="#cfe8ff"
              position={[8, 12, 8]}
              scale={[16, 16, 1]}
              target={[0, 0, 0]}
            />
            <Lightformer
              form="ring"
              intensity={1.7}
              color="#65dfff"
              position={[0, 14, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={24}
            />
            <Lightformer
              form="rect"
              intensity={1.0}
              color="#3b5573"
              position={[0, -6, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[26, 26, 1]}
            />
            <Lightformer
              form="rect"
              intensity={0.55}
              color="#f59e0b"
              position={[-10, 5, -10]}
              scale={[14, 8, 1]}
              target={[0, 1, 0]}
            />
          </>
        ) : config.id === "infernal_forge" ? (
          <>
            <Lightformer
              form="rect"
              intensity={2.3}
              color="#ffddb5"
              position={[8, 12, 8]}
              scale={[16, 16, 1]}
              target={[0, 0, 0]}
            />
            <Lightformer
              form="ring"
              intensity={1.15}
              color="#fdba74"
              position={[0, 14, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={22}
            />
            <Lightformer
              form="rect"
              intensity={1.65}
              color="#f97316"
              position={[0, -6, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[26, 26, 1]}
            />
            <Lightformer
              form="rect"
              intensity={1.1}
              color="#94a3b8"
              position={[-10, 6, -10]}
              scale={[14, 8, 1]}
              target={[0, 1, 0]}
            />
          </>
        ) : (
          <>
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
          </>
        )}
      </Environment>

      {/* Lighting rig driven by arenaRegistry */}
      <hemisphereLight
        args={[
          config.lighting.hemiSky,
          config.lighting.hemiGround,
          config.lighting.ambientIntensity,
        ]}
      />
      <directionalLight
        key={`${config.id}-${shadowQuality}`}
        position={config.lighting.directionalPos}
        intensity={config.lighting.directionalIntensity}
        color={config.lighting.directionalColor}
        castShadow={castShadows}
        shadow-mapSize={shadowRes}
        shadow-normalBias={0.03}
        shadow-bias={-0.0004}
        shadow-camera-left={-11}
        shadow-camera-right={11}
        shadow-camera-top={11}
        shadow-camera-bottom={-11}
      />
      <directionalLight
        position={[-10, 7, -10]}
        intensity={config.lighting.rimIntensity}
        color={config.lighting.rimColor}
      />

      <ArenaModelErrorBoundary fallback={<GreyboxArenaFallback radius={radius} />}>
        <Suspense fallback={<GreyboxArenaFallback radius={radius} />}>
          <BlenderArenaMesh radius={radius} config={config} />
        </Suspense>
      </ArenaModelErrorBoundary>
    </group>
  );
}

useGLTF.preload(ARENA_MODEL_URL);
