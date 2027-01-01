import type {
  Ability,
  CardDefinition,
  CardFilter,
  CardInstance,
  CircleState,
  Cost,
  EffectPrimitive,
  FrozenRegistry,
  GameAction,
  GameFormat,
  GameState,
  PlayerId,
  StandbyAutoAbility,
} from '@vanguard/schema';
import { describeSpecificAbility } from './ability-text.js';
import {
  cardMatchesFilter,
  evaluateCondition,
  getComputedCardInfo,
  getPrimaryVanguardUid,
  isAbilityKeywordsSatisfied,
  isAbilityUsageAvailable,
  matchesZoneScope,
} from './computed.js';
import { emitEvent, nextUid } from './events.js';
import { assertInvariants, rollbackState, snapshotState } from './invariants.js';
import { moveCard, pushPublicReveal } from './move-card.js';
import {
  canPayAllCosts,
  executeEffectPrimitive,
  finishSuperiorCallPlacement,
  markAbilityUsed,
  payCostsWithPrompts,
  paySingleCostSync,
  promptChooseCircleForCall,
  requestDominatedAttack,
  resolveCandidateTargets,
  startDominatedAttack,
  type ExecutionContext,
} from './primitives.js';
import { shuffleInPlace } from './rng.js';
import { applyGiftToCircle, resolveTriggerZoneCard, settle } from './settle.js';
import { queueAutoTriggers, resolveStandbyAuto } from './triggers.js';

export interface SetupMatchInput {
  matchId: string;
  format: GameFormat;
  seed: number;
  strictMode?: boolean;
  interactivePrompts?: boolean;
  rulesVersion?: string;
  registry: FrozenRegistry;
  players: {
    p0: {
      name: string;
      mainDeckIds: string[];
      rideDeckIds?: string[];
      gDeckIds?: string[];
      crestIds?: string[];
      firstVanguardId?: string;
    };
    p1: {
      name: string;
      mainDeckIds: string[];
      rideDeckIds?: string[];
      gDeckIds?: string[];
      crestIds?: string[];
      firstVanguardId?: string;
    };
  };
}

function createInitialCircles(owner: PlayerId): Record<string, CircleState> {
  return {
    VC: { id: 'VC', owner, type: 'Vanguard', row: 'front', columnIndex: 1, isStage: false, isAstralPlane: false, unitUids: [], markers: [] },
    RC_LF: { id: 'RC_LF', owner, type: 'Rear-guard', row: 'front', columnIndex: 0, isStage: false, isAstralPlane: false, unitUids: [], markers: [] },
    RC_RF: { id: 'RC_RF', owner, type: 'Rear-guard', row: 'front', columnIndex: 2, isStage: false, isAstralPlane: false, unitUids: [], markers: [] },
    RC_LB: { id: 'RC_LB', owner, type: 'Rear-guard', row: 'back', columnIndex: 0, isStage: false, isAstralPlane: false, unitUids: [], markers: [] },
    RC_CB: { id: 'RC_CB', owner, type: 'Rear-guard', row: 'back', columnIndex: 1, isStage: false, isAstralPlane: false, unitUids: [], markers: [] },
    RC_RB: { id: 'RC_RB', owner, type: 'Rear-guard', row: 'back', columnIndex: 2, isStage: false, isAstralPlane: false, unitUids: [], markers: [] },
    GC: { id: 'GC', owner, type: 'Guardian', row: 'guard', columnIndex: 1, isStage: false, isAstralPlane: false, unitUids: [], markers: [] },
  };
}

function makeCardInstance(
  state: GameState,
  defId: string,
  owner: PlayerId,
  zone: CardInstance['zone'],
  opts?: { circleId?: string; facing?: CardInstance['facing']; originatedInRideDeck?: boolean },
): CardInstance {
  const uid = nextUid(state, 'card');
  const inst: CardInstance = {
    uid,
    defId,
    owner,
    controller: owner,
    zone,
    circleId: opts?.circleId ?? null,
    orientation: 'stand',
    facing: opts?.facing ?? (zone === 'deck' || zone === 'gZone' || zone === 'rideDeck' ? 'faceDown' : 'faceUp'),
    activeSide: 'front',
    originatedInRideDeck: opts?.originatedInRideDeck ?? false,
    zoneEntryTimestamp: state.nextSeq,
    fieldEntryTimestamp: opts?.circleId ? state.nextSeq : 0,
    isHeart: false,
    heartOfUid: null,
    isOriginalDress: false,
    outerDressUid: null,
    legionRole: 'none',
    legionPartnerUid: null,
    isLocked: false,
    isDeleted: false,
    isDominated: false,
    dominatingPlayer: null,
    bindPileId: null,
    gaugeTargetUid: null,
    gaugeName: null,
    guardTargetUid: null,
    specialStates: [],
    abilityUsesThisTurn: {},
    abilityUsesThisGame: {},
  };
  state.cards[uid] = inst;
  return inst;
}

/**
 * Sets up a Vanguard match according to Comprehensive Rules Section 8.2.
 * @rule 8.2.1 @rule 8.2.1.2 @rule 8.2.1.8 @rule 8.2.1.9
 */
export function setupMatch(input: SetupMatchInput): GameState {
  const state: GameState = {
    matchId: input.matchId,
    format: input.format,
    rulesVersion: input.rulesVersion ?? '4.59',
    strictMode: input.strictMode ?? false,
    interactivePrompts: input.interactivePrompts ?? false,
    seed: input.seed,
    rngState: input.seed || 1,
    turnNumber: 1,
    turnPlayer: 'p0',
    goingFirstPlayer: 'p0',
    phase: 'setup',
    battleStep: 'none',
    winner: null,
    winReason: null,
    nextSeq: 1,
    nextUidCounter: 1,
    initialTotalCardCount: 0,
    tokensCreatedCount: 0,
    tokensErasedCount: 0,
    vgAtTurnStartGrade: 0,
    players: {
      p0: {
        id: 'p0',
        name: input.players.p0.name,
        vanguardDamage: 0,
        energy: 0,
        energyLimit: 0,
        orderLimit: 1,
        ordersPlayedThisTurn: 0,
        calledToFieldOrGCThisTurn: 0,
        calledFromSoulThisTurn: 0,
        calledFromSoulDuringBattlePhase: 0,
        putIntoSoulNonRideThisTurn: 0,
        putIntoSoulDuringEndPhase: 0,
        personaRodeThisTurn: false,
        cannotRideThisTurn: false,
        cannotPersonaRideThisTurn: false,
        legionedThisTurn: false,
        normalRodeThisTurn: false,
        strodeThisTurn: false,
        dominatedAttackedThisTurn: false,
        dominatedCountThisTurn: 0,
        dominatedHitsThisTurn: 0,
        dominatedAttackerUidsThisTurn: [],
        lastRodeFromName: null,
        attacksThisTurn: 0,
        retiredByEffectThisTurn: 0,
        boundThisTurn: 0,
        lockedThisTurn: 0,
        discardedThisTurn: 0,
        drawnThisTurn: 0,
        counterBlastedThisTurn: 0,
        soulBlastedThisTurn: 0,
        triggersRevealedThisTurn: 0,
        totalDominatedThisGame: 0,
        totalRidesThisGame: 0,
        totalAttacksThisGame: 0,
        totalAbilitiesActivatedThisGame: 0,
        firstGiftClanType: null,
        chosenGiftVariantByClan: {},
        pendingGifts: [],
        accelCirclesGained: 0,
        regalisResolvedThisGame: 0,
        divineSkillUsedThisGame: false,
        uniqueSkillUsedThisGame: false,
        hasRideDeck: false,
        mulliganDone: false,
        world: '',
        zoneOrder: {
          deck: [], hand: [], drop: [], soul: [], damage: [], bind: [],
          trigger: [], gZone: [], gauge: [], orderArea: [], orderZone: [],
          rideDeck: [], crest: [], callCostZone: [], removed: [],
        },
        circles: createInitialCircles('p0'),
      },
      p1: {
        id: 'p1',
        name: input.players.p1.name,
        vanguardDamage: 0,
        energy: 0,
        energyLimit: 0,
        orderLimit: 1,
        ordersPlayedThisTurn: 0,
        calledToFieldOrGCThisTurn: 0,
        calledFromSoulThisTurn: 0,
        calledFromSoulDuringBattlePhase: 0,
        putIntoSoulNonRideThisTurn: 0,
        putIntoSoulDuringEndPhase: 0,
        personaRodeThisTurn: false,
        cannotRideThisTurn: false,
        cannotPersonaRideThisTurn: false,
        legionedThisTurn: false,
        normalRodeThisTurn: false,
        strodeThisTurn: false,
        dominatedAttackedThisTurn: false,
        dominatedCountThisTurn: 0,
        dominatedHitsThisTurn: 0,
        dominatedAttackerUidsThisTurn: [],
        lastRodeFromName: null,
        attacksThisTurn: 0,
        retiredByEffectThisTurn: 0,
        boundThisTurn: 0,
        lockedThisTurn: 0,
        discardedThisTurn: 0,
        drawnThisTurn: 0,
        counterBlastedThisTurn: 0,
        soulBlastedThisTurn: 0,
        triggersRevealedThisTurn: 0,
        totalDominatedThisGame: 0,
        totalRidesThisGame: 0,
        totalAttacksThisGame: 0,
        totalAbilitiesActivatedThisGame: 0,
        firstGiftClanType: null,
        chosenGiftVariantByClan: {},
        pendingGifts: [],
        accelCirclesGained: 0,
        regalisResolvedThisGame: 0,
        divineSkillUsedThisGame: false,
        uniqueSkillUsedThisGame: false,
        hasRideDeck: false,
        mulliganDone: false,
        world: '',
        zoneOrder: {
          deck: [], hand: [], drop: [], soul: [], damage: [], bind: [],
          trigger: [], gZone: [], gauge: [], orderArea: [], orderZone: [],
          rideDeck: [], crest: [], callCostZone: [], removed: [],
        },
        circles: createInitialCircles('p1'),
      },
    },
    cards: {},
    modifiers: [],
    standbyAutos: [],
    battle: {
      battleNumberThisTurn: 0,
      attackingUnitUid: null,
      attackedUnitUids: [],
      boostingUnitUid: null,
      driveUnitUid: null,
      driveChecksRemaining: 0,
      driveChecksResolved: 0,
      attackHitUids: [],
      attackDidNotHit: false,
      damageResolvedThisBattle: false,
      awaitingGuardStep: false,
      closeStage: 'none',
    },
    pendingDecision: null,
    events: [],
    registry: structuredClone(input.registry),
  };

  // Randomly determine goingFirstPlayer (8.2.1.6)
  const firstIdx = Math.abs(state.seed) % 2;
  state.goingFirstPlayer = firstIdx === 0 ? 'p0' : 'p1';
  state.turnPlayer = state.goingFirstPlayer;

  let totalCards = 0;

  for (const pid of ['p0', 'p1'] as const) {
    const cfg = input.players[pid];
    const p = state.players[pid];

    // Place ride deck if permitted by format (8.2.1.4, Fighter's Rules)
    // V-Premium and Premium Extreme Fight do NOT allow a Ride Deck.
    const allowRideDeckInFormat = input.format !== 'v-premium' && input.format !== 'premium-extreme';
    const rawRideIds = allowRideDeckInFormat ? (cfg.rideDeckIds ?? []) : [];
    const seenRideDeckCrestIds = new Set<string>();
    for (const defId of rawRideIds) {
      const def = state.registry[defId];
      if (def?.mainType === 'rideDeckCrest') {
        // Fighter's Rules p.5 & CR 4.19: Ride Deck Crest (e.g. Energy Generator) starts face-up in the Ride Deck
        // during preparation/mulligan and moves into the Crest Zone at Stand Up!! Vanguard! (CR 8.2.1.9).
        if (!seenRideDeckCrestIds.has(defId)) {
          seenRideDeckCrestIds.add(defId);
          const crestCard = makeCardInstance(state, defId, pid, 'rideDeck', {
            facing: 'faceUp',
            originatedInRideDeck: true,
          });
          p.zoneOrder.rideDeck.push(crestCard.uid);
          totalCards += 1;
        }
      } else if (def?.mainType === 'crest') {
        // CR 15.7: Skill Crests (e.g. Shiranui "Oboro") NEVER start in Ride Deck or Crest Zone at setup;
        // they stay linked in the registry and only appear when an ability resolves `getCrest`!
        continue;
      } else {
        // Fighter's Rules p.5: Touken Ranbu Training Equipment starts face up in ride deck; others face down
        const startFaceUp = Boolean(def?.isTrainingEquipment || (def && /training equipment/i.test(def.name)));
        const c = makeCardInstance(state, defId, pid, 'rideDeck', {
          facing: startFaceUp ? 'faceUp' : 'faceDown',
          originatedInRideDeck: true,
        });
        p.zoneOrder.rideDeck.push(c.uid);
        totalCards += 1;
      }
    }

    // Optional Ride Deck Crest supplied via `crestIds` (only Ride Deck Crests enter automatically at Stand Up;
    // Skill Crests `mainType: 'crest'` ONLY enter via `getCrest` when the rules allow!).
    if (allowRideDeckInFormat) {
      for (const defId of cfg.crestIds ?? []) {
        const def = state.registry[defId];
        if (!def || def.mainType !== 'rideDeckCrest' || seenRideDeckCrestIds.has(defId)) continue;
        seenRideDeckCrestIds.add(defId);
        const crestCard = makeCardInstance(state, defId, pid, 'rideDeck', {
          facing: 'faceUp',
          originatedInRideDeck: true,
        });
        p.zoneOrder.rideDeck.push(crestCard.uid);
        totalCards += 1;
      }
    }

    p.hasRideDeck = p.zoneOrder.rideDeck.some((u) => {
      const d = state.registry[state.cards[u]!.defId];
      return Boolean(d && d.mainType !== 'rideDeckCrest');
    });

    // Fighter's Rules p.7: Energy becomes active (limit 10) when Energy Generator moves into Crest Zone at Stand Up!
    p.energyLimit = 0;

    // Place main deck (8.2.1.3)
    for (const defId of cfg.mainDeckIds) {
      const c = makeCardInstance(state, defId, pid, 'deck', { facing: 'faceDown' });
      p.zoneOrder.deck.push(c.uid);
      totalCards += 1;
    }

    // Place G deck if permitted by format (8.2.1.5, 18.6, Fighter's Rules)
    // V-Premium never allows a G Deck; Standard only allows a G Deck with a Stride Deckset crest.
    const hasStrideCrestInSetup =
      p.zoneOrder.crest.some((u) => {
        const d = state.registry[state.cards[u]!.defId];
        if (!d) return false;
        if (d.enablesStrideInStandard) return true;
        return (
          /perform\s*\[?stride\]?/i.test(d.verbatimText) ||
          /chronojet dragon|alter ego messiah|dragheart,\s*luard|shiranui\s*["']?oboro["']?|masked magician,\s*harri|night fog,\s*nightrose/i.test(d.name)
        );
      }) ||
      (cfg.rideDeckIds ?? []).some((id) => {
        const d = state.registry[id];
        if (!d) return false;
        return d.abilities.some((ab) =>
          ab.effects.some(
            (e) =>
              e.do === 'getCrest' &&
              /chronojet dragon|alter ego messiah|dragheart,\s*luard|shiranui\s*["']?oboro["']?|masked magician,\s*harri|night fog,\s*nightrose/i.test(e.crestName),
          ),
        );
      }) ||
      (cfg.gDeckIds ?? []).some((id) => Boolean(state.registry[id]?.enablesStrideInStandard)) ||
      (cfg.crestIds ?? []).some((id) => {
        const d = state.registry[id];
        if (!d) return false;
        return (
          Boolean(d.enablesStrideInStandard) ||
          /perform\s*\[?stride\]?/i.test(d.verbatimText) ||
          /chronojet dragon|alter ego messiah|dragheart,\s*luard|shiranui\s*["']?oboro["']?|masked magician,\s*harri|night fog,\s*nightrose/i.test(d.name)
        );
      });
    const allowGDeckInFormat =
      input.format === 'premium' ||
      input.format === 'premium-extreme' ||
      (input.format === 'standard' && hasStrideCrestInSetup);
    for (const defId of allowGDeckInFormat ? (cfg.gDeckIds ?? []) : []) {
      const c = makeCardInstance(state, defId, pid, 'gZone', { facing: 'faceDown' });
      p.zoneOrder.gZone.push(c.uid);
      totalCards += 1;
    }

    // Choose G0 first vanguard from ride deck if present, else main deck (8.2.1.2)
    let fvUid: string | undefined;
    if (p.zoneOrder.rideDeck.length > 0) {
      fvUid = p.zoneOrder.rideDeck.find((u) => {
        const d = state.registry[state.cards[u]!.defId];
        return d && d.mainType === 'unit' && d.grade === 0;
      });
    }
    if (!fvUid) {
      fvUid =
        (cfg.firstVanguardId
          ? p.zoneOrder.deck.find((u) => {
              const d = state.registry[state.cards[u]!.defId];
              return state.cards[u]!.defId === cfg.firstVanguardId && d && d.mainType === 'unit';
            })
          : undefined) ??
        p.zoneOrder.deck.find((u) => {
          const d = state.registry[state.cards[u]!.defId];
          return d && d.grade === 0 && !d.triggerIcon && d.mainType === 'unit';
        }) ??
        p.zoneOrder.deck.find((u) => {
          const d = state.registry[state.cards[u]!.defId];
          return d && d.mainType === 'unit' && d.grade === 0;
        });
    }

    if (fvUid) {
      moveCard(state, fvUid, 'vanguardCircle', pid, 'setup_first_vanguard', {
        toCircleId: 'VC',
        facing: 'faceDown',
        ruleId: '8.2.1.2',
      });
    }

    // Shuffle main deck (8.2.1.3) & draw 5 initial hand (8.2.1.8)
    shuffleInPlace(state, p.zoneOrder.deck);
    for (let i = 0; i < 5; i++) {
      const top = p.zoneOrder.deck[0];
      if (!top) break;
      moveCard(state, top, 'hand', pid, 'setup_initial_hand', { ruleId: '8.2.1.8' });
    }
    // Clear setup CARD_MOVED events / standby noise before game begins
    state.standbyAutos = [];
  }

  state.initialTotalCardCount = totalCards;
  emitEvent(
    state,
    'GAME_SETUP',
    state.goingFirstPlayer,
    `Match initialized (${input.format}). ${state.goingFirstPlayer} goes first.`,
    { ruleId: '8.2.1' },
  );

  // Prompt going-first player for Mulligan (8.2.1.8)
  promptMulligan(state, state.goingFirstPlayer);
  assertInvariants(state);
  return state;
}

function promptMulligan(state: GameState, player: PlayerId): void {
  const hand = state.players[player].zoneOrder.hand;
  state.pendingDecision = {
    id: nextUid(state, 'dec'),
    player,
    kind: 'mulligan',
    title: 'Mulligan: Choose any number of cards to return to bottom of deck and redraw',
    ruleId: '8.2.1.8',
    minChoices: 0,
    maxChoices: hand.length,
    options: hand.map((uid) => {
      const def = state.registry[state.cards[uid]!.defId]!;
      return { id: uid, label: `${def.name} (G${def.grade})`, cardUid: uid };
    }),
    continuation: { kind: 'mulligan', player },
  };
}

function startTurn(state: GameState, isResume = false): void {
  const pid = state.turnPlayer;
  const p = state.players[pid];
  if (!isResume) {
    // CR 11.8.2.1.1: Order limit (1 per turn) resets for BOTH players each turn so the
    // defending player can still play a Blitz Order after playing a Normal Order on their turn.
    state.players.p0.ordersPlayedThisTurn = 0;
    state.players.p1.ordersPlayedThisTurn = 0;
    p.calledToFieldOrGCThisTurn = 0;
    p.calledFromSoulThisTurn = 0;
    p.calledFromSoulDuringBattlePhase = 0;
    p.putIntoSoulNonRideThisTurn = 0;
    p.putIntoSoulDuringEndPhase = 0;
    p.personaRodeThisTurn = false;
    p.cannotRideThisTurn = false;
    p.cannotPersonaRideThisTurn = false;
    p.legionedThisTurn = false;
    p.normalRodeThisTurn = false;
    p.strodeThisTurn = false;
    p.dominatedAttackedThisTurn = false;
    p.dominatedCountThisTurn = 0;
    p.dominatedHitsThisTurn = 0;
    p.dominatedAttackerUidsThisTurn = [];
    p.attacksThisTurn = 0;
    p.retiredByEffectThisTurn = 0;
    p.boundThisTurn = 0;
    p.lockedThisTurn = 0;
    p.discardedThisTurn = 0;
    p.drawnThisTurn = 0;
    p.counterBlastedThisTurn = 0;
    p.soulBlastedThisTurn = 0;
    p.triggersRevealedThisTurn = 0;
    state.battle.battleNumberThisTurn = 0;
    state.standAutosQueued = false;
    state.drawAutosQueued = false;
    state.endAutosQueued = false;
    state.standbyBatchTotal = 0;
    state.standbyBatchResolved = 0;
    // Defensive cleanup: never allow turn/battle modifiers from the previous turn to persist
    state.modifiers = state.modifiers.filter((m) => m.duration !== 'turn' && m.duration !== 'battle');

    const vgUid = getPrimaryVanguardUid(state, pid);
    state.vgAtTurnStartGrade = vgUid ? getComputedCardInfo(state, vgUid).grade : 0;

    // Clean up cards' per-turn ability usage counters
    for (const c of Object.values(state.cards)) {
      c.abilityUsesThisTurn = {};
    }

    state.phase = 'stand';
    state.battleStep = 'none';
    emitEvent(state, 'PHASE_CHANGED', pid, `Turn ${state.turnNumber} (${pid}) — Stand Phase`, {
      ruleId: '9.2',
    });
  }
  if (!state.standAutosQueued) {
    state.standAutosQueued = true;
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'stand', whoseTurn: 'self' });
  }
  settle(state);
  if (state.winner || state.pendingDecision) return;

  // 9.2.3 Stand all cards in field and order zone (except locked / restricted)
  for (const circle of Object.values(p.circles)) {
    for (const u of circle.unitUids) {
      const card = state.cards[u];
      if (!card || card.isLocked) continue;
      if (getComputedCardInfo(state, u).restrictions.has('cannotStandInStandPhase')) continue;
      card.orientation = 'stand';
    }
  }
  for (const u of p.zoneOrder.orderZone) {
    const card = state.cards[u];
    if (card) card.orientation = 'stand';
  }
  settle(state);
  if (state.winner || state.pendingDecision) return;

  advanceToDrawPhase(state);
}

function advanceToDrawPhase(state: GameState, isResume = false): void {
  const pid = state.turnPlayer;
  state.phase = 'draw';
  if (!isResume) {
    emitEvent(state, 'PHASE_CHANGED', pid, `Turn ${state.turnNumber} (${pid}) — Draw Phase`, {
      ruleId: '9.4',
    });
  }
  if (!state.drawAutosQueued) {
    state.drawAutosQueued = true;
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'draw', whoseTurn: 'self' });
  }
  settle(state);
  if (state.winner || state.pendingDecision) return;

  // 9.4.2 Turn player draws 1 card (prompt glowing Deck click when interactive!)
  const top = state.players[pid].zoneOrder.deck[0];
  if (top) {
    if (state.interactivePrompts) {
      state.pendingDecision = {
        id: nextUid(state, 'dec'),
        player: pid,
        kind: 'clickDeck',
        title: `Turn ${state.turnNumber} Draw Phase: Click your glowing Deck to draw 1 card!`,
        ruleId: '9.4.2',
        minChoices: 1,
        maxChoices: 1,
        options: [{ id: 'click_deck', label: 'Click Deck (Normal Draw)' }],
        continuation: {
          kind: 'clickDeck',
          owner: pid,
          deckAction: 'normalDraw',
        },
      };
      return;
    }
    moveCard(state, top, 'hand', pid, 'normal_draw', { ruleId: '9.4.2' });
  }
  settle(state);
  if (state.winner || state.pendingDecision) return;

  advanceToGAssistOrRide(state);
}

