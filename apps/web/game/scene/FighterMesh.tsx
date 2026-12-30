"use client";

import React, { Component, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { Group, Mesh } from "three";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  FIGHTER_HEIGHT,
  FIGHTER_RADIUS,
  getCharacterClass,
  getWeaponDefinition,
} from "@clashforge/shared";
import type { CharacterClassId, FighterActionState, FighterState, WeaponId } from "@clashforge/shared";
import { prepareCharacterMaterials, prepareWeaponMaterials } from "@/game/scene/attachWeapons";

export interface FighterMeshProps {
  slot: 0 | 1;
  /** Mutable ref read directly in useFrame so zero React re-renders happen per frame. */
  stateRef: React.MutableRefObject<FighterState>;
  /** Client-only hit-stop freeze signal (seconds remaining). */
  hitStopRef: React.MutableRefObject<number>;
  /** Optional Heraldry palette hex color overriding default slot color. */
  teamColor?: string;
  /** Character class controlling which rigged GLB is displayed (default vanguard). */
  classId?: CharacterClassId;
}

const CLASS_MODEL_URLS: Record<CharacterClassId, string> = {
  duelist: "/models/fighter_duelist.glb?v=pbr4",
  vanguard: "/models/fighter.glb?v=pbr1",
  juggernaut: "/models/fighter_juggernaut.glb?v=pbr5",
};
const SWORD_SHIELD_URL = "/models/sword_shield.glb?v=pbr3";
const GREAT_SWORD_URL = "/models/great_sword.glb?v=pbr3";
const IRON_GAUNTLETS_URL = "/models/iron_gauntlets.glb?v=pbr2";
const BATTLE_AXE_URL = "/models/battle_axe.glb?v=pbr1";

const WEAPON_MODEL_URLS: Record<WeaponId, string> = {
  sword_shield: SWORD_SHIELD_URL,
  great_sword: GREAT_SWORD_URL,
  iron_gauntlets: IRON_GAUNTLETS_URL,
  battle_axe: BATTLE_AXE_URL,
};

const WEAPON_SOCKET_MAP: Record<WeaponId, ReadonlyArray<{ meshName: string; socketName: string }>> = {
  sword_shield: [
    { meshName: "mesh_sword", socketName: "socket_sword_r" },
    { meshName: "mesh_shield", socketName: "socket_shield_l" },
  ],
  great_sword: [{ meshName: "mesh_great_sword", socketName: "socket_greatsword_r" }],
  // The mesh names are chirally swapped in iron_gauntlets.glb:
  // "mesh_gauntlet_l" has its thumb on +X, which is a right hand on this rig.
  iron_gauntlets: [
    { meshName: "mesh_gauntlet_l", socketName: "socket_gauntlet_r" },
    { meshName: "mesh_gauntlet_r", socketName: "socket_gauntlet_l" },
  ],
  battle_axe: [{ meshName: "mesh_battle_axe", socketName: "socket_battleaxe_r" }],
};

const TEAM_COLORS = {
  0: { primary: "#0284c7", ring: "#0284c7" }, // Royal Cobalt
  1: { primary: "#d97706", ring: "#d97706" }, // Burnt Amber
} as const;

const CLASS_SKILL_COLORS: Record<CharacterClassId, string> = {
  duelist: "#06b6d4", // Cyan
  vanguard: "#f59e0b", // Golden-amber
  juggernaut: "#ef4444", // Crimson
};

const LIGHT_TELEGRAPH_COLOR = new THREE.Color("#f59e0b");
const HEAVY_TELEGRAPH_COLOR_A = new THREE.Color("#ef4444");
const HEAVY_TELEGRAPH_COLOR_B = new THREE.Color("#f97316");
const _telegraphScratch = new THREE.Color();

interface TelegraphMaterialSnapshot {
  mat: THREE.MeshStandardMaterial;
  origEmissive: THREE.Color;
  origIntensity: number;
}

type BaseClipName =
  | "idle"
  | "walk"
  | "run"
  | "strafe_l"
  | "strafe_r"
  | "slash_light"
  | "slash_heavy"
  | "block_idle"
  | "parry"
  | "impact"
  | "death"
  | "victory";

type ClipName = BaseClipName | `hm_${BaseClipName}` | `bx_${BaseClipName}` | `ax_${BaseClipName}` | "bx_walk_back";

