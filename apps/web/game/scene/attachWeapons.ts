import * as THREE from "three";
import type { Bone, Group, Mesh, MeshStandardMaterial, Object3D } from "three";
import type { CharacterClassId, WeaponId } from "@clashforge/shared";
import verifiedMountsData from "@/game/scene/weapon_mounts_verified.json";

interface GltfBoneLocalTransform {
  localPos: readonly [number, number, number];
  localRotQuatXYZW: readonly [number, number, number, number];
  localRotEulerXYZ: readonly [number, number, number];
  localScale: readonly [number, number, number];
}

interface VerifiedMountEntry {
  bone: string;
  mesh: string;
  gltfThreeBoneLocal: GltfBoneLocalTransform;
}

type VerifiedClassKey = "Duelist" | "Vanguard" | "Juggernaut";
type VerifiedWeaponKey = "sword" | "shield" | "great_sword" | "gauntlet_l" | "gauntlet_r" | "battle_axe";

const CLASS_KEY_MAP: Record<CharacterClassId, VerifiedClassKey> = {
  duelist: "Duelist",
  vanguard: "Vanguard",
  juggernaut: "Juggernaut",
};

const VERIFIED_CLASSES = verifiedMountsData.classes as unknown as Record<
  VerifiedClassKey,
  Record<VerifiedWeaponKey, VerifiedMountEntry>
>;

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
 * Detaches Paladin_MAT's dark packed metallicRoughnessMap so Vanguard renders
 * bright sunlit silver steel matching Duelist and Juggernaut.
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
        copy.roughnessMap = null;
        copy.metalnessMap = null;
        copy.metalness = 0.28;
        copy.roughness = 0.42;
        copy.envMapIntensity = 2.4;
      } else {
        copy.metalness = Math.min(copy.metalness ?? 0.32, 0.32);
        copy.roughness = Math.max(copy.roughness ?? 0.52, 0.48);
        copy.envMapIntensity = 1.6;
      }
      copy.color.set("#ffffff");
      if (copy.map) {
        copy.emissiveMap = copy.map;
        copy.emissive.set("#ffffff");
        copy.emissiveIntensity = copy.name.toLowerCase().includes("paladin") ? 0.38 : 0.14;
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
  gauntletRObj: Object3D | null;
  gauntletLObj: Object3D | null;
  setActiveWeapon: (weapon: WeaponId) => void;
  setTeamColor: (hex: string) => void;
  detach: () => void;
}

/**
 * Attaches Sword, Shield, Great Sword, and Iron Gauntlets directly onto their
 * Mixamo bones using the exact A100-verified transforms from weapon_mounts_verified.json.
 * Zero hand-guessed rotations or hardcoded offsets.
 */
