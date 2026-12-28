"use client";

import { Check, Flame, Shield, Swords, X } from "lucide-react";
import { CHARACTER_CLASS_LIST, WEAPON_LIST } from "@clashforge/shared";
import {
  HERALDRY_PALETTES,
  updateLockerSettings,
  useClashforgeSettings,
} from "@/lib/settingsStore";

interface HeraldryLockerProps {
  open: boolean;
  onClose: () => void;
}

export function HeraldryLocker({ open, onClose }: HeraldryLockerProps) {
  const { locker } = useClashforgeSettings();

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-end bg-stone-900/25 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="flex w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-amber-900/25 bg-[#f6efe2]/95 text-stone-900 shadow-2xl backdrop-blur-md">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-amber-900/15 bg-[#ece2cf]/80 px-5 py-3.5">
          <div>
            <p className="text-[10px] font-bold tracking-[0.24em] text-amber-800 uppercase">
              Armory &amp; Colors
            </p>
            <h2 className="text-lg font-black tracking-wide text-stone-900">HERALDRY LOCKER</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close locker"
            className="rounded-lg border border-stone-400/50 bg-white/70 p-1.5 text-stone-700 transition hover:bg-white hover:text-stone-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Character Class Selector */}
          <div>
            <p className="mb-2 text-xs font-bold tracking-[0.18em] text-stone-600 uppercase">
              Character Class
            </p>
            <div className="grid grid-cols-3 gap-2">
              {CHARACTER_CLASS_LIST.map((cls) => {
                const active = locker.defaultClass === cls.id;
                return (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => updateLockerSettings({ defaultClass: cls.id })}
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                      active
                        ? "border-stone-900 bg-stone-900 text-amber-50 shadow-md"
                        : "border-amber-900/15 bg-white/75 text-stone-900 hover:border-amber-800/40 hover:bg-white"
                    }`}
                  >
                    <span className="text-xs font-black tracking-wide">{cls.label}</span>
                    <span className={`mt-0.5 text-[10px] font-bold ${active ? "text-amber-300" : "text-stone-600"}`}>
                      {cls.maxHp} HP
                    </span>
                    <span className={`text-[9px] ${active ? "text-stone-300" : "text-stone-500"}`}>
                      [E] {cls.skillLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Weapon Selector */}
          <div>
            <p className="mb-2 text-xs font-bold tracking-[0.18em] text-stone-600 uppercase">
              Default Weapon
            </p>
            <div className="grid grid-cols-1 gap-2.5">
              {WEAPON_LIST.map((w) => {
                const active = locker.defaultWeapon === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => updateLockerSettings({ defaultWeapon: w.id })}
                    className={`flex items-start justify-between rounded-xl border p-3.5 text-left transition ${
                      active
                        ? "border-stone-900 bg-stone-900 text-amber-50 shadow-md"
                        : "border-amber-900/15 bg-white/75 text-stone-900 hover:border-amber-800/40 hover:bg-white"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 text-sm font-black tracking-wide">
                        {w.id === "sword_shield" ? (
                          <Swords className="h-4 w-4 text-sky-500" />
                        ) : w.id === "great_sword" ? (
                          <Shield className="h-4 w-4 text-amber-500" />
                        ) : (
                          <Flame className="h-4 w-4 text-rose-500" />
                        )}
                        {w.name}
                      </div>
                      <p
                        className={`mt-1 text-xs ${
                          active ? "text-stone-300" : "text-stone-600"
                        }`}
                      >
                        {w.tagline}
                      </p>
                    </div>
                    {active && <Check className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5 Heraldry Palettes */}
          <div>
            <p className="mb-2 text-xs font-bold tracking-[0.18em] text-stone-600 uppercase">
              Heraldry Palette
            </p>
            <div className="grid grid-cols-1 gap-2">
              {HERALDRY_PALETTES.map((pal) => {
                const active = locker.heraldryId === pal.id;
                return (
                  <button
                    key={pal.id}
                    type="button"
                    onClick={() => updateLockerSettings({ heraldryId: pal.id })}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 transition ${
                      active
                        ? "border-stone-900 bg-white shadow-sm ring-1 ring-stone-900/20"
                        : "border-amber-900/15 bg-white/65 hover:bg-white"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="h-5 w-5 rounded-full border border-stone-900/25 shadow-inner"
                        style={{ backgroundColor: pal.primary }}
                      />
                      <span className="text-sm font-bold text-stone-900">{pal.name}</span>
                    </div>
                    {active && <Check className="h-4 w-4 text-stone-900" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="border-t border-amber-900/15 bg-[#ece2cf]/75 px-5 py-3 text-right">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-stone-900 px-5 py-2 text-xs font-black tracking-wider text-amber-100 uppercase transition hover:bg-stone-800"
          >
            Equip &amp; Close
          </button>
        </div>
      </aside>
    </div>
  );
}
