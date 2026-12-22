import fs from 'node:fs';
import path from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyAction, assertInvariants, getLegalActions, setupMatch } from '@vanguard/engine';
import { STARTER_DECKS, buildStarterRegistry } from '@vanguard/rulesets';
import { HeuristicBot, auditViewForHiddenLeaks, runFuzzSuite } from './index.js';

describe('@vanguard/testkit certification checks', () => {
  const registry = buildStarterRegistry();
  const deckA = STARTER_DECKS[0]!;
  const deckB = STARTER_DECKS[1]!;

  it('proves moveCard.ts is the sole zone-mutating choke point in packages/engine', () => {
    const engineDir = path.resolve(process.cwd(), 'packages/engine/src/core');
    const files = fs.readdirSync(engineDir).filter((f) => f.endsWith('.ts'));
    for (const file of files) {
      if (file === 'move-card.ts') continue;
      const src = fs.readFileSync(path.join(engineDir, file), 'utf8');
      expect(src).not.toMatch(/\.zone\s*=(?!=)/);
    }
  });

  it('proves zero hidden-information leaks across a complete match', () => {
    let state = setupMatch({
      matchId: 'leak-audit',
      format: 'premium',
      seed: 777,
      registry,
      players: {
        p0: { name: 'A', mainDeckIds: deckA.mainDeckIds, gDeckIds: deckA.gDeckIds },
        p1: { name: 'B', mainDeckIds: deckB.mainDeckIds, gDeckIds: deckB.gDeckIds },
      },
    });
    let botSeed = 999;
    let steps = 0;
    let viewsChecked = 0;

    while (state.winner === null && steps < 400) {
      const audit = auditViewForHiddenLeaks(state);
      expect(audit.leaks).toEqual([]);
      viewsChecked += audit.checkedViews;

      const actor = state.pendingDecision
        ? state.pendingDecision.player
        : state.phase === 'battle' && state.battleStep === 'guard'
          ? state.turnPlayer === 'p0'
            ? 'p1'
            : 'p0'
          : state.turnPlayer;

      const choice = HeuristicBot.chooseAction(state, actor, botSeed);
      expect(choice).not.toBeNull();
      botSeed = choice!.nextSeed;
      const res = applyAction(state, choice!.action);
      expect(res.error).toBeUndefined();
      state = res.state;
      steps += 1;
    }

    expect(viewsChecked).toBeGreaterThan(30);
  });

  it('runs property-based fast-check seeds and random legal sequences with zero invariant failures', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50000 }), fc.array(fc.integer({ min: 0, max: 999 }), { minLength: 5, maxLength: 25 }), (seed, choices) => {
        let state = setupMatch({
          matchId: `fc-${seed}`,
          format: 'premium',
          seed,
          registry,
          players: {
            p0: { name: 'P0', mainDeckIds: deckA.mainDeckIds, gDeckIds: deckA.gDeckIds },
            p1: { name: 'P1', mainDeckIds: deckB.mainDeckIds, gDeckIds: deckB.gDeckIds },
          },
        });
        assertInvariants(state);
        for (const c of choices) {
          if (state.winner !== null) break;
          const actor = state.pendingDecision
            ? state.pendingDecision.player
            : state.phase === 'battle' && state.battleStep === 'guard'
              ? state.turnPlayer === 'p0'
                ? 'p1'
                : 'p0'
              : state.turnPlayer;
          const legal = getLegalActions(state, actor);
          if (legal.length === 0) break;
          const res = applyAction(state, legal[c % legal.length]!);
          expect(res.error).toBeUndefined();
          state = res.state;
          assertInvariants(state);
        }
      }),
      { numRuns: 30 },
    );
  });

  it('completes 100 heuristic/mixed fuzz games with zero crashes, stalls, or replay mismatches', () => {
    const res = runFuzzSuite({
      games: 100,
      baseSeed: 2026,
      registry,
      deckA,
      deckB,
      botMode: 'heuristic',
      verifyReplayEveryNth: 10,
    });
    expect(res.failures).toEqual([]);
    expect(res.stalledGames).toBe(0);
    expect(res.completedGames).toBe(100);
    expect(res.replaysVerified).toBe(10);
  }, 90_000);
});
