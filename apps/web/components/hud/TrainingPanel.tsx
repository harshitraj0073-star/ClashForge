"use client";

import { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  HeartPulse,
  RotateCcw,
  Swords,
} from "lucide-react";
import {
  CHARACTER_CLASS_LIST,
  WEAPON_LIST,
  getEffectiveWeaponHandling,
  getWeaponDefinition,
} from "@clashforge/shared";
import type { CharacterClassId, WeaponId } from "@clashforge/shared";

export type TrainingDummyMode = "idle" | "block" | "parry_drill" | "spar";

export interface TrainingPanelProps {
  dummyMode: TrainingDummyMode;
  onDummyModeChange: (mode: TrainingDummyMode) => void;
  autoRefill: boolean;
  onToggleAutoRefill: () => void;
  showHitDebug: boolean;
  onToggleHitDebug: () => void;
  onReset: () => void;
  classId: CharacterClassId;
  onSelectClass: (id: CharacterClassId) => void;
  weaponId: WeaponId;
  onSelectWeapon: (id: WeaponId) => void;
  playerAction: string;
  dummyAction: string;
  lastFeedback: string | null;
}

const DUMMY_MODES: ReadonlyArray<{ id: TrainingDummyMode; label: string }> = [
  { id: "idle", label: "Idle" },
  { id: "block", label: "Block" },
  { id: "parry_drill", label: "Parry Drill" },
  { id: "spar", label: "Spar" },
];

const SHORT_WEAPON_LABELS: Record<WeaponId, string> = {
  sword_shield: "Sword",
  great_sword: "Great Sword",
  iron_gauntlets: "Gauntlets",
  battle_axe: "Axe",
};

function formatActionLabel(action: string): string {
  return action.replace(/_/g, " ");
}

