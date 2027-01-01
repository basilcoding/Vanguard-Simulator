import type {
  Ability,
  CardInstance,
  Condition,
  GameState,
  PlayerId,
  StandbyAutoAbility,
} from '@vanguard/schema';
import {
  evaluateCondition,
  isAbilityKeywordsSatisfied,
  isAbilityUsageAvailable,
  matchesZoneScope,
} from './computed.js';
import { emitEvent, nextUid } from './events.js';

export interface TriggerEventContext {
  event:
    | 'WHEN_PLACED'
    | 'WHEN_RODE_UPON'
    | 'WHEN_ATTACKS'
    | 'WHEN_ATTACKED'
    | 'WHEN_BOOSTS'
    | 'WHEN_BOOSTED'
    | 'WHEN_INTERCEPTS'
    | 'WHEN_ATTACK_HITS'
    | 'WHEN_ATTACK_DID_NOT_HIT'
    | 'WHEN_END_OF_BATTLE'
    | 'WHEN_STANDS'
    | 'WHEN_RESTS'
    | 'WHEN_RETIRED'
    | 'WHEN_UNLOCKED'
    | 'WHEN_BOUND'
    | 'WHEN_PUT_INTO_G_ZONE'
    | 'CARD_MOVED'
    | 'PHASE_START'
    | 'PHASE_END'
    | 'DAMAGE_RECEIVED'
    | 'DRIVE_TRIGGER_REVEALED'
    | 'WHEN_DELETED'
    | 'WHEN_LOCKED'
    | 'WHEN_TURNED_FACE_UP'
    | 'WHEN_LEGIONS'
    | 'WHEN_OVERDRESSED'
    | 'WHEN_SUNG'
    | 'WHEN_OPERATED'
    | 'WHEN_DOMINATED'
    | 'WHEN_STRIDE'
    | 'WHEN_SHUFFLED'
    | 'WHEN_DRAWS'
    | 'WHEN_DISCARDED'
    | 'WHEN_DAMAGE_TRIGGER_REVEALED'
    | 'WHEN_GAUGE_PUT'
    | 'WHEN_ALCHEMIX'
    | 'WHEN_HARMONY'
    | 'WHEN_TIME_LEAP';
  subjectCardUid?: string;
  controller?: PlayerId;
  fromZone?: string;
  toZone?: string;
  phase?: string;
  step?: string;
  whoseTurn?: 'self' | 'opponent' | 'any';
  triggerType?: string;
  attackTargetKind?: 'vanguard' | 'rearGuard';
  subjectDominated?: boolean;
  isStrideCost?: boolean;
  isRideDeckDiscard?: boolean;
}

