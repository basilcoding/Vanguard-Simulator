import type {
  Ability,
  CardDefinition,
  CardFilter,
  CardInstance,
  CardModifier,
  Condition,
  GameState,
  PlayerId,
} from '@vanguard/schema';

export function modifierAppliesToCard(mod: CardModifier, card: CardInstance): boolean {
  if (mod.sourceCardUid === card.uid) return true;
  if (!mod.appliesToAllInCircle || !mod.circleId || mod.circleId !== card.circleId) return false;
  if (mod.circleOwner !== undefined) return mod.circleOwner === card.controller;
  return true;
}

export interface PowerBreakdownEntry {
  label: string;
  delta?: number;
  setValue?: number;
  category: 'base' | 'heart' | 'marker' | 'cont' | 'modifier' | 'boost' | 'guard' | 'override' | 'penalty';
}

export interface ComputedCardInfo {
  grade: number;
  power: number;
  critical: number;
  shield: number | null;
  drive: number;
  names: string[];
  clans: string[];
  nations: string[];
  races: string[];
  activeAbilities: Ability[];
  cannotBeHit: boolean;
  cannotBeChosenByOpponent: boolean;
  restrictions: Set<string>;
  powerBreakdown: PowerBreakdownEntry[];
  statNotes: string[];
  grantedSkills?: string[];
}

const NATION_SYNONYMS: Record<string, string[]> = {
  'Keter Sanctuary': ['Keter Sanctuary', 'United Sanctuary'],
  'United Sanctuary': ['United Sanctuary', 'Keter Sanctuary'],
  'Dragon Empire': ['Dragon Empire'],
  'Brandt Gate': ['Brandt Gate', 'Star Gate'],
  'Star Gate': ['Star Gate', 'Brandt Gate'],
  'Dark States': ['Dark States', 'Dark Zone'],
  'Dark Zone': ['Dark Zone', 'Dark States'],
  Stoicheia: ['Stoicheia', 'Zoo', 'Magallanica'],
  Zoo: ['Zoo', 'Stoicheia'],
  Magallanica: ['Magallanica', 'Stoicheia', 'Lyrical Monasterio'],
  'Lyrical Monasterio': ['Lyrical Monasterio', 'Magallanica'],
};

export function getPlayerVanguardUids(state: GameState, player: PlayerId): string[] {
  const vc = state.players[player].circles['VC'];
  if (!vc) return [];
  return vc.unitUids.filter((u) => {
    const c = state.cards[u];
    return c && !c.isHeart && !c.isOriginalDress;
  });
}

export function getPrimaryVanguardUid(state: GameState, player: PlayerId): string | null {
  const vc = state.players[player].circles['VC'];
  if (!vc) return null;
  for (const uid of vc.unitUids) {
    const c = state.cards[uid];
    if (c && !c.isHeart && !c.isOriginalDress && c.legionRole !== 'mate') {
      return uid;
    }
  }
  return vc.unitUids[0] ?? null;
}

export function getFaceUpGUnitsCount(state: GameState, player: PlayerId): number {
  const p = state.players[player];
  let count = 0;
  for (const uid of p.zoneOrder.gZone) {
    const c = state.cards[uid];
    if (c && c.facing === 'faceUp') count += 1;
  }
  const vcUid = getPrimaryVanguardUid(state, player);
  if (vcUid) {
    const c = state.cards[vcUid];
    const def = c ? state.registry[c.defId] : undefined;
    if (c && def?.subType === 'G' && c.facing === 'faceUp') {
      count += 1;
    }
  }
  return count;
}

export function matchesZoneScope(card: CardInstance, scope: string): boolean {
  if (scope === 'ALL') return true;
  if (scope === 'VC') return card.zone === 'vanguardCircle' && !card.isHeart;
  if (scope === 'RC') return card.zone === 'rearGuardCircle' && !card.isOriginalDress;
  if (scope === 'GC') return card.zone === 'guardianCircle';
  return card.zone === scope;
}

export function isAbilityKeywordsSatisfied(
  state: GameState,
  card: CardInstance,
  ability: Ability,
): boolean {
  if (!ability.keywords || ability.keywords.length === 0) return true;
  const controller = card.controller;
  const p = state.players[controller];
  for (const kw of ability.keywords) {
    if (kw === 'LB4' && p.zoneOrder.damage.length < 4) return false;
    if (kw === 'LB5' && p.zoneOrder.damage.length < 5) return false;
    if (kw === 'GB1' && getFaceUpGUnitsCount(state, controller) < 1) return false;
    if (kw === 'GB2' && getFaceUpGUnitsCount(state, controller) < 2) return false;
    if (kw === 'brave' && p.zoneOrder.hand.length > 3) return false;
    if (kw === 'oracle' && p.zoneOrder.hand.length < 5) return false;
    if (kw === 'unite' && p.calledToFieldOrGCThisTurn < 2) return false;
    if (kw === 'darkness' && p.putIntoSoulNonRideThisTurn < 1) return false;
    if (kw === 'powerful' && p.zoneOrder.soul.length !== 0) return false;
    if (kw === 'shinkenHissatsu' && p.zoneOrder.damage.length < 3) return false;
    if (kw === 'versionUp' && !p.personaRodeThisTurn && p.zoneOrder.damage.length < 4) return false;
    if (kw === 'whiteWings') {
      const faceUpBind = p.zoneOrder.bind.map((u) => state.cards[u]).filter((c): c is CardInstance => Boolean(c && c.facing === 'faceUp'));
      if (faceUpBind.length === 0 || faceUpBind.some((c) => (state.registry[c.defId]?.grade ?? 0) % 2 === 0)) return false;
    }
    if (kw === 'blackWings') {
      const faceUpBind = p.zoneOrder.bind.map((u) => state.cards[u]).filter((c): c is CardInstance => Boolean(c && c.facing === 'faceUp'));
      if (faceUpBind.length === 0 || faceUpBind.some((c) => (state.registry[c.defId]?.grade ?? 0) % 2 !== 0)) return false;
    }
    if (kw === 'darkDevice' && !evaluateCondition(state, card, { check: 'opponentNoStandInColumn' })) return false;
  }
  return true;
}

export function isAbilityUsageAvailable(
  state: GameState,
  card: CardInstance,
  ability: Ability,
): boolean {
  const p = state.players[card.controller];
  if (ability.limit?.perTurn !== undefined) {
    const used = card.abilityUsesThisTurn[ability.id] ?? 0;
    if (used >= ability.limit.perTurn) return false;
  }
  if (ability.limit?.perGame !== undefined) {
    const used = card.abilityUsesThisGame[ability.id] ?? 0;
    if (used >= ability.limit.perGame) return false;
  }
  if (ability.limit?.divineSkill && p.divineSkillUsedThisGame) return false;
  if (ability.limit?.uniqueSkill && p.uniqueSkillUsedThisGame) return false;
  return true;
}

