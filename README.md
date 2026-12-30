# ⚔️ ClashForge

> **Zero-login, instant-link 1v1 3D medieval arena duels — straight in your browser.**  
> Pick your class, customize your weapon & heraldry in the sunlit 360° 3D lobby, and settle it with steel, axe, greatsword, or armored fists in a golden-hour sandstone colosseum.  
> **Play Live:** https://clashforge.harshit-raj-007-3.workers.dev · **Training Dojo:** https://clashforge.harshit-raj-007-3.workers.dev/arena?mode=training

![ClashForge Sunlit Sandstone Arena (Baked AO)](blender/renders/phase3_arena_hero.png)

## ✨ Highlights

- **3 Playable Character Classes + Active `[E]` Skills** — Choose **Duelist** (Maria · `185 HP` · *Phantom Step*), **Vanguard** (Paladin · `220 HP` · *Iron Counter*), or **Juggernaut** (Castle Guard · `255 HP` · *Unstoppable*) independently of weapon choice (`3 classes × 4 weapons = 12 loadouts`).
- **4 Distinct Weapon Archetypes (47 Baked Mixamo Mocap Clips per Fighter)** — **Sword & Shield**, **Great Sword**, **Iron Gauntlets**, and **Battle Axe** — each strictly isolated to its own Mixamo animation pack (zero cross-pack mixing) and mounted via baked glTF bone sockets (`tools/bake_sockets.py`).
- **Sunlit Live 360° 3D Lobby & Heraldry Locker** — Drag 360° and scroll-zoom around your animated fighter on a sunlit sandstone pedestal, live-swap classes, weapons, and **5 Heraldry Palettes** (`Royal Cobalt`, `Burnt Amber`, `Crimson Guard`, `Gilded Paladin`, `Emerald Knight`), and jump straight into Practice vs. Bot or a Private Duel with zero login.
- **Training Dojo (`/arena?mode=training`) + `[H]` 3D Hit-Sector Debug Overlay** — Endless local practice with `Idle`, `Block`, `Parry Drill` (rhythmic `1600 ms` swings), and `Spar` modes, auto-refill (`[R]` reset), live effective frame-data panel, and toggleable floor wedges matching server `range` and `arcDegrees`.
- **Live Read-Only Spectator Mode (`?room=CODE&watch=1`)** — Up to `6` live spectators per room with a one-click `Watch Live (Spectate)` fallback on full rooms, `LIVE · SPECTATING (N)` HUD & shareable spectate link, instant camera switching (`3/4 Arena`, `Follow P1`, `Follow P2`), and strict server-side read-only enforcement.
- **Combat Juice & Telegraph Polish** — Distinct Light (amber-gold) vs. Heavy (crimson-orange) `ATTACK_STARTUP` weapon telegraph pulses, `[E]` active class skill auras (*Phantom Step* cyan rings, *Iron Counter* golden shield ring, *Unstoppable* bronze-crimson floor pulse), and upgraded heavy/axe swing trails.
- **Crisp Combat Feel & Authoritative 30 Hz Netcode** — Raw `ws` server simulation with deterministic combat rules, `100 ms` input buffer, `200 ms` parry window, class × weapon weight/handling physics, one-shot `pendingSkill` input latching, per-socket `INPUT` (`90/s`) & `EMOTE` (`1/1.2s`) rate limiting, reconnect `lastProcessedInputSeq` reset, duplicate-`seq` rejection, Duelist `Phantom Step` client prediction, and **Online Quick Emotes** (`Z` → `1–4`).
- **Upgraded PBR & Baked AO Sunlit Colosseum** — Hand-built Blender 5.3.1 sandstone arena (`6/7` architectural materials with baked `occlusionTexture`, fluted limestone columns, crimson swallowtail banners, wrought-iron braziers with drifting embers) rendered with ACES Filmic tone mapping and dynamic shadows at steady 60 FPS.
- **Elden Ring-Style Over-the-Shoulder Camera & Live Settings** — Smooth lock-on third-person duel camera with instant `C` toggle to **Classic 3/4 Arena**, remappable keybinds, resolution/shadow/FOV/audio sliders, and `Z`-key Quick Emotes persisted in `localStorage`.

