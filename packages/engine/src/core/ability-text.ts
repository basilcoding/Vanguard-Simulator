import type { Ability, CardDefinition, Cost, EffectPrimitive } from '@vanguard/schema';

export interface SpecificAbilityDescription {
  badge: string;
  text: string;
  shortSummary: string;
}

function formatZoneBadge(zones: string[]): string {
  if (!zones || zones.length === 0) return '';
  return `(${zones.join('/')})`;
}

function formatCostSummary(costs: Cost[]): string {
  if (!costs.length) return '';
  const parts = costs.map((c) => {
    switch (c.do) {
      case 'counterBlast':
        return `Counter-Blast ${c.amount}`;
      case 'soulBlast':
        return `Soul-Blast ${c.upTo ? 'up to ' : ''}${c.amount}`;
      case 'energyBlast':
        return `Energy-Blast ${c.amount}`;
      case 'discard':
        return `Discard ${c.amount}`;
      case 'discardGradeSum':
        return `Discard Grade ≥${c.minSum}`;
      case 'retire':
        return `Retire ${c.amount} RG`;
      case 'putIntoSoul':
        return c.selfOnly ? 'Put this unit into Soul' : `Put ${c.amount} from ${c.zone} into Soul`;
      case 'bindFromZone':
        return `Bind ${c.amount}`;
      case 'restUnit':
        return c.target === 'self' ? 'Rest this unit' : 'Rest 1 ally RG';
      case 'gFlipFaceUp':
        return `Flip ${c.amount} G-Unit face up`;
      case 'returnFromDropToDeck':
        return `Return ${c.amount} from Drop to Deck`;
      case 'returnRideDeckCards':
        return `Put ${c.amount} ride-deck card(s) from ${c.fromZones.join('/')} to Ride Deck ${c.facing === 'faceUp' ? 'face up' : 'face down'}`;
      case 'either':
        return c.options.map((o) => formatCostSummary([o]).replace(/^\[COST\]\[|\]$/g, '')).join(' OR ');
    }
  });
  return `[COST][${parts.join(' & ')}]`;
}

function formatTriggerSummary(ab: Ability): string {
  const t = ab.trigger;
  if (!t) return '';
  switch (t.event) {
    case 'WHEN_RODE_UPON':
      return 'When this unit is rode upon';
    case 'WHEN_PLACED':
      return t.toZone === 'guardianCircle'
        ? 'When placed on (GC)'
        : t.toZone === 'vanguardCircle'
          ? 'When placed on (VC)'
          : 'When placed';
    case 'WHEN_ATTACKS':
      if (t.subjectDominated) return 'When a unit dominated by you attacks';
      if (t.subjectZone === 'VC') return 'When your vanguard attacks';
      return 'When this unit attacks';
    case 'WHEN_ATTACK_HITS':
      if (t.subjectDominated) return 'When an attack by a unit dominated by you hits';
      return t.onSelfOnly === false ? "When your unit's attack hits" : "When this unit's attack hits";
    case 'WHEN_END_OF_BATTLE':
      return 'At the end of that battle';
    case 'WHEN_STRIDE':
      return 'When your G unit Strides';
    case 'PHASE_START':
      return `At the beginning of ${t.phase ?? 'phase'}`;
    case 'PHASE_END':
      return `At the end of ${t.phase ?? 'phase'}`;
    case 'CARD_MOVED':
      if (t.isRideDeckDiscard) return 'When discarded to ride from ride deck';
      return t.isStrideCost ? 'When discarded as Stride cost' : 'When moved between zones';
    case 'WHEN_BOOSTS':
      return 'When this unit boosts';
    case 'WHEN_BOOSTED':
      return 'When this unit is boosted';
    case 'WHEN_ATTACKED':
      return 'When attacked';
    default:
      return t.event.replace(/_/g, ' ').toLowerCase();
  }
}