export function cardMatchesFilter(
  state: GameState,
  card: CardInstance,
  filter?: CardFilter,
  selfCard?: CardInstance,
  lastCostCardNames?: string[],
): boolean {
  if (!filter) return true;
  const def = state.registry[card.defId];
  if (!def) return false;
  if (card.isLocked && card.zone === 'rearGuardCircle') {
    if (filter.isLocked === false) return false;
    if (filter.isLocked === true) return true;
    return false;
  }
  if (filter.isLocked !== undefined && card.isLocked !== filter.isLocked) return false;
  if (filter.isDeleted !== undefined && card.isDeleted !== filter.isDeleted) return false;
  if (filter.isDominated !== undefined && card.isDominated !== filter.isDominated) return false;
  if (
    filter.isDominatedOrPlacedByOpp !== undefined &&
    (card.isDominated ||
      (selfCard
        ? card.placedByAbilityOf === selfCard.controller
        : Boolean(card.placedByAbilityOf))) !== filter.isDominatedOrPlacedByOpp
  ) {
    return false;
  }
  if (filter.excludeSelf && selfCard && card.uid === selfCard.uid) return false;
  if (filter.differentNameFromSelf && selfCard) {
    const selfDef = state.registry[selfCard.defId];
    if (selfDef) {
      const selfNames = new Set([selfDef.name, ...selfDef.additionalNames]);
      const cardNames = [def.name, ...def.additionalNames];
      if (cardNames.some((n) => selfNames.has(n))) return false;
    }
  }
  if (filter.differentNameFromLastCost && lastCostCardNames && lastCostCardNames.length > 0) {
    const costSet = new Set(lastCostCardNames);
    const cardNames = [def.name, ...def.additionalNames];
    if (cardNames.some((n) => costSet.has(n))) return false;
  }
  if (filter.gradeMin !== undefined && def.grade < filter.gradeMin) return false;
  if (filter.gradeMax !== undefined && def.grade > filter.gradeMax) return false;
  if (filter.gradeExact !== undefined && def.grade !== filter.gradeExact) return false;
  if (filter.powerMin !== undefined && def.power < filter.powerMin) return false;
  if (filter.powerMax !== undefined && def.power > filter.powerMax) return false;
  if (filter.mainType !== undefined && def.mainType !== filter.mainType) return false;
  if (filter.subType !== undefined && def.subType !== filter.subType) return false;
  if (filter.triggerType !== undefined && def.triggerIcon !== filter.triggerType) return false;
  if (filter.isSentinel !== undefined && def.isSentinel !== filter.isSentinel) return false;
  if (filter.orientation !== undefined && card.orientation !== filter.orientation) return false;

  if (filter.row !== undefined && card.circleId) {
    const circle = state.players[card.controller].circles[card.circleId];
    if (!circle || circle.row !== filter.row) return false;
  }
  if (filter.sameColumnAsSelf && selfCard?.circleId && card.circleId) {
    const selfCircle = state.players[selfCard.controller].circles[selfCard.circleId];
    const targetCircle = state.players[card.controller].circles[card.circleId];
    if (!selfCircle || !targetCircle) return false;
    if (card.controller === selfCard.controller) {
      if (selfCircle.columnIndex !== targetCircle.columnIndex) return false;
    } else {
      // @rule 4.9.1.2: Opponent's column directly across is 2 - colIndex for standard columns
      if (selfCircle.columnIndex + targetCircle.columnIndex !== 2) return false;
    }
  }

  const allNames = [def.name, ...def.additionalNames];
  if (filter.exactName && !allNames.includes(filter.exactName)) return false;
  if (
    filter.nameContains &&
    !allNames.some((n) => n.toLowerCase().includes(filter.nameContains!.toLowerCase()))
  ) {
    return false;
  }

  const allClans = new Set([
    ...(def.clan ? [def.clan] : []),
    ...def.clans,
  ]);
  if (filter.clan && !allClans.has(filter.clan) && !allClans.has('Cray Elemental')) return false;

  const allNations = new Set([
    ...(def.nation ? (NATION_SYNONYMS[def.nation] ?? [def.nation]) : []),
    ...def.nations.flatMap((n) => NATION_SYNONYMS[n] ?? [n]),
  ]);
  if (filter.nation && !allNations.has(filter.nation)) return false;

  if (
    filter.race &&
    (!def.race || !def.race.toLowerCase().includes(filter.race.toLowerCase()))
  ) {
    return false;
  }

  return true;
}

