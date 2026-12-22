# Architecture & Trust Boundaries

This repository follows the **Vanguard Auto-Rules Game: Gemini Multi-Agent Build Guide** targeting **Cardfight!! Vanguard Comprehensive Rules ver. 4.59 (Last Updated: August 28, 2026)** with **Premium** format as the primary slice (`standard` and `v-premium` supported via format profiles).

## Package Boundaries (Enforced by `dependency-cruiser` & ESLint)

1. `packages/schema` — Zod schemas for cards, closed-vocabulary effects, game state, protocol messages, rules registry, and pipeline agent I/O + JSON Schema exporters. Imports zero runtime packages other than `zod` and `zod-to-json-schema`.
2. `packages/engine` — Pure deterministic Vanguard state machine (`setupMatch`, `getLegalActions`, `applyAction`, `applyManualAction`, `moveCard`, `assertInvariants`, `mulberry32`, continuous layering per CR 11.11, check timing per CR 11.6.1).
   - **Strictly forbidden imports**: `apps/*`, `packages/pipeline`, `node:fs`, `node:http`, `node:net`, `better-sqlite3`, `@google/genai`, `Math.random`, `Date.now`.
3. `packages/rulesets` — Comprehensive Rules ver. 4.59 registry loader, primitive registry (schema + executor + describer + tests), mechanic modules (Ride Deck, G-Assist, Stride/Heart, Legion, Imaginary Gifts, Persona Ride, Triggers, Keywords), and format validators (`premium`, `v-premium`, `standard`).
4. `packages/protocol` — Sanitized client-server WebSocket protocol types & `sanitizeViewForPlayer` (guarantees zero opponent hidden-zone leakage).
5. `packages/testkit` — Scenario DSL (`@rule <id>`), HeuristicBot, RandomBot, 10,000-game fuzz runner, replay verifier, hidden-info leak prover, and rule traceability audit.
6. `packages/pipeline` — Deterministic table-driven orchestrator (`jobs` state machine), `sharp` image prep, dual Gemini extraction/compilation + Text Adjudicator + Semantic/Red-Team Verifiers + Rules Referee (SQLite FTS5) + offline deterministic mock adapters, Schema Gate, Comparator, Deterministic Back-translator, and Test Generator/Runner.
7. `apps/server` — Authoritative Fastify + `ws` game server, SQLite (`better-sqlite3` + Drizzle + FTS5) persistence, frozen match registry snapshots, room/lobby/bot/replay APIs, and pipeline/admin endpoints.
8. `apps/client` — Player game app (React + Vite + Zustand + Tailwind + Framer Motion + Web Audio FX): full Premium playmat, Deck Builder, Solo vs Bot, Interactive Tutorial, Online Multiplayer, Replay Viewer, "Why?" Cause-Chain Inspector, Always-Reachable Manual Panel, Undo, and "This looks wrong" regression reporting.
9. `apps/admin` — Admin Review & Verification Workbench: card queue with confidence tiers (Green/Amber/Red), local image drop/upload, side-by-side image/text diff, clause-aligned back-translation, inline verifier findings with CR 4.59 citations, Effect JSON diff, live test runner, per-card strict Verify gate (zero bulk-verify), and CR 4.59 Rules Explorer.

## Choke Points & Guarantees

- **Zone transitions**: `moveCard` in `packages/engine/src/core/move-card.ts` is the sole function that mutates `card.zone`.
- **Verification status**: Pipeline agents can only write `draft`, `compiled`, or `blocked`. Only the human verification endpoint writes `verified`, and any change to `sourceHash`, `effectHash`, or `rulesVersion` automatically reverts `verified`.
- **No AI during matches**: Models are called exclusively offline in `packages/pipeline` prior to play. Matches execute strictly from the frozen card registry snapshot stored in `matches`.
