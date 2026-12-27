"use client";

import React, { useEffect, useRef, useState } from "react";

export interface PerfBadgeProps {
  pingMs?: number | null;
  defaultExpanded?: boolean;
  className?: string;
}

interface PerfSnapshot {
  fps: number;
  pingMs: number | null;
}

const SAMPLE_INTERVAL_MS = 500;

export function PerfBadge({
  pingMs = null,
  defaultExpanded = true,
  className = "",
}: PerfBadgeProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [perf, setPerf] = useState<PerfSnapshot>({ fps: 60, pingMs });

  const frameCountRef = useRef(0);
  const lastSampleTimeRef = useRef<number>(0);
  const pingRef = useRef<number | null>(pingMs);

  useEffect(() => {
    pingRef.current = pingMs;
  }, [pingMs]);

  useEffect(() => {
    let rafId = 0;
    lastSampleTimeRef.current = performance.now();

    const tick = () => {
      frameCountRef.current += 1;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    const intervalId = window.setInterval(() => {
      const now = performance.now();
      const elapsedSec = (now - lastSampleTimeRef.current) / 1000;
      const fps =
        elapsedSec > 0 ? Math.round(frameCountRef.current / elapsedSec) : 0;

      frameCountRef.current = 0;
      lastSampleTimeRef.current = now;

      setPerf({
        fps,
        pingMs: pingRef.current,
      });
    }, SAMPLE_INTERVAL_MS);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(intervalId);
    };
  }, []);

  const pingColor =
    perf.pingMs === null
      ? "text-zinc-400"
      : perf.pingMs < 60
        ? "text-emerald-400"
        : perf.pingMs <= 120
          ? "text-amber-400"
          : "text-red-400";

  return (
    <button
      type="button"
      onClick={() => setExpanded((prev) => !prev)}
      aria-label={expanded ? "Collapse performance badge" : "Expand performance badge"}
      aria-expanded={expanded}
      className={`pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/10 bg-zinc-950/75 px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-200 backdrop-blur-md transition hover:border-white/20 hover:bg-zinc-900/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${className}`}
    >
      {expanded ? (
        <>
          <span>{perf.fps} FPS</span>
          {perf.pingMs !== null && (
            <>
              <span className="text-zinc-600">•</span>
              <span className={pingColor}>{Math.round(perf.pingMs)} ms</span>
            </>
          )}
        </>
      ) : (
        <span className="text-zinc-400">PERF</span>
      )}
    </button>
  );
}
