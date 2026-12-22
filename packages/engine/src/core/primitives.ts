import type {
  Ability,
  CardDefinition,
  CardInstance,
  Cost,
  EffectPrimitive,
  GameState,
  PlayerId,
  TargetSelector,
  ZoneName,
} from '@vanguard/schema';
import {
  cardMatchesFilter,
  evaluateAbilityReadiness,
  evaluateCondition,
  getComputedCardInfo,
  getPrimaryVanguardUid,
  type AbilityReadinessReport,
} from './computed.js';
import { emitEvent, nextUid } from './events.js';
import { moveCard, pushPublicReveal } from './move-card.js';
import { shuffleInPlace } from './rng.js';
import { queueAutoTriggers } from './trigger-matcher.js';

export interface ExecutionContext {
  sourceCardUid: string;
  sourceCardName: string;
  abilityId: string;
  chosenTargetUids?: string[];
  lastCalledUids?: string[];
  triggerCardUid?: string;
  deckClicked?: boolean;
  fromZone?: ZoneName;
  lastCostPaidAmount?: number;
  lastCostCardNames?: string[];
}

function getCBCostDiscountMods(state: GameState, sourceCard: CardInstance) {
  return state.modifiers.filter((m) => {
    if (m.kind !== 'cbCostDiscount') return false;
    if (m.sourceCardUid === sourceCard.uid) return true;
    if (sourceCard.isHeart && sourceCard.heartOfUid && m.sourceCardUid === sourceCard.heartOfUid) {
      return true;
    }
    const mc = state.cards[m.sourceCardUid];
    if (mc && mc.isHeart && mc.heartOfUid === sourceCard.uid) return true;
    return false;
  });
}

export function getEffectiveCBCost(
  state: GameState,
  sourceCard: CardInstance,
  baseAmount: number,
): number {
  const mods = getCBCostDiscountMods(state, sourceCard);
  const totalDiscount = mods.reduce((sum, m) => sum + (m.value ?? 1), 0);
  return Math.max(0, baseAmount - totalDiscount);
}

function consumeCBCostDiscount(
  state: GameState,
  sourceCard: CardInstance,
  baseAmount: number,
): number {
  const mods = getCBCostDiscountMods(state, sourceCard);
  if (mods.length === 0) return baseAmount;
  let remaining = baseAmount;
  const consumedIds = new Set<string>();
  for (const m of mods) {
    if (remaining <= 0) break;
    const val = m.value ?? 1;
    remaining = Math.max(0, remaining - val);
    consumedIds.add(m.id);
  }
  state.modifiers = state.modifiers.filter((m) => !consumedIds.has(m.id));
  return remaining;
}

export function getRideDeckReturnCandidates(
  state: GameState,
  sourceCard: CardInstance,
  cost: Extract<Cost, { do: 'returnRideDeckCards' }>,
): Array<{ uid: string; zone: 'soul' | 'drop' }> {
  const p = state.players[sourceCard.controller];
  const out: Array<{ uid: string; zone: 'soul' | 'drop' }> = [];
  for (const z of cost.fromZones) {
    for (const uid of p.zoneOrder[z]) {
      const c = state.cards[uid];
      if (c && c.originatedInRideDeck) {
        out.push({ uid, zone: z });
      }
    }
  }
  return out;
}

function getPutIntoSoulCostCandidates(
  state: GameState,
  sourceCard: CardInstance,
  cost: Extract<Cost, { do: 'putIntoSoul' }>,
): string[] {
  const p = state.players[sourceCard.controller];
  if (cost.selfOnly) {
    return sourceCard.zone === 'rearGuardCircle' || sourceCard.zone === 'vanguardCircle'
      ? [sourceCard.uid]
      : [];
  }
  const candidates =
    cost.zone === 'field' || cost.zone === 'RC'
      ? Object.values(p.circles)
          .filter((c) => c.type === 'Rear-guard' || c.type === 'Stage')
          .flatMap((c) => c.unitUids)
      : p.zoneOrder[cost.zone];
  return candidates.filter((uid) => {
    const c = state.cards[uid];
    return c && !c.isOriginalDress && cardMatchesFilter(state, c, cost.filter, sourceCard);
  });
}

const TOKEN_DEFAULTS: Record<
  string,
  Partial<CardDefinition> & { name: string; grade: number; power: number }
> = {
  Plant: { name: 'Plant', grade: 0, power: 5000, critical: 1, skillIcon: 'boost', race: 'Plant' },
  Vision: { name: 'Vision', grade: 3, power: 13000, critical: 1, skillIcon: 'twinDrive', race: 'Vision' },
  'Evil Decoy': { name: 'Evil Decoy', grade: 0, power: 0, critical: 1, skillIcon: 'intercept', race: 'Evil Decoy' },
  'Shadow Army': { name: 'Shadow Army', grade: 1, power: 15000, critical: 1, skillIcon: 'boost', race: 'Shadow Army' },
};

