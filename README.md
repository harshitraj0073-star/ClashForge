# ⚔️ ClashForge

> **Zero-login, instant-link 1v1 3D medieval arena duels — straight in your browser.**  
> Forge a room code, send the link, and settle it with steel and iron in a sunlit sandstone colosseum.

![ClashForge Sunlit Sandstone Arena](blender/renders/arena_hero_3quarter.png)

## ✨ Highlights

- **Zero-Login Instant Duels** — Share a `?room=XXXXXX` link and clash immediately. No accounts, no matchmaking queues, no installs.
- **Authoritative 30 Hz WebSocket Netcode** — Raw `ws` server simulation with deterministic combat rules, one-shot input latching, wall-clock catch-up, client-side prediction, and bounded auto-reconnect.
- **Elden Ring-Style Over-the-Shoulder Camera** — Smooth lock-on third-person duel camera with instant `C` toggle to **Classic 3/4 Arena**.
- **Sunlit Sandstone Colosseum** — Hand-built Blender arena with limestone pillars, crimson swallowtail banners, wrought-iron braziers with glowing embers, and dynamic afternoon fog.
- **Real Mixamo Mocap Knights** — Rigged Paladin J Nordstrom fighters driven by `THREE.AnimationMixer` with 24 baked in-place clips (12 Sword & Shield + 12 two-handed War Hammer), smooth fade transitions, hit-stop freeze frames, swing trails, pooled impact VFX, and procedural Web Audio foley.
- **Keyboard-First (Built for Laptops)** — Play full duels on a MacBook keyboard with zero mouse required.

## 🗡️ Weapons

| Archetype | Style | Signature |
| :--- | :--- | :--- |
| **Sword & Shield** *(Royal Cobalt)* | Balanced duelist | Fast slashes, forearm-strapped kite-shield guard, tight `200 ms` parry window |
| **War Hammer** *(Burnt Amber)* | Heavy breaker | High guard damage, crushing stagger, two-handed Great Sword mocap moveset |

*Swap weapons between rounds in Practice mode and pick the AI bot's weapon (`Match Mine · Sword · Hammer`).*

## 🎮 Controls

| Key | Action |
| :--- | :--- |
| `WASD` / Arrows | Move *(camera-relative in Third-Person)* |
| `J` | Light Attack |
| `K` | Heavy Attack |
| `Space` | Block / Parry (`200 ms` timing window) |
| `Shift` | Dodge *(i-frames + directional backstep)* |
| `C` | Toggle Camera (`Third-Person` ↔ `3/4 Arena`) |

## 🖼️ Asset Previews

| P1 Royal Cobalt (Sword & Shield) | P2 Burnt Amber (War Hammer) |
| :---: | :---: |
| ![P1 Royal Cobalt](blender/renders/fighter_p1_cobalt_weapons.png) | ![P2 Burnt Amber](blender/renders/fighter_p2_amber_hammer.png) |

![Weapon Scale Comparison](blender/renders/weapons_scale_compare.png)

## 🏗️ Architecture

```text
clashforge/
├── packages/shared/   # Single source of truth: physics, combat rules, Zod schemas, AI bot
├── apps/server/       # Raw ws 30 Hz authoritative duel server + rate limiter + /health
├── apps/web/          # Next.js 15 + React 19 + React Three Fiber + prediction + audio/VFX
└── blender/           # Blender 5.x arena/weapon/fighter scripts, scenes & proof renders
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

Open **http://127.0.0.1:3000** (or jump straight into Practice vs. Bot at **http://127.0.0.1:3000/arena?mode=bot&difficulty=medium**).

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
- **3D Asset Pipeline:** Blender 5.3.1 headless Python scripts → glTF 2.0 (`.glb`) with Mixamo mocap

## 🗺️ Roadmap

- [ ] Cloudflare Durable Objects transport adapter for global edge rooms
- [ ] Mobile virtual twin-stick & combat touch controls
- [ ] Additional medieval weapon archetypes (Spear, Dual Daggers)
- [ ] Match replay export & spectator mode
