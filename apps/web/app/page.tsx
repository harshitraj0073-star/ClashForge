"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Bot, Shield, Swords } from "lucide-react";
import { isValidRoomCode, normalizeRoomCode } from "@clashforge/shared";
import type { Difficulty } from "@clashforge/shared";

function LandingContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [joinCode, setJoinCode] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [error, setError] = useState<string | null>(null);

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
    router.push("/arena?mode=create");
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const code = normalizeRoomCode(joinCode);
    if (!isValidRoomCode(code)) {
      setError("Enter a valid 6-character room code (no O, 0, I, or 1).");
      return;
    }
    setError(null);
    router.push(`/arena?room=${code}`);
  };

  const handlePractice = () => {
    router.push(`/arena?mode=bot&difficulty=${difficulty}`);
  };

  return (
    <main className="relative min-h-screen flex flex-col items-center justify-center px-6 py-12 bg-[#06090f]">
      {/* Subtle obsidian radial atmosphere */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 28% 30%, rgba(34,211,238,0.10), transparent 45%), radial-gradient(circle at 72% 70%, rgba(245,158,11,0.09), transparent 45%)",
        }}
      />

      <div className="relative z-10 w-full max-w-4xl flex flex-col items-center">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-slate-700/70 bg-slate-900/70 px-3.5 py-1 text-xs font-medium tracking-[0.2em] text-slate-300 uppercase">
          <Swords className="h-3.5 w-3.5 text-cyan-400" />
          Zero-Login · Instant-Link · 30 Hz Authoritative
        </div>

        <h1 className="text-center text-5xl sm:text-7xl font-black tracking-[0.08em] text-white">
          CLASH<span className="text-cyan-400">FORGE</span>
        </h1>
        <p className="mt-4 max-w-xl text-center text-base sm:text-lg text-slate-400">
          Best-of-3 1v1 arena duel. Share a 6-character link, lock your steel, and win with
          200&nbsp;ms parries or crushing guard breaks.
        </p>

        {/* Action Grid */}
        <div className="mt-10 grid w-full grid-cols-1 gap-4 md:grid-cols-3">
          {/* Create Private Duel */}
          <button
            type="button"
            onClick={handleCreateDuel}
            className="group flex flex-col justify-between rounded-2xl border border-cyan-500/35 bg-slate-900/75 p-6 text-left transition hover:border-cyan-400 hover:bg-slate-900"
          >
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
                <Swords className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-lg font-bold tracking-wide text-white">
                CREATE PRIVATE DUEL
              </h2>
              <p className="mt-1.5 text-sm text-slate-400">
                Generates an instant <span className="font-mono text-slate-300">?room=</span> link
                for one friend.
              </p>
            </div>
            <div className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-cyan-400 group-hover:translate-x-0.5 transition">
              Host Room <ArrowRight className="h-4 w-4" />
            </div>
          </button>

          {/* Join Friend */}
          <form
            onSubmit={handleJoin}
            className="flex flex-col justify-between rounded-2xl border border-amber-500/30 bg-slate-900/75 p-6"
          >
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Shield className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-lg font-bold tracking-wide text-white">JOIN FRIEND</h2>
              <p className="mt-1.5 text-sm text-slate-400">Enter a 6-character duel code.</p>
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
                className="mt-4 w-full rounded-xl border border-slate-700 bg-[#06090f] px-3.5 py-2.5 text-center font-mono text-lg tracking-[0.3em] text-white placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
              />
              {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
            </div>
            <button
              type="submit"
              className="mt-4 w-full rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold tracking-wide text-slate-950 transition hover:bg-amber-400"
            >
              JOIN ROOM
            </button>
          </form>

          {/* Practice vs AI Bot */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-700/80 bg-slate-900/75 p-6">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800 text-slate-200">
                <Bot className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-lg font-bold tracking-wide text-white">
                PRACTICE VS AI BOT
              </h2>
              <p className="mt-1.5 text-sm text-slate-400">
                Instant local duel using the exact same combat engine.
              </p>
              <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-[#06090f] p-1">
                {(["easy", "medium", "hard"] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setDifficulty(level)}
                    className={`rounded-lg py-1.5 text-xs font-semibold uppercase tracking-wider transition ${
                      difficulty === level
                        ? "bg-slate-700 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={handlePractice}
              className="mt-4 w-full rounded-xl border border-slate-600 bg-slate-800 px-4 py-2.5 text-sm font-bold tracking-wide text-white transition hover:border-cyan-400 hover:bg-slate-700"
            >
              PLAY NOW
            </button>
          </div>
        </div>

        {/* Control strip preview */}
        <div className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500 font-mono">
          <span>[WASD] Move</span>
          <span>[LMB] Light</span>
          <span>[RMB] Heavy</span>
          <span>[Space] Block / Parry</span>
          <span>[Shift] Dodge</span>
        </div>
      </div>
    </main>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#06090f]" />}>
      <LandingContent />
    </Suspense>
  );
}
