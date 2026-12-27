# ⚔️ ClashForge

> **Zero-login, instant-link 1v1 3D medieval arena duels — straight in your browser.**  
> Forge a room code, customize your knight's weapon & heraldry in the sunlit 3D lobby, and settle it with steel, iron, or armored fists in a golden-hour sandstone colosseum.

![ClashForge Sunlit Sandstone Arena](blender/renders/arena_hero_3quarter.png)

## ✨ Highlights

- **Sunlit Live 3D Lobby & Heraldry Locker** — Inspect your animated Mixamo Paladin knight on a sunlit sandstone pedestal, live-swap weapons and **5 Heraldry Palettes** (`Royal Cobalt`, `Burnt Amber`, `Crimson Guard`, `Gilded Paladin`, `Emerald Knight`), and jump straight into Practice vs. Bot or a Private Duel with zero login.
- **3 Distinct Weapon Archetypes (37 Baked Mixamo Mocap Clips)** — **Sword & Shield**, **War Hammer** (two-handed Great Sword mocap), and **Iron Gauntlets** (oversized medieval armored boxing gauntlets with full boxing mocap), all driven by `THREE.AnimationMixer` with zero T-poses and hit-stop freeze frames.
- **Authoritative 30 Hz WebSocket Netcode** — Raw `ws` server simulation with deterministic combat rules, one-shot input latching, wall-clock catch-up, client-side prediction, and bounded auto-reconnect.
- **Elden Ring-Style Over-the-Shoulder Camera** — Smooth lock-on third-person duel camera with instant `C` toggle to **Classic 3/4 Arena**.
- **High-Quality Sunlit Sandstone Colosseum** — Hand-built Blender 5.3.1 arena (`1024x1024` PBR maps, fluted limestone columns, stepped outer parapets, crimson swallowtail banners with gold trim, wrought-iron braziers with drifting embers) rendered with ACES Filmic tone mapping and `2048x2048` dynamic shadows at steady 60 FPS.
- **Live Settings Drawer & Quick Emotes** — Remappable keybinds, resolution scale (`75%–100%`), shadow quality (`Off / 1024 / 2048`), live camera FOV (`42°–62°`), separate `Master / SFX / UI` audio sliders, and `Z`-key preset Quick Emotes (`1–4`) — all persisted in `localStorage`.

## 🗡️ Weapons

| Archetype | Style | Signature |
| :--- | :--- | :--- |
| **Sword & Shield** *(Balanced)* | Classic duelist | Fast slashes, forearm-strapped kite-shield guard (`85%` block), tight `200 ms` parry window |
| **War Hammer** *(Heavy Breaker)* | Two-handed powerhouse | Extended reach, crushing guard-break pressure, two-handed Great Sword mocap moveset |
| **Iron Gauntlets** *(Hand-to-Hand)* | Agile brawler | Shortest reach, fastest jab (`90 ms`) & uppercut tempo, lowest stamina cost, oversized armored boxing gauntlets |

*Swap weapons between rounds in Practice & Online duels, and pick the AI bot's weapon (`Match Mine · Sword · Hammer · Gauntlets`).*

## 🎮 Controls (MacBook-First, Remappable)

| Key | Action |
| :--- | :--- |
| `WASD` / Arrows | Move *(camera-relative in Third-Person)* |
| `J` | Light Attack *(Jab / Slash)* |
| `K` | Heavy Attack *(Uppercut / Cleave)* |
| `Space` | Block / Parry (`200 ms` timing window) |
| `Shift` | Dodge *(i-frames + directional backstep)* |
| `C` | Toggle Camera (`Third-Person` ↔ `3/4 Arena`) |
| `Z` | Quick Emotes (`1` Good Fight! · `2` Nice Parry! · `3` Rematch? · `4` Swap Weapons!) |
| `Esc` | Open / Close Settings Drawer |

## 🖼️ Asset Previews

| Sword & Shield | War Hammer | Iron Gauntlets |
| :---: | :---: | :---: |
| ![P1 Royal Cobalt](blender/renders/fighter_p1_cobalt_weapons.png) | ![P2 Burnt Amber](blender/renders/fighter_p2_amber_hammer.png) | ![P1 Iron Gauntlets](blender/renders/fighter_p1_cobalt_gauntlets.png) |

| Weapon Scale Comparison | Armored Boxing Gauntlets |
| :---: | :---: |
| ![Weapon Scale Comparison](blender/renders/weapons_scale_compare.png) | ![Iron Gauntlets Hero](blender/renders/weapons_iron_gauntlets_hero.png) |

## 🏗️ Architecture

```text
clashforge/
├── packages/shared/   # Single source of truth: 3 weapons, physics, combat rules, Zod schemas, AI bot
├── apps/server/       # Raw ws 30 Hz authoritative duel server + rate limiter + /health
├── apps/web/          # Next.js 15 + React 19 + React Three Fiber + sunlit 3D lobby + locker/settings + audio/VFX
└── blender/           # Blender 5.3.1 arena/weapon/gauntlets/fighter scripts, scenes & 1600x900 proof renders
```

## 🚀 Local Setup & Run

Requires **Node.js 20+** and **pnpm**.

```bash
# Install dependencies
pnpm install

# Run shared unit + server integration tests
pnpm test

# Start the authoritative 30 Hz WebSocket server + Next.js client
pnpm dev
```

Open **http://127.0.0.1:3000/** for the sunlit 3D lobby, or jump straight into Practice vs. Bot at **http://127.0.0.1:3000/arena?mode=bot&difficulty=medium**.

Additional workspace commands:

```bash
pnpm typecheck   # TypeScript strict check across shared, server, and web
pnpm lint        # Next.js ESLint check
pnpm build       # Production build for all packages
```

## 🛠️ Tech Stack

- **Monorepo & Language:** `pnpm` workspaces, TypeScript (`strict: true`), Zod
- **3D & Client:** Next.js 15 (App Router), React 19, Three.js, React Three Fiber v9, Drei v10, Tailwind CSS, Web Audio API
- **Multiplayer Server:** Node.js, raw `ws` (30 Hz fixed-timestep authoritative loop)
- **3D Asset Pipeline:** Blender 5.3.1 headless Python scripts → glTF 2.0 (`.glb`) with 37 baked Mixamo mocap clips & `1024–2048px` PBR maps

## 🗺️ Roadmap

- [ ] Private Match Modifiers ("Arena Rules" — Sudden Death, Fast Stamina, Custom Parry Window)
- [ ] Spectator & Winner-Stays-On room rotation
- [ ] Cloudflare Durable Objects transport adapter for global edge rooms
- [ ] Gamepad / Controller & mobile virtual touch controls
