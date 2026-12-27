"use client";

import React from "react";

export type ReconnectState =
  | "CONNECTING"
  | "RECONNECTING"
  | "OPPONENT_DISCONNECTED"
  | "DISCONNECTED"
  | "CONNECTED";

export interface ReconnectBannerProps {
  status: ReconnectState;
  attempt?: number;
  graceSeconds?: number;
  onReturnToLobby?: () => void;
}

export function ReconnectBanner({
  status,
  attempt = 1,
  graceSeconds,
  onReturnToLobby,
}: ReconnectBannerProps) {
  if (status === "CONNECTED") {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-md"
    >
      <div className="mx-4 flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-white/10 bg-zinc-950/90 px-6 py-5 text-center shadow-2xl">
        {status === "CONNECTING" && (
          <>
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-amber-400" />
            <p className="text-sm font-medium tracking-wide text-zinc-100">
              Connecting to arena...
            </p>
          </>
        )}

        {status === "RECONNECTING" && (
          <>
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-amber-400" />
            <div className="space-y-1">
              <p className="text-sm font-semibold tracking-wide text-zinc-100">
                Connection lost — Reconnecting
              </p>
              <p className="text-xs text-zinc-400">Attempt {attempt}</p>
            </div>
          </>
        )}

        {status === "OPPONENT_DISCONNECTED" && (
          <>
            <div className="h-2.5 w-2.5 animate-pulse rounded-full bg-amber-400" />
            <div className="space-y-1">
              <p className="text-sm font-semibold tracking-wide text-zinc-100">
                Opponent disconnected
              </p>
              <p className="text-xs text-zinc-400">
                {typeof graceSeconds === "number"
                  ? `Waiting for reconnect (${Math.max(0, Math.ceil(graceSeconds))}s)...`
                  : "Waiting for opponent to reconnect..."}
              </p>
            </div>
          </>
        )}

        {status === "DISCONNECTED" && (
          <>
            <div className="space-y-1">
              <p className="text-sm font-semibold tracking-wide text-red-400">
                Disconnected from match
              </p>
              <p className="text-xs text-zinc-400">
                Unable to maintain connection to the arena server.
              </p>
            </div>
            {onReturnToLobby && (
              <button
                type="button"
                onClick={onReturnToLobby}
                className="mt-1 rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold tracking-wide text-white transition hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                Return to Lobby
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
