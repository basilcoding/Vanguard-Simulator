import type {
  CardInstance,
  Facing,
  GameState,
  Orientation,
  PlayerId,
  ZoneName,
} from '@vanguard/schema';
import { emitEvent } from './events.js';
import { queueAutoTriggers } from './trigger-matcher.js';

export function pushPublicReveal(
  state: GameState,
  item: NonNullable<GameState['lastPublicReveal']>,
): void {
  state.lastPublicReveal = item;
  const q = state.publicRevealQueue ? [...state.publicRevealQueue, item] : [item];
  state.publicRevealQueue = q.length > 15 ? q.slice(q.length - 15) : q;
}

export interface MoveCardOptions {
  toCircleId?: string;
  position?: 'top' | 'bottom';
  orientation?: Orientation;
  facing?: Facing;
  preserveOrientation?: boolean;
  isStrideOrHeartTransition?: boolean;
  isCallOrRide?: boolean;
  isStrideCost?: boolean;
  isRideDeckDiscard?: boolean;
  bindPileId?: string;
  guardTargetUid?: string | null;
  guardOriginZone?: 'hand' | 'rearGuardCircle' | null;
  guardOriginCircleId?: string | null;
  ruleId?: string;
  causeCardUid?: string;
  causeCardName?: string;
  causeAbilityId?: string;
}

function isCircleZone(zone: ZoneName): boolean {
  return zone === 'vanguardCircle' || zone === 'rearGuardCircle' || zone === 'guardianCircle';
}

function isPseudoEraseZone(def: GameState['registry'][string], targetZone: ZoneName): boolean {
  if (def.specialType === 'protect') {
    return targetZone !== 'hand' && targetZone !== 'guardianCircle';
  }
  if (def.specialType === 'ticket') {
    return targetZone !== 'hand' && targetZone !== 'orderArea';
  }
  if (def.isToken) {
    if (def.mainType === 'order') {
      return targetZone !== 'orderZone';
    }
    return (
      targetZone !== 'vanguardCircle' &&
      targetZone !== 'rearGuardCircle' &&
      targetZone !== 'guardianCircle'
    );
  }
  if (def.mainType === 'crest' || def.mainType === 'rideDeckCrest') {
    return targetZone !== 'crest';
  }
  return false;
}

function detachFromCurrentZone(state: GameState, card: CardInstance): void {
  const ownerState = state.players[card.owner];
  if (isCircleZone(card.zone)) {
    const circleId = card.circleId ?? (card.zone === 'vanguardCircle' ? 'VC' : 'GC');
    const circle = state.players[card.controller].circles[circleId] ?? ownerState.circles[circleId];
    if (circle) {
      circle.unitUids = circle.unitUids.filter((u) => u !== card.uid);
    }
  } else {
    const key = card.zone as keyof typeof ownerState.zoneOrder;
    const list = ownerState.zoneOrder[key];
    if (list) {
      ownerState.zoneOrder[key] = list.filter((u) => u !== card.uid);
    }
  }
}

/**
 * moveCard is the SOLE choke point allowed to change a card's zone or circle.
 * @rule 4.1.8 @rule 4.1.13 @rule 4.3.2.3 @rule 4.4.2 @rule 4.4.3 @rule 4.9.2 @rule 4.18.4 @rule 15.2.4.2
 */
