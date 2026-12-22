import {
  CardDefinition,
  CardInstance,
  GameEvent,
  GameState,
  PlayerId,
  ZoneName,
} from '@vanguard/schema';
import {
  AbilityReadinessView,
  BattleTotals,
  PowerBreakdownEntry,
  PublicRevealItem,
  SanitizedCardView,
  SanitizedGameView,
  SanitizedPlayerView,
} from './messages.js';

export interface ComputedCardInfoProvider {
  (state: GameState, uid: string): {
    power: number;
    critical: number;
    shield: number | null;
    drive: number;
    names: string[];
    cannotBeHit: boolean;
    cannotBeChosenByOpponent: boolean;
    powerBreakdown?: PowerBreakdownEntry[];
    statNotes?: string[];
  };
}

/**
 * Determines whether a specific card instance's identity (defId & details)
 * is visible to `viewer` according to Comprehensive Rules Section 4 (Zones).
 * @rule 4.1.2 @rule 4.1.3 @rule 4.3.3.3 @rule 4.5.2 @rule 4.6.2 @rule 4.12.3 @rule 4.14.2 @rule 4.15.2 @rule 4.18.2
 */
export function isCardVisibleToViewer(
  card: CardInstance,
  viewer: PlayerId | 'spectator',
): boolean {
  const isOwner = viewer === card.owner;

  switch (card.zone) {
    // Public zones: Drop, Field circles, Soul, Damage (4.11.2.1 even face-down damage is visible to players), Trigger, OrderArea, OrderZone, Crest, CallCostZone, Removed
    case 'drop':
    case 'vanguardCircle':
    case 'rearGuardCircle':
    case 'guardianCircle':
    case 'soul':
    case 'damage':
    case 'trigger':
    case 'orderArea':
    case 'orderZone':
    case 'crest':
    case 'callCostZone':
    case 'removed':
      // Locked cards on field are face-down hidden state for unrevealed info unless face-up,
      // Wait: CR 4.9.3.1 says cards face-down on a circle due to effects/costs are public,
      // while 7.30.1.2 locked cards lose front info (though physically face-down from hand/deck).
      // If locked from deck/hand face-down, hide defId from opponent; if deleted (7.32.5) all players can check!
      if (card.isLocked && card.facing === 'faceDown') {
        return isOwner;
      }
      return true;

    // Hand (4.6.2): Owner sees own hand; opponent & spectator do not
    case 'hand':
      return isOwner;

    // Deck (4.5.2): Hidden to all during play (except temporary revealed/searched decisions)
    case 'deck':
      return false;

    // Bind (4.12.2 - 4.12.3): Face-up visible to all; face-down visible only to owner
    case 'bind':
      return card.facing === 'faceUp' || isOwner;

    // G Zone (4.14.2 - 4.14.4): Face-up visible to all; face-down visible only to owner
    case 'gZone':
      return card.facing === 'faceUp' || isOwner;

    // Gauge Zone (4.15.2): Owner sees own gauge; others do not
    case 'gauge':
      return isOwner;

    // Ride Deck (4.18.2 - 4.18.5): Face-up visible to all; face-down visible only to owner
    case 'rideDeck':
      return card.facing === 'faceUp' || isOwner;

    default:
      return false;
  }
}

function sanitizeCard(
  state: GameState,
  card: CardInstance,
  viewer: PlayerId | 'spectator',
  computeInfo: ComputedCardInfoProvider,
  collectedDefs: Record<string, CardDefinition>,
): SanitizedCardView {
  const visible = isCardVisibleToViewer(card, viewer);
  if (visible) {
    const def = state.registry[card.defId];
    if (def) {
      collectedDefs[card.defId] = def;
    }
  }

  const isOnField =
    card.zone === 'vanguardCircle' ||
    card.zone === 'rearGuardCircle' ||
    card.zone === 'guardianCircle';

  const computed = visible && isOnField ? computeInfo(state, card.uid) : null;

  return {
    uid: visible ? card.uid : `hidden:${card.owner}:${card.zone}:${anonIndexTag(state, card)}`,
    defId: visible ? card.defId : null,
    hidden: !visible,
    owner: card.owner,
    controller: card.controller,
    zone: card.zone,
    circleId: card.circleId,
    orientation: card.orientation,
    facing: card.facing,
    isHeart: card.isHeart,
    heartOfUid: visible ? card.heartOfUid : null,
    isOriginalDress: card.isOriginalDress,
    outerDressUid: visible ? card.outerDressUid : null,
    legionRole: card.legionRole,
    legionPartnerUid: visible ? card.legionPartnerUid : null,
    isLocked: card.isLocked,
    isDeleted: card.isDeleted,
    isDominated: card.isDominated,
    dominatingPlayer: card.dominatingPlayer,
    bindPileId: card.bindPileId,
    gaugeTargetUid: visible ? card.gaugeTargetUid : null,
    gaugeName: visible ? card.gaugeName : null,
    guardTargetUid: card.guardTargetUid,
    guardOriginZone: visible ? (card.guardOriginZone ?? null) : null,
    guardOriginCircleId: visible ? (card.guardOriginCircleId ?? null) : null,
    specialStates: visible ? card.specialStates : [],
    computedPower: computed ? computed.power : null,
    computedCritical: computed ? computed.critical : null,
    computedShield: computed ? computed.shield : null,
    computedDrive: computed ? computed.drive : null,
    computedNames: computed ? computed.names : [],
    powerBreakdown: computed ? computed.powerBreakdown : undefined,
    statNotes: computed ? computed.statNotes : undefined,
    cannotBeHit: computed ? computed.cannotBeHit : false,
    cannotBeChosenByOpponent: computed ? computed.cannotBeChosenByOpponent : false,
  };
}

