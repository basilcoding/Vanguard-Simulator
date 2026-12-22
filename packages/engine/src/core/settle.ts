import type {
  CardDefinition,
  CircleState,
  GameState,
  GiftClanType,
  GiftVariant,
  PlayerId,
} from '@vanguard/schema';
import { describeSpecificAbility } from './ability-text.js';
import { evaluateCondition, getComputedCardInfo, getPrimaryVanguardUid, isAbilityUsageAvailable } from './computed.js';
import { emitEvent, nextUid } from './events.js';
import { moveCard, pushPublicReveal } from './move-card.js';
import { canPayAllCosts, executeEffectPrimitive } from './primitives.js';
import { queueAutoTriggers, resolveStandbyAuto } from './triggers.js';

function createProtectPseudoCard(state: GameState, owner: PlayerId): void {
  const protectDefId = 'pseudo:protect';
  if (!state.registry[protectDefId]) {
    const def: CardDefinition = {
      id: protectDefId,
      name: 'Imaginary Gift: Protect',
      additionalNames: [],
      clans: [],
      nations: [],
      grade: 0,
      power: 0,
      shield: 0,
      critical: 0,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit',
      subType: 'normal',
      specialType: 'protect',
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      verbatimText: '[CONT] Sentinel. [AUTO](GC): When placed, [COST][discard a card from your hand], and one of your units cannot be hit until end of that battle.',
      isToken: true,
      isSentinel: true,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      abilities: [
        {
          id: 'protect-pg',
          type: 'auto',
          activeZones: ['GC'],
          keywords: ['sentinel'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [{ do: 'discard', amount: 1 }],
          effects: [
            {
              do: 'cannotBeHit',
              target: { kind: 'choose', owner: 'self', zone: 'field', min: 1, max: 1 },
              duration: 'battle',
            },
          ],
        },
      ],
      needsPrimitive: [],
      status: 'verified',
      rulesVersion: state.rulesVersion,
      sourceHash: 'protect',
      effectHash: 'protect',
    };
    state.registry[protectDefId] = def;
  }

  const uid = nextUid(state, 'protect');
  state.tokensCreatedCount += 1;
  state.cards[uid] = {
    uid,
    defId: protectDefId,
    owner,
    controller: owner,
    zone: 'hand',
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
  state.players[owner].zoneOrder.hand.push(uid);
  emitEvent(state, 'PROTECT_CREATED', owner, `${owner} received Imaginary Gift: Protect I into hand.`, {
    ruleId: '16.3.1.6.1',
    causeCardUid: uid,
    causeCardName: 'Imaginary Gift: Protect',
  });
}

function createAccelCircle(state: GameState, owner: PlayerId, variant: GiftVariant): CircleState {
  const p = state.players[owner];
  p.accelCirclesGained += 1;
  const n = p.accelCirclesGained;
  const isLeft = n % 2 === 1;
  const offset = Math.ceil(n / 2);
  const columnIndex = isLeft ? -offset : 2 + offset;
  const id = `ACCEL_${isLeft ? 'L' : 'R'}_${offset}`;

  const circle: CircleState = {
    id,
    owner,
    type: 'Rear-guard',
    row: 'front',
    columnIndex,
    isStage: false,
    isAstralPlane: false,
    unitUids: [],
    markers: [
      {
        id: nextUid(state, 'gift'),
        name: 'gift',
        owner,
        circleId: id,
        giftClanType: 'Accel',
        giftVariant: variant,
        powerBonus: variant === 'I' ? 10000 : 5000,
        ownTurnOnly: true,
      },
    ],
  };
  p.circles[id] = circle;
  emitEvent(state, 'ACCEL_CIRCLE_GAINED', owner, `${owner} gained Accel ${variant} circle (${id}).`, {
    ruleId: '16.3.1.5',
    payload: { circleId: id, variant },
  });

  if (variant === 'II') {
    const top = p.zoneOrder.deck[0];
    if (top) {
      if (state.interactivePrompts) {
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: owner,
          kind: 'clickDeck',
          title: 'Imaginary Gift: Accel II — Click your glowing Deck to draw 1 card!',
          ruleId: '16.3.1.5.4',
          minChoices: 1,
          maxChoices: 1,
          options: [{ id: 'click_deck', label: 'Click Deck (Accel II Draw)' }],
          continuation: { kind: 'clickDeck', owner, deckAction: 'accelIIDraw' },
        };
        return circle;
      }
      moveCard(state, top, 'hand', owner, 'accel_ii_draw', { ruleId: '16.3.1.5.4' });
    }
  }
  return circle;
}

export function applyGiftToCircle(
  state: GameState,
  owner: PlayerId,
  clanType: GiftClanType,
  variant: GiftVariant,
  circleId: string,
): void {
  const circle = state.players[owner].circles[circleId];
  if (!circle) return;
  if (clanType === 'Force') {
    circle.markers.push({
      id: nextUid(state, 'gift'),
      name: 'gift',
      owner,
      circleId,
      giftClanType: 'Force',
      giftVariant: variant,
      powerBonus: variant === 'I' ? 10000 : undefined,
      setOriginalCritical: variant === 'II' ? 2 : undefined,
      ownTurnOnly: variant === 'I',
    });
    emitEvent(state, 'GIFT_MARKER_PLACED', owner, `${owner} placed Force ${variant} on ${circleId}.`, {
      ruleId: '16.3.1.4',
      payload: { circleId, clanType, variant },
    });
  } else if (clanType === 'Protect' && variant === 'II') {
    circle.markers.push({
      id: nextUid(state, 'gift'),
      name: 'gift',
      owner,
      circleId,
      giftClanType: 'Protect',
      giftVariant: 'II',
      interceptShieldBonus: 10000,
      ownTurnOnly: false,
    });
    emitEvent(state, 'GIFT_MARKER_PLACED', owner, `${owner} placed Protect II on ${circleId}.`, {
      ruleId: '16.3.1.6.2',
      payload: { circleId, clanType, variant },
    });
  }
}

/**
 * Resolves trigger sub-abilities of a card placed in the Trigger Zone by drive or damage check.
 * @rule 11.10.2 @rule 11.10.3
 */
export function resolveTriggerZoneCard(
  state: GameState,
  owner: PlayerId,
  triggerCardUid: string,
  targetUnitUid?: string,
  standTargetUid?: string,
  opts?: {
    skipPower?: boolean;
    skipCrit?: boolean;
    critTargetUid?: string;
    deckClicked?: boolean;
    healCardUid?: string;
    phaseContext?: 'drive' | 'damage';
  },
): boolean {
  const card = state.cards[triggerCardUid];
  const def = card ? state.registry[card.defId] : undefined;
  if (!card || !def || !def.triggerIcon) return false;

  const p = state.players[owner];
  if (!opts?.skipPower) {
    p.triggersRevealedThisTurn = (p.triggersRevealedThisTurn ?? 0) + 1;
  }
  const oppPid: PlayerId = owner === 'p0' ? 'p1' : 'p0';
  const phaseCtx: 'drive' | 'damage' =
    opts?.phaseContext ?? (state.battleStep === 'drive' ? 'drive' : 'damage');

  const ownFieldUnits = Object.values(p.circles)
    .filter((c) => c.type !== 'Guardian')
    .flatMap((c) => c.unitUids)
    .filter((u) => {
      const uc = state.cards[u];
      return uc && !uc.isHeart && !uc.isOriginalDress && !uc.isLocked;
    });
  // CR 7.39.2: Units currently dominated by `owner` are treated as `owner`'s units for trigger effects
  const dominatedByOwnerUnits = Object.values(state.players[oppPid].circles)
    .filter((c) => c.type !== 'Guardian')
    .flatMap((c) => c.unitUids)
    .filter((u) => {
      const uc = state.cards[u];
      return (
        uc &&
        uc.isDominated &&
        uc.dominatingPlayer === owner &&
        !uc.isHeart &&
        !uc.isOriginalDress &&
        !uc.isLocked
      );
    });
  const unitsOnField = [...ownFieldUnits, ...dominatedByOwnerUnits];

  // Fighter's Rules p.3 / CR 11.10.1: Trigger requires a unit on VC/RC sharing a clan with the trigger
  // (when the trigger card has a clan other than Cray Elemental), EXCEPT in Premium – Extreme Fight!
  const trigClans = [...new Set([...(def.clan ? [def.clan] : []), ...def.clans])].filter(
    (c) => c && c !== 'Cray Elemental',
  );
  if (trigClans.length > 0) {
    const hasMatchingClanUnit = unitsOnField.some((u) => {
      const uClans = getComputedCardInfo(state, u).clans;
      return uClans.includes('Cray Elemental') || trigClans.some((tc) => uClans.includes(tc));
    });
    if (!hasMatchingClanUnit) {
      if (state.format === 'premium-extreme') {
        emitEvent(
          state,
          'TRIGGER_EXTREME_BYPASS',
          owner,
          `Extreme Fight (Fighter's Rules p.3): ${def.name} trigger activated without a matching clan unit on VC/RC.`,
          { ruleId: '11.10.1', causeCardUid: triggerCardUid, causeCardName: def.name },
        );
      } else {
        emitEvent(
          state,
          'TRIGGER_SKIPPED_CLAN',
          owner,
          `Trigger ${def.name} skipped: no unit on VC/RC shares clan ${trigClans.join('/')} (Fighter's Rules p.3).`,
          { ruleId: '11.10.1', causeCardUid: triggerCardUid, causeCardName: def.name },
        );
        return false;
      }
    }
  }

  // Front trigger does not require choosing a single unit (CR 11.10.2.6)
  if (def.triggerIcon === 'front') {
    const frontUnits = Object.values(p.circles)
      .filter((c) => c.row === 'front')
      .flatMap((c) => c.unitUids)
      .filter((u) => !state.cards[u]?.isHeart && !state.cards[u]?.isOriginalDress);
    for (const u of frontUnits) {
      state.modifiers.push({
        id: nextUid(state, 'trig'),
        sourceCardUid: u,
        sourceCardName: def.name,
        sourceAbilityId: 'trigger-front',
        ruleId: '11.10.2.6',
        kind: 'power',
        value: def.triggerPower || 10000,
        duration: 'turn',
        timestamp: state.nextSeq,
        appliesToAllInCircle: false,
      });
    }
    emitEvent(state, 'TRIGGER_RESOLVED', owner, `Front Trigger (${def.name}): Front row gets +${def.triggerPower || 10000}.`, {
      ruleId: '11.10.2.6',
      causeCardUid: triggerCardUid,
      causeCardName: def.name,
    });
    return false;
  }

  // Build step-by-step trigger instructions for interactive matches
  const canHealNow =
    def.triggerIcon === 'heal' &&
    p.zoneOrder.damage.length >= state.players[oppPid].zoneOrder.damage.length &&
    p.zoneOrder.damage.length > 0;
  const restedRGs =
    def.triggerIcon === 'stand'
      ? Object.values(p.circles)
          .filter((c) => c.type === 'Rear-guard' || c.type === 'Stage')
          .flatMap((c) => c.unitUids)
          .filter((u) => state.cards[u]?.orientation === 'rest' && !state.cards[u]?.isLocked)
      : [];
  const trigSteps: string[] =
    def.triggerIcon === 'critical'
      ? ['Choose unit for +Trigger Power', 'Choose unit for +1 Critical']
      : ['Choose unit for +Trigger Power'];
  if (def.triggerIcon === 'draw' || def.triggerIcon === 'over') trigSteps.push('Click Deck to Draw 1 card');
  if (canHealNow) trigSteps.push('Click a card in Damage Zone to Heal');
  if (def.triggerIcon === 'stand' && restedRGs.length > 0) trigSteps.push('Choose rested Rear-Guard to Stand');

  // Always let the player choose trigger target when interactivePrompts=true (>=1 unit),
  // including during Damage Checks and when only 1 unit is on field!
  const shouldPromptTarget =
    !opts?.skipPower &&
    !targetUnitUid &&
    (state.interactivePrompts ? unitsOnField.length >= 1 : unitsOnField.length > 1);
  if (shouldPromptTarget) {
    const atkUid = state.battle.attackingUnitUid;
    const sortedTargets = [...unitsOnField].sort((a, b) => {
      if (a === atkUid) return -1;
      if (b === atkUid) return 1;
      if (state.cards[a]?.zone === 'vanguardCircle') return -1;
      if (state.cards[b]?.zone === 'vanguardCircle') return 1;
      return 0;
    });
    const isCrit = def.triggerIcon === 'critical';
    state.pendingDecision = {
      id: nextUid(state, 'dec'),
      player: owner,
      kind: 'chooseTriggerTarget',
      title: isCrit
        ? `CRITICAL Trigger (${def.name}) — Step 1/2: Choose which unit gets +${(def.triggerPower || 10000).toLocaleString()} Power (you can pick the same or a different unit for +1 Critical next!)`
        : `${def.triggerIcon.toUpperCase()} Trigger (${def.name})! Choose which unit gets +${(def.triggerIcon === 'over' ? 100000000 : def.triggerPower || 10000).toLocaleString()} Power`,
      sourceCardUid: triggerCardUid,
      sourceCardName: def.name,
      ruleId: isCrit ? '11.10.2.2' : '11.10.3',
      stepInfo: trigSteps.length > 1 ? { current: 1, total: trigSteps.length, labels: trigSteps } : undefined,
      minChoices: 1,
      maxChoices: 1,
      options: sortedTargets.map((u) => {
        const c = state.cards[u]!;
        const d = state.registry[c.defId]!;
        const tag =
          u === atkUid && phaseCtx === 'drive'
            ? c.isDominated
              ? ' ★ DOMINATED ATTACKER'
              : ' ★ ATTACKING'
            : c.isDominated
              ? ' (Dominated)'
              : c.zone === 'vanguardCircle'
                ? ' (VG)'
                : '';
        return {
          id: u,
          label: `${d.name} (${c.circleId}${tag})`,
          cardUid: u,
          circleId: c.circleId ?? undefined,
        };
      }),
      continuation: {
        kind: 'triggerTarget',
        owner,
        triggerCardUid,
        phaseContext: phaseCtx,
      },
    };
    return true;
  }

  const chosenUid = targetUnitUid ?? unitsOnField[0] ?? getPrimaryVanguardUid(state, owner);
  const powerVal = def.triggerIcon === 'over' ? 100000000 : def.triggerPower || 10000;

  if (!opts?.skipPower && chosenUid) {
    state.modifiers.push({
      id: nextUid(state, 'trig'),
      sourceCardUid: chosenUid,
      sourceCardName: def.name,
      sourceAbilityId: `trigger-${def.triggerIcon}`,
      ruleId: '11.10.5',
      kind: 'power',
      value: powerVal,
      duration: 'turn',
      timestamp: state.nextSeq,
      appliesToAllInCircle: false,
    });
  }

  // @rule 11.10.2.2 @rule 11.10.3: Critical Trigger has two independent sub-abilities (+Power and +1 Critical)
  // that can target different units during BOTH Drive Checks and Damage Checks!
  let critRecipientUid: string | undefined = opts?.critTargetUid;
  if (def.triggerIcon === 'critical' && !opts?.skipCrit) {
    if (!critRecipientUid && state.interactivePrompts && unitsOnField.length >= 1) {
      const atkUid = state.battle.attackingUnitUid;
      const sortedTargets = [...unitsOnField].sort((a, b) => {
        if (a === chosenUid) return -1;
        if (b === chosenUid) return 1;
        if (a === atkUid) return -1;
        if (b === atkUid) return 1;
        return 0;
      });
      state.pendingDecision = {
        id: nextUid(state, 'dec'),
        player: owner,
        kind: 'chooseTriggerTarget',
        title: `CRITICAL Trigger (${def.name}) — Step 2/2: Choose which unit gets +1 Critical (same or different unit!)`,
        sourceCardUid: triggerCardUid,
        sourceCardName: def.name,
        ruleId: '11.10.2.2',
        stepInfo: { current: 2, total: 2, labels: trigSteps },
        minChoices: 1,
        maxChoices: 1,
        options: sortedTargets.map((u) => {
          const c = state.cards[u]!;
          const d = state.registry[c.defId]!;
          const tag =
            u === chosenUid
              ? ` [got +${powerVal.toLocaleString()} Power]`
              : u === atkUid && phaseCtx === 'drive'
                ? c.isDominated
                  ? ' ★ DOMINATED ATTACKER'
                  : ' ★ ATTACKING'
                : c.isDominated
                  ? ' (Dominated)'
                  : c.zone === 'vanguardCircle'
                    ? ' (VG)'
                    : '';
          return {
            id: u,
            label: `${d.name} (${c.circleId}${tag})`,
            cardUid: u,
            circleId: c.circleId ?? undefined,
          };
        }),
        continuation: {
          kind: 'triggerCritTarget',
          owner,
          triggerCardUid,
          phaseContext: phaseCtx,
          powerTargetUid: chosenUid,
        },
      };
      return true;
    }
    critRecipientUid = critRecipientUid ?? chosenUid ?? undefined;
    if (critRecipientUid) {
      state.modifiers.push({
        id: nextUid(state, 'trig'),
        sourceCardUid: critRecipientUid,
        sourceCardName: def.name,
        sourceAbilityId: 'trigger-critical',
        ruleId: '11.10.2.2',
        kind: 'critical',
        value: 1,
        duration: 'turn',
        timestamp: state.nextSeq,
        appliesToAllInCircle: false,
      });
    }
  }

  if (def.triggerIcon === 'draw') {
    const top = p.zoneOrder.deck[0];
    if (top) {
      if (state.interactivePrompts && !opts?.deckClicked) {
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: owner,
          kind: 'clickDeck',
          title: `DRAW Trigger (${def.name}): Click your glowing Deck to draw 1 card!`,
          sourceCardUid: triggerCardUid,
          sourceCardName: def.name,
          ruleId: '11.10.2.3',
          stepInfo: { current: 2, total: trigSteps.length, labels: trigSteps },
          minChoices: 1,
          maxChoices: 1,
          options: [{ id: 'click_deck', label: 'Click Deck (Draw Trigger)' }],
          continuation: {
            kind: 'clickDeck',
            owner,
            deckAction: 'drawTrigger',
            triggerCardUid,
            phaseContext: phaseCtx,
            targetUnitUid: chosenUid,
          },
        };
        return true;
      }
      moveCard(state, top, 'hand', owner, 'draw_trigger', {
        ruleId: '11.10.2.3',
        causeCardUid: triggerCardUid,
        causeCardName: def.name,
      });
    }
  } else if (def.triggerIcon === 'stand') {
    if (state.interactivePrompts && !standTargetUid && restedRGs.length >= 1) {
      state.pendingDecision = {
        id: nextUid(state, 'dec'),
        player: owner,
        kind: 'chooseStandTarget',
        title: `STAND Trigger (${def.name}): Choose a rested rear-guard to Stand!`,
        sourceCardUid: triggerCardUid,
        sourceCardName: def.name,
        ruleId: '11.10.2.4',
        stepInfo: { current: 2, total: trigSteps.length, labels: trigSteps },
        minChoices: 1,
        maxChoices: 1,
        options: restedRGs.map((u) => {
          const c = state.cards[u]!;
          const d = state.registry[c.defId]!;
          return { id: u, label: `${d.name} (${c.circleId})`, cardUid: u, circleId: c.circleId ?? undefined };
        }),
        continuation: {
          kind: 'standTarget',
          owner,
          triggerCardUid,
          phaseContext: phaseCtx,
          targetUnitUid: chosenUid,
        },
      };
      return true;
    }
    const standUid = standTargetUid ?? restedRGs[0];
    if (standUid && state.cards[standUid]) {
      state.cards[standUid]!.orientation = 'stand';
    }
  } else if (def.triggerIcon === 'heal') {
    // @rule 11.10.2.5: Heal if damage >= opponent damage (interactive card choice when interactivePrompts=true!)
    if (canHealNow) {
      if (state.interactivePrompts && !opts?.healCardUid) {
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: owner,
          kind: 'chooseHealCard',
          title: `HEAL Trigger (${def.name}): Click a specific card in your Damage Zone to Heal!`,
          sourceCardUid: triggerCardUid,
          sourceCardName: def.name,
          ruleId: '11.10.2.5',
          stepInfo: { current: 2, total: trigSteps.length, labels: trigSteps },
          minChoices: 1,
          maxChoices: 1,
          options: p.zoneOrder.damage.map((uid) => {
            const dc = state.cards[uid]!;
            const dd = state.registry[dc.defId];
            return {
              id: uid,
              label: `${dd ? dd.name : uid} (${dc.facing === 'faceDown' ? 'CB Face-Down' : 'Face-Up'})`,
              cardUid: uid,
            };
          }),
          continuation: {
            kind: 'healCard',
            owner,
            triggerCardUid,
            phaseContext: phaseCtx,
            targetUnitUid: chosenUid,
          },
        };
        return true;
      }
      const dmgUid = opts?.healCardUid ?? p.zoneOrder.damage[p.zoneOrder.damage.length - 1];
      if (dmgUid && state.cards[dmgUid]) {
        moveCard(state, dmgUid, 'drop', owner, 'heal_trigger', {
          ruleId: '11.10.2.5',
          causeCardUid: triggerCardUid,
          causeCardName: def.name,
        });
      }
    }
  } else if (def.triggerIcon === 'over') {
    // @rule 11.10.2.7: Remove trigger card, draw 1, +100,000,000 power, and if drive check execute additional text
    if (card.zone === 'trigger') {
      moveCard(state, triggerCardUid, 'removed', owner, 'over_trigger_remove', {
        ruleId: '11.10.2.7',
        causeCardUid: triggerCardUid,
        causeCardName: def.name,
      });
    }
    const top = p.zoneOrder.deck[0];
    if (top) {
      if (state.interactivePrompts && !opts?.deckClicked) {
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: owner,
          kind: 'clickDeck',
          title: `OVER Trigger (${def.name}): Click your glowing Deck to draw 1 card!`,
          sourceCardUid: triggerCardUid,
          sourceCardName: def.name,
          ruleId: '11.10.2.7',
          stepInfo: { current: 2, total: trigSteps.length, labels: trigSteps },
          minChoices: 1,
          maxChoices: 1,
          options: [{ id: 'click_deck', label: 'Click Deck (Over Trigger Draw)' }],
          continuation: {
            kind: 'clickDeck',
            owner,
            deckAction: 'overTriggerDraw',
            triggerCardUid,
            phaseContext: phaseCtx,
            targetUnitUid: chosenUid,
          },
        };
        return true;
      }
      moveCard(state, top, 'hand', owner, 'over_trigger_draw', {
        ruleId: '11.10.2.7',
        causeCardUid: triggerCardUid,
        causeCardName: def.name,
      });
    }
    if (phaseCtx === 'drive' && def.abilities.length > 0) {
      for (const ab of def.abilities) {
        if (ab.trigger?.event === 'DRIVE_TRIGGER_REVEALED') {
          for (let ei = 0; ei < ab.effects.length; ei++) {
            const paused = executeEffectPrimitive(
              state,
              card,
              ab.effects[ei]!,
              {
                sourceCardUid: triggerCardUid,
                sourceCardName: def.name,
                abilityId: ab.id,
                triggerCardUid,
              },
              {
                remainingEffects: ab.effects.slice(ei + 1),
              },
            );
            if (paused) return true;
          }
        }
      }
    }
  }

  const powerTargetName = chosenUid ? state.registry[state.cards[chosenUid]?.defId ?? '']?.name : undefined;
  const critTargetName = critRecipientUid ? state.registry[state.cards[critRecipientUid]?.defId ?? '']?.name : undefined;
  const healNote =
    def.triggerIcon === 'heal'
      ? canHealNow || opts?.healCardUid
        ? ' & healed 1 damage'
        : `; no heal: damage ${p.zoneOrder.damage.length} < opponent's ${state.players[oppPid].zoneOrder.damage.length} (CR 11.10.2.5)`
      : '';
  const critDetail =
    def.triggerIcon === 'critical'
      ? critTargetName && powerTargetName && critRecipientUid !== chosenUid
        ? `+${powerVal} Power to ${powerTargetName} & +1 Critical to ${critTargetName}`
        : `+${powerVal} Power & +1 Critical${powerTargetName ? ` to ${powerTargetName}` : ''}`
      : `+${powerVal} Power${powerTargetName ? ` to ${powerTargetName}` : ''}${healNote}`;
  emitEvent(
    state,
    'TRIGGER_RESOLVED',
    owner,
    `${def.triggerIcon.toUpperCase()} Trigger (${def.name}) resolved (${critDetail}).`,
    {
      ruleId: '11.10.3',
      causeCardUid: triggerCardUid,
      causeCardName: def.name,
    },
  );
  queueAutoTriggers(state, {
    event: phaseCtx === 'drive' ? 'DRIVE_TRIGGER_REVEALED' : 'WHEN_DAMAGE_TRIGGER_REVEALED',
    subjectCardUid: triggerCardUid,
    controller: owner,
    triggerType: def.triggerIcon,
  });
  return false;
}