export function evaluateCondition(
  state: GameState,
  sourceCard: CardInstance,
  cond: Condition,
  visited?: Set<string>,
  runtimeCtx?: { fromZone?: string },
): boolean {
  const selfPid = sourceCard.controller;
  const oppPid: PlayerId = selfPid === 'p0' ? 'p1' : 'p0';
  const targetPid = (owner?: 'self' | 'opponent'): PlayerId =>
    owner === 'opponent' ? oppPid : selfPid;

  switch (cond.check) {
    case 'isOwnTurn':
      return state.turnPlayer === selfPid;
    case 'isOpponentTurn':
      return state.turnPlayer !== selfPid;
    case 'isAttackingUnit':
      return state.battle.attackingUnitUid === sourceCard.uid;
    case 'isAttackedUnit':
      return state.battle.attackedUnitUids.includes(sourceCard.uid);
    case 'isBoosted':
      return (
        state.battle.attackingUnitUid === sourceCard.uid && state.battle.boostingUnitUid !== null
      );
    case 'personaRodeThisTurn':
      return state.players[selfPid].personaRodeThisTurn;
    case 'legionedThisTurn':
      return state.players[selfPid].legionedThisTurn;
    case 'isGoingSecond':
      return state.goingFirstPlayer !== selfPid;
    case 'rodeFromName':
      return (state.players[selfPid].lastRodeFromName ?? '')
        .toLowerCase()
        .includes(cond.nameContains.toLowerCase());
    case 'energyAtLeast':
      return state.players[selfPid].energy >= cond.amount;
    case 'battleNumber': {
      const n = state.battle.battleNumberThisTurn;
      if (cond.exact !== undefined && n !== cond.exact) return false;
      if (cond.min !== undefined && n < cond.min) return false;
      return true;
    }
    case 'calledCountThisTurn':
      return state.players[selfPid].calledToFieldOrGCThisTurn >= cond.min;
    case 'putIntoSoulThisTurn':
      return state.players[selfPid].putIntoSoulNonRideThisTurn >= 1;
    case 'faceUpGUnitsCount': {
      return getFaceUpGUnitsCount(state, targetPid(cond.owner)) >= cond.min;
    }
    case 'damageCount': {
      const p = state.players[targetPid(cond.owner)];
      const opp = state.players[targetPid(cond.owner) === 'p0' ? 'p1' : 'p0'];
      const n = p.zoneOrder.damage.length;
      if (cond.min !== undefined && n < cond.min) return false;
      if (cond.max !== undefined && n > cond.max) return false;
      if (cond.comparedToOpponent === 'gte' && n < opp.zoneOrder.damage.length) return false;
      if (cond.comparedToOpponent === 'gt' && n <= opp.zoneOrder.damage.length) return false;
      if (cond.comparedToOpponent === 'lte' && n > opp.zoneOrder.damage.length) return false;
      return true;
    }
    case 'handCount': {
      const n = state.players[targetPid(cond.owner)].zoneOrder.hand.length;
      if (cond.min !== undefined && n < cond.min) return false;
      if (cond.max !== undefined && n > cond.max) return false;
      return true;
    }
    case 'soulHasCardName': {
      const p = state.players[selfPid];
      const selfDef = state.registry[sourceCard.defId];
      return p.zoneOrder.soul.some((uid) => {
        const c = state.cards[uid];
        const d = c ? state.registry[c.defId] : undefined;
        if (!d) return false;
        if (cond.sameAsSelf && selfDef) {
          return d.name === selfDef.name;
        }
        if (cond.nameContains) {
          return d.name.toLowerCase().includes(cond.nameContains.toLowerCase());
        }
        return true;
      });
    }
    case 'vanguardCondition': {
      const p = targetPid(cond.owner);
      const vgUid = getPrimaryVanguardUid(state, p);
      if (!vgUid) return false;
      const vg = state.cards[vgUid];
      const def = vg ? state.registry[vg.defId] : undefined;
      if (!vg || !def) return false;
      if (cond.gradeMin !== undefined && def.grade < cond.gradeMin) return false;
      if (cond.gradeMax !== undefined && def.grade > cond.gradeMax) return false;
      if (cond.driveMin !== undefined) {
        const vgDrive = visited?.has(vgUid)
          ? (def.skillIcon === 'tripleDrive' ? 3 : def.skillIcon === 'twinDrive' ? 2 : 1)
          : getComputedCardInfo(state, vgUid, visited).drive;
        if (vgDrive < cond.driveMin) return false;
      }
      if (cond.isLegion !== undefined && (vg.legionRole !== 'none') !== cond.isLegion) return false;
      if (cond.isStriding !== undefined && (def.subType === 'G') !== cond.isStriding) return false;
      if (cond.isDeleted !== undefined && vg.isDeleted !== cond.isDeleted) return false;
      if (cond.hasPersonaRideIcon !== undefined && (def.specialIcon === 'personaRide') !== cond.hasPersonaRideIcon) {
        return false;
      }
      if (cond.hasClanIcon !== undefined) {
        const clans = visited?.has(vgUid)
          ? [...(def.clan ? [def.clan] : []), ...def.clans]
          : getComputedCardInfo(state, vgUid, visited).clans;
        if ((clans.filter(Boolean).length > 0) !== cond.hasClanIcon) return false;
      }
      if (cond.nameContains) {
        const names = visited?.has(vgUid)
          ? [
              def.name,
              ...def.additionalNames,
              ...state.modifiers
                .filter((m) => m.kind === 'addName' && m.textValue && m.sourceCardUid === vgUid)
                .map((m) => m.textValue!),
              ...(def.subType === 'G'
                ? (state.players[p].circles['VC']?.unitUids ?? [])
                    .map((u) => state.cards[u])
                    .filter((c): c is CardInstance => Boolean(c && c.isHeart && c.heartOfUid === vgUid))
                    .map((c) => state.registry[c.defId]?.name ?? '')
                    .filter(Boolean)
                : []),
            ]
          : getComputedCardInfo(state, vgUid, visited).names;
        if (!names.some((n) => n.toLowerCase().includes(cond.nameContains!.toLowerCase()))) {
          return false;
        }
      }
      return true;
    }
    case 'countInZone': {
      const p = state.players[targetPid(cond.owner)];
      let candidates: CardInstance[] = [];
      if (cond.zone === 'field' || cond.zone === 'RC') {
        for (const circle of Object.values(p.circles)) {
          if (cond.zone === 'RC' && circle.type !== 'Rear-guard' && circle.type !== 'Stage') continue;
          for (const uid of circle.unitUids) {
            const c = state.cards[uid];
            if (c && !c.isHeart && !c.isOriginalDress) candidates.push(c);
          }
        }
      } else {
        const uids = p.zoneOrder[cond.zone] ?? [];
        candidates = uids.map((u) => state.cards[u]).filter((c): c is CardInstance => Boolean(c));
      }
      candidates = candidates.filter((c) => {
        if (cond.faceUpOnly && c.facing !== 'faceUp') return false;
        if (cond.faceDownOnly && c.facing !== 'faceDown') return false;
        return cardMatchesFilter(state, c, cond.filter, sourceCard);
      });
      if (cond.min !== undefined && candidates.length < cond.min) return false;
      if (cond.max !== undefined && candidates.length > cond.max) return false;
      return true;
    }
    case 'opponentNoStandInColumn': {
      if (!sourceCard.circleId) return false;
      const myCircle = state.players[selfPid].circles[sourceCard.circleId];
      if (!myCircle) return false;
      const oppCircles = Object.values(state.players[oppPid].circles).filter(
        (c) => c.columnIndex + myCircle.columnIndex === 2 && c.type !== 'Guardian',
      );
      for (const oc of oppCircles) {
        for (const uid of oc.unitUids) {
          const u = state.cards[uid];
          if (u && !u.isHeart && !u.isLocked && u.orientation === 'stand') return false;
        }
      }
      return true;
    }
    case 'soulCount': {
      const n = state.players[targetPid(cond.owner)].zoneOrder.soul.length;
      if (cond.min !== undefined && n < cond.min) return false;
      if (cond.max !== undefined && n > cond.max) return false;
      return true;
    }
    case 'worldIs':
      return state.players[targetPid(cond.owner)].world.toLowerCase() === cond.world.toLowerCase();
    case 'inSpecialState':
      return sourceCard.specialStates.includes(cond.stateName);
    case 'bindAllOddGrades': {
      const p = state.players[targetPid(cond.owner)];
      const faceUpBind = p.zoneOrder.bind.map((u) => state.cards[u]).filter((c): c is CardInstance => Boolean(c && c.facing === 'faceUp'));
      return faceUpBind.length > 0 && faceUpBind.every((c) => (state.registry[c.defId]?.grade ?? 0) % 2 === 1);
    }
    case 'bindAllEvenGrades': {
      const p = state.players[targetPid(cond.owner)];
      const faceUpBind = p.zoneOrder.bind.map((u) => state.cards[u]).filter((c): c is CardInstance => Boolean(c && c.facing === 'faceUp'));
      return faceUpBind.length > 0 && faceUpBind.every((c) => (state.registry[c.defId]?.grade ?? 0) % 2 === 0);
    }
    case 'differentNamesCount': {
      const p = state.players[targetPid(cond.owner)];
      const uids: string[] =
        cond.zone === 'field' || cond.zone === 'RC'
          ? Object.values(p.circles)
              .filter((ci) => cond.zone === 'field' || ci.type === 'Rear-guard' || ci.type === 'Stage')
              .flatMap((ci) => ci.unitUids)
          : p.zoneOrder[cond.zone];
      const names = new Set<string>();
      for (const u of uids) {
        const c = state.cards[u];
        const d = c ? state.registry[c.defId] : undefined;
        if (d) names.add(d.name);
      }
      return names.size >= cond.min;
    }
    case 'hasCrestName': {
      const p = state.players[targetPid(cond.owner)];
      return p.zoneOrder.crest.some((u) => {
        const d = state.registry[state.cards[u]?.defId ?? ''];
        return Boolean(d && d.name.toLowerCase().includes(cond.nameContains.toLowerCase()));
      });
    }
    case 'gaugeCount':
      return state.players[targetPid(cond.owner)].zoneOrder.gauge.length >= cond.min;
    case 'dominatedAttackedThisTurn':
      return Boolean(state.players[targetPid(cond.owner)].dominatedAttackedThisTurn);
    case 'selfInZone':
      return matchesZoneScope(sourceCard, cond.zone);
    case 'calledFromSoulThisTurn': {
      const p = state.players[targetPid(cond.owner)];
      const n = cond.duringBattlePhaseOnly
        ? (p.calledFromSoulDuringBattlePhase ?? 0)
        : (p.calledFromSoulThisTurn ?? 0);
      if (cond.min !== undefined && n < cond.min) return false;
      if (cond.max !== undefined && n > cond.max) return false;
      return true;
    }
    case 'putIntoSoulDuringEndPhase': {
      const p = state.players[targetPid(cond.owner)];
      const n = p.putIntoSoulDuringEndPhase ?? 0;
      if (cond.min !== undefined && n < cond.min) return false;
      if (cond.max !== undefined && n > cond.max) return false;
      return true;
    }
    case 'playedOrderThisTurn':
      return (state.players[targetPid(cond.owner)].ordersPlayedThisTurn ?? 0) >= (cond.min ?? 1);
    case 'playedFromZone':
      return runtimeCtx?.fromZone === cond.zone;
    case 'vanguardHasOnlyClan': {
      const p = targetPid(cond.owner);
      const vgUid = getPrimaryVanguardUid(state, p);
      if (!vgUid) return false;
      const vgDef = state.registry[state.cards[vgUid]!.defId];
      const clans = visited?.has(vgUid)
        ? [...(vgDef?.clan ? [vgDef.clan] : []), ...(vgDef?.clans ?? [])]
        : getComputedCardInfo(state, vgUid, visited).clans;
      const unique = [...new Set(clans.filter(Boolean))];
      return unique.length === 1 && unique[0] === cond.clan;
    }
    case 'didNotRideThisTurn':
      return !state.players[targetPid(cond.owner)].normalRodeThisTurn;
    case 'anyOf':
      return cond.conditions.some((sub) => evaluateCondition(state, sourceCard, sub, visited, runtimeCtx));
    case 'allOf':
      return cond.conditions.every((sub) => evaluateCondition(state, sourceCard, sub, visited, runtimeCtx));
    default:
      return false;
  }
}