function doesAbilityMatchTrigger(
  state: GameState,
  card: CardInstance,
  ab: Ability,
  ctx: TriggerEventContext,
): boolean {
  if (ab.type !== 'auto' || !ab.trigger) return false;
  if (ab.trigger.event !== ctx.event) return false;
  if (ctx.event === 'WHEN_STRIDE' && card.isHeart) {
    if (!ab.activeZones.includes('VC') && !ab.activeZones.includes('ALL')) return false;
  } else if (ctx.event === 'WHEN_RODE_UPON' && card.zone === 'soul') {
    // CR 6.3.5: Previous VG has already moved to soul when WHEN_RODE_UPON fires; match VC/soul/ALL scopes!
    if (
      !ab.activeZones.includes('VC') &&
      !ab.activeZones.includes('soul') &&
      !ab.activeZones.includes('ALL')
    ) {
      return false;
    }
  } else if (!ab.activeZones.some((z) => matchesZoneScope(card, z))) {
    return false;
  }
  if (!isAbilityKeywordsSatisfied(state, card, ab)) return false;

  if (
    ab.trigger.onSelfOnly !== false &&
    ctx.subjectCardUid &&
    (ctx.event === 'WHEN_PLACED' ||
      ctx.event === 'WHEN_RODE_UPON' ||
      ctx.event === 'WHEN_ATTACKS' ||
      ctx.event === 'WHEN_ATTACKED' ||
      ctx.event === 'WHEN_BOOSTS' ||
      ctx.event === 'WHEN_BOOSTED' ||
      ctx.event === 'WHEN_INTERCEPTS' ||
      ctx.event === 'WHEN_ATTACK_HITS' ||
      ctx.event === 'WHEN_ATTACK_DID_NOT_HIT' ||
      ctx.event === 'WHEN_END_OF_BATTLE' ||
      ctx.event === 'WHEN_STANDS' ||
      ctx.event === 'WHEN_RESTS' ||
      ctx.event === 'WHEN_RETIRED' ||
      ctx.event === 'WHEN_UNLOCKED' ||
      ctx.event === 'WHEN_BOUND' ||
      ctx.event === 'WHEN_DELETED' ||
      ctx.event === 'WHEN_LOCKED' ||
      ctx.event === 'WHEN_TURNED_FACE_UP' ||
      ctx.event === 'WHEN_LEGIONS' ||
      ctx.event === 'WHEN_TIME_LEAP' ||
      ctx.event === 'WHEN_DISCARDED' ||
      ctx.event === 'WHEN_GAUGE_PUT' ||
      ctx.event === 'WHEN_PUT_INTO_G_ZONE')
  ) {
    if (ctx.subjectCardUid !== card.uid) return false;
  }
  if (ab.trigger.onSelfOnly === true && ctx.event === 'CARD_MOVED' && ctx.subjectCardUid && ctx.subjectCardUid !== card.uid) {
    return false;
  }

  if (ab.trigger.subjectZone && ctx.subjectCardUid) {
    const sc = state.cards[ctx.subjectCardUid];
    if (!sc || !matchesZoneScope(sc, ab.trigger.subjectZone)) return false;
    // Dominated opponent units are never "your vanguard" or "your rear-guard" unless
    // the trigger explicitly opts in via subjectDominated: true.
    if (
      (ab.trigger.subjectZone === 'VC' || ab.trigger.subjectZone === 'RC') &&
      ab.trigger.controller === 'self' &&
      ab.trigger.subjectDominated === undefined &&
      (ctx.subjectDominated || sc.owner !== card.controller)
    ) {
      return false;
    }
  }
  if (ab.trigger.subjectDominated !== undefined && Boolean(ctx.subjectDominated) !== ab.trigger.subjectDominated) {
    return false;
  }
  if (ab.trigger.isStrideCost !== undefined && Boolean(ctx.isStrideCost) !== ab.trigger.isStrideCost) {
    return false;
  }
  if (ab.trigger.isRideDeckDiscard !== undefined && Boolean(ctx.isRideDeckDiscard) !== ab.trigger.isRideDeckDiscard) {
    return false;
  }
  if (ab.trigger.excludePhase && state.phase === ab.trigger.excludePhase) {
    return false;
  }
  if (ab.trigger.fromZone && ab.trigger.fromZone !== ctx.fromZone) return false;
  if (ab.trigger.toZone && ab.trigger.toZone !== ctx.toZone) return false;
  if (ab.trigger.phase && ab.trigger.phase !== ctx.phase) return false;
  if (ab.trigger.step && ab.trigger.step !== ctx.step) return false;
  if (ab.trigger.triggerType && ab.trigger.triggerType !== ctx.triggerType) return false;
  if (
    ab.trigger.attackTargetKind &&
    ab.trigger.attackTargetKind !== 'any' &&
    ab.trigger.attackTargetKind !== ctx.attackTargetKind
  ) {
    return false;
  }
  if (ab.trigger.whoseTurn === 'self' && state.turnPlayer !== card.controller) return false;
  if (ab.trigger.whoseTurn === 'opponent' && state.turnPlayer === card.controller) return false;
  if (ab.trigger.controller === 'self' && ctx.controller && ctx.controller !== card.controller) {
    return false;
  }
  if (ab.trigger.controller === 'opponent' && ctx.controller && ctx.controller === card.controller) {
    return false;
  }

  // Filter out immutable match-level conditions (e.g., isGoingSecond) and delayed
  // end-of-battle triggers gated on inSpecialState (e.g., Philya ab-2) so they never
  // queue or prompt when they could not actually trigger.
  if (!passesStaticTriggerCondition(state, card, ab)) {
    return false;
  }

  return true;
}