function formatEffectSummary(effects: EffectPrimitive[]): string {
  if (!effects.length) return '';
  const parts = effects.map((e) => {
    switch (e.do) {
      case 'draw':
        return `Draw ${e.amount} card${e.amount === 1 ? '' : 's'}`;
      case 'soulCharge':
        return `Soul-Charge ${e.amount}`;
      case 'counterCharge':
        return `Counter-Charge ${e.amount}`;
      case 'powerBoost':
        return `${e.amount >= 0 ? '+' : ''}${e.amount.toLocaleString()} Power`;
      case 'criticalMod':
        return `${e.amount >= 0 ? '+' : ''}${e.amount} Critical`;
      case 'stand':
        return 'Stand unit';
      case 'retire':
        return 'Retire target';
      case 'superiorCall':
        return e.owner === 'opponent'
          ? `Opponent calls from ${e.fromZone} to (RC)`
          : e.callSelf
            ? 'Call this card to (RC)'
            : `Call from ${e.fromZone} to (RC)`;
      case 'dominate':
        return 'Dominate opponent unit & attack';
      case 'search':
        return `Search ${e.fromZone} to ${e.toZone}`;
      case 'moveToZone': {
        const isSelf = e.target.kind === 'ref' && e.target.ref === 'self';
        if (isSelf && e.toZone === 'soul') return 'Put this unit into soul';
        if (isSelf && e.toZone === 'hand') return 'Return this unit to hand';
        return `Return to ${e.toZone}`;
      }
      case 'cannotBeHit':
        return 'Unit cannot be hit this battle';
      case 'grantSkill':
        return `Gain "${e.skillIcon}"`;
      case 'getCrest':
        return `Get "${e.crestName}" Crest`;
      case 'discard':
        return `Discard ${e.amount}`;
      case 'lookTopDeck':
        return `Look at top ${e.amount} of deck`;
      case 'conditional':
        return `If condition met: ${formatEffectSummary(e.thenEffects)}`;
      case 'reduceNextCBCost':
        return `Next CB cost -${e.amount}`;
      case 'chooseOneOf':
        return `Choose 1: ${e.options.map((o) => o.label).join(' / ')}`;
      case 'replaceStrideCost':
        return `Replace generic Stride cost (remove self & CC up to ${e.counterChargeUpTo})`;
      case 'restrictRideAndPersonaRide':
        return 'Cannot ride or persona ride this turn';
      default:
        return e.do;
    }
  });
  return parts.join(', ');
}

interface ParsedClause {
  type: 'auto' | 'act' | 'cont' | 'order' | 'unknown';
  text: string;
}

function extractAbilityClauses(verbatimText: string): ParsedClause[] {
  if (!verbatimText || !verbatimText.trim()) return [];
  // Normalize newlines and split on ability boundaries when multiple clauses share a line
  const rawLines = verbatimText
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const line of rawLines) {
    // Split inline clauses like "...draw a card. AUTO RC :When..." or "...end of turn. [AUTO]..."
    const parts = line
      .split(/(?<=[.)])\s+(?=(?:(?:Dominate|Generation Break|Limit Break|Stride)\s*-\s*)?(?:\[?(?:AUTO|ACT|CONT)\]?)\s*(?:[[【(]|:))/i)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const p of parts) {
      chunks.push(p);
    }
  }

  const clauses: ParsedClause[] = [];
  for (const chunk of chunks) {
    // Ignore pure reminder parentheticals or flavor text without an ability header
    if (/^\([^)]*\)$/.test(chunk)) continue;
    const headMatch = chunk.match(
      /^(?:[A-Za-z0-9' -]{1,28}-\s*)?\[?(AUTO|ACT|CONT)\]?(?:\s*[[【(]|\s*:)/i,
    );
    if (headMatch) {
      const kind = headMatch[1]!.toLowerCase() as 'auto' | 'act' | 'cont';
      clauses.push({ type: kind, text: chunk });
    } else if (/^Additional Effect\s*-/i.test(chunk)) {
      clauses.push({ type: 'auto', text: chunk });
    }
  }
  return clauses;
}

