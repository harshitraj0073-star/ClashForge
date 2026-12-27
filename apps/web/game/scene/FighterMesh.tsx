"use client";

import React, { Component, Suspense, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { Bone, Group, Mesh, MeshStandardMaterial, Object3D } from "three";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  FIGHTER_HEIGHT,
  FIGHTER_RADIUS,
  getWeaponDefinition,
} from "@clashforge/shared";
import type { FighterActionState, FighterState } from "@clashforge/shared";

export interface FighterMeshProps {
  slot: 0 | 1;
  /** Mutable ref read directly in useFrame so zero React re-renders happen per frame. */
  stateRef: React.MutableRefObject<FighterState>;
  /** Client-only hit-stop freeze signal (seconds remaining). */
  hitStopRef: React.MutableRefObject<number>;
  /** Optional Heraldry palette hex color overriding default slot color. */
  teamColor?: string;
}

const FIGHTER_MODEL_URL = "/models/fighter.glb";
const SWORD_SHIELD_URL = "/models/sword_shield.glb";
const WAR_HAMMER_URL = "/models/war_hammer.glb";
const IRON_GAUNTLETS_URL = "/models/iron_gauntlets.glb";

const TEAM_COLORS = {
  0: { primary: "#0284c7", ring: "#0284c7" }, // Royal Cobalt
  1: { primary: "#d97706", ring: "#d97706" }, // Burnt Amber
} as const;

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

type ClipName = BaseClipName | `hm_${BaseClipName}` | `bx_${BaseClipName}` | "bx_walk_back";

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

/** Matches Mixamo bone names whether GLTFLoader preserved colons or stripped them. */
function findMixamoBone(root: Object3D, suffix: string): Bone | undefined {
  const target = `mixamorig${suffix}`.toLowerCase();
  const targetColon = `mixamorig:${suffix}`.toLowerCase();
  let found: Bone | undefined;
  root.traverse((obj) => {
    if (found) return;
    const n = obj.name.toLowerCase();
    if (n === target || n === targetColon) {
      found = obj as Bone;
    }
  });
  return found;
}

function prepareArmorMaterials(root: Object3D): void {
  root.traverse((obj) => {
    if (!(obj as Mesh).isMesh) return;
    const mesh = obj as Mesh;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const cloned = mats.map((m) => {
      if (!m) return m;
      const copy = m.clone() as MeshStandardMaterial;
      copy.toneMapped = true;
      // Preserve baked Paladin_MAT metallicRoughnessMap contrast (steel vs chainmail vs leather)
      if (copy.roughnessMap || copy.metalnessMap) {
        copy.metalness = 0.85;
        copy.roughness = 1.0;
      } else {
        copy.metalness = Math.min(copy.metalness ?? 0.38, 0.38);
        copy.roughness = 0.45;
      }
      copy.color.set("#ffffff");
      copy.envMapIntensity = 2.0;
      if (copy.map) {
        copy.emissiveMap = copy.map;
        copy.emissive.set("#ffffff");
        copy.emissiveIntensity = 0.12;
      }
      return copy;
    });
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
  });
}

function prepareWeaponMaterials(root: Object3D, teamHex: string): void {
  const teamColor = new THREE.Color(teamHex);
  root.traverse((obj) => {
    if (!(obj as Mesh).isMesh) return;
    const mesh = obj as Mesh;
    mesh.visible = true;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mesh.geometry = mesh.geometry.clone();
    mesh.geometry.computeVertexNormals();
    const cloned = mats.map((m) => {
      if (!m) return m;
      const copy = m.clone() as MeshStandardMaterial;
      copy.toneMapped = true;
      copy.side = THREE.DoubleSide;
      copy.envMapIntensity = 1.85;
      if (copy.map) {
        copy.emissiveMap = copy.map;
        copy.emissive.set("#ffffff");
        copy.emissiveIntensity = 0.16;
      } else {
        copy.emissive.copy(copy.color).multiplyScalar(0.18);
      }
      if (copy.name === "team_accent" || copy.name.startsWith("team_accent")) {
        copy.color.copy(teamColor);
        copy.emissive.copy(teamColor).multiplyScalar(0.22);
      }
      return copy;
    });
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
  });
}

