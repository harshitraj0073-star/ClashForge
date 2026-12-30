"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Bot,
  Check,
  Copy,
  Palette,
  Settings,
  Shield,
  Swords,
} from "lucide-react";
import {
  CHARACTER_CLASS_LIST,
  getCharacterClass,
  getWeaponDefinition,
  isValidRoomCode,
  normalizeRoomCode,
} from "@clashforge/shared";
import type { Difficulty } from "@clashforge/shared";
import { LobbyHeroScene } from "@/components/LobbyHeroScene";
import { HeraldryLocker } from "@/components/hud/HeraldryLocker";
import { SettingsDrawer } from "@/components/hud/SettingsDrawer";
import {
  formatKeyCode,
  getHeraldryPalette,
  updateLockerSettings,
  useClashforgeSettings,
} from "@/lib/settingsStore";

function LandingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const settings = useClashforgeSettings();
  const [joinCode, setJoinCode] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [error, setError] = useState<string | null>(null);
  const [lockerOpen, setLockerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [copiedHint, setCopiedHint] = useState(false);

  const palette = getHeraldryPalette(settings.locker.heraldryId);

  useEffect(() => {
    const roomParam = searchParams.get("room");
    if (roomParam) {
      const normalized = normalizeRoomCode(roomParam);
      if (isValidRoomCode(normalized)) {
        router.replace(`/arena?room=${normalized}`);
      } else {
        setJoinCode(normalized);
      }
    }
  }, [router, searchParams]);

  const handleCreateDuel = () => {
    router.push(`/arena?mode=create&class=${settings.locker.defaultClass}`);
  };

  const handleCopyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedHint(true);
      setTimeout(() => setCopiedHint(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const code = normalizeRoomCode(joinCode);
    if (!isValidRoomCode(code)) {
      setError("Enter a valid 6-character room code (no O, 0, I, or 1).");
      return;
    }
    setError(null);
    router.push(`/arena?room=${code}&class=${settings.locker.defaultClass}`);
  };

  const handlePractice = () => {
    router.push(`/arena?mode=bot&difficulty=${difficulty}&class=${settings.locker.defaultClass}`);
  };

  return (
    <main className="relative min-h-screen w-screen overflow-hidden bg-[#c7d8e8] text-stone-900">
      {/* Live Sunlit 3D Knight Preview */}
      <div className="fixed inset-0 z-0">
        <LobbyHeroScene
          weapon={settings.locker.defaultWeapon}
          heraldryColor={palette.primary}
          classId={settings.locker.defaultClass}
        />
      </div>

      {/* Subtle warm top/bottom readability vignette */}
      <div
        className="pointer-events-none fixed inset-0 z-10"
        style={{
          background:
            "linear-gradient(180deg, rgba(246,239,226,0.55) 0%, rgba(246,239,226,0.0) 24%, rgba(246,239,226,0.0) 76%, rgba(215,198,170,0.65) 100%)",
        }}
      />

      {/* Foreground HUD Shell (pointer-events-none lets drags pass through to 3D 360° turntable) */}
      <div className="pointer-events-none relative z-20 flex min-h-screen flex-col justify-between px-4 py-4 sm:px-8 sm:py-6">
        {/* Top Bar */}
        <header className="pointer-events-auto mx-auto flex w-full max-w-6xl items-center justify-between gap-3">
          <div className="flex items-center gap-3 rounded-2xl border border-amber-900/20 bg-[#f6efe2]/85 px-4 py-2 shadow-sm backdrop-blur-md">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <Swords className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-[0.1em] text-stone-900 sm:text-2xl">
                CLASH<span className="text-amber-700">FORGE</span>
              </h1>
              <p className="text-[10px] font-bold tracking-[0.2em] text-stone-600 uppercase">
                Zero-Login · 1v1 Medieval Arena
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLockerOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-900/20 bg-[#f6efe2]/90 px-3.5 py-2 text-xs font-black tracking-wider text-stone-900 uppercase shadow-sm backdrop-blur-md transition hover:bg-white"
            >
              <span
                className="h-3 w-3 rounded-full border border-stone-900/30"
                style={{ backgroundColor: palette.primary }}
              />
              <Palette className="h-3.5 w-3.5 text-amber-800" />
              Locker
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-900/20 bg-[#f6efe2]/90 px-3.5 py-2 text-xs font-black tracking-wider text-stone-900 uppercase shadow-sm backdrop-blur-md transition hover:bg-white"
            >
              <Settings className="h-3.5 w-3.5 text-stone-700" />
              Settings
            </button>
          </div>
        </header>

        {/* Center Split Overlay (keeps center 3D knight unobstructed) */}
        <section className="mx-auto my-auto grid w-full max-w-6xl grid-cols-1 items-center gap-5 py-6 lg:grid-cols-[310px_1fr_310px]">
          {/* Left: Practice vs AI Bot */}
          <div className="pointer-events-auto rounded-2xl border border-amber-900/20 bg-[#f6efe2]/88 p-5 shadow-xl backdrop-blur-md">
            <div className="flex items-center justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-stone-900 text-amber-300">
                <Bot className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-amber-900/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-amber-900 uppercase">
                Instant Solo
              </span>
            </div>
            <h2 className="mt-3 text-lg font-black tracking-wide text-stone-900">
              PRACTICE VS AI BOT
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-stone-600">
              Test parries, guard breaks, and your equipped weapon immediately on the sunlit deck.
            </p>

            <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-stone-900/10 p-1">
              {CHARACTER_CLASS_LIST.map((cls) => {
                const active = settings.locker.defaultClass === cls.id;
                return (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => updateLockerSettings({ defaultClass: cls.id })}
                    className={`rounded-lg px-2 py-1.5 text-center transition ${
                      active
                        ? "bg-stone-900 text-amber-50 shadow-sm"
                        : "text-stone-700 hover:bg-white/60"
                    }`}
                  >
                    <div className="text-[11px] font-black">{cls.label}</div>
                    <div className={`text-[9px] font-bold ${active ? "text-amber-300" : "text-stone-500"}`}>
                      {cls.maxHp} HP
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-2 text-[10px] font-semibold text-stone-600">
              {getCharacterClass(settings.locker.defaultClass).label} ·{" "}
              {getCharacterClass(settings.locker.defaultClass).maxHp} HP ·{" "}
              {getCharacterClass(settings.locker.defaultClass).weightLabel} · [E]{" "}
              {getCharacterClass(settings.locker.defaultClass).skillLabel}
            </div>

            <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-stone-900/10 p-1">
              {(["easy", "medium", "hard"] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setDifficulty(level)}
                  className={`rounded-lg py-1.5 text-xs font-bold uppercase tracking-wider transition ${
                    difficulty === level
                      ? "bg-stone-900 text-amber-100 shadow-sm"
                      : "text-stone-700 hover:bg-white/60"
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handlePractice}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 py-3 text-sm font-black tracking-wider text-amber-100 uppercase transition hover:bg-stone-800"
            >
              PLAY BOT <ArrowRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() =>
                router.push(`/arena?mode=training&class=${settings.locker.defaultClass}`)
              }
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-900/25 bg-white/75 px-4 py-2 text-xs font-black tracking-wider text-stone-900 uppercase transition hover:bg-white"
            >
              TRAINING DOJO <ArrowRight className="h-3.5 w-3.5 text-amber-700" />
            </button>

            <div className="mt-3 flex items-center justify-between rounded-xl border border-amber-900/10 bg-white/60 px-3 py-2 text-[11px]">
              <span className="font-semibold text-stone-600">Equipped</span>
              <button
                type="button"
                onClick={() => setLockerOpen(true)}
                className="font-bold text-amber-800 hover:underline"
              >
                {getWeaponDefinition(settings.locker.defaultWeapon).name} · {palette.name}
              </button>
            </div>
          </div>

          {/* Center Spacer for Live Rotating 3D Knight */}
          <div className="hidden min-h-[340px] lg:block" aria-hidden="true" />

          {/* Right: Private Duel Host + Join Friend */}
          <div className="pointer-events-auto flex flex-col gap-4">
            {/* Create Private Duel */}
            <div className="rounded-2xl border border-sky-900/20 bg-[#f6efe2]/88 p-5 shadow-xl backdrop-blur-md">
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0284c7] text-white">
                  <Swords className="h-5 w-5" />
                </div>
                <button
                  type="button"
                  onClick={handleCopyShareUrl}
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-400/50 bg-white/70 px-2.5 py-1 text-[11px] font-bold text-stone-700 transition hover:bg-white"
                >
                  {copiedHint ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" /> Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> Share URL
                    </>
                  )}
                </button>
              </div>
              <h2 className="mt-3 text-lg font-black tracking-wide text-stone-900">
                CREATE PRIVATE DUEL
              </h2>
              <p className="mt-1 text-xs text-stone-600">
                Opens a 30 Hz authoritative room with an instant{" "}
                <span className="font-mono font-semibold text-stone-800">?room=</span> link.
              </p>
              <button
                type="button"
                onClick={handleCreateDuel}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0284c7] px-4 py-2.5 text-sm font-black tracking-wider text-white uppercase transition hover:bg-sky-600"
              >
                HOST ROOM <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            {/* Join Friend */}
            <form
              onSubmit={handleJoin}
              className="rounded-2xl border border-amber-900/20 bg-[#f6efe2]/88 p-5 shadow-xl backdrop-blur-md"
            >
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#d97706] text-white">
                  <Shield className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-black tracking-wide text-stone-900">
                    JOIN FRIEND
                  </h2>
                  <p className="text-[11px] text-stone-600">Enter a 6-character room code</p>
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={joinCode}
                  onChange={(e) => {
                    setJoinCode(e.target.value.toUpperCase());
                    setError(null);
                  }}
                  placeholder="ABCDEF"
                  aria-label="Room code"
                  className="w-full rounded-xl border border-amber-900/20 bg-white/85 px-3 py-2 text-center font-mono text-base font-bold tracking-[0.26em] text-stone-900 placeholder:text-stone-400 focus:border-amber-700 focus:outline-none"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-xl bg-[#d97706] px-4 py-2 text-xs font-black tracking-wider text-white uppercase transition hover:bg-amber-600"
                >
                  JOIN
                </button>
              </div>
              {error && <p className="mt-2 text-xs font-semibold text-rose-700">{error}</p>}
            </form>
          </div>
        </section>

        {/* Bottom MacBook-First Control Strip */}
        <footer className="pointer-events-auto mx-auto flex w-full max-w-4xl justify-center">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 rounded-full border border-amber-900/20 bg-[#f6efe2]/90 px-5 py-2 font-mono text-[11px] font-semibold text-stone-700 shadow-md backdrop-blur-md">
            <span>
              <strong className="text-stone-950">[WASD]</strong> Move
            </span>
            <span>
              <strong className="text-stone-950">[{formatKeyCode(settings.keybinds.light)}]</strong>{" "}
              Light
            </span>
            <span>
              <strong className="text-stone-950">[{formatKeyCode(settings.keybinds.heavy)}]</strong>{" "}
              Heavy
            </span>
            <span>
              <strong className="text-sky-700">[{formatKeyCode(settings.keybinds.block)}]</strong>{" "}
              Block/Parry
            </span>
            <span>
              <strong className="text-stone-950">[{formatKeyCode(settings.keybinds.dodge)}]</strong>{" "}
              Dodge
            </span>
            <span>
              <strong className="text-stone-950">
                [{formatKeyCode(settings.keybinds.camera)}]
              </strong>{" "}
              Camera
            </span>
            <span>
              <strong className="text-amber-800">
                [{formatKeyCode(settings.keybinds.emote)}]
              </strong>{" "}
              Emotes
            </span>
          </div>
        </footer>
      </div>

      {/* Drawers */}
      <HeraldryLocker open={lockerOpen} onClose={() => setLockerOpen(false)} />
      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </main>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#c7d8e8]" />}>
      <LandingContent />
    </Suspense>
  );
}