## 🛡️ Character Classes

| Class | Character | HP / Stamina | Mobility | `[E]` Active Skill |
| :--- | :--- | :---: | :---: | :--- |
| **Duelist** *(Light)* | Maria | `185` / `135` | `1.16×` speed | **Phantom Step** (`7s` CD) — High-speed blink dash with `320 ms` i-frames |
| **Vanguard** *(Medium)* | Paladin | `220` / `110` | `1.00×` speed | **Iron Counter** (`8s` CD) — `650 ms` fortified stance; negates next hit, `+25` stamina & `900 ms` stagger |
| **Juggernaut** *(Heavy)* | Castle Guard | `255` / `95` | `0.86×` speed | **Unstoppable** (`10s` CD) — `1.6s` immunity to light hit-stun & `+15%` knockback |

## 🗡️ Weapons

| Archetype | Style | Signature |
| :--- | :--- | :--- |
| **Sword & Shield** *(Balanced)* | Classic duelist | Fast slashes (`130 ms`), forearm-strapped kite-shield guard (`85%` block), tight `200 ms` parry window |
| **Great Sword** *(Colossal Cleave)* | Two-handed powerhouse | Extended reach (`2.20 / 2.45 m`), brutal cleave damage, crushing guard-break pressure |
| **Iron Gauntlets** *(Hand-to-Hand)* | Agile brawler | Shortest reach (`1.48 / 1.62 m`, `12 / 25` dmg), blistering jab (`90 ms`) & uppercut tempo, lowest stamina cost |
| **Battle Axe** *(Shield-Breaker)* | Aggressive momentum | Strong chopping cleave (`18 / 31` dmg), heavy guard pressure, dedicated `ax_*` moveset |

*Swap weapons between rounds in Practice & Online duels, and pick the AI bot's weapon (`Match Mine · Sword · Great Sword · Gauntlets · Battle Axe`).*

## 🎮 Controls (MacBook-First, Remappable)

| Key | Action |
| :--- | :--- |
| `WASD` / Arrows | Move *(camera-relative in Third-Person)* |
| `J` | Light Attack *(Jab / Slash)* |
| `K` | Heavy Attack *(Uppercut / Cleave)* |
| `Space` | Block / Parry (`200 ms` timing window) |
| `Shift` | Dodge *(i-frames + directional backstep)* |
| `E` | Class Active Skill *(Phantom Step / Iron Counter / Unstoppable)* |
| `C` | Toggle Camera (`Third-Person` ↔ `3/4 Arena`) |
| `H` | Toggle 3D Hit-Sector Debug Overlay *(OFF by default)* |
| `R` | Reset Positions, HP & Stamina *(Training Dojo)* |
| `Z` | Quick Emotes (`1` Good Fight! · `2` Nice Parry! · `3` Rematch? · `4` Swap Weapons! — synced online & rate-limited) |
| `Esc` | Open / Close Settings Drawer |

## 🖼️ Asset Previews

| Upgraded Characters Lineup — Combat-Ready Idle (Duelist · Vanguard · Juggernaut) |
| :---: |
| ![Upgraded Characters Lineup](blender/renders/phase1_before_after_characters.png) |

| Sword & Shield (Phase 3 PBR) | Great Sword (Phase 3 PBR) | Battle Axe (Phase 1 PBR) |
| :---: | :---: | :---: |
| ![Sword and Shield PBR Macro](blender/renders/phase3_sword_shield_macro.png) | ![Great Sword PBR Macro](blender/renders/phase3_great_sword_macro.png) | ![Battle Axe PBR Macro](blender/renders/phase1_battle_axe_macro.png) |

| Iron Gauntlets (Original Fit) | Sunlit Arena (Phase 3 Baked AO) |
| :---: | :---: |
| ![Iron Gauntlets](blender/renders/fighter_p1_cobalt_gauntlets.png) | ![Phase 3 Arena Hero](blender/renders/phase3_arena_hero.png) |

### ✨ Latest Visual & Asset Upgrades