function scoreClauseForAbility(clause: ParsedClause, ab: Ability): number {
  let score = 0;
  const txt = clause.text;
  if (clause.type === ab.type) score += 10;
  else return -100;

  if (ab.trigger) {
    const ev = ab.trigger.event;
    if (ev === 'WHEN_RODE_UPON' && /rode upon/i.test(txt)) score += 20;
    if (ev === 'WHEN_PLACED' && /(?:placed on|put on)/i.test(txt)) score += 20;
    if (ev === 'WHEN_ATTACKS' && /attacks/i.test(txt)) score += 16;
    if (ev === 'WHEN_ATTACK_HITS' && /hits/i.test(txt)) score += 20;
    if (ev === 'WHEN_END_OF_BATTLE' && /end of.*battle/i.test(txt)) score += 20;
    if (ev === 'WHEN_STRIDE' && /stride/i.test(txt)) score += 20;
    if (ev === 'PHASE_START' && /(?:beginning|start) of/i.test(txt)) score += 20;
    if (ev === 'CARD_MOVED' && ab.trigger.isStrideCost && /discarded.*stride/i.test(txt)) score += 20;
    if (ev === 'CARD_MOVED' && ab.trigger.isRideDeckDiscard && /ride deck/i.test(txt)) score += 20;
    if (ab.trigger.subjectDominated && /dominated/i.test(txt)) score += 12;
    if (ab.trigger.subjectZone === 'VC' && /vanguard attacks/i.test(txt)) score += 12;
  }

  // Active zone match
  if (ab.activeZones.includes('RC') && !ab.activeZones.includes('VC') && /(\(RC\)|\[RC\]|【RC】|\bRC\b)/i.test(txt)) {
    score += 8;
  }
  if (ab.activeZones.includes('VC') && !ab.activeZones.includes('RC') && /(\(VC\)|\[VC\]|【VC】|\bVC\b)/i.test(txt)) {
    score += 8;
  }
  if (ab.activeZones.includes('GC') && /(\(GC\)|\[GC\]|【GC】|\bGC\b)/i.test(txt)) score += 8;
  if (ab.activeZones.includes('hand') && /hand/i.test(txt)) score += 6;

  // Cost hints
  for (const c of ab.costs) {
    if (c.do === 'counterBlast' && /counter.?blast/i.test(txt)) score += 8;
    if (c.do === 'soulBlast' && /soul.?blast/i.test(txt)) score += 8;
    if (c.do === 'gFlipFaceUp' && /face up/i.test(txt)) score += 8;
    if (c.do === 'discard' && /discard/i.test(txt)) score += 6;
    if (c.do === 'returnRideDeckCards' && /ride deck/i.test(txt)) score += 12;
  }

  // Effect hints
  for (const e of ab.effects) {
    if (e.do === 'dominate' && /dominate/i.test(txt)) score += 10;
    if (e.do === 'superiorCall' && /call/i.test(txt)) score += 8;
    if (e.do === 'search' && /search/i.test(txt)) score += 10;
    if (e.do === 'moveToZone' && e.toZone === 'hand' && /return.*hand/i.test(txt)) score += 12;
    if (e.do === 'grantSkill' && /boost/i.test(txt)) score += 10;
    if (e.do === 'stand' && /\bstand\b/i.test(txt)) score += 8;
    if (e.do === 'draw' && /\bdraw\b/i.test(txt)) score += 6;
    if (e.do === 'soulCharge' && /soul.?charge/i.test(txt)) score += 8;
    if (e.do === 'cannotBeHit' && /cannot be hit/i.test(txt)) score += 12;
    if (e.do === 'getCrest' && /crest/i.test(txt)) score += 10;
    if (e.do === 'reduceNextCBCost' && /counter.?blast.*reduce/i.test(txt)) score += 12;
    if (e.do === 'chooseOneOf' && /one of the following/i.test(txt)) score += 10;
  }

  return score;
}

/**
 * Extracts the exact single ability clause for `ab` from `def.verbatimText`,
 * so multi-ability cards (like Genkai, Tenrei, Oboro, Fuurai) NEVER confuse players
 * by displaying unrelated abilities in confirmation or Standby-AUTO prompts.
 */
