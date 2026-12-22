import { STARTER_DECKS, buildStarterRegistry } from '@vanguard/rulesets';
import { runFuzzSuite } from '../fuzz/fuzz-runner.js';

const gamesArg = process.argv.find((a) => a.startsWith('--games='));
const games = gamesArg ? Number(gamesArg.split('=')[1]) : 1000;
const modeArg = process.argv.find((a) => a.startsWith('--mode='));
const botMode = (modeArg ? modeArg.split('=')[1] : 'mixed') as 'heuristic' | 'random' | 'mixed';

const registry = buildStarterRegistry();
const deckA = STARTER_DECKS[0]!;
const deckB = STARTER_DECKS[1]!;

const t0 = Date.now();
const res = runFuzzSuite({
  games,
  baseSeed: 5000,
  registry,
  deckA,
  deckB,
  botMode,
});
const elapsedMs = Date.now() - t0;

console.log(`=== Vanguard Fuzz Runner (${games} games, ${botMode}) ===`);
console.log(`Elapsed: ${elapsedMs}ms | Total Actions: ${res.totalActions}`);
console.log(`Completed: ${res.completedGames}/${res.gamesPlayed} | Stalled: ${res.stalledGames}`);
console.log(`P0 Wins: ${res.p0Wins} | P1 Wins: ${res.p1Wins} | Draws: ${res.draws}`);
console.log(`Replays Verified: ${res.replaysVerified} | Failures: ${res.failures.length}`);

if (res.failures.length > 0) {
  console.error('First failure:', res.failures[0]);
  process.exitCode = 1;
}
