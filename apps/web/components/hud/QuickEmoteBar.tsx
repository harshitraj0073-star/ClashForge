"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MessageSquare } from "lucide-react";
import { combatAudio } from "@/game/audio/combatAudio";
import {
  formatKeyCode,
  matchesKeybind,
  useClashforgeSettings,
} from "@/lib/settingsStore";

export const QUICK_EMOTES = [
  { id: 1, label: "Good Fight!" },
  { id: 2, label: "Nice Parry!" },
  { id: 3, label: "Rematch?" },
  { id: 4, label: "Swap Weapons!" },
] as const;

interface ActiveEmote {
  seq: number;
  label: string;
}

interface QuickEmoteBarProps {
  disabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional hook for future online WS emote broadcast without changing current server schema. */
  onEmote?: (id: number, label: string) => void;
}

export function QuickEmoteBar({
  disabled = false,
  open,
  onOpenChange,
  onEmote,
}: QuickEmoteBarProps) {
  const { keybinds } = useClashforgeSettings();
  const [activeEmote, setActiveEmote] = useState<ActiveEmote | null>(null);
  const lastFiredAtRef = useRef<number>(0);
  const seqRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fireEmote = useCallback(
    (id: number, label: string) => {
      const now = performance.now();
      if (now - lastFiredAtRef.current < 1500) {
        onOpenChange(false);
        return;
      }
      lastFiredAtRef.current = now;
      seqRef.current += 1;
      setActiveEmote({ seq: seqRef.current, label });
      onOpenChange(false);
      combatAudio.unlock();
      combatAudio.playUiChime();
      onEmote?.(id, label);

      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setActiveEmote(null);
      }, 2500);
    },
    [onEmote, onOpenChange],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (matchesKeybind(e.code, keybinds.emote)) {
        e.preventDefault();
        onOpenChange(!open);
        return;
      }
      if (!open) return;
      if (e.code === "Escape") {
        e.preventDefault();
        onOpenChange(false);
        return;
      }
      const digitMap: Record<string, number> = {
        Digit1: 1,
        Digit2: 2,
        Digit3: 3,
        Digit4: 4,
      };
      const idx = digitMap[e.code];
      if (idx) {
        e.preventDefault();
        const found = QUICK_EMOTES[idx - 1];
        if (found) fireEmote(found.id, found.label);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disabled, open, keybinds.emote, onOpenChange, fireEmote]);

  return (
    <>
      {/* Floating Emote Callout Pill */}
      {activeEmote && (
        <div
          key={activeEmote.seq}
          className="pointer-events-none fixed left-1/2 top-24 z-30 -translate-x-1/2 animate-bounce"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-700/40 bg-[#f6efe2]/95 px-5 py-2 text-sm font-black tracking-wide text-stone-900 shadow-xl backdrop-blur-md">
            <MessageSquare className="h-4 w-4 text-amber-700" />
            {activeEmote.label}
          </div>
        </div>
      )}

      {/* Horizontal Quick Emote Picker (Z) */}
      {open && (
        <div className="fixed bottom-16 left-1/2 z-30 -translate-x-1/2 px-4">
          <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-amber-900/25 bg-[#f6efe2]/95 p-2 shadow-2xl backdrop-blur-md">
            <span className="px-2 font-mono text-[10px] font-bold tracking-wider text-amber-800 uppercase">
              [{formatKeyCode(keybinds.emote)}] Emote
            </span>
            {QUICK_EMOTES.map((em) => (
              <button
                key={em.id}
                type="button"
                onClick={() => fireEmote(em.id, em.label)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-900/15 bg-white/85 px-3 py-1.5 text-xs font-bold text-stone-900 transition hover:border-stone-900 hover:bg-stone-900 hover:text-amber-100"
              >
                <span className="rounded bg-amber-900/10 px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-900">
                  {em.id}
                </span>
                {em.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
