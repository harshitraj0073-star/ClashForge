import * as THREE from "three";
import type { Bone, Mesh, MeshStandardMaterial, Object3D } from "three";
import type { CharacterClassId, WeaponId } from "@clashforge/shared";

/** Matches Mixamo bone names whether GLTFLoader preserved colons or stripped them. */
export function findMixamoBone(root: Object3D, suffix: string): Bone | undefined {
  const clean = suffix.replace(/^mixamorig:?/i, "");
  const target = `mixamorig${clean}`.toLowerCase();
  const targetColon = `mixamorig:${clean}`.toLowerCase();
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

/**
 * Shared character material calibration for LobbyHeroScene & FighterMesh.
 * Preserves packed PBR metallicRoughnessTexture (ORM) maps from Phase 1/2 upgrades
 * while keeping subtle golden-hour shadow fill without blowing out light armor.
 */
export function prepareCharacterMaterials(root: Object3D): void {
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
        copy.envMapIntensity = 1.25;
      } else {
        copy.metalness = Math.min(copy.metalness ?? 0.32, 0.38);
        copy.roughness = Math.max(copy.roughness ?? 0.48, 0.42);
        copy.envMapIntensity = 1.15;
      }
      copy.color.set("#ffffff");
      if (copy.map) {
        copy.emissiveMap = copy.map;
        copy.emissive.set("#ffffff");
        copy.emissiveIntensity = 0.04;
      }
      return copy;
    });
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
  });
}

export function prepareWeaponMaterials(root: Object3D, teamHex: string): void {
  const teamCol = new THREE.Color(teamHex);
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
      copy.envMapIntensity = 1.35;
      if (copy.map) {
        copy.emissiveMap = copy.map;
        copy.emissive.set("#ffffff");
        copy.emissiveIntensity = 0.05;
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

export function tintTeamAccent(root: Object3D | null, hex: string): void {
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

export interface AttachedWeaponRig {
  swordObj: Object3D;
  shieldObj: Object3D | null;
  greatSwordObj: Object3D;
  battleAxeObj: Object3D | null;
  gauntletRObj: Object3D | null;
  gauntletLObj: Object3D | null;
  setActiveWeapon: (weapon: WeaponId) => void;
  setTeamColor: (hex: string) => void;
  setAttackTelegraph: (kind: "light" | "heavy" | null) => void;
  detach: () => void;
}

/**
 * Parents each weapon to a socket node baked into the character GLB by
 * tools/bake_sockets.py. All position, rotation and scale data lives in the
 * socket, so there are no offsets or rotation fixes here.
 */
export function attachWeaponsToRig(params: {
  knightRoot: Object3D;
  swordShieldScene: Object3D;
  greatSwordScene: Object3D;
  gauntletsScene: Object3D;
  battleAxeScene?: Object3D;
  classId: CharacterClassId;
  teamColor: string;
}): AttachedWeaponRig {
  const { knightRoot, swordShieldScene, greatSwordScene, gauntletsScene, battleAxeScene, teamColor } = params;
  const mounted: Object3D[] = [];

  const mount = (source: Object3D, meshName: string, socketName: string): Object3D => {
    const socket = knightRoot.getObjectByName(socketName);
    const mesh = source.getObjectByName(meshName);
    // Fail loudly: a silent return is how a missing weapon goes unnoticed.
    if (!socket || !mesh) {
      throw new Error(`[attachWeapons] missing ${!socket ? socketName : meshName}; re-run bake_sockets.py`);
    }
    const copy = mesh.clone(true); // keeps the mesh's own authored transform
    prepareWeaponMaterials(copy, teamColor);
    socket.add(copy);
    mounted.push(copy);
    return copy;
  };

  const swordObj = mount(swordShieldScene, "mesh_sword", "socket_sword_r");
  const shieldObj = mount(swordShieldScene, "mesh_shield", "socket_shield_l");
  const greatSwordObj = mount(greatSwordScene, "mesh_great_sword", "socket_greatsword_r");
  // The mesh names are chirally swapped in iron_gauntlets.glb:
  // "mesh_gauntlet_l" has its thumb on +X, which is a right hand on this rig.
  const gauntletRObj = mount(gauntletsScene, "mesh_gauntlet_l", "socket_gauntlet_r");
  const gauntletLObj = mount(gauntletsScene, "mesh_gauntlet_r", "socket_gauntlet_l");
  const battleAxeObj = battleAxeScene
    ? mount(battleAxeScene, "mesh_battle_axe", "socket_battleaxe_r")
    : null;

  const setActiveWeapon = (weapon: WeaponId): void => {
    const great = weapon === "great_sword";
    const fists = weapon === "iron_gauntlets";
    const axe = weapon === "battle_axe";
    swordObj.visible = shieldObj.visible = !great && !fists && !axe;
    greatSwordObj.visible = great;
    if (battleAxeObj) battleAxeObj.visible = axe;
    gauntletRObj.visible = gauntletLObj.visible = fists;
  };

  let lastTelegraph: "light" | "heavy" | null = null;
  const setAttackTelegraph = (kind: "light" | "heavy" | null): void => {
    if (kind === lastTelegraph) return;
    lastTelegraph = kind;
    const intensity = kind === "heavy" ? 0.55 : kind === "light" ? 0.22 : 0.05;
    const tint = kind === "heavy" ? 0xffb347 : kind === "light" ? 0xfff3d6 : 0xffffff;
    for (const root of mounted) {
      root.traverse((obj) => {
        if (!(obj as Mesh).isMesh) return;
        const mats = Array.isArray((obj as Mesh).material)
          ? ((obj as Mesh).material as MeshStandardMaterial[])
          : [(obj as Mesh).material as MeshStandardMaterial];
        for (const m of mats) {
          if (!m || m.name === "team_accent" || m.name.startsWith("team_accent")) continue;
          if (m.emissive) {
            m.emissive.setHex(tint);
            m.emissiveIntensity = intensity;
          }
        }
      });
    }
  };

  const setTeamColor = (hex: string): void => mounted.forEach((o) => tintTeamAccent(o, hex));
  const detach = (): void => mounted.forEach((o) => o.removeFromParent());

  return {
    swordObj,
    shieldObj,
    greatSwordObj,
    battleAxeObj,
    gauntletRObj,
    gauntletLObj,
    setActiveWeapon,
    setTeamColor,
    setAttackTelegraph,
    detach,
  };
}
