# Clashforge — Blender `.glb` Asset Swap Guide

This guide defines the exact coordinate, scale, socket, and material contracts so tomorrow's Blender session can drop production `.glb` models straight into `apps/web/public/models/` without touching combat math or networking code.

## 1. World Scale & Coordinate Convention
- **Unit scale:** `1 Blender unit = 1.0 meter = 1 Three.js unit`
- **Export format:** glTF 2.0 binary (`.glb`), `+Y Up`, apply all transforms (`Ctrl+A -> All Transforms`) before export.
- **Forward axis:** Fighter local **`+X` is forward** (matches Three.js `root.rotation.y = -facing` where `facing = 0` points along `+X`, `facing = π/2` points along `+Z`).
- **Origin placement:**
  - Arena origin `(0, 0, 0)` must sit exactly on the **top combat surface center**.
  - Fighter origin `(0, 0, 0)` must sit **between the feet** on the ground plane (`y = 0`).

## 2. Exact Gameplay Dimensions (Single Source of Truth)
Sourced from `packages/shared/src/constants/arena.ts`:
| Constant | Value | Notes |
| --- | --- | --- |
| `ARENA_RADIUS` | `8.0 m` | Playable circular floor deck radius (`16.0 m` diameter) |
| `FIGHTER_RADIUS` | `0.55 m` | Capsule collision radius (`1.10 m` separation min distance) |
| `FIGHTER_HEIGHT` | `1.80 m` | Total fighter standing height |
| `SPAWN_DISTANCE` | `3.20 m` | P1 spawns at `(-3.2, 0, 0)`, P2 at `(+3.2, 0, 0)` |

## 3. Expected `.glb` Asset Paths
Place exported files in `apps/web/public/models/`:
- `apps/web/public/models/arena.glb` — replaces internals of `apps/web/game/scene/ArenaEnvironment.tsx`
- `apps/web/public/models/fighter.glb` — replaces capsule body in `apps/web/game/scene/FighterMesh.tsx`
- `apps/web/public/models/sword_shield.glb` — replaces sword & kite shield silhouettes
- `apps/web/public/models/war_hammer.glb` — replaces war hammer silhouette

## 4. Required Socket / Node Names (for Rig Attachment)
Name these empty transforms / bones inside `fighter.glb` so weapon swaps attach cleanly:
- `socket_weapon_r` — right-hand grip pivot (default local offset ~ `(0.18, 1.00, 0.36)`)
- `socket_shield_l` — left-forearm shield mount (default local offset ~ `(0.38, 0.97, -0.34)`)
- `socket_head_visor` — optional emissive visor/eye glow indicator

## 5. Material Color Slots (Team Identity)
Keep a dedicated material slot named `team_accent` so slot 0 and slot 1 swap cleanly at runtime:
- **Player 1 (Slot 0 — Cyan):** primary `#22d3ee`, emissive `#0891b2`, dark `#164e63`
- **Player 2 (Slot 1 — Amber):** primary `#f59e0b`, emissive `#b45309`, dark `#78350f`
- **Arena Theme:** obsidian dark base `#06090f`, stone deck `#111827`, rim glow `#38bdf8`

## 6. Swapping Components (No Simulation Changes Required)
1. **Arena:** Load `arena.glb` via `useGLTF("/models/arena.glb")` inside `apps/web/game/scene/ArenaEnvironment.tsx`. Keep the `ArenaEnvironmentProps` interface (`radius?: number`).
2. **Fighter & Weapons:** Load `fighter.glb`, `sword_shield.glb`, and `war_hammer.glb` inside `apps/web/game/scene/FighterMesh.tsx`. Keep the exact `FighterMeshProps` contract (`slot`, `stateRef`, `hitStopRef`).
3. **Never** add combat hitboxes or timing constants inside `.glb` scripts or Three.js components — all attack ranges, arcs, startup/active/recovery durations, and parry windows stay locked in `packages/shared/src/weapons/definitions.ts`.
