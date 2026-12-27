"use client";

import React, { Component, Suspense, useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { Bone, Group, Mesh, MeshStandardMaterial, Object3D } from "three";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { WeaponId } from "@clashforge/shared";

const FIGHTER_MODEL_URL = "/models/fighter.glb";
const SWORD_SHIELD_URL = "/models/sword_shield.glb";
const WAR_HAMMER_URL = "/models/war_hammer.glb";
const IRON_GAUNTLETS_URL = "/models/iron_gauntlets.glb";

interface LobbyHeroSceneProps {
  weapon: WeaponId;
  heraldryColor: string;
}

interface BoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}
interface BoundaryState {
  hasError: boolean;
}

class LobbyCanvasErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  public state: BoundaryState = { hasError: false };
  public static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }
  public render(): React.ReactNode {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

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

function tintTeamAccent(root: Object3D | null, hex: string): void {
  if (!root) return;
  const col = new THREE.Color(hex);
  root.traverse((obj) => {
    if (!(obj as Mesh).isMesh) return;
    const mesh = obj as Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((m) => {
      const std = m as MeshStandardMaterial | null;
      if (std && (std.name === "team_accent" || std.name.startsWith("team_accent"))) {
        std.color.copy(col);
        std.emissive.copy(col).multiplyScalar(0.22);
      }
    });
  });
}

function prepareLobbyArmor(root: Object3D): void {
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
      if (copy.roughnessMap || copy.metalnessMap) {
        copy.metalness = 0.85;
        copy.roughness = 1.0;
      } else {
        copy.metalness = 0.38;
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

function prepareLobbyWeapon(root: Object3D, hex: string): void {
  const teamCol = new THREE.Color(hex);
  root.traverse((obj) => {
    if (!(obj as Mesh).isMesh) return;
    const mesh = obj as Mesh;
    mesh.visible = true;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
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
      }
      if (copy.name === "team_accent" || copy.name.startsWith("team_accent")) {
        copy.color.copy(teamCol);
        copy.emissive.copy(teamCol).multiplyScalar(0.22);
      }
      return copy;
    });
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
  });
}