function canOfferGAssist(state: GameState, pid: PlayerId): boolean {
  // Standard (D-Format) uses the Ride Deck and NEVER allows G Assist (CR 9.5 / Fighter's Rules)
  if (state.format === 'standard') return false;
  const p = state.players[pid];
  if (p.hasRideDeck || p.zoneOrder.deck.length === 0) return false;
  const vgUid = getPrimaryVanguardUid(state, pid);
  const vgGrade = vgUid ? (state.registry[state.cards[vgUid]!.defId]?.grade ?? 0) : 0;
  if (vgGrade >= 3) return false;
  const hasNextGradeInHand = p.zoneOrder.hand.some((u) => {
    const d = state.registry[state.cards[u]!.defId];
    return d && d.mainType === 'unit' && d.grade === vgGrade + 1;
  });
  return !hasNextGradeInHand;
}

function advanceToGAssistOrRide(state: GameState): void {
  const pid = state.turnPlayer;
  if (canOfferGAssist(state, pid)) {
    state.phase = 'gAssist';
    emitEvent(state, 'PHASE_CHANGED', pid, `G Assist Step available for ${pid}.`, { ruleId: '9.5' });
    return;
  }
  advanceToRideStep(state);
}

function advanceToRideStep(state: GameState): void {
  const pid = state.turnPlayer;
  const p = state.players[pid];
  state.phase = 'ride';
  emitEvent(state, 'PHASE_CHANGED', pid, `Turn ${state.turnNumber} (${pid}) — Ride Step`, {
    ruleId: '9.7',
  });
  // Fighter's Rules / DZ Energy Generator: Energy-Charge 3 at start of Ride Phase (going second Turn 1 / Turn 2+)
  if (p.energyLimit > 0 && state.turnNumber >= 2) {
    const before = p.energy;
    p.energy = Math.min(p.energyLimit, p.energy + 3);
    if (p.energy > before) {
      emitEvent(
        state,
        'ENERGY_CHARGE',
        pid,
        `Energy Generator: ${pid} Energy Charged ${p.energy - before} (${p.energy}/${p.energyLimit}).`,
        { ruleId: '7.48' },
      );
    }
  }
  queueAutoTriggers(state, { event: 'PHASE_START', phase: 'ride', whoseTurn: 'self' });
  settle(state);
}

function getEffectiveStrideGrade(state: GameState, uid: string): number {
  const base = getComputedCardInfo(state, uid).grade;
  const c = state.cards[uid];
  const d = c ? state.registry[c.defId] : undefined;
  if (d && (d.name.includes('Katarigitsune') || /discarded as a grade 3/i.test(d.verbatimText))) {
    return Math.max(base, 3);
  }
  return base;
}

function getStrideDiscardRequirement(
  def: CardDefinition,
): { filter: CardFilter; count: number } | null {
  if (def.strideSkill?.requiredDiscardFilter) {
    return {
      filter: def.strideSkill.requiredDiscardFilter,
      count: def.strideSkill.requiredDiscardCount ?? 1,
    };
  }
  const m = def.verbatimText.match(
    /choose a grade (\d+) card with "([^"]+)" in its card name from your hand,\s*and discard it/i,
  );
  if (m) {
    return {
      filter: { gradeExact: Number(m[1]), nameContains: m[2]! },
      count: 1,
    };
  }
  return null;
}

function getLegalStrideDiscardSetsForGUnit(
  state: GameState,
  pid: PlayerId,
  gUid: string,
): string[][] {
  const p = state.players[pid];
  const gCard = state.cards[gUid];
  const gDef = gCard ? state.registry[gCard.defId] : undefined;
  if (!gCard || !gDef) return [];

  const req = getStrideDiscardRequirement(gDef);
  const results: string[][] = [];
  if (req) {
    // Specific card-name / grade Stride cost (e.g. Mukuro: discard 1 G3 "Demon Stealth Dragon, Shiranui")
    const matching = p.zoneOrder.hand.filter((u) => {
      const c = state.cards[u];
      return c && cardMatchesFilter(state, c, req.filter, gCard);
    });
    if (req.count === 1) {
      for (const u of matching) results.push([u]);
    } else if (matching.length >= req.count) {
      results.push(matching.slice(0, req.count));
    }
    return results;
  }

  const minSum = gDef.strideSkill?.minGradeSum ?? 3;
  // Single card G3+ discard (incl. Stride-fodder like Katarigitsune) or up to 2 cards totaling >= minSum
  for (const h1 of p.zoneOrder.hand) {
    if (getEffectiveStrideGrade(state, h1) >= minSum) {
      results.push([h1]);
    }
  }
  if (p.zoneOrder.hand.length >= 2) {
    for (let i = 0; i < p.zoneOrder.hand.length; i++) {
      for (let j = i + 1; j < p.zoneOrder.hand.length; j++) {
        const h1 = p.zoneOrder.hand[i]!;
        const h2 = p.zoneOrder.hand[j]!;
        if (getEffectiveStrideGrade(state, h1) + getEffectiveStrideGrade(state, h2) >= minSum) {
          results.push([h1, h2]);
        }
      }
    }
  }
  return results;
}

function getStrideReplacementCandidates(
  state: GameState,
  pid: PlayerId,
  gDef: CardDefinition,
): Array<{ uid: string; counterChargeUpTo: number }> {
  if (getStrideDiscardRequirement(gDef) !== null) return [];
  const vgUid = getPrimaryVanguardUid(state, pid);
  if (!vgUid) return [];
  if (getComputedCardInfo(state, vgUid).clans.filter(Boolean).length === 0) return [];
  const p = state.players[pid];
  const out: Array<{ uid: string; counterChargeUpTo: number }> = [];
  for (const z of ['hand', 'drop'] as const) {
    for (const u of p.zoneOrder[z]) {
      const c = state.cards[u];
      const d = c ? state.registry[c.defId] : undefined;
      if (!c || !d || d.status !== 'verified') continue;
      for (const ab of d.abilities) {
        if (ab.type !== 'cont') continue;
        if (!ab.activeZones.some((az) => az === z || az === 'ALL')) continue;
        const rep = ab.effects.find((e) => e.do === 'replaceStrideCost');
        if (rep && rep.do === 'replaceStrideCost') {
          out.push({ uid: u, counterChargeUpTo: rep.counterChargeUpTo });
          break;
        }
      }
    }
  }
  return out;
}

function isStrideEligible(state: GameState, pid: PlayerId): boolean {
  const p = state.players[pid];
  const oppPid: PlayerId = pid === 'p0' ? 'p1' : 'p0';
  const myVg = getPrimaryVanguardUid(state, pid);
  const oppVg = getPrimaryVanguardUid(state, oppPid);
  const myG = myVg ? getComputedCardInfo(state, myVg).grade : 0;
  const oppG = oppVg ? getComputedCardInfo(state, oppVg).grade : 0;

  const hasStrideCrest = p.zoneOrder.crest.some((u) => {
    const d = state.registry[state.cards[u]!.defId];
    if (!d) return false;
    if (d.enablesStrideInStandard) return true;
    return (
      /perform\s*\[?stride\]?/i.test(d.verbatimText) ||
      /chronojet dragon|alter ego messiah|dragheart,\s*luard|shiranui\s*["']?oboro["']?|masked magician,\s*harri|night fog,\s*nightrose/i.test(d.name)
    );
  });

  if (state.format === 'v-premium') return false;
  if (state.format === 'standard' && !hasStrideCrest) return false;

  // CR 10.1.1 / 14.12.2.1: Normal Stride is only possible when both vanguards are G3+,
  // or the turn player began their turn with a G3+ vanguard.
  if (!((myG >= 3 && oppG >= 3) || state.vgAtTurnStartGrade >= 3)) {
    return false;
  }

  const faceDownStrides = p.zoneOrder.gZone.filter((u) => {
    const c = state.cards[u];
    const d = c ? state.registry[c.defId] : undefined;
    return c && c.facing === 'faceDown' && d && !d.gGuardianCost;
  });
  if (faceDownStrides.length === 0) return false;

  return faceDownStrides.some((gUid) => {
    const gDef = state.registry[state.cards[gUid]!.defId]!;
    return (
      getLegalStrideDiscardSetsForGUnit(state, pid, gUid).length > 0 ||
      getStrideReplacementCandidates(state, pid, gDef).length > 0
    );
  });
}

function advanceToStrideOrMain(state: GameState): void {
  const pid = state.turnPlayer;
  if (isStrideEligible(state, pid)) {
    state.phase = 'stride';
    emitEvent(state, 'PHASE_CHANGED', pid, `Turn ${state.turnNumber} (${pid}) — Stride Step`, {
      ruleId: '9.8',
    });
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'stride', whoseTurn: 'self' });
    settle(state);
    return;
  }
  advanceToMainPhase(state);
}

function advanceToMainPhase(state: GameState): void {
  const pid = state.turnPlayer;
  state.phase = 'main';
  emitEvent(state, 'PHASE_CHANGED', pid, `Turn ${state.turnNumber} (${pid}) — Main Phase`, {
    ruleId: '9.9',
  });
  queueAutoTriggers(state, { event: 'PHASE_START', phase: 'main', whoseTurn: 'self' });
  settle(state);
}

function getStandingAttackers(state: GameState, pid: PlayerId): string[] {
  const p = state.players[pid];
  const oppPid: PlayerId = pid === 'p0' ? 'p1' : 'p0';
  const oppTargets = getAttackableTargets(state, oppPid);
  if (oppTargets.length === 0) return [];

  const attackers: string[] = [];
  for (const circle of Object.values(p.circles)) {
    if (circle.row !== 'front') continue;
    for (const u of circle.unitUids) {
      const c = state.cards[u];
      if (!c || c.isHeart || c.isOriginalDress || c.isLocked || c.legionRole === 'mate') continue;
      if (c.orientation !== 'stand') continue;
      const info = getComputedCardInfo(state, u);
      const def = state.registry[c.defId];
      const hasRestraint = info.activeAbilities.some((a) => a.keywords?.includes('restraint'));
      if (hasRestraint || info.restrictions.has('cannotAttack')) continue;
      // @rule 14.9 Lord restriction
      const hasLord = info.activeAbilities.some((a) => a.keywords?.includes('lord'));
      if (hasLord && def?.clan) {
        const hasOtherClan = Object.values(p.circles)
          .flatMap((ci) => ci.unitUids)
          .some((otherUid) => {
            if (otherUid === u) return false;
            const oc = state.cards[otherUid];
            if (!oc || oc.isHeart || oc.isLocked) return false;
            const oInfo = getComputedCardInfo(state, otherUid);
            return oInfo.clans.length > 0 && !oInfo.clans.includes(def.clan!) && !oInfo.clans.includes('Cray Elemental');
          });
        if (hasOtherClan) continue;
      }
      attackers.push(u);
    }
  }
  return attackers;
}

function getAttackableTargets(state: GameState, defenderPid: PlayerId): string[] {
  const p = state.players[defenderPid];
  const targets: string[] = [];
  for (const circle of Object.values(p.circles)) {
    if (circle.row !== 'front') continue;
    for (const u of circle.unitUids) {
      const c = state.cards[u];
      if (!c || c.isHeart || c.isOriginalDress || c.isLocked || c.legionRole === 'mate') continue;
      targets.push(u);
    }
  }
  return targets;
}

function advanceToBattleOrEnd(state: GameState): void {
  const pid = state.turnPlayer;
  state.phase = 'battle';
  state.battleStep = 'start';

  // @rule 10.3.2: Going first player cannot attack on Turn 1
  if (state.turnNumber === 1 && pid === state.goingFirstPlayer) {
    emitEvent(state, 'PHASE_CHANGED', pid, `Turn 1 first-player attack restricted (CR 10.3.2) — advancing to End Phase.`, {
      ruleId: '10.3.2',
    });
    advanceToEndPhase(state);
    return;
  }

  emitEvent(state, 'PHASE_CHANGED', pid, `Turn ${state.turnNumber} (${pid}) — Battle Start Step`, {
    ruleId: '10.3',
  });
  if (state.battle.battleNumberThisTurn === 0) {
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'start', whoseTurn: 'self' });
    settle(state);
    if (state.winner || state.pendingDecision) return;
  }

  if (getStandingAttackers(state, pid).length === 0) {
    advanceToEndPhase(state);
  }
}

