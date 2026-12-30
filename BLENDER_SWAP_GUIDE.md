# ClashForge — Blender `.glb` Asset Swap Guide

This guide defines the exact coordinate, scale, socket, material, and validation contracts for production `.glb` assets in `apps/web/public/models/` without touching combat math or networking code.

> **WARNING — DO NOT OVERWRITE LIVE 47-CLIP FIGHTER GLBs FROM `blender/fighter_master.blend`!**
> `blender/fighter_master.blend` contains an older **37-clip** rig. The live character GLBs (`fighter.glb`, `fighter_duelist.glb`, `fighter_juggernaut.glb`) carry **47 animation clips** (including all `hm_*`, `bx_*`, and `ax_*` weapon-pack clips). Never blindly re-export over the live fighter GLBs from `fighter_master.blend` without preserving all 47 clips and re-running `tools/validate_glbs.py`.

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

## 3. Live `.glb` Asset Paths
All production models live in `apps/web/public/models/` (loaded with `?v=pbr*` cache-busters in `FighterMesh.tsx` and `LobbyHeroScene.tsx`):
- **Arena:**
  - `apps/web/public/models/arena.glb` — sunlit sandstone colosseum (`apps/web/game/scene/ArenaEnvironment.tsx`)
- **Character Classes (3 rigged Mixamo GLBs):**
  - `apps/web/public/models/fighter_duelist.glb` (`?v=pbr4`) — Duelist
  - `apps/web/public/models/fighter.glb` (`?v=pbr1`) — Vanguard
  - `apps/web/public/models/fighter_juggernaut.glb` (`?v=pbr5`) — Juggernaut
- **Weapons (4 lazy-loaded weapon GLBs):**
  - `apps/web/public/models/sword_shield.glb` (`?v=pbr3`) — `mesh_sword`, `mesh_shield`
  - `apps/web/public/models/great_sword.glb` (`?v=pbr3`) — `mesh_great_sword`
  - `apps/web/public/models/iron_gauntlets.glb` (`?v=pbr2`) — `mesh_gauntlet_l`, `mesh_gauntlet_r`
  - `apps/web/public/models/battle_axe.glb` (`?v=pbr1`) — `mesh_battle_axe`

## 4. Required Baked Socket Nodes (6 Sockets)
All weapon position, rotation, and scale transforms are baked directly into the character GLBs by `tools/bake_sockets.py` — do not hardcode offsets in TypeScript. Every character GLB must contain these 6 socket nodes:
- `socket_sword_r` — right-hand sword mount (`mesh_sword`)
- `socket_shield_l` — left-forearm shield mount (`mesh_shield`)
- `socket_greatsword_r` — right-hand greatsword mount (`mesh_great_sword`)
- `socket_battleaxe_r` — right-hand battle axe mount (`mesh_battle_axe`)
- `socket_gauntlet_r` — right-hand gauntlet mount (`mesh_gauntlet_l` — **chiral swap**)
- `socket_gauntlet_l` — left-hand gauntlet mount (`mesh_gauntlet_r` — **chiral swap**)

> **Iron Gauntlets Chirality Swap:** In `iron_gauntlets.glb`, `mesh_gauntlet_l` has its thumb on `+X` (right hand on this rig) and `mesh_gauntlet_r` fits the left hand. Runtime mounting intentionally maps `mesh_gauntlet_l -> socket_gauntlet_r` and `mesh_gauntlet_r -> socket_gauntlet_l`.

## 5. Material Color Slots & Sunlit Colosseum Theme
Keep a dedicated material slot named `team_accent` (or prefixed `team_accent*`) on weapons so team/heraldry colors tint cleanly at runtime via `prepareWeaponMaterials` / `tintTeamAccent`:
- **Player 1 (Slot 0 — Royal Cobalt):** `#0284c7` (overridable via Lobby Heraldry palette)
- **Player 2 (Slot 1 — Burnt Amber):** `#d97706`
- **Arena Theme (Sunlit Sandstone Colosseum):** sky `#c7d8e8`, warm fog `#dfd4c2`, sandstone dais `#c9b89c` / `#b9a688`, bronze trim `#b45309`

## 6. Asset Pipeline Scripts (`tools/`)
Run these scripts after any Blender export or socket adjustment:
- `tools/bake_sockets.py` — bakes the 6 weapon socket transforms into the 3 character GLBs.
- `tools/verify_sockets_blender.py` — headless Blender verification of socket alignment.
- `tools/compress_glb_textures.py` — compresses embedded PBR textures for web delivery.
- `tools/validate_glbs.py` — validates all 7 live GLBs (meshes, sockets, animations, materials); must report **`0 error(s)`** before shipping.

## 7. Runtime Integration Rules (No Simulation Changes)
1. **Arena:** Loaded in `apps/web/game/scene/ArenaEnvironment.tsx` (`ArenaEnvironmentProps`).
2. **Fighters & Weapons:** Loaded lazily per active class and active weapon in `apps/web/game/scene/FighterMesh.tsx` (`FighterMeshProps`) and `apps/web/components/LobbyHeroScene.tsx`.
3. **Never** add combat hitboxes or timing constants inside `.glb` scripts or Three.js components — all attack ranges, arcs, startup/active/recovery durations, and parry windows stay locked in `packages/shared/src/weapons/definitions.ts`.