function LobbyKnight({ weapon, heraldryColor }: LobbyHeroSceneProps) {
  const turntableRef = useRef<Group>(null);
  const weaponAnchorRef = useRef<Group>(null);
  const shieldAnchorRef = useRef<Group>(null);
  const gauntletRAnchorRef = useRef<Group>(null);
  const gauntletLAnchorRef = useRef<Group>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionsRef = useRef<{
    idle?: THREE.AnimationAction;
    hm_idle?: THREE.AnimationAction;
    bx_idle?: THREE.AnimationAction;
  }>({});
  const activeClipRef = useRef<"idle" | "hm_idle" | "bx_idle" | null>(null);

  const fighterGltf = useGLTF(FIGHTER_MODEL_URL);
  const swordShieldGltf = useGLTF(SWORD_SHIELD_URL);
  const warHammerGltf = useGLTF(WAR_HAMMER_URL);
  const gauntletsGltf = useGLTF(IRON_GAUNTLETS_URL);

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
      qWeaponOff: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(Math.PI * 0.46, 0, -Math.PI * 0.5),
      ),
    }),
    [],
  );

  const rig = useMemo(() => {
    const knightRoot = cloneSkeleton(fighterGltf.scene);
    prepareLobbyArmor(knightRoot);

    const ssClone = swordShieldGltf.scene.clone(true);
    prepareLobbyWeapon(ssClone, "#0284c7");
    const swordObj = ssClone.getObjectByName("mesh_sword") ?? ssClone;
    const shieldObj = ssClone.getObjectByName("mesh_shield") ?? null;

    const whClone = warHammerGltf.scene.clone(true);
    prepareLobbyWeapon(whClone, "#0284c7");
    const hammerObj = whClone.getObjectByName("mesh_war_hammer") ?? whClone;

    const gClone = gauntletsGltf.scene.clone(true);
    prepareLobbyWeapon(gClone, "#0284c7");
    const gauntletRObj = gClone.getObjectByName("mesh_gauntlet_r") ?? null;
    const gauntletLObj = gClone.getObjectByName("mesh_gauntlet_l") ?? null;

    [swordObj, shieldObj, hammerObj, gauntletRObj, gauntletLObj].forEach((o) => {
      if (!o) return;
      o.removeFromParent();
      o.position.set(0, 0, 0);
      o.rotation.set(0, 0, 0);
      o.scale.set(1, 1, 1);
    });

    if (shieldObj) {
      shieldObj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(shieldObj);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const sc = size.y > 0.78 ? 0.78 / size.y : 1;
      shieldObj.scale.setScalar(sc);
      shieldObj.position.set(-box.min.x * sc + 0.04, -center.y * sc, -center.z * sc);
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
  }, [fighterGltf.scene, swordShieldGltf.scene, warHammerGltf.scene, gauntletsGltf.scene]);

  // Live heraldry color update without rebuilding rig
  useEffect(() => {
    tintTeamAccent(rig.swordObj, heraldryColor);
    tintTeamAccent(rig.shieldObj, heraldryColor);
    tintTeamAccent(rig.hammerObj, heraldryColor);
    tintTeamAccent(rig.gauntletRObj, heraldryColor);
    tintTeamAccent(rig.gauntletLObj, heraldryColor);
  }, [rig, heraldryColor]);

  // Strict Mode safe mixer creation & cleanup inside useEffect
  useEffect(() => {
    const mixer = new THREE.AnimationMixer(rig.knightRoot);
    const actions: {
      idle?: THREE.AnimationAction;
      hm_idle?: THREE.AnimationAction;
      bx_idle?: THREE.AnimationAction;
    } = {};
    for (const clip of fighterGltf.animations) {
      if (clip.name === "idle" || clip.name === "hm_idle" || clip.name === "bx_idle") {
        const act = mixer.clipAction(clip);
        act.setLoop(THREE.LoopRepeat, Infinity);
        actions[clip.name] = act;
      }
    }
    mixerRef.current = mixer;
    actionsRef.current = actions;

    const initial: "idle" | "hm_idle" | "bx_idle" =
      weapon === "war_hammer"
        ? "hm_idle"
        : weapon === "iron_gauntlets"
          ? "bx_idle"
          : "idle";
    const startAct = actions[initial] ?? actions.idle;
    if (startAct) {
      startAct.reset().play();
      activeClipRef.current = actions[initial] ? initial : "idle";
    }

    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(rig.knightRoot);
      mixerRef.current = null;
      actionsRef.current = {};
      activeClipRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rig, fighterGltf.animations]);

  // Smoothly cross-fade idle clip when weapon changes
  useEffect(() => {
    const target: "idle" | "hm_idle" | "bx_idle" =
      weapon === "war_hammer"
        ? "hm_idle"
        : weapon === "iron_gauntlets"
          ? "bx_idle"
          : "idle";
    const actions = actionsRef.current;
    const nextAct = actions[target] ?? actions.idle;
    if (!nextAct || activeClipRef.current === target) return;
    Object.values(actions).forEach((other) => {
      if (other && other !== nextAct && other.isRunning()) {
        other.fadeOut(0.18);
      }
    });
    nextAct.reset().setEffectiveWeight(1).fadeIn(0.18).play();
    activeClipRef.current = target;
  }, [weapon]);

  useFrame((_state, delta) => {
    const root = turntableRef.current;
    if (!root) return;
    const dt = Math.min(delta, 0.05);

    // Gentle heroic turntable rotation
    root.rotation.y += dt * 0.28;

    const isHammer = weapon === "war_hammer";
    const isGauntlets = weapon === "iron_gauntlets";
    rig.swordObj.visible = !isHammer && !isGauntlets;
    if (rig.shieldObj) rig.shieldObj.visible = !isHammer && !isGauntlets;
    rig.hammerObj.visible = isHammer;
    if (rig.gauntletRObj) rig.gauntletRObj.visible = isGauntlets;
    if (rig.gauntletLObj) rig.gauntletLObj.visible = isGauntlets;

    mixerRef.current?.update(dt);
    root.updateMatrixWorld(true);
    root.getWorldQuaternion(s.qRootInv).invert();

    if (rig.rHand && weaponAnchorRef.current) {
      rig.rHand.getWorldPosition(s.vA);
      if (isHammer && rig.lHand) {
        rig.lHand.getWorldPosition(s.vB);
        root.worldToLocal(s.vA);
        root.worldToLocal(s.vB);
        weaponAnchorRef.current.position.copy(s.vB).lerp(s.vA, 0.62);
        s.vArmDir.subVectors(s.vA, s.vB);
        if (s.vArmDir.lengthSq() > 1e-6) {
          s.vShieldUp.copy(s.vArmDir).normalize();
        } else {
          s.vShieldUp.set(0.3, 0.95, 0).normalize();
        }
        s.vFwd.set(1, 0, 0);
        s.vRight.crossVectors(s.vShieldUp, s.vFwd);
        if (s.vRight.lengthSq() < 1e-4) s.vRight.set(0, 0, 1);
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
      shieldAnchorRef.current.position.copy(s.vA).lerp(s.vB, 0.5);
      s.vArmDir.subVectors(s.vB, s.vA);
      if (s.vArmDir.lengthSq() > 1e-6) {
        s.vRight.copy(s.vArmDir).normalize();
      } else {
        s.vRight.set(0.5, 0, 0.86).normalize();
      }
      s.vFwd.crossVectors(s.vUp, s.vRight);
      if (s.vFwd.lengthSq() < 1e-4) s.vFwd.set(0.85, 0, -0.52);
      s.vFwd.normalize();
      s.vShieldUp.crossVectors(s.vRight, s.vFwd).normalize();
      s.mat.makeBasis(s.vFwd, s.vShieldUp, s.vRight);
      s.qTarget.setFromRotationMatrix(s.mat);
      shieldAnchorRef.current.quaternion.copy(s.qTarget);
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
          s.vShieldUp.copy(s.vArmDir).normalize();
        } else {
          s.vShieldUp.set(1, 0, 0);
        }
        s.vRight.crossVectors(s.vShieldUp, s.vUp);
        if (s.vRight.lengthSq() < 1e-4) s.vRight.set(0, 0, 1);
        s.vRight.normalize();
        s.vFwd.crossVectors(s.vRight, s.vShieldUp).normalize();
        s.mat.makeBasis(s.vRight, s.vShieldUp, s.vFwd);
        anchor.quaternion.setFromRotationMatrix(s.mat);
      };
      mountGauntlet(gauntletRAnchorRef.current, rig.rForeArm, rig.rHand);
      mountGauntlet(gauntletLAnchorRef.current, rig.lForeArm, rig.lHand);
    }
  });

  return (
    <group ref={turntableRef} position={[0, 0, 0]} rotation={[0, -Math.PI * 0.35, 0]}>
      {/* Heraldry ground ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
        <ringGeometry args={[0.52, 0.66, 48]} />
        <meshBasicMaterial color={heraldryColor} transparent opacity={0.85} />
      </mesh>
      <primitive object={rig.knightRoot} />
      <group ref={weaponAnchorRef}>
        <primitive object={rig.swordObj} />
        <primitive object={rig.hammerObj} />
      </group>
      {rig.shieldObj && (
        <group ref={shieldAnchorRef}>
          <primitive object={rig.shieldObj} />
        </group>
      )}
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

function SunlitPedestal() {
  return (
    <group>
      {/* Sunlit sandstone dais */}
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <cylinderGeometry args={[1.65, 1.85, 0.28, 48]} />
        <meshStandardMaterial color="#c9b89c" roughness={0.86} metalness={0.04} />
      </mesh>
      <mesh position={[0, -0.34, 0]} receiveShadow>
        <cylinderGeometry args={[2.35, 2.6, 0.16, 48]} />
        <meshStandardMaterial color="#b9a688" roughness={0.9} metalness={0.04} />
      </mesh>
      {/* Forged bronze inlay rim */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <ringGeometry args={[1.56, 1.66, 64]} />
        <meshStandardMaterial color="#b45309" roughness={0.38} metalness={0.72} />
      </mesh>
      {/* Distant sunlit colosseum courtyard plane */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.42, 0]} receiveShadow>
        <circleGeometry args={[28, 48]} />
        <meshStandardMaterial color="#d2c3aa" roughness={0.92} metalness={0.02} />
      </mesh>
    </group>
  );
}