function RiggedKnightMesh({ slot, stateRef, hitStopRef, teamColor }: FighterMeshProps) {
  const rootRef = useRef<Group>(null);
  const weaponAnchorRef = useRef<Group>(null);
  const shieldAnchorRef = useRef<Group>(null);
  const gauntletRAnchorRef = useRef<Group>(null);
  const gauntletLAnchorRef = useRef<Group>(null);
  const parryRingRef = useRef<Mesh>(null);

  const activeClipRef = useRef<ClipName | null>(null);
  const prevStateRef = useRef<FighterActionState>("IDLE");
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionsRef = useRef<Partial<Record<ClipName, THREE.AnimationAction>>>({});

  // Reusable scratch objects (zero per-frame allocations)
  const s = useMemo(
    () => ({
      vA: new THREE.Vector3(),
      vB: new THREE.Vector3(),
      vArmDir: new THREE.Vector3(),
      vUp: new THREE.Vector3(0, 1, 0),
      vShieldUp: new THREE.Vector3(),
      vFwd: new THREE.Vector3(),
      vRight: new THREE.Vector3(),
      mat: new THREE.Matrix4(),
      qWorld: new THREE.Quaternion(),
      qRootInv: new THREE.Quaternion(),
      qTarget: new THREE.Quaternion(),
      qGuard: new THREE.Quaternion(),
      qWeaponOff: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI * 0.46, 0, -Math.PI * 0.5)),
    }),
    [],
  );

  const fighterGltf = useGLTF(FIGHTER_MODEL_URL);
  const swordShieldGltf = useGLTF(SWORD_SHIELD_URL);
  const warHammerGltf = useGLTF(WAR_HAMMER_URL);
  const gauntletsGltf = useGLTF(IRON_GAUNTLETS_URL);

  const resolvedColor = teamColor ?? TEAM_COLORS[slot].primary;
  const colors = { primary: resolvedColor, ring: resolvedColor };

  const rig = useMemo(() => {
    const knightRoot = cloneSkeleton(fighterGltf.scene);
    prepareArmorMaterials(knightRoot);

    const ssClone = swordShieldGltf.scene.clone(true);
    prepareWeaponMaterials(ssClone, colors.primary);
    const swordObj = ssClone.getObjectByName("mesh_sword") ?? ssClone;
    const shieldObj = ssClone.getObjectByName("mesh_shield") ?? null;

    const whClone = warHammerGltf.scene.clone(true);
    prepareWeaponMaterials(whClone, colors.primary);
    const hammerObj = whClone.getObjectByName("mesh_war_hammer") ?? whClone;

    const gClone = gauntletsGltf.scene.clone(true);
    prepareWeaponMaterials(gClone, colors.primary);
    const gauntletRObj = gClone.getObjectByName("mesh_gauntlet_r") ?? null;
    const gauntletLObj = gClone.getObjectByName("mesh_gauntlet_l") ?? null;

    [swordObj, shieldObj, hammerObj, gauntletRObj, gauntletLObj].forEach((o) => {
      if (!o) return;
      o.removeFromParent();
      o.position.set(0, 0, 0);
      o.rotation.set(0, 0, 0);
      o.scale.set(1, 1, 1);
    });
    hammerObj.visible = false;
    if (gauntletRObj) gauntletRObj.visible = false;
    if (gauntletLObj) gauntletLObj.visible = false;

    if (shieldObj) {
      shieldObj.updateMatrixWorld(true);
      const shieldBox = new THREE.Box3().setFromObject(shieldObj);
      const shieldSize = new THREE.Vector3();
      const shieldCenter = new THREE.Vector3();
      shieldBox.getSize(shieldSize);
      shieldBox.getCenter(shieldCenter);

      const maxShieldHeight = 0.78;
      const shieldScale = shieldSize.y > maxShieldHeight ? maxShieldHeight / shieldSize.y : 1;
      shieldObj.scale.setScalar(shieldScale);

      // Center the inner back face (min.x) at the forearm anchor origin with slight outward clearance
      shieldObj.position.set(
        -shieldBox.min.x * shieldScale + 0.04,
        -shieldCenter.y * shieldScale,
        -shieldCenter.z * shieldScale,
      );
    }

    const rHand = findMixamoBone(knightRoot, "RightHand");
    const rForeArm = findMixamoBone(knightRoot, "RightForeArm");
    const lForeArm = findMixamoBone(knightRoot, "LeftForeArm");
    const lHand = findMixamoBone(knightRoot, "LeftHand");

    return {
      knightRoot,
      swordObj,
      shieldObj,
      hammerObj,
      gauntletRObj,
      gauntletLObj,
      rHand,
      rForeArm,
      lForeArm,
      lHand,
    };
  }, [
    fighterGltf.scene,
    swordShieldGltf.scene,
    warHammerGltf.scene,
    gauntletsGltf.scene,
    colors.primary,
  ]);

  useEffect(() => {
    const mixer = new THREE.AnimationMixer(rig.knightRoot);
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
      initialWeapon === "war_hammer"
        ? "hm_idle"
        : initialWeapon === "iron_gauntlets"
          ? "bx_idle"
          : "idle";
    const idleAction = actions[initialClip] ?? actions.idle;
    if (idleAction) {
      idleAction.reset().play();
      activeClipRef.current = actions[initialClip] ? initialClip : "idle";
    } else {
      activeClipRef.current = null;
    }

    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(rig.knightRoot);
      mixerRef.current = null;
      actionsRef.current = {};
      activeClipRef.current = null;
    };
  }, [rig, fighterGltf.animations]);

  useFrame((_state, delta) => {
    const f = stateRef.current;
    const root = rootRef.current;
    if (!root) return;

    root.position.set(f.x, 0, f.z);
    root.rotation.y = -f.facing;

    // Pause animation mixer during client-only hit-stop freeze frames
    if (hitStopRef.current > 0) return;

    const isHammer = f.weapon === "war_hammer";
    const isGauntlets = f.weapon === "iron_gauntlets";
    rig.swordObj.visible = !isHammer && !isGauntlets;
    if (rig.shieldObj) rig.shieldObj.visible = !isHammer && !isGauntlets;
    rig.hammerObj.visible = isHammer;
    if (rig.gauntletRObj) rig.gauntletRObj.visible = isGauntlets;
    if (rig.gauntletLObj) rig.gauntletLObj.visible = isGauntlets;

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
        const resolvedClip: ClipName = isHammer
          ? `hm_${baseClip}`
          : isGauntlets
            ? `bx_${baseClip}`
            : baseClip;
        const clipDur = actionsRef.current[resolvedClip]?.getClip().duration ?? 1.2;
        timeScale = Math.max(0.8, Math.min(3.8, clipDur / Math.max(0.22, totalSec)));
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
      (isHammer ? `hm_${baseClip}` : isGauntlets ? `bx_${baseClip}` : baseClip);
    prevStateRef.current = f.action;

    const actions = actionsRef.current;
    const nextAction = actions[targetClip] ?? actions[baseClip] ?? actions.idle;
    if (nextAction) {
      nextAction.timeScale = timeScale;
      if (activeClipRef.current !== targetClip || forceRestart) {
        for (const [clipKey, other] of Object.entries(actions)) {
          if (other && other !== nextAction && (other.isRunning() || clipKey === activeClipRef.current)) {
            other.fadeOut(0.1);
          }
        }
        nextAction.reset().setEffectiveWeight(1).fadeIn(0.1).play();
        activeClipRef.current = targetClip;
      }
    }

    // Advance real Mixamo mocap skeleton
    mixerRef.current?.update(Math.min(delta, 0.05));

    // Sync unscaled world-meter weapon & shield anchors to the live animated hand bones
    root.updateMatrixWorld(true);
    root.getWorldQuaternion(s.qRootInv).invert();

    if (rig.rHand && weaponAnchorRef.current) {
      rig.rHand.getWorldPosition(s.vA);
      if (isHammer && rig.lHand) {
        // Two-handed War Hammer: align shaft (+Y) from LeftHand (pommel) through RightHand (upper grip)
        rig.lHand.getWorldPosition(s.vB);
        root.worldToLocal(s.vA);
        root.worldToLocal(s.vB);
        weaponAnchorRef.current.position.copy(s.vB).lerp(s.vA, 0.62);

        s.vArmDir.subVectors(s.vA, s.vB);
        if (s.vArmDir.lengthSq() > 1e-6) {
          s.vShieldUp.copy(s.vArmDir).normalize(); // +Y along shaft toward hammer head
        } else {
          s.vShieldUp.set(0.3, 0.95, 0).normalize();
        }
        s.vFwd.set(1, 0, 0);
        s.vRight.crossVectors(s.vShieldUp, s.vFwd);
        if (s.vRight.lengthSq() < 1e-4) {
          s.vRight.set(0, 0, 1);
        }
        s.vRight.normalize();
        s.vFwd.crossVectors(s.vRight, s.vShieldUp).normalize();
        s.mat.makeBasis(s.vRight, s.vShieldUp, s.vFwd);
        weaponAnchorRef.current.quaternion.setFromRotationMatrix(s.mat);
      } else {
        rig.rHand.getWorldQuaternion(s.qWorld);
        if (rig.rForeArm) {
          rig.rForeArm.getWorldPosition(s.vB);
          s.vB.subVectors(s.vA, s.vB).normalize().multiplyScalar(0.05);
          s.vA.add(s.vB);
        }
        root.worldToLocal(s.vA);
        weaponAnchorRef.current.position.copy(s.vA);
        weaponAnchorRef.current.quaternion
          .copy(s.qRootInv)
          .multiply(s.qWorld)
          .multiply(s.qWeaponOff);
      }
    }

    if (rig.lForeArm && shieldAnchorRef.current) {
      rig.lForeArm.getWorldPosition(s.vA);
      root.worldToLocal(s.vA);
      if (rig.lHand) {
        rig.lHand.getWorldPosition(s.vB);
        root.worldToLocal(s.vB);
      } else {
        s.vB.copy(s.vA).addScaledVector(s.vUp, -0.25);
      }

      // Anchor directly at the midpoint between left elbow and left wrist
      shieldAnchorRef.current.position.copy(s.vA).lerp(s.vB, 0.5);

      // Derive forearm-strapped orientation from live animated lForeArm -> lHand direction
      s.vArmDir.subVectors(s.vB, s.vA);
      if (s.vArmDir.lengthSq() > 1e-6) {
        s.vRight.copy(s.vArmDir).normalize();
      } else {
        s.vRight.set(0.5, 0, 0.86).normalize();
      }

      s.vFwd.crossVectors(s.vUp, s.vRight);
      if (s.vFwd.lengthSq() < 1e-4) {
        s.vFwd.set(0.85, 0, -0.52);
      }
      s.vFwd.normalize();
      s.vShieldUp.crossVectors(s.vRight, s.vFwd).normalize();

      s.mat.makeBasis(s.vFwd, s.vShieldUp, s.vRight);
      s.qTarget.setFromRotationMatrix(s.mat);

      // During BLOCK / PARRY_WINDOW, slerp 0.65 toward a firm forward-facing guard angle
      const isBlocking = f.action === "BLOCK" || f.action === "PARRY_WINDOW";
      if (isBlocking) {
        s.vFwd.set(0.98, 0.05, -0.18).normalize();
        s.vRight.crossVectors(s.vFwd, s.vUp).normalize();
        s.vShieldUp.crossVectors(s.vRight, s.vFwd).normalize();
        s.mat.makeBasis(s.vFwd, s.vShieldUp, s.vRight);
        s.qGuard.setFromRotationMatrix(s.mat);
        s.qTarget.slerp(s.qGuard, 0.65);
      }

      shieldAnchorRef.current.quaternion.slerp(s.qTarget, Math.min(1, delta * 18));
    }

    if (isGauntlets) {
      const mountGauntlet = (
        anchor: Group | null,
        foreArm: Bone | undefined,
        hand: Bone | undefined,
      ) => {
        if (!anchor || !foreArm || !hand) return;
        hand.getWorldPosition(s.vA);
        foreArm.getWorldPosition(s.vB);
        root.worldToLocal(s.vA);
        root.worldToLocal(s.vB);
        anchor.position.copy(s.vA);
        s.vArmDir.subVectors(s.vA, s.vB);
        if (s.vArmDir.lengthSq() > 1e-6) {
          s.vShieldUp.copy(s.vArmDir).normalize(); // +Y = punch forward (knuckles)
        } else {
          s.vShieldUp.set(1, 0, 0);
        }
        s.vRight.crossVectors(s.vShieldUp, s.vUp);
        if (s.vRight.lengthSq() < 1e-4) {
          s.vRight.set(0, 0, 1);
        }
        s.vRight.normalize();
        s.vFwd.crossVectors(s.vRight, s.vShieldUp).normalize();
        s.mat.makeBasis(s.vRight, s.vShieldUp, s.vFwd);
        anchor.quaternion.setFromRotationMatrix(s.mat);
      };
      mountGauntlet(gauntletRAnchorRef.current, rig.rForeArm, rig.rHand);
      mountGauntlet(gauntletLAnchorRef.current, rig.lForeArm, rig.lHand);
    }

    if (parryRingRef.current) {
      parryRingRef.current.visible = f.action === "PARRY_WINDOW";
    }
  });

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

      {/* Rigged Mixamo Paladin driven 100% by real mocap */}
      <primitive object={rig.knightRoot} />

      {/* Unscaled world-meter weapon anchor (1:1 scale) */}
      <group ref={weaponAnchorRef}>
        <primitive object={rig.swordObj} />
        <primitive object={rig.hammerObj} />
      </group>

      {/* Unscaled world-meter shield anchor (1:1 scale) */}
      {rig.shieldObj && (
        <group ref={shieldAnchorRef}>
          <primitive object={rig.shieldObj} />
        </group>
      )}

      {/* Unscaled world-meter oversized Iron Gauntlets (1:1 scale on both hands) */}
      {rig.gauntletRObj && (
        <group ref={gauntletRAnchorRef}>
          <primitive object={rig.gauntletRObj} />
        </group>
      )}
      {rig.gauntletLObj && (
        <group ref={gauntletLAnchorRef}>
          <primitive object={rig.gauntletLObj} />
        </group>
      )}
    </group>
  );
}

export function FighterMesh(props: FighterMeshProps) {
  return (
    <FighterModelErrorBoundary fallback={<GreyboxFighterFallback {...props} />}>
      <Suspense fallback={<GreyboxFighterFallback {...props} />}>
        <RiggedKnightMesh {...props} />
      </Suspense>
    </FighterModelErrorBoundary>
  );
}

useGLTF.preload(FIGHTER_MODEL_URL);
useGLTF.preload(SWORD_SHIELD_URL);
useGLTF.preload(WAR_HAMMER_URL);
useGLTF.preload(IRON_GAUNTLETS_URL);