export function moveCard(
  state: GameState,
  uid: string,
  requestedZone: ZoneName,
  requestedOwner: PlayerId | undefined,
  reason: string,
  opts?: MoveCardOptions,
): CardInstance | null {
  const card = state.cards[uid];
  if (!card) {
    throw new Error(`moveCard: unknown card uid ${uid}`);
  }
  const def = state.registry[card.defId];
  if (!def) {
    throw new Error(`moveCard: missing registry definition ${card.defId}`);
  }

  const fromZone = card.zone;
  const fromCircleId = card.circleId;

  // @rule 4.1.13: Card cannot move to another player's non-imprisoned zone; default to owner's zone
  let targetOwner: PlayerId = requestedOwner ?? card.owner;
  if (targetOwner !== card.owner && requestedZone !== 'orderZone') {
    targetOwner = card.owner;
  }

  let targetZone: ZoneName = requestedZone;
  let targetFacing: Facing | undefined = opts?.facing;

  // @rule 4.4.2: G units leaving circles to non-circle zones go face up to owner's G zone
  if (
    def.subType === 'G' &&
    !opts?.isStrideOrHeartTransition &&
    !(isCircleZone(fromZone) && targetZone === 'rearGuardCircle') &&
    !(fromZone === 'gZone' && isCircleZone(targetZone)) &&
    targetZone !== 'gZone'
  ) {
    targetZone = 'gZone';
    targetOwner = card.owner;
    targetFacing = 'faceUp';
  }

  // @rule 4.4.3: Order cards moving to any circle go to drop instead (unless arms/music)
  if (
    def.mainType === 'order' &&
    isCircleZone(targetZone) &&
    def.subType !== 'arms' &&
    def.subType !== 'music'
  ) {
    targetZone = 'drop';
    targetOwner = card.owner;
  }

  // @rule 4.18.4: Ride-deck origin cards moving to deck go face up to ride deck instead
  if (card.originatedInRideDeck && targetZone === 'deck') {
    targetZone = 'rideDeck';
    targetOwner = card.owner;
    targetFacing = 'faceUp';
  }

  const fromOwner = card.controller;
  detachFromCurrentZone(state, card);

  // @rule 15.2.4.2: Pseudo-cards entering erase zones are immediately erased
  if (isPseudoEraseZone(def, targetZone)) {
    delete state.cards[uid];
    state.tokensErasedCount += 1;
    state.modifiers = state.modifiers.filter((m) => m.sourceCardUid !== uid);
    emitEvent(state, 'PSEUDO_CARD_ERASED', card.controller, `${def.name} was erased (${reason}).`, {
      ruleId: '15.2.4.2',
      causeCardUid: opts?.causeCardUid ?? uid,
      causeCardName: opts?.causeCardName ?? def.name,
      causeAbilityId: opts?.causeAbilityId,
      payload: { uid, defId: def.id, fromZone, requestedZone: targetZone, reason },
    });
    return null;
  }

  const movingCircleToCircle = isCircleZone(fromZone) && isCircleZone(targetZone);

  // @rule 4.1.8: Leaving circles resets field-only identity & field states
  if (!movingCircleToCircle) {
    card.isHeart = false;
    card.heartOfUid = null;
    card.isOriginalDress = false;
    card.outerDressUid = null;
    card.legionRole = 'none';
    card.legionPartnerUid = null;
    card.isLocked = false;
    card.isDeleted = false;
    card.isDominated = false;
    card.dominatingPlayer = null;
    card.placedByAbilityOf = null;
    card.guardTargetUid = null;
    card.specialStates = [];
    card.abilityUsesThisTurn = {};
    // Remove non-game modifiers tied to this card or THIS player's circle (never wipe opponent's same-named circle or Persona Ride front-row effect!)
    state.modifiers = state.modifiers.filter((m) => {
      if (m.duration === 'game') return true;
      if (m.sourceAbilityId === 'persona-ride') return true;
      if (m.sourceCardUid === uid) return false;
      if (
        fromCircleId &&
        m.circleId === fromCircleId &&
        (m.circleOwner === undefined || m.circleOwner === fromOwner)
      ) {
        return false;
      }
      return true;
    });
  }

  card.controller = targetOwner;
  card.zone = targetZone;
  card.zoneEntryTimestamp = state.nextSeq;
  if (isCircleZone(targetZone) && !isCircleZone(fromZone)) {
    card.fieldEntryTimestamp = state.nextSeq;
  }

  // Default orientation per 4.9.2.3.1, 4.9.2.5.1, 4.9.2.5.2, 4.9.2.4.1
  if (opts?.orientation) {
    card.orientation = opts.orientation;
  } else if (opts?.preserveOrientation && fromZone === 'rearGuardCircle' && targetZone === 'rearGuardCircle') {
    // Keep existing orientation (4.9.2.5.2)
  } else if (targetZone === 'guardianCircle') {
    card.orientation = 'rest';
  } else if (targetZone === 'vanguardCircle' && !opts?.isStrideOrHeartTransition) {
    card.orientation = 'stand';
  } else if (targetZone === 'rearGuardCircle') {
    card.orientation = 'stand';
  } else {
    card.orientation = 'stand';
  }

  // Facing rules per Section 4
  if (targetFacing) {
    card.facing = targetFacing;
  } else if (
    targetZone === 'deck' ||
    targetZone === 'hand' ||
    targetZone === 'rideDeck'
  ) {
    card.facing = targetZone === 'hand' ? 'faceUp' : 'faceDown';
  } else if (targetZone === 'gZone') {
    card.facing = def.subType === 'G' && isCircleZone(fromZone) ? 'faceUp' : card.facing;
  } else if (targetZone !== 'bind' && targetZone !== 'damage') {
    card.facing = 'faceUp';
  }

  card.bindPileId = targetZone === 'bind' ? (opts?.bindPileId ?? 'default') : null;
  if (targetZone === 'guardianCircle') {
    card.guardTargetUid = opts?.guardTargetUid ?? card.guardTargetUid;
    card.guardOriginZone = opts?.guardOriginZone ?? card.guardOriginZone ?? null;
    card.guardOriginCircleId = opts?.guardOriginCircleId ?? card.guardOriginCircleId ?? null;
  } else {
    card.guardTargetUid = null;
    card.guardOriginZone = null;
    card.guardOriginCircleId = null;
  }

  // Place into destination container
  const destPlayer = state.players[targetOwner];
  if (isCircleZone(targetZone)) {
    const circleId =
      opts?.toCircleId ??
      (targetZone === 'vanguardCircle' ? 'VC' : targetZone === 'guardianCircle' ? 'GC' : 'RC_LF');
    const circle = destPlayer.circles[circleId];
    if (!circle) {
      throw new Error(`moveCard: destination circle ${circleId} does not exist for ${targetOwner}`);
    }
    card.circleId = circleId;
    circle.unitUids.push(uid);
  } else {
    card.circleId = null;
    const key = targetZone as keyof typeof destPlayer.zoneOrder;
    const list = destPlayer.zoneOrder[key];
    if (opts?.position === 'top') {
      list.unshift(uid);
    } else {
      list.push(uid);
    }
  }

  if (targetZone === 'soul' && fromZone !== 'vanguardCircle' && reason !== 'ride_soul' && reason !== 'ride_heart_soul') {
    destPlayer.putIntoSoulNonRideThisTurn += 1;
  }
  if (targetZone === 'soul' && state.phase === 'end') {
    destPlayer.putIntoSoulDuringEndPhase += 1;
  }
  if (
    opts?.isCallOrRide &&
    (targetZone === 'rearGuardCircle' || targetZone === 'guardianCircle')
  ) {
    destPlayer.calledToFieldOrGCThisTurn += 1;
  }
  if (
    opts?.isCallOrRide &&
    fromZone === 'soul' &&
    targetZone === 'rearGuardCircle'
  ) {
    destPlayer.calledFromSoulThisTurn += 1;
    if (state.phase === 'battle') {
      destPlayer.calledFromSoulDuringBattlePhase += 1;
    }
  }

  // Record synchronized public/private card reveal queue for BOTH players' screens
  if (
    reason !== 'setup_initial_hand' &&
    reason !== 'setup_first_vanguard' &&
    reason !== 'mulligan_draw' &&
    reason !== 'mulligan_return' &&
    reason !== 'return_guardian'
  ) {
    const rev = (
      kind: NonNullable<GameState['lastPublicReveal']>['kind'],
      contextLabel: string,
      privateToOwner = false,
    ) => {
      pushPublicReveal(state, {
        id: `rev-${state.nextSeq}-${(state.publicRevealQueue?.length ?? 0) + 1}`,
        owner: targetOwner,
        kind,
        defId: def.id,
        cardName: def.name,
        triggerIcon: def.triggerIcon,
        contextLabel,
        privateToOwner,
      });
    };
    if (reason === 'normal_draw') rev('draw', 'Draw Phase', true);
    else if (reason === 'draw_trigger') rev('draw', 'Draw Trigger', true);
    else if (reason === 'over_trigger_draw') rev('draw', 'Over Trigger Draw', true);
    else if (reason === 'persona_ride_draw') rev('draw', 'Persona Ride Draw', true);
    else if (reason === 'accel_ii_draw') rev('draw', 'Accel II Draw', true);
    else if (reason === 'draw_effect') rev('draw', opts?.causeCardName ?? 'Card Effect', true);
    else if (reason === 'normal_ride') rev('ride', 'Ride');
    else if (reason === 'stride') rev('stride', 'Stride');
    else if (reason === 'normal_call' || reason === 'superior_call' || reason === 'look_top_call') rev('call', 'Call to RC');
    else if (reason === 'guard_call') rev('guard', 'Guardian Call');
    else if (reason === 'g_guardian_call') rev('guard', 'G-Guardian');
    else if (reason === 'intercept') rev('guard', 'Intercept');
    else if (reason === 'play_order') rev('order', 'Order Played');
    else if (reason === 'heal_trigger') rev('heal', 'Heal Trigger');
    else if (reason === 'soul_blast_cost') rev('soulBlast', `Soul-Blast (${opts?.causeCardName ?? 'Cost'})`);
    else if (reason === 'soul_charge') rev('soulCharge', `Soul-Charge (${opts?.causeCardName ?? 'Effect'})`);
  }

  emitEvent(
    state,
    'CARD_MOVED',
    opts?.causeCardUid ? state.cards[opts.causeCardUid]?.controller ?? targetOwner : targetOwner,
    `${def.name} moved ${fromZone} -> ${targetZone} (${reason}).`,
    {
      ruleId: opts?.ruleId ?? '4.1.8',
      causeCardUid: opts?.causeCardUid ?? uid,
      causeCardName: opts?.causeCardName ?? def.name,
      causeAbilityId: opts?.causeAbilityId,
      payload: {
        uid,
        defId: def.id,
        owner: card.owner,
        fromZone,
        fromCircleId,
        toZone: targetZone,
        toCircleId: card.circleId,
        reason,
      },
    },
  );

  if (reason === 'return_guardian') {
    return card;
  }

  queueAutoTriggers(state, {
    event: 'CARD_MOVED',
    subjectCardUid: uid,
    controller: targetOwner,
    fromZone,
    toZone: targetZone,
    isStrideCost: opts?.isStrideCost,
    isRideDeckDiscard: opts?.isRideDeckDiscard,
  });

  if (fromZone === 'deck' && targetZone === 'hand' && reason.includes('draw')) {
    destPlayer.drawnThisTurn = (destPlayer.drawnThisTurn ?? 0) + 1;
    queueAutoTriggers(state, {
      event: 'WHEN_DRAWS',
      subjectCardUid: uid,
      controller: targetOwner,
      fromZone,
      toZone: targetZone,
    });
  } else if (fromZone === 'hand' && targetZone === 'drop' && reason.includes('discard')) {
    destPlayer.discardedThisTurn = (destPlayer.discardedThisTurn ?? 0) + 1;
    queueAutoTriggers(state, {
      event: 'WHEN_DISCARDED',
      subjectCardUid: uid,
      controller: targetOwner,
      fromZone,
      toZone: targetZone,
    });
  } else if (isCircleZone(fromZone) && targetZone === 'drop' && reason.includes('retire')) {
    if (reason === 'retire_effect') {
      const actorPid = opts?.causeCardUid ? (state.cards[opts.causeCardUid]?.controller ?? targetOwner) : targetOwner;
      state.players[actorPid].retiredByEffectThisTurn = (state.players[actorPid].retiredByEffectThisTurn ?? 0) + 1;
    }
    queueAutoTriggers(state, {
      event: 'WHEN_RETIRED',
      subjectCardUid: uid,
      controller: targetOwner,
      fromZone,
      toZone: targetZone,
    });
  } else if (targetZone === 'bind' && fromZone !== 'bind') {
    destPlayer.boundThisTurn = (destPlayer.boundThisTurn ?? 0) + 1;
    queueAutoTriggers(state, {
      event: 'WHEN_BOUND',
      subjectCardUid: uid,
      controller: targetOwner,
      fromZone,
      toZone: targetZone,
    });
  }

  return card;
}