function anonIndexTag(state: GameState, card: CardInstance): string {
  const player = state.players[card.owner];
  if (card.zone in player.zoneOrder) {
    const list = player.zoneOrder[card.zone as keyof typeof player.zoneOrder];
    const idx = list.indexOf(card.uid);
    return String(idx >= 0 ? idx : 0);
  }
  return card.circleId ?? '0';
}

function sanitizeEvent(
  event: GameEvent,
  viewer: PlayerId | 'spectator',
  hiddenUids: Set<string>,
  hiddenDefIds: Set<string>,
): GameEvent {
  // Strip any hidden card uid / defId / card name from payload or summary when viewer is not authorized
  const sanitizedPayload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(event.payload)) {
    if (typeof v === 'string' && (hiddenUids.has(v) || hiddenDefIds.has(v))) {
      sanitizedPayload[k] = '[hidden]';
    } else {
      sanitizedPayload[k] = v;
    }
  }

  let summary = event.summary;
  if (
    event.type === 'CARD_MOVED' &&
    event.payload['toZone'] === 'hand' &&
    event.actor !== viewer &&
    viewer !== 'spectator'
  ) {
    summary = `${event.actor ?? 'Player'} moved a hidden card to hand.`;
  } else if (
    event.type === 'CARD_MOVED' &&
    event.payload['toZone'] === 'hand' &&
    viewer === 'spectator'
  ) {
    summary = `${event.actor ?? 'Player'} moved a hidden card to hand.`;
  }

  return {
    ...event,
    causeCardUid:
      event.causeCardUid && hiddenUids.has(event.causeCardUid) ? undefined : event.causeCardUid,
    causeCardName:
      event.causeCardUid && hiddenUids.has(event.causeCardUid) ? 'Hidden Card' : event.causeCardName,
    summary,
    payload: sanitizedPayload,
  };
}