/**
 * Runs rule actions simultaneously (Section 13). Returns true if any rule action changed state.
 */
function runRuleActionsOnce(state: GameState): boolean {
  let changed = false;
  const pids: PlayerId[] = ['p0', 'p1'];

  // 13.13 Excess Energy
  for (const pid of pids) {
    const p = state.players[pid];
    if (p.energy > p.energyLimit) {
      p.energy = p.energyLimit;
      changed = true;
    }
  }

  // 13.11 Illegal Order in orderArea when not resolving
  for (const pid of pids) {
    for (const uid of [...state.players[pid].zoneOrder.orderArea]) {
      moveCard(state, uid, 'drop', pid, 'rule_action_illegal_order', { ruleId: '13.11' });
      changed = true;
    }
  }

  // 13.4 Illegal Guardians
  if (state.battleStep === 'none') {
    for (const pid of pids) {
      const gc = state.players[pid].circles['GC'];
      if (gc && gc.unitUids.length > 0) {
        for (const uid of [...gc.unitUids]) {
          moveCard(state, uid, 'drop', pid, 'rule_action_illegal_guardian', { ruleId: '13.4.1' });
          changed = true;
        }
      }
    }
  }

  // 13.3 Overloaded Units
  for (const pid of pids) {
    const p = state.players[pid];
    const vc = p.circles['VC'];
    if (vc) {
      const activeVgs = vc.unitUids.filter((u) => {
        const c = state.cards[u];
        return c && !c.isHeart && c.legionRole !== 'mate';
      });
      if (activeVgs.length > 1) {
        for (let i = 0; i < activeVgs.length - 1; i++) {
          moveCard(state, activeVgs[i]!, 'soul', pid, 'rule_action_overloaded_vc', { ruleId: '13.3.3' });
          changed = true;
        }
      }
    }
    for (const circle of Object.values(p.circles)) {
      if (circle.type !== 'Rear-guard' && circle.type !== 'Stage') continue;
      const primary = circle.unitUids.filter((u) => !state.cards[u]?.isOriginalDress);
      if (primary.length > 1) {
        for (let i = 0; i < primary.length - 1; i++) {
          moveCard(state, primary[i]!, 'drop', pid, 'rule_action_overloaded_rc', { ruleId: '13.3.5' });
          changed = true;
        }
      }
    }
  }

  // 13.5 Having No Vanguard -> un-heart or soul-ride (outside initial setup)
  if (state.phase !== 'setup') {
    for (const pid of pids) {
      const p = state.players[pid];
      const vc = p.circles['VC'];
      if (vc) {
        const vgs = vc.unitUids.filter((u) => !state.cards[u]?.isHeart);
        if (vgs.length === 0) {
          const hearts = vc.unitUids.filter((u) => state.cards[u]?.isHeart);
          if (hearts.length > 0) {
            const gHeart = hearts.find((u) => state.registry[state.cards[u]!.defId]?.subType === 'G') ?? hearts[0]!;
            const card = state.cards[gHeart]!;
            card.isHeart = false;
            card.heartOfUid = null;
            changed = true;
          } else if (p.zoneOrder.soul.length > 0) {
            const soulUid = p.zoneOrder.soul[p.zoneOrder.soul.length - 1]!;
            moveCard(state, soulUid, 'vanguardCircle', pid, 'rule_action_soul_ride', {
              toCircleId: 'VC',
              ruleId: '13.5.1',
            });
            changed = true;
          }
        }
      }
    }
  }

  // 13.2 Losing conditions check
  if (state.phase !== 'setup' && state.winner === null) {
    const losers: PlayerId[] = [];
    for (const pid of pids) {
      const p = state.players[pid];
      const hasDamageLoss = p.zoneOrder.damage.length >= 6;
      const hasDeckLoss = p.zoneOrder.deck.length === 0;
      const hasNoVgAndNoSoul =
        (p.circles['VC']?.unitUids.filter((u) => !state.cards[u]?.isHeart).length ?? 0) === 0 &&
        p.zoneOrder.soul.length === 0;
      if (hasDamageLoss || hasDeckLoss || hasNoVgAndNoSoul) {
        losers.push(pid);
      }
    }
    if (losers.length === 2) {
      state.winner = 'draw';
      state.winReason = 'Both players fulfilled losing conditions simultaneously (CR 1.2.3).';
      state.phase = 'finished';
      emitEvent(state, 'GAME_ENDED', null, state.winReason, { ruleId: '1.2.3' });
      return true;
    } else if (losers.length === 1) {
      const loser = losers[0]!;
      const winner: PlayerId = loser === 'p0' ? 'p1' : 'p0';
      const lp = state.players[loser];
      const reason =
        lp.zoneOrder.damage.length >= 6
          ? `${loser} reached ${lp.zoneOrder.damage.length} damage (CR 13.2.2).`
          : lp.zoneOrder.deck.length === 0
            ? `${loser} decked out (CR 13.2.3).`
            : `${loser} has no vanguard and no soul (CR 13.2.4).`;
      state.winner = winner;
      state.winReason = reason;
      state.phase = 'finished';
      emitEvent(state, 'GAME_ENDED', winner, `${winner} wins! ${reason}`, { ruleId: '13.2' });
      return true;
    }
  }

  return changed;
}