function LobbyCameraRig() {
  const { camera } = useThree();
  useEffect(() => {
    camera.position.set(0, 1.32, 5.25);
    camera.lookAt(0, 0.92, 0);
    camera.updateProjectionMatrix();
  }, [camera]);
  return null;
}

export function LobbyHeroScene({ weapon, heraldryColor }: LobbyHeroSceneProps) {
  const fallback = (
    <div
      className="h-full w-full"
      style={{
        background:
          "linear-gradient(180deg, #b8cfe4 0%, #d9d1c3 55%, #c5b396 100%)",
      }}
    />
  );

  return (
    <LobbyCanvasErrorBoundary fallback={fallback}>
      <div className="h-full w-full bg-[#c7d8e8]">
        <Canvas
          shadows="percentage"
          dpr={[1, 1.5]}
          gl={{
            antialias: true,
            alpha: false,
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.05,
          }}
          camera={{ fov: 38, near: 0.1, far: 80, position: [0, 1.32, 5.25] }}
        >
          <LobbyCameraRig />
          <color attach="background" args={["#c7d8e8"]} />
          <fog attach="fog" args={["#dfd4c2", 9, 32]} />

          <Environment resolution={128} frames={1}>
            <Lightformer
              form="rect"
              intensity={2.4}
              color="#fff4dc"
              position={[6, 9, 6]}
              scale={[12, 12, 1]}
              target={[0, 1, 0]}
            />
            <Lightformer
              form="ring"
              intensity={1.5}
              color="#a8ccf0"
              position={[0, 12, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={18}
            />
            <Lightformer
              form="rect"
              intensity={1.1}
              color="#d4bfa0"
              position={[0, -4, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[18, 18, 1]}
            />
          </Environment>

          <hemisphereLight args={["#bfd7ed", "#9c876c", 0.95]} />
          <directionalLight
            position={[5, 8, 5]}
            intensity={2.2}
            color="#fff1d6"
            castShadow
            shadow-mapSize={[1024, 1024]}
            shadow-normalBias={0.03}
            shadow-bias={-0.0004}
            shadow-camera-left={-3.5}
            shadow-camera-right={3.5}
            shadow-camera-top={3.5}
            shadow-camera-bottom={-3.5}
          />
          <directionalLight position={[-4, 4, -5]} intensity={0.7} color="#dbeafe" />

          <SunlitPedestal />
          <Suspense fallback={null}>
            <LobbyKnight weapon={weapon} heraldryColor={heraldryColor} />
          </Suspense>
        </Canvas>
      </div>
    </LobbyCanvasErrorBoundary>
  );
}

useGLTF.preload(FIGHTER_MODEL_URL);
useGLTF.preload(SWORD_SHIELD_URL);
useGLTF.preload(WAR_HAMMER_URL);
useGLTF.preload(IRON_GAUNTLETS_URL);