function buildSanitizedPlayer(
  state: GameState,
  playerId: PlayerId,
  viewer: PlayerId | 'spectator',
  computeInfo: ComputedCardInfoProvider,
  collectedDefs: Record<string, CardDefinition>,
  hiddenUids: Set<string>,
  hiddenDefIds: Set<string>,
): SanitizedPlayerView {
  const p = state.players[playerId];
  const mapZone = (zoneKey: keyof typeof p.zoneOrder): SanitizedCardView[] => {
    const uids = p.zoneOrder[zoneKey];
    return uids.map((uid) => {
      const card = state.cards[uid];
      if (!card) {
        throw new Error(`Invariant violation: missing card ${uid} in zone ${zoneKey}`);
      }
      const view = sanitizeCard(state, card, viewer, computeInfo, collectedDefs);
      if (view.hidden) {
        hiddenUids.add(card.uid);
        hiddenDefIds.add(card.defId);
      }
      return view;
    });
  };

  const zoneCounts = {
    deck: p.zoneOrder.deck.length,
    hand: p.zoneOrder.hand.length,
    drop: p.zoneOrder.drop.length,
    vanguardCircle: p.circles['VC']?.unitUids.length ?? 0,
    rearGuardCircle: Object.values(p.circles)
      .filter((c) => c.type === 'Rear-guard' || c.type === 'Lock' || c.type === 'Stage')
      .reduce((acc, c) => acc + c.unitUids.length, 0),
    guardianCircle: p.circles['GC']?.unitUids.length ?? 0,
    soul: p.zoneOrder.soul.length,
    damage: p.zoneOrder.damage.length,
    bind: p.zoneOrder.bind.length,
    trigger: p.zoneOrder.trigger.length,
    gZone: p.zoneOrder.gZone.length,
    gauge: p.zoneOrder.gauge.length,
    orderArea: p.zoneOrder.orderArea.length,
    orderZone: p.zoneOrder.orderZone.length,
    rideDeck: p.zoneOrder.rideDeck.length,
    crest: p.zoneOrder.crest.length,
    callCostZone: p.zoneOrder.callCostZone.length,
    removed: p.zoneOrder.removed.length,
  } satisfies Record<ZoneName, number>;

  const circles: SanitizedPlayerView['circles'] = {};
  for (const [cid, circle] of Object.entries(p.circles)) {
    circles[cid] = {
      id: circle.id,
      owner: circle.owner,
      type: circle.type,
      row: circle.row,
      columnIndex: circle.columnIndex,
      isStage: circle.isStage,
      isAstralPlane: circle.isAstralPlane,
      cards: circle.unitUids.map((uid) => {
        const card = state.cards[uid];
        if (!card) {
          throw new Error(`Invariant violation: missing card ${uid} on circle ${cid}`);
        }
        const view = sanitizeCard(state, card, viewer, computeInfo, collectedDefs);
        if (view.hidden) {
          hiddenUids.add(card.uid);
          hiddenDefIds.add(card.defId);
        }
        return view;
      }),
      markers: circle.markers.map((m) => ({
        id: m.id,
        name: m.name,
        giftClanType: m.giftClanType,
        giftVariant: m.giftVariant,
        powerBonus: m.powerBonus,
        setOriginalCritical: m.setOriginalCritical,
        interceptShieldBonus: m.interceptShieldBonus,
      })),
    };
  }

  return {
    id: p.id,
    name: p.name,
    vanguardDamage: p.vanguardDamage,
    energy: p.energy,
    energyLimit: p.energyLimit,
    orderLimit: p.orderLimit,
    ordersPlayedThisTurn: p.ordersPlayedThisTurn,
    personaRodeThisTurn: p.personaRodeThisTurn,
    legionedThisTurn: p.legionedThisTurn,
    firstGiftClanType: p.firstGiftClanType,
    hasRideDeck: p.hasRideDeck,
    tracker: {
      normalRodeThisTurn: Boolean(p.normalRodeThisTurn),
      strodeThisTurn: Boolean(p.strodeThisTurn),
      dominatedAttackedThisTurn: Boolean(p.dominatedAttackedThisTurn),
      dominatedCountThisTurn: p.dominatedCountThisTurn ?? 0,
      attacksThisTurn: p.attacksThisTurn ?? 0,
      calledToFieldOrGCThisTurn: p.calledToFieldOrGCThisTurn ?? 0,
      putIntoSoulNonRideThisTurn: p.putIntoSoulNonRideThisTurn ?? 0,
      retiredByEffectThisTurn: p.retiredByEffectThisTurn ?? 0,
      boundThisTurn: p.boundThisTurn ?? 0,
      lockedThisTurn: p.lockedThisTurn ?? 0,
      discardedThisTurn: p.discardedThisTurn ?? 0,
      drawnThisTurn: p.drawnThisTurn ?? 0,
      counterBlastedThisTurn: p.counterBlastedThisTurn ?? 0,
      soulBlastedThisTurn: p.soulBlastedThisTurn ?? 0,
      triggersRevealedThisTurn: p.triggersRevealedThisTurn ?? 0,
      faceUpGUnitsCount:
        p.zoneOrder.gZone.filter((u) => state.cards[u]?.facing === 'faceUp').length +
        (p.circles['VC']?.unitUids.some((u) => {
          const c = state.cards[u];
          return c && !c.isHeart && c.facing === 'faceUp' && state.registry[c.defId]?.subType === 'G';
        })
          ? 1
          : 0),
      totalDominatedThisGame: p.totalDominatedThisGame ?? 0,
      totalRidesThisGame: p.totalRidesThisGame ?? 0,
      totalAttacksThisGame: p.totalAttacksThisGame ?? 0,
      totalAbilitiesActivatedThisGame: p.totalAbilitiesActivatedThisGame ?? 0,
      world: p.world ?? '',
    },
    zoneCounts,
    zoneCards: {
      deck: mapZone('deck'),
      hand: mapZone('hand'),
      drop: mapZone('drop'),
      soul: mapZone('soul'),
      damage: mapZone('damage'),
      bind: mapZone('bind'),
      trigger: mapZone('trigger'),
      gZone: mapZone('gZone'),
      gauge: mapZone('gauge'),
      orderArea: mapZone('orderArea'),
      orderZone: mapZone('orderZone'),
      rideDeck: mapZone('rideDeck'),
      crest: mapZone('crest'),
      callCostZone: mapZone('callCostZone'),
      removed: mapZone('removed'),
    },
    circles,
  };
}