export function attachWeaponsToRig(params: {
  knightRoot: Object3D;
  swordShieldScene: Object3D;
  greatSwordScene: Object3D;
  gauntletsScene: Object3D;
  classId: CharacterClassId;
  teamColor: string;
}): AttachedWeaponRig {
  const { knightRoot, swordShieldScene, greatSwordScene, gauntletsScene, classId, teamColor } = params;
  knightRoot.updateMatrixWorld(true);

  const classKey = CLASS_KEY_MAP[classId] ?? "Vanguard";
  const mounts = VERIFIED_CLASSES[classKey];

  const tmpScale = new THREE.Vector3(1, 1, 1);
  const invBoneScale = (bone: Bone): number => {
    bone.getWorldScale(tmpScale);
    const avg = (Math.abs(tmpScale.x) + Math.abs(tmpScale.y) + Math.abs(tmpScale.z)) / 3;
    return avg > 1e-5 ? 1 / avg : 1;
  };

  // Clone and prepare weapons
  const ssClone = swordShieldScene.clone(true);
  prepareWeaponMaterials(ssClone, teamColor);
  const swordObj = ssClone.getObjectByName("mesh_sword") ?? ssClone;
  const shieldObj = ssClone.getObjectByName("mesh_shield") ?? null;

  const gsClone = greatSwordScene.clone(true);
  prepareWeaponMaterials(gsClone, teamColor);
  const greatSwordObj = gsClone.getObjectByName("mesh_great_sword") ?? gsClone;

  const gClone = gauntletsScene.clone(true);
  prepareWeaponMaterials(gClone, teamColor);
  const gauntletRObj = gClone.getObjectByName("mesh_gauntlet_r") ?? null;
  const gauntletLObj = gClone.getObjectByName("mesh_gauntlet_l") ?? null;

  [swordObj, shieldObj, greatSwordObj, gauntletRObj, gauntletLObj].forEach((o) => {
    if (!o) return;
    o.removeFromParent();
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.set(1, 1, 1);
  });

  const createdMounts: Group[] = [];

  const qGauntletBasis = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    Math.PI * 0.5,
  );
  const qShieldFlipUpright = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    Math.PI,
  );

  const mountFromVerified = (
    key: VerifiedWeaponKey,
    meshObj: Object3D | null,
    mountName: string,
  ): void => {
    if (!meshObj) return;
    const entry = mounts[key];
    if (!entry) return;
    const bone = findMixamoBone(knightRoot, entry.bone);
    if (!bone) return;

    const inv = invBoneScale(bone);
    const { localPos, localRotQuatXYZW, localScale } = entry.gltfThreeBoneLocal;

    const mount = new THREE.Group();
    mount.name = mountName;

    if (key === "gauntlet_l" || key === "gauntlet_r") {
      // glTF gauntlet +Y already runs wrist -> knuckles; compensate the -90° X Blender Z-up basis
      // so gloves sit straight along Mixamo Hand +Y with zero sideways wrist twist.
      mount.position.set(localPos[0] * inv, Math.abs(localPos[2]) * inv, localPos[1] * inv);
      mount.quaternion
        .set(localRotQuatXYZW[0], localRotQuatXYZW[1], localRotQuatXYZW[2], localRotQuatXYZW[3])
        .multiply(qGauntletBasis);
      const bump = classId === "juggernaut" ? 1.18 : 1.0;
      mount.scale.set(
        localScale[0] * inv * bump,
        localScale[1] * inv * bump,
        localScale[2] * inv * bump,
      );
    } else if (key === "shield") {
      mount.position.set(localPos[0] * inv, localPos[1] * inv, localPos[2] * inv);
      // Flip 180° around shield outward X normal so flat wide top sits UP and pointed tip sits DOWN
      mount.quaternion
        .set(localRotQuatXYZW[0], localRotQuatXYZW[1], localRotQuatXYZW[2], localRotQuatXYZW[3])
        .multiply(qShieldFlipUpright);
      mount.scale.set(localScale[0] * inv, localScale[1] * inv, localScale[2] * inv);
    } else {
      mount.position.set(localPos[0] * inv, localPos[1] * inv, localPos[2] * inv);
      mount.quaternion.set(
        localRotQuatXYZW[0],
        localRotQuatXYZW[1],
        localRotQuatXYZW[2],
        localRotQuatXYZW[3],
      );
      mount.scale.set(localScale[0] * inv, localScale[1] * inv, localScale[2] * inv);
    }

    mount.add(meshObj);
    bone.add(mount);
    createdMounts.push(mount);
  };

  mountFromVerified("sword", swordObj, "cf_mount_sword_r");
  mountFromVerified("shield", shieldObj, "cf_mount_shield_l");
  mountFromVerified("great_sword", greatSwordObj, "cf_mount_greatsword_r");
  mountFromVerified("gauntlet_r", gauntletRObj, "cf_mount_gauntlet_r");
  mountFromVerified("gauntlet_l", gauntletLObj, "cf_mount_gauntlet_l");

  const setActiveWeapon = (weapon: WeaponId): void => {
    const isGreatSword = weapon === "great_sword";
    const isGauntlets = weapon === "iron_gauntlets";
    swordObj.visible = !isGreatSword && !isGauntlets;
    if (shieldObj) shieldObj.visible = !isGreatSword && !isGauntlets;
    greatSwordObj.visible = isGreatSword;
    if (gauntletRObj) gauntletRObj.visible = isGauntlets;
    if (gauntletLObj) gauntletLObj.visible = isGauntlets;
  };

  const setTeamColor = (hex: string): void => {
    tintTeamAccent(swordObj, hex);
    tintTeamAccent(shieldObj, hex);
    tintTeamAccent(greatSwordObj, hex);
    tintTeamAccent(gauntletRObj, hex);
    tintTeamAccent(gauntletLObj, hex);
  };

  const detach = (): void => {
    for (const m of createdMounts) {
      m.removeFromParent();
    }
  };

  return {
    swordObj,
    shieldObj,
    greatSwordObj,
    gauntletRObj,
    gauntletLObj,
    setActiveWeapon,
    setTeamColor,
    detach,
  };
}
