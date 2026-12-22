# Known Limits & Roadmap Notes

1. **Card Pool Scope**:
   - The system ships with 2 complete, verified 50-card + G-Deck Premium starter decks and a 12-card Golden Set covering core Vanguard mechanics, triggers, Stride, G Guardians, Imaginary Gifts (Force/Accel/Protect), Legion, Persona Ride, Orders, and key continuous/auto/activated patterns.
   - Additional cards from your collection are ingested via `data/images/` or the Admin UI upload flow into the Gemini Multi-Agent Pipeline.
   - In **Lenient mode** (default during build), cards marked `manual`, `draft`, `compiled`, or `blocked` display their full card text and are resolved interactively via the **Manual Panel**.

2. **Set-Specific Mechanics Coverage**:
   - Core rules (Sections 1–16, 18) and primary Premium mechanics (Ride, Call, Boost, Intercept, Triggers including OverTrigger, G-Assist, Stride/Heart, G Guardians, Legion/Seek Mate, Imaginary Gifts Force I/II, Accel I/II, Protect I/II, Persona Ride, Orders, Tokens, Lock/Unlock, Delete, Bind, Gauges, Energy, Restraint/LB/GB/Resist/Sentinel/Forerunner/Lord) are modeled in the engine and ruleset modules.
   - Niche Section 17 collab/set mechanics (e.g., Gyze double-sided flip, Astral Plane, Buddyfight Call Cost/Buddy Soul, Mushiking Attack cards, Touken Ranbu Kiwame Crests, Alchemix/Attach) have structured state slots and registry hooks; cards requiring unimplemented primitives automatically emit `needsPrimitive` and transition to `blocked` for explicit human/manual resolution rather than guessing.

3. **Pipeline Model Execution**:
   - When `GEMINI_API_KEY` is provided in `.env`, the pipeline executes real `@google/genai` calls with `temperature: 0` and strict JSON response schemas.
   - When `GEMINI_API_KEY` is omitted, the pipeline runs in explicit `mock-offline` adapter mode for deterministic local testing and UI workflow verification (every `agent_runs` row explicitly records `provider: "mock-offline"`).

4. **IP & Privacy**:
   - Card images belong in `data/images/` (gitignored). Do not host or distribute publisher card art or card databases publicly.