- **Full Packed PBR + AO Pipeline:** All 3 fighters (`fighter_duelist.glb`, `fighter.glb`, `fighter_juggernaut.glb`) now ship with packed **Albedo + ORM (Occlusion/Roughness/Metallic) + Normal + AO** textures, preserving all `47` Mixamo animation clips and bone rigs.
- **Material & Lighting Realism:** Removed legacy `roughnessMap`/`metalnessMap` stripping and high emissive workarounds in `attachWeapons.ts` (`envMapIntensity`: `1.25` characters / `1.35` weapons; `emissiveIntensity`: `0.04` / `0.05`).
- **Character Polish:** Adjusted Maria's non-metallic skin tone to a natural fair rosy-peach shade (`?v=pbr4`) via ORM masking without touching steel or gold trim; tuned Juggernaut's gauntlet socket scale (`1.08 → 0.86`) and relaxed Lobby `idle` stance (`?v=pbr5`) to clear his helmet.
- **Weapons & Arena Upgrade:** Re-textured **Sword & Shield** (`?v=pbr3`), **Great Sword** (`?v=pbr3`), and **Battle Axe** (`0.03 → 7.14 MB` full PBR), kept original full-size **Iron Gauntlets** (`4.74 MB`, `?v=pbr2`), and baked Cycles GPU **ambient occlusion** onto **`6/7` arena materials** (`TEXCOORD_1`, `?v=pbr3`).
- **Texture Compression:** `tools/compress_glb_textures.py` reduced GLB bundle weight by **~143.6 MB** across Phases 1–3 (`0` errors in `tools/validate_glbs.py`).

## 🏗️ Architecture

```text
clashforge/
├── packages/shared/   # Single source of truth: 3 classes, 4 weapons, handling physics, 100ms buffer, Zod schemas, AI bot
├── apps/server/       # Raw ws 30 Hz authoritative duel server + rate limiter + reconnect recovery + /health
├── apps/web/          # Next.js 15 + React 19 + React Three Fiber + 360° sunlit 3D lobby + locker/settings + audio/VFX
├── tools/             # GLB socket baker (bake_sockets.py), PBR/AO validator (validate_glbs.py), texture optimizer
└── blender/           # Blender 5.3.1 arena/weapon/fighter scripts, scenes & proof renders
```

## 🚀 Local Setup & Run

Requires **Node.js 20+** and **pnpm**.

```bash
# Install dependencies
pnpm install

# Run shared unit (21) + server (14) + web prediction (7) tests (42/42)
pnpm test

# Start the authoritative 30 Hz WebSocket server + Next.js client
pnpm dev
```

Open **http://127.0.0.1:3000/** for the sunlit 3D lobby, or jump straight into Practice vs. Bot at **http://127.0.0.1:3000/arena?mode=bot&difficulty=medium**.

Additional workspace commands:

```bash
pnpm typecheck                     # TypeScript strict check across shared, server, and web
pnpm lint                          # Next.js ESLint check
pnpm build                         # Production build for all packages
python3 tools/validate_glbs.py     # Validate all 7 character/weapon GLBs (47 clips, 6/6 sockets)
```

## 🛠️ Tech Stack

- **Monorepo & Language:** `pnpm` workspaces, TypeScript (`strict: true`), Zod
- **3D & Client:** Next.js 15 (App Router), React 19, Three.js, React Three Fiber v9, Drei v10, Tailwind CSS, Web Audio API
- **Multiplayer Server:** Node.js, raw `ws` (30 Hz fixed-timestep authoritative loop)
- **3D Asset Pipeline:** Blender 5.3.1 headless Python scripts → glTF 2.0 (`.glb`) with 47 baked Mixamo mocap clips, baked bone sockets, packed ORM PBR maps & baked arena AO

## 🗺️ Roadmap

- [ ] Private Match Modifiers ("Arena Rules" — Sudden Death, Fast Stamina, Custom Parry Window)
- [ ] Spectator & Winner-Stays-On room rotation
- [ ] Cloudflare Durable Objects transport adapter for global edge rooms
- [ ] Gamepad / Controller & mobile virtual touch controls