export interface AbilityReadinessReport {
  cardUid: string;
  cardName: string;
  abilityId: string;
  type: Ability['type'];
  zoneMatch: boolean;
  keywordsSatisfied: boolean;
  usageAvailable: boolean;
  conditionsMet: boolean;
  costPayable: boolean;
  ready: boolean;
  blockers: string[];
}

export function describeConditionFailure(
  state: GameState,
  card: CardInstance,
  cond: Condition,
): string {
  const selfPid = card.controller;
  const oppPid: PlayerId = selfPid === 'p0' ? 'p1' : 'p0';
  const pidFor = (owner?: 'self' | 'opponent') => (owner === 'opponent' ? oppPid : selfPid);

  switch (cond.check) {
    case 'dominatedAttackedThisTurn': {
      const p = state.players[pidFor(cond.owner)];
      return `Need a unit dominated by ${cond.owner} to have attacked this turn (currently: ${p.dominatedAttackedThisTurn ? 'yes' : 'none'})`;
    }
    case 'faceUpGUnitsCount': {
      const cur = getFaceUpGUnitsCount(state, pidFor(cond.owner));
      return `Need ${cond.min}+ face-up G unit(s) (currently: ${cur})`;
    }
    case 'countInZone':
      return `Zone condition not met: need ${cond.zone} count (${cond.min ?? 0}–${cond.max ?? '∞'})`;
    case 'damageCount': {
      const cur = state.players[pidFor(cond.owner)].zoneOrder.damage.length;
      return `Damage count condition not met (currently: ${cur})`;
    }
    case 'handCount': {
      const cur = state.players[pidFor(cond.owner)].zoneOrder.hand.length;
      return `Hand count condition not met (currently: ${cur})`;
    }
    case 'soulCount': {
      const cur = state.players[pidFor(cond.owner)].zoneOrder.soul.length;
      return `Soul count condition not met (currently: ${cur})`;
    }
    case 'isOwnTurn':
      return 'Only active during your own turn';
    case 'isOpponentTurn':
      return "Only active during opponent's turn";
    case 'isAttackingUnit':
      return 'Only active while this unit is attacking';
    case 'isAttackedUnit':
      return 'Only active while this unit is being attacked';
    case 'isBoosted':
      return 'Only active while this unit is boosted';
    case 'isGoingSecond':
      return 'Only active if you went second';
    case 'inSpecialState':
      return `Requires active delayed effect state "${cond.stateName}"`;
    case 'personaRodeThisTurn':
      return 'Requires Persona Ride this turn (currently: no)';
    case 'legionedThisTurn':
      return 'Requires Legion this turn (currently: no)';
    case 'battleNumber':
      return `Battle count not reached (currently: battle #${state.battle.battleNumberThisTurn})`;
    case 'calledCountThisTurn':
      return `Need ${cond.min}+ unit(s) called this turn (currently: ${state.players[selfPid].calledToFieldOrGCThisTurn})`;
    case 'putIntoSoulThisTurn':
      return 'Need a card put into soul this turn (currently: none)';
    case 'energyAtLeast':
      return `Need ${cond.amount} Energy (currently: ${state.players[selfPid].energy})`;
    case 'worldIs':
      return `Need world "${cond.world}" (currently: "${state.players[pidFor(cond.owner)].world || 'none'}")`;
    case 'gaugeCount':
      return `Need ${cond.min}+ Gauge card(s) (currently: ${state.players[pidFor(cond.owner)].zoneOrder.gauge.length})`;
    case 'hasCrestName':
      return `Requires Crest "${cond.nameContains}" in Crest Zone (ride the Ride Line unit that grants it first)`;
    case 'selfInZone':
      return `Requires this card to be in ${cond.zone} (currently in ${card.circleId ?? card.zone})`;
    case 'calledFromSoulThisTurn': {
      const p = state.players[pidFor(cond.owner)];
      const n = cond.duringBattlePhaseOnly
        ? (p.calledFromSoulDuringBattlePhase ?? 0)
        : (p.calledFromSoulThisTurn ?? 0);
      return `Called-from-soul count${cond.duringBattlePhaseOnly ? ' (battle phase)' : ''} not met (currently: ${n})`;
    }
    case 'putIntoSoulDuringEndPhase':
      return `Need ${cond.min ?? 0}+ card(s) put into soul during end phase (currently: ${state.players[pidFor(cond.owner)].putIntoSoulDuringEndPhase ?? 0})`;
    case 'playedOrderThisTurn':
      return `Need ${cond.min ?? 1}+ order(s) played this turn (currently: ${state.players[pidFor(cond.owner)].ordersPlayedThisTurn ?? 0})`;
    case 'playedFromZone':
      return `Requires this card to be played from ${cond.zone}`;
    case 'vanguardHasOnlyClan':
      return `Requires vanguard with only clan "${cond.clan}"`;
    case 'didNotRideThisTurn':
      return `Requires ${cond.owner} not to have ridden this turn`;
    case 'anyOf':
      return cond.conditions.map((sub) => describeConditionFailure(state, card, sub)).join(' OR ');
    case 'allOf':
      return cond.conditions.map((sub) => describeConditionFailure(state, card, sub)).join(' AND ');
    default:
      return `Condition '${cond.check}' not yet met`;
  }
}