/**
 * Full CR 11.6.1 Check Timing settle loop.
 * Resolves rule actions -> Imaginary Gifts -> standby AUTOs -> damage application/resolution.
 * Pauses cleanly whenever a PendingDecision is created.
 * @rule 11.6.1 @rule 13.1 @rule 13.6 @rule 13.7 @rule 16.3
 */
export function settle(state: GameState): void {
  if (state.winner !== null || state.pendingDecision !== null) return;

  const turnPid = state.turnPlayer;
  const nonTurnPid: PlayerId = turnPid === 'p0' ? 'p1' : 'p0';

  for (let guard = 0; guard < 128; guard++) {
    if (state.winner !== null || state.pendingDecision !== null) return;

    // 11.6.1.1: Rule actions until none remain
    let ruleIterations = 0;
    while (runRuleActionsOnce(state) && ruleIterations < 32) {
      ruleIterations += 1;
      if (state.winner !== null) return;
    }

    // 11.6.1.2 - 11.6.1.3: Imaginary Gifts (turn player, then non-turn player)
    for (const pid of [turnPid, nonTurnPid]) {
      const p = state.players[pid];
      if (p.pendingGifts.length > 0) {
        const nextGift = p.pendingGifts[0]!;
        const variant = nextGift.giftType ?? p.chosenGiftVariantByClan[nextGift.clanType];
        if (!variant) {
          state.pendingDecision = {
            id: nextUid(state, 'dec'),
            player: pid,
            kind: 'chooseGiftVariant',
            title: `Choose Imaginary Gift: ${nextGift.clanType} type`,
            ruleId: '16.3.1.3.2',
            minChoices: 1,
            maxChoices: 1,
            options: [
              {
                id: 'I',
                label: `${nextGift.clanType} I`,
                description:
                  nextGift.clanType === 'Force'
                    ? 'Put marker on VC/RC: +10000 Power during your turn.'
                    : nextGift.clanType === 'Accel'
                      ? 'Gain extra front RC: +10000 Power during your turn.'
                      : 'Add Protect sentinel pseudo-card to hand.',
              },
              {
                id: 'II',
                label: `${nextGift.clanType} II`,
                description:
                  nextGift.clanType === 'Force'
                    ? 'Put marker on VC/RC: Original Critical becomes 2.'
                    : nextGift.clanType === 'Accel'
                      ? 'Gain extra front RC: +5000 Power during your turn & draw 1 card.'
                      : 'Put marker on RC: +10000 Shield when intercepting.',
              },
            ],
            continuation: { kind: 'giftVariant', owner: pid, clanType: nextGift.clanType },
          };
          return;
        }

        if (nextGift.clanType === 'Protect' && variant === 'I') {
          p.pendingGifts.shift();
          createProtectPseudoCard(state, pid);
          continue;
        }
        if (nextGift.clanType === 'Accel') {
          p.pendingGifts.shift();
          createAccelCircle(state, pid, variant);
          if (state.pendingDecision) return;
          continue;
        }
        // Force I/II or Protect II -> choose circle
        const candidateCircles = Object.values(p.circles).filter((c) =>
          nextGift.clanType === 'Force'
            ? c.type === 'Vanguard' || c.type === 'Rear-guard' || c.type === 'Stage'
            : c.type === 'Rear-guard' || c.type === 'Stage',
        );
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: pid,
          kind: 'chooseGiftCircle',
          title: `Choose circle for ${nextGift.clanType} ${variant}`,
          ruleId: '16.3.1.4',
          minChoices: 1,
          maxChoices: 1,
          options: candidateCircles.map((c) => ({
            id: c.id,
            label: c.id,
            circleId: c.id,
          })),
          continuation: {
            kind: 'giftCircle',
            owner: pid,
            clanType: nextGift.clanType,
            variant,
          },
        };
        return;
      }
    }

    // 11.6.1.4 & 11.6.1.5: Standby AUTOs — turn player first, then non-turn player.
    // Every stacked AUTO waits for explicit user input before triggering and clearly reports
    // "NEXT AUTO ABILITY (X of Y)" as each remaining queued ability comes up!
    const handleStandbyGroup = (pid: PlayerId, autos: typeof state.standbyAutos): 'paused' | 'continue' | 'none' => {
      if (autos.length === 0) return 'none';
      if (autos.length > 1) {
        const resolvedSoFar = state.standbyBatchResolved ?? 0;
        const batchTotal = Math.max(state.standbyBatchTotal ?? 0, resolvedSoFar + autos.length);
        state.standbyBatchTotal = batchTotal;
        const currentNum = resolvedSoFar + 1;
        const isNext = resolvedSoFar > 0;
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: pid,
          kind: 'chooseStandbyAuto',
          title: isNext
            ? `NEXT AUTO ABILITY (${currentNum} of ${batchTotal}) — ${autos.length} triggered abilities still waiting! Choose which resolves NEXT (CR 11.9.4.1)`
            : `${autos.length} triggered abilities waiting — ALL will resolve one-by-one! Choose which resolves FIRST (CR 11.9.4.1)`,
          ruleId: '11.9.4.1',
          autoQueueInfo: {
            current: currentNum,
            total: batchTotal,
            remainingAfter: autos.length - 1,
            isNextInStack: isNext,
          },
          minChoices: 1,
          maxChoices: 1,
          options: autos.map((a) => {
            const srcCard = state.cards[a.sourceCardUid];
            const srcDef = srcCard ? state.registry[srcCard.defId] : undefined;
            const desc = describeSpecificAbility(srcDef, a.ability);
            const loc = srcCard?.circleId ? ` (${srcCard.circleId})` : '';
            return {
              id: a.id,
              label: `${a.sourceCardName}${loc} — ${desc.badge}`,
              description: desc.text,
              cardUid: a.sourceCardUid,
              circleId: srcCard?.circleId ?? undefined,
            };
          }),
          continuation: { kind: 'pickStandbyAuto' },
        };
        return 'paused';
      }

      const auto = autos[0]!;
      const batchTotal = state.standbyBatchTotal ?? 0;
      const resolvedSoFar = state.standbyBatchResolved ?? 0;
      const isRemainingFromStack = batchTotal >= 2 && resolvedSoFar > 0;
      const queueInfo = isRemainingFromStack
        ? {
            current: Math.min(batchTotal, resolvedSoFar + 1),
            total: batchTotal,
            remainingAfter: 0,
            isNextInStack: true,
          }
        : undefined;

      // In interactive mode, even a mandatory FINAL ability in a stack waits for user input before triggering
      // (as long as its usage, conditions, and costs are currently valid so we never present a dead button!).
      const srcCardCheck = state.cards[auto.sourceCardUid];
      const canPromptMandatoryFinal =
        Boolean(srcCardCheck) &&
        isAbilityUsageAvailable(state, srcCardCheck!, auto.ability) &&
        auto.ability.conditions.every((c) => evaluateCondition(state, srcCardCheck!, c)) &&
        canPayAllCosts(state, srcCardCheck!, auto.ability.costs);
      if (state.interactivePrompts && isRemainingFromStack && !auto.ability.optional && canPromptMandatoryFinal) {
        const srcCard = state.cards[auto.sourceCardUid];
        const srcDef = srcCard ? state.registry[srcCard.defId] : undefined;
        const desc = describeSpecificAbility(srcDef, auto.ability);
        const loc = srcCard?.circleId ? ` (${srcCard.circleId})` : '';
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: pid,
          kind: 'chooseStandbyAuto',
          title: `NEXT AUTO ABILITY (${queueInfo!.current} of ${queueInfo!.total} — Final ability in stack) — Click to Trigger & Resolve!`,
          sourceCardUid: auto.sourceCardUid,
          sourceCardName: auto.sourceCardName,
          ruleId: '11.9.4.1',
          autoQueueInfo: queueInfo,
          minChoices: 1,
          maxChoices: 1,
          options: [
            {
              id: auto.id,
              label: `${auto.sourceCardName}${loc} — ${desc.badge}`,
              description: desc.text,
              cardUid: auto.sourceCardUid,
              circleId: srcCard?.circleId ?? undefined,
            },
          ],
          continuation: { kind: 'pickStandbyAuto' },
        };
        return 'paused';
      }

      state.standbyAutos = state.standbyAutos.filter((a) => a.id !== auto.id);
      if (isRemainingFromStack) {
        state.standbyBatchResolved = resolvedSoFar + 1;
      }
      const paused = resolveStandbyAuto(state, auto, undefined, queueInfo);
      return paused ? 'paused' : 'continue';
    };

    const turnAutos = state.standbyAutos.filter((a) => a.controller === turnPid);
    const turnAutoRes = handleStandbyGroup(turnPid, turnAutos);
    if (turnAutoRes === 'paused') return;
    if (turnAutoRes === 'continue') continue;

    const nonTurnAutos = state.standbyAutos.filter((a) => a.controller === nonTurnPid);
    const nonTurnAutoRes = handleStandbyGroup(nonTurnPid, nonTurnAutos);
    if (nonTurnAutoRes === 'paused') return;
    if (nonTurnAutoRes === 'continue') continue;

    // All standby AUTOs drained — reset stack tracking cleanly
    if (state.standbyBatchTotal || state.standbyBatchResolved) {
      state.standbyBatchTotal = 0;
      state.standbyBatchResolved = 0;
    }

    // 13.7 Damage Resolution Process (move card from trigger zone to damage zone when in damage step / non-drive)
    if (state.battleStep !== 'drive') {
      let resolvedTriggerZone = false;
      for (const pid of [turnPid, nonTurnPid]) {
        const tz = state.players[pid].zoneOrder.trigger;
        if (tz.length > 0) {
          const cardUid = tz[0]!;
          moveCard(state, cardUid, 'damage', pid, 'damage_resolution', { ruleId: '13.7.2' });
          queueAutoTriggers(state, {
            event: 'DAMAGE_RECEIVED',
            subjectCardUid: cardUid,
            controller: pid,
          });
          resolvedTriggerZone = true;
          break;
        }
      }
      if (resolvedTriggerZone) continue;
    }

    // 13.6 Damage Application Process (ONLY after Drive Step finishes, and no cards in any trigger zone)
    const anyTriggerZoneOccupied =
      state.players.p0.zoneOrder.trigger.length > 0 ||
      state.players.p1.zoneOrder.trigger.length > 0;
    if (state.battleStep !== 'drive' && !anyTriggerZoneOccupied) {
      const dmgPlayerId = [turnPid, nonTurnPid].find(
        (pid) => state.players[pid].vanguardDamage > 0,
      );
      if (dmgPlayerId) {
        const dp = state.players[dmgPlayerId];
        const top = dp.zoneOrder.deck[0];
        if (!top) {
          dp.vanguardDamage -= 1;
          // Deck empty -> next rule action loop catches 13.2.3
          continue;
        }
        if (state.interactivePrompts) {
          state.pendingDecision = {
            id: nextUid(state, 'dec'),
            player: dmgPlayerId,
            kind: 'clickDeck',
            title: `Taking Damage (${dp.vanguardDamage} remaining): Click your glowing Deck to perform a Damage Check!`,
            ruleId: '13.6.3',
            minChoices: 1,
            maxChoices: 1,
            options: [{ id: 'click_deck', label: 'Click Deck (Damage Check)' }],
            continuation: {
              kind: 'clickDeck',
              owner: dmgPlayerId,
              deckAction: 'damageCheck',
            },
          };
          return;
        }
        dp.vanguardDamage -= 1;
        moveCard(state, top, 'trigger', dmgPlayerId, 'damage_check', {
          position: 'top',
          ruleId: '13.6.3',
        });
        const topDef = state.registry[state.cards[top]!.defId];
        if (topDef) {
          pushPublicReveal(state, {
            id: nextUid(state, 'rev'),
            owner: dmgPlayerId,
            kind: 'damage',
            defId: topDef.id,
            cardName: topDef.name,
            triggerIcon: topDef.triggerIcon,
          });
        }
        emitEvent(
          state,
          'DAMAGE_CHECK',
          dmgPlayerId,
          `${dmgPlayerId} damage checked ${topDef?.name ?? top}${topDef?.triggerIcon ? ` [${topDef.triggerIcon.toUpperCase()}]` : ''}.`,
          { ruleId: '13.6.4', causeCardUid: top, causeCardName: topDef?.name },
        );
        const paused = resolveTriggerZoneCard(state, dmgPlayerId, top);
        if (paused) return;
        continue;
      }
    }

    // Nothing left to settle!
    break;
  }
}
