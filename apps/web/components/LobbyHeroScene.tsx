"use client";

import React, {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { Group } from "three";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { CharacterClassId, WeaponId } from "@clashforge/shared";
import { prepareCharacterMaterials, prepareWeaponMaterials, tintTeamAccent } from "@/game/scene/attachWeapons";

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

interface LobbyHeroSceneProps {
  weapon: WeaponId;
  heraldryColor: string;
  classId?: CharacterClassId;
}

const DEFAULT_HERO_YAW = -Math.PI * 0.58;
const DEFAULT_CAMERA_Z = 5.25;
const MIN_CAMERA_Z = 2.8;
const MAX_CAMERA_Z = 6.8;

interface LobbyKnightInternalProps extends LobbyHeroSceneProps {
  yawRef: React.MutableRefObject<number>;
  userRotatedRef: React.MutableRefObject<boolean>;
  onReady?: () => void;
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

interface LobbyWeaponMountProps {
  weapon: WeaponId;
  knightRoot: THREE.Object3D;
  heraldryColor: string;
}

/**
 * Lazy-loads only the currently selected weapon GLB inside its own <Suspense fallback={null}>
 * so switching weapons never unmounts the lobby character or resets AnimationMixer.
 */
function LobbyWeaponMount({ weapon, knightRoot, heraldryColor }: LobbyWeaponMountProps) {
  const weaponGltf = useGLTF(WEAPON_MODEL_URLS[weapon]);
  const mountedRef = useRef<THREE.Object3D[]>([]);
  const heraldryColorRef = useRef(heraldryColor);
  heraldryColorRef.current = heraldryColor;

  useEffect(() => {
    const mounted: THREE.Object3D[] = [];
    for (const { meshName, socketName } of WEAPON_SOCKET_MAP[weapon]) {
      const socket = knightRoot.getObjectByName(socketName);
      const mesh = weaponGltf.scene.getObjectByName(meshName);
      if (!socket || !mesh) {
        throw new Error(
          `[LobbyWeaponMount] missing ${!socket ? socketName : meshName}; re-run bake_sockets.py`,
        );
      }
      const copy = mesh.clone(true);
      prepareWeaponMaterials(copy, heraldryColorRef.current);
      socket.add(copy);
      mounted.push(copy);
    }
    mountedRef.current = mounted;

    return () => {
      for (const obj of mounted) {
        obj.removeFromParent();
      }
      mountedRef.current = [];
    };
  }, [weapon, weaponGltf.scene, knightRoot]);

  // Live heraldry color update without re-cloning weapon meshes
  useEffect(() => {
    for (const obj of mountedRef.current) {
      tintTeamAccent(obj, heraldryColor);
    }
  }, [heraldryColor]);

  return null;
}

function LobbyKnight({
  weapon,
  heraldryColor,
  classId = "vanguard",
  yawRef,
  userRotatedRef,
  onReady,
}: LobbyKnightInternalProps) {
  const turntableRef = useRef<Group>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const actionsRef = useRef<{
    idle?: THREE.AnimationAction;
    hm_idle?: THREE.AnimationAction;
    bx_idle?: THREE.AnimationAction;
    ax_idle?: THREE.AnimationAction;
  }>({});
  const activeClipRef = useRef<"idle" | "hm_idle" | "bx_idle" | "ax_idle" | null>(null);

  const fighterGltf = useGLTF(CLASS_MODEL_URLS[classId]);

  const knightRoot = useMemo(() => {
    const cloned = cloneSkeleton(fighterGltf.scene);
    prepareCharacterMaterials(cloned);
    return cloned;
  }, [fighterGltf.scene]);

  // Strict Mode safe mixer creation & cleanup inside useEffect
  useEffect(() => {
    const mixer = new THREE.AnimationMixer(knightRoot);
    const actions: {
      idle?: THREE.AnimationAction;
      hm_idle?: THREE.AnimationAction;
      bx_idle?: THREE.AnimationAction;
      ax_idle?: THREE.AnimationAction;
    } = {};
    for (const clip of fighterGltf.animations) {
      if (clip.name === "idle" || clip.name === "hm_idle" || clip.name === "bx_idle" || clip.name === "ax_idle") {
        const act = mixer.clipAction(clip);
        act.setLoop(THREE.LoopRepeat, Infinity);
        actions[clip.name] = act;
      }
    }
    mixerRef.current = mixer;
    actionsRef.current = actions;

    const initial: "idle" | "hm_idle" | "bx_idle" | "ax_idle" =
      weapon === "great_sword"
        ? "hm_idle"
        : weapon === "battle_axe"
          ? "ax_idle"
          : weapon === "iron_gauntlets" && classId !== "juggernaut"
            ? "bx_idle"
            : "idle";
    const startAct = actions[initial] ?? (weapon === "battle_axe" ? actions.ax_idle : actions.idle);
    if (startAct) {
      startAct.reset().play();
      activeClipRef.current = actions[initial] ? initial : weapon === "battle_axe" ? "ax_idle" : "idle";
    }

    return () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(knightRoot);
      mixerRef.current = null;
      actionsRef.current = {};
      activeClipRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knightRoot, fighterGltf.animations]);

  useEffect(() => {
    onReady?.();
  }, [onReady]);

  // Smoothly cross-fade idle clip when weapon changes
  useEffect(() => {
    const target: "idle" | "hm_idle" | "bx_idle" | "ax_idle" =
      weapon === "great_sword"
        ? "hm_idle"
        : weapon === "battle_axe"
          ? "ax_idle"
          : weapon === "iron_gauntlets" && classId !== "juggernaut"
            ? "bx_idle"
            : "idle";
    const actions = actionsRef.current;
    const nextAct = actions[target] ?? (weapon === "battle_axe" ? actions.ax_idle : actions.idle);
    if (!nextAct || activeClipRef.current === target) return;
    Object.values(actions).forEach((other) => {
      if (other && other !== nextAct && other.isRunning()) {
        other.fadeOut(0.18);
      }
    });
    nextAct.reset().setEffectiveWeight(1).fadeIn(0.18).play();
    activeClipRef.current = target;
  }, [weapon, classId]);

  useFrame((state, delta) => {
    const root = turntableRef.current;
    if (!root) return;
    const dt = Math.min(delta, 0.05);

    // Smooth 360° turntable: gentle heroic sway until the user grabs & rotates
    if (userRotatedRef.current) {
      const diff = yawRef.current - root.rotation.y;
      root.rotation.y += diff * Math.min(1, dt * 14);
    } else {
      const target = DEFAULT_HERO_YAW + Math.sin(state.clock.elapsedTime * 0.45) * 0.24;
      root.rotation.y = target;
      yawRef.current = target;
    }

    mixerRef.current?.update(dt);
  });

  return (
    <group ref={turntableRef} position={[0, 0, 0]} rotation={[0, -Math.PI * 0.35, 0]}>
      {/* Heraldry ground ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
        <ringGeometry args={[0.52, 0.66, 48]} />
        <meshBasicMaterial color={heraldryColor} transparent opacity={0.85} />
      </mesh>
      <primitive object={knightRoot} />
      <Suspense fallback={null}>
        <LobbyWeaponMount
          key={weapon}
          weapon={weapon}
          knightRoot={knightRoot}
          heraldryColor={heraldryColor}
        />
      </Suspense>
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

function LobbyCameraRig({ zoomRef }: { zoomRef: React.MutableRefObject<number> }) {
  const { camera } = useThree();
  useEffect(() => {
    camera.position.set(0, 1.32, DEFAULT_CAMERA_Z);
    camera.lookAt(0, 0.92, 0);
    camera.updateProjectionMatrix();
  }, [camera]);
  useFrame((_state, delta) => {
    const dt = Math.min(delta, 0.05);
    const targetZ = zoomRef.current;
    const t = targetZ - camera.position.z;
    if (Math.abs(t) > 0.001) {
      camera.position.z += t * Math.min(1, dt * 10);
      const zoomFactor = THREE.MathUtils.clamp(
        (DEFAULT_CAMERA_Z - camera.position.z) / (DEFAULT_CAMERA_Z - MIN_CAMERA_Z),
        0,
        1,
      );
      camera.position.y = THREE.MathUtils.lerp(1.32, 1.18, zoomFactor);
      camera.lookAt(0, THREE.MathUtils.lerp(0.92, 1.05, zoomFactor), 0);
    }
  });
  return null;
}

export function LobbyHeroScene({ weapon, heraldryColor, classId = "vanguard" }: LobbyHeroSceneProps) {
  const yawRef = useRef<number>(DEFAULT_HERO_YAW);
  const userRotatedRef = useRef<boolean>(false);
  const zoomRef = useRef<number>(DEFAULT_CAMERA_Z);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const [displayedClassId, setDisplayedClassId] = useState<CharacterClassId>(classId);
  const [isPending, startTransition] = useTransition();
  const [initialReady, setInitialReady] = useState(false);

  const handleReady = useCallback(() => {
    setInitialReady(true);
  }, []);

  // Transition class changes so <Suspense> keeps the current knight visible until the next GLB resolves
  useEffect(() => {
    if (classId === displayedClassId) return;
    startTransition(() => {
      setDisplayedClassId(classId);
    });
  }, [classId, displayedClassId]);

  // Idle-preload remaining class & weapon GLBs in the background after initial mount
  useEffect(() => {
    const activeClassUrl = CLASS_MODEL_URLS[classId];
    const activeWeaponUrl = WEAPON_MODEL_URLS[weapon];
    const remainingUrls = [
      ...Object.values(CLASS_MODEL_URLS).filter((url) => url !== activeClassUrl),
      ...Object.values(WEAPON_MODEL_URLS).filter((url) => url !== activeWeaponUrl),
    ];

    let cancelled = false;
    const preloadRemaining = () => {
      if (cancelled) return;
      for (const url of remainingUrls) {
        useGLTF.preload(url);
      }
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === "function") {
      const idleId = win.requestIdleCallback(preloadRemaining, { timeout: 1200 });
      return () => {
        cancelled = true;
        win.cancelIdleCallback?.(idleId);
      };
    }

    const timerId = window.setTimeout(preloadRemaining, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { active: true, lastX: e.clientX };
    userRotatedRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    dragRef.current.lastX = e.clientX;
    yawRef.current += dx * 0.011;
  };
  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    zoomRef.current = THREE.MathUtils.clamp(
      zoomRef.current + e.deltaY * 0.0025,
      MIN_CAMERA_Z,
      MAX_CAMERA_Z,
    );
  };
  const handleDoubleClick = () => {
    yawRef.current = DEFAULT_HERO_YAW;
    zoomRef.current = DEFAULT_CAMERA_Z;
    userRotatedRef.current = false;
  };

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
      <div
        className="relative h-full w-full cursor-grab select-none bg-[#c7d8e8] active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
      >
        <Canvas
          shadows="percentage"
          dpr={[1, 1.5]}
          gl={{
            antialias: true,
            alpha: false,
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.05,
          }}
          camera={{ fov: 38, near: 0.1, far: 80, position: [0, 1.32, DEFAULT_CAMERA_Z] }}
        >
          <LobbyCameraRig zoomRef={zoomRef} />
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
            <LobbyKnight
              key={displayedClassId}
              weapon={weapon}
              heraldryColor={heraldryColor}
              classId={displayedClassId}
              yawRef={yawRef}
              userRotatedRef={userRotatedRef}
              onReady={handleReady}
            />
          </Suspense>
        </Canvas>
        {(!initialReady || isPending) && (
          <div className="pointer-events-none fixed inset-x-0 bottom-24 z-10 flex justify-center">
            <div className="flex items-center gap-2 rounded-full border border-amber-900/20 bg-[#f6efe2]/85 px-3.5 py-1.5 text-xs font-medium text-amber-950 shadow-sm backdrop-blur-sm">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-amber-900/25 border-t-amber-800" />
              <span>{initialReady ? "Switching fighter…" : "Loading fighter…"}</span>
            </div>
          </div>
        )}
      </div>
    </LobbyCanvasErrorBoundary>
  );
}
