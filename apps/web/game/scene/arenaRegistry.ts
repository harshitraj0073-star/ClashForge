export type ArenaId = "colosseum" | "frostfall_citadel" | "infernal_forge";
export type ArenaVfxType = "embers" | "snow" | "none";

export interface ArenaConfig {
  id: ArenaId;
  label: string;
  modelUrl: string;
  available: boolean;
  background: string;
  fog: { color: string; near: number; far: number };
  lighting: {
    ambientIntensity: number; // hemisphereLight intensity
    hemiSky: string;
    hemiGround: string;
    directionalIntensity: number;
    directionalColor: string;
    directionalPos: [number, number, number];
    rimIntensity: number;
    rimColor: string;
  };
  shadows: boolean;
  vfx: { type: ArenaVfxType; enabled: boolean };
}

export const ARENA_REGISTRY: Record<ArenaId, ArenaConfig> = {
  colosseum: {
    id: "colosseum",
    label: "Sunlit Colosseum",
    modelUrl: "/models/arena.glb?v=pbr3",
    available: true,
    background: "#c7d8e8",
    fog: { color: "#dfd4c2", near: 22, far: 58 },
    lighting: {
      ambientIntensity: 0.95,
      hemiSky: "#bfd7ed",
      hemiGround: "#9c876c",
      directionalIntensity: 2.25,
      directionalColor: "#fff1d6",
      directionalPos: [11, 14, 9],
      rimIntensity: 0.65,
      rimColor: "#cfe2f3",
    },
    shadows: true,
    vfx: { type: "embers", enabled: true },
  },
  frostfall_citadel: {
    id: "frostfall_citadel",
    label: "Frostfall Citadel",
    modelUrl: "/models/frostfall_citadel.glb?v=ao1",
    available: true,
    background: "#0c1c30",
    fog: { color: "#142a44", near: 22, far: 60 },
    lighting: {
      ambientIntensity: 1.05,
      hemiSky: "#7aa7d9",
      hemiGround: "#2f435a",
      directionalIntensity: 2.35,
      directionalColor: "#dceeff",
      directionalPos: [10, 15, 8],
      rimIntensity: 0.85,
      rimColor: "#65dfff",
    },
    shadows: true,
    vfx: { type: "snow", enabled: true },
  },
  infernal_forge: {
    id: "infernal_forge",
    label: "Infernal Forge",
    modelUrl: "/models/infernal_forge.glb?v=ao1",
    available: true,
    background: "#0e090a",
    fog: { color: "#1d120f", near: 19, far: 56 },
    lighting: {
      ambientIntensity: 0.85,
      hemiSky: "#fdba74",
      hemiGround: "#3a2319",
      directionalIntensity: 2.55,
      directionalColor: "#ffddb5",
      directionalPos: [9, 13, 8],
      rimIntensity: 0.9,
      rimColor: "#7c8fa6",
    },
    shadows: true,
    vfx: { type: "embers", enabled: true },
  },
};

export const ARENA_LIST: readonly ArenaConfig[] = [
  ARENA_REGISTRY.colosseum,
  ARENA_REGISTRY.frostfall_citadel,
  ARENA_REGISTRY.infernal_forge,
];

export function getArenaConfig(id?: ArenaId | null): ArenaConfig {
  if (id && id in ARENA_REGISTRY) {
    const cfg = ARENA_REGISTRY[id];
    if (cfg.available) return cfg;
  }
  return ARENA_REGISTRY.colosseum;
}
