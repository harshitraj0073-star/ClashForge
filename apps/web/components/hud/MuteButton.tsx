"use client";

import React from "react";

export interface MuteButtonProps {
  muted: boolean;
  onToggle: () => void;
  className?: string;
}

export function MuteButton({
  muted,
  onToggle,
  className = "",
}: MuteButtonProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={muted ? "Unmute audio" : "Mute audio"}
      aria-pressed={muted}
      className={`pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-zinc-950/75 text-zinc-200 backdrop-blur-md transition hover:border-white/20 hover:bg-zinc-900/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${className}`}
    >
      {muted ? (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4 text-zinc-400"
          aria-hidden="true"
        >
          <path d="M11 5L6 9H2v6h4l5 4V5z" />
          <line x1="23" y1="9" x2="17" y2="15" />
          <line x1="17" y1="9" x2="23" y2="15" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4 text-zinc-100"
          aria-hidden="true"
        >
          <path d="M11 5L6 9H2v6h4l5 4V5z" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
      )}
    </button>
  );
}
