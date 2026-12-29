"use client";

import { useSyncExternalStore } from "react";
import type { CharacterClassId, PlayerSlot, WeaponId } from "@clashforge/shared";
import type { CameraMode } from "@/game/scene/DuelCamera";

export type HeraldryId =
  | "royal_cobalt"
  | "burnt_amber"
  | "crimson_guard"
  | "gilded_paladin"
  | "emerald_knight";

export interface HeraldryPalette {
  id: HeraldryId;
  name: string;
  primary: string;
  swatchClass: string;
}

export const HERALDRY_PALETTES: readonly HeraldryPalette[] = [
  { id: "royal_cobalt", name: "Royal Cobalt", primary: "#0284c7", swatchClass: "bg-[#0284c7]" },
  { id: "burnt_amber", name: "Burnt Amber", primary: "#d97706", swatchClass: "bg-[#d97706]" },
  { id: "crimson_guard", name: "Crimson Guard", primary: "#b91c1c", swatchClass: "bg-[#b91c1c]" },
  { id: "gilded_paladin", name: "Gilded Paladin", primary: "#ca8a04", swatchClass: "bg-[#ca8a04]" },
  { id: "emerald_knight", name: "Emerald Knight", primary: "#059669", swatchClass: "bg-[#059669]" },
] as const;

export type ShadowQuality = "off" | "medium" | "high";
export type ResolutionScale = 0.75 | 0.85 | 1.0;

export interface VideoSettings {
  resolutionScale: ResolutionScale;
  shadows: ShadowQuality;
  fov: number;
  defaultCamera: CameraMode;
  showFps: boolean;
}

export interface AudioSettings {
  masterVolume: number; // 0..1
  sfxVolume: number; // 0..1
  uiVolume: number; // 0..1
  muted: boolean;
}

export interface KeybindSettings {
  light: string;
  heavy: string;
  block: string;
  dodge: string;
  skill: string;
  camera: string;
  emote: string;
}

export interface LockerSettings {
  defaultWeapon: WeaponId;
  defaultClass: CharacterClassId;
  heraldryId: HeraldryId;
}

export interface ClashforgeSettings {
  video: VideoSettings;
  audio: AudioSettings;
  keybinds: KeybindSettings;
  locker: LockerSettings;
}

export const DEFAULT_SETTINGS: ClashforgeSettings = {
  video: {
    resolutionScale: 1.0,
    shadows: "high",
    fov: 48,
    defaultCamera: "third_person",
    showFps: true,
  },
  audio: {
    masterVolume: 0.85,
    sfxVolume: 0.9,
    uiVolume: 0.8,
    muted: false,
  },
  keybinds: {
    light: "KeyJ",
    heavy: "KeyK",
    block: "Space",
    dodge: "ShiftLeft",
    skill: "KeyE",
    camera: "KeyC",
    emote: "KeyZ",
  },
  locker: {
    defaultWeapon: "sword_shield",
    defaultClass: "vanguard",
    heraldryId: "royal_cobalt",
  },
};

const STORAGE_KEY = "clashforge:settings:v1";

const VALID_HERALDRY = new Set<string>(HERALDRY_PALETTES.map((p) => p.id));
const VALID_SCALES = new Set<number>([0.75, 0.85, 1.0]);
const VALID_SHADOWS = new Set<string>(["off", "medium", "high"]);

function clamp01(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
}

function sanitizeSettings(raw: unknown): ClashforgeSettings {
  if (!raw || typeof raw !== "object") return DEFAULT_SETTINGS;
  const obj = raw as Partial<Record<keyof ClashforgeSettings, Record<string, unknown>>>;
  const v = obj.video ?? {};
  const a = obj.audio ?? {};
  const k = obj.keybinds ?? {};
  const l = obj.locker ?? {};

  const resolutionScale = VALID_SCALES.has(Number(v.resolutionScale))
    ? (Number(v.resolutionScale) as ResolutionScale)
    : DEFAULT_SETTINGS.video.resolutionScale;
  const shadows = VALID_SHADOWS.has(String(v.shadows))
    ? (String(v.shadows) as ShadowQuality)
    : DEFAULT_SETTINGS.video.shadows;
  const fov =
    typeof v.fov === "number" && Number.isFinite(v.fov)
      ? Math.round(Math.max(42, Math.min(62, v.fov)))
      : DEFAULT_SETTINGS.video.fov;
  const defaultCamera: CameraMode =
    v.defaultCamera === "classic" || v.defaultCamera === "third_person"
      ? v.defaultCamera
      : DEFAULT_SETTINGS.video.defaultCamera;
  const showFps = typeof v.showFps === "boolean" ? v.showFps : DEFAULT_SETTINGS.video.showFps;

  const defaultWeapon: WeaponId =
    l.defaultWeapon === "war_hammer" || l.defaultWeapon === "great_sword"
      ? "great_sword"
      : l.defaultWeapon === "sword_shield" ||
          l.defaultWeapon === "iron_gauntlets" ||
          l.defaultWeapon === "battle_axe"
        ? l.defaultWeapon
        : DEFAULT_SETTINGS.locker.defaultWeapon;
  const defaultClass: CharacterClassId =
    l.defaultClass === "duelist" || l.defaultClass === "juggernaut" || l.defaultClass === "vanguard"
      ? l.defaultClass
      : DEFAULT_SETTINGS.locker.defaultClass;
  const heraldryId: HeraldryId = VALID_HERALDRY.has(String(l.heraldryId))
    ? (String(l.heraldryId) as HeraldryId)
    : DEFAULT_SETTINGS.locker.heraldryId;

  const strKey = (val: unknown, fallback: string) =>
    typeof val === "string" && val.length > 0 && val.length <= 24 ? val : fallback;

  return {
    video: { resolutionScale, shadows, fov, defaultCamera, showFps },
    audio: {
      masterVolume: clamp01(a.masterVolume, DEFAULT_SETTINGS.audio.masterVolume),
      sfxVolume: clamp01(a.sfxVolume, DEFAULT_SETTINGS.audio.sfxVolume),
      uiVolume: clamp01(a.uiVolume, DEFAULT_SETTINGS.audio.uiVolume),
      muted: typeof a.muted === "boolean" ? a.muted : DEFAULT_SETTINGS.audio.muted,
    },
    keybinds: {
      light: strKey(k.light, DEFAULT_SETTINGS.keybinds.light),
      heavy: strKey(k.heavy, DEFAULT_SETTINGS.keybinds.heavy),
      block: strKey(k.block, DEFAULT_SETTINGS.keybinds.block),
      dodge: strKey(k.dodge, DEFAULT_SETTINGS.keybinds.dodge),
      skill: strKey(k.skill, DEFAULT_SETTINGS.keybinds.skill),
      camera: strKey(k.camera, DEFAULT_SETTINGS.keybinds.camera),
      emote: strKey(k.emote, DEFAULT_SETTINGS.keybinds.emote),
    },
    locker: { defaultWeapon, defaultClass, heraldryId },
  };
}

