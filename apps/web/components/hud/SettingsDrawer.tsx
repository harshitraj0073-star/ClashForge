"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCcw,
  Volume2,
  X,
} from "lucide-react";
import { combatAudio } from "@/game/audio/combatAudio";
import {
  formatKeyCode,
  resetAllSettings,
  resetKeybinds,
  updateAudioSettings,
  updateKeybindSettings,
  updateVideoSettings,
  useClashforgeSettings,
} from "@/lib/settingsStore";
import type {
  KeybindSettings,
  ResolutionScale,
  ShadowQuality,
} from "@/lib/settingsStore";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
}

type SettingsTab = "video" | "audio" | "keybinds";
type KeybindAction = keyof KeybindSettings;

const KEYBIND_ROWS: ReadonlyArray<{ key: KeybindAction; label: string }> = [
  { key: "light", label: "Light Attack" },
  { key: "heavy", label: "Heavy Attack" },
  { key: "block", label: "Block / Parry" },
  { key: "dodge", label: "Dodge / Dash" },
  { key: "skill", label: "Class Skill" },
  { key: "camera", label: "Camera Toggle" },
  { key: "emote", label: "Quick Emotes" },
];

export function SettingsDrawer({ open, onClose }: SettingsDrawerProps) {
  const settings = useClashforgeSettings();
  const [tab, setTab] = useState<SettingsTab>("video");
  const [capturing, setCapturing] = useState<KeybindAction | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Sync live audio mix whenever audio settings change
  useEffect(() => {
    combatAudio.setMix(settings.audio);
  }, [settings.audio]);

  // Track fullscreen state safely (SSR-guarded)
  useEffect(() => {
    if (typeof document === "undefined") return;
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    syncFs();
    document.addEventListener("fullscreenchange", syncFs);
    return () => document.removeEventListener("fullscreenchange", syncFs);
  }, []);

  // Capture keybind or close on Escape while drawer is open
  useEffect(() => {
    if (!open) {
      setCapturing(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (capturing) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === "Escape") {
          setCapturing(null);
          return;
        }
        updateKeybindSettings({ [capturing]: e.code });
        setCapturing(null);
        return;
      }
      if (e.code === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, capturing, onClose]);

  const duplicateCodes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const code of Object.values(settings.keybinds)) {
      const norm = code === "ShiftRight" ? "ShiftLeft" : code;
      counts.set(norm, (counts.get(norm) ?? 0) + 1);
    }
    const dups = new Set<string>();
    counts.forEach((n, code) => {
      if (n > 1) dups.add(code);
    });
    return dups;
  }, [settings.keybinds]);

  const toggleFullscreen = async () => {
    if (typeof document === "undefined") return;
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen rejections in embedded/restricted viewports
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/45 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-amber-900/25 bg-[#f6efe2]/95 text-stone-900 shadow-2xl backdrop-blur-md">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-amber-900/15 bg-[#ece2cf]/80 px-5 py-3.5">
          <div>
            <p className="text-[10px] font-bold tracking-[0.24em] text-amber-800 uppercase">
              ClashForge Preferences
            </p>
            <h2 className="text-lg font-black tracking-wide text-stone-900">SETTINGS</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg border border-stone-400/50 bg-white/70 p-1.5 text-stone-700 transition hover:bg-white hover:text-stone-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="grid grid-cols-3 gap-1.5 border-b border-amber-900/10 bg-[#efe6d6]/70 px-5 py-2.5">
          {(
            [
              { id: "video", label: "Video", Icon: Monitor },
              { id: "audio", label: "Audio", Icon: Volume2 },
              { id: "keybinds", label: "Keybinds", Icon: Keyboard },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setCapturing(null);
                  setTab(id);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold tracking-wider uppercase transition ${
                  active
                    ? "bg-stone-900 text-amber-100 shadow-sm"
                    : "bg-white/60 text-stone-700 hover:bg-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="max-h-[62vh] space-y-4 overflow-y-auto px-5 py-4">
          {tab === "video" && (
            <>
              {/* Resolution Scale */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-stone-900">Resolution Scale</p>
                  <p className="text-xs text-stone-600">Lower scale boosts FPS on integrated GPUs</p>
                </div>
                <div className="flex gap-1 rounded-xl bg-stone-200/80 p-1">
                  {([0.75, 0.85, 1.0] as ResolutionScale[]).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => updateVideoSettings({ resolutionScale: sc })}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                        settings.video.resolutionScale === sc
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-white/70"
                      }`}
                    >
                      {Math.round(sc * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              {/* Shadow Quality */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-stone-900">Shadow Quality</p>
                  <p className="text-xs text-stone-600">Sunlit colosseum dynamic shadow map</p>
                </div>
                <div className="flex gap-1 rounded-xl bg-stone-200/80 p-1">
                  {(
                    [
                      { id: "off", label: "Off" },
                      { id: "medium", label: "Med 1024" },
                      { id: "high", label: "High 2048" },
                    ] as Array<{ id: ShadowQuality; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateVideoSettings({ shadows: opt.id })}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                        settings.video.shadows === opt.id
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-white/70"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Camera FOV */}
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-stone-900">Camera FOV</p>
                  <span className="font-mono text-xs font-bold text-amber-800">
                    {settings.video.fov}°
                  </span>
                </div>
                <input
                  type="range"
                  min={42}
                  max={62}
                  step={1}
                  value={settings.video.fov}
                  onChange={(e) => updateVideoSettings({ fov: Number(e.target.value) })}
                  className="mt-1.5 h-2 w-full cursor-pointer accent-amber-700"
                />
              </div>

              {/* Default Camera */}
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-stone-900">Default Camera</p>
                  <p className="text-xs text-stone-600">Toggle anytime mid-duel with C</p>
                </div>
                <div className="flex gap-1 rounded-xl bg-stone-200/80 p-1">
                  {(
                    [
                      { id: "third_person", label: "Third-Person" },
                      { id: "classic", label: "3/4 Arena" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateVideoSettings({ defaultCamera: opt.id })}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                        settings.video.defaultCamera === opt.id
                          ? "bg-stone-900 text-white"
                          : "text-stone-700 hover:bg-white/70"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Show FPS + Fullscreen */}
              <div className="flex items-center justify-between gap-4 border-t border-amber-900/10 pt-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-bold text-stone-900">
                  <input
                    type="checkbox"
                    checked={settings.video.showFps}
                    onChange={(e) => updateVideoSettings({ showFps: e.target.checked })}
                    className="h-4 w-4 accent-amber-700"
                  />
                  Show FPS / Ping Badge
                </label>
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-400/60 bg-white/80 px-3 py-1.5 text-xs font-bold text-stone-800 transition hover:bg-white"
                >
                  {isFullscreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" /> Exit Fullscreen
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {tab === "audio" && (
            <>
              {(
                [
                  { key: "masterVolume", label: "Master Volume" },
                  { key: "sfxVolume", label: "Combat SFX" },
                  { key: "uiVolume", label: "UI & Countdown" },
                ] as const
              ).map(({ key, label }) => (
                <div key={key}>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-stone-900">{label}</p>
                    <span className="font-mono text-xs font-bold text-amber-800">
                      {Math.round(settings.audio[key] * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(settings.audio[key] * 100)}
                    onChange={(e) =>
                      updateAudioSettings({ [key]: Number(e.target.value) / 100 })
                    }
                    className="mt-1.5 h-2 w-full cursor-pointer accent-amber-700"
                  />
                </div>
              ))}

              <div className="flex items-center justify-between border-t border-amber-900/10 pt-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-bold text-stone-900">
                  <input
                    type="checkbox"
                    checked={settings.audio.muted}
                    onChange={(e) => updateAudioSettings({ muted: e.target.checked })}
                    className="h-4 w-4 accent-amber-700"
                  />
                  Mute All Audio
                </label>
                <button
                  type="button"
                  onClick={() => {
                    combatAudio.unlock();
                    combatAudio.playUiChime();
                  }}
                  className="rounded-xl border border-stone-400/60 bg-white/80 px-3 py-1.5 text-xs font-bold text-stone-800 hover:bg-white"
                >
                  Test Chime
                </button>
              </div>
            </>
          )}

          {tab === "keybinds" && (
            <>
              {duplicateCodes.size > 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-600/40 bg-amber-100/90 px-3 py-2 text-xs font-semibold text-amber-950">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                  Duplicate keybind detected — assign unique keys for crisp combat inputs.
                </div>
              )}

              <div className="space-y-2">
                {KEYBIND_ROWS.map(({ key, label }) => {
                  const bound = settings.keybinds[key];
                  const norm = bound === "ShiftRight" ? "ShiftLeft" : bound;
                  const isDup = duplicateCodes.has(norm);
                  const isListening = capturing === key;
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between rounded-xl border border-amber-900/10 bg-white/70 px-3.5 py-2"
                    >
                      <span className="text-sm font-bold text-stone-800">{label}</span>
                      <button
                        type="button"
                        onClick={() => setCapturing(isListening ? null : key)}
                        className={`min-w-[96px] rounded-lg border px-3 py-1 font-mono text-xs font-bold transition ${
                          isListening
                            ? "border-sky-600 bg-sky-600 text-white animate-pulse"
                            : isDup
                              ? "border-amber-600 bg-amber-100 text-amber-950"
                              : "border-stone-400/60 bg-stone-100 text-stone-900 hover:border-stone-800"
                        }`}
                      >
                        {isListening ? "Press key..." : formatKeyCode(bound)}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setCapturing(null);
                    resetKeybinds();
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 hover:text-amber-950"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset Keybinds
                </button>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-amber-900/15 bg-[#ece2cf]/75 px-5 py-3">
          <button
            type="button"
            onClick={() => {
              setCapturing(null);
              resetAllSettings();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-stone-600 transition hover:text-stone-950"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset All Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-stone-900 px-5 py-2 text-xs font-black tracking-wider text-amber-100 uppercase transition hover:bg-stone-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