export function evaluateAbilityReadiness(
  state: GameState,
  card: CardInstance,
  ability: Ability,
  costBlockerFn?: (state: GameState, card: CardInstance, ability: Ability) => string[],
): AbilityReadinessReport {
  const def = state.registry[card.defId];
  const blockers: string[] = [];
  const p = state.players[card.controller];

  const zoneMatch = ability.activeZones.some((z) => matchesZoneScope(card, z));
  if (!zoneMatch) {
    blockers.push(`Must be in ${ability.activeZones.join('/')} (currently in ${card.circleId ?? card.zone})`);
  }

  const keywordsSatisfied = isAbilityKeywordsSatisfied(state, card, ability);
  if (!keywordsSatisfied && ability.keywords?.length) {
    for (const kw of ability.keywords) {
      if (kw === 'LB4' && p.zoneOrder.damage.length < 4) blockers.push(`LB4 requires 4+ damage (currently: ${p.zoneOrder.damage.length})`);
      else if (kw === 'LB5' && p.zoneOrder.damage.length < 5) blockers.push(`LB5 requires 5+ damage (currently: ${p.zoneOrder.damage.length})`);
      else if (kw === 'GB1' && getFaceUpGUnitsCount(state, card.controller) < 1) blockers.push(`GB1 requires 1+ face-up G unit (currently: ${getFaceUpGUnitsCount(state, card.controller)})`);
      else if (kw === 'GB2' && getFaceUpGUnitsCount(state, card.controller) < 2) blockers.push(`GB2 requires 2+ face-up G units (currently: ${getFaceUpGUnitsCount(state, card.controller)})`);
      else if (kw === 'brave' && p.zoneOrder.hand.length > 3) blockers.push(`Brave requires ≤3 cards in hand (currently: ${p.zoneOrder.hand.length})`);
      else if (kw === 'oracle' && p.zoneOrder.hand.length < 5) blockers.push(`Oracle requires 5+ cards in hand (currently: ${p.zoneOrder.hand.length})`);
      else if (kw === 'unite' && p.calledToFieldOrGCThisTurn < 2) blockers.push(`Unite requires 2+ calls this turn (currently: ${p.calledToFieldOrGCThisTurn})`);
      else if (kw === 'darkness' && p.putIntoSoulNonRideThisTurn < 1) blockers.push('Darkness requires putting a card into soul this turn');
      else if (kw === 'powerful' && p.zoneOrder.soul.length !== 0) blockers.push(`Powerful requires 0 soul (currently: ${p.zoneOrder.soul.length})`);
    }
    if (blockers.length === 0) blockers.push(`Keyword requirement not met (${ability.keywords.join(', ')})`);
  }

  const usageAvailable = isAbilityUsageAvailable(state, card, ability);
  if (!usageAvailable) {
    if (ability.limit?.perTurn) blockers.push(`Already used ${ability.limit.perTurn}/turn limit`);
    else if (ability.limit?.perGame) blockers.push(`Already used ${ability.limit.perGame}/game limit`);
    else if (ability.limit?.divineSkill) blockers.push('Divine Skill already used this game');
    else if (ability.limit?.uniqueSkill) blockers.push('Unique Skill already used this game');
  }

  let conditionsMet = true;
  for (const cond of ability.conditions) {
    if (!evaluateCondition(state, card, cond)) {
      conditionsMet = false;
      blockers.push(describeConditionFailure(state, card, cond));
    }
  }

  const costIssues = costBlockerFn ? costBlockerFn(state, card, ability) : [];
  const costPayable = costIssues.length === 0;
  blockers.push(...costIssues);

  return {
    cardUid: card.uid,
    cardName: def?.name ?? card.uid,
    abilityId: ability.id,
    type: ability.type,
    zoneMatch,
    keywordsSatisfied,
    usageAvailable,
    conditionsMet,
    costPayable,
    ready: zoneMatch && keywordsSatisfied && usageAvailable && conditionsMet && costPayable,
    blockers,
  };
}

/**
 * Evaluates a card's current effective information according to
 * Comprehensive Rules 11.11.1 (9-Layer Continuous Evaluation).
 * @rule 11.11.1 @rule 6.5.1.3 @rule 7.30.1.2 @rule 7.32.2 @rule 10.4.1.12.1 @rule 6.2.4.1 @rule 16.3
 */
