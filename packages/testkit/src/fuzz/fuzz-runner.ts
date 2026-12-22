import type { FrozenRegistry, GameAction, GameState, PlayerId } from '@vanguard/schema';
import { applyAction, computeStateHash, setupMatch } from '@vanguard/engine';
import type { DeckList } from '@vanguard/protocol';
import { HeuristicBot, RandomBot, type BotAgent } from '../bots/bots.js';

export interface FuzzOptions {
  games: number;
  baseSeed?: number;
  maxActionsPerGame?: number;
  verifyReplayEveryNth?: number;
  registry: FrozenRegistry;
  deckA: DeckList;
  deckB: DeckList;
  botMode?: 'heuristic' | 'random' | 'mixed';
}

export interface FuzzResult {
  gamesPlayed: number;
  completedGames: number;
  stalledGames: number;
  totalActions: number;
  p0Wins: number;
  p1Wins: number;
  draws: number;
  replaysVerified: number;
  failures: Array<{ seed: number; step: number; error: string }>;
}

export function runFuzzSuite(opts: FuzzOptions): FuzzResult {
  const baseSeed = opts.baseSeed ?? 1000;
  const maxSteps = opts.maxActionsPerGame ?? 1500;
  const replayFreq = opts.verifyReplayEveryNth ?? 25;

  let completedGames = 0;
  let stalledGames = 0;
  let totalActions = 0;
  let p0Wins = 0;
  let p1Wins = 0;
  let draws = 0;
  let replaysVerified = 0;
  const failures: Array<{ seed: number; step: number; error: string }> = [];

  for (let i = 0; i < opts.games; i++) {
    const seed = baseSeed + i;
    const setupInput = {
      matchId: `fuzz-${seed}`,
      format: opts.deckA.format,
      seed,
      registry: opts.registry,
      players: {
        p0: {
          name: 'Bot0',
          mainDeckIds: opts.deckA.mainDeckIds,
          rideDeckIds: opts.deckA.rideDeckIds,
          gDeckIds: opts.deckA.gDeckIds,
        },
        p1: {
          name: 'Bot1',
          mainDeckIds: opts.deckB.mainDeckIds,
          rideDeckIds: opts.deckB.rideDeckIds,
          gDeckIds: opts.deckB.gDeckIds,
        },
      },
    };

    let state: GameState = setupMatch(setupInput);
    const actionLog: GameAction[] = [];
    let botSeed = seed * 31 + 7;

    const botP0: BotAgent =
      opts.botMode === 'random' ? RandomBot : HeuristicBot;
    const botP1: BotAgent =
      opts.botMode === 'random'
        ? RandomBot
        : opts.botMode === 'mixed' && i % 2 === 1
          ? RandomBot
          : HeuristicBot;

    let step = 0;
    while (state.winner === null && step < maxSteps) {
      const actor: PlayerId = state.pendingDecision
        ? state.pendingDecision.player
        : state.phase === 'battle' && state.battleStep === 'guard'
          ? state.turnPlayer === 'p0'
            ? 'p1'
            : 'p0'
          : state.turnPlayer;

      const bot = actor === 'p0' ? botP0 : botP1;
      const picked = bot.chooseAction(state, actor, botSeed);
      if (!picked) {
        failures.push({
          seed,
          step,
          error: `Stalled with 0 legal actions at phase=${state.phase} step=${state.battleStep}`,
        });
        break;
      }
      botSeed = picked.nextSeed;
      const res = applyAction(state, picked.action);
      if (res.error || res.rolledBack) {
        failures.push({
          seed,
          step,
          error: res.error ?? 'Unknown rollback error',
        });
        break;
      }
      state = res.state;
      actionLog.push(picked.action);
      step += 1;
      totalActions += 1;
    }

    if (state.winner !== null) {
      completedGames += 1;
      if (state.winner === 'p0') p0Wins += 1;
      else if (state.winner === 'p1') p1Wins += 1;
      else draws += 1;
    } else if (step >= maxSteps) {
      stalledGames += 1;
    }

    // Verify exact replay determinism periodically
    if (i % replayFreq === 0 && failures.length === 0) {
      let replay = setupMatch(setupInput);
      for (const act of actionLog) {
        replay = applyAction(replay, act).state;
      }
      if (computeStateHash(replay) !== computeStateHash(state)) {
        failures.push({
          seed,
          step,
          error: 'Replay hash mismatch against live run!',
        });
      } else {
        replaysVerified += 1;
      }
    }
  }

  return {
    gamesPlayed: opts.games,
    completedGames,
    stalledGames,
    totalActions,
    p0Wins,
    p1Wins,
    draws,
    replaysVerified,
    failures,
  };
}