export function canPaySingleCost(
  state: GameState,
  sourceCard: CardInstance,
  cost: Cost,
): boolean {
  const controller = sourceCard.controller;
  const p = state.players[controller];

  switch (cost.do) {
    case 'counterBlast': {
      const effAmount = getEffectiveCBCost(state, sourceCard, cost.amount);
      if (effAmount <= 0) return true;
      const faceUpDamage = p.zoneOrder.damage.filter((uid) => {
        const c = state.cards[uid];
        return c && c.facing === 'faceUp' && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      return faceUpDamage.length >= effAmount;
    }
    case 'soulBlast': {
      if (cost.upTo) return true;
      const matching = p.zoneOrder.soul.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      return matching.length >= cost.amount;
    }
    case 'energyBlast':
      return p.energy >= cost.amount;
    case 'discard': {
      const matching = p.zoneOrder.hand.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      return matching.length >= cost.amount;
    }
    case 'discardGradeSum': {
      const grades = p.zoneOrder.hand
        .map((uid) => state.registry[state.cards[uid]?.defId ?? '']?.grade ?? 0)
        .sort((a, b) => b - a);
      if (grades.length < cost.minCards) return false;
      const total = grades.reduce((a, b) => a + b, 0);
      return total >= cost.minSum;
    }
    case 'retire': {
      const rgs = Object.values(p.circles)
        .filter((c) => c.type === 'Rear-guard' || c.type === 'Stage')
        .flatMap((c) => c.unitUids)
        .filter((uid) => {
          const c = state.cards[uid];
          return c && !c.isOriginalDress && cardMatchesFilter(state, c, cost.filter, sourceCard);
        });
      return rgs.length >= cost.amount;
    }
    case 'putIntoSoul': {
      return getPutIntoSoulCostCandidates(state, sourceCard, cost).length >= cost.amount;
    }
    case 'bindFromZone': {
      const uids =
        cost.zone === 'field'
          ? Object.values(p.circles)
              .filter((c) => c.type === 'Rear-guard')
              .flatMap((c) => c.unitUids)
          : p.zoneOrder[cost.zone];
      return (
        uids.filter((uid) => {
          const c = state.cards[uid];
          return c && !c.isOriginalDress && cardMatchesFilter(state, c, cost.filter, sourceCard);
        }).length >= cost.amount
      );
    }
    case 'restUnit': {
      if (cost.target === 'self') {
        return sourceCard.orientation === 'stand';
      }
      return Object.values(p.circles)
        .filter((c) => c.type === 'Rear-guard')
        .some((c) => c.unitUids.some((u) => state.cards[u]?.orientation === 'stand'));
    }
    case 'gFlipFaceUp': {
      const selfDef = state.registry[sourceCard.defId];
      const candidates = p.zoneOrder.gZone.filter((uid) => {
        const c = state.cards[uid];
        const d = c ? state.registry[c.defId] : undefined;
        if (!c || c.facing !== 'faceDown') return false;
        if (cost.sameNameOnly && selfDef && d?.name !== selfDef.name) return false;
        return true;
      });
      return candidates.length >= cost.amount;
    }
    case 'returnFromDropToDeck': {
      const matching = p.zoneOrder.drop.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      return matching.length >= cost.amount;
    }
    case 'returnRideDeckCards': {
      return getRideDeckReturnCandidates(state, sourceCard, cost).length >= cost.amount;
    }
    case 'either': {
      return cost.options.some((opt) => canPaySingleCost(state, sourceCard, opt));
    }
    default:
      return false;
  }
}

export function canPayAllCosts(
  state: GameState,
  sourceCard: CardInstance,
  costs: Cost[],
): boolean {
  return costs.every((c) => canPaySingleCost(state, sourceCard, c));
}

export function describeCostBlockers(
  state: GameState,
  sourceCard: CardInstance,
  ability: Ability,
): string[] {
  const blockers: string[] = [];
  const p = state.players[sourceCard.controller];
  for (const cost of ability.costs) {
    if (canPaySingleCost(state, sourceCard, cost)) continue;
    switch (cost.do) {
      case 'counterBlast': {
        const effAmount = getEffectiveCBCost(state, sourceCard, cost.amount);
        const cur = p.zoneOrder.damage.filter((u) => state.cards[u]?.facing === 'faceUp').length;
        blockers.push(`Need Counter-Blast ${effAmount} (face-up damage: ${cur})`);
        break;
      }
      case 'soulBlast':
        blockers.push(`Need Soul-Blast ${cost.upTo ? 'up to ' : ''}${cost.amount} (soul: ${p.zoneOrder.soul.length})`);
        break;
      case 'energyBlast':
        blockers.push(`Need Energy-Blast ${cost.amount} (energy: ${p.energy})`);
        break;
      case 'discard':
        blockers.push(`Need to discard ${cost.amount} matching card(s) (hand: ${p.zoneOrder.hand.length})`);
        break;
      case 'discardGradeSum':
        blockers.push(`Need hand cards totaling Grade ${cost.minSum}+`);
        break;
      case 'retire':
        blockers.push(`Need ${cost.amount} matching rear-guard(s) to retire`);
        break;
      case 'putIntoSoul':
        blockers.push(
          cost.selfOnly
            ? 'This unit must be on VC/RC to put into soul'
            : `Need ${cost.amount} matching card(s) in ${cost.zone} for soul`,
        );
        break;
      case 'bindFromZone':
        blockers.push(`Need ${cost.amount} matching card(s) in ${cost.zone} to bind`);
        break;
      case 'restUnit':
        blockers.push(cost.target === 'self' ? 'This unit must be Standing to rest as cost' : 'Need a Standing ally rear-guard to rest');
        break;
      case 'gFlipFaceUp':
        blockers.push(`Need ${cost.amount} face-down G unit(s) in G zone`);
        break;
      case 'returnFromDropToDeck':
        blockers.push(`Need ${cost.amount} matching card(s) in drop to return to deck`);
        break;
      case 'returnRideDeckCards': {
        const avail = getRideDeckReturnCandidates(state, sourceCard, cost).length;
        blockers.push(`Need ${cost.amount} ride-deck card(s) in ${cost.fromZones.join('/')} (currently: ${avail})`);
        break;
      }
      case 'either': {
        const optMsgs = cost.options.map((opt) => describeCostStep(opt) ?? opt.do);
        blockers.push(`Need one of: ${optMsgs.join(' OR ')}`);
        break;
      }
    }
  }
  return blockers;
}

export function getPlayerAbilityReadiness(
  state: GameState,
  player: PlayerId,
): AbilityReadinessReport[] {
  const p = state.players[player];
  const uids = [
    ...Object.values(p.circles).flatMap((c) => c.unitUids),
    ...p.zoneOrder.hand,
    ...p.zoneOrder.orderZone,
    ...p.zoneOrder.crest,
    ...p.zoneOrder.gZone,
    ...p.zoneOrder.drop,
  ];
  const reports: AbilityReadinessReport[] = [];
  for (const uid of uids) {
    const card = state.cards[uid];
    if (!card || card.isHeart || card.isOriginalDress) continue;
    const def = state.registry[card.defId];
    if (!def) continue;
    for (const ab of def.abilities) {
      reports.push(evaluateAbilityReadiness(state, card, ab, describeCostBlockers));
    }
  }
  return reports;
}

export function payCosts(
  state: GameState,
  sourceCard: CardInstance,
  costs: Cost[],
  ctx: ExecutionContext,
): void {
  const controller = sourceCard.controller;
  const p = state.players[controller];

  for (const cost of costs) {
    paySingleCostSync(state, sourceCard, cost, ctx, controller, p);
  }
}

export function paySingleCostSync(
  state: GameState,
  sourceCard: CardInstance,
  cost: Cost,
  ctx: ExecutionContext,
  controller: PlayerId,
  p: GameState['players']['p0'],
  explicitUids?: string[],
): void {
  switch (cost.do) {
    case 'counterBlast': {
      const effAmount = consumeCBCostDiscount(state, sourceCard, cost.amount);
      if (effAmount <= 0) {
        emitEvent(state, 'COUNTER_BLAST', controller, `${controller}'s Counter-Blast ${cost.amount} was reduced to 0 (${ctx.sourceCardName}).`, {
          ruleId: '7.24',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
        break;
      }
      const faceUpDamage = p.zoneOrder.damage.filter((uid) => {
        const c = state.cards[uid];
        return c && c.facing === 'faceUp' && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      const chosen = explicitUids !== undefined ? explicitUids : faceUpDamage.slice(0, effAmount);
      for (const targetUid of chosen) {
        const target = state.cards[targetUid];
        if (target) {
          target.facing = 'faceDown';
          p.counterBlastedThisTurn = (p.counterBlastedThisTurn ?? 0) + 1;
          emitEvent(state, 'COUNTER_BLAST', controller, `${controller} Counter Blasted ${state.registry[target.defId]?.name ?? '1 card'} (${ctx.sourceCardName}).`, {
            ruleId: '7.24',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
            payload: { uid: target.uid },
          });
        }
      }
      break;
    }
    case 'soulBlast': {
      const matching = p.zoneOrder.soul.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      const chosen = explicitUids !== undefined ? explicitUids : matching.slice(0, cost.amount);
      ctx.lastCostPaidAmount = chosen.length;
      ctx.lastCostCardNames = chosen
        .map((uid) => state.registry[state.cards[uid]?.defId ?? '']?.name)
        .filter((n): n is string => Boolean(n));
      for (const uid of chosen) {
        if (uid && state.cards[uid]) {
          p.soulBlastedThisTurn = (p.soulBlastedThisTurn ?? 0) + 1;
          moveCard(state, uid, 'drop', controller, 'soul_blast_cost', {
            ruleId: '7.25',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
          });
        }
      }
      break;
    }
    case 'energyBlast': {
      p.energy = Math.max(0, p.energy - cost.amount);
      emitEvent(state, 'ENERGY_BLAST', controller, `${controller} Energy Blasted ${cost.amount}.`, {
        ruleId: '7.49',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
        causeAbilityId: ctx.abilityId,
        payload: { amount: cost.amount },
      });
      break;
    }
    case 'discard': {
      const sourceDef = state.registry[sourceCard.defId];
      const isSelfDiscard =
        cost.amount === 1 &&
        sourceCard.zone === 'hand' &&
        Boolean(cost.filter?.exactName && sourceDef && cost.filter.exactName === sourceDef.name);
      const matching = p.zoneOrder.hand.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      const chosen = explicitUids?.length
        ? explicitUids
        : isSelfDiscard
          ? [sourceCard.uid]
          : matching.slice(0, cost.amount);
      for (const uid of chosen) {
        if (uid && state.cards[uid]) {
          moveCard(state, uid, 'drop', controller, 'discard_cost', {
            ruleId: '7.9',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
          });
        }
      }
      break;
    }
    case 'discardGradeSum': {
      const sorted = [...p.zoneOrder.hand].sort(
        (a, b) =>
          (state.registry[state.cards[b]?.defId ?? '']?.grade ?? 0) -
          (state.registry[state.cards[a]?.defId ?? '']?.grade ?? 0),
      );
      let sum = 0;
      let count = 0;
      for (const uid of sorted) {
        if (sum >= cost.minSum && count >= cost.minCards) break;
        const g = state.registry[state.cards[uid]?.defId ?? '']?.grade ?? 0;
        sum += g;
        count += 1;
        moveCard(state, uid, 'drop', controller, 'stride_discard_cost', {
          isStrideCost: true,
          ruleId: '14.12.3.1',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
      }
      break;
    }
    case 'retire': {
      const rgs = Object.values(p.circles)
        .filter((c) => c.type === 'Rear-guard' || c.type === 'Stage')
        .flatMap((c) => c.unitUids)
        .filter((uid) => {
          const c = state.cards[uid];
          return c && !c.isOriginalDress && cardMatchesFilter(state, c, cost.filter, sourceCard);
        });
      const chosen = explicitUids?.length ? explicitUids : rgs.slice(0, cost.amount);
      for (const uid of chosen) {
        if (uid && state.cards[uid]) {
          moveCard(state, uid, 'drop', controller, 'retire_cost', {
            ruleId: '7.18',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
          });
        }
      }
      break;
    }
    case 'putIntoSoul': {
      const matching = getPutIntoSoulCostCandidates(state, sourceCard, cost);
      const chosen = explicitUids !== undefined ? explicitUids : matching.slice(0, cost.amount);
      ctx.lastCostPaidAmount = chosen.length;
      ctx.lastCostCardNames = chosen
        .map((uid) => state.registry[state.cards[uid]?.defId ?? '']?.name)
        .filter((n): n is string => Boolean(n));
      for (const uid of chosen) {
        if (uid && state.cards[uid]) {
          moveCard(state, uid, 'soul', controller, 'put_into_soul_cost', {
            ruleId: '11.7',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
          });
        }
      }
      break;
    }
    case 'bindFromZone': {
      const candidates =
        cost.zone === 'field'
          ? Object.values(p.circles)
              .filter((c) => c.type === 'Rear-guard')
              .flatMap((c) => c.unitUids)
          : p.zoneOrder[cost.zone];
      const matching = candidates.filter((uid) => {
        const c = state.cards[uid];
        return c && !c.isOriginalDress && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      const chosen = explicitUids?.length ? explicitUids : matching.slice(0, cost.amount);
      for (const uid of chosen) {
        if (uid && state.cards[uid]) {
          moveCard(state, uid, 'bind', controller, 'bind_cost', {
            facing: cost.faceDown ? 'faceDown' : 'faceUp',
            ruleId: '7.29',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
          });
        }
      }
      break;
    }
    case 'restUnit': {
      if (cost.target === 'self') {
        sourceCard.orientation = 'rest';
      } else {
        const rgUid = explicitUids?.[0] ??
          Object.values(p.circles)
            .filter((c) => c.type === 'Rear-guard')
            .flatMap((c) => c.unitUids)
            .find((u) => state.cards[u]?.orientation === 'stand');
        if (rgUid && state.cards[rgUid]) {
          state.cards[rgUid]!.orientation = 'rest';
        }
      }
      break;
    }
    case 'gFlipFaceUp': {
      const selfDef = state.registry[sourceCard.defId];
      const candidates = p.zoneOrder.gZone.filter((uid) => {
        const c = state.cards[uid];
        const d = c ? state.registry[c.defId] : undefined;
        if (!c || c.facing !== 'faceDown') return false;
        if (cost.sameNameOnly && selfDef && d?.name !== selfDef.name) return false;
        return true;
      });
      const chosen = explicitUids?.length ? explicitUids : candidates.slice(0, cost.amount);
      for (const uid of chosen) {
        const c = uid ? state.cards[uid] : undefined;
        if (c) {
          c.facing = 'faceUp';
          emitEvent(state, 'CARD_TURNED_FACE_UP', controller, `${state.registry[c.defId]?.name ?? 'G Unit'} turned face up in G Zone.`, {
            ruleId: '7.3',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
          });
        }
      }
      break;
    }
    case 'returnFromDropToDeck': {
      const matching = p.zoneOrder.drop.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      const chosen = explicitUids?.length ? explicitUids : matching.slice(0, cost.amount);
      for (const uid of chosen) {
        if (uid && state.cards[uid]) {
          moveCard(state, uid, 'deck', controller, 'return_to_deck_cost', {
            position: cost.position === 'bottom' ? 'bottom' : 'top',
            ruleId: '14.11.2.1',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
          });
        }
      }
      if (cost.position === 'shuffle') {
        shuffleInPlace(state, p.zoneOrder.deck);
      }
      break;
    }
    case 'returnRideDeckCards': {
      const candidates = getRideDeckReturnCandidates(state, sourceCard, cost).map((x) => x.uid);
      const chosen = explicitUids !== undefined ? explicitUids : candidates.slice(0, cost.amount);
      for (const uid of chosen) {
        if (uid && state.cards[uid]) {
          moveCard(state, uid, 'rideDeck', controller, 'return_ride_deck_cost', {
            facing: cost.facing,
            ruleId: '4.18',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
          });
        }
      }
      break;
    }
    case 'either': {
      const payable = cost.options.find((opt) => canPaySingleCost(state, sourceCard, opt));
      if (payable) {
        paySingleCostSync(state, sourceCard, payable, ctx, controller, p, explicitUids);
      }
      break;
    }
  }
}

function describeCostStep(cost: Cost): string | null {
  switch (cost.do) {
    case 'counterBlast':
      return `Click ${cost.amount} face-up card(s) in Damage Zone (Counter-Blast)`;
    case 'soulBlast':
      return `Click ${cost.upTo ? 'up to ' : ''}${cost.amount} card(s) in Soul (Soul-Blast)`;
    case 'energyBlast':
      return `Energy-Blast ${cost.amount}`;
    case 'discard':
      return `Select ${cost.amount} card(s) in Hand to Discard`;
    case 'retire':
      return `Select ${cost.amount} Rear-Guard(s) to Retire`;
    case 'putIntoSoul':
      return cost.selfOnly ? 'Put this unit into Soul' : `Select ${cost.amount} card(s) from ${cost.zone} for Soul`;
    case 'bindFromZone':
      return `Select ${cost.amount} card(s) from ${cost.zone} to Bind`;
    case 'restUnit':
      return cost.target === 'self' ? null : 'Select a Standing Rear-Guard to Rest';
    case 'gFlipFaceUp':
      return `Select ${cost.amount} face-down G Unit(s) in G-Zone`;
    case 'returnFromDropToDeck':
      return `Select ${cost.amount} card(s) in Drop to return to Deck`;
    case 'returnRideDeckCards':
      return `Select ${cost.amount} ride-deck card(s) from ${cost.fromZones.join('/')} to return to Ride Deck (${cost.facing})`;
    case 'either':
      return `Choose cost: ${cost.options.map((o) => describeCostStep(o) ?? o.do).join(' OR ')}`;
    default:
      return null;
  }
}

function describeEffectStep(eff: EffectPrimitive): string | null {
  switch (eff.do) {
    case 'draw':
      return `Click Deck (Draw ${eff.amount})`;
    case 'soulCharge':
      return `Click Deck (Soul-Charge ${eff.amount})`;
    case 'lookTopDeck':
      return `Click Deck (Look Top ${eff.amount})`;
    default:
      return null;
  }
}

/**
 * Pays costs step-by-step, pausing with guided interactive UI prompts for ALL selectable costs
 * (Counter-Blast, Soul-Blast, Discard, Retire, Put-Into-Soul, Bind, Rest Ally, G-Flip, Return-From-Drop)
 * whenever `state.interactivePrompts` is true.
 */
export function payCostsWithPrompts(
  state: GameState,
  sourceCard: CardInstance,
  costs: Cost[],
  ctx: ExecutionContext,
  continuationMeta: {
    remainingEffects: EffectPrimitive[];
    abilityToMarkUsed?: Ability;
    sourceZoneWasOrder?: boolean;
    orderCardSubType?: string;
    stepLabels?: string[];
    completedSteps?: number;
  },
): boolean {
  const controller = sourceCard.controller;
  const p = state.players[controller];
  if (!state.interactivePrompts) {
    payCosts(state, sourceCard, costs, ctx);
    return false;
  }

  const labels = continuationMeta.stepLabels ?? [
    ...costs.map(describeCostStep).filter((s): s is string => s !== null),
    ...continuationMeta.remainingEffects.map(describeEffectStep).filter((s): s is string => s !== null),
  ];
  let stepCursor = continuationMeta.completedSteps ?? 0;

  const mkOpt = (uid: string) => {
    const c = state.cards[uid];
    const d = c ? state.registry[c.defId] : undefined;
    const loc = c?.circleId ? ` (${c.circleId})` : c ? ` (${c.zone})` : '';
    return { id: uid, label: d ? `${d.name} (G${d.grade})${loc}` : uid, cardUid: uid, circleId: c?.circleId ?? undefined };
  };

  for (let i = 0; i < costs.length; i++) {
    const cost = costs[i]!;
    const stepLabel = describeCostStep(cost);
    const makePause = (
      kind: NonNullable<GameState['pendingDecision']>['kind'],
      title: string,
      ruleId: string,
      pool: string[],
      amount: number,
      opts?: { minAmount?: number; optionLabels?: Record<string, { label: string; description?: string }> },
    ): boolean => {
      state.pendingDecision = {
        id: nextUid(state, 'dec'),
        player: controller,
        kind,
        title,
        sourceCardUid: ctx.sourceCardUid,
        sourceCardName: ctx.sourceCardName,
        ruleId,
        stepInfo: labels.length > 0 ? { current: Math.min(stepCursor + 1, labels.length), total: labels.length, labels } : undefined,
        minChoices: opts?.minAmount ?? amount,
        maxChoices: amount,
        options: pool.map((id) => {
          const custom = opts?.optionLabels?.[id];
          if (custom) return { id, label: custom.label, description: custom.description, cardUid: state.cards[id] ? id : undefined };
          return mkOpt(id);
        }),
        continuation: {
          kind: 'payInteractiveCost',
          cost,
          remainingCosts: costs.slice(i + 1),
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          abilityId: ctx.abilityId,
          chosenTargetUids: ctx.chosenTargetUids,
          triggerCardUid: ctx.triggerCardUid,
          fromZone: ctx.fromZone,
          lastCostPaidAmount: ctx.lastCostPaidAmount,
          lastCostCardNames: ctx.lastCostCardNames,
          remainingEffects: continuationMeta.remainingEffects,
          abilityToMarkUsed: continuationMeta.abilityToMarkUsed,
          orderCardSubType: continuationMeta.orderCardSubType,
          stepLabels: labels,
          completedSteps: stepCursor + 1,
        },
      };
      return true;
    };

    if (cost.do === 'either') {
      const payable = cost.options.filter((opt) => canPaySingleCost(state, sourceCard, opt));
      if (payable.length === 1) {
        const pausedSingle = payCostsWithPrompts(
          state,
          sourceCard,
          [payable[0]!, ...costs.slice(i + 1)],
          ctx,
          { ...continuationMeta, stepLabels: labels, completedSteps: stepCursor },
        );
        return pausedSingle;
      }
      if (payable.length >= 2) {
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: controller,
          kind: 'chooseCostOption',
          title: `${ctx.sourceCardName}: Choose which cost to pay`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '11.7',
          stepInfo: labels.length > 0 ? { current: Math.min(stepCursor + 1, labels.length), total: labels.length, labels } : undefined,
          minChoices: 1,
          maxChoices: 1,
          options: payable.map((opt, idx) => ({
            id: String(idx),
            label: describeCostStep(opt) ?? opt.do,
          })),
          continuation: {
            kind: 'payCostOption',
            costOptions: payable,
            remainingCosts: costs.slice(i + 1),
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            triggerCardUid: ctx.triggerCardUid,
            fromZone: ctx.fromZone,
            lastCostPaidAmount: ctx.lastCostPaidAmount,
            lastCostCardNames: ctx.lastCostCardNames,
            remainingEffects: continuationMeta.remainingEffects,
            abilityToMarkUsed: continuationMeta.abilityToMarkUsed,
            orderCardSubType: continuationMeta.orderCardSubType,
            stepLabels: labels,
            completedSteps: stepCursor,
          },
        };
        return true;
      }
    } else if (cost.do === 'counterBlast') {
      const effAmount = getEffectiveCBCost(state, sourceCard, cost.amount);
      if (effAmount <= 0) {
        consumeCBCostDiscount(state, sourceCard, cost.amount);
        emitEvent(state, 'COUNTER_BLAST', controller, `${controller}'s Counter-Blast ${cost.amount} was reduced to 0 (${ctx.sourceCardName}).`, {
          ruleId: '7.24',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
        continue;
      }
      const faceUpDamage = p.zoneOrder.damage.filter((uid) => {
        const c = state.cards[uid];
        return c && c.facing === 'faceUp' && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      if (faceUpDamage.length >= effAmount) {
        return makePause(
          'chooseCounterBlast',
          `${ctx.sourceCardName}: Click ${effAmount} face-up card(s) in your Damage Zone to Counter-Blast`,
          '7.24',
          faceUpDamage,
          effAmount,
        );
      }
    } else if (cost.do === 'soulBlast') {
      const matching = p.zoneOrder.soul.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      if (cost.upTo) {
        const maxPick = Math.min(cost.amount, matching.length);
        if (maxPick > 0) {
          return makePause(
            'chooseSoulBlast',
            `${ctx.sourceCardName}: Select up to ${maxPick} card(s) in your Soul to Soul-Blast`,
            '7.25',
            matching,
            maxPick,
            { minAmount: 0 },
          );
        }
        ctx.lastCostPaidAmount = 0;
        ctx.lastCostCardNames = [];
        continue;
      }
      if (matching.length >= cost.amount) {
        return makePause(
          'chooseSoulBlast',
          `${ctx.sourceCardName}: Select ${cost.amount} card(s) in your Soul to Soul-Blast`,
          '7.25',
          matching,
          cost.amount,
        );
      }
    } else if (cost.do === 'discard') {
      const sourceDef = state.registry[sourceCard.defId];
      const isSelfDiscard =
        cost.amount === 1 &&
        sourceCard.zone === 'hand' &&
        Boolean(cost.filter?.exactName && sourceDef && cost.filter.exactName === sourceDef.name);
      if (!isSelfDiscard) {
        const matching = p.zoneOrder.hand.filter((uid) => {
          const c = state.cards[uid];
          return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
        });
        if (matching.length >= cost.amount) {
          return makePause(
            'chooseDiscard',
            `${ctx.sourceCardName}: Select ${cost.amount} card(s) from your Hand to Discard`,
            '7.9',
            matching,
            cost.amount,
          );
        }
      }
    } else if (cost.do === 'retire') {
      const rgs = Object.values(p.circles)
        .filter((c) => c.type === 'Rear-guard' || c.type === 'Stage')
        .flatMap((c) => c.unitUids)
        .filter((uid) => {
          const c = state.cards[uid];
          return c && !c.isOriginalDress && cardMatchesFilter(state, c, cost.filter, sourceCard);
        });
      if (rgs.length >= cost.amount) {
        return makePause(
          'chooseRetire',
          `${ctx.sourceCardName}: Select ${cost.amount} Rear-Guard(s) on your field to Retire`,
          '7.18',
          rgs,
          cost.amount,
        );
      }
    } else if (cost.do === 'putIntoSoul') {
      if (!cost.selfOnly) {
        const matching = getPutIntoSoulCostCandidates(state, sourceCard, cost);
        if (matching.length >= cost.amount) {
          return makePause(
            'choosePutIntoSoul',
            `${ctx.sourceCardName}: Select ${cost.amount} card(s) from ${cost.zone} to put into Soul`,
            '11.7',
            matching,
            cost.amount,
          );
        }
      }
    } else if (cost.do === 'bindFromZone') {
      const candidates =
        cost.zone === 'field'
          ? Object.values(p.circles)
              .filter((c) => c.type === 'Rear-guard')
              .flatMap((c) => c.unitUids)
          : p.zoneOrder[cost.zone];
      const matching = candidates.filter((uid) => {
        const c = state.cards[uid];
        return c && !c.isOriginalDress && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      if (matching.length >= cost.amount) {
        return makePause(
          'chooseBindCost',
          `${ctx.sourceCardName}: Select ${cost.amount} card(s) from ${cost.zone} to Bind`,
          '7.29',
          matching,
          cost.amount,
        );
      }
    } else if (cost.do === 'restUnit' && cost.target !== 'self') {
      const standing = Object.values(p.circles)
        .filter((c) => c.type === 'Rear-guard')
        .flatMap((c) => c.unitUids)
        .filter((u) => state.cards[u]?.orientation === 'stand');
      if (standing.length >= 1) {
        return makePause(
          'chooseRestCost',
          `${ctx.sourceCardName}: Select 1 Standing Rear-Guard to Rest as cost`,
          '11.7',
          standing,
          1,
        );
      }
    } else if (cost.do === 'gFlipFaceUp') {
      const selfDef = state.registry[sourceCard.defId];
      const candidates = p.zoneOrder.gZone.filter((uid) => {
        const c = state.cards[uid];
        const d = c ? state.registry[c.defId] : undefined;
        if (!c || c.facing !== 'faceDown') return false;
        if (cost.sameNameOnly && selfDef && d?.name !== selfDef.name) return false;
        return true;
      });
      if (candidates.length >= cost.amount) {
        return makePause(
          'chooseGFlip',
          `${ctx.sourceCardName}: Select ${cost.amount} face-down G Unit(s) in G-Zone to flip face up`,
          '7.3',
          candidates,
          cost.amount,
        );
      }
    } else if (cost.do === 'returnFromDropToDeck') {
      const matching = p.zoneOrder.drop.filter((uid) => {
        const c = state.cards[uid];
        return c && cardMatchesFilter(state, c, cost.filter, sourceCard);
      });
      if (matching.length >= cost.amount) {
        return makePause(
          'chooseReturnFromDrop',
          `${ctx.sourceCardName}: Select ${cost.amount} card(s) in Drop Zone to return to Deck`,
          '14.11.2.1',
          matching,
          cost.amount,
        );
      }
    } else if (cost.do === 'returnRideDeckCards') {
      const entries = getRideDeckReturnCandidates(state, sourceCard, cost);
      if (entries.length >= cost.amount) {
        const optionLabels: Record<string, { label: string; description?: string }> = {};
        for (const e of entries) {
          const d = state.registry[state.cards[e.uid]!.defId];
          const zTag = e.zone === 'soul' ? 'Soul' : 'Drop';
          optionLabels[e.uid] = {
            label: d ? `${d.name} (G${d.grade}) — [${zTag}]` : `${e.uid} [${zTag}]`,
            description: `Ride-deck card in your ${zTag}`,
          };
        }
        return makePause(
          'chooseRideDeckReturn',
          `${ctx.sourceCardName}: Select ${cost.amount} ride-deck card(s) from ${cost.fromZones.join(' or ')} to put into Ride Deck ${cost.facing === 'faceUp' ? 'face up' : 'face down'}`,
          '4.18',
          entries.map((e) => e.uid),
          cost.amount,
          { optionLabels },
        );
      }
    }

    if (stepLabel) stepCursor += 1;
    paySingleCostSync(state, sourceCard, cost, ctx, controller, p);
  }
  return false;
}

export function resolveCandidateTargets(
  state: GameState,
  sourceCard: CardInstance,
  selector: TargetSelector,
  ctx: ExecutionContext,
): string[] {
  const selfPid = sourceCard.controller;
  const oppPid: PlayerId = selfPid === 'p0' ? 'p1' : 'p0';

  if (selector.kind === 'ref') {
    switch (selector.ref) {
      case 'self':
        return [sourceCard.uid];
      case 'triggerCard':
        return ctx.triggerCardUid ? [ctx.triggerCardUid] : [];
      case 'attackingUnit':
        return state.battle.attackingUnitUid ? [state.battle.attackingUnitUid] : [];
      case 'attackedUnit':
        return state.battle.attackedUnitUids;
      case 'boostingUnit':
        return state.battle.boostingUnitUid ? [state.battle.boostingUnitUid] : [];
      case 'boostedUnit':
        return state.battle.boostingUnitUid && state.battle.attackingUnitUid
          ? [state.battle.attackingUnitUid]
          : [];
      case 'vanguard': {
        const vg = getPrimaryVanguardUid(state, selfPid);
        return vg ? [vg] : [];
      }
      case 'heartCard': {
        const vc = state.players[selfPid].circles['VC'];
        const heart = vc?.unitUids.find((u) => state.cards[u]?.isHeart);
        return heart ? [heart] : [];
      }
      case 'chosenTargets':
        return ctx.lastCalledUids ?? ctx.chosenTargetUids ?? [];
    }
  }

  const owners: PlayerId[] =
    selector.owner === 'any' ? [selfPid, oppPid] : selector.owner === 'self' ? [selfPid] : [oppPid];

  const pool: string[] = [];
  for (const pid of owners) {
    const p = state.players[pid];
    if (selector.zone === 'field' || selector.zone === 'VC' || selector.zone === 'RC' || selector.zone === 'GC') {
      for (const circle of Object.values(p.circles)) {
        if (selector.zone === 'VC' && circle.type !== 'Vanguard') continue;
        if (selector.zone === 'RC' && circle.type !== 'Rear-guard' && circle.type !== 'Stage') continue;
        if (selector.zone === 'GC' && circle.type !== 'Guardian') continue;
        if (selector.zone === 'field' && circle.type === 'Guardian') continue;
        for (const u of circle.unitUids) {
          const c = state.cards[u];
          if (!c || c.isHeart || c.isOriginalDress) continue;
          // @rule 7.50.2 & 14.15: Opponent cannot choose cards with Resist / cannotBeChosenByOpponent
          if (
            selector.kind === 'choose' &&
            pid !== selfPid &&
            getComputedCardInfo(state, u).cannotBeChosenByOpponent
          ) {
            continue;
          }
          if (cardMatchesFilter(state, c, selector.filter, sourceCard)) {
            pool.push(u);
          }
        }
      }
    } else {
      const list = p.zoneOrder[selector.zone as keyof typeof p.zoneOrder] ?? [];
      for (const u of list) {
        const c = state.cards[u];
        if (!c) continue;
        if (cardMatchesFilter(state, c, selector.filter, sourceCard)) {
          pool.push(u);
        }
      }
    }
  }

  if (selector.kind === 'all') {
    return pool;
  }

  if (ctx.chosenTargetUids && ctx.chosenTargetUids.length > 0) {
    return ctx.chosenTargetUids.filter((u) => pool.includes(u));
  }

  return pool.slice(0, selector.max);
}

function getZoneScaleCount(state: GameState, player: PlayerId, scaleBy?: string): number {
  if (!scaleBy || scaleBy === 'none') return 1;
  const p = state.players[player];
  switch (scaleBy) {
    case 'soul':
      return p.zoneOrder.soul.length;
    case 'drop':
      return p.zoneOrder.drop.length;
    case 'damage':
      return p.zoneOrder.damage.length;
    case 'rearGuards':
      return Object.values(p.circles)
        .filter((c) => c.type === 'Rear-guard')
        .reduce((acc, c) => acc + c.unitUids.filter((u) => !state.cards[u]?.isOriginalDress).length, 0);
    case 'faceUpGZone':
      return p.zoneOrder.gZone.filter((u) => state.cards[u]?.facing === 'faceUp').length;
    default:
      return 1;
  }
}

export function executeEffectPrimitive(
  state: GameState,
  sourceCard: CardInstance,
  eff: EffectPrimitive,
  ctx: ExecutionContext,
  continuationMeta?: {
    remainingEffects?: EffectPrimitive[];
    abilityToMarkUsed?: Ability;
    sourceZoneWasOrder?: boolean;
    stepLabels?: string[];
    completedSteps?: number;
  },
): boolean {
  const selfPid = sourceCard.controller;
  const oppPid: PlayerId = selfPid === 'p0' ? 'p1' : 'p0';

  switch (eff.do) {
    case 'draw': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      if (state.interactivePrompts && !ctx.deckClicked && p.zoneOrder.deck.length > 0) {
        const stepLabels = continuationMeta?.stepLabels;
        const completedSteps = continuationMeta?.completedSteps ?? 0;
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: targetPid,
          kind: 'clickDeck',
          title: `${ctx.sourceCardName}: Click your glowing Deck to draw ${eff.amount} card(s)!`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '7.6.4',
          stepInfo: stepLabels && stepLabels.length > 0 ? { current: Math.min(completedSteps + 1, stepLabels.length), total: stepLabels.length, labels: stepLabels } : undefined,
          minChoices: 1,
          maxChoices: 1,
          options: [{ id: 'click_deck', label: `Click Deck (Draw ${eff.amount})` }],
          continuation: {
            kind: 'clickDeck',
            owner: targetPid,
            deckAction: 'draw',
            effect: eff,
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            remainingEffects: continuationMeta?.remainingEffects ?? [],
            abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            stepLabels,
            completedSteps: completedSteps + 1,
          },
        };
        return true;
      }
      for (let i = 0; i < eff.amount; i++) {
        const top = p.zoneOrder.deck[0];
        if (!top) break;
        moveCard(state, top, 'hand', targetPid, 'draw_effect', {
          ruleId: '7.6.4',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
      }
      break;
    }
    case 'discard': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      const candidates = p.zoneOrder.hand.filter((u) => {
        const c = state.cards[u];
        return c && cardMatchesFilter(state, c, eff.filter, sourceCard);
      });
      const pickCount = Math.min(eff.amount, candidates.length);
      if (pickCount === 0) break;
      if (state.interactivePrompts) {
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: targetPid,
          kind: 'chooseDiscard',
          title: `${ctx.sourceCardName}: Choose ${pickCount} card(s) from your hand to discard`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '7.9',
          minChoices: pickCount,
          maxChoices: pickCount,
          options: candidates.map((uid) => {
            const c = state.cards[uid]!;
            const d = state.registry[c.defId];
            return {
              id: uid,
              label: d ? `${d.name} (G${d.grade})` : uid,
              cardUid: uid,
            };
          }),
          continuation: {
            kind: 'discardEffect',
            owner: targetPid,
            effect: eff,
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            remainingEffects: continuationMeta?.remainingEffects ?? [],
            abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            stepLabels: continuationMeta?.stepLabels,
            completedSteps: continuationMeta?.completedSteps ?? 0,
          },
        };
        return true;
      }
      for (let i = 0; i < pickCount; i++) {
        moveCard(state, candidates[i]!, 'drop', targetPid, 'discard_effect', {
          ruleId: '7.9',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
      }
      break;
    }
    case 'soulCharge': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      if (state.interactivePrompts && !ctx.deckClicked && p.zoneOrder.deck.length > 0) {
        const stepLabels = continuationMeta?.stepLabels;
        const completedSteps = continuationMeta?.completedSteps ?? 0;
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: targetPid,
          kind: 'clickDeck',
          title: `${ctx.sourceCardName}: Click your glowing Deck to Soul-Charge ${eff.amount} card(s)!`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '7.27',
          stepInfo: stepLabels && stepLabels.length > 0 ? { current: Math.min(completedSteps + 1, stepLabels.length), total: stepLabels.length, labels: stepLabels } : undefined,
          minChoices: 1,
          maxChoices: 1,
          options: [{ id: 'click_deck', label: `Click Deck (Soul-Charge ${eff.amount})` }],
          continuation: {
            kind: 'clickDeck',
            owner: targetPid,
            deckAction: 'soulCharge',
            effect: eff,
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            remainingEffects: continuationMeta?.remainingEffects ?? [],
            abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            stepLabels,
            completedSteps: completedSteps + 1,
          },
        };
        return true;
      }
      for (let i = 0; i < eff.amount; i++) {
        const top = p.zoneOrder.deck[0];
        if (!top) break;
        moveCard(state, top, 'soul', targetPid, 'soul_charge', {
          ruleId: '7.27',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
      }
      break;
    }
    case 'soulBlast': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      for (let i = 0; i < eff.amount; i++) {
        const uid = p.zoneOrder.soul[0];
        if (!uid) break;
        moveCard(state, uid, 'drop', targetPid, 'soul_blast_effect', {
          ruleId: '7.25',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
      }
      break;
    }
    case 'counterBlast': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const faceUp = state.players[targetPid].zoneOrder.damage.filter(
        (u) => state.cards[u]?.facing === 'faceUp',
      );
      if (faceUp.length >= eff.amount) {
        for (let i = 0; i < eff.amount; i++) {
          const c = state.cards[faceUp[i]!];
          if (c) c.facing = 'faceDown';
        }
      }
      break;
    }
    case 'counterCharge': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const faceDown = state.players[targetPid].zoneOrder.damage.filter(
        (u) => state.cards[u]?.facing === 'faceDown',
      );
      for (let i = 0; i < eff.amount && i < faceDown.length; i++) {
        const c = state.cards[faceDown[i]!];
        if (c) {
          c.facing = 'faceUp';
          emitEvent(state, 'COUNTER_CHARGE', targetPid, `${targetPid} Counter Charged 1.`, {
            ruleId: '7.26',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
          });
        }
      }
      break;
    }
    case 'energyCharge': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      if (p.energyLimit <= 0) {
        emitEvent(
          state,
          'ENERGY_BLOCKED',
          targetPid,
          `${targetPid} cannot Energy-Charge without an Energy Generator crest in Crest Zone (Fighter's Rules).`,
          { ruleId: '7.48', causeCardUid: ctx.sourceCardUid, causeCardName: ctx.sourceCardName },
        );
        break;
      }
      p.energy = Math.min(p.energyLimit, p.energy + eff.amount);
      emitEvent(state, 'ENERGY_CHARGE', targetPid, `${targetPid} Energy Charged ${eff.amount}.`, {
        ruleId: '7.48',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      break;
    }
    case 'energyBlast': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      if (p.energy >= eff.amount) {
        p.energy -= eff.amount;
      }
      break;
    }
    case 'powerBoost':
    case 'criticalMod':
    case 'driveMod':
    case 'shieldMod': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      const mult =
        eff.do === 'powerBoost' ? getZoneScaleCount(state, selfPid, eff.scaleByZone) : 1;
      const delta = eff.amount * mult;
      const kind =
        eff.do === 'powerBoost'
          ? 'power'
          : eff.do === 'criticalMod'
            ? 'critical'
            : eff.do === 'driveMod'
              ? 'drive'
              : 'shield';
      for (const tUid of targets) {
        const tCard = state.cards[tUid];
        if (!tCard) continue;
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.11.4',
          kind,
          value: delta,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
        emitEvent(
          state,
          'STAT_MODIFIED',
          selfPid,
          `${state.registry[tCard.defId]?.name ?? tUid} got ${kind} ${delta >= 0 ? `+${delta}` : delta} (${eff.duration}).`,
          {
            ruleId: '11.3.1.2',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
            payload: { targetUid: tUid, kind, delta, duration: eff.duration },
          },
        );
      }
      break;
    }
    case 'stand':
    case 'rest': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      const nextOrientation = eff.do;
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c || c.isLocked || c.orientation === nextOrientation) continue;
        c.orientation = nextOrientation;
        if (c.legionRole !== 'none' && c.legionPartnerUid && state.cards[c.legionPartnerUid]) {
          state.cards[c.legionPartnerUid]!.orientation = nextOrientation;
        }
        emitEvent(
          state,
          nextOrientation === 'stand' ? 'UNIT_STOOD' : 'UNIT_RESTED',
          c.controller,
          `${state.registry[c.defId]?.name ?? tUid} ${nextOrientation}s (${ctx.sourceCardName}).`,
          {
            ruleId: '7.2',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
            payload: { targetUid: tUid },
          },
        );
        queueAutoTriggers(state, {
          event: nextOrientation === 'stand' ? 'WHEN_STANDS' : 'WHEN_RESTS',
          subjectCardUid: tUid,
          controller: c.controller,
        });
      }
      break;
    }
    case 'retire': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c) continue;
        moveCard(state, tUid, 'drop', c.owner, 'retire_effect', {
          ruleId: '7.18',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
      }
      break;
    }
    case 'bind': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c) continue;
        moveCard(state, tUid, 'bind', c.owner, 'bind_effect', {
          facing: eff.faceDown ? 'faceDown' : 'faceUp',
          bindPileId: ctx.abilityId,
          ruleId: '7.29',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
      }
      break;
    }
    case 'lock': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c || c.zone !== 'rearGuardCircle' || !c.circleId) continue;
        c.isLocked = true;
        c.facing = 'faceDown';
        c.orientation = 'stand';
        const circle = state.players[c.controller].circles[c.circleId];
        if (circle) circle.type = 'Lock';
        state.players[selfPid].lockedThisTurn = (state.players[selfPid].lockedThisTurn ?? 0) + 1;
        emitEvent(state, 'UNIT_LOCKED', selfPid, `Unit on ${c.circleId} was locked.`, {
          ruleId: '7.30',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        queueAutoTriggers(state, {
          event: 'WHEN_LOCKED',
          subjectCardUid: tUid,
          controller: c.controller,
        });
      }
      break;
    }
    case 'unlock': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c || !c.isLocked || !c.circleId) continue;
        c.isLocked = false;
        c.facing = 'faceUp';
        c.orientation = 'stand';
        const circle = state.players[c.controller].circles[c.circleId];
        if (circle) circle.type = circle.isStage ? 'Stage' : 'Rear-guard';
        emitEvent(state, 'UNIT_UNLOCKED', c.controller, `${state.registry[c.defId]?.name ?? tUid} unlocked.`, {
          ruleId: '7.31',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        queueAutoTriggers(state, {
          event: 'WHEN_UNLOCKED',
          subjectCardUid: tUid,
          controller: c.controller,
        });
      }
      break;
    }
    case 'deleteVanguard': {
      const targetPid = eff.owner === 'self' ? selfPid : oppPid;
      const vgUid = getPrimaryVanguardUid(state, targetPid);
      if (vgUid && state.cards[vgUid]) {
        const vg = state.cards[vgUid]!;
        vg.isDeleted = true;
        vg.facing = 'faceDown';
        emitEvent(state, 'VANGUARD_DELETED', selfPid, `${targetPid}'s vanguard was deleted.`, {
          ruleId: '7.32',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        queueAutoTriggers(state, {
          event: 'WHEN_DELETED',
          subjectCardUid: vgUid,
          controller: targetPid,
        });
      }
      break;
    }
    case 'superiorCall': {
      const targetPid = eff.owner === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      const effectiveAmount = eff.amountFromLastCost ? (ctx.lastCostPaidAmount ?? 0) : eff.amount;
      if (effectiveAmount <= 0) {
        if (eff.fromZone === 'deck') shuffleInPlace(state, p.zoneOrder.deck);
        break;
      }
      const candidates = eff.callSelf
        ? sourceCard.zone === eff.fromZone
          ? [sourceCard.uid]
          : []
        : p.zoneOrder[eff.fromZone].filter((u) => {
            const c = state.cards[u];
            return c && cardMatchesFilter(state, c, eff.filter, sourceCard, ctx.lastCostCardNames);
          });
      const legalCircles = getLegalRearGuardCircles(state, targetPid, Boolean(eff.openCircleOnly));

      if (candidates.length === 0 || legalCircles.length === 0) {
        if (eff.fromZone === 'deck') {
          shuffleInPlace(state, p.zoneOrder.deck);
        }
        break;
      }

      if (state.interactivePrompts) {
        if (eff.callSelf) {
          promptChooseCircleForCall(state, {
            chooserPid: targetPid,
            targetPid,
            cardUid: sourceCard.uid,
            pendingCardUids: [sourceCard.uid],
            openCircleOnly: Boolean(eff.openCircleOnly),
            title: `${ctx.sourceCardName}: Choose which Rear-Guard Circle (RC) to call ${ctx.sourceCardName} to`,
            continuation: {
              kind: 'superiorCallCircle',
              callerAbilityOwner: selfPid,
              targetPid,
              pendingCardUids: [sourceCard.uid],
              effect: eff,
              sourceCardUid: ctx.sourceCardUid,
              sourceCardName: ctx.sourceCardName,
              abilityId: ctx.abilityId,
              chosenTargetUids: ctx.chosenTargetUids,
              fromZone: ctx.fromZone,
              lastCostPaidAmount: ctx.lastCostPaidAmount,
              lastCostCardNames: ctx.lastCostCardNames,
              calledUids: [],
              remainingEffects: continuationMeta?.remainingEffects ?? [],
              abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
              stepLabels: continuationMeta?.stepLabels,
              completedSteps: continuationMeta?.completedSteps ?? 0,
            },
          });
          return true;
        }
        const distinctNamesCount = eff.differentNames
          ? new Set(candidates.map((u) => state.registry[state.cards[u]!.defId]?.name ?? u)).size
          : candidates.length;
        const maxPick = Math.min(effectiveAmount, distinctNamesCount, legalCircles.length);
        const minPick = eff.upTo ? 0 : maxPick;
        const zoneLabel =
          eff.owner === 'opponent' ? `your opponent's ${eff.fromZone}` : `your ${eff.fromZone}`;
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: selfPid,
          kind: 'chooseSuperiorCallCard',
          title: `${ctx.sourceCardName}: Choose ${eff.upTo ? `up to ${maxPick}` : maxPick} card(s)${eff.differentNames ? ' with different names' : ''} from ${zoneLabel} to call to (RC)${eff.owner === 'opponent' ? ' (opponent will then choose which RC)' : ''}`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '6.2.2.2',
          minChoices: minPick,
          maxChoices: maxPick,
          options: candidates.map((uid) => {
            const c = state.cards[uid]!;
            const d = state.registry[c.defId];
            return {
              id: uid,
              label: d ? `${d.name} (G${d.grade} • ${d.power.toLocaleString()})` : uid,
              description: `From ${eff.owner === 'opponent' ? "Opponent's" : 'Your'} ${eff.fromZone}`,
              cardUid: uid,
            };
          }),
          continuation: {
            kind: 'superiorCallCard',
            callerAbilityOwner: selfPid,
            targetPid,
            effect: eff,
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            fromZone: ctx.fromZone,
            lastCostPaidAmount: ctx.lastCostPaidAmount,
            lastCostCardNames: ctx.lastCostCardNames,
            remainingEffects: continuationMeta?.remainingEffects ?? [],
            abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            stepLabels: continuationMeta?.stepLabels,
            completedSteps: continuationMeta?.completedSteps ?? 0,
          },
        };
        return true;
      }

      const openCircles = legalCircles.filter((c) => c.unitUids.length === 0);
      const occupiedCircles = legalCircles.filter((c) => c.unitUids.length > 0);
      const destCircles = eff.openCircleOnly ? openCircles : [...openCircles, ...occupiedCircles];
      const chosenCandidates: string[] = [];
      const seenNames = new Set<string>();
      for (const u of candidates) {
        if (chosenCandidates.length >= Math.min(effectiveAmount, destCircles.length)) break;
        const name = state.registry[state.cards[u]!.defId]?.name ?? u;
        if (eff.differentNames && seenNames.has(name)) continue;
        seenNames.add(name);
        chosenCandidates.push(u);
      }
      const calledUids: string[] = [];
      for (let i = 0; i < chosenCandidates.length; i++) {
        const placed = finishSuperiorCallPlacement(state, {
          callerAbilityOwner: selfPid,
          targetPid,
          cardUid: chosenCandidates[i]!,
          circleId: destCircles[i]!.id,
          fromZone: eff.fromZone,
          orientation: eff.orientation,
          retireAtEndOfTurn: Boolean(eff.retireAtEndOfTurn),
          magiaReturnToSoul: Boolean(eff.magiaReturnToSoul),
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        if (placed) calledUids.push(placed.uid);
      }
      ctx.lastCalledUids = calledUids;
      if (eff.fromZone === 'deck') {
        shuffleInPlace(state, p.zoneOrder.deck);
      }
      break;
    }
    case 'superiorRide': {
      const p = state.players[selfPid];
      if (p.cannotRideThisTurn) {
        emitEvent(state, 'RIDE_BLOCKED', selfPid, `${selfPid} cannot ride this turn (${ctx.sourceCardName}).`, {
          ruleId: '6.3',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        break;
      }
      const candidate = p.zoneOrder[eff.fromZone].find((u) => {
        const c = state.cards[u];
        return c && cardMatchesFilter(state, c, eff.filter, sourceCard);
      });
      if (candidate) {
        const vc = p.circles['VC'];
        if (vc) {
          for (const prevUid of [...vc.unitUids]) {
            moveCard(state, prevUid, 'soul', selfPid, 'ride_soul', {
              ruleId: '6.3.3.5',
              causeCardUid: ctx.sourceCardUid,
              causeCardName: ctx.sourceCardName,
            });
          }
          moveCard(state, candidate, 'vanguardCircle', selfPid, 'superior_ride', {
            toCircleId: 'VC',
            orientation: eff.orientation,
            isCallOrRide: true,
            ruleId: '6.3.2.2',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
          });
        }
      }
      if (eff.fromZone === 'deck') shuffleInPlace(state, p.zoneOrder.deck);
      break;
    }
    case 'search': {
      const p = state.players[selfPid];
      const searchZones: Array<'deck' | 'drop' | 'soul' | 'bind'> =
        eff.fromZone === 'deckOrDrop' ? ['deck', 'drop'] : [eff.fromZone];
      const candidateEntries: Array<{ uid: string; zone: 'deck' | 'drop' | 'soul' | 'bind' }> = [];
      for (const z of searchZones) {
        for (const u of p.zoneOrder[z]) {
          const c = state.cards[u];
          if (c && cardMatchesFilter(state, c, eff.filter, sourceCard)) {
            candidateEntries.push({ uid: u, zone: z });
          }
        }
      }

      if (candidateEntries.length === 0) {
        emitEvent(state, 'SEARCH_NO_MATCH', selfPid, `${ctx.sourceCardName}: no matching cards found in ${eff.fromZone}.`, {
          ruleId: '7.11',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        });
        if (searchZones.includes('deck') && eff.shuffleAfter) {
          shuffleInPlace(state, p.zoneOrder.deck);
        }
        break;
      }

      if (state.interactivePrompts) {
        const maxPick = Math.min(eff.amount, candidateEntries.length);
        const minPick = eff.upTo ? 0 : maxPick;
        const zoneDesc = eff.fromZone === 'deckOrDrop' ? 'Deck or Drop' : eff.fromZone;
        const candidateZones: Record<string, string> = {};
        for (const e of candidateEntries) candidateZones[e.uid] = e.zone;
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: selfPid,
          kind: 'chooseSearchCard',
          title: `${ctx.sourceCardName}: Search ${zoneDesc} — choose ${eff.upTo ? `up to ${maxPick}` : maxPick} card(s) to put into ${eff.toZone}${eff.reveal ? ' (revealed to opponent)' : ''}`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '7.11',
          minChoices: minPick,
          maxChoices: maxPick,
          options: candidateEntries.map(({ uid, zone }) => {
            const c = state.cards[uid]!;
            const d = state.registry[c.defId];
            const zTag = zone === 'deck' ? 'Deck' : zone === 'drop' ? 'Drop' : zone;
            return {
              id: uid,
              label: d ? `${d.name} (G${d.grade}) — [${zTag}]` : `${uid} [${zTag}]`,
              description: `Located in your ${zTag}`,
              cardUid: uid,
            };
          }),
          continuation: {
            kind: 'searchCard',
            owner: selfPid,
            effect: eff,
            candidateZones,
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            remainingEffects: continuationMeta?.remainingEffects ?? [],
            abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            stepLabels: continuationMeta?.stepLabels,
            completedSteps: continuationMeta?.completedSteps ?? 0,
          },
        };
        return true;
      }

      const count = Math.min(eff.amount, candidateEntries.length);
      let pickedFromDeck = false;
      for (let i = 0; i < count; i++) {
        const entry = candidateEntries[i]!;
        if (entry.zone === 'deck') pickedFromDeck = true;
        const pickedCard = state.cards[entry.uid];
        const pickedDef = pickedCard ? state.registry[pickedCard.defId] : undefined;
        moveCard(state, entry.uid, eff.toZone, selfPid, 'search_effect', {
          ruleId: '7.11',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        if (eff.reveal && pickedDef) {
          pushPublicReveal(state, {
            id: nextUid(state, 'rev'),
            owner: selfPid,
            kind: 'lookPick',
            defId: pickedDef.id,
            cardName: pickedDef.name,
            triggerIcon: pickedDef.triggerIcon,
            contextLabel: ctx.sourceCardName,
            privateToOwner: false,
          });
        }
      }
      if (eff.shuffleAfter && (pickedFromDeck || eff.fromZone === 'deck')) {
        shuffleInPlace(state, p.zoneOrder.deck);
      }
      break;
    }
    case 'lookTopDeck': {
      const p = state.players[selfPid];
      const topCards = p.zoneOrder.deck.slice(0, eff.amount);
      if (topCards.length === 0) break;

      if (state.interactivePrompts && !ctx.deckClicked) {
        const stepLabels = continuationMeta?.stepLabels;
        const completedSteps = continuationMeta?.completedSteps ?? 0;
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: selfPid,
          kind: 'clickDeck',
          title: `${ctx.sourceCardName}: Click your glowing Deck to look at the top ${eff.amount} card(s)!`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '7.7',
          stepInfo: stepLabels && stepLabels.length > 0 ? { current: Math.min(completedSteps + 1, stepLabels.length), total: stepLabels.length, labels: stepLabels } : undefined,
          minChoices: 1,
          maxChoices: 1,
          options: [{ id: 'click_deck', label: `Click Deck (Reveal Top ${eff.amount})` }],
          continuation: {
            kind: 'clickDeck',
            owner: selfPid,
            deckAction: 'lookTopDeck',
            effect: eff,
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            remainingEffects: continuationMeta?.remainingEffects ?? [],
            abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            stepLabels,
            completedSteps: completedSteps + 1,
          },
        };
        return true;
      }

      const revealedCards = topCards.map((uid) => {
        const c = state.cards[uid];
        return {
          cardUid: uid,
          matchesFilter: Boolean(c && cardMatchesFilter(state, c, eff.filter, sourceCard)),
        };
      });
      const matchingOptions = revealedCards
        .filter((rc) => rc.matchesFilter)
        .map((rc) => {
          const d = state.registry[state.cards[rc.cardUid]!.defId];
          return {
            id: rc.cardUid,
            label: d ? `${d.name} (G${d.grade})` : rc.cardUid,
            cardUid: rc.cardUid,
          };
        });

      const maxPick = Math.max(0, Math.min(eff.pickUpTo, matchingOptions.length));
      emitEvent(
        state,
        'TOP_DECK_REVEALED',
        selfPid,
        `${ctx.sourceCardName} looked at the top ${topCards.length} card(s) of deck (${matchingOptions.length} match).`,
        {
          ruleId: '7.7',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
          payload: { count: topCards.length, matches: matchingOptions.length },
        },
      );

      state.pendingDecision = {
        id: nextUid(state, 'dec'),
        player: selfPid,
        kind: 'lookTopDeck',
        title:
          matchingOptions.length > 0
            ? `${ctx.sourceCardName}: Choose up to ${maxPick} matching card(s) from top ${topCards.length}`
            : `${ctx.sourceCardName}: No matching cards in top ${topCards.length} — Skip & return to deck`,
        sourceCardUid: ctx.sourceCardUid,
        sourceCardName: ctx.sourceCardName,
        ruleId: '7.7',
        minChoices: 0,
        maxChoices: maxPick,
        options: matchingOptions,
        revealedCards,
        continuation: {
          kind: 'lookTopDeck',
          owner: selfPid,
          effect: eff,
          topCardUids: topCards,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          abilityId: ctx.abilityId,
          remainingEffects: continuationMeta?.remainingEffects ?? [],
          abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
        },
      };
      return true;
    }
    case 'moveToZone': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c) continue;
        const zone: ZoneName =
          eff.toZone === 'deckTop' || eff.toZone === 'deckBottom' ? 'deck' : eff.toZone;
        moveCard(state, tUid, zone, c.owner, 'move_to_zone_effect', {
          position: eff.toZone === 'deckBottom' ? 'bottom' : 'top',
          ruleId: '7.4',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      break;
    }
    case 'heal': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      for (let i = 0; i < eff.amount; i++) {
        const dmgUid = p.zoneOrder.damage[p.zoneOrder.damage.length - 1];
        if (!dmgUid) break;
        moveCard(state, dmgUid, 'drop', targetPid, 'heal_effect', {
          ruleId: '7.20',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      break;
    }
    case 'dealDamage': {
      const targetPid = eff.targetPlayer === 'self' ? selfPid : oppPid;
      state.players[targetPid].vanguardDamage += eff.amount;
      emitEvent(state, 'SKILL_DAMAGE_DEALT', selfPid, `${targetPid} dealt ${eff.amount} damage.`, {
        ruleId: '7.35',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      break;
    }
    case 'getImaginaryGift': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      state.players[targetPid].pendingGifts.push({
        clanType: eff.clanType,
        giftType: eff.giftType,
      });
      emitEvent(
        state,
        'IMAGINARY_GIFT_QUEUED',
        targetPid,
        `${targetPid} acquired Imaginary Gift: ${eff.clanType}.`,
        {
          ruleId: '16.3',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        },
      );
      break;
    }
    case 'createToken': {
      const targetPid = eff.player === 'opponent' ? oppPid : selfPid;
      const p = state.players[targetPid];
      const spec = TOKEN_DEFAULTS[eff.tokenName] ?? {
        name: eff.tokenName,
        grade: 0,
        power: 5000,
        critical: 1,
        skillIcon: 'boost' as const,
        race: eff.tokenName,
      };
      const tokenDefId = `token:${eff.tokenName.toLowerCase().replace(/\s+/g, '-')}`;
      if (!state.registry[tokenDefId]) {
        state.registry[tokenDefId] = {
          id: tokenDefId,
          name: spec.name,
          additionalNames: [],
          clans: [],
          nations: [],
          race: spec.race,
          grade: spec.grade,
          power: spec.power,
          shield: null,
          critical: spec.critical ?? 1,
          triggerIcon: null,
          triggerPower: 0,
          mainType: 'unit',
          subType: 'normal',
          specialType: null,
          skillIcon: spec.skillIcon ?? null,
          specialIcon: null,
          fighterIcon: null,
          verbatimText: '',
          isToken: true,
          isSentinel: false,
          isRegalisPiece: false,
          isAceUnit: false,
          isFlag: false,
          abilities: [],
          needsPrimitive: [],
          status: 'verified',
          rulesVersion: state.rulesVersion,
          sourceHash: 'token',
          effectHash: 'token',
        };
      }
      const openCircles = Object.values(p.circles).filter(
        (c) => (c.type === 'Rear-guard' || c.type === 'Stage') && c.unitUids.length === 0,
      );
      const count = Math.min(eff.amount, openCircles.length);
      for (let i = 0; i < count; i++) {
        const circle = openCircles[i]!;
        const tUid = nextUid(state, 'tok');
        state.tokensCreatedCount += 1;
        state.cards[tUid] = {
          uid: tUid,
          defId: tokenDefId,
          owner: targetPid,
          controller: targetPid,
          zone: 'rearGuardCircle',
          circleId: circle.id,
          orientation: 'stand',
          facing: 'faceUp',
          activeSide: 'front',
          originatedInRideDeck: false,
          zoneEntryTimestamp: state.nextSeq,
          fieldEntryTimestamp: state.nextSeq,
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
        circle.unitUids.push(tUid);
        p.calledToFieldOrGCThisTurn += 1;
        emitEvent(state, 'TOKEN_CREATED', targetPid, `Called ${spec.name} token to ${circle.id}.`, {
          ruleId: '15.4.6.1',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          payload: { uid: tUid, circleId: circle.id, tokenName: spec.name },
        });
      }
      break;
    }
    case 'cannotBeHit': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '15.3.3',
          kind: 'cannotBeHit',
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
        emitEvent(state, 'CANNOT_BE_HIT', selfPid, `Unit cannot be hit until end of ${eff.duration}.`, {
          ruleId: '15.3.3',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      break;
    }
    case 'grantRestriction': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '1.3.3',
          kind: 'restriction',
          textValue: eff.restriction,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'legionWithMate': {
      const p = state.players[selfPid];
      const mateUid = p.zoneOrder.deck.find((u) => {
        const d = state.registry[state.cards[u]?.defId ?? ''];
        return d?.name === eff.mateName;
      });
      const leaderUid = getPrimaryVanguardUid(state, selfPid);
      if (mateUid && leaderUid && state.cards[leaderUid] && state.cards[mateUid]) {
        const leader = state.cards[leaderUid]!;
        moveCard(state, mateUid, 'vanguardCircle', selfPid, 'legion_mate', {
          toCircleId: 'VC',
          orientation: leader.orientation,
          isStrideOrHeartTransition: true,
          ruleId: '6.4.1.3',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        leader.legionRole = 'leader';
        leader.legionPartnerUid = mateUid;
        state.cards[mateUid]!.legionRole = 'mate';
        state.cards[mateUid]!.legionPartnerUid = leaderUid;
        p.legionedThisTurn = true;
        shuffleInPlace(state, p.zoneOrder.deck);
        emitEvent(state, 'LEGION_PERFORMED', selfPid, `${ctx.sourceCardName} legioned with ${eff.mateName}!`, {
          ruleId: '6.4',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        queueAutoTriggers(state, {
          event: 'WHEN_LEGIONS',
          subjectCardUid: leaderUid,
          controller: selfPid,
        });
      }
      break;
    }
    case 'setPower': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.11.1.9',
          kind: 'setPower',
          value: eff.value,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'setCritical': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.11.1.9',
          kind: 'setCritical',
          value: eff.value,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'setDrive': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.11.1.9',
          kind: 'setDrive',
          value: eff.value,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'setShield': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.11.1.9',
          kind: 'setShield',
          value: eff.value,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'gradeMod': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.11.1.9',
          kind: eff.setValue !== undefined ? 'setGrade' : 'grade',
          value: eff.setValue !== undefined ? eff.setValue : eff.amount,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'shuffleDeck': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      shuffleInPlace(state, state.players[targetPid].zoneOrder.deck);
      emitEvent(state, 'DECK_SHUFFLED', targetPid, `${targetPid} shuffled their deck.`, {
        ruleId: '7.5.1',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      queueAutoTriggers(state, {
        event: 'WHEN_SHUFFLED',
        controller: targetPid,
      });
      break;
    }
    case 'discardTopDeck': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const deck = state.players[targetPid].zoneOrder.deck;
      for (let i = 0; i < eff.amount; i++) {
        const top = deck[0];
        if (!top) break;
        moveCard(state, top, 'drop', targetPid, 'discard_top_deck', {
          ruleId: '7.9.1',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      break;
    }
    case 'turnFaceUp': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c) continue;
        c.facing = 'faceUp';
        if (c.isLocked) {
          c.isLocked = false;
          c.orientation = 'stand';
        }
        if (c.isDeleted) c.isDeleted = false;
        queueAutoTriggers(state, {
          event: 'WHEN_TURNED_FACE_UP',
          subjectCardUid: tUid,
          controller: c.controller,
        });
      }
      break;
    }
    case 'turnFaceDown': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (c) c.facing = 'faceDown';
      }
      break;
    }
    case 'rescue': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const dmg = state.players[targetPid].zoneOrder.damage;
      for (let i = 0; i < eff.amount; i++) {
        const cardUid = dmg[dmg.length - 1];
        if (!cardUid) break;
        moveCard(state, cardUid, 'drop', targetPid, 'rescue_heal', {
          ruleId: '14.19.1.1',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      state.players[targetPid].vanguardDamage += eff.amount;
      emitEvent(state, 'RESCUE_TRIGGERED', targetPid, `${targetPid} performed Rescue ${eff.amount}.`, {
        ruleId: '14.19',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      break;
    }
    case 'getCrest': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const needle = eff.crestName.trim().toLowerCase();
      const existingDef = Object.values(state.registry).find(
        (d) =>
          (d.mainType === 'crest' || d.mainType === 'rideDeckCrest') &&
          d.name.trim().toLowerCase() === needle,
      );
      const crestDefId =
        existingDef?.id ?? `pseudo:crest:${needle.replace(/[^a-z0-9]+/g, '-')}`;
      if (!state.registry[crestDefId]) {
        state.registry[crestDefId] = {
          id: crestDefId,
          name: eff.crestName,
          additionalNames: [],
          clans: [],
          nations: [],
          grade: 0,
          power: 0,
          shield: null,
          critical: 0,
          triggerIcon: null,
          triggerPower: 0,
          mainType: 'crest',
          subType: 'normal',
          specialType: 'marker',
          skillIcon: null,
          specialIcon: null,
          fighterIcon: null,
          verbatimText: eff.crestName,
          isToken: true,
          isSentinel: false,
          isRegalisPiece: false,
          isAceUnit: false,
          isFlag: false,
          grantsEnergyGenerator: needle === 'energy generator',
          abilities: [],
          needsPrimitive: [],
          status: 'verified',
          rulesVersion: state.rulesVersion,
          sourceHash: crestDefId,
          effectHash: crestDefId,
        };
      }
      if (
        needle === 'energy generator' ||
        Boolean(state.registry[crestDefId]?.grantsEnergyGenerator)
      ) {
        state.players[targetPid].energyLimit = 10;
      }
      const cUid = nextUid(state, 'crest');
      state.tokensCreatedCount += 1;
      state.cards[cUid] = {
        uid: cUid,
        defId: crestDefId,
        owner: targetPid,
        controller: targetPid,
        zone: 'crest',
        circleId: null,
        orientation: 'stand',
        facing: 'faceUp',
        activeSide: 'front',
        originatedInRideDeck: false,
        zoneEntryTimestamp: state.nextSeq,
        fieldEntryTimestamp: 0,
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
      state.players[targetPid].zoneOrder.crest.push(cUid);
      emitEvent(state, 'CREST_GAINED', targetPid, `${targetPid} gained crest "${eff.crestName}".`, {
        ruleId: '7.14.6',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      break;
    }
    case 'putRecordMarker': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const rc = Object.values(state.players[targetPid].circles).find(
        (c) => (c.type === 'Rear-guard' || c.type === 'Stage') && !c.markers.some((m) => m.name === eff.markerName),
      ) ?? state.players[targetPid].circles['RC_LF'];
      if (rc) {
        rc.markers.push({
          id: nextUid(state, 'marker'),
          name: eff.markerName,
          owner: targetPid,
          circleId: rc.id,
          powerBonus: eff.powerBonus ?? (eff.markerName === 'Dragontree' ? 5000 : undefined),
          ownTurnOnly: eff.ownTurnOnly ?? eff.markerName === 'Dragontree',
        });
        emitEvent(state, 'MARKER_PLACED', targetPid, `Placed "${eff.markerName}" marker on ${rc.id}.`, {
          ruleId: '7.4.2',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      break;
    }
    case 'changeWorld': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      state.players[targetPid].world = eff.world;
      emitEvent(state, 'WORLD_CHANGED', targetPid, `${targetPid}'s world became ${eff.world}.`, {
        ruleId: '7.43.2',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      break;
    }
    case 'setSpecialState': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (c && !c.specialStates.includes(eff.stateName)) {
          c.specialStates.push(eff.stateName);
        }
      }
      break;
    }
    case 'putAsGauge': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const deck = state.players[targetPid].zoneOrder.deck;
      for (let i = 0; i < eff.amount; i++) {
        const top = deck[0];
        if (!top) break;
        moveCard(state, top, 'gauge', targetPid, 'put_as_gauge', {
          facing: 'faceDown',
          ruleId: '7.40.1',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        const card = state.cards[top];
        if (card) {
          card.gaugeTargetUid = ctx.sourceCardUid;
          if (eff.gaugeName) card.gaugeName = eff.gaugeName;
          queueAutoTriggers(state, {
            event: 'WHEN_GAUGE_PUT',
            subjectCardUid: top,
            controller: targetPid,
          });
        }
      }
      break;
    }
    case 'payGauge': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const gauge = state.players[targetPid].zoneOrder.gauge;
      for (let i = 0; i < eff.amount; i++) {
        const gUid = gauge[gauge.length - 1];
        if (!gUid) break;
        moveCard(state, gUid, 'drop', targetPid, 'pay_gauge', {
          ruleId: '17.16.5.4',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      break;
    }
    case 'imprison': {
      const hasPrison = state.players[selfPid].zoneOrder.orderZone.some((u) => {
        const d = state.registry[state.cards[u]?.defId ?? ''];
        return d?.subType === 'prison';
      });
      if (!hasPrison) break;
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        moveCard(state, tUid, 'orderZone', selfPid, 'imprison', {
          ruleId: '17.5.1.1',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
      }
      break;
    }
    case 'timeLeap': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      const p = state.players[selfPid];
      for (const tUid of targets) {
        const tc = state.cards[tUid];
        const tDef = tc ? state.registry[tc.defId] : undefined;
        if (!tc || !tDef) continue;
        const targetGrade = tDef.grade + 1;
        moveCard(state, tUid, 'bind', tc.owner, 'time_leap_bind', {
          facing: 'faceUp',
          ruleId: '7.33.1.1',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        const callUid = p.zoneOrder.deck.find((u) => (state.registry[state.cards[u]?.defId ?? '']?.grade ?? -1) === targetGrade);
        const openRc = Object.values(p.circles).find((c) => (c.type === 'Rear-guard' || c.type === 'Stage') && c.unitUids.length === 0);
        if (callUid && openRc) {
          moveCard(state, callUid, 'rearGuardCircle', selfPid, 'time_leap_call', {
            toCircleId: openRc.id,
            orientation: 'stand',
            ruleId: '7.33.1.1',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
          });
          state.cards[callUid]?.specialStates.push('timeLeaped');
          shuffleInPlace(state, p.zoneOrder.deck);
          queueAutoTriggers(state, {
            event: 'WHEN_TIME_LEAP',
            subjectCardUid: callUid,
            controller: selfPid,
          });
        }
      }
      break;
    }
    case 'extraTurn': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      if (!state.extraTurnQueue) state.extraTurnQueue = [];
      state.extraTurnQueue.push(targetPid);
      emitEvent(state, 'EXTRA_TURN_ADDED', targetPid, `${targetPid} gained an extra turn (CR 18.2).`, {
        ruleId: '18.2.1',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      break;
    }
    case 'endTurnNow': {
      state.modifiers = state.modifiers.filter((m) => m.duration === 'turn' || m.duration === 'game' || m.duration === 'untilEndOfOpponentNextTurn');
      state.phase = 'end';
      state.battleStep = 'none';
      emitEvent(state, 'TURN_ENDED_BY_EFFECT', selfPid, 'Turn ended immediately by card effect (CR 18.4).', {
        ruleId: '18.4.1',
        causeCardUid: ctx.sourceCardUid,
        causeCardName: ctx.sourceCardName,
      });
      break;
    }
    case 'winGame': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      state.winner = targetPid;
      state.winReason = `${targetPid} won by card effect (${ctx.sourceCardName}, CR 1.2.5).`;
      state.phase = 'finished';
      emitEvent(state, 'GAME_ENDED', targetPid, state.winReason, { ruleId: '1.2.5' });
      break;
    }
    case 'loseGame': {
      const loser: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const winner: PlayerId = loser === 'p0' ? 'p1' : 'p0';
      state.winner = winner;
      state.winReason = `${loser} lost by card effect (${ctx.sourceCardName}, CR 1.2.5).`;
      state.phase = 'finished';
      emitEvent(state, 'GAME_ENDED', winner, state.winReason, { ruleId: '1.2.5' });
      break;
    }
    case 'addName': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '2.1.2',
          kind: 'addName',
          textValue: eff.name,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'loseAbilities': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '7.14.2',
          kind: 'loseAbilities',
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'activatePersonaRide': {
      const targetPid: PlayerId = eff.player === 'opponent' ? (selfPid === 'p0' ? 'p1' : 'p0') : selfPid;
      const tp = state.players[targetPid];
      if (tp.cannotPersonaRideThisTurn) {
        emitEvent(state, 'PERSONA_RIDE_BLOCKED', targetPid, `${targetPid} cannot activate Persona Ride this turn (${ctx.sourceCardName}).`, {
          ruleId: '7.15',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        break;
      }
      tp.personaRodeThisTurn = true;
      const top = tp.zoneOrder.deck[0];
      if (top) {
        moveCard(state, top, 'hand', targetPid, 'persona_ride_draw', { ruleId: '7.15.1.4.1' });
      }
      for (const circle of Object.values(tp.circles)) {
        if (circle.row === 'front') {
          state.modifiers.push({
            id: nextUid(state, 'mod'),
            sourceCardUid: `persona-ride:${targetPid}:${circle.id}`,
            sourceCardName: 'Persona Ride',
            sourceAbilityId: 'persona-ride',
            ruleId: '7.15.1.4.2',
            kind: 'power',
            value: 10000,
            duration: 'turn',
            timestamp: state.nextSeq,
            appliesToAllInCircle: true,
            circleId: circle.id,
            circleOwner: targetPid,
          });
        }
      }
      emitEvent(state, 'PERSONA_RIDE', targetPid, `${targetPid} activated Persona Ride! (+1 Draw & Front Row +10000)`, {
        ruleId: '7.15.1.4',
      });
      break;
    }
    case 'retryUnit': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const c = state.cards[tUid];
        if (!c) continue;
        c.orientation = 'stand';
        if (!c.specialStates.includes('retried')) c.specialStates.push('retried');
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '17.15.2.2',
          kind: 'power',
          value: 5000,
          duration: 'turn',
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
      }
      break;
    }
    case 'putOrderToZone': {
      const p = state.players[selfPid];
      const pool = p.zoneOrder[eff.fromZone];
      const found = pool.find((u) => {
        const c = state.cards[u];
        const d = c ? state.registry[c.defId] : undefined;
        return Boolean(c && d && d.mainType === 'order' && cardMatchesFilter(state, c, eff.filter, sourceCard));
      });
      if (found) {
        moveCard(state, found, 'orderZone', selfPid, 'put_order_to_zone', {
          ruleId: '11.8.3.3',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
        });
        if (eff.fromZone === 'deck') shuffleInPlace(state, p.zoneOrder.deck);
      }
      break;
    }
    case 'grantSkill': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.11.1.5',
          kind: 'grantSkill',
          textValue: eff.skillIcon,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
        emitEvent(
          state,
          'SKILL_GRANTED',
          selfPid,
          `${state.registry[state.cards[tUid]?.defId ?? '']?.name ?? tUid} gained "${eff.skillIcon}" (${eff.duration}).`,
          {
            ruleId: '11.11.1.5',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
            payload: { targetUid: tUid, skillIcon: eff.skillIcon, duration: eff.duration },
          },
        );
      }
      break;
    }
    case 'dominate': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        const tc = state.cards[tUid];
        if (!tc || (tc.zone !== 'rearGuardCircle' && tc.zone !== 'vanguardCircle')) continue;
        tc.isDominated = true;
        tc.dominatingPlayer = selfPid;
        tc.orientation = 'stand';
        state.players[selfPid].dominatedCountThisTurn = (state.players[selfPid].dominatedCountThisTurn ?? 0) + 1;
        state.players[selfPid].totalDominatedThisGame = (state.players[selfPid].totalDominatedThisGame ?? 0) + 1;
        if (eff.powerBonus) {
          state.modifiers.push({
            id: nextUid(state, 'mod'),
            sourceCardUid: tUid,
            sourceCardName: ctx.sourceCardName,
            sourceAbilityId: ctx.abilityId,
            ruleId: '7.46',
            kind: 'power',
            value: eff.powerBonus,
            duration: 'turn',
            timestamp: state.nextSeq,
            appliesToAllInCircle: false,
          });
        }
        emitEvent(state, 'UNIT_DOMINATED', selfPid, `${state.registry[tc.defId]?.name ?? tUid} was Dominated by ${selfPid}!`, {
          ruleId: '7.46',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
          payload: { targetUid: tUid, dominatingPlayer: selfPid },
        });
        queueAutoTriggers(state, {
          event: 'WHEN_DOMINATED',
          subjectCardUid: tUid,
          controller: selfPid,
        });
        if (eff.startAttack) {
          const domRes = requestDominatedAttack(
            state,
            selfPid,
            tUid,
            eff.attackTarget ?? 'otherUnit',
            {
              retireAfterBattle: Boolean(eff.retireAfterBattle),
              followUp: eff.afterBattleDominateVanguard ? 'mukuroVanguard' : 'none',
              returnPhase: state.phase === 'battle' ? (state.battle.dominatedReturnPhase ?? 'main') : state.phase,
            },
            {
              sourceCardUid: ctx.sourceCardUid,
              sourceCardName: ctx.sourceCardName,
              abilityId: ctx.abilityId,
              chosenTargetUids: ctx.chosenTargetUids,
              remainingEffects: continuationMeta?.remainingEffects ?? [],
              abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            },
          );
          if (domRes === 'paused') return true;
        }
      }
      break;
    }
    case 'conditional': {
      const met = evaluateCondition(state, sourceCard, eff.condition, undefined, { fromZone: ctx.fromZone });
      emitEvent(
        state,
        met ? 'CONDITION_MET' : 'CONDITION_NOT_MET',
        selfPid,
        met
          ? `${ctx.sourceCardName}: bonus condition met (${eff.condition.check})!`
          : `${ctx.sourceCardName}: bonus condition not met (${eff.condition.check}) — skipped bonus effect.`,
        {
          ruleId: '11.3',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
          payload: { check: eff.condition.check, met },
        },
      );
      const branch = met ? eff.thenEffects : (eff.elseEffects ?? []);
      for (let i = 0; i < branch.length; i++) {
        const subEff = branch[i]!;
        const paused = executeEffectPrimitive(state, sourceCard, subEff, ctx, {
          remainingEffects: [...branch.slice(i + 1), ...(continuationMeta?.remainingEffects ?? [])],
          abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
        });
        if (paused) return true;
      }
      break;
    }
    case 'reduceNextCBCost': {
      const targets = resolveCandidateTargets(state, sourceCard, eff.target, ctx);
      for (const tUid of targets) {
        state.modifiers.push({
          id: nextUid(state, 'mod'),
          sourceCardUid: tUid,
          sourceCardName: ctx.sourceCardName,
          sourceAbilityId: ctx.abilityId,
          ruleId: '11.7',
          kind: 'cbCostDiscount',
          value: eff.amount,
          duration: eff.duration,
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
        emitEvent(
          state,
          'CB_COST_REDUCED',
          selfPid,
          `${state.registry[state.cards[tUid]?.defId ?? '']?.name ?? tUid}: next Counter-Blast cost reduced by ${eff.amount} (${eff.duration}).`,
          {
            ruleId: '11.7',
            causeCardUid: ctx.sourceCardUid,
            causeCardName: ctx.sourceCardName,
            causeAbilityId: ctx.abilityId,
          },
        );
      }
      break;
    }
    case 'chooseOneOf': {
      if (state.interactivePrompts) {
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: selfPid,
          kind: 'chooseEffectOption',
          title: `${ctx.sourceCardName}: Choose one of the following effects to perform`,
          sourceCardUid: ctx.sourceCardUid,
          sourceCardName: ctx.sourceCardName,
          ruleId: '11.3',
          minChoices: 1,
          maxChoices: 1,
          options: eff.options.map((opt, idx) => ({
            id: String(idx),
            label: opt.label,
          })),
          continuation: {
            kind: 'chooseEffectOption',
            effectOptions: eff.options,
            sourceCardUid: ctx.sourceCardUid,
            sourceCardName: ctx.sourceCardName,
            abilityId: ctx.abilityId,
            chosenTargetUids: ctx.chosenTargetUids,
            fromZone: ctx.fromZone,
            lastCostPaidAmount: ctx.lastCostPaidAmount,
            lastCostCardNames: ctx.lastCostCardNames,
            remainingEffects: continuationMeta?.remainingEffects ?? [],
            abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
            stepLabels: continuationMeta?.stepLabels,
            completedSteps: continuationMeta?.completedSteps ?? 0,
          },
        };
        return true;
      }
      const firstBranch = eff.options[0]?.effects ?? [];
      for (let i = 0; i < firstBranch.length; i++) {
        const paused = executeEffectPrimitive(state, sourceCard, firstBranch[i]!, ctx, {
          remainingEffects: [...firstBranch.slice(i + 1), ...(continuationMeta?.remainingEffects ?? [])],
          abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
        });
        if (paused) return true;
      }
      break;
    }
    case 'replaceStrideCost':
      // Declarative [CONT](hand/drop) marker evaluated during STRIDE cost selection in turns.ts
      break;
    case 'restrictRideAndPersonaRide': {
      const targetPid: PlayerId = eff.player === 'opponent' ? oppPid : selfPid;
      const tp = state.players[targetPid];
      tp.cannotRideThisTurn = true;
      tp.cannotPersonaRideThisTurn = true;
      emitEvent(
        state,
        'RIDE_AND_PERSONA_RIDE_RESTRICTED',
        targetPid,
        `${targetPid} cannot ride and cannot persona ride until end of turn (${ctx.sourceCardName}).`,
        {
          ruleId: '7.15',
          causeCardUid: ctx.sourceCardUid,
          causeCardName: ctx.sourceCardName,
          causeAbilityId: ctx.abilityId,
        },
      );
      break;
    }
  }
  return false;
}

export function markAbilityUsed(
  state: GameState,
  card: CardInstance,
  ability: Ability,
): void {
  card.abilityUsesThisTurn[ability.id] = (card.abilityUsesThisTurn[ability.id] ?? 0) + 1;
  card.abilityUsesThisGame[ability.id] = (card.abilityUsesThisGame[ability.id] ?? 0) + 1;
  const p = state.players[card.controller];
  if (ability.limit?.divineSkill) p.divineSkillUsedThisGame = true;
  if (ability.limit?.uniqueSkill) p.uniqueSkillUsedThisGame = true;
}

export function getLegalRearGuardCircles(
  state: GameState,
  targetPid: PlayerId,
  openCircleOnly: boolean,
) {
  const p = state.players[targetPid];
  const allRCs = Object.values(p.circles).filter(
    (c) => (c.type === 'Rear-guard' || c.type === 'Stage') && !c.isAstralPlane,
  );
  return openCircleOnly ? allRCs.filter((c) => c.unitUids.length === 0) : allRCs;
}

export function promptChooseCircleForCall(
  state: GameState,
  opts: {
    chooserPid: PlayerId;
    targetPid: PlayerId;
    cardUid: string;
    pendingCardUids: string[];
    openCircleOnly: boolean;
    title: string;
    continuation: Record<string, unknown>;
  },
): boolean {
  const legalCircles = getLegalRearGuardCircles(state, opts.targetPid, opts.openCircleOnly);
  if (legalCircles.length === 0) return false;
  const circleOrder: Record<string, number> = {
    RC_LF: 1,
    RC_RF: 2,
    RC_LB: 3,
    RC_CB: 4,
    RC_RB: 5,
  };
  const sorted = [...legalCircles].sort(
    (a, b) => (circleOrder[a.id] ?? 99) - (circleOrder[b.id] ?? 99),
  );
  state.pendingDecision = {
    id: nextUid(state, 'dec'),
    player: opts.chooserPid,
    kind: 'chooseCircle',
    title: opts.title,
    sourceCardUid: opts.cardUid,
    sourceCardName: state.registry[state.cards[opts.cardUid]?.defId ?? '']?.name,
    ruleId: '6.2.2.2',
    minChoices: 1,
    maxChoices: 1,
    options: sorted.map((circle) => {
      const occUid = circle.unitUids[0];
      const occDef = occUid ? state.registry[state.cards[occUid]?.defId ?? ''] : undefined;
      const rowText = circle.row === 'front' ? 'Front Row' : 'Back Row';
      return {
        id: circle.id,
        label: occDef
          ? `${circle.id} (${rowText} — Occupied: ${occDef.name}, will retire)`
          : `${circle.id} (${rowText} — Open)`,
        description: occDef ? `Overwrites & retires ${occDef.name} (CR 6.2.3.4)` : 'Empty Rear-Guard Circle',
        circleId: circle.id,
        cardUid: occUid,
      };
    }),
    continuation: opts.continuation,
  };
  return true;
}

export function finishSuperiorCallPlacement(
  state: GameState,
  opts: {
    callerAbilityOwner: PlayerId;
    targetPid: PlayerId;
    cardUid: string;
    circleId: string;
    fromZone: ZoneName;
    orientation?: 'stand' | 'rest';
    retireAtEndOfTurn?: boolean;
    magiaReturnToSoul?: boolean;
    causeCardUid: string;
    causeCardName: string;
  },
): CardInstance | null {
  const p = state.players[opts.targetPid];
  const circle = p.circles[opts.circleId];
  if (!circle) return null;
  // @rule 6.2.3.4: retire existing units on target RC
  for (const existing of [...circle.unitUids]) {
    moveCard(state, existing, 'drop', opts.targetPid, 'superior_call_overwrite', {
      ruleId: '6.2.3.4',
      causeCardUid: opts.causeCardUid,
      causeCardName: opts.causeCardName,
    });
  }
  const placed = moveCard(state, opts.cardUid, 'rearGuardCircle', opts.targetPid, 'superior_call', {
    toCircleId: circle.id,
    orientation: opts.orientation ?? 'stand',
    isCallOrRide: true,
    ruleId: '6.2.2.2',
    causeCardUid: opts.causeCardUid,
    causeCardName: opts.causeCardName,
  });
  if (placed) {
    // Set placedByAbilityOf BEFORE queuing WHEN_PLACED so Oboro Crest suppresses opp's WHEN_PLACED per CR 11.11.6!
    if (opts.targetPid !== opts.callerAbilityOwner) {
      placed.placedByAbilityOf = opts.callerAbilityOwner;
    }
    if (opts.retireAtEndOfTurn && !placed.specialStates.includes('retireEndOfTurn')) {
      placed.specialStates.push('retireEndOfTurn');
    }
    if (opts.magiaReturnToSoul && !placed.specialStates.includes('magiaToSoul')) {
      placed.specialStates.push('magiaToSoul');
    }
    queueAutoTriggers(state, {
      event: 'WHEN_PLACED',
      subjectCardUid: placed.uid,
      controller: opts.targetPid,
      fromZone: opts.fromZone,
      toZone: 'rearGuardCircle',
    });
  }
  return placed;
}

export function getDominateValidTargets(
  state: GameState,
  dominatingPid: PlayerId,
  attackerUid: string,
  attackTarget: 'otherUnit' | 'vanguard' | 'rearGuard',
): string[] {
  const oppPid: PlayerId = dominatingPid === 'p0' ? 'p1' : 'p0';
  const opp = state.players[oppPid];
  const validTargets: string[] = [];
  // CR 7.36.1.1: "unit A attacks unit B" allows choosing ANY opponent unit matching unit B
  // (front-row OR back-row rear-guards, and/or vanguard depending on attackTarget).
  for (const circle of Object.values(opp.circles)) {
    if (circle.type === 'Guardian') continue;
    for (const u of circle.unitUids) {
      const c = state.cards[u];
      if (!c || c.isHeart || c.isOriginalDress || c.isLocked || c.legionRole === 'mate') continue;
      if (u === attackerUid) continue;
      if (attackTarget === 'vanguard' && circle.type !== 'Vanguard') continue;
      if (attackTarget === 'rearGuard' && circle.type !== 'Rear-guard' && circle.type !== 'Stage') continue;
      validTargets.push(u);
    }
  }
  return validTargets;
}

export function requestDominatedAttack(
  state: GameState,
  dominatingPid: PlayerId,
  attackerUid: string,
  attackTarget: 'otherUnit' | 'vanguard' | 'rearGuard',
  opts?: {
    retireAfterBattle?: boolean;
    followUp?: 'none' | 'mukuroVanguard';
    returnPhase?: GameState['phase'];
  },
  continuationMeta?: {
    sourceCardUid?: string;
    sourceCardName?: string;
    abilityId?: string;
    chosenTargetUids?: string[];
    remainingEffects?: EffectPrimitive[];
    abilityToMarkUsed?: Ability;
  },
): 'paused' | 'started' | 'none' {
  const atkCard = state.cards[attackerUid];
  if (!atkCard || (atkCard.zone !== 'rearGuardCircle' && atkCard.zone !== 'vanguardCircle')) {
    return 'none';
  }
  const validTargets = getDominateValidTargets(state, dominatingPid, attackerUid, attackTarget);
  if (validTargets.length === 0) {
    atkCard.isDominated = false;
    atkCard.dominatingPlayer = null;
    return 'none';
  }
  const shouldPrompt =
    state.interactivePrompts &&
    (validTargets.length > 1 || (attackTarget !== 'vanguard' && validTargets.length === 1));
  if (shouldPrompt) {
    const sorted = [...validTargets].sort((a, b) => {
      const ca = state.cards[a];
      const cb = state.cards[b];
      if (ca?.zone === 'vanguardCircle' && cb?.zone !== 'vanguardCircle') return -1;
      if (cb?.zone === 'vanguardCircle' && ca?.zone !== 'vanguardCircle') return 1;
      return 0;
    });
    const atkName = state.registry[atkCard.defId]?.name ?? attackerUid;
    state.pendingDecision = {
      id: nextUid(state, 'dec'),
      player: dominatingPid,
      kind: 'chooseDominateTarget',
      title: `Dominate (${atkName}): Choose which opponent unit to attack (CR 7.36.1.1 — includes front & back row!)`,
      sourceCardUid: attackerUid,
      sourceCardName: atkName,
      ruleId: '7.36.1.1',
      minChoices: 1,
      maxChoices: 1,
      options: sorted.map((u) => {
        const tc = state.cards[u]!;
        const td = state.registry[tc.defId];
        const info = getComputedCardInfo(state, u);
        const oppCircle = tc.circleId ? state.players[tc.controller].circles[tc.circleId] : undefined;
        const rowTag =
          tc.zone === 'vanguardCircle'
            ? 'VG'
            : oppCircle?.row === 'back'
              ? `${tc.circleId} • Back Row`
              : `${tc.circleId} • Front Row`;
        return {
          id: u,
          label: `${td?.name ?? u} (${rowTag} • ${info.power.toLocaleString()} Power)`,
          description: tc.zone === 'vanguardCircle' ? "Opponent's Vanguard" : "Opponent's Rear-Guard",
          cardUid: u,
          circleId: tc.circleId ?? undefined,
        };
      }),
      continuation: {
        kind: 'dominateAttackTarget',
        dominatingPid,
        attackerUid,
        attackTarget,
        domOpts: opts ?? {},
        sourceCardUid: continuationMeta?.sourceCardUid,
        sourceCardName: continuationMeta?.sourceCardName,
        abilityId: continuationMeta?.abilityId,
        chosenTargetUids: continuationMeta?.chosenTargetUids,
        remainingEffects: continuationMeta?.remainingEffects ?? [],
        abilityToMarkUsed: continuationMeta?.abilityToMarkUsed,
      },
    };
    return 'paused';
  }
  const started = startDominatedAttack(state, dominatingPid, attackerUid, attackTarget, opts);
  return started ? 'started' : 'none';
}

/**
 * Initiates an immediate battle where a dominated opponent unit attacks another opponent unit (CR 7.36 & CR 7.39).
 */
export function startDominatedAttack(
  state: GameState,
  dominatingPid: PlayerId,
  attackerUid: string,
  attackTarget: 'otherUnit' | 'vanguard' | 'rearGuard',
  opts?: {
    retireAfterBattle?: boolean;
    followUp?: 'none' | 'mukuroVanguard';
    returnPhase?: GameState['phase'];
    explicitTargetUid?: string;
  },
): boolean {
  const atkCard = state.cards[attackerUid];
  if (!atkCard || (atkCard.zone !== 'rearGuardCircle' && atkCard.zone !== 'vanguardCircle')) {
    return false;
  }
  const validTargets = getDominateValidTargets(state, dominatingPid, attackerUid, attackTarget);
  if (validTargets.length === 0) {
    atkCard.isDominated = false;
    atkCard.dominatingPlayer = null;
    return false;
  }
  // Use explicit chosen target if provided & legal, otherwise prefer Vanguard when attacking 'otherUnit'
  const targetUid =
    opts?.explicitTargetUid && validTargets.includes(opts.explicitTargetUid)
      ? opts.explicitTargetUid
      : validTargets.find((u) => state.cards[u]?.zone === 'vanguardCircle') ?? validTargets[0]!;
  const tgtCard = state.cards[targetUid]!;

  atkCard.isDominated = true;
  atkCard.dominatingPlayer = dominatingPid;
  atkCard.orientation = 'rest';

  const domP = state.players[dominatingPid];
  domP.dominatedAttackedThisTurn = true;
  domP.dominatedAttackerUidsThisTurn = [...(domP.dominatedAttackerUidsThisTurn ?? []), attackerUid];
  domP.totalAttacksThisGame = (domP.totalAttacksThisGame ?? 0) + 1;

  state.battle.battleNumberThisTurn += 1;
  state.battle.attackingUnitUid = attackerUid;
  state.battle.attackedUnitUids = [targetUid];
  state.battle.boostingUnitUid = null;
  state.battle.driveUnitUid = null;
  state.battle.driveChecksRemaining = 0;
  state.battle.driveChecksResolved = 0;
  state.battle.attackHitUids = [];
  state.battle.attackDidNotHit = false;
  state.battle.damageResolvedThisBattle = false;
  state.battle.awaitingGuardStep = true;
  state.battle.closeStage = 'none';
  state.battle.dominatedReturnPhase = opts?.returnPhase ?? state.phase;
  state.battle.dominatedRetireUid = opts?.retireAfterBattle ? attackerUid : null;
  state.battle.dominatedFollowUp = opts?.followUp ?? 'none';

  state.phase = 'battle';
  state.battleStep = 'attack';

  emitEvent(
    state,
    'ATTACK_DECLARED',
    dominatingPid,
    `${state.registry[atkCard.defId]?.name ?? attackerUid} (Dominated by ${dominatingPid}) attacks ${state.registry[tgtCard.defId]?.name ?? targetUid}!`,
    {
      ruleId: '7.46',
      causeCardUid: attackerUid,
      causeCardName: state.registry[atkCard.defId]?.name,
      payload: { dominated: true, targetUid },
    },
  );

  const tgtKind = tgtCard.zone === 'vanguardCircle' ? 'vanguard' : 'rearGuard';
  queueAutoTriggers(state, {
    event: 'WHEN_ATTACKS',
    subjectCardUid: attackerUid,
    controller: dominatingPid,
    attackTargetKind: tgtKind,
    subjectDominated: true,
  });
  queueAutoTriggers(state, {
    event: 'WHEN_ATTACKED',
    subjectCardUid: targetUid,
    controller: tgtCard.controller,
  });
  return true;
}