export function getComputedCardInfo(
  state: GameState,
  uid: string,
  visited = new Set<string>(),
): ComputedCardInfo {
  const card = state.cards[uid];
  if (!card) {
    return {
      grade: 0,
      power: 0,
      critical: 0,
      shield: null,
      drive: 0,
      names: [],
      clans: [],
      nations: [],
      races: [],
      activeAbilities: [],
      cannotBeHit: false,
      cannotBeChosenByOpponent: false,
      restrictions: new Set(),
      powerBreakdown: [],
      statNotes: [],
    };
  }
  const def: CardDefinition | undefined = state.registry[card.defId];
  if (!def) {
    return {
      grade: 0,
      power: 0,
      critical: 0,
      shield: null,
      drive: 0,
      names: [],
      clans: [],
      nations: [],
      races: [],
      activeAbilities: [],
      cannotBeHit: false,
      cannotBeChosenByOpponent: false,
      restrictions: new Set(),
      powerBreakdown: [],
      statNotes: [],
    };
  }

  // @rule 7.30.1.2: Locked cards have no front-side information
  if (card.isLocked) {
    return {
      grade: 0,
      power: 0,
      critical: 0,
      shield: null,
      drive: 0,
      names: [],
      clans: [],
      nations: [],
      races: [],
      activeAbilities: [],
      cannotBeHit: false,
      cannotBeChosenByOpponent: false,
      restrictions: new Set(),
      powerBreakdown: [],
      statNotes: ['Locked (face-down): no front-side stats or abilities'],
    };
  }

  // Layer 1: Base printed card values
  let grade = def.grade;
  let basePrintedPower = def.power;
  const ownerHasOboroCrest = state.players[card.owner].zoneOrder.crest.some((cu) =>
    /shiranui\s*["']?oboro["']?/i.test(state.registry[state.cards[cu]?.defId ?? '']?.name ?? ''),
  );
  const ownerHasHarriCrest = state.players[card.owner].zoneOrder.crest.some((cu) =>
    /masked magician,\s*harri/i.test(state.registry[state.cards[cu]?.defId ?? '']?.name ?? ''),
  );
  let baseCrestReason: string | null = null;
  if (
    ownerHasOboroCrest &&
    def.grade === 3 &&
    /demon stealth dragon,\s*shiranui/i.test(def.name) &&
    basePrintedPower < 13000
  ) {
    basePrintedPower = 13000;
    baseCrestReason = 'Oboro Crest';
  } else if (
    ownerHasHarriCrest &&
    def.grade === 3 &&
    /\bharri\b/i.test(def.name) &&
    basePrintedPower < 13000
  ) {
    basePrintedPower = 13000;
    baseCrestReason = 'Harri Crest';
  }
  let power = basePrintedPower;
  let critical = def.critical;
  let shield = def.shield;
  let drive =
    def.skillIcon === 'tripleDrive' ? 3 : def.skillIcon === 'twinDrive' ? 2 : 1;
  const names = [def.name, ...def.additionalNames];
  const clans = [...(def.clan ? [def.clan] : []), ...def.clans];
  const nations = [...(def.nation ? (NATION_SYNONYMS[def.nation] ?? [def.nation]) : []), ...def.nations];
  const races = def.race ? def.race.split('/').map((s) => s.trim()) : [];
  const powerBreakdown: PowerBreakdownEntry[] = [
    {
      label:
        baseCrestReason
          ? `Base Power (${def.name} — ${baseCrestReason})`
          : `Base Printed Power (${def.name})`,
      delta: basePrintedPower,
      category: 'base',
    },
  ];
  const statNotes: string[] = [];
  if (baseCrestReason) {
    statNotes.push(
      `${baseCrestReason}: original Power set ${def.power.toLocaleString()} → ${basePrintedPower.toLocaleString()}`,
    );
  }
  const grantedSkills: string[] = [];

  // Layer 4: Rule modifications (Heart inheritance, Deleted unit, Gift markers, Force II crit)
  if (def.subType === 'G' && card.zone === 'vanguardCircle') {
    const vc = state.players[card.controller].circles['VC'];
    const heartCard = vc?.unitUids
      .map((u) => state.cards[u])
      .find((c) => c && c.isHeart && c.heartOfUid === card.uid);
    if (heartCard) {
      const heartDef = state.registry[heartCard.defId];
      if (heartDef) {
        let heartPower = heartDef.power;
        let heartCrestReason: string | null = null;
        if (
          ownerHasOboroCrest &&
          heartDef.grade === 3 &&
          /demon stealth dragon,\s*shiranui/i.test(heartDef.name) &&
          heartDef.power < 13000
        ) {
          heartPower = 13000;
          heartCrestReason = 'Oboro Crest';
        } else if (
          ownerHasHarriCrest &&
          heartDef.grade === 3 &&
          /\bharri\b/i.test(heartDef.name) &&
          heartDef.power < 13000
        ) {
          heartPower = 13000;
          heartCrestReason = 'Harri Crest';
        }
        names.push(heartDef.name);
        power += heartPower;
        powerBreakdown.push({
          label: heartCrestReason
            ? `Heart Card (${heartDef.name} — ${heartCrestReason})`
            : `Heart Card (${heartDef.name})`,
          delta: heartPower,
          category: 'heart',
        });
      }
    }
  }

  // @rule 7.32.2: Deleted unit reduces power by printed power and loses text
  if (card.isDeleted) {
    power -= def.power;
    powerBreakdown.push({ label: 'Deleted Unit Penalty', delta: -def.power, category: 'penalty' });
    statNotes.push('Deleted: loses text & printed power');
  }

  // Circle Gift & Record Markers (16.3.1.4 - 16.3.1.6, Supplement A2)
  let abilitiesSuppressedByMarkerOrMod = false;
  const markerRestrictions: string[] = [];
  if (card.circleId && !card.isHeart && !card.isOriginalDress) {
    const circle = state.players[card.controller].circles[card.circleId];
    if (circle) {
      for (const marker of circle.markers) {
        if (marker.name === 'Cradle') {
          power -= def.power;
          abilitiesSuppressedByMarkerOrMod = true;
          markerRestrictions.push('cannotBoost', 'cannotIntercept');
          powerBreakdown.push({ label: 'Cradle Marker Penalty', delta: -def.power, category: 'penalty' });
          statNotes.push('Cradle Marker: abilities suppressed, cannot boost/intercept');
        } else if (marker.name === 'Dragontree' && state.turnPlayer === card.controller) {
          const vgUid = getPrimaryVanguardUid(state, card.controller);
          const vgName = vgUid ? (state.registry[state.cards[vgUid]?.defId ?? '']?.name ?? '') : '';
          if (/dragontree|masques/i.test(vgName)) {
            const dtBonus = marker.powerBonus ?? 5000;
            power += dtBonus;
            powerBreakdown.push({ label: 'Dragontree Marker', delta: dtBonus, category: 'marker' });
          }
        } else {
          if (marker.setOriginalCritical !== undefined) {
            critical = marker.setOriginalCritical;
            statNotes.push(`Gift Marker (${marker.giftClanType ?? ''} ${marker.giftVariant ?? ''}): Original Crit = ${marker.setOriginalCritical}`);
          }
          if (marker.powerBonus !== undefined) {
            if (!marker.ownTurnOnly || state.turnPlayer === card.controller) {
              power += marker.powerBonus;
              const mkLabel = marker.giftClanType
                ? `Imaginary Gift: ${marker.giftClanType} ${marker.giftVariant ?? ''}`
                : `${marker.name} Marker`;
              powerBreakdown.push({ label: mkLabel.trim(), delta: marker.powerBonus, category: 'marker' });
            }
          }
          if (marker.interceptShieldBonus !== undefined) {
            statNotes.push(`Protect II Marker: +${marker.interceptShieldBonus.toLocaleString()} Intercept Shield`);
          }
        }
      }
    }
  }

  // Check if any active modifier suppresses abilities (CR 7.14.2, Layer 5)
  for (const mod of state.modifiers) {
    if (modifierAppliesToCard(mod, card) && mod.kind === 'loseAbilities') {
      abilitiesSuppressedByMarkerOrMod = true;
    }
  }

  // Layer 5: Active abilities (suppressed if deleted, Cradle marker, or loseAbilities)
  let activeAbilities: Ability[] =
    card.isDeleted || abilitiesSuppressedByMarkerOrMod
      ? []
      : def.abilities.filter(
          (ab) =>
            ab.activeZones.some((z) => matchesZoneScope(card, z)) &&
            isAbilityKeywordsSatisfied(state, card, ab),
        );

  const restrictions = new Set<string>(markerRestrictions);
  let cannotBeHit = false;
  let cannotBeChosenByOpponent = false;

  // Apply granted abilities / restrictions from modifiers
  for (const mod of state.modifiers) {
    if (!modifierAppliesToCard(mod, card)) continue;
    if (mod.kind === 'grantAbility' && mod.grantedAbility) {
      activeAbilities = [...activeAbilities, mod.grantedAbility];
    }
    if (mod.kind === 'addName' && mod.textValue) {
      names.push(mod.textValue);
    }
    if (mod.kind === 'cannotBeHit') {
      cannotBeHit = true;
    }
    if (mod.kind === 'restriction' && mod.textValue) {
      restrictions.add(mod.textValue);
      if (mod.textValue === 'cannotBeChosenByOpponent') {
        cannotBeChosenByOpponent = true;
      }
    }
  }

  // Check Resist keyword on active abilities
  for (const ab of activeAbilities) {
    if (ab.keywords?.includes('resist')) {
      cannotBeChosenByOpponent = true;
      restrictions.add('cannotBeChosenByOpponent');
    }
  }

  // Evaluate CONT abilities on active cards (avoid cycles using visited set)
  if (!visited.has(uid)) {
    const nextVisited = new Set(visited);
    nextVisited.add(uid);

    // Apply self CONT abilities that modify self or allies
    for (const pid of ['p0', 'p1'] as const) {
      const p = state.players[pid];
      const fieldAndCrestUids = [
        ...Object.values(p.circles).flatMap((c) => c.unitUids),
        ...p.zoneOrder.crest,
        ...p.zoneOrder.orderZone,
      ];
      for (const sourceUid of fieldAndCrestUids) {
        const srcCard = state.cards[sourceUid];
        if (!srcCard || srcCard.isLocked || srcCard.isDeleted || srcCard.isHeart) continue;
        const srcDef = state.registry[srcCard.defId];
        // @rule 8.1.3: Deck-construction-only [CONT] abilities are inactive after the game starts
        if (!srcDef || srcDef.isDeckRuleOnly) continue;
        // Skip CONT abilities from cards suppressed by Cradle marker or loseAbilities modifier (CR 7.14.2, A2.1)
        const srcCircle = srcCard.circleId ? state.players[srcCard.controller].circles[srcCard.circleId] : undefined;
        const srcSuppressedByMarker = Boolean(srcCircle?.markers.some((m) => m.name === 'Cradle'));
        const srcSuppressedByMod = state.modifiers.some(
          (m) => m.kind === 'loseAbilities' && modifierAppliesToCard(m, srcCard),
        );
        const srcOppPid: PlayerId = srcCard.controller === 'p0' ? 'p1' : 'p0';
        const srcSuppressedByOboroCrest =
          state.turnPlayer === srcOppPid &&
          (srcCard.isDominated || srcCard.placedByAbilityOf === srcOppPid) &&
          state.players[srcOppPid].zoneOrder.crest.some((cu) =>
            /shiranui\s*["']?oboro["']?/i.test(state.registry[state.cards[cu]?.defId ?? '']?.name ?? ''),
          );
        if (srcSuppressedByMarker || srcSuppressedByMod || srcSuppressedByOboroCrest) continue;
        for (const ab of srcDef.abilities) {
          if (ab.type !== 'cont') continue;
          if (!ab.activeZones.some((z) => matchesZoneScope(srcCard, z))) continue;
          if (!isAbilityKeywordsSatisfied(state, srcCard, ab)) continue;
          if (!ab.conditions.every((c) => evaluateCondition(state, srcCard, c, nextVisited))) continue;

          const applyContEffects = (effects: Ability['effects']) => {
            for (const eff of effects) {
              if (eff.do === 'conditional') {
                const branch = evaluateCondition(state, srcCard, eff.condition, nextVisited)
                  ? eff.thenEffects
                  : (eff.elseEffects ?? []);
                applyContEffects(branch);
                continue;
              }
              if (eff.do === 'grantSkill') {
                let matches = false;
                if (eff.target.kind === 'ref' && eff.target.ref === 'self' && sourceUid === uid) {
                  matches = true;
                } else if (eff.target.kind === 'all') {
                  const ownerMatch =
                    eff.target.owner === 'any' ||
                    (eff.target.owner === 'self' && card.controller === srcCard.controller) ||
                    (eff.target.owner === 'opponent' && card.controller !== srcCard.controller);
                  const zoneMatch =
                    (eff.target.zone === 'field' &&
                      (card.zone === 'vanguardCircle' || card.zone === 'rearGuardCircle')) ||
                    (eff.target.zone === 'VC' && card.zone === 'vanguardCircle') ||
                    (eff.target.zone === 'RC' && card.zone === 'rearGuardCircle') ||
                    (eff.target.zone === 'GC' && card.zone === 'guardianCircle');
                  if (ownerMatch && zoneMatch && cardMatchesFilter(state, card, eff.target.filter, srcCard)) {
                    matches = true;
                  }
                }
                if (matches) {
                  grantedSkills.push(eff.skillIcon);
                  statNotes.push(`[CONT] ${srcDef.name}: gained "${eff.skillIcon}"`);
                }
                continue;
              }
              if (eff.do === 'grantRestriction' || eff.do === 'addName' || eff.do === 'loseAbilities') {
                let matches = false;
                if (eff.target.kind === 'ref' && eff.target.ref === 'self' && sourceUid === uid) {
                  matches = true;
                } else if (eff.target.kind === 'all') {
                  const ownerMatch =
                    eff.target.owner === 'any' ||
                    (eff.target.owner === 'self' && card.controller === srcCard.controller) ||
                    (eff.target.owner === 'opponent' && card.controller !== srcCard.controller);
                  const zoneMatch =
                    (eff.target.zone === 'field' &&
                      (card.zone === 'vanguardCircle' || card.zone === 'rearGuardCircle')) ||
                    (eff.target.zone === 'VC' && card.zone === 'vanguardCircle') ||
                    (eff.target.zone === 'RC' && card.zone === 'rearGuardCircle') ||
                    (eff.target.zone === 'GC' && card.zone === 'guardianCircle');
                  if (ownerMatch && zoneMatch && cardMatchesFilter(state, card, eff.target.filter, srcCard)) {
                    matches = true;
                  }
                }
                if (matches) {
                  if (eff.do === 'grantRestriction') {
                    restrictions.add(eff.restriction);
                    if (eff.restriction === 'cannotBeChosenByOpponent') {
                      cannotBeChosenByOpponent = true;
                    }
                  } else if (eff.do === 'addName') {
                    names.push(eff.name);
                  } else if (eff.do === 'loseAbilities') {
                    activeAbilities = [];
                  }
                }
              }
              if (eff.do === 'powerBoost' || eff.do === 'criticalMod' || eff.do === 'driveMod' || eff.do === 'shieldMod' || eff.do === 'gradeMod') {
                let matches = false;
                if (eff.target.kind === 'ref' && eff.target.ref === 'self' && sourceUid === uid) {
                  matches = true;
                } else if (eff.target.kind === 'all') {
                  const ownerMatch =
                    eff.target.owner === 'any' ||
                    (eff.target.owner === 'self' && card.controller === srcCard.controller) ||
                    (eff.target.owner === 'opponent' && card.controller !== srcCard.controller);
                  const zoneMatch =
                    (eff.target.zone === 'field' &&
                      (card.zone === 'vanguardCircle' || card.zone === 'rearGuardCircle')) ||
                    (eff.target.zone === 'VC' && card.zone === 'vanguardCircle') ||
                    (eff.target.zone === 'RC' && card.zone === 'rearGuardCircle') ||
                    (eff.target.zone === 'GC' && card.zone === 'guardianCircle');
                  if (ownerMatch && zoneMatch && cardMatchesFilter(state, card, eff.target.filter, srcCard)) {
                    matches = true;
                  }
                }
                if (matches) {
                  let delta = eff.amount;
                  if (eff.do === 'powerBoost' && eff.scaleByZone && eff.scaleByZone !== 'none') {
                    const sp = state.players[srcCard.controller];
                    const mult =
                      eff.scaleByZone === 'soul'
                        ? sp.zoneOrder.soul.length
                        : eff.scaleByZone === 'drop'
                          ? sp.zoneOrder.drop.length
                          : eff.scaleByZone === 'damage'
                            ? sp.zoneOrder.damage.length
                            : eff.scaleByZone === 'faceUpGZone'
                              ? sp.zoneOrder.gZone.filter((u) => state.cards[u]?.facing === 'faceUp').length
                              : eff.scaleByZone === 'dominatedAttacksThisTurn'
                                ? (sp.dominatedAttackerUidsThisTurn?.length ?? 0)
                                : eff.scaleByZone === 'dominatedHitsThisTurn'
                                  ? (sp.dominatedHitsThisTurn ?? 0)
                                  : Object.values(sp.circles)
                                      .filter((c) => c.type === 'Rear-guard')
                                      .reduce((acc, c) => acc + c.unitUids.filter((u) => !state.cards[u]?.isOriginalDress).length, 0);
                    delta *= mult;
                  }
                  if (eff.do === 'powerBoost') {
                    power += delta;
                    if (delta !== 0) {
                      powerBreakdown.push({
                        label: `[CONT] ${srcDef.name}${eff.scaleByZone && eff.scaleByZone !== 'none' ? ` (×${eff.scaleByZone})` : ''}`,
                        delta,
                        category: 'cont',
                      });
                    }
                  }
                  if (eff.do === 'criticalMod') {
                    critical += delta;
                    if (delta !== 0) statNotes.push(`[CONT] ${srcDef.name}: ${delta > 0 ? `+${delta}` : delta} Critical`);
                  }
                  if (eff.do === 'driveMod') {
                    drive += delta;
                    if (delta !== 0) statNotes.push(`[CONT] ${srcDef.name}: ${delta > 0 ? `+${delta}` : delta} Drive`);
                  }
                  if (eff.do === 'shieldMod' && shield !== null) {
                    shield += delta;
                    if (delta !== 0) statNotes.push(`[CONT] ${srcDef.name}: ${delta > 0 ? `+${delta.toLocaleString()}` : delta.toLocaleString()} Shield`);
                  }
                  if (eff.do === 'gradeMod') {
                    if (eff.setValue !== undefined) grade = eff.setValue;
                    else grade += delta;
                  }
                }
              }
            }
          };
          applyContEffects(ab.effects);
        }
      }
    }

    // Layer 7: Timestamped one-shot / continuous modifiers created during play
    const sortedMods = [...state.modifiers].sort((a, b) => a.timestamp - b.timestamp);
    for (const mod of sortedMods) {
      if (!modifierAppliesToCard(mod, card)) continue;
      if (mod.kind === 'power' && mod.value !== undefined) {
        power += mod.value;
        if (mod.value !== 0) {
          const durLabel = mod.duration === 'battle' ? ' (this battle)' : mod.duration === 'turn' ? ' (this turn)' : '';
          const srcLabel = mod.sourceAbilityId?.startsWith('trigger-')
            ? `Trigger: ${mod.sourceCardName}${durLabel}`
            : `${mod.sourceCardName}${durLabel}`;
          powerBreakdown.push({ label: srcLabel, delta: mod.value, category: 'modifier' });
        }
      }
      if (mod.kind === 'critical' && mod.value !== undefined) {
        critical += mod.value;
        if (mod.value !== 0) {
          statNotes.push(`${mod.sourceCardName}: ${mod.value > 0 ? `+${mod.value}` : mod.value} Critical`);
        }
      }
      if (mod.kind === 'drive' && mod.value !== undefined) {
        drive += mod.value;
        if (mod.value !== 0) {
          statNotes.push(`${mod.sourceCardName}: ${mod.value > 0 ? `+${mod.value}` : mod.value} Drive`);
        }
      }
      if (mod.kind === 'shield' && mod.value !== undefined && shield !== null) {
        shield += mod.value;
        if (mod.value !== 0) {
          statNotes.push(`${mod.sourceCardName}: ${mod.value > 0 ? `+${mod.value.toLocaleString()}` : mod.value.toLocaleString()} Shield`);
        }
      }
      if (mod.kind === 'grade' && mod.value !== undefined) grade += mod.value;
      if (mod.kind === 'grantSkill' && mod.textValue) {
        grantedSkills.push(mod.textValue);
        statNotes.push(`${mod.sourceCardName}: gained "${mod.textValue}"`);
      }
    }

    // Layer 8: Battle Boost, Legion Mate, Guardians (11.11.1.8)
    if (state.battle.attackingUnitUid === uid) {
      if (state.battle.boostingUnitUid && state.battle.boostingUnitUid !== uid) {
        const boostInfo = getComputedCardInfo(state, state.battle.boostingUnitUid, nextVisited);
        power += boostInfo.power;
        powerBreakdown.push({
          label: `Boost (${boostInfo.names[0] ?? 'Booster'})`,
          delta: boostInfo.power,
          category: 'boost',
        });
      }
      if (card.legionRole === 'leader' && card.legionPartnerUid) {
        const mateInfo = getComputedCardInfo(state, card.legionPartnerUid, nextVisited);
        power += mateInfo.power;
        powerBreakdown.push({
          label: `Legion Mate (${mateInfo.names[0] ?? 'Mate'})`,
          delta: mateInfo.power,
          category: 'boost',
        });
      }
    }

    if (state.battle.attackedUnitUids.includes(uid)) {
      const defPlayer = state.players[card.controller];
      const gc = defPlayer.circles['GC'];
      if (gc) {
        for (const gUid of gc.unitUids) {
          const gCard = state.cards[gUid];
          if (gCard && (gCard.guardTargetUid === uid || state.battle.attackedUnitUids.length === 1)) {
            const gInfo = getComputedCardInfo(state, gUid, nextVisited);
            if (gInfo.shield !== null) {
              power += gInfo.shield;
              powerBreakdown.push({
                label: `Guardian (${gInfo.names[0] ?? 'Guardian'})`,
                delta: gInfo.shield,
                category: 'guard',
              });
            }
          }
        }
      }
    }

    // Layer 9: Set numeric values to a specific value (CR 11.11.1.9 & 11.11.2)
    for (const mod of sortedMods) {
      if (!modifierAppliesToCard(mod, card) || mod.value === undefined) continue;
      if (mod.kind === 'setPower') {
        power = mod.value;
        powerBreakdown.push({ label: `${mod.sourceCardName}: Set Power`, setValue: mod.value, category: 'override' });
      }
      if (mod.kind === 'setCritical') {
        critical = mod.value;
        statNotes.push(`${mod.sourceCardName}: Critical set to ${mod.value}`);
      }
      if (mod.kind === 'setDrive') {
        drive = mod.value;
        statNotes.push(`${mod.sourceCardName}: Drive set to ${mod.value}`);
      }
      if (mod.kind === 'setShield') {
        shield = mod.value;
        statNotes.push(`${mod.sourceCardName}: Shield set to ${mod.value.toLocaleString()}`);
      }
      if (mod.kind === 'setGrade') grade = mod.value;
    }
  }

  if (cannotBeHit) {
    statNotes.push('Cannot Be Hit (Sentinel / PG active)');
  }

  return {
    grade: Math.max(0, grade),
    power: Math.max(0, power),
    critical: Math.max(0, critical),
    shield,
    drive: Math.max(0, drive),
    names: [...new Set(names)],
    clans: [...new Set(clans)],
    nations: [...new Set(nations)],
    races: [...new Set(races)],
    activeAbilities,
    cannotBeHit,
    cannotBeChosenByOpponent,
    restrictions,
    powerBreakdown,
    statNotes,
    grantedSkills,
  };
}
