# Vanguard Auto-Rules Game 2.0

A deterministic, rule-traceable **Cardfight!! Vanguard (Premium + V-Premium + Standard)** engine, multi-agent Gemini card-ingestion pipeline, authoritative WebSocket multiplayer server, playable web arena, and human verification workbench built strictly to **Comprehensive Rules ver. 4.59 (Last Updated: August 28, 2026)**.

## Workspace Layout

- `packages/schema` — Zod schemas for cards, closed-vocabulary effects, game state, rules registry, protocol, and agent I/O + JSON Schema export.
- `packages/engine` — Pure deterministic rules engine (`setupMatch`, `getLegalActions`, `applyAction`, `applyManualAction`, `moveCard`, `assertInvariants`, `mulberry32`, 9-layer continuous evaluator, check-timing settle loop). Zero I/O, zero `Math.random`/`Date.now`.
- `packages/rulesets` — CR ver. 4.59 rules registry, primitive registry (`schema`, `canPerform`, `perform`, `describe`, `tests`), mechanic modules, and format validators (`premium`, `v-premium`, `standard`).
- `packages/protocol` — Sanitized client-server WebSocket protocol + `sanitizeViewForPlayer` (zero hidden-info leaks).
- `packages/testkit` — Scenario builder, Heuristic & Random bots, 10,000-game fuzz runner, replay verifier, hidden-info leak prover, and `@rule <id>` traceability check.
- `packages/pipeline` — Deterministic table-driven orchestrator, `sharp` image prep, dual Gemini extraction/compilation + adjudicator + semantic/red-team verifiers + FTS5 rules referee (plus deterministic offline mock adapters), schema gate, comparator, deterministic back-translator, and generated test runner.
- `apps/server` — Fastify + `ws` authoritative game server, SQLite (`better-sqlite3` + Drizzle + FTS5) store, frozen match card snapshots, lobbies, bot matches, and admin pipeline APIs.
- `apps/client` — Playable React + Vite + Zustand + Tailwind + Framer Motion game client (Arena, Deck Builder, Solo vs Bot, Tutorial, Online Lobby, Replay Viewer, "Why?" Cause-Chain drawer, Always-Reachable Manual Panel, Undo, and "This looks wrong" bug reports).
- `apps/admin` — Human Review & Verification UI (local image drop/upload, side-by-side image/text diff, clause-aligned back-translation, inline verifier findings, Effect JSON diff, live test runner, per-card strict Verify gate, CR 4.59 rules browser).
- `data/` — CR 4.59 registry JSON (`data/rules/`), version-controlled card JSON (`data/cards/`), golden verification set (`data/golden/`), local card images (`data/images/`).

## Quick Start

```bash
npm install
npm run test
npm run check:boundaries
npm run check:rules
npm run fuzz -- --games=1000
npm run dev
```

Copy `.env.example` to `.env` and set `GEMINI_API_KEY` to enable live Gemini Flash/Pro extraction, compilation, and verification for card images placed in `data/images/` (or uploaded via the Admin UI).

## Playing with Friends via Tailscale (Recommended, Fastest P2P)

Tailscale connects you and your friend directly over an encrypted WireGuard link (fixed private IP, no "Visit Site" warning screen, no bandwidth cap, and permanent browser image caching):

1. **Install Tailscale once on both PCs** (admin prompt required on Windows):
   ```powershell
   winget install --id Tailscale.Tailscale -e --accept-package-agreements --accept-source-agreements
   ```
   Or download from https://tailscale.com/download, then sign in.
2. **Connect your friend**: Either join the same tailnet, or share only your PC from https://login.tailscale.com/admin/machines.
3. **Start the game for Tailscale**:
   - **Direct P2P HTTP** (`http://<tailscale-ip>:4000`, uses HTTP `Cache-Control`/`ETag`/`304` + `localStorage` caching):
     ```powershell
     npm run tailscale
     ```
   - **HTTPS via Tailscale Serve** (`https://<machine>.<tailnet>.ts.net`, also enables `wss://` and persistent Service Worker `CacheStorage` for ~0 ms card images):
     ```powershell
     npm run tailscale:https
     ```
   - **Status check only**: `node scripts/tailscale.mjs --check`
   - **Dev server mode**: `npm run tailscale:dev` *(while `npm run dev` is running)*

Both `npm run tailscale` and `npm run tailscale:https` automatically serve the built client, API (using `apps/server/data/vanguard.db` with all saved cards & decks), and WebSocket from port `4000` while keeping the Admin UI (`:5174`) strictly local. If your friend times out on HTTP mode, allow **TCP port 4000** in Windows Defender Firewall for Private/Tailscale networks.

*(Alternatively, `npm run tunnel` uses ngrok if you prefer not to install Tailscale.)*