export function describeSpecificAbility(
  def: CardDefinition | undefined,
  ab: Ability,
): SpecificAbilityDescription {
  const typeTag = `[${ab.type.toUpperCase()}]`;
  const zoneTag = formatZoneBadge(ab.activeZones);
  const limitTag = ab.limit?.perTurn ? '[1/Turn]' : ab.limit?.perGame ? '[1/Game]' : '';
  const kwTag =
    ab.keywords && ab.keywords.length > 0
      ? ab.keywords
          .filter((k) => k === 'GB1' || k === 'GB2' || k === 'LB4' || k === 'LB5')
          .map((k) => `[${k}]`)
          .join('')
      : '';
  const hasSplitEndOfBattle =
    ab.trigger?.event === 'WHEN_END_OF_BATTLE' &&
    ab.conditions.some((c) => c.check === 'inSpecialState');
  const isBoostWithDelayedEndOfBattle =
    ab.trigger?.event === 'WHEN_BOOSTS' &&
    Boolean(
      def?.abilities.some(
        (a) =>
          a.type === 'auto' &&
          a.trigger?.event === 'WHEN_END_OF_BATTLE' &&
          a.conditions.some((c) => c.check === 'inSpecialState'),
      ),
    );
  const timingTag = hasSplitEndOfBattle
    ? '[End of Battle]'
    : isBoostWithDelayedEndOfBattle
      ? '[Boost]'
      : '';
  const badge = `${typeTag}${zoneTag}${limitTag}${kwTag}${timingTag}`;

  const synthesizedParts: string[] = [];
  const trig = formatTriggerSummary(ab);
  if (trig) {
    synthesizedParts.push(
      hasSplitEndOfBattle ? `${trig} (after damage check):` : `${trig}:`,
    );
  }
  const costStr = formatCostSummary(ab.costs);
  if (costStr) synthesizedParts.push(costStr);
  const effStr = formatEffectSummary(ab.effects);
  if (effStr) synthesizedParts.push(effStr);
  const synthesized = `${badge}: ${synthesizedParts.join(' ') || ab.id}`;

  // Delayed end-of-battle halves (e.g. Philya ab-2) share one verbatim sentence with their
  // WHEN_BOOSTS trigger, so return the synthesized end-of-battle clause instead of repeating
  // the full +5000 boost sentence after damage check.
  if (hasSplitEndOfBattle) {
    return {
      badge,
      text: synthesized,
      shortSummary: synthesized.length > 140 ? `${synthesized.slice(0, 137)}...` : synthesized,
    };
  }

  if (def && def.verbatimText.trim().length > 0) {
    const clauses = extractAbilityClauses(def.verbatimText);
    const sameTypeClauses = clauses.filter((c) => c.type === ab.type);
    if (sameTypeClauses.length === 1) {
      const exact = sameTypeClauses[0]!.text;
      return {
        badge,
        text: exact,
        shortSummary: exact.length > 140 ? `${exact.slice(0, 137)}...` : exact,
      };
    }
    if (sameTypeClauses.length > 1) {
      const sameTypeAbilities = def.abilities.filter((a) => a.type === ab.type);
      const abPosIdx = sameTypeAbilities.findIndex((a) => a.id === ab.id);
      let best = sameTypeClauses[0]!;
      let bestScore = -999;
      sameTypeClauses.forEach((cl, idx) => {
        const s = scoreClauseForAbility(cl, ab) + (idx === abPosIdx ? 3 : 0);
        if (s > bestScore) {
          bestScore = s;
          best = cl;
        }
      });
      return {
        badge,
        text: best.text,
        shortSummary: best.text.length > 140 ? `${best.text.slice(0, 137)}...` : best.text,
      };
    }
  }

  return {
    badge,
    text: synthesized,
    shortSummary: synthesized.length > 140 ? `${synthesized.slice(0, 137)}...` : synthesized,
  };
}