function passesStaticTriggerCondition(
  state: GameState,
  card: CardInstance,
  ab: Ability,
): boolean {
  const checkCond = (c: Condition): boolean => {
    if (c.check === 'isGoingSecond') return evaluateCondition(state, card, c);
    if (
      ab.trigger?.event === 'WHEN_END_OF_BATTLE' &&
      (c.check === 'inSpecialState' ||
        c.check === 'isAttackingUnit' ||
        c.check === 'isAttackedUnit' ||
        c.check === 'isBoosted')
    ) {
      return evaluateCondition(state, card, c);
    }
    if (c.check === 'allOf') return c.conditions.every(checkCond);
    return true;
  };
  return ab.conditions.every(checkCond);
}

/**
 * Queues active AUTO abilities onto standbyAutos per CR 11.9.2.
 * @rule 11.9.2 @rule 14.2.3.2
 */
export function queueAutoTriggers(state: GameState, ctx: TriggerEventContext): void {
  const pids: PlayerId[] = ['p0', 'p1'];
  for (const pid of pids) {
    const p = state.players[pid];
    const candidateUids = [
      ...Object.values(p.circles).flatMap((c) => c.unitUids),
      ...p.zoneOrder.crest,
      ...p.zoneOrder.orderZone,
      ...p.zoneOrder.drop,
      ...p.zoneOrder.soul,
      ...p.zoneOrder.bind,
      ...p.zoneOrder.hand,
    ];
    for (const uid of candidateUids) {
      const card = state.cards[uid];
      if (!card || card.isLocked || card.isDeleted) continue;
      if (card.isHeart && ctx.event !== 'WHEN_RODE_UPON' && ctx.event !== 'WHEN_STRIDE') continue;
      // Shiranui "Oboro" Crest: during opponent's turn, dominated / opponent-placed units lose AUTO abilities
      const oppPid: PlayerId = card.controller === 'p0' ? 'p1' : 'p0';
      if (
        state.turnPlayer === oppPid &&
        (card.isDominated || card.placedByAbilityOf === oppPid) &&
        state.players[oppPid].zoneOrder.crest.some((cu) =>
          /shiranui\s*["']?oboro["']?/i.test(state.registry[state.cards[cu]?.defId ?? '']?.name ?? ''),
        )
      ) {
        continue;
      }
      const def = state.registry[card.defId];
      if (!def) continue;

      if (def.status !== 'verified') {
        if (def.verbatimText.trim().length > 0 && ctx.subjectCardUid === uid) {
          emitEvent(
            state,
            'MANUAL_CARD_NOTICE',
            pid,
            `${def.name} [${def.status}] has unverified skill text — resolve via Manual Panel if applicable.`,
            {
              causeCardUid: uid,
              causeCardName: def.name,
              payload: { status: def.status, verbatimText: def.verbatimText },
            },
          );
        }
        continue;
      }

      for (const ab of def.abilities) {
        if (!doesAbilityMatchTrigger(state, card, ab, ctx)) continue;
        if (!isAbilityUsageAvailable(state, card, ab)) continue;

        const standby: StandbyAutoAbility = {
          id: nextUid(state, 'auto'),
          controller: card.controller,
          sourceCardUid: uid,
          sourceCardName: def.name,
          ability: ab,
          eventContext: {
            triggerCardUid: ctx.subjectCardUid,
          },
          createdAtSeq: state.nextSeq,
        };
        state.standbyAutos.push(standby);
      }
    }
  }
}