export function continueDriveStep(state: GameState, deckClicked = false): void {
  const atkUid = state.battle.driveUnitUid;
  if (!atkUid || !state.cards[atkUid]) {
    advanceToDamageStep(state);
    return;
  }
  const driver = state.cards[atkUid]!;
  // CR 7.39.7: For a dominated opponent Vanguard, the dominating player performs the Drive Checks!
  const driverOwner = driver.dominatingPlayer ?? driver.controller;
  const p = state.players[driverOwner];
  let clickedThisCall = deckClicked;

  while (state.battle.driveChecksRemaining > 0 && state.winner === null) {
    // @rule 10.6.1.2.6: If a card from a prior drive check is still in trigger zone after target selection, add to hand
    if (p.zoneOrder.trigger.length > 0) {
      for (const tzUid of [...p.zoneOrder.trigger]) {
        moveCard(state, tzUid, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
      }
      settle(state);
      if (state.winner || state.pendingDecision) return;
    }

    const top = p.zoneOrder.deck[0];
    if (!top) {
      settle(state);
      return;
    }
    if (state.interactivePrompts && !clickedThisCall) {
      const checkNum = state.battle.driveChecksResolved + 1;
      state.pendingDecision = {
        id: nextUid(state, 'dec'),
        player: driverOwner,
        kind: 'clickDeck',
        title: `Drive Check #${checkNum} (${state.battle.driveChecksRemaining} left): Click your glowing Deck to check the top card!`,
        ruleId: '10.6.1.2.3',
        minChoices: 1,
        maxChoices: 1,
        options: [{ id: 'click_deck', label: `Click Deck (Drive Check #${checkNum})` }],
        continuation: {
          kind: 'clickDeck',
          owner: driverOwner,
          deckAction: 'driveCheck',
        },
      };
      return;
    }
    clickedThisCall = false;

    moveCard(state, top, 'trigger', driverOwner, 'drive_check', { position: 'top', ruleId: '10.6.1.2.3' });
    const topDef = state.registry[state.cards[top]!.defId]!;
    state.battle.driveChecksRemaining -= 1;
    state.battle.driveChecksResolved += 1;

    pushPublicReveal(state, {
      id: nextUid(state, 'rev'),
      owner: driverOwner,
      kind: 'drive',
      defId: topDef.id,
      cardName: topDef.name,
      triggerIcon: topDef.triggerIcon,
      checkNumber: state.battle.driveChecksResolved,
    });

    emitEvent(state, 'DRIVE_CHECK', driverOwner, `Drive check #${state.battle.driveChecksResolved}: ${topDef.name}${topDef.triggerIcon ? ` [${topDef.triggerIcon.toUpperCase()}]` : ''}.`, {
      ruleId: '10.6.1.2.3',
      causeCardUid: top,
      causeCardName: topDef.name,
    });

    if (topDef.triggerIcon) {
      queueAutoTriggers(state, {
        event: 'DRIVE_TRIGGER_REVEALED',
        subjectCardUid: top,
        controller: driverOwner,
        triggerType: topDef.triggerIcon,
      });
      const paused = resolveTriggerZoneCard(state, driverOwner, top, undefined, undefined, { phaseContext: 'drive' });
      if (paused) return;
    }

    // Move remaining trigger zone card to hand
    if (p.zoneOrder.trigger.includes(top)) {
      moveCard(state, top, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
    }
    settle(state);
    if (state.winner || state.pendingDecision) return;
  }

  // Final cleanup if any card still sitting in trigger zone after pause resume
  if (p.zoneOrder.trigger.length > 0) {
    for (const tzUid of [...p.zoneOrder.trigger]) {
      moveCard(state, tzUid, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
    }
    settle(state);
    if (state.winner || state.pendingDecision) return;
  }

  advanceToDamageStep(state);
}

function advanceToDamageStep(state: GameState, isResume = false): void {
  state.battleStep = 'damage';
  state.battle.damageResolvedThisBattle = false;
  const atkUid = state.battle.attackingUnitUid;
  const atkCard = atkUid ? state.cards[atkUid] : undefined;
  if (!atkUid || !atkCard) {
    finishDamageAndClose(state);
    return;
  }

  if (!isResume) {
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'damage', whoseTurn: 'self' });
  }
  settle(state);
  if (state.winner || state.pendingDecision) return;

  state.battle.damageResolvedThisBattle = true;
  const atkInfo = getComputedCardInfo(state, atkUid);
  state.battle.attackHitUids = [];
  state.battle.attackDidNotHit = true;

  for (const targetUid of state.battle.attackedUnitUids) {
    const targetCard = state.cards[targetUid];
    if (!targetCard || targetCard.zone === 'drop') continue;
    const defInfo = getComputedCardInfo(state, targetUid);

    if (defInfo.cannotBeHit) {
      emitEvent(state, 'ATTACK_GUARDED_PERFECT', targetCard.controller, `${defInfo.names[0] ?? targetUid} cannot be hit (Sentinel)!`, {
        ruleId: '15.3.3',
        causeCardUid: targetUid,
      });
      continue;
    }

    // @rule 10.7.1.2: Power comparison
    if (atkInfo.power >= defInfo.power) {
      state.battle.attackHitUids.push(targetUid);
      state.battle.attackDidNotHit = false;
      emitEvent(
        state,
        'ATTACK_HIT',
        atkCard.controller,
        targetCard.zone === 'vanguardCircle'
          ? `Attack hit for ${atkInfo.critical} damage! (${atkInfo.power} vs ${defInfo.power})`
          : `Attack hit rear-guard! (${atkInfo.power} vs ${defInfo.power})`,
        {
          ruleId: '10.7.1.2',
          causeCardUid: atkUid,
          causeCardName: atkInfo.names[0],
          payload: {
            targetUid,
            atkPower: atkInfo.power,
            defPower: defInfo.power,
            critical: atkInfo.critical,
          },
        },
      );
      if (targetCard.zone === 'vanguardCircle' && atkInfo.critical > 0) {
        state.players[targetCard.controller].vanguardDamage += atkInfo.critical;
      }
    } else {
      emitEvent(
        state,
        'ATTACK_BLOCKED',
        targetCard.controller,
        `Attack guarded! (${atkInfo.power} < ${defInfo.power})`,
        {
          ruleId: '10.7.1.2',
          causeCardUid: targetUid,
          payload: { targetUid, atkPower: atkInfo.power, defPower: defInfo.power },
        },
      );
    }
  }

  // Settle damage application & checks (13.6, 13.7)
  settle(state);
  if (state.winner || state.pendingDecision) return;

  finishDamageAndClose(state);
}

export function finishDamageAndClose(state: GameState, resumeFrom?: 'postHit' | 'postRetire' | 'close'): void {
  const stage = resumeFrom ?? state.battle.closeStage;
  const atkUid = state.battle.attackingUnitUid;
  const atkCard = atkUid ? state.cards[atkUid] : undefined;

  // 10.7.1.6-7 Fire hit / did-not-hit events
  if (stage === 'none') {
    state.battle.closeStage = 'postHit';
    if (atkUid && atkCard) {
      if (!state.battle.attackDidNotHit) {
        const hitTarget = state.battle.attackHitUids[0];
        const hitKind = hitTarget && state.cards[hitTarget]?.zone === 'vanguardCircle' ? 'vanguard' : 'rearGuard';
        const isDomHit = Boolean(atkCard.isDominated && atkCard.dominatingPlayer);
        if (isDomHit && atkCard.dominatingPlayer) {
          state.players[atkCard.dominatingPlayer].dominatedHitsThisTurn =
            (state.players[atkCard.dominatingPlayer].dominatedHitsThisTurn ?? 0) + 1;
        }
        queueAutoTriggers(state, {
          event: 'WHEN_ATTACK_HITS',
          subjectCardUid: atkUid,
          controller: isDomHit && atkCard.dominatingPlayer ? atkCard.dominatingPlayer : atkCard.controller,
          attackTargetKind: hitKind,
          subjectDominated: isDomHit,
        });
      } else {
        const firstTarget = state.battle.attackedUnitUids[0];
        const tgtKind = firstTarget && state.cards[firstTarget]?.zone === 'vanguardCircle' ? 'vanguard' : 'rearGuard';
        queueAutoTriggers(state, {
          event: 'WHEN_ATTACK_DID_NOT_HIT',
          subjectCardUid: atkUid,
          controller: atkCard.controller,
          attackTargetKind: tgtKind,
        });
      }
      settle(state);
      if (state.winner || state.pendingDecision) return;
    }
  }

  // 10.7.1.10 Retire G guardians (4.4.2 puts them face up in G zone), guardians, and hit RGs
  if (stage === 'none' || stage === 'postHit') {
    state.battle.closeStage = 'postRetire';
    const defPid: PlayerId = state.turnPlayer === 'p0' ? 'p1' : 'p0';
    const gc = state.players[defPid].circles['GC'];
    if (gc) {
      for (const gUid of [...gc.unitUids]) {
        moveCard(state, gUid, 'drop', defPid, 'retire_guardian', { ruleId: '10.7.1.10' });
      }
    }
    for (const hitUid of state.battle.attackHitUids) {
      const hc = state.cards[hitUid];
      if (hc && hc.zone === 'rearGuardCircle') {
        moveCard(state, hitUid, 'drop', hc.owner, 'hit_rear_guard_retire', { ruleId: '10.7.1.10' });
      }
    }
    settle(state);
    if (state.winner || state.pendingDecision) return;
  }

  // 10.8 Close Step
  if (stage !== 'close') {
    state.battleStep = 'close';
    state.battle.closeStage = 'close';
    if (atkUid && atkCard) {
      queueAutoTriggers(state, {
        event: 'WHEN_END_OF_BATTLE',
        subjectCardUid: atkUid,
        controller: atkCard.dominatingPlayer ?? atkCard.controller,
        subjectDominated: Boolean(atkCard.isDominated),
      });
    }
    const boostUid = state.battle.boostingUnitUid;
    const boostCard = boostUid ? state.cards[boostUid] : undefined;
    if (boostUid && boostCard) {
      queueAutoTriggers(state, {
        event: 'WHEN_END_OF_BATTLE',
        subjectCardUid: boostUid,
        controller: boostCard.controller,
      });
    }
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'close', whoseTurn: 'self' });
  }
  settle(state);
  if (state.winner || state.pendingDecision) return;

  // Clear battle modifiers & battle context (preserving dominated metadata for follow-up/return)
  const domReturnPhase = state.battle.dominatedReturnPhase ?? null;
  const domRetireUid = state.battle.dominatedRetireUid ?? null;
  const domFollowUp = state.battle.dominatedFollowUp ?? 'none';
  const prevAtkCard = state.battle.attackingUnitUid ? state.cards[state.battle.attackingUnitUid] : undefined;
  const dominatingPid = prevAtkCard?.dominatingPlayer ?? state.turnPlayer;

  state.modifiers = state.modifiers.filter((m) => m.duration !== 'battle');
  state.battle.attackingUnitUid = null;
  state.battle.attackedUnitUids = [];
  state.battle.boostingUnitUid = null;
  state.battle.driveUnitUid = null;
  state.battle.driveChecksRemaining = 0;
  state.battle.driveChecksResolved = 0;
  state.battle.attackHitUids = [];
  state.battle.attackDidNotHit = false;
  state.battle.damageResolvedThisBattle = false;
  state.battle.awaitingGuardStep = false;
  state.battle.closeStage = 'none';
  state.battle.dominatedReturnPhase = null;
  state.battle.dominatedRetireUid = null;
  state.battle.dominatedFollowUp = 'none';

  if (prevAtkCard && prevAtkCard.isDominated) {
    prevAtkCard.isDominated = false;
    prevAtkCard.dominatingPlayer = null;
  }
  if (domRetireUid) {
    const rc = state.cards[domRetireUid];
    if (rc && (rc.zone === 'rearGuardCircle' || rc.zone === 'vanguardCircle')) {
      moveCard(state, domRetireUid, 'drop', rc.owner, 'dominated_retire', { ruleId: '7.46' });
    }
  }
  if (domFollowUp === 'mukuroVanguard') {
    const oppPid: PlayerId = dominatingPid === 'p0' ? 'p1' : 'p0';
    const oppVgUid = getPrimaryVanguardUid(state, oppPid);
    const oppVg = oppVgUid ? state.cards[oppVgUid] : undefined;
    if (oppVgUid && oppVg) {
      oppVg.orientation = 'stand';
      oppVg.isDominated = true;
      oppVg.dominatingPlayer = dominatingPid;
      state.players[dominatingPid].dominatedCountThisTurn =
        (state.players[dominatingPid].dominatedCountThisTurn ?? 0) + 1;
      state.players[dominatingPid].totalDominatedThisGame =
        (state.players[dominatingPid].totalDominatedThisGame ?? 0) + 1;
      emitEvent(
        state,
        'UNIT_DOMINATED',
        dominatingPid,
        `${state.registry[oppVg.defId]?.name ?? oppVgUid} (Vanguard) was Dominated by ${dominatingPid}!`,
        {
          ruleId: '7.39',
          causeCardUid: oppVgUid,
          causeCardName: state.registry[oppVg.defId]?.name,
          payload: { targetUid: oppVgUid, dominatingPlayer: dominatingPid },
        },
      );
      queueAutoTriggers(state, {
        event: 'WHEN_DOMINATED',
        subjectCardUid: oppVgUid,
        controller: dominatingPid,
      });
      const domRes = requestDominatedAttack(state, dominatingPid, oppVgUid, 'rearGuard', {
        returnPhase: domReturnPhase ?? 'main',
        followUp: 'none',
      });
      if (domRes === 'paused') return;
      if (domRes === 'started') {
        settle(state);
        if (state.winner || state.pendingDecision) return;
        if (state.battle.awaitingGuardStep) {
          state.battle.awaitingGuardStep = false;
          state.battleStep = 'guard';
          queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'guard', whoseTurn: 'opponent' });
          settle(state);
        }
        return;
      }
    }
  }
  if (domReturnPhase) {
    if (domReturnPhase === 'stride' && state.players[state.turnPlayer].strodeThisTurn) {
      advanceToMainPhase(state);
    } else {
      state.phase = domReturnPhase;
      state.battleStep = 'none';
    }
    return;
  }

  // Return to Battle Start Step
  advanceToBattleOrEnd(state);
}

function advanceToEndPhase(state: GameState, isResume = false): void {
  const pid = state.turnPlayer;
  const p = state.players[pid];
  if (!isResume) {
    state.phase = 'end';
    state.battleStep = 'none';
    state.endAutosQueued = false;
    emitEvent(state, 'PHASE_CHANGED', pid, `Turn ${state.turnNumber} (${pid}) — End Phase (no cards drawn)`, {
      ruleId: '9.11',
    });

    // 9.11.1 Put non-heart G units on VC/RC face up to G zone
    for (const circle of Object.values(p.circles)) {
      for (const u of [...circle.unitUids]) {
        const c = state.cards[u];
        const d = c ? state.registry[c.defId] : undefined;
        if (!c || !d) continue;
        if (d.subType === 'G' && !c.isHeart) {
          const hearts = circle.unitUids.filter((hu) => state.cards[hu]?.isHeart && state.cards[hu]?.heartOfUid === u);
          for (const hu of hearts) {
            const hc = state.cards[hu]!;
            hc.isHeart = false;
            hc.heartOfUid = null;
            hc.orientation = c.orientation;
          }
          moveCard(state, u, 'gZone', pid, 'end_phase_g_return', {
            facing: 'faceUp',
            isStrideOrHeartTransition: true,
            ruleId: '9.11.1',
          });
          queueAutoTriggers(state, { event: 'WHEN_PUT_INTO_G_ZONE', subjectCardUid: u, controller: pid });
        }
      }
    }

    // 9.11.3 Unlock locked cards & un-delete deleted cards
    for (const circle of Object.values(p.circles)) {
      for (const u of circle.unitUids) {
        const c = state.cards[u];
        if (!c) continue;
        if (c.isLocked) {
          c.isLocked = false;
          c.facing = 'faceUp';
          c.orientation = 'stand';
          circle.type = circle.isStage ? 'Stage' : 'Rear-guard';
          queueAutoTriggers(state, { event: 'WHEN_UNLOCKED', subjectCardUid: u, controller: pid });
        }
        if (c.isDeleted) {
          c.isDeleted = false;
          c.facing = 'faceUp';
        }
      }
    }

    // Magia: return units called with magiaReturnToSoul to soul at beginning of End Phase (BEFORE PHASE_END triggers so Harri Crest counts them!)
    for (const circle of Object.values(p.circles)) {
      if (circle.type !== 'Rear-guard' && circle.type !== 'Stage') continue;
      for (const u of [...circle.unitUids]) {
        const c = state.cards[u];
        if (!c || !c.specialStates.includes('magiaToSoul')) continue;
        moveCard(state, u, 'soul', c.owner, 'magia_end_phase_return', {
          ruleId: '14.32',
          causeCardUid: u,
          causeCardName: state.registry[c.defId]?.name,
        });
      }
    }
  }

  if (!state.endAutosQueued) {
    state.endAutosQueued = true;
    queueAutoTriggers(state, { event: 'PHASE_END', phase: 'end', whoseTurn: 'self' });
  }
  settle(state);
  if (state.winner || state.pendingDecision) return;

  // 9.11.9 Clear "until end of turn" effects (and expire hollowed/timeLeaped/retireEndOfTurn cleanup on both fields)
  state.modifiers = state.modifiers.filter((m) => m.duration !== 'turn');
  for (const anyPid of ['p0', 'p1'] as const) {
    for (const circle of Object.values(state.players[anyPid].circles)) {
      for (const u of [...circle.unitUids]) {
        const c = state.cards[u];
        if (!c) continue;
        c.placedByAbilityOf = null;
        if (c.specialStates.includes('hollowed')) {
          moveCard(state, u, 'drop', anyPid, 'hollow_end_turn_retire', { ruleId: '14.35.1' });
        } else if (c.specialStates.includes('timeLeaped')) {
          moveCard(state, u, 'deck', c.owner, 'time_leap_return', { position: 'bottom', ruleId: '7.33.1.1' });
        } else if (c.specialStates.includes('retireEndOfTurn')) {
          moveCard(state, u, 'drop', c.owner, 'end_turn_retire', { ruleId: '7.18' });
        }
      }
    }
  }

  // @rule 18.2: Extra turns execute LIFO (CR 18.2.2, last added plays first)
  if (state.extraTurnQueue && state.extraTurnQueue.length > 0) {
    state.turnPlayer = state.extraTurnQueue.pop()!;
  } else {
    state.turnPlayer = pid === 'p0' ? 'p1' : 'p0';
  }
  state.turnNumber += 1;
  startTurn(state);
}

/**
 * Returns every legal GameAction for `player` in the current state.
 * Clients and Bots both strictly operate on this surface.
 * @rule 9.9 @rule 10.4 @rule 10.5 @rule 11.6.2
 */
