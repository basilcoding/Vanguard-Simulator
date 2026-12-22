import type { GameState, PlayerId } from '@vanguard/schema';

export interface InvariantViolation {
  code: string;
  message: string;
}

export function snapshotState(state: GameState): GameState {
  const clonePlayer = (p: GameState['players']['p0']): GameState['players']['p0'] => ({
    ...p,
    chosenGiftVariantByClan: { ...p.chosenGiftVariantByClan },
    pendingGifts: p.pendingGifts.map((g) => ({ ...g })),
    dominatedAttackerUidsThisTurn: [...(p.dominatedAttackerUidsThisTurn ?? [])],
    zoneOrder: {
      deck: [...p.zoneOrder.deck],
      hand: [...p.zoneOrder.hand],
      drop: [...p.zoneOrder.drop],
      soul: [...p.zoneOrder.soul],
      damage: [...p.zoneOrder.damage],
      bind: [...p.zoneOrder.bind],
      trigger: [...p.zoneOrder.trigger],
      gZone: [...p.zoneOrder.gZone],
      gauge: [...p.zoneOrder.gauge],
      orderArea: [...p.zoneOrder.orderArea],
      orderZone: [...p.zoneOrder.orderZone],
      rideDeck: [...p.zoneOrder.rideDeck],
      crest: [...p.zoneOrder.crest],
      callCostZone: [...p.zoneOrder.callCostZone],
      removed: [...p.zoneOrder.removed],
    },
    circles: Object.fromEntries(
      Object.entries(p.circles).map(([cid, c]) => [
        cid,
        {
          ...c,
          unitUids: [...c.unitUids],
          markers: c.markers.map((m) => ({ ...m })),
        },
      ]),
    ),
  });

  const cards: GameState['cards'] = {};
  for (const [uid, c] of Object.entries(state.cards)) {
    cards[uid] = {
      ...c,
      specialStates: [...c.specialStates],
      abilityUsesThisTurn: { ...c.abilityUsesThisTurn },
      abilityUsesThisGame: { ...c.abilityUsesThisGame },
    };
  }

  return {
    ...state,
    players: {
      p0: clonePlayer(state.players.p0),
      p1: clonePlayer(state.players.p1),
    },
    cards,
    modifiers: state.modifiers.map((m) => ({ ...m })),
    standbyAutos: state.standbyAutos.map((a) => ({ ...a, eventContext: { ...a.eventContext } })),
    battle: {
      ...state.battle,
      attackedUnitUids: [...state.battle.attackedUnitUids],
      attackHitUids: [...state.battle.attackHitUids],
    },
    extraTurnQueue: state.extraTurnQueue ? [...state.extraTurnQueue] : undefined,
    pendingDecision: state.pendingDecision ? structuredClone(state.pendingDecision) : null,
    publicRevealQueue: state.publicRevealQueue ? state.publicRevealQueue.map((r) => ({ ...r })) : undefined,
    lastPublicReveal: state.lastPublicReveal ? { ...state.lastPublicReveal } : state.lastPublicReveal,
    events: [...state.events],
    registry: { ...state.registry },
  };
}

export function rollbackState(snapshot: GameState): GameState {
  return snapshotState(snapshot);
}

/**
 * Computes a deterministic 32-bit FNV-1a digest of the game state (excluding transient RNG? No, including RNG state & zones!).
 */