export function TrainingPanel({
  dummyMode,
  onDummyModeChange,
  autoRefill,
  onToggleAutoRefill,
  showHitDebug,
  onToggleHitDebug,
  onReset,
  classId,
  onSelectClass,
  weaponId,
  onSelectWeapon,
  playerAction,
  dummyAction,
  lastFeedback,
}: TrainingPanelProps) {
  const [collapsed, setCollapsed] = useState(false);

  const weaponDef = getWeaponDefinition(weaponId);
  const handling = getEffectiveWeaponHandling(classId, weaponId);

  const rows = (["light", "heavy"] as const).map((kind) => {
    const spec = weaponDef.attacks[kind];
    return {
      kind: kind === "light" ? "Light" : "Heavy",
      startupMs: Math.round(spec.startupMs * handling.startupMult),
      activeMs: spec.activeMs,
      recoveryMs: Math.round(spec.recoveryMs * handling.recoveryMult),
      range: spec.range.toFixed(2),
      arc: spec.arcDegrees,
      stamina: Math.round(spec.staminaCost * handling.staminaCostMult),
    };
  });

  if (collapsed) {
    return (
      <div className="pointer-events-auto fixed left-3 top-24 z-30">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Expand training dojo panel"
          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-900/25 bg-[#f6efe2]/90 px-3 py-2 text-xs font-black tracking-wider text-stone-900 uppercase shadow-lg backdrop-blur-md transition hover:bg-[#f6efe2]"
        >
          <Swords className="h-3.5 w-3.5 text-amber-800" />
          Dojo
          <ChevronRight className="h-3.5 w-3.5 text-stone-600" />
        </button>
      </div>
    );
  }

  return (
    <aside className="pointer-events-auto fixed left-3 top-24 z-30 w-72 overflow-hidden rounded-2xl border border-amber-900/25 bg-[#f6efe2]/92 text-stone-900 shadow-2xl backdrop-blur-md">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-amber-900/15 bg-[#ece2cf]/85 px-3.5 py-2">
        <div className="flex items-center gap-1.5">
          <Swords className="h-3.5 w-3.5 text-amber-800" />
          <span className="text-[11px] font-black tracking-[0.18em] text-stone-900 uppercase">
            Training Dojo
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          aria-label="Collapse training dojo panel"
          className="rounded-lg border border-amber-900/20 bg-white/70 p-1 text-stone-700 transition hover:bg-white hover:text-stone-950"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="max-h-[calc(100vh-11rem)] space-y-2.5 overflow-y-auto px-3.5 py-2.5 text-xs">
        {/* Dummy Mode */}
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-[0.16em] text-amber-900/80 uppercase">
            Dummy Mode
          </p>
          <div className="grid grid-cols-2 gap-1">
            {DUMMY_MODES.map((m) => {
              const active = dummyMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onDummyModeChange(m.id)}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition ${
                    active
                      ? "border-stone-900 bg-stone-900 text-amber-100 shadow-sm"
                      : "border-amber-900/15 bg-white/70 text-stone-800 hover:bg-white"
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Class Quick-Swap */}
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-[0.16em] text-amber-900/80 uppercase">
            Class
          </p>
          <div className="grid grid-cols-3 gap-1">
            {CHARACTER_CLASS_LIST.map((cls) => {
              const active = classId === cls.id;
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => onSelectClass(cls.id)}
                  className={`rounded-lg border px-1.5 py-1 text-[11px] font-bold transition ${
                    active
                      ? "border-stone-900 bg-stone-900 text-amber-100 shadow-sm"
                      : "border-amber-900/15 bg-white/70 text-stone-800 hover:bg-white"
                  }`}
                >
                  {cls.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Weapon Quick-Swap */}
        <div>
          <p className="mb-1 text-[10px] font-bold tracking-[0.16em] text-amber-900/80 uppercase">
            Weapon
          </p>
          <div className="grid grid-cols-2 gap-1">
            {WEAPON_LIST.map((wpn) => {
              const active = weaponId === wpn.id;
              return (
                <button
                  key={wpn.id}
                  type="button"
                  onClick={() => onSelectWeapon(wpn.id)}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition ${
                    active
                      ? "border-stone-900 bg-stone-900 text-amber-100 shadow-sm"
                      : "border-amber-900/15 bg-white/70 text-stone-800 hover:bg-white"
                  }`}
                >
                  {SHORT_WEAPON_LABELS[wpn.id]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Controls Row */}
        <div className="grid grid-cols-3 gap-1 border-t border-amber-900/10 pt-2">
          <button
            type="button"
            onClick={onToggleAutoRefill}
            className={`inline-flex items-center justify-center gap-1 rounded-lg border px-1.5 py-1.5 text-[10px] font-bold transition ${
              autoRefill
                ? "border-emerald-700/40 bg-emerald-100/90 text-emerald-950"
                : "border-amber-900/15 bg-white/70 text-stone-700 hover:bg-white"
            }`}
          >
            <HeartPulse className="h-3 w-3 shrink-0" />
            Refill
          </button>
          <button
            type="button"
            onClick={onToggleHitDebug}
            className={`inline-flex items-center justify-center gap-1 rounded-lg border px-1.5 py-1.5 text-[10px] font-bold transition ${
              showHitDebug
                ? "border-amber-700/50 bg-amber-200/90 text-amber-950"
                : "border-amber-900/15 bg-white/70 text-stone-700 hover:bg-white"
            }`}
          >
            <Crosshair className="h-3 w-3 shrink-0" />
            Hit [H]
          </button>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-900/20 bg-white/80 px-1.5 py-1.5 text-[10px] font-bold text-stone-800 transition hover:bg-white"
          >
            <RotateCcw className="h-3 w-3 shrink-0" />
            Reset [R]
          </button>
        </div>

        {/* Effective Frame Data */}
        <div className="rounded-xl border border-amber-900/15 bg-white/65 p-2">
          <p className="mb-1 text-[10px] font-bold tracking-[0.14em] text-amber-900/80 uppercase">
            Effective Frame Data
          </p>
          <div className="grid grid-cols-7 gap-0.5 text-center font-mono text-[9px] font-bold text-stone-500">
            <span className="text-left">Atk</span>
            <span>Stp</span>
            <span>Act</span>
            <span>Rec</span>
            <span>Rng</span>
            <span>Arc</span>
            <span>Sta</span>
          </div>
          {rows.map((r) => (
            <div
              key={r.kind}
              className="mt-0.5 grid grid-cols-7 gap-0.5 text-center font-mono text-[10px] font-semibold text-stone-900"
            >
              <span className="text-left font-sans font-bold text-stone-800">{r.kind}</span>
              <span>{r.startupMs}</span>
              <span>{r.activeMs}</span>
              <span>{r.recoveryMs}</span>
              <span>{r.range}</span>
              <span>{r.arc}°</span>
              <span>{r.stamina}</span>
            </div>
          ))}
        </div>

        {/* Live Action States + Feedback */}
        <div className="rounded-xl border border-amber-900/15 bg-[#ece2cf]/70 px-2.5 py-2">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold text-stone-600 uppercase">You</span>
            <span className="font-mono font-bold text-stone-900">
              {formatActionLabel(playerAction)}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[10px]">
            <span className="font-bold text-stone-600 uppercase">Dummy</span>
            <span className="font-mono font-bold text-stone-900">
              {formatActionLabel(dummyAction)}
            </span>
          </div>
          {lastFeedback && (
            <div className="mt-1.5 rounded-lg bg-stone-900 px-2 py-1 text-center font-mono text-[10px] font-black tracking-wider text-amber-200 uppercase">
              {lastFeedback}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