export function getLegalActions(state: GameState, player: PlayerId): GameAction[] {
  if (state.winner !== null) return [];

  // Concession is always legal (1.2.4) — we expose it only outside pending decisions or alongside
  if (state.pendingDecision) {
    if (state.pendingDecision.player !== player) return [];
    const d = state.pendingDecision;
    // Provide canonical decision action combinations for UI & bots
    if (d.minChoices === 1 && d.maxChoices === 1) {
      return d.options.map((opt) => ({
        type: 'RESOLVE_DECISION',
        player,
        decisionId: d.id,
        selectedOptionIds: [opt.id],
      }));
    }
    // For multi-select (e.g. mulligan, upTo targets), return empty-selection + single-options for bots;
    // engine validates exact minChoices..maxChoices on any submitted selectedOptionIds!
    const actions: GameAction[] = [];
    if (d.minChoices === 0) {
      actions.push({
        type: 'RESOLVE_DECISION',
        player,
        decisionId: d.id,
        selectedOptionIds: [],
      });
    }
    if (d.maxChoices >= 1 && d.options.length > 0) {
      const sampleCount = Math.max(d.minChoices, Math.min(1, d.maxChoices));
      actions.push({
        type: 'RESOLVE_DECISION',
        player,
        decisionId: d.id,
        selectedOptionIds: d.options.slice(0, sampleCount).map((o) => o.id),
      });
    }
    return actions;
  }

  const actions: GameAction[] = [];
  const p = state.players[player];
  const oppPid: PlayerId = player === 'p0' ? 'p1' : 'p0';

  if (state.phase === 'gAssist' && state.turnPlayer === player) {
    actions.push({ type: 'G_ASSIST', player, perform: true });
    actions.push({ type: 'G_ASSIST', player, perform: false });
    return actions;
  }

  if (state.phase === 'ride' && state.turnPlayer === player) {
    // @rule 9.7: Strictly enforce once-per-turn Normal Ride limit (and effect restrictions like Primordial Heartblaze)
    if (!p.normalRodeThisTurn && !p.cannotRideThisTurn) {
      const vgUid = getPrimaryVanguardUid(state, player);
      const vgGrade = vgUid ? getComputedCardInfo(state, vgUid).grade : 0;

      const hasOboroCrest = p.zoneOrder.crest.some((cu) =>
        /shiranui\s*["']?oboro["']?/i.test(state.registry[state.cards[cu]?.defId ?? '']?.name ?? ''),
      );
      const hasHarriCrest = p.zoneOrder.crest.some((cu) =>
        /masked magician,\s*harri/i.test(state.registry[state.cards[cu]?.defId ?? '']?.name ?? ''),
      );
      const crestAllowsRide = (g: number, name: string) => {
        if (hasOboroCrest && g >= 3 && !name.toLowerCase().includes('demon stealth dragon, shiranui')) {
          return false;
        }
        if (hasHarriCrest && g >= 3 && !/\bharri\b/i.test(name)) {
          return false;
        }
        return true;
      };

      // Normal ride from hand (same grade or +1)
      for (const u of p.zoneOrder.hand) {
        const def = state.registry[state.cards[u]!.defId];
        const g = getComputedCardInfo(state, u).grade;
        if (def && def.mainType === 'unit' && (g === vgGrade || g === vgGrade + 1) && crestAllowsRide(g, def.name)) {
          actions.push({ type: 'RIDE', player, cardUid: u, fromZone: 'hand' });
        }
      }

      // Normal ride from ride deck (face-down grade + 1, discard 1 from hand)
      if (p.zoneOrder.hand.length > 0) {
        for (const u of p.zoneOrder.rideDeck) {
          const c = state.cards[u];
          const def = c ? state.registry[c.defId] : undefined;
          const g = c ? getComputedCardInfo(state, u).grade : -1;
          if (c && c.facing === 'faceDown' && def && def.mainType === 'unit' && g === vgGrade + 1 && crestAllowsRide(g, def.name)) {
            for (const dUid of p.zoneOrder.hand) {
              actions.push({ type: 'RIDE', player, cardUid: u, fromZone: 'rideDeck', discardUid: dUid });
            }
          }
        }
      }
    }

    actions.push({ type: 'PASS_STEP', player });
    return actions;
  }

  if (state.phase === 'stride' && state.turnPlayer === player) {
    const gCandidates = p.zoneOrder.gZone.filter((u) => {
      const c = state.cards[u];
      const d = c ? state.registry[c.defId] : undefined;
      return c && c.facing === 'faceDown' && d && !d.gGuardianCost;
    });
    for (const gUid of gCandidates) {
      const gDef = state.registry[state.cards[gUid]!.defId]!;
      for (const discardUids of getLegalStrideDiscardSetsForGUnit(state, player, gUid)) {
        actions.push({ type: 'STRIDE', player, gCardUid: gUid, discardUids });
      }
      for (const rep of getStrideReplacementCandidates(state, player, gDef)) {
        actions.push({ type: 'STRIDE', player, gCardUid: gUid, discardUids: [], replaceWithCardUid: rep.uid });
      }
    }
    actions.push({ type: 'PASS_STEP', player });
    return actions;
  }

  if (state.phase === 'main' && state.turnPlayer === player) {
    const vgUid = getPrimaryVanguardUid(state, player);
    const vgGrade = vgUid ? getComputedCardInfo(state, vgUid).grade : 0;

    // 9.9.2.1 Normal call unit <= VG grade to RC
    const rcs = Object.values(p.circles).filter((c) => c.type === 'Rear-guard' || c.type === 'Stage');
    for (const u of p.zoneOrder.hand) {
      const def = state.registry[state.cards[u]!.defId];
      if (!def || def.mainType !== 'unit' || def.specialType === 'protect') continue;
      if (getComputedCardInfo(state, u).grade <= vgGrade) {
        for (const rc of rcs) {
          if (rc.isAstralPlane) continue;
          actions.push({ type: 'CALL', player, cardUid: u, circleId: rc.id });
        }
      }
    }

    // 9.9.2.2 Switch front & back RC in same column (0, 2)
    for (const col of [0, 2]) {
      const front = Object.values(p.circles).find((c) => c.columnIndex === col && c.row === 'front');
      const back = Object.values(p.circles).find((c) => c.columnIndex === col && c.row === 'back');
      if (
        front &&
        back &&
        (front.type === 'Rear-guard' || front.type === 'Stage') &&
        (back.type === 'Rear-guard' || back.type === 'Stage') &&
        (front.unitUids.length > 0 || back.unitUids.length > 0)
      ) {
        actions.push({ type: 'SWITCH_COLUMN', player, columnIndex: col });
      }
    }

    // 9.9.2.3 Play non-blitz Order (from hand, or from soul/drop when an order ability allows it)
    if (p.ordersPlayedThisTurn < p.orderLimit) {
      for (const zone of ['hand', 'soul', 'drop'] as const) {
        for (const u of p.zoneOrder[zone]) {
          const c = state.cards[u];
          const def = c ? state.registry[c.defId] : undefined;
          if (!c || !def || def.mainType !== 'order' || def.subType === 'blitz') continue;
          if (canPlayOrderCard(state, c, def, zone, vgGrade)) {
            actions.push({ type: 'PLAY_ORDER', player, cardUid: u });
          }
        }
      }
    }

    // 9.9.2.4 Active ACT abilities on verified cards
    const actPools = [
      ...Object.values(p.circles).flatMap((c) => c.unitUids),
      ...p.zoneOrder.orderZone,
      ...p.zoneOrder.crest,
      ...p.zoneOrder.drop,
      ...p.zoneOrder.hand,
    ];
    for (const u of actPools) {
      const c = state.cards[u];
      const def = c ? state.registry[c.defId] : undefined;
      if (!c || !def || c.isLocked || c.isDeleted || c.isHeart || def.status !== 'verified') continue;
      for (const ab of def.abilities) {
        if (ab.type !== 'act') continue;
        if (!ab.activeZones.some((z) => matchesZoneScope(c, z))) continue;
        if (!isAbilityKeywordsSatisfied(state, c, ab)) continue;
        if (!isAbilityUsageAvailable(state, c, ab)) continue;
        if (!ab.conditions.every((cond) => evaluateCondition(state, c, cond))) continue;
        if (!canPayAllCosts(state, c, ab.costs)) continue;
        actions.push({ type: 'ACTIVATE_ABILITY', player, cardUid: u, abilityId: ab.id });
      }
    }

    actions.push({ type: 'PASS_STEP', player });
    return actions;
  }

  if (state.phase === 'battle') {
    if (state.battleStep === 'start' && state.turnPlayer === player) {
      if (getStandingAttackers(state, player).length > 0) {
        actions.push({ type: 'CHOOSE_TO_ATTACK', player, shouldAttack: true });
      }
      actions.push({ type: 'CHOOSE_TO_ATTACK', player, shouldAttack: false });
      return actions;
    }

    if (state.battleStep === 'attack' && state.turnPlayer === player) {
      const attackers = getStandingAttackers(state, player);
      const targets = getAttackableTargets(state, oppPid);
      for (const atkUid of attackers) {
        const atkCircle = state.players[player].circles[state.cards[atkUid]!.circleId!];
        const backCircle = atkCircle
          ? Object.values(p.circles).find(
              (c) => c.row === 'back' && c.columnIndex === atkCircle.columnIndex,
            )
          : undefined;
        const boosterUid = backCircle?.unitUids.find((u) => {
          const bc = state.cards[u];
          const bd = bc ? state.registry[bc.defId] : undefined;
          const bInfo = bc ? getComputedCardInfo(state, u) : undefined;
          return (
            bc &&
            !bc.isLocked &&
            bc.orientation === 'stand' &&
            (bd?.skillIcon === 'boost' || Boolean(bInfo?.grantedSkills?.includes('boost'))) &&
            !bInfo?.restrictions.has('cannotBoost')
          );
        });

        for (const tgtUid of targets) {
          actions.push({ type: 'DECLARE_ATTACK', player, attackerUid: atkUid, targetUid: tgtUid });
          if (boosterUid) {
            actions.push({
              type: 'DECLARE_ATTACK',
              player,
              attackerUid: atkUid,
              targetUid: tgtUid,
              boosterUid,
            });
          }
        }
      }
      actions.push({ type: 'PASS_STEP', player });
      return actions;
    }

    if (state.battleStep === 'guard' && state.turnPlayer !== player) {
      const vgUid = getPrimaryVanguardUid(state, player);
      const vgGrade = vgUid ? getComputedCardInfo(state, vgUid).grade : 0;
      const oppVgUid = getPrimaryVanguardUid(state, oppPid);
      const oppVgGrade = oppVgUid ? getComputedCardInfo(state, oppVgUid).grade : 0;

      const atkUidForGuard = state.battle.attackingUnitUid;
      const atkRestrictions = atkUidForGuard ? getComputedCardInfo(state, atkUidForGuard).restrictions : new Set<string>();
      const atkCannotSentinel = atkRestrictions.has('cannotCallSentinelToGC');
      const atkCannotG1Plus = atkRestrictions.has('cannotCallGrade1OrGreaterToGC');

      // 10.5.1.2.2 Call guardian from hand
      for (const u of p.zoneOrder.hand) {
        const def = state.registry[state.cards[u]!.defId];
        if (!def) continue;
        if (atkCannotSentinel && def.isSentinel) continue;
        if (atkCannotG1Plus && getComputedCardInfo(state, u).grade >= 1) continue;
        if (def.mainType === 'unit' && (def.shield !== null || def.isSentinel || def.specialType === 'protect')) {
          actions.push({
            type: 'GUARD_CALL',
            player,
            cardUid: u,
            guardTargetUid: state.battle.attackedUnitUids[0],
          });
        }
      }

      // 10.5.1.2.3 G Guardian
      const faceUpGGuards = p.zoneOrder.gZone.filter((u) => {
        const c = state.cards[u];
        const d = c ? state.registry[c.defId] : undefined;
        return c && c.facing === 'faceUp' && d?.gGuardianCost;
      }).length;
      if (vgGrade >= 3 && oppVgGrade >= 3 && faceUpGGuards <= 3) {
        const healUid = p.zoneOrder.hand.find(
          (u) => state.registry[state.cards[u]!.defId]?.triggerIcon === 'heal',
        );
        if (healUid) {
          for (const gUid of p.zoneOrder.gZone) {
            const c = state.cards[gUid];
            const d = c ? state.registry[c.defId] : undefined;
            if (c && c.facing === 'faceDown' && d?.gGuardianCost) {
              actions.push({
                type: 'G_GUARDIAN',
                player,
                gCardUid: gUid,
                discardUids: [healUid],
                guardTargetUid: state.battle.attackedUnitUids[0],
              });
            }
          }
        }
      }

      // 10.5.1.2.4 Intercept from front row RC (even if rested per 14.4.2)
      for (const circle of Object.values(p.circles)) {
        if (circle.row !== 'front' || circle.type === 'Vanguard') continue;
        for (const u of circle.unitUids) {
          const c = state.cards[u];
          const d = c ? state.registry[c.defId] : undefined;
          if (
            c &&
            !c.isLocked &&
            !state.battle.attackedUnitUids.includes(u) &&
            d?.skillIcon === 'intercept' &&
            !getComputedCardInfo(state, u).restrictions.has('cannotIntercept')
          ) {
            actions.push({
              type: 'INTERCEPT',
              player,
              unitUid: u,
              guardTargetUid: state.battle.attackedUnitUids[0],
            });
          }
        }
      }

      // 10.5.1.2.5 Blitz Order (from hand, or soul/drop when an order ability allows it)
      if (p.ordersPlayedThisTurn < p.orderLimit) {
        for (const zone of ['hand', 'soul', 'drop'] as const) {
          for (const u of p.zoneOrder[zone]) {
            const c = state.cards[u];
            const def = c ? state.registry[c.defId] : undefined;
            if (!c || !def || def.mainType !== 'order' || def.subType !== 'blitz') continue;
            if (atkCannotSentinel && def.isSentinel) continue;
            if (canPlayOrderCard(state, c, def, zone, vgGrade)) {
              actions.push({ type: 'BLITZ_ORDER', player, cardUid: u });
            }
          }
        }
      }

      // Allow defender to drag back any guardian placed from hand (or empty RC) during THIS guard step before passing!
      const gc = p.circles['GC'];
      if (gc) {
        for (const gUid of gc.unitUids) {
          const gcCard = state.cards[gUid];
          if (!gcCard || gcCard.isDeleted) continue;
          if (Object.keys(gcCard.abilityUsesThisTurn).length > 0) continue;
          if (gcCard.guardOriginZone === 'hand') {
            actions.push({ type: 'RETURN_GUARDIAN', player, cardUid: gUid });
          } else if (gcCard.guardOriginZone === 'rearGuardCircle' && gcCard.guardOriginCircleId) {
            const origRc = p.circles[gcCard.guardOriginCircleId];
            if (origRc && origRc.unitUids.length === 0) {
              actions.push({ type: 'RETURN_GUARDIAN', player, cardUid: gUid });
            }
          }
        }
      }

      actions.push({ type: 'PASS_STEP', player });
      return actions;
    }
  }

  return actions;
}

function canPlayOrderCard(
  state: GameState,
  card: CardInstance,
  def: CardDefinition,
  fromZone: 'hand' | 'soul' | 'drop',
  vgGrade: number,
): boolean {
  if (getComputedCardInfo(state, card.uid).grade > vgGrade) return false;
  if (def.status !== 'verified') return fromZone === 'hand';
  const orderAbs = def.abilities.filter((ab) => ab.type === 'order');
  if (orderAbs.length === 0) return fromZone === 'hand';
  return orderAbs.some((ab) => {
    if (!ab.activeZones.includes(fromZone) && !ab.activeZones.includes('ALL')) return false;
    if (!isAbilityKeywordsSatisfied(state, card, ab)) return false;
    if (!isAbilityUsageAvailable(state, card, ab)) return false;
    const isFree = Boolean(
      ab.freeIfCondition && evaluateCondition(state, card, ab.freeIfCondition, undefined, { fromZone }),
    );
    if (isFree) return true;
    if (!ab.conditions.every((cond) => evaluateCondition(state, card, cond, undefined, { fromZone }))) {
      return false;
    }
    return canPayAllCosts(state, card, ab.costs);
  });
}

function finalizeOrderCardZone(
  state: GameState,
  cardUid: string,
  owner: PlayerId,
  orderCardSubType: string | undefined,
): void {
  if (orderCardSubType === undefined) return;
  const c = state.cards[cardUid];
  if (!c || c.zone !== 'orderArea') return;
  if (orderCardSubType === 'set') {
    moveCard(state, cardUid, 'orderZone', owner, 'set_order_place', { ruleId: '11.8.3.3' });
  } else {
    moveCard(state, cardUid, 'drop', owner, 'normal_order_finish', { ruleId: '11.8.3.2' });
  }
}

function isActionLegal(state: GameState, action: GameAction): boolean {
  if (action.type === 'CONCEDE') return state.winner === null;
  if (action.type === 'RESOLVE_DECISION') {
    const d = state.pendingDecision;
    if (!d || d.player !== action.player || d.id !== action.decisionId) return false;
    if (
      action.selectedOptionIds.length < d.minChoices ||
      action.selectedOptionIds.length > d.maxChoices
    ) {
      return false;
    }
    const validIds = new Set(d.options.map((o) => o.id));
    if (new Set(action.selectedOptionIds).size !== action.selectedOptionIds.length) return false;
    if (!action.selectedOptionIds.every((id) => validIds.has(id))) return false;
    if (d.continuation['kind'] === 'superiorCallCard') {
      const eff = d.continuation['effect'] as Extract<EffectPrimitive, { do: 'superiorCall' }> | undefined;
      if (eff?.differentNames) {
        const names = action.selectedOptionIds.map((u) => state.registry[state.cards[u]?.defId ?? '']?.name ?? u);
        if (new Set(names).size !== names.length) return false;
      }
    }
    return true;
  }

  const legal = getLegalActions(state, action.player);
  const serialized = JSON.stringify(action);
  return legal.some((a) => JSON.stringify(a) === serialized);
}

/**
 * Pure authoritative state transition function with invariant verification and automatic snapshot rollback.
 * @rule 1.2.4 @rule 6.2 @rule 6.3 @rule 6.5 @rule 9.9 @rule 10.4 @rule 10.5 @rule 11.6.1
 */
export function applyAction(
  currentState: GameState,
  action: GameAction,
): { state: GameState; error?: string; rolledBack?: boolean } {
  if (!isActionLegal(currentState, action)) {
    return { state: currentState, error: `Illegal action: ${action.type}` };
  }

  const state = snapshotState(currentState);

  try {
    executeActionInternal(state, action);
    assertInvariants(state);
    return { state };
  } catch (err) {
    return {
      state: rollbackState(currentState),
      rolledBack: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function executeActionInternal(state: GameState, action: GameAction): void {
  const player = action.player;
  const p = state.players[player];
  const oppPid: PlayerId = player === 'p0' ? 'p1' : 'p0';

  if (action.type === 'CONCEDE') {
    state.winner = oppPid;
    state.winReason = `${player} conceded (CR 1.2.4).`;
    state.phase = 'finished';
    emitEvent(state, 'CONCESSION', player, state.winReason, { ruleId: '1.2.4' });
    return;
  }

  if (action.type === 'RESOLVE_DECISION') {
    const dec = state.pendingDecision!;
    state.pendingDecision = null;
    const cont = dec.continuation;
    const kind = cont['kind'];

    if (kind === 'mulligan') {
      const mPlayer = cont['player'] as PlayerId;
      const mp = state.players[mPlayer];
      if (action.selectedOptionIds.length > 0) {
        for (const uid of action.selectedOptionIds) {
          moveCard(state, uid, 'deck', mPlayer, 'mulligan_return', { position: 'bottom', ruleId: '8.2.1.8' });
        }
        for (let i = 0; i < action.selectedOptionIds.length; i++) {
          const top = mp.zoneOrder.deck[0];
          if (top) {
            moveCard(state, top, 'hand', mPlayer, 'mulligan_draw', { ruleId: '8.2.1.8' });
          }
        }
        shuffleInPlace(state, mp.zoneOrder.deck);
      }
      mp.mulliganDone = true;
      const otherPid: PlayerId = mPlayer === 'p0' ? 'p1' : 'p0';
      if (!state.players[otherPid].mulliganDone) {
        promptMulligan(state, otherPid);
        return;
      }

      // Both players done mulligan -> Stand Up!! Vanguard (8.2.1.9)
      for (const pid of ['p0', 'p1'] as const) {
        const vcUid = getPrimaryVanguardUid(state, pid);
        if (vcUid && state.cards[vcUid]) {
          state.cards[vcUid]!.facing = 'faceUp';
        }
        // Fighter's Rules p.5 & CR 4.19: Move Ride Deck Crest (e.g. Energy Generator) face-up into Crest Zone at Stand Up!
        const pp = state.players[pid];
        const rideCrestUids = pp.zoneOrder.rideDeck.filter(
          (u) => state.registry[state.cards[u]?.defId ?? '']?.mainType === 'rideDeckCrest',
        );
        for (const rcUid of rideCrestUids) {
          const rcDef = state.registry[state.cards[rcUid]!.defId]!;
          moveCard(state, rcUid, 'crest', pid, 'ride_deck_crest_activate', {
            facing: 'faceUp',
            ruleId: '4.19',
          });
          if (
            Boolean(rcDef.grantsEnergyGenerator) ||
            rcDef.name.trim().toLowerCase() === 'energy generator'
          ) {
            pp.energyLimit = 10;
          }
          emitEvent(state, 'CREST_GAINED', pid, `${pid} placed Ride Deck Crest "${rcDef.name}" in Crest Zone.`, {
            ruleId: '4.19',
            causeCardUid: rcUid,
            causeCardName: rcDef.name,
          });
        }
      }
      emitEvent(state, 'STAND_UP_VANGUARD', state.goingFirstPlayer, 'Stand up!! Vanguard!', {
        ruleId: '8.2.1.9',
      });
      startTurn(state);
      return;
    }

    if (kind === 'giftVariant') {
      const owner = cont['owner'] as PlayerId;
      const clanType = cont['clanType'] as 'Force' | 'Accel' | 'Protect';
      const variant = action.selectedOptionIds[0] as 'I' | 'II';
      state.players[owner].chosenGiftVariantByClan[clanType] = variant;
      settle(state);
    } else if (kind === 'giftCircle') {
      const owner = cont['owner'] as PlayerId;
      const clanType = cont['clanType'] as 'Force' | 'Accel' | 'Protect';
      const variant = cont['variant'] as 'I' | 'II';
      const circleId = action.selectedOptionIds[0]!;
      state.players[owner].pendingGifts.shift();
      applyGiftToCircle(state, owner, clanType, variant, circleId);
      settle(state);
    } else if (kind === 'pickStandbyAuto') {
      const autoId = action.selectedOptionIds[0]!;
      const auto = state.standbyAutos.find((a) => a.id === autoId);
      state.standbyAutos = state.standbyAutos.filter((a) => a.id !== autoId);
      const batchTotal = state.standbyBatchTotal ?? 0;
      const resolvedBefore = state.standbyBatchResolved ?? 0;
      const autoQueueInfo =
        batchTotal >= 2
          ? {
              current: resolvedBefore + 1,
              total: Math.max(batchTotal, resolvedBefore + 1 + state.standbyAutos.length),
              remainingAfter: state.standbyAutos.length,
              isNextInStack: resolvedBefore > 0,
            }
          : undefined;
      state.standbyBatchResolved = batchTotal >= 1 ? resolvedBefore + 1 : 0;
      if (auto) {
        const paused = resolveStandbyAuto(state, auto, undefined, autoQueueInfo);
        if (paused) return;
      }
      settle(state);
    } else if (kind === 'standbyAutoConfirm') {
      const standby = cont['standby'] as StandbyAutoAbility;
      const confirmed = action.selectedOptionIds[0] === 'yes';
      const autoQueueInfo = cont['autoQueueInfo'] as
        | { current: number; total: number; remainingAfter: number; isNextInStack: boolean }
        | undefined;
      const paused = resolveStandbyAuto(state, standby, { confirmed }, autoQueueInfo);
      if (paused) return;
      settle(state);
    } else if (kind === 'standbyAutoTargets') {
      const standby = cont['standby'] as StandbyAutoAbility;
      const autoQueueInfo = cont['autoQueueInfo'] as
        | { current: number; total: number; remainingAfter: number; isNextInStack: boolean }
        | undefined;
      const paused = resolveStandbyAuto(
        state,
        standby,
        {
          confirmed: true,
          chosenTargetUids: action.selectedOptionIds,
        },
        autoQueueInfo,
      );
      if (paused) return;
      settle(state);
    } else if (kind === 'actTargets') {
      const srcUid = cont['sourceCardUid'] as string;
      const ab = cont['ability'] as Ability;
      const srcCard = state.cards[srcUid];
      if (srcCard) {
        const ctx = {
          sourceCardUid: srcUid,
          sourceCardName: state.registry[srcCard.defId]?.name ?? srcUid,
          abilityId: ab.id,
          chosenTargetUids: action.selectedOptionIds,
        };
        const costPaused = payCostsWithPrompts(state, srcCard, ab.costs, ctx, {
          remainingEffects: ab.effects,
          abilityToMarkUsed: ab,
        });
        if (costPaused) return;
        for (let i = 0; i < ab.effects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, ab.effects[i]!, ctx, {
            remainingEffects: ab.effects.slice(i + 1),
            abilityToMarkUsed: ab,
          });
          if (paused) return;
        }
        markAbilityUsed(state, srcCard, ab);
        state.players[srcCard.controller].totalAbilitiesActivatedThisGame =
          (state.players[srcCard.controller].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'orderTargets') {
      const srcUid = cont['sourceCardUid'] as string;
      const ab = cont['ability'] as Ability;
      const fromZone = cont['fromZone'] as ExecutionContext['fromZone'];
      const effectiveCosts = (cont['effectiveCosts'] as Cost[] | undefined) ?? ab.costs;
      const orderCardSubType = cont['orderCardSubType'] as string | undefined;
      const srcCard = state.cards[srcUid];
      if (srcCard) {
        const ctx: ExecutionContext = {
          sourceCardUid: srcUid,
          sourceCardName: state.registry[srcCard.defId]?.name ?? srcUid,
          abilityId: ab.id,
          chosenTargetUids: action.selectedOptionIds,
          fromZone,
        };
        const costPaused = payCostsWithPrompts(state, srcCard, effectiveCosts, ctx, {
          remainingEffects: ab.effects,
          abilityToMarkUsed: ab,
          orderCardSubType,
        });
        if (costPaused) return;
        for (let i = 0; i < ab.effects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, ab.effects[i]!, ctx, {
            remainingEffects: ab.effects.slice(i + 1),
            abilityToMarkUsed: ab,
          });
          if (paused) {
            finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
            return;
          }
        }
        finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
      }
      settle(state);
    } else if (kind === 'payCostOption') {
      const costOptions = (cont['costOptions'] as Cost[] | undefined) ?? [];
      const remainingCosts = (cont['remainingCosts'] as Cost[] | undefined) ?? [];
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const triggerCardUid = cont['triggerCardUid'] as string | undefined;
      const fromZone = cont['fromZone'] as ExecutionContext['fromZone'];
      const lastCostPaidAmount = cont['lastCostPaidAmount'] as number | undefined;
      const lastCostCardNames = cont['lastCostCardNames'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const orderCardSubType = cont['orderCardSubType'] as string | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      const completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;

      const idx = Number(action.selectedOptionIds[0] ?? '0');
      const pickedCost = costOptions[idx] ?? costOptions[0];
      const srcCard = state.cards[srcUid];
      if (srcCard && pickedCost) {
        const ctx: ExecutionContext = {
          sourceCardUid: srcUid,
          sourceCardName: srcName,
          abilityId,
          chosenTargetUids,
          triggerCardUid,
          fromZone,
          lastCostPaidAmount,
          lastCostCardNames,
        };
        const pausedMore = payCostsWithPrompts(state, srcCard, [pickedCost, ...remainingCosts], ctx, {
          remainingEffects,
          abilityToMarkUsed,
          orderCardSubType,
          stepLabels,
          completedSteps,
        });
        if (pausedMore) return;
        for (let i = 0; i < remainingEffects.length; i++) {
          const effCur = remainingEffects[i]!;
          const paused = executeEffectPrimitive(state, srcCard, effCur, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (paused) {
            finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
            return;
          }
        }
        if (abilityToMarkUsed) {
          markAbilityUsed(state, srcCard, abilityToMarkUsed);
          state.players[srcCard.controller].totalAbilitiesActivatedThisGame =
            (state.players[srcCard.controller].totalAbilitiesActivatedThisGame ?? 0) + 1;
        }
        finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
      }
      settle(state);
    } else if (kind === 'payInteractiveCost') {
      const cost = cont['cost'] as Cost;
      const remainingCosts = (cont['remainingCosts'] as Cost[] | undefined) ?? [];
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const triggerCardUid = cont['triggerCardUid'] as string | undefined;
      const fromZone = cont['fromZone'] as ExecutionContext['fromZone'];
      const lastCostPaidAmount = cont['lastCostPaidAmount'] as number | undefined;
      const lastCostCardNames = cont['lastCostCardNames'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const orderCardSubType = cont['orderCardSubType'] as string | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      let completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;

      const srcCard = state.cards[srcUid];
      if (srcCard) {
        const ctx: ExecutionContext = {
          sourceCardUid: srcUid,
          sourceCardName: srcName,
          abilityId,
          chosenTargetUids,
          triggerCardUid,
          fromZone,
          lastCostPaidAmount,
          lastCostCardNames,
        };
        const cp = state.players[srcCard.controller];
        paySingleCostSync(state, srcCard, cost, ctx, srcCard.controller, cp, action.selectedOptionIds);
        if (remainingCosts.length > 0) {
          const pausedMore = payCostsWithPrompts(state, srcCard, remainingCosts, ctx, {
            remainingEffects,
            abilityToMarkUsed,
            orderCardSubType,
            stepLabels,
            completedSteps,
          });
          if (pausedMore) return;
        }
        for (let i = 0; i < remainingEffects.length; i++) {
          const effCur = remainingEffects[i]!;
          const paused = executeEffectPrimitive(state, srcCard, effCur, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (paused) {
            finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
            return;
          }
          if (effCur.do === 'draw' || effCur.do === 'soulCharge' || effCur.do === 'lookTopDeck') {
            completedSteps += 1;
          }
        }
        if (abilityToMarkUsed) {
          markAbilityUsed(state, srcCard, abilityToMarkUsed);
          cp.totalAbilitiesActivatedThisGame = (cp.totalAbilitiesActivatedThisGame ?? 0) + 1;
        }
        finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
      }
      settle(state);
    } else if (kind === 'chooseEffectOption') {
      const effectOptions = (cont['effectOptions'] as Array<{ label: string; effects: EffectPrimitive[] }> | undefined) ?? [];
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const fromZone = cont['fromZone'] as ExecutionContext['fromZone'];
      const lastCostPaidAmount = cont['lastCostPaidAmount'] as number | undefined;
      const lastCostCardNames = cont['lastCostCardNames'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const orderCardSubType = cont['orderCardSubType'] as string | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      const completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;

      const idx = Number(action.selectedOptionIds[0] ?? '0');
      const picked = effectOptions[idx] ?? effectOptions[0];
      const allEffects = [...(picked?.effects ?? []), ...remainingEffects];
      const srcCard = state.cards[srcUid];
      if (srcCard) {
        const ctx: ExecutionContext = {
          sourceCardUid: srcUid,
          sourceCardName: srcName,
          abilityId,
          chosenTargetUids,
          fromZone,
          lastCostPaidAmount,
          lastCostCardNames,
        };
        for (let i = 0; i < allEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, allEffects[i]!, ctx, {
            remainingEffects: allEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (paused) {
            finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
            return;
          }
        }
        if (abilityToMarkUsed) {
          markAbilityUsed(state, srcCard, abilityToMarkUsed);
          state.players[srcCard.controller].totalAbilitiesActivatedThisGame =
            (state.players[srcCard.controller].totalAbilitiesActivatedThisGame ?? 0) + 1;
        }
        finalizeOrderCardZone(state, srcUid, srcCard.controller, orderCardSubType);
      }
      settle(state);
    } else if (kind === 'clickDeck') {
      const owner = cont['owner'] as PlayerId;
      const deckAction = cont['deckAction'] as
        | 'normalDraw'
        | 'personaRideDraw'
        | 'accelIIDraw'
        | 'driveCheck'
        | 'damageCheck'
        | 'drawTrigger'
        | 'overTriggerDraw'
        | 'draw'
        | 'soulCharge'
        | 'lookTopDeck';
      if (deckAction === 'normalDraw') {
        const top = state.players[owner].zoneOrder.deck[0];
        if (top) {
          moveCard(state, top, 'hand', owner, 'normal_draw', { ruleId: '9.4.2' });
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        advanceToGAssistOrRide(state);
        return;
      }
      if (deckAction === 'personaRideDraw') {
        const top = state.players[owner].zoneOrder.deck[0];
        if (top) {
          moveCard(state, top, 'hand', owner, 'persona_ride_draw', { ruleId: '7.15.1.4.1' });
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        advanceToStrideOrMain(state);
        return;
      }
      if (deckAction === 'accelIIDraw') {
        const top = state.players[owner].zoneOrder.deck[0];
        if (top) {
          moveCard(state, top, 'hand', owner, 'accel_ii_draw', { ruleId: '16.3.1.5.4' });
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        if (state.phase === 'ride' && state.players[state.turnPlayer].normalRodeThisTurn) {
          advanceToStrideOrMain(state);
        }
        return;
      }
      if (deckAction === 'driveCheck') {
        continueDriveStep(state, true);
        return;
      }
      if (deckAction === 'damageCheck') {
        const dp = state.players[owner];
        dp.vanguardDamage = Math.max(0, dp.vanguardDamage - 1);
        const top = dp.zoneOrder.deck[0];
        if (top) {
          moveCard(state, top, 'trigger', owner, 'damage_check', {
            position: 'top',
            ruleId: '13.6.3',
          });
          const topDef = state.registry[state.cards[top]!.defId];
          if (topDef) {
            pushPublicReveal(state, {
              id: nextUid(state, 'rev'),
              owner,
              kind: 'damage',
              defId: topDef.id,
              cardName: topDef.name,
              triggerIcon: topDef.triggerIcon,
            });
          }
          emitEvent(
            state,
            'DAMAGE_CHECK',
            owner,
            `${owner} damage checked ${topDef?.name ?? top}${topDef?.triggerIcon ? ` [${topDef.triggerIcon.toUpperCase()}]` : ''}.`,
            { ruleId: '13.6.4', causeCardUid: top, causeCardName: topDef?.name },
          );
          const paused = resolveTriggerZoneCard(state, owner, top, undefined, undefined, { phaseContext: 'damage' });
          if (paused) return;
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        if (state.phase === 'battle' && state.battleStep === 'damage') {
          finishDamageAndClose(state);
        }
        return;
      }
      if (deckAction === 'drawTrigger' || deckAction === 'overTriggerDraw') {
        const triggerCardUid = cont['triggerCardUid'] as string;
        const phaseContext = cont['phaseContext'] as 'drive' | 'damage';
        const targetUnitUid = cont['targetUnitUid'] as string | undefined;
        const paused = resolveTriggerZoneCard(state, owner, triggerCardUid, targetUnitUid, undefined, {
          skipPower: true,
          deckClicked: true,
          phaseContext,
        });
        if (paused) return;
        if (phaseContext === 'drive') {
          const drvCard = state.cards[state.battle.driveUnitUid ?? ''];
          const driverOwner = drvCard?.dominatingPlayer ?? drvCard?.controller ?? owner;
          for (const tzUid of [...state.players[driverOwner].zoneOrder.trigger]) {
            moveCard(state, tzUid, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
          }
          settle(state);
          if (state.winner || state.pendingDecision) return;
          continueDriveStep(state);
          return;
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        if (state.phase === 'battle' && state.battleStep === 'damage') {
          finishDamageAndClose(state);
        }
        return;
      }
      const eff = cont['effect'] as EffectPrimitive;
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      let completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;
      const srcCard = state.cards[srcUid];
      if (srcCard) {
        const ctx = {
          sourceCardUid: srcUid,
          sourceCardName: srcName,
          abilityId,
          chosenTargetUids,
          deckClicked: true,
        };
        const paused = executeEffectPrimitive(state, srcCard, eff, ctx, {
          remainingEffects,
          abilityToMarkUsed,
          stepLabels,
          completedSteps,
        });
        if (paused) return;
        for (let i = 0; i < remainingEffects.length; i++) {
          const effNext = remainingEffects[i]!;
          const pNext = executeEffectPrimitive(state, srcCard, effNext, { ...ctx, deckClicked: false }, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (pNext) return;
          if (effNext.do === 'draw' || effNext.do === 'soulCharge' || effNext.do === 'lookTopDeck') {
            completedSteps += 1;
          }
        }
        if (abilityToMarkUsed) {
          markAbilityUsed(state, srcCard, abilityToMarkUsed);
          state.players[owner].totalAbilitiesActivatedThisGame =
            (state.players[owner].totalAbilitiesActivatedThisGame ?? 0) + 1;
        }
      }
      settle(state);
    } else if (kind === 'lookTopDeck') {
      const owner = cont['owner'] as PlayerId;
      const lp = state.players[owner];
      const eff = cont['effect'] as Extract<EffectPrimitive, { do: 'lookTopDeck' }>;
      const topCardUids = (cont['topCardUids'] as string[]) ?? [];
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const chosenSet = new Set(action.selectedOptionIds);
      const hasCriteria = Boolean(
        eff.filter && Object.values(eff.filter).some((v) => v !== undefined && v !== false),
      );

      if (eff.splitPickedToZone && action.selectedOptionIds.length >= 2) {
        const unchosen = topCardUids.filter((u) => !chosenSet.has(u) && state.cards[u]);
        for (const uid of unchosen) {
          if (eff.restToZone === 'bottom') {
            moveCard(state, uid, 'deck', owner, 'look_top_bottom', { position: 'bottom', ruleId: '7.7' });
          } else if (eff.restToZone === 'drop') {
            moveCard(state, uid, 'drop', owner, 'look_top_drop', { ruleId: '7.7' });
          }
        }
        for (const uid of action.selectedOptionIds) {
          const pickedDef = state.registry[state.cards[uid]?.defId ?? ''];
          if (pickedDef) {
            pushPublicReveal(state, {
              id: nextUid(state, 'rev'),
              owner,
              kind: 'lookPick',
              defId: pickedDef.id,
              cardName: pickedDef.name,
              triggerIcon: pickedDef.triggerIcon,
              contextLabel: srcName,
              privateToOwner: false,
            });
          }
        }
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: owner,
          kind: 'chooseLookSplitPick',
          title: `${srcName}: Choose 1 revealed card to put into your ${eff.toZone} (the rest go into your ${eff.splitPickedToZone})`,
          sourceCardUid: srcUid,
          sourceCardName: srcName,
          ruleId: '7.7',
          minChoices: 1,
          maxChoices: 1,
          options: action.selectedOptionIds.map((uid) => {
            const d = state.registry[state.cards[uid]?.defId ?? ''];
            return { id: uid, label: d ? `${d.name} (G${d.grade})` : uid, cardUid: uid };
          }),
          continuation: {
            kind: 'lookSplitPick',
            owner,
            pickedUids: action.selectedOptionIds,
            primaryZone: eff.toZone,
            restZone: eff.splitPickedToZone,
            shuffleAfter: eff.restToZone === 'shuffle',
            sourceCardUid: srcUid,
            sourceCardName: srcName,
            abilityId,
            remainingEffects,
            abilityToMarkUsed,
          },
        };
        return;
      }

      if (eff.toZone === 'rearGuardCircle' && action.selectedOptionIds.length > 0 && state.interactivePrompts) {
        const unchosen = topCardUids.filter((u) => !chosenSet.has(u) && state.cards[u]);
        for (const uid of unchosen) {
          if (eff.restToZone === 'bottom') {
            moveCard(state, uid, 'deck', owner, 'look_top_bottom', { position: 'bottom', ruleId: '7.7' });
          } else if (eff.restToZone === 'drop') {
            moveCard(state, uid, 'drop', owner, 'look_top_drop', { ruleId: '7.7' });
          }
        }
        const firstPickUid = action.selectedOptionIds[0]!;
        const firstPickName = state.registry[state.cards[firstPickUid]?.defId ?? '']?.name ?? firstPickUid;
        const pausedCircle = promptChooseCircleForCall(state, {
          chooserPid: owner,
          targetPid: owner,
          cardUid: firstPickUid,
          pendingCardUids: action.selectedOptionIds,
          openCircleOnly: false,
          title: `${srcName}: Choose which Rear-Guard Circle (RC) to call ${firstPickName} to`,
          continuation: {
            kind: 'lookTopDeckCircle',
            owner,
            pendingCardUids: action.selectedOptionIds,
            effect: eff,
            sourceCardUid: srcUid,
            sourceCardName: srcName,
            abilityId,
            remainingEffects,
            abilityToMarkUsed,
          },
        });
        if (pausedCircle) return;
      }

      for (const uid of action.selectedOptionIds) {
        const pickedCard = state.cards[uid];
        if (!pickedCard) continue;
        const pickedDef = state.registry[pickedCard.defId];
        if (eff.toZone === 'rearGuardCircle') {
          const openRc = Object.values(lp.circles).find(
            (c) => (c.type === 'Rear-guard' || c.type === 'Stage') && c.unitUids.length === 0,
          );
          if (openRc) {
            finishSuperiorCallPlacement(state, {
              callerAbilityOwner: owner,
              targetPid: owner,
              cardUid: uid,
              circleId: openRc.id,
              fromZone: 'deck',
              orientation: 'stand',
              causeCardUid: srcUid,
              causeCardName: srcName,
            });
          }
        } else {
          moveCard(state, uid, eff.toZone, owner, 'look_top_pick', {
            ruleId: '7.7',
            causeCardUid: srcUid,
            causeCardName: srcName,
          });
          // Official Vanguard rule: if picked by specific criteria into hand, reveal ONLY the chosen card to opponent!
          // If no criteria (generic pick), keep it private to the owner (opponent sees card back).
          if (pickedDef) {
            const isHiddenDest = eff.toZone === 'hand';
            pushPublicReveal(state, {
              id: nextUid(state, 'rev'),
              owner,
              kind: 'lookPick',
              defId: pickedDef.id,
              cardName: pickedDef.name,
              triggerIcon: pickedDef.triggerIcon,
              contextLabel: srcName,
              privateToOwner: isHiddenDest && !hasCriteria,
            });
          }
        }
      }
      const unchosen = topCardUids.filter((u) => !chosenSet.has(u) && state.cards[u]);
      for (const uid of unchosen) {
        if (eff.restToZone === 'bottom') {
          moveCard(state, uid, 'deck', owner, 'look_top_bottom', { position: 'bottom', ruleId: '7.7' });
        } else if (eff.restToZone === 'drop') {
          moveCard(state, uid, 'drop', owner, 'look_top_drop', { ruleId: '7.7' });
        }
      }
      if (eff.restToZone === 'shuffle') {
        shuffleInPlace(state, lp.zoneOrder.deck);
      }
      emitEvent(
        state,
        'LOOK_TOP_DECK_RESOLVED',
        owner,
        action.selectedOptionIds.length > 0
          ? `${srcName}: put ${action.selectedOptionIds.length} card(s) into ${eff.toZone}${eff.restToZone === 'shuffle' ? ' and shuffled deck' : ` (rest to ${eff.restToZone})`}.`
          : `${srcName}: skipped taking any card${eff.restToZone === 'shuffle' ? ' and shuffled deck' : ` (returned to ${eff.restToZone})`}.`,
        { ruleId: '7.7', causeCardUid: srcUid, causeCardName: srcName, causeAbilityId: abilityId },
      );

      const srcCard = state.cards[srcUid];
      if (srcCard && remainingEffects.length > 0) {
        const ctx = { sourceCardUid: srcUid, sourceCardName: srcName, abilityId };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        state.players[owner].totalAbilitiesActivatedThisGame =
          (state.players[owner].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'lookSplitPick') {
      const owner = cont['owner'] as PlayerId;
      const lp = state.players[owner];
      const pickedUids = (cont['pickedUids'] as string[]) ?? [];
      const primaryZone = cont['primaryZone'] as 'hand' | 'soul' | 'drop';
      const restZone = cont['restZone'] as 'soul' | 'drop' | 'bottom';
      const shuffleAfter = Boolean(cont['shuffleAfter']);
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const chosenUid = action.selectedOptionIds[0];

      for (const uid of pickedUids) {
        if (!state.cards[uid]) continue;
        if (uid === chosenUid) {
          moveCard(state, uid, primaryZone, owner, 'look_top_pick', {
            ruleId: '7.7',
            causeCardUid: srcUid,
            causeCardName: srcName,
          });
        } else if (restZone === 'bottom') {
          moveCard(state, uid, 'deck', owner, 'look_top_bottom', {
            position: 'bottom',
            ruleId: '7.7',
            causeCardUid: srcUid,
            causeCardName: srcName,
          });
        } else {
          moveCard(state, uid, restZone, owner, 'look_top_split_rest', {
            ruleId: '7.7',
            causeCardUid: srcUid,
            causeCardName: srcName,
          });
        }
      }
      if (shuffleAfter) {
        shuffleInPlace(state, lp.zoneOrder.deck);
      }
      emitEvent(
        state,
        'LOOK_TOP_DECK_RESOLVED',
        owner,
        `${srcName}: put 1 revealed card into ${primaryZone} and ${Math.max(0, pickedUids.length - 1)} into ${restZone}${shuffleAfter ? ' (shuffled deck)' : ''}.`,
        { ruleId: '7.7', causeCardUid: srcUid, causeCardName: srcName, causeAbilityId: abilityId },
      );
      const srcCard = state.cards[srcUid];
      if (srcCard && remainingEffects.length > 0) {
        const ctx: ExecutionContext = { sourceCardUid: srcUid, sourceCardName: srcName, abilityId };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        lp.totalAbilitiesActivatedThisGame = (lp.totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'strideCounterCharge') {
      const owner = cont['owner'] as PlayerId;
      for (const uid of action.selectedOptionIds) {
        const c = state.cards[uid];
        if (c && c.facing === 'faceDown') {
          c.facing = 'faceUp';
          emitEvent(state, 'COUNTER_CHARGE', owner, `${owner} turned ${state.registry[c.defId]?.name ?? '1 card'} face up (Stride replacement).`, {
            ruleId: '7.26',
          });
        }
      }
      settle(state);
      if (state.winner || state.pendingDecision) return;
      if (state.phase === 'stride' && state.players[state.turnPlayer].strodeThisTurn) {
        advanceToMainPhase(state);
        return;
      }
    } else if (kind === 'lookTopDeckCircle') {
      const owner = cont['owner'] as PlayerId;
      const lp = state.players[owner];
      const eff = cont['effect'] as Extract<EffectPrimitive, { do: 'lookTopDeck' }>;
      const pendingCardUids = (cont['pendingCardUids'] as string[]) ?? [];
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const chosenCircleId = action.selectedOptionIds[0];
      const currentCardUid = pendingCardUids[0];
      if (currentCardUid && chosenCircleId) {
        finishSuperiorCallPlacement(state, {
          callerAbilityOwner: owner,
          targetPid: owner,
          cardUid: currentCardUid,
          circleId: chosenCircleId,
          fromZone: 'deck',
          orientation: 'stand',
          causeCardUid: srcUid,
          causeCardName: srcName,
        });
      }
      const nextCards = pendingCardUids.slice(1);
      if (nextCards.length > 0) {
        const nextUidCard = nextCards[0]!;
        const nextName = state.registry[state.cards[nextUidCard]?.defId ?? '']?.name ?? nextUidCard;
        const pausedMore = promptChooseCircleForCall(state, {
          chooserPid: owner,
          targetPid: owner,
          cardUid: nextUidCard,
          pendingCardUids: nextCards,
          openCircleOnly: false,
          title: `${srcName}: Choose which Rear-Guard Circle (RC) to call ${nextName} to`,
          continuation: {
            ...cont,
            pendingCardUids: nextCards,
          },
        });
        if (pausedMore) return;
      }
      if (eff.restToZone === 'shuffle') {
        shuffleInPlace(state, lp.zoneOrder.deck);
      }
      emitEvent(
        state,
        'LOOK_TOP_DECK_RESOLVED',
        owner,
        `${srcName}: called card to rearGuardCircle${eff.restToZone === 'shuffle' ? ' and shuffled deck' : ''}.`,
        { ruleId: '7.7', causeCardUid: srcUid, causeCardName: srcName, causeAbilityId: abilityId },
      );
      const srcCard = state.cards[srcUid];
      if (srcCard && remainingEffects.length > 0) {
        const ctx = { sourceCardUid: srcUid, sourceCardName: srcName, abilityId };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        state.players[owner].totalAbilitiesActivatedThisGame =
          (state.players[owner].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'superiorCallCard') {
      const callerAbilityOwner = cont['callerAbilityOwner'] as PlayerId;
      const targetPid = cont['targetPid'] as PlayerId;
      const eff = cont['effect'] as Extract<EffectPrimitive, { do: 'superiorCall' }>;
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const fromZone = cont['fromZone'] as ExecutionContext['fromZone'];
      const lastCostPaidAmount = cont['lastCostPaidAmount'] as number | undefined;
      const lastCostCardNames = cont['lastCostCardNames'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      const completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;
      const pickedUids = action.selectedOptionIds.filter((u) => Boolean(state.cards[u]));

      if (pickedUids.length > 0) {
        const firstUid = pickedUids[0]!;
        const firstDef = state.registry[state.cards[firstUid]!.defId];
        const firstName = firstDef?.name ?? firstUid;
        const pausedCircle = promptChooseCircleForCall(state, {
          chooserPid: targetPid,
          targetPid,
          cardUid: firstUid,
          pendingCardUids: pickedUids,
          openCircleOnly: Boolean(eff.openCircleOnly),
          title:
            targetPid !== callerAbilityOwner
              ? `${srcName}: Opponent chose ${firstName} — choose which of your Rear-Guard Circles (RC) to call it to`
              : `${srcName}: Choose which Rear-Guard Circle (RC) to call ${firstName} to`,
          continuation: {
            kind: 'superiorCallCircle',
            callerAbilityOwner,
            targetPid,
            pendingCardUids: pickedUids,
            calledUids: [],
            effect: eff,
            sourceCardUid: srcUid,
            sourceCardName: srcName,
            abilityId,
            chosenTargetUids,
            fromZone,
            lastCostPaidAmount,
            lastCostCardNames,
            remainingEffects,
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          },
        });
        if (pausedCircle) return;
      }

      if (eff.fromZone === 'deck') {
        shuffleInPlace(state, state.players[targetPid].zoneOrder.deck);
      }
      emitEvent(
        state,
        'SUPERIOR_CALL_SKIPPED',
        callerAbilityOwner,
        `${srcName}: skipped calling a card from ${eff.fromZone}.`,
        { ruleId: '6.2.2.2', causeCardUid: srcUid, causeCardName: srcName, causeAbilityId: abilityId },
      );
      const srcCard = state.cards[srcUid];
      if (srcCard && remainingEffects.length > 0) {
        const ctx: ExecutionContext = {
          sourceCardUid: srcUid,
          sourceCardName: srcName,
          abilityId,
          chosenTargetUids,
          lastCalledUids: [],
          fromZone,
          lastCostPaidAmount,
          lastCostCardNames,
        };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        state.players[callerAbilityOwner].totalAbilitiesActivatedThisGame =
          (state.players[callerAbilityOwner].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'superiorCallCircle') {
      const callerAbilityOwner = cont['callerAbilityOwner'] as PlayerId;
      const targetPid = cont['targetPid'] as PlayerId;
      const eff = cont['effect'] as Extract<EffectPrimitive, { do: 'superiorCall' }>;
      const pendingCardUids = (cont['pendingCardUids'] as string[]) ?? [];
      const calledUids = [...((cont['calledUids'] as string[] | undefined) ?? [])];
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const fromZone = cont['fromZone'] as ExecutionContext['fromZone'];
      const lastCostPaidAmount = cont['lastCostPaidAmount'] as number | undefined;
      const lastCostCardNames = cont['lastCostCardNames'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      const completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;

      const cardUid = pendingCardUids[0];
      const circleId = action.selectedOptionIds[0];
      if (cardUid && circleId) {
        const placed = finishSuperiorCallPlacement(state, {
          callerAbilityOwner,
          targetPid,
          cardUid,
          circleId,
          fromZone: eff.fromZone,
          orientation: eff.orientation,
          retireAtEndOfTurn: Boolean(eff.retireAtEndOfTurn),
          magiaReturnToSoul: Boolean(eff.magiaReturnToSoul),
          causeCardUid: srcUid,
          causeCardName: srcName,
        });
        if (placed) calledUids.push(placed.uid);
      }

      const nextCards = pendingCardUids.slice(1);
      if (nextCards.length > 0) {
        const nextCardUid = nextCards[0]!;
        const nextName = state.registry[state.cards[nextCardUid]?.defId ?? '']?.name ?? nextCardUid;
        const pausedMore = promptChooseCircleForCall(state, {
          chooserPid: targetPid,
          targetPid,
          cardUid: nextCardUid,
          pendingCardUids: nextCards,
          openCircleOnly: Boolean(eff.openCircleOnly),
          title: `${srcName}: Choose which Rear-Guard Circle (RC) to call ${nextName} to`,
          continuation: {
            ...cont,
            pendingCardUids: nextCards,
            calledUids,
          },
        });
        if (pausedMore) return;
      }

      if (eff.fromZone === 'deck') {
        shuffleInPlace(state, state.players[targetPid].zoneOrder.deck);
      }

      const srcCard = state.cards[srcUid];
      if (srcCard && remainingEffects.length > 0) {
        const ctx: ExecutionContext = {
          sourceCardUid: srcUid,
          sourceCardName: srcName,
          abilityId,
          chosenTargetUids,
          lastCalledUids: calledUids,
          fromZone,
          lastCostPaidAmount,
          lastCostCardNames,
        };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        state.players[callerAbilityOwner].totalAbilitiesActivatedThisGame =
          (state.players[callerAbilityOwner].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'searchCard') {
      const owner = cont['owner'] as PlayerId;
      const eff = cont['effect'] as Extract<EffectPrimitive, { do: 'search' }>;
      const candidateZones = (cont['candidateZones'] as Record<string, string> | undefined) ?? {};
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      const completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;

      let pickedFromDeck = false;
      const pickedNames: string[] = [];
      for (const uid of action.selectedOptionIds) {
        const pickedCard = state.cards[uid];
        if (!pickedCard) continue;
        if (candidateZones[uid] === 'deck' || pickedCard.zone === 'deck') {
          pickedFromDeck = true;
        }
        const pickedDef = state.registry[pickedCard.defId];
        if (pickedDef) pickedNames.push(pickedDef.name);
        moveCard(state, uid, eff.toZone, owner, 'search_effect', {
          ruleId: '7.11',
          causeCardUid: srcUid,
          causeCardName: srcName,
        });
        if (eff.reveal && pickedDef) {
          pushPublicReveal(state, {
            id: nextUid(state, 'rev'),
            owner,
            kind: 'lookPick',
            defId: pickedDef.id,
            cardName: pickedDef.name,
            triggerIcon: pickedDef.triggerIcon,
            contextLabel: srcName,
            privateToOwner: false,
          });
        }
      }
      const shouldShuffleDeck =
        eff.shuffleAfter &&
        (pickedFromDeck ||
          eff.fromZone === 'deck' ||
          (eff.fromZone === 'deckOrDrop' && action.selectedOptionIds.length === 0));
      if (shouldShuffleDeck) {
        shuffleInPlace(state, state.players[owner].zoneOrder.deck);
      }
      emitEvent(
        state,
        'SEARCH_RESOLVED',
        owner,
        pickedNames.length > 0
          ? `${srcName}: searched and added ${pickedNames.join(', ')} to ${eff.toZone}${shouldShuffleDeck ? ' (deck shuffled)' : ''}.`
          : `${srcName}: searched and chose 0 cards${shouldShuffleDeck ? ' (deck shuffled)' : ''}.`,
        { ruleId: '7.11', causeCardUid: srcUid, causeCardName: srcName, causeAbilityId: abilityId },
      );

      const srcCard = state.cards[srcUid];
      if (srcCard && remainingEffects.length > 0) {
        const ctx = { sourceCardUid: srcUid, sourceCardName: srcName, abilityId, chosenTargetUids };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        state.players[owner].totalAbilitiesActivatedThisGame =
          (state.players[owner].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'discardEffect') {
      const owner = cont['owner'] as PlayerId;
      const srcUid = cont['sourceCardUid'] as string;
      const srcName = cont['sourceCardName'] as string;
      const abilityId = cont['abilityId'] as string;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;
      const stepLabels = cont['stepLabels'] as string[] | undefined;
      const completedSteps = (cont['completedSteps'] as number | undefined) ?? 0;

      for (const uid of action.selectedOptionIds) {
        if (state.cards[uid]) {
          moveCard(state, uid, 'drop', owner, 'discard_effect', {
            ruleId: '7.9',
            causeCardUid: srcUid,
            causeCardName: srcName,
            causeAbilityId: abilityId,
          });
        }
      }
      const srcCard = state.cards[srcUid];
      if (srcCard && remainingEffects.length > 0) {
        const ctx = { sourceCardUid: srcUid, sourceCardName: srcName, abilityId, chosenTargetUids };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
            stepLabels,
            completedSteps,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        state.players[srcCard.controller].totalAbilitiesActivatedThisGame =
          (state.players[srcCard.controller].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'dominateAttackTarget') {
      const dominatingPid = cont['dominatingPid'] as PlayerId;
      const attackerUid = cont['attackerUid'] as string;
      const attackTarget = cont['attackTarget'] as 'otherUnit' | 'vanguard' | 'rearGuard';
      const domOpts = (cont['domOpts'] as {
        retireAfterBattle?: boolean;
        followUp?: 'none' | 'mukuroVanguard';
        returnPhase?: GameState['phase'];
      }) ?? {};
      const srcUid = cont['sourceCardUid'] as string | undefined;
      const srcName = cont['sourceCardName'] as string | undefined;
      const abilityId = cont['abilityId'] as string | undefined;
      const chosenTargetUids = cont['chosenTargetUids'] as string[] | undefined;
      const remainingEffects = (cont['remainingEffects'] as EffectPrimitive[] | undefined) ?? [];
      const abilityToMarkUsed = cont['abilityToMarkUsed'] as Ability | undefined;

      startDominatedAttack(state, dominatingPid, attackerUid, attackTarget, {
        ...domOpts,
        explicitTargetUid: action.selectedOptionIds[0],
      });

      const srcCard = srcUid ? state.cards[srcUid] : undefined;
      if (srcCard && srcName && abilityId && remainingEffects.length > 0) {
        const ctx = { sourceCardUid: srcUid!, sourceCardName: srcName, abilityId, chosenTargetUids };
        for (let i = 0; i < remainingEffects.length; i++) {
          const paused = executeEffectPrimitive(state, srcCard, remainingEffects[i]!, ctx, {
            remainingEffects: remainingEffects.slice(i + 1),
            abilityToMarkUsed,
          });
          if (paused) return;
        }
      }
      if (srcCard && abilityToMarkUsed) {
        markAbilityUsed(state, srcCard, abilityToMarkUsed);
        state.players[dominatingPid].totalAbilitiesActivatedThisGame =
          (state.players[dominatingPid].totalAbilitiesActivatedThisGame ?? 0) + 1;
      }
      settle(state);
    } else if (kind === 'triggerTarget') {
      const owner = cont['owner'] as PlayerId;
      const triggerCardUid = cont['triggerCardUid'] as string;
      const phaseContext = cont['phaseContext'] as 'drive' | 'damage';
      const paused = resolveTriggerZoneCard(state, owner, triggerCardUid, action.selectedOptionIds[0], undefined, { phaseContext });
      if (paused) return;
      if (phaseContext === 'drive') {
        const drvCard = state.cards[state.battle.driveUnitUid ?? ''];
        const driverOwner = drvCard?.dominatingPlayer ?? drvCard?.controller ?? owner;
        for (const tzUid of [...state.players[driverOwner].zoneOrder.trigger]) {
          moveCard(state, tzUid, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        continueDriveStep(state);
        return;
      }
      settle(state);
      if (state.winner || state.pendingDecision) return;
      if (state.phase === 'battle' && state.battleStep === 'damage') {
        finishDamageAndClose(state);
      }
    } else if (kind === 'triggerCritTarget') {
      const owner = cont['owner'] as PlayerId;
      const triggerCardUid = cont['triggerCardUid'] as string;
      const phaseContext = cont['phaseContext'] as 'drive' | 'damage';
      const powerTargetUid = cont['powerTargetUid'] as string | undefined;
      const paused = resolveTriggerZoneCard(state, owner, triggerCardUid, powerTargetUid, undefined, {
        skipPower: true,
        critTargetUid: action.selectedOptionIds[0],
        phaseContext,
      });
      if (paused) return;
      if (phaseContext === 'drive') {
        const drvCard = state.cards[state.battle.driveUnitUid ?? ''];
        const driverOwner = drvCard?.dominatingPlayer ?? drvCard?.controller ?? owner;
        for (const tzUid of [...state.players[driverOwner].zoneOrder.trigger]) {
          moveCard(state, tzUid, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        continueDriveStep(state);
        return;
      }
      settle(state);
      if (state.winner || state.pendingDecision) return;
      if (state.phase === 'battle' && state.battleStep === 'damage') {
        finishDamageAndClose(state);
      }
    } else if (kind === 'healCard') {
      const owner = cont['owner'] as PlayerId;
      const triggerCardUid = cont['triggerCardUid'] as string;
      const phaseContext = cont['phaseContext'] as 'drive' | 'damage';
      const targetUnitUid = cont['targetUnitUid'] as string | undefined;
      resolveTriggerZoneCard(state, owner, triggerCardUid, targetUnitUid, undefined, {
        skipPower: true,
        healCardUid: action.selectedOptionIds[0],
        phaseContext,
      });
      if (phaseContext === 'drive') {
        const drvCard = state.cards[state.battle.driveUnitUid ?? ''];
        const driverOwner = drvCard?.dominatingPlayer ?? drvCard?.controller ?? owner;
        for (const tzUid of [...state.players[driverOwner].zoneOrder.trigger]) {
          moveCard(state, tzUid, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        continueDriveStep(state);
        return;
      }
      settle(state);
      if (state.winner || state.pendingDecision) return;
      if (state.phase === 'battle' && state.battleStep === 'damage') {
        finishDamageAndClose(state);
      }
    } else if (kind === 'standTarget') {
      const owner = cont['owner'] as PlayerId;
      const triggerCardUid = cont['triggerCardUid'] as string;
      const phaseContext = cont['phaseContext'] as 'drive' | 'damage';
      const targetUnitUid = cont['targetUnitUid'] as string | undefined;
      resolveTriggerZoneCard(state, owner, triggerCardUid, targetUnitUid, action.selectedOptionIds[0], {
        skipPower: true,
        phaseContext,
      });
      if (phaseContext === 'drive') {
        const drvCard = state.cards[state.battle.driveUnitUid ?? ''];
        const driverOwner = drvCard?.dominatingPlayer ?? drvCard?.controller ?? owner;
        for (const tzUid of [...state.players[driverOwner].zoneOrder.trigger]) {
          moveCard(state, tzUid, 'hand', driverOwner, 'drive_check_to_hand', { ruleId: '10.6.1.2.6' });
        }
        settle(state);
        if (state.winner || state.pendingDecision) return;
        continueDriveStep(state);
        return;
      }
      settle(state);
      if (state.winner || state.pendingDecision) return;
      if (state.phase === 'battle' && state.battleStep === 'damage') {
        finishDamageAndClose(state);
      }
    }

    // Resume phase hooks if settle didn't stop at another decision
    if (state.winner || state.pendingDecision) return;
    if (state.phase === 'stand') {
      startTurn(state, true);
    } else if (state.phase === 'draw') {
      advanceToDrawPhase(state, true);
    } else if (state.phase === 'ride' && state.players[state.turnPlayer].normalRodeThisTurn) {
      advanceToStrideOrMain(state);
    } else if (state.phase === 'stride' && state.players[state.turnPlayer].strodeThisTurn) {
      advanceToMainPhase(state);
    } else if (state.phase === 'battle' && state.battleStep === 'attack' && state.battle.awaitingGuardStep) {
      state.battle.awaitingGuardStep = false;
      state.battleStep = 'guard';
      queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'guard', whoseTurn: 'opponent' });
      settle(state);
    } else if (state.phase === 'battle' && state.battleStep === 'drive') {
      continueDriveStep(state);
    } else if (state.phase === 'battle' && state.battleStep === 'damage') {
      if (state.battle.damageResolvedThisBattle) {
        finishDamageAndClose(state);
      } else {
        advanceToDamageStep(state, true);
      }
    } else if (state.phase === 'battle' && state.battleStep === 'close') {
      finishDamageAndClose(state, 'close');
    } else if (state.phase === 'end') {
      advanceToEndPhase(state, true);
    }
    return;
  }

  if (action.type === 'G_ASSIST') {
    if (action.perform) {
      const vgUid = getPrimaryVanguardUid(state, player);
      const vgGrade = vgUid ? (state.registry[state.cards[vgUid]!.defId]?.grade ?? 0) : 0;
      const top5 = p.zoneOrder.deck.slice(0, 5);
      const picked = top5.find((u) => {
        const d = state.registry[state.cards[u]!.defId];
        return d && d.mainType === 'unit' && d.grade === vgGrade + 1;
      });
      if (picked) {
        moveCard(state, picked, 'hand', player, 'g_assist_pick', { ruleId: '9.5.3.2' });
        // Remove 2 cards other than picked if available
        const toRemove = p.zoneOrder.hand.filter((u) => u !== picked).slice(0, 2);
        for (const ru of toRemove) {
          moveCard(state, ru, 'removed', player, 'g_assist_cost', { ruleId: '9.5.3.2' });
        }
      }
      shuffleInPlace(state, p.zoneOrder.deck);
      emitEvent(state, 'G_ASSIST', player, `${player} performed G Assist.`, { ruleId: '9.5.3' });
    }
    advanceToRideStep(state);
    return;
  }

  if (action.type === 'RIDE') {
    const rideCard = state.cards[action.cardUid]!;
    const rideDef = state.registry[rideCard.defId]!;
    const prevVgUid = getPrimaryVanguardUid(state, player);
    const prevVgDef = prevVgUid ? state.registry[state.cards[prevVgUid]!.defId] : undefined;

    // 6.3.3.2.2 Discard 1 if riding from ride deck
    if (action.fromZone === 'rideDeck' && action.discardUid) {
      moveCard(state, action.discardUid, 'drop', player, 'ride_deck_discard', {
        isRideDeckDiscard: true,
        ruleId: '6.3.3.2.2',
      });
    }

    const isPersonaRide =
      !p.cannotPersonaRideThisTurn &&
      action.fromZone === 'hand' &&
      prevVgDef !== undefined &&
      prevVgDef.name === rideDef.name &&
      prevVgDef.specialIcon === 'personaRide' &&
      rideDef.specialIcon === 'personaRide';

    // Put previous vanguard(s)/hearts into soul (6.3.3.5)
    p.lastRodeFromName = prevVgDef?.name ?? null;
    const vc = p.circles['VC']!;
    for (const prevUid of [...vc.unitUids]) {
      const wasHeart = state.cards[prevUid]?.isHeart;
      moveCard(state, prevUid, 'soul', player, wasHeart ? 'ride_heart_soul' : 'ride_soul', {
        ruleId: '6.3.3.5',
      });
      if (!wasHeart) {
        queueAutoTriggers(state, {
          event: 'WHEN_RODE_UPON',
          subjectCardUid: prevUid,
          controller: player,
        });
      }
    }

    moveCard(state, action.cardUid, 'vanguardCircle', player, 'normal_ride', {
      toCircleId: 'VC',
      isCallOrRide: true,
      ruleId: '6.3',
    });
    p.normalRodeThisTurn = true;
    p.totalRidesThisGame = (p.totalRidesThisGame ?? 0) + 1;
    queueAutoTriggers(state, {
      event: 'WHEN_PLACED',
      subjectCardUid: action.cardUid,
      controller: player,
      fromZone: action.fromZone,
      toZone: 'vanguardCircle',
    });

    // 6.3.7 Imaginary Gift on ride
    if (
      rideDef.specialIcon === 'giftForce' ||
      rideDef.specialIcon === 'giftAccel' ||
      rideDef.specialIcon === 'giftProtect'
    ) {
      const clanType =
        rideDef.specialIcon === 'giftForce'
          ? 'Force'
          : rideDef.specialIcon === 'giftAccel'
            ? 'Accel'
            : 'Protect';
      if (p.firstGiftClanType === null || p.firstGiftClanType === clanType) {
        p.firstGiftClanType = clanType;
        p.pendingGifts.push({ clanType });
      }
    }

    // 6.3.8 & 7.15.1.4 Persona Ride (strictly scoped to `player`'s front-row circles for the entire turn, incl. units called later this turn!)
    if (isPersonaRide) {
      p.personaRodeThisTurn = true;
      for (const circle of Object.values(p.circles)) {
        if (circle.row === 'front') {
          state.modifiers.push({
            id: nextUid(state, 'pr'),
            sourceCardUid: `persona-ride:${player}:${circle.id}`,
            sourceCardName: 'Persona Ride',
            sourceAbilityId: 'persona-ride',
            ruleId: '7.15.1.4.2',
            kind: 'power',
            value: 10000,
            duration: 'turn',
            timestamp: state.nextSeq,
            appliesToAllInCircle: true,
            circleId: circle.id,
            circleOwner: player,
          });
        }
      }
      emitEvent(state, 'PERSONA_RIDE', player, `${player} activated Persona Ride! (+10000 front row, draw 1)`, {
        ruleId: '7.15.1.4',
        causeCardUid: action.cardUid,
        causeCardName: rideDef.name,
      });
      const top = p.zoneOrder.deck[0];
      if (top) {
        if (state.interactivePrompts) {
          state.pendingDecision = {
            id: nextUid(state, 'dec'),
            player,
            kind: 'clickDeck',
            title: `Persona Ride (${rideDef.name}): Click your glowing Deck to draw 1 card!`,
            ruleId: '7.15.1.4.1',
            minChoices: 1,
            maxChoices: 1,
            options: [{ id: 'click_deck', label: 'Click Deck (Persona Ride Draw)' }],
            continuation: { kind: 'clickDeck', owner: player, deckAction: 'personaRideDraw' },
          };
          return;
        }
        moveCard(state, top, 'hand', player, 'persona_ride_draw', { ruleId: '7.15.1.4.1' });
      }
    }

    settle(state);
    if (state.winner || state.pendingDecision) return;
    advanceToStrideOrMain(state);
    return;
  }

  if (action.type === 'STRIDE') {
    let strideCCUpTo = 0;
    if (action.replaceWithCardUid) {
      const repCard = state.cards[action.replaceWithCardUid];
      const repDef = repCard ? state.registry[repCard.defId] : undefined;
      for (const ab of repDef?.abilities ?? []) {
        const repEff = ab.effects.find((e) => e.do === 'replaceStrideCost');
        if (repEff && repEff.do === 'replaceStrideCost') {
          strideCCUpTo = repEff.counterChargeUpTo;
          break;
        }
      }
      moveCard(state, action.replaceWithCardUid, 'removed', player, 'stride_replacement_cost', {
        isStrideCost: true,
        ruleId: '14.12.3.1',
        causeCardUid: action.replaceWithCardUid,
        causeCardName: repDef?.name,
      });
    } else {
      for (const dUid of action.discardUids) {
        moveCard(state, dUid, 'drop', player, 'stride_cost', {
          isStrideCost: true,
          ruleId: '14.12.3.1',
        });
      }
    }
    const vc = p.circles['VC']!;
    const currentVg = getPrimaryVanguardUid(state, player);
    const prevOrientation = currentVg ? (state.cards[currentVg]?.orientation ?? 'stand') : 'stand';

    for (const u of [...vc.unitUids]) {
      const c = state.cards[u]!;
      c.isHeart = true;
      c.heartOfUid = action.gCardUid;
      c.facing = 'faceUp';
      c.orientation = 'stand';
    }

    moveCard(state, action.gCardUid, 'vanguardCircle', player, 'stride', {
      toCircleId: 'VC',
      orientation: prevOrientation,
      facing: 'faceUp',
      isStrideOrHeartTransition: true,
      ruleId: '6.5.1',
    });
    p.strodeThisTurn = true;

    queueAutoTriggers(state, {
      event: 'WHEN_STRIDE',
      subjectCardUid: action.gCardUid,
      controller: player,
    });
    queueAutoTriggers(state, {
      event: 'WHEN_PLACED',
      subjectCardUid: action.gCardUid,
      controller: player,
      fromZone: 'gZone',
      toZone: 'vanguardCircle',
    });

    if (action.replaceWithCardUid && strideCCUpTo > 0) {
      const faceDownDmg = p.zoneOrder.damage.filter((u) => state.cards[u]?.facing === 'faceDown');
      if (faceDownDmg.length > 0) {
        if (state.interactivePrompts) {
          state.pendingDecision = {
            id: nextUid(state, 'dec'),
            player,
            kind: 'chooseCounterCharge',
            title: `Primordial Heartblaze: Turn up to ${Math.min(strideCCUpTo, faceDownDmg.length)} face-down card(s) in your Damage Zone face up`,
            sourceCardUid: action.replaceWithCardUid,
            sourceCardName: state.registry[state.cards[action.replaceWithCardUid]?.defId ?? '']?.name,
            ruleId: '7.26',
            minChoices: 0,
            maxChoices: Math.min(strideCCUpTo, faceDownDmg.length),
            options: faceDownDmg.map((u) => {
              const d = state.registry[state.cards[u]!.defId];
              return { id: u, label: d ? `${d.name} (Face-Down Damage)` : u, cardUid: u };
            }),
            continuation: { kind: 'strideCounterCharge', owner: player },
          };
          return;
        }
        for (let i = 0; i < Math.min(strideCCUpTo, faceDownDmg.length); i++) {
          const dc = state.cards[faceDownDmg[i]!];
          if (dc) {
            dc.facing = 'faceUp';
            emitEvent(state, 'COUNTER_CHARGE', player, `${player} turned ${state.registry[dc.defId]?.name ?? '1 card'} face up (Stride replacement).`, {
              ruleId: '7.26',
            });
          }
        }
      }
    }

    settle(state);
    if (state.winner || state.pendingDecision) return;
    if (state.phase === 'battle' && state.battleStep === 'attack' && state.battle.awaitingGuardStep) {
      state.battle.awaitingGuardStep = false;
      state.battleStep = 'guard';
      queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'guard', whoseTurn: 'opponent' });
      settle(state);
      return;
    }
    if (state.phase === 'battle') return;
    advanceToMainPhase(state);
    return;
  }

  if (action.type === 'CALL') {
    const circle = p.circles[action.circleId]!;
    for (const existing of [...circle.unitUids]) {
      moveCard(state, existing, 'drop', player, 'call_overwrite_retire', { ruleId: '6.2.3.4' });
    }
    moveCard(state, action.cardUid, 'rearGuardCircle', player, 'normal_call', {
      toCircleId: action.circleId,
      isCallOrRide: true,
      ruleId: '6.2',
    });
    queueAutoTriggers(state, {
      event: 'WHEN_PLACED',
      subjectCardUid: action.cardUid,
      controller: player,
      fromZone: 'hand',
      toZone: 'rearGuardCircle',
    });
    settle(state);
    return;
  }

  if (action.type === 'SWITCH_COLUMN') {
    const front = Object.values(p.circles).find(
      (c) => c.columnIndex === action.columnIndex && c.row === 'front',
    )!;
    const back = Object.values(p.circles).find(
      (c) => c.columnIndex === action.columnIndex && c.row === 'back',
    )!;
    const frontUids = [...front.unitUids];
    const backUids = [...back.unitUids];
    for (const u of frontUids) {
      moveCard(state, u, 'rearGuardCircle', player, 'switch_column', {
        toCircleId: back.id,
        preserveOrientation: true,
        ruleId: '9.9.2.2',
      });
    }
    for (const u of backUids) {
      moveCard(state, u, 'rearGuardCircle', player, 'switch_column', {
        toCircleId: front.id,
        preserveOrientation: true,
        ruleId: '9.9.2.2',
      });
    }
    settle(state);
    return;
  }

  if (action.type === 'PLAY_ORDER' || action.type === 'BLITZ_ORDER') {
    const card = state.cards[action.cardUid]!;
    const def = state.registry[card.defId]!;
    const fromZone = card.zone;
    p.ordersPlayedThisTurn += 1;
    moveCard(state, action.cardUid, 'orderArea', player, 'play_order', { ruleId: '11.8.2.1.1' });

    // @rule 14.51.2.2: Regalis Piece resolution limit — at most once per game per player
    const isRegalis = Boolean(def.isRegalisPiece);
    const blockedByRegalisLimit = isRegalis && p.regalisResolvedThisGame >= 1;
    if (blockedByRegalisLimit) {
      emitEvent(
        state,
        'REGALIS_LIMIT_REACHED',
        player,
        `Cannot resolve ${def.name}: already resolved a Regalis Piece this game (CR 14.51.2.2).`,
        { ruleId: '14.51.2.2', causeCardUid: card.uid, causeCardName: def.name },
      );
    } else if (def.status === 'verified') {
      if (isRegalis) p.regalisResolvedThisGame += 1;
      for (const ab of def.abilities) {
        if (ab.type !== 'order') continue;
        if (!ab.activeZones.some((z) => z === 'ALL' || z === fromZone)) continue;
        const isFree = Boolean(
          ab.freeIfCondition && evaluateCondition(state, card, ab.freeIfCondition, undefined, { fromZone }),
        );
        const condsOk =
          isFree ||
          ab.conditions.every((cond) => evaluateCondition(state, card, cond, undefined, { fromZone }));
        const effectiveCosts = isFree ? [] : ab.costs;
        if (condsOk && canPayAllCosts(state, card, effectiveCosts)) {
          const ctx: ExecutionContext = {
            sourceCardUid: card.uid,
            sourceCardName: def.name,
            abilityId: ab.id,
            fromZone,
          };
          const chooseEff = state.interactivePrompts
            ? ab.effects.find((e) => 'target' in e && e.target.kind === 'choose')
            : undefined;
          if (chooseEff && 'target' in chooseEff && chooseEff.target.kind === 'choose') {
            const sel = chooseEff.target;
            const pool = resolveCandidateTargets(state, card, { ...sel, kind: 'all' }, ctx);
            if (pool.length > sel.max || (sel.upTo && pool.length > 0)) {
              const abDesc = describeSpecificAbility(def, ab);
              const attackedSet = new Set(state.battle.attackedUnitUids);
              state.pendingDecision = {
                id: nextUid(state, 'dec'),
                player,
                kind: 'chooseTargets',
                title: `${def.name} ${abDesc.badge}: Choose ${sel.upTo ? `up to ${Math.min(sel.max, pool.length)} target(s) (or Skip)` : `${Math.min(sel.max, pool.length)} target(s)`} — ${abDesc.shortSummary}`,
                sourceCardUid: card.uid,
                sourceCardName: def.name,
                ruleId: '11.8.4',
                minChoices: sel.upTo ? 0 : Math.min(sel.min, pool.length),
                maxChoices: Math.min(sel.max, pool.length),
                options: pool.map((u) => {
                  const tc = state.cards[u]!;
                  const atkTag = attackedSet.has(u) ? ' ★ BEING ATTACKED' : '';
                  return {
                    id: u,
                    label: `${state.registry[tc.defId]?.name ?? u} (${tc.circleId ?? tc.zone}${atkTag})`,
                    cardUid: u,
                    circleId: tc.circleId ?? undefined,
                  };
                }),
                continuation: {
                  kind: 'orderTargets',
                  sourceCardUid: card.uid,
                  ability: ab,
                  fromZone,
                  effectiveCosts,
                  orderCardSubType: def.subType,
                },
              };
              return;
            }
          }
          const costPaused = payCostsWithPrompts(state, card, effectiveCosts, ctx, {
            remainingEffects: ab.effects,
            abilityToMarkUsed: ab,
            orderCardSubType: def.subType,
          });
          if (costPaused) return;
          for (let i = 0; i < ab.effects.length; i++) {
            const paused = executeEffectPrimitive(state, card, ab.effects[i]!, ctx, {
              remainingEffects: ab.effects.slice(i + 1),
              abilityToMarkUsed: ab,
            });
            if (paused) {
              finalizeOrderCardZone(state, action.cardUid, player, def.subType);
              return;
            }
          }
        }
      }
    } else {
      emitEvent(
        state,
        'MANUAL_CARD_NOTICE',
        player,
        `Order ${def.name} [${def.status}] played — resolve manual text via Manual Panel.`,
        { causeCardUid: card.uid, causeCardName: def.name },
      );
    }

    finalizeOrderCardZone(state, action.cardUid, player, def.subType);
    settle(state);
    return;
  }

  if (action.type === 'ACTIVATE_ABILITY') {
    const card = state.cards[action.cardUid]!;
    const def = state.registry[card.defId]!;
    const ab = def.abilities.find((a) => a.id === action.abilityId)!;
    const ctx = {
      sourceCardUid: card.uid,
      sourceCardName: def.name,
      abilityId: ab.id,
    };

    const chooseEff = ab.effects.find((e) => 'target' in e && e.target.kind === 'choose');
    if (chooseEff && 'target' in chooseEff && chooseEff.target.kind === 'choose') {
      const sel = chooseEff.target;
      const pool = resolveCandidateTargets(state, card, { ...sel, kind: 'all' }, ctx);
      if (pool.length > sel.max || (sel.upTo && pool.length > 0)) {
        const abDesc = describeSpecificAbility(def, ab);
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player,
          kind: 'chooseTargets',
          title: `${def.name} ${abDesc.badge}: Choose ${sel.upTo ? `up to ${Math.min(sel.max, pool.length)} target(s) (or Skip)` : `${Math.min(sel.max, pool.length)} target(s)`} — ${abDesc.shortSummary}`,
          sourceCardUid: card.uid,
          sourceCardName: def.name,
          ruleId: '11.8.4',
          minChoices: sel.upTo ? 0 : Math.min(sel.min, pool.length),
          maxChoices: Math.min(sel.max, pool.length),
          options: pool.map((u) => ({
            id: u,
            label: `${state.registry[state.cards[u]!.defId]!.name} (${state.cards[u]!.circleId ?? state.cards[u]!.zone})`,
            cardUid: u,
            circleId: state.cards[u]!.circleId ?? undefined,
          })),
          continuation: { kind: 'actTargets', sourceCardUid: card.uid, ability: ab },
        };
        return;
      }
    }

    const costPaused = payCostsWithPrompts(state, card, ab.costs, ctx, {
      remainingEffects: ab.effects,
      abilityToMarkUsed: ab,
    });
    if (costPaused) return;
    for (let i = 0; i < ab.effects.length; i++) {
      const paused = executeEffectPrimitive(state, card, ab.effects[i]!, ctx, {
        remainingEffects: ab.effects.slice(i + 1),
        abilityToMarkUsed: ab,
      });
      if (paused) return;
    }
    markAbilityUsed(state, card, ab);
    p.totalAbilitiesActivatedThisGame = (p.totalAbilitiesActivatedThisGame ?? 0) + 1;
    emitEvent(state, 'ABILITY_RESOLVED', player, `${def.name}'s ACT ability resolved.`, {
      ruleId: '11.1.1.1',
      causeCardUid: card.uid,
      causeCardName: def.name,
      causeAbilityId: ab.id,
    });
    settle(state);
    if (state.winner || state.pendingDecision) return;
    if (state.phase === 'battle' && state.battleStep === 'attack' && state.battle.awaitingGuardStep) {
      state.battle.awaitingGuardStep = false;
      state.battleStep = 'guard';
      queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'guard', whoseTurn: 'opponent' });
      settle(state);
    }
    return;
  }

  if (action.type === 'CHOOSE_TO_ATTACK') {
    if (!action.shouldAttack) {
      advanceToEndPhase(state);
      return;
    }
    state.battleStep = 'attack';
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'attack', whoseTurn: 'self' });
    settle(state);
    return;
  }

  if (action.type === 'DECLARE_ATTACK') {
    const atkCard = state.cards[action.attackerUid]!;
    const tgtCard = state.cards[action.targetUid]!;
    atkCard.orientation = 'rest';
    if (atkCard.legionRole === 'leader' && atkCard.legionPartnerUid && state.cards[atkCard.legionPartnerUid]) {
      state.cards[atkCard.legionPartnerUid]!.orientation = 'rest';
    }
    state.battle.battleNumberThisTurn += 1;
    p.attacksThisTurn = (p.attacksThisTurn ?? 0) + 1;
    p.totalAttacksThisGame = (p.totalAttacksThisGame ?? 0) + 1;
    if (atkCard.isDominated && atkCard.dominatingPlayer) {
      const domP = state.players[atkCard.dominatingPlayer];
      domP.dominatedAttackedThisTurn = true;
      domP.dominatedAttackerUidsThisTurn = [...(domP.dominatedAttackerUidsThisTurn ?? []), atkCard.uid];
    }
    state.battle.attackingUnitUid = action.attackerUid;
    state.battle.attackedUnitUids = [action.targetUid];
    state.battle.boostingUnitUid = action.boosterUid ?? null;
    if (action.boosterUid && state.cards[action.boosterUid]) {
      state.cards[action.boosterUid]!.orientation = 'rest';
    }

    emitEvent(
      state,
      'ATTACK_DECLARED',
      player,
      `${state.registry[atkCard.defId]?.name ?? action.attackerUid} attacks ${state.registry[tgtCard.defId]?.name ?? action.targetUid}!`,
      { ruleId: '10.4.1', causeCardUid: action.attackerUid },
    );

    const tgtKind = tgtCard.zone === 'vanguardCircle' ? 'vanguard' : 'rearGuard';
    queueAutoTriggers(state, {
      event: 'WHEN_ATTACKS',
      subjectCardUid: action.attackerUid,
      controller: player,
      attackTargetKind: tgtKind,
      subjectDominated: atkCard.isDominated,
    });
    queueAutoTriggers(state, {
      event: 'WHEN_ATTACKED',
      subjectCardUid: action.targetUid,
      controller: tgtCard.controller,
    });
    if (action.boosterUid) {
      queueAutoTriggers(state, {
        event: 'WHEN_BOOSTS',
        subjectCardUid: action.boosterUid,
        controller: player,
      });
      queueAutoTriggers(state, {
        event: 'WHEN_BOOSTED',
        subjectCardUid: action.attackerUid,
        controller: player,
      });
    }

    state.battle.awaitingGuardStep = true;
    settle(state);
    if (state.winner || state.pendingDecision) return;

    state.battle.awaitingGuardStep = false;
    state.battleStep = 'guard';
    queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'guard', whoseTurn: 'opponent' });
    settle(state);
    return;
  }

  if (action.type === 'GUARD_CALL') {
    moveCard(state, action.cardUid, 'guardianCircle', player, 'guard_call', {
      toCircleId: 'GC',
      guardTargetUid: action.guardTargetUid ?? state.battle.attackedUnitUids[0] ?? null,
      guardOriginZone: 'hand',
      guardOriginCircleId: null,
      isCallOrRide: true,
      ruleId: '10.5.1.2.2',
    });
    queueAutoTriggers(state, {
      event: 'WHEN_PLACED',
      subjectCardUid: action.cardUid,
      controller: player,
      fromZone: 'hand',
      toZone: 'guardianCircle',
    });
    settle(state);
    return;
  }

  if (action.type === 'RETURN_GUARDIAN') {
    const gcCard = state.cards[action.cardUid]!;
    const origZone = gcCard.guardOriginZone;
    const origCircle = gcCard.guardOriginCircleId;
    // Remove pending triggers / battle modifiers sourced by this accidentally placed guardian
    state.standbyAutos = state.standbyAutos.filter((a) => a.sourceCardUid !== action.cardUid);
    state.modifiers = state.modifiers.filter(
      (m) => !(m.sourceCardUid === action.cardUid && m.duration === 'battle'),
    );
    if (origZone === 'rearGuardCircle' && origCircle) {
      moveCard(state, action.cardUid, 'rearGuardCircle', player, 'return_guardian', {
        toCircleId: origCircle,
        orientation: 'rest',
        ruleId: '10.5.1.2.4',
      });
    } else {
      moveCard(state, action.cardUid, 'hand', player, 'return_guardian', {
        ruleId: '10.5.1.2.2',
      });
      if (p.calledToFieldOrGCThisTurn > 0) {
        p.calledToFieldOrGCThisTurn -= 1;
      }
    }
    emitEvent(
      state,
      'GUARDIAN_RETURNED',
      player,
      `${state.registry[gcCard.defId]?.name ?? action.cardUid} returned from Guardian Circle to ${origZone === 'rearGuardCircle' ? origCircle : 'hand'}.`,
      { causeCardUid: action.cardUid },
    );
    settle(state);
    return;
  }

  if (action.type === 'G_GUARDIAN') {
    for (const dUid of action.discardUids) {
      moveCard(state, dUid, 'drop', player, 'g_guardian_cost', { ruleId: '14.16' });
    }
    moveCard(state, action.gCardUid, 'guardianCircle', player, 'g_guardian_call', {
      toCircleId: 'GC',
      facing: 'faceUp',
      guardTargetUid: action.guardTargetUid ?? state.battle.attackedUnitUids[0] ?? null,
      isCallOrRide: true,
      ruleId: '10.5.1.2.3',
    });
    queueAutoTriggers(state, {
      event: 'WHEN_PLACED',
      subjectCardUid: action.gCardUid,
      controller: player,
      fromZone: 'gZone',
      toZone: 'guardianCircle',
    });
    settle(state);
    return;
  }

  if (action.type === 'INTERCEPT') {
    const ic = state.cards[action.unitUid]!;
    const circle = ic.circleId ? p.circles[ic.circleId] : undefined;
    const protectIIBonus = circle?.markers.reduce((acc, m) => acc + (m.interceptShieldBonus ?? 0), 0) ?? 0;

    moveCard(state, action.unitUid, 'guardianCircle', player, 'intercept', {
      toCircleId: 'GC',
      orientation: 'rest',
      guardTargetUid: action.guardTargetUid ?? state.battle.attackedUnitUids[0] ?? null,
      guardOriginZone: 'rearGuardCircle',
      guardOriginCircleId: ic.circleId,
      ruleId: '10.5.1.2.4',
    });
    if (protectIIBonus > 0) {
      state.modifiers.push({
        id: nextUid(state, 'pii'),
        sourceCardUid: action.unitUid,
        sourceCardName: 'Imaginary Gift: Protect II',
        sourceAbilityId: 'protect-ii-intercept',
        ruleId: '16.3.1.6.2',
        kind: 'shield',
        value: protectIIBonus,
        duration: 'battle',
        timestamp: state.nextSeq,
        appliesToAllInCircle: false,
      });
    }
    queueAutoTriggers(state, {
      event: 'WHEN_INTERCEPTS',
      subjectCardUid: action.unitUid,
      controller: player,
    });
    settle(state);
    return;
  }

  if (action.type === 'PASS_STEP') {
    if (state.phase === 'ride') {
      advanceToStrideOrMain(state);
      return;
    }
    if (state.phase === 'stride') {
      advanceToMainPhase(state);
      return;
    }
    if (state.phase === 'main') {
      advanceToBattleOrEnd(state);
      return;
    }
    if (state.phase === 'battle' && state.battleStep === 'attack') {
      advanceToEndPhase(state);
      return;
    }
    if (state.phase === 'battle' && state.battleStep === 'guard') {
      const atkUid = state.battle.attackingUnitUid;
      const atkCard = atkUid ? state.cards[atkUid] : undefined;
      // CR 7.39.7: A dominated Vanguard STILL performs Drive Checks (from dominating player's deck)!
      if (atkUid && atkCard && atkCard.zone === 'vanguardCircle') {
        state.battleStep = 'drive';
        state.battle.driveUnitUid = atkUid;
        state.battle.driveChecksRemaining = getComputedCardInfo(state, atkUid).drive;
        state.battle.driveChecksResolved = 0;
        queueAutoTriggers(state, { event: 'PHASE_START', phase: 'battle', step: 'drive', whoseTurn: 'self' });
        settle(state);
        if (state.winner || state.pendingDecision) return;
        continueDriveStep(state);
      } else {
        advanceToDamageStep(state);
      }
    }
  }
}