export function computeStateHash(state: GameState): string {
  const canonical = JSON.stringify({
    turnNumber: state.turnNumber,
    turnPlayer: state.turnPlayer,
    phase: state.phase,
    battleStep: state.battleStep,
    winner: state.winner,
    rngState: state.rngState,
    players: state.players,
    cards: state.cards,
    modifiers: state.modifiers,
    standbyAutos: state.standbyAutos,
    battle: state.battle,
    pendingDecision: state.pendingDecision,
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Verifies engine invariants after every state transition.
 * @rule 1.2 @rule 4.1.4 @rule 4.9.4 @rule 13.3
 */
export function findInvariantViolations(state: GameState): InvariantViolation[] {
  const violations: InvariantViolation[] = [];
  const seenUids = new Map<string, string>();

  const players: PlayerId[] = ['p0', 'p1'];
  for (const pid of players) {
    const p = state.players[pid];
    if (p.vanguardDamage < 0) {
      violations.push({ code: 'NEGATIVE_VG_DAMAGE', message: `${pid} vanguardDamage < 0` });
    }
    if (p.energy < 0) {
      violations.push({ code: 'NEGATIVE_ENERGY', message: `${pid} energy < 0` });
    }

    // Check zoneOrder lists
    for (const [zoneName, uids] of Object.entries(p.zoneOrder)) {
      for (const uid of uids) {
        if (seenUids.has(uid)) {
          violations.push({
            code: 'DUPLICATE_UID',
            message: `Card ${uid} appears in both ${seenUids.get(uid)} and ${pid}.${zoneName}`,
          });
        }
        seenUids.set(uid, `${pid}.${zoneName}`);
        const card = state.cards[uid];
        if (!card) {
          violations.push({
            code: 'MISSING_CARD_RECORD',
            message: `UID ${uid} in ${pid}.${zoneName} missing from state.cards`,
          });
        } else if (card.zone !== zoneName) {
          violations.push({
            code: 'ZONE_MISMATCH',
            message: `Card ${uid} claims zone=${card.zone} but is in ${pid}.${zoneName}`,
          });
        }
      }
    }

    // Check circles
    for (const [circleId, circle] of Object.entries(p.circles)) {
      let activeNonStackCount = 0;
      for (const uid of circle.unitUids) {
        if (seenUids.has(uid)) {
          violations.push({
            code: 'DUPLICATE_UID',
            message: `Card ${uid} appears in both ${seenUids.get(uid)} and ${pid}.circles.${circleId}`,
          });
        }
        seenUids.set(uid, `${pid}.circles.${circleId}`);
        const card = state.cards[uid];
        if (!card) {
          violations.push({
            code: 'MISSING_CARD_RECORD',
            message: `UID ${uid} in ${pid}.circles.${circleId} missing from state.cards`,
          });
        } else {
          const expectedZone =
            circle.type === 'Vanguard'
              ? 'vanguardCircle'
              : circle.type === 'Guardian'
                ? 'guardianCircle'
                : 'rearGuardCircle';
          if (card.zone !== expectedZone || card.circleId !== circleId) {
            violations.push({
              code: 'CIRCLE_MISMATCH',
              message: `Card ${uid} claims ${card.zone}/${card.circleId}, located at ${expectedZone}/${circleId}`,
            });
          }
          if (!card.isHeart && !card.isOriginalDress && card.legionRole !== 'mate') {
            activeNonStackCount += 1;
          }
        }
      }

      if (circle.type !== 'Guardian' && activeNonStackCount > 1) {
        violations.push({
          code: 'CIRCLE_OVERLOADED',
          message: `Circle ${pid}.${circleId} has ${activeNonStackCount} primary units after settle`,
        });
      }
    }
  }

  // Conservation check: every key in state.cards was seen
  for (const uid of Object.keys(state.cards)) {
    if (!seenUids.has(uid)) {
      violations.push({
        code: 'ORPHAN_CARD',
        message: `Card ${uid} exists in state.cards but not in any zone`,
      });
    }
  }

  const expectedTotal =
    state.initialTotalCardCount + state.tokensCreatedCount - state.tokensErasedCount;
  if (seenUids.size !== expectedTotal) {
    violations.push({
      code: 'CARD_CONSERVATION',
      message: `Expected ${expectedTotal} cards (init ${state.initialTotalCardCount} + created ${state.tokensCreatedCount} - erased ${state.tokensErasedCount}), found ${seenUids.size}`,
    });
  }

  // Strictly increasing event seq
  for (let i = 1; i < state.events.length; i++) {
    if (state.events[i]!.seq <= state.events[i - 1]!.seq) {
      violations.push({
        code: 'NON_MONOTONIC_EVENT_SEQ',
        message: `Event seq ${state.events[i]!.seq} <= ${state.events[i - 1]!.seq}`,
      });
    }
  }

  return violations;
}

export function assertInvariants(state: GameState): void {
  const violations = findInvariantViolations(state);
  if (violations.length > 0) {
    throw new Error(
      `Engine invariant failure: ${violations.map((v) => `[${v.code}] ${v.message}`).join('; ')}`,
    );
  }
}