let cachedSettings: ClashforgeSettings = DEFAULT_SETTINGS;
let hydrated = false;
const listeners = new Set<() => void>();

function loadFromStorage(): ClashforgeSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function ensureHydrated(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  cachedSettings = loadFromStorage();
}

function persistAndNotify(next: ClashforgeSettings): void {
  cachedSettings = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore private-browsing storage quota errors
    }
  }
  listeners.forEach((fn) => fn());
}

export function getSettingsSnapshot(): ClashforgeSettings {
  ensureHydrated();
  return cachedSettings;
}

function getServerSnapshot(): ClashforgeSettings {
  return DEFAULT_SETTINGS;
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updateVideoSettings(patch: Partial<VideoSettings>): void {
  const cur = getSettingsSnapshot();
  persistAndNotify({ ...cur, video: { ...cur.video, ...patch } });
}

export function updateAudioSettings(patch: Partial<AudioSettings>): void {
  const cur = getSettingsSnapshot();
  persistAndNotify({ ...cur, audio: { ...cur.audio, ...patch } });
}

export function updateKeybindSettings(patch: Partial<KeybindSettings>): void {
  const cur = getSettingsSnapshot();
  persistAndNotify({ ...cur, keybinds: { ...cur.keybinds, ...patch } });
}

export function updateLockerSettings(patch: Partial<LockerSettings>): void {
  const cur = getSettingsSnapshot();
  persistAndNotify({ ...cur, locker: { ...cur.locker, ...patch } });
}

export function resetAllSettings(): void {
  persistAndNotify(DEFAULT_SETTINGS);
}

export function resetKeybinds(): void {
  const cur = getSettingsSnapshot();
  persistAndNotify({ ...cur, keybinds: { ...DEFAULT_SETTINGS.keybinds } });
}

export function useClashforgeSettings(): ClashforgeSettings {
  return useSyncExternalStore(subscribeSettings, getSettingsSnapshot, getServerSnapshot);
}

export function getHeraldryPalette(id: HeraldryId): HeraldryPalette {
  return HERALDRY_PALETTES.find((p) => p.id === id) ?? HERALDRY_PALETTES[0]!;
}

/**
 * Resolves the team_accent / ring hex color for a fighter slot.
 * The local player gets their chosen Heraldry palette; the opponent always gets
 * a high-contrast complementary hue if their default would collide.
 */
export function resolveSlotColor(
  slot: PlayerSlot,
  localSlot: PlayerSlot,
  localHeraldryId: HeraldryId,
): string {
  const localHex = getHeraldryPalette(localHeraldryId).primary;
  if (slot === localSlot) return localHex;
  if (localHeraldryId === "burnt_amber" || localHeraldryId === "gilded_paladin") {
    return "#0284c7"; // Royal Cobalt contrast
  }
  return "#d97706"; // Burnt Amber contrast
}

export function formatKeyCode(code: string): string {
  if (code === "Space") return "Space";
  if (code === "ShiftLeft" || code === "ShiftRight") return "Shift";
  if (code === "ControlLeft" || code === "ControlRight") return "Ctrl";
  if (code === "AltLeft" || code === "AltRight") return "Alt";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code;
}

export function matchesKeybind(eventCode: string, boundCode: string): boolean {
  if (eventCode === boundCode) return true;
  if (
    (boundCode === "ShiftLeft" || boundCode === "ShiftRight") &&
    (eventCode === "ShiftLeft" || eventCode === "ShiftRight")
  ) {
    return true;
  }
  return false;
}