const ONCE_CLIPS = new Set<ClipName>([
  "death",
  "parry",
  "impact",
  "slash_light",
  "slash_heavy",
  "hm_death",
  "hm_parry",
  "hm_impact",
  "hm_slash_light",
  "hm_slash_heavy",
  "bx_death",
  "bx_parry",
  "bx_impact",
  "bx_slash_light",
  "bx_slash_heavy",
  "ax_death",
  "ax_parry",
  "ax_impact",
  "ax_slash_light",
  "ax_slash_heavy",
]);

interface ErrorBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class FighterModelErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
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

function GreyboxFighterFallback({ slot, stateRef, hitStopRef, teamColor }: FighterMeshProps) {
  const rootRef = useRef<Group>(null);
  const primaryColor = teamColor ?? TEAM_COLORS[slot].primary;
  const capsuleLength = Math.max(0.4, FIGHTER_HEIGHT - FIGHTER_RADIUS * 2);

  useFrame(() => {
    const f = stateRef.current;
    if (!rootRef.current) return;
    rootRef.current.position.set(f.x, 0, f.z);
    rootRef.current.rotation.y = -f.facing;
    if (hitStopRef.current > 0) return;
  });

  return (
    <group ref={rootRef} name={`fighter_fallback_slot_${slot}`}>
      <mesh position={[0, FIGHTER_HEIGHT * 0.5, 0]} castShadow receiveShadow>
        <capsuleGeometry args={[FIGHTER_RADIUS * 0.68, capsuleLength * 0.9, 8, 16]} />
        <meshStandardMaterial color={primaryColor} roughness={0.45} metalness={0.35} />
      </mesh>
    </group>
  );
}

interface ActiveWeaponMountProps {
  weapon: WeaponId;
  knightRoot: THREE.Object3D;
  teamColor: string;
  stateRef: React.MutableRefObject<FighterState>;
  hitStopRef: React.MutableRefObject<number>;
}

/**
 * Lazy-loads only the currently equipped weapon GLB inside its own <Suspense fallback={null}>
 * so switching weapons never unmounts the fighter or resets AnimationMixer.
 */
function ActiveWeaponMount({
  weapon,
  knightRoot,
  teamColor,
  stateRef,
  hitStopRef,
}: ActiveWeaponMountProps) {
  const weaponGltf = useGLTF(WEAPON_MODEL_URLS[weapon]);
  const snapshotsRef = useRef<TelegraphMaterialSnapshot[]>([]);
  const wasTelegraphingRef = useRef<boolean>(false);

  useEffect(() => {
    const mounted: THREE.Object3D[] = [];
    const snapshots: TelegraphMaterialSnapshot[] = [];
    for (const { meshName, socketName } of WEAPON_SOCKET_MAP[weapon]) {
      const socket = knightRoot.getObjectByName(socketName);
      const mesh = weaponGltf.scene.getObjectByName(meshName);
      if (!socket || !mesh) {
        throw new Error(
          `[ActiveWeaponMount] missing ${!socket ? socketName : meshName}; re-run bake_sockets.py`,
        );
      }
      const copy = mesh.clone(true);
      prepareWeaponMaterials(copy, teamColor);
      copy.traverse((obj) => {
        if (!(obj as Mesh).isMesh) return;
        const mats = Array.isArray((obj as Mesh).material)
          ? ((obj as Mesh).material as THREE.MeshStandardMaterial[])
          : [(obj as Mesh).material as THREE.MeshStandardMaterial];
        for (const m of mats) {
          if (!m || !m.emissive || m.name === "team_accent" || m.name.startsWith("team_accent")) {
            continue;
          }
          snapshots.push({
            mat: m,
            origEmissive: m.emissive.clone(),
            origIntensity: m.emissiveIntensity,
          });
        }
      });
      socket.add(copy);
      mounted.push(copy);
    }
    snapshotsRef.current = snapshots;
    wasTelegraphingRef.current = false;

    return () => {
      for (const snap of snapshots) {
        snap.mat.emissive.copy(snap.origEmissive);
        snap.mat.emissiveIntensity = snap.origIntensity;
      }
      for (const obj of mounted) {
        obj.removeFromParent();
      }
      snapshotsRef.current = [];
      wasTelegraphingRef.current = false;
    };
  }, [weapon, weaponGltf.scene, knightRoot, teamColor]);

  useFrame((state) => {
    if (hitStopRef.current > 0) return;
    const f = stateRef.current;
    const kind = f.action === "ATTACK_STARTUP" ? f.activeAttack : null;
    const snaps = snapshotsRef.current;

    if (!kind) {
      if (wasTelegraphingRef.current) {
        for (let i = 0; i < snaps.length; i++) {
          const snap = snaps[i]!;
          snap.mat.emissive.copy(snap.origEmissive);
          snap.mat.emissiveIntensity = snap.origIntensity;
        }
        wasTelegraphingRef.current = false;
      }
      return;
    }

    wasTelegraphingRef.current = true;
    const pulse = 0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 28);
    if (kind === "heavy") {
      _telegraphScratch.copy(HEAVY_TELEGRAPH_COLOR_A).lerp(HEAVY_TELEGRAPH_COLOR_B, pulse);
      const intensity = 0.72 + pulse * 0.32;
      for (let i = 0; i < snaps.length; i++) {
        const snap = snaps[i]!;
        snap.mat.emissive.copy(_telegraphScratch);
        snap.mat.emissiveIntensity = intensity;
      }
    } else {
      const intensity = 0.38 + pulse * 0.18;
      for (let i = 0; i < snaps.length; i++) {
        const snap = snaps[i]!;
        snap.mat.emissive.copy(LIGHT_TELEGRAPH_COLOR);
        snap.mat.emissiveIntensity = intensity;
      }
    }
  });

  return null;
}