export function sanitizeViewForPlayer(
  state: GameState,
  viewer: PlayerId | 'spectator',
  legalActions: SanitizedGameView['legalActions'],
  computeInfo: ComputedCardInfoProvider,
  extras?: {
    undoRequestedBy?: PlayerId | null;
    undoStepsAvailable?: number;
    manualEditsCount?: number;
    abilityReadiness?: AbilityReadinessView[];
  },
): SanitizedGameView {
  const knownDefinitions: Record<string, CardDefinition> = {};
  const hiddenUids = new Set<string>();
  const hiddenDefIds = new Set<string>();

  const p0 = buildSanitizedPlayer(
    state,
    'p0',
    viewer,
    computeInfo,
    knownDefinitions,
    hiddenUids,
    hiddenDefIds,
  );
  const p1 = buildSanitizedPlayer(
    state,
    'p1',
    viewer,
    computeInfo,
    knownDefinitions,
    hiddenUids,
    hiddenDefIds,
  );

  // Also include definitions & card views for pendingDecision options + revealed top-deck cards belonging strictly to the viewer
  const visibleDecision =
    state.pendingDecision && viewer === state.pendingDecision.player
      ? state.pendingDecision
      : null;

  const decisionCardViews: Record<string, SanitizedCardView> = {};
  if (visibleDecision) {
    const uidsToHydrate = new Set<string>();
    for (const opt of visibleDecision.options) {
      if (opt.cardUid) uidsToHydrate.add(opt.cardUid);
    }
    for (const rev of visibleDecision.revealedCards ?? []) {
      uidsToHydrate.add(rev.cardUid);
    }
    if (visibleDecision.sourceCardUid) uidsToHydrate.add(visibleDecision.sourceCardUid);

    for (const uid of uidsToHydrate) {
      const c = state.cards[uid];
      const def = c ? state.registry[c.defId] : undefined;
      if (!c || !def) continue;
      knownDefinitions[c.defId] = def;
      const comp =
        c.zone === 'vanguardCircle' || c.zone === 'rearGuardCircle' || c.zone === 'guardianCircle'
          ? computeInfo(state, c.uid)
          : null;
      decisionCardViews[uid] = {
        uid: c.uid,
        defId: c.defId,
        hidden: false,
        owner: c.owner,
        controller: c.controller,
        zone: c.zone,
        circleId: c.circleId,
        orientation: c.orientation,
        facing: c.facing,
        isHeart: c.isHeart,
        heartOfUid: c.heartOfUid,
        isOriginalDress: c.isOriginalDress,
        outerDressUid: c.outerDressUid,
        legionRole: c.legionRole,
        legionPartnerUid: c.legionPartnerUid,
        isLocked: c.isLocked,
        isDeleted: c.isDeleted,
        isDominated: c.isDominated,
        dominatingPlayer: c.dominatingPlayer,
        bindPileId: c.bindPileId,
        gaugeTargetUid: c.gaugeTargetUid,
        gaugeName: c.gaugeName,
        guardTargetUid: c.guardTargetUid,
        specialStates: c.specialStates,
        computedPower: comp ? comp.power : def.power,
        computedCritical: comp ? comp.critical : def.critical,
        computedShield: comp ? comp.shield : def.shield,
        computedDrive: comp ? comp.drive : null,
        computedNames: comp ? comp.names : [def.name],
        powerBreakdown: comp ? comp.powerBreakdown : undefined,
        statNotes: comp ? comp.statNotes : undefined,
        cannotBeHit: comp ? comp.cannotBeHit : false,
        cannotBeChosenByOpponent: comp ? comp.cannotBeChosenByOpponent : false,
      };
    }
  }

  // Compute live Attack Power vs Total Defense Power (incl. Guardian Circle Shield!) for both players
  let battleTotals: BattleTotals | null = null;
  if (state.battle.attackingUnitUid && state.battle.attackedUnitUids.length > 0) {
    const atkUid = state.battle.attackingUnitUid;
    const defUid = state.battle.attackedUnitUids[0]!;
    const atkCard = state.cards[atkUid];
    const defCard = state.cards[defUid];
    if (atkCard && defCard) {
      const atkInfo = computeInfo(state, atkUid);
      const defInfo = computeInfo(state, defUid);
      const gc = state.players[defCard.controller].circles['GC'];
      let totalGuardShield = 0;
      let guardianCount = 0;
      if (gc) {
        for (const gUid of gc.unitUids) {
          const gCard = state.cards[gUid];
          if (gCard && (gCard.guardTargetUid === defUid || state.battle.attackedUnitUids.length === 1)) {
            guardianCount += 1;
            const gInfo = computeInfo(state, gUid);
            if (gInfo.shield !== null) totalGuardShield += gInfo.shield;
          }
        }
      }
      const boostPower = (atkInfo.powerBreakdown ?? [])
        .filter((e) => e.category === 'boost')
        .reduce((acc, e) => acc + (e.delta ?? 0), 0);
      const boosterCard = state.battle.boostingUnitUid ? state.cards[state.battle.boostingUnitUid] : undefined;
      const boosterName = boosterCard ? (state.registry[boosterCard.defId]?.name ?? null) : null;
      const attackerBasePower = Math.max(0, atkInfo.power - boostPower);
      const totalDefensePower = defInfo.power;
      const defenderBasePower = Math.max(0, totalDefensePower - totalGuardShield);
      battleTotals = {
        attackPower: atkInfo.power,
        attackerBasePower,
        boostPower,
        boosterName,
        attackCritical: atkInfo.critical,
        defenderBasePower,
        totalGuardShield,
        totalDefensePower,
        difference: totalDefensePower - atkInfo.power,
        cannotBeHit: defInfo.cannotBeHit,
        guardianCount,
        attackerName: state.registry[atkCard.defId]?.name ?? null,
        defenderName: state.registry[defCard.defId]?.name ?? null,
      };
    }
  }

  // Hydrate lastPublicReveal & rolling publicRevealQueue (public plays show full card to both players; private hand draws show card-back to opponent under CR 4.6.2!)
  const sanitizeReveal = (item: PublicRevealItem): PublicRevealItem => {
    const hideFromViewer = Boolean(item.privateToOwner && viewer !== item.owner);
    if (hideFromViewer) {
      return {
        ...item,
        defId: null,
        cardName: '1 Card',
        triggerIcon: null,
      };
    }
    if (item.defId) {
      const revDef = state.registry[item.defId];
      if (revDef) knownDefinitions[item.defId] = revDef;
    }
    return item;
  };
  const publicReveal = state.lastPublicReveal ? sanitizeReveal(state.lastPublicReveal) : null;
  const publicRevealQueue = (state.publicRevealQueue ?? (state.lastPublicReveal ? [state.lastPublicReveal] : [])).map(
    sanitizeReveal,
  );

  return {
    matchId: state.matchId,
    viewer,
    format: state.format,
    rulesVersion: state.rulesVersion,
    strictMode: state.strictMode,
    seq: state.nextSeq - 1,
    turnNumber: state.turnNumber,
    turnPlayer: state.turnPlayer,
    goingFirstPlayer: state.goingFirstPlayer,
    phase: state.phase,
    battleStep: state.battleStep,
    winner: state.winner,
    winReason: state.winReason,
    battle: {
      battleNumberThisTurn: state.battle.battleNumberThisTurn,
      attackingUnitUid: state.battle.attackingUnitUid,
      attackedUnitUids: state.battle.attackedUnitUids,
      boostingUnitUid: state.battle.boostingUnitUid,
      driveUnitUid: state.battle.driveUnitUid,
      driveChecksRemaining: state.battle.driveChecksRemaining,
    },
    battleTotals,
    lastPublicReveal: publicReveal,
    publicRevealQueue,
    players: { p0, p1 },
    pendingDecision: visibleDecision,
    decisionCardViews: visibleDecision ? decisionCardViews : undefined,
    abilityReadiness: viewer === 'spectator' ? [] : extras?.abilityReadiness,
    legalActions: viewer === 'spectator' ? [] : legalActions,
    standbyAutosCount: state.standbyAutos.length,
    standbyAutosSummary: state.standbyAutos.map((a) => ({
      id: a.id,
      controller: a.controller,
      sourceCardName: hiddenUids.has(a.sourceCardUid) ? 'Hidden Ability' : a.sourceCardName,
      sourceCardUid: hiddenUids.has(a.sourceCardUid) ? 'hidden' : a.sourceCardUid,
    })),
    events: state.events.map((e) => sanitizeEvent(e, viewer, hiddenUids, hiddenDefIds)),
    knownDefinitions,
    undoRequestedBy: extras?.undoRequestedBy ?? null,
    undoStepsAvailable: viewer === 'p0' ? (extras?.undoStepsAvailable ?? 0) : 0,
    manualEditsCount: extras?.manualEditsCount ?? 0,
  };
}