function RiggedKnightMesh({ slot, stateRef, hitStopRef, teamColor, classId }: FighterMeshProps) {
  const rootRef = useRef<Group>(null);
  const parryRingRef = useRef<Mesh>(null);
  const skillRingRef = useRef<Mesh>(null);
  const skillAuraRef = useRef<Mesh>(null);

  const activeClipRef = useRef<ClipName | null>(null);
  const prevStateRef = useRef<FighterActionState>("IDLE");
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionsRef = useRef<Partial<Record<ClipName, THREE.AnimationAction>>>({});

  const [activeWeapon, setActiveWeapon] = useState<WeaponId>(() => stateRef.current.weapon);
  const activeWeaponRef = useRef<WeaponId>(activeWeapon);

  const resolvedClass: CharacterClassId = classId ?? stateRef.current.classId ?? "vanguard";
  const fighterGltf = useGLTF(CLASS_MODEL_URLS[resolvedClass]);

  const resolvedColor = teamColor ?? TEAM_COLORS[slot].primary;
  const colors = { primary: resolvedColor, ring: resolvedColor };

  const knightRoot = useMemo(() => {
    const cloned = cloneSkeleton(fighterGltf.scene);
    prepareCharacterMaterials(cloned);
    return cloned;
  }, [fighterGltf.scene]);

  useEffect(() => {
    const mixer = new THREE.AnimationMixer(knightRoot);
    const actions: Partial<Record<ClipName, THREE.AnimationAction>> = {};
    for (const clip of fighterGltf.animations) {
      const name = clip.name as ClipName;
      const action = mixer.clipAction(clip);
      if (ONCE_CLIPS.has(name)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions[name] = action;
    }

    mixerRef.current = mixer;
    actionsRef.current = actions;

    const initialWeapon = stateRef.current.weapon;
    const initialClip: ClipName =
      initialWeapon === "great_sword"
        ? "hm_idle"
        : initialWeapon === "battle_axe"
          ? "ax_idle"
          : initialWeapon === "iron_gauntlets"
            ? "bx_idle"
            : "idle";
    const idleAction = actions[initialClip];
    if (idleAction) {
      idleAction.reset().play();
      activeClipRef.current = initialClip;
    } else {
      activeClipRef.current = null;
    }

    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(knightRoot);
      mixerRef.current = null;
      actionsRef.current = {};
      activeClipRef.current = null;
    };
  }, [knightRoot, fighterGltf.animations]);

  useFrame((_state, delta) => {
    const f = stateRef.current;
    const root = rootRef.current;
    if (!root) return;

    root.position.set(f.x, 0, f.z);
    root.rotation.y = -f.facing;

    // Pause animation mixer during client-only hit-stop freeze frames
    if (hitStopRef.current > 0) return;

    const isGreatSword = f.weapon === "great_sword";
    const isGauntlets = f.weapon === "iron_gauntlets";
    const isBattleAxe = f.weapon === "battle_axe";
    if (f.weapon !== activeWeaponRef.current) {
      activeWeaponRef.current = f.weapon;
      setActiveWeapon(f.weapon);
    }

    // Choose target mocap clip & playback timeScale from FighterActionState
    let baseClip: BaseClipName = "idle";
    let customClipOverride: ClipName | null = null;
    let timeScale = 1.0;
    let forceRestart = false;

    switch (f.action) {
      case "MOVE": {
        const fwdX = Math.cos(f.facing);
        const fwdZ = Math.sin(f.facing);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const fwdDot = f.vx * fwdX + f.vz * fwdZ;
        const rightDot = f.vx * rightX + f.vz * rightZ;
        if (Math.abs(rightDot) > Math.abs(fwdDot) * 1.15) {
          baseClip = rightDot > 0 ? "strafe_r" : "strafe_l";
          timeScale = 1.15;
        } else if (fwdDot < -0.5) {
          if (isGauntlets) {
            customClipOverride = "bx_walk_back";
            timeScale = 1.15;
          } else {
            baseClip = "walk";
            timeScale = -1.1; // clean backstep
          }
        } else {
          baseClip = Math.hypot(f.vx, f.vz) > 3.2 ? "run" : "walk";
          timeScale = 1.05;
        }
        break;
      }
      case "DODGE":
        baseClip = "run";
        timeScale = 1.45;
        break;
      case "ATTACK_STARTUP":
      case "ATTACK_ACTIVE":
      case "ATTACK_RECOVERY": {
        const isHeavy = f.activeAttack === "heavy";
        baseClip = isHeavy ? "slash_heavy" : "slash_light";
        const spec = getWeaponDefinition(f.weapon).attacks[isHeavy ? "heavy" : "light"];
        const totalSec = (spec.startupMs + spec.activeMs + spec.recoveryMs) / 1000;
        const resolvedClip: ClipName = isGreatSword
          ? `hm_${baseClip}`
          : isBattleAxe
            ? `ax_${baseClip}`
            : isGauntlets
              ? `bx_${baseClip}`
              : baseClip;
        const clipDur = actionsRef.current[resolvedClip]?.getClip().duration ?? 1.2;
        if (isGauntlets) {
          timeScale = Math.max(1.2, Math.min(4.2, (clipDur / Math.max(0.22, totalSec)) * 0.85));
        } else {
          timeScale = Math.max(0.8, Math.min(3.8, clipDur / Math.max(0.22, totalSec)));
        }
        if (f.action === "ATTACK_STARTUP" && prevStateRef.current !== "ATTACK_STARTUP") {
          forceRestart = true;
        }
        break;
      }
      case "BLOCK":
        baseClip = "block_idle";
        break;
      case "PARRY_WINDOW":
        baseClip = "parry";
        timeScale = 1.3;
        if (prevStateRef.current !== "PARRY_WINDOW") forceRestart = true;
        break;
      case "HIT_STUN":
      case "GUARD_BROKEN":
      case "PARRY_STAGGER":
        baseClip = "impact";
        if (
          prevStateRef.current !== "HIT_STUN" &&
          prevStateRef.current !== "GUARD_BROKEN" &&
          prevStateRef.current !== "PARRY_STAGGER"
        ) {
          forceRestart = true;
        }
        break;
      case "KO":
        baseClip = "death";
        if (prevStateRef.current !== "KO") forceRestart = true;
        break;
      case "VICTORY":
        baseClip = "victory";
        break;
      default:
        baseClip = "idle";
        break;
    }

    const targetClip: ClipName =
      customClipOverride ??
      (isGreatSword
        ? `hm_${baseClip}`
        : isBattleAxe
          ? `ax_${baseClip}`
          : isGauntlets
            ? `bx_${baseClip}`
            : baseClip);
    prevStateRef.current = f.action;

    // STRICT ZERO-MIXING RULE: only ever fall back to THIS weapon's own pack idle.
    const ownIdle: ClipName = isGreatSword
      ? "hm_idle"
      : isBattleAxe
        ? "ax_idle"
        : isGauntlets
          ? "bx_idle"
          : "idle";
    const actions = actionsRef.current;
    const nextAction = actions[targetClip] ?? actions[ownIdle];
    if (nextAction) {
      nextAction.timeScale = timeScale;
      if (activeClipRef.current !== targetClip || forceRestart) {
        const isFastPunch =
          isGauntlets &&
          (f.action === "ATTACK_STARTUP" || f.action === "ATTACK_ACTIVE");
        const fadeOutDur = isFastPunch ? 0.08 : 0.1;
        const fadeInDur = isFastPunch ? 0.06 : 0.1;
        for (const [clipKey, other] of Object.entries(actions)) {
          if (other && other !== nextAction && (other.isRunning() || clipKey === activeClipRef.current)) {
            other.fadeOut(fadeOutDur);
          }
        }
        nextAction.reset().setEffectiveWeight(1).fadeIn(fadeInDur).play();
        activeClipRef.current = targetClip;
      }
    }

    // Advance real Mixamo mocap skeleton (weapons are parented directly to live bones!)
    mixerRef.current?.update(Math.min(delta, 0.05));

    if (parryRingRef.current) {
      parryRingRef.current.visible = f.action === "PARRY_WINDOW";
    }
    const cls = getCharacterClass(f.classId);
    root.scale.setScalar(cls.visualScale);
    const skillActive = f.skillActiveMs > 0;
    if (skillRingRef.current) {
      skillRingRef.current.visible = skillActive;
      if (skillActive) {
        const pulse = 1.0 + Math.sin(performance.now() * 0.02) * 0.09;
        skillRingRef.current.scale.setScalar(pulse);
      }
    }
    if (skillAuraRef.current) {
      skillAuraRef.current.visible = skillActive;
      if (skillActive) {
        const t = performance.now() * 0.015;
        const radialPulse = 1.0 + Math.sin(t) * 0.05;
        skillAuraRef.current.scale.set(radialPulse, 1.0, radialPulse);
        skillAuraRef.current.rotation.y += delta * 1.8;
      }
    }
  });

  const skillColor = CLASS_SKILL_COLORS[resolvedClass];

  return (
    <group ref={rootRef} name={`fighter_slot_${slot}`}>
      {/* Ground team identity ring (Royal Cobalt / Burnt Amber) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[FIGHTER_RADIUS * 0.72, FIGHTER_RADIUS * 1.06, 32]} />
        <meshBasicMaterial color={colors.ring} transparent opacity={0.8} />
      </mesh>

      {/* Parry window visual cue */}
      <mesh ref={parryRingRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]} visible={false}>
        <ringGeometry args={[FIGHTER_RADIUS * 1.15, FIGHTER_RADIUS * 1.48, 32]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.9} />
      </mesh>

      {/* Class active skill cue (Duelist cyan / Vanguard golden-amber / Juggernaut crimson) */}
      <mesh ref={skillRingRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.035, 0]} visible={false}>
        <ringGeometry args={[FIGHTER_RADIUS * 1.08, FIGHTER_RADIUS * 1.46, 32]} />
        <meshBasicMaterial color={skillColor} transparent opacity={0.9} depthWrite={false} />
      </mesh>
      <mesh ref={skillAuraRef} position={[0, FIGHTER_HEIGHT * 0.48, 0]} visible={false}>
        <cylinderGeometry args={[FIGHTER_RADIUS * 0.88, FIGHTER_RADIUS * 1.08, FIGHTER_HEIGHT * 0.92, 24, 1, true]} />
        <meshBasicMaterial
          color={skillColor}
          transparent
          opacity={0.22}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Rigged Mixamo character with bone-parented weapons */}
      <primitive object={knightRoot} />
      <Suspense fallback={null}>
        <ActiveWeaponMount
          key={activeWeapon}
          weapon={activeWeapon}
          knightRoot={knightRoot}
          teamColor={colors.primary}
          stateRef={stateRef}
          hitStopRef={hitStopRef}
        />
      </Suspense>
    </group>
  );
}

export function FighterMesh(props: FighterMeshProps) {
  const cls = props.classId ?? props.stateRef.current.classId ?? "vanguard";
  return (
    <FighterModelErrorBoundary fallback={<GreyboxFighterFallback {...props} />}>
      <Suspense fallback={<GreyboxFighterFallback {...props} />}>
        <RiggedKnightMesh key={cls} {...props} classId={cls} />
      </Suspense>
    </FighterModelErrorBoundary>
  );
}
