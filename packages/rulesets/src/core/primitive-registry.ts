import type {
  Ability,
  Condition,
  Cost,
  EffectPrimitive,
  TargetSelector,
  TriggerSpec,
} from '@vanguard/schema';

export interface PrimitiveDocEntry {
  id: string;
  category: 'effect' | 'cost' | 'condition' | 'trigger';
  ruleId: string;
  signature: string;
  description: string;
}

/**
 * Authoritative closed-vocabulary registry.
 * Compiler prompts are generated dynamically from this list so LLM compilers
 * only ever see supported primitives.
 */
export const PRIMITIVE_REGISTRY: PrimitiveDocEntry[] = [
  // Triggers
  { id: 'WHEN_PLACED', category: 'trigger', ruleId: '7.17', signature: '{ event: "WHEN_PLACED", fromZone?, onSelfOnly? }', description: 'When this unit is placed on VC/RC/GC.' },
  { id: 'WHEN_RODE_UPON', category: 'trigger', ruleId: '6.3.5', signature: '{ event: "WHEN_RODE_UPON" }', description: 'When another unit rides on this vanguard.' },
  { id: 'WHEN_ATTACKS', category: 'trigger', ruleId: '10.4.1.5.3', signature: '{ event: "WHEN_ATTACKS", attackTargetKind? }', description: 'When this unit attacks.' },
  { id: 'WHEN_ATTACKED', category: 'trigger', ruleId: '10.4.1.9.4', signature: '{ event: "WHEN_ATTACKED" }', description: 'When this unit is attacked.' },
  { id: 'WHEN_BOOSTS', category: 'trigger', ruleId: '10.4.1.12.2', signature: '{ event: "WHEN_BOOSTS" }', description: 'When this unit boosts.' },
  { id: 'WHEN_BOOSTED', category: 'trigger', ruleId: '10.4.1.12.2', signature: '{ event: "WHEN_BOOSTED" }', description: 'When this unit is boosted.' },
  { id: 'WHEN_INTERCEPTS', category: 'trigger', ruleId: '10.5.1.2.4.1', signature: '{ event: "WHEN_INTERCEPTS" }', description: 'When this unit intercepts.' },
  { id: 'WHEN_ATTACK_HITS', category: 'trigger', ruleId: '10.7.1.6', signature: '{ event: "WHEN_ATTACK_HITS", attackTargetKind? }', description: 'When this unit\'s attack hits.' },
  { id: 'WHEN_ATTACK_DID_NOT_HIT', category: 'trigger', ruleId: '10.7.1.7', signature: '{ event: "WHEN_ATTACK_DID_NOT_HIT", attackTargetKind? }', description: 'When this unit\'s attack does not hit.' },
  { id: 'WHEN_END_OF_BATTLE', category: 'trigger', ruleId: '10.8', signature: '{ event: "WHEN_END_OF_BATTLE", onSelfOnly? }', description: 'At the end of the battle that this unit attacked or boosted.' },
  { id: 'CARD_MOVED', category: 'trigger', ruleId: '4.1.8', signature: '{ event: "CARD_MOVED", fromZone?, toZone?, controller? }', description: 'When a card moves between zones.' },
  { id: 'PHASE_START', category: 'trigger', ruleId: '9.1', signature: '{ event: "PHASE_START", phase, step?, whoseTurn? }', description: 'At the beginning of a phase or step.' },
  { id: 'PHASE_END', category: 'trigger', ruleId: '9.11.8', signature: '{ event: "PHASE_END", phase: "end", whoseTurn? }', description: 'At the end of turn / end phase.' },
  { id: 'DRIVE_TRIGGER_REVEALED', category: 'trigger', ruleId: '7.16', signature: '{ event: "DRIVE_TRIGGER_REVEALED", triggerType? }', description: 'When revealed by a drive check.' },
  { id: 'WHEN_DELETED', category: 'trigger', ruleId: '7.32', signature: '{ event: "WHEN_DELETED" }', description: 'When a vanguard is deleted.' },
  { id: 'WHEN_LOCKED', category: 'trigger', ruleId: '7.30', signature: '{ event: "WHEN_LOCKED" }', description: 'When a unit is locked.' },
  { id: 'WHEN_TURNED_FACE_UP', category: 'trigger', ruleId: '7.3', signature: '{ event: "WHEN_TURNED_FACE_UP" }', description: 'When a card is turned face up.' },
  { id: 'WHEN_LEGIONS', category: 'trigger', ruleId: '6.4.2.1', signature: '{ event: "WHEN_LEGIONS" }', description: 'When a unit performs Legion.' },
  { id: 'WHEN_OVERDRESSED', category: 'trigger', ruleId: '6.7', signature: '{ event: "WHEN_OVERDRESSED" }', description: 'When a unit is placed via overDress.' },
  { id: 'WHEN_SUNG', category: 'trigger', ruleId: '17.6.2', signature: '{ event: "WHEN_SUNG" }', description: 'When a Song order is sung.' },
  { id: 'WHEN_OPERATED', category: 'trigger', ruleId: '17.11.2', signature: '{ event: "WHEN_OPERATED" }', description: 'When a Product order is operated.' },
  { id: 'WHEN_DOMINATED', category: 'trigger', ruleId: '7.39', signature: '{ event: "WHEN_DOMINATED" }', description: 'When a unit is dominated.' },
  { id: 'WHEN_STRIDE', category: 'trigger', ruleId: '6.5', signature: '{ event: "WHEN_STRIDE", controller?, onSelfOnly? }', description: 'When your G unit Strides onto VC (fires on heart cards too).' },
  { id: 'WHEN_SHUFFLED', category: 'trigger', ruleId: '7.5', signature: '{ event: "WHEN_SHUFFLED" }', description: 'When a deck is shuffled.' },
  { id: 'WHEN_DRAWS', category: 'trigger', ruleId: '7.6.4', signature: '{ event: "WHEN_DRAWS" }', description: 'When a card is drawn.' },
  { id: 'WHEN_DISCARDED', category: 'trigger', ruleId: '7.9', signature: '{ event: "WHEN_DISCARDED" }', description: 'When a card is discarded.' },
  { id: 'WHEN_DAMAGE_TRIGGER_REVEALED', category: 'trigger', ruleId: '13.6.4', signature: '{ event: "WHEN_DAMAGE_TRIGGER_REVEALED", triggerType? }', description: 'When a trigger is revealed by a damage check.' },
  { id: 'WHEN_GAUGE_PUT', category: 'trigger', ruleId: '7.40', signature: '{ event: "WHEN_GAUGE_PUT" }', description: 'When a card is put into gauge.' },
  { id: 'WHEN_ALCHEMIX', category: 'trigger', ruleId: '6.10.5', signature: '{ event: "WHEN_ALCHEMIX" }', description: 'When Alchemix is performed.' },
  { id: 'WHEN_HARMONY', category: 'trigger', ruleId: '14.36', signature: '{ event: "WHEN_HARMONY" }', description: 'When a unit enters Harmony state.' },
  { id: 'WHEN_TIME_LEAP', category: 'trigger', ruleId: '7.33', signature: '{ event: "WHEN_TIME_LEAP" }', description: 'When a unit performs Time Leap.' },

  // Conditions
  { id: 'countInZone', category: 'condition', ruleId: '4.1.4', signature: '{ check: "countInZone", owner, zone, min?, max?, filter? }', description: 'Checks card count in a zone matching filter.' },
  { id: 'vanguardCondition', category: 'condition', ruleId: '6.3', signature: '{ check: "vanguardCondition", owner, gradeMin?, nameContains?, isStriding?, isLegion? }', description: 'Checks vanguard grade, name, or state.' },
  { id: 'damageCount', category: 'condition', ruleId: '14.7', signature: '{ check: "damageCount", owner, min?, max?, comparedToOpponent? }', description: 'Checks cards in damage zone.' },
  { id: 'handCount', category: 'condition', ruleId: '14.17', signature: '{ check: "handCount", owner, min?, max? }', description: 'Checks cards in hand.' },
  { id: 'faceUpGUnitsCount', category: 'condition', ruleId: '14.14', signature: '{ check: "faceUpGUnitsCount", owner, min }', description: 'Checks number of face-up G units on VC + G zone.' },
  { id: 'isOwnTurn', category: 'condition', ruleId: '9.1.1', signature: '{ check: "isOwnTurn" }', description: 'During your turn.' },
  { id: 'isAttackingUnit', category: 'condition', ruleId: '10.4.1', signature: '{ check: "isAttackingUnit" }', description: 'While this unit is attacking.' },
  { id: 'isBoosted', category: 'condition', ruleId: '10.4.1.12', signature: '{ check: "isBoosted" }', description: 'While this unit is boosted.' },
  { id: 'personaRodeThisTurn', category: 'condition', ruleId: '6.3.8', signature: '{ check: "personaRodeThisTurn" }', description: 'If you persona rode this turn.' },
  { id: 'soulHasCardName', category: 'condition', ruleId: '4.10', signature: '{ check: "soulHasCardName", nameContains?, sameAsSelf? }', description: 'If soul contains a matching card.' },
  { id: 'energyAtLeast', category: 'condition', ruleId: '3.1.3', signature: '{ check: "energyAtLeast", amount }', description: 'If energy is at least amount.' },
  { id: 'battleNumber', category: 'condition', ruleId: '14.37', signature: '{ check: "battleNumber", min?, exact? }', description: 'Wave / battle count check.' },
  { id: 'calledCountThisTurn', category: 'condition', ruleId: '14.21', signature: '{ check: "calledCountThisTurn", min }', description: 'Unite / calls this turn.' },
  { id: 'putIntoSoulThisTurn', category: 'condition', ruleId: '14.32', signature: '{ check: "putIntoSoulThisTurn", nonRideOnly? }', description: 'Darkness / put into soul this turn.' },
  { id: 'soulCount', category: 'condition', ruleId: '4.10', signature: '{ check: "soulCount", owner, min?, max? }', description: 'Checks soul card count (e.g. Powerful = max 0).' },
  { id: 'worldIs', category: 'condition', ruleId: '7.43', signature: '{ check: "worldIs", owner, world }', description: 'Checks world name (Dark Night / Abyssal Dark Night / Stray Garden).' },
  { id: 'inSpecialState', category: 'condition', ruleId: '5.2.2', signature: '{ check: "inSpecialState", stateName }', description: 'Checks unit special state.' },
  { id: 'bindAllOddGrades', category: 'condition', ruleId: '14.43.2.1', signature: '{ check: "bindAllOddGrades", owner }', description: 'White Wings condition.' },
  { id: 'bindAllEvenGrades', category: 'condition', ruleId: '14.43.2.2', signature: '{ check: "bindAllEvenGrades", owner }', description: 'Black Wings condition.' },
  { id: 'differentNamesCount', category: 'condition', ruleId: '18.3', signature: '{ check: "differentNamesCount", owner, zone, min }', description: 'Checks distinct card names in a zone.' },
  { id: 'hasCrestName', category: 'condition', ruleId: '15.7', signature: '{ check: "hasCrestName", owner, nameContains }', description: 'Checks crest zone for matching crest.' },
  { id: 'gaugeCount', category: 'condition', ruleId: '4.15', signature: '{ check: "gaugeCount", owner, min }', description: 'Checks gauge card count.' },
  { id: 'dominatedAttackedThisTurn', category: 'condition', ruleId: '7.46', signature: '{ check: "dominatedAttackedThisTurn", owner }', description: 'True if a unit dominated by player attacked this turn.' },
  { id: 'isGoingSecond', category: 'condition', ruleId: '8.2.1.6', signature: '{ check: "isGoingSecond" }', description: 'True if the card controller is the player who went second.' },
  { id: 'rodeFromName', category: 'condition', ruleId: '6.3.5', signature: '{ check: "rodeFromName", nameContains }', description: 'True if the previous vanguard rode upon matches nameContains.' },
  { id: 'calledFromSoulThisTurn', category: 'condition', ruleId: '6.2.2.2', signature: '{ check: "calledFromSoulThisTurn", owner, min?, max?, duringBattlePhaseOnly? }', description: 'Checks number of units called from soul this turn (optionally only during battle phase).' },
  { id: 'putIntoSoulDuringEndPhase', category: 'condition', ruleId: '9.11', signature: '{ check: "putIntoSoulDuringEndPhase", owner, min?, max? }', description: 'Checks cards put into soul during the end phase.' },
  { id: 'playedOrderThisTurn', category: 'condition', ruleId: '11.8', signature: '{ check: "playedOrderThisTurn", owner, min? }', description: 'True if player played at least min order(s) this turn.' },
  { id: 'playedFromZone', category: 'condition', ruleId: '11.8', signature: '{ check: "playedFromZone", zone }', description: 'True if this order/ability was played from the specified zone.' },
  { id: 'vanguardHasOnlyClan', category: 'condition', ruleId: '2.3', signature: '{ check: "vanguardHasOnlyClan", owner, clan }', description: 'True if player\'s vanguard has only the specified clan.' },
  { id: 'didNotRideThisTurn', category: 'condition', ruleId: '6.3', signature: '{ check: "didNotRideThisTurn", owner }', description: 'True if player did not normal ride this turn.' },
  { id: 'anyOf', category: 'condition', ruleId: '11.3', signature: '{ check: "anyOf", conditions }', description: 'True if at least one sub-condition holds.' },
  { id: 'allOf', category: 'condition', ruleId: '11.3', signature: '{ check: "allOf", conditions }', description: 'True if all sub-conditions hold.' },

  // Costs
  { id: 'counterBlast', category: 'cost', ruleId: '7.24', signature: '{ do: "counterBlast", amount, filter? }', description: 'Turn face-up damage cards face down.' },
  { id: 'soulBlast', category: 'cost', ruleId: '7.25', signature: '{ do: "soulBlast", amount, filter? }', description: 'Put cards from soul into drop.' },
  { id: 'energyBlast', category: 'cost', ruleId: '7.49', signature: '{ do: "energyBlast", amount }', description: 'Pay energy.' },
  { id: 'discard', category: 'cost', ruleId: '7.9', signature: '{ do: "discard", amount, filter? }', description: 'Discard cards from hand.' },
  { id: 'retire', category: 'cost', ruleId: '7.18', signature: '{ do: "retire", amount, filter? }', description: 'Retire own rear-guards.' },
  { id: 'putIntoSoul', category: 'cost', ruleId: '11.7', signature: '{ do: "putIntoSoul", zone, amount, filter? }', description: 'Move cards from field/hand/drop into soul.' },
  { id: 'bindFromZone', category: 'cost', ruleId: '7.29', signature: '{ do: "bindFromZone", zone, amount, faceDown?, filter? }', description: 'Bind cards as cost.' },
  { id: 'restUnit', category: 'cost', ruleId: '7.2', signature: '{ do: "restUnit", target: "self" | "allyRG" }', description: 'Rest self or ally rear-guard.' },
  { id: 'gFlipFaceUp', category: 'cost', ruleId: '4.14.4', signature: '{ do: "gFlipFaceUp", amount, sameNameOnly? }', description: 'Flip face-down G units face up.' },
  { id: 'returnFromDropToDeck', category: 'cost', ruleId: '14.11.2.1', signature: '{ do: "returnFromDropToDeck", amount, position, filter? }', description: 'Return cards from drop to deck.' },
  { id: 'returnRideDeckCards', category: 'cost', ruleId: '4.18', signature: '{ do: "returnRideDeckCards", amount, fromZones, facing }', description: 'Return cards that originated in the ride deck from soul/drop to ride deck (face up/down).' },
  { id: 'either', category: 'cost', ruleId: '11.7', signature: '{ do: "either", options }', description: 'Pay any one of the listed alternative costs.' },

  // Effects
  { id: 'draw', category: 'effect', ruleId: '7.6.4', signature: '{ do: "draw", player, amount }', description: 'Draw cards from deck.' },
  { id: 'discard', category: 'effect', ruleId: '7.9', signature: '{ do: "discard", player, amount, filter? }', description: 'Discard cards from hand.' },
  { id: 'soulCharge', category: 'effect', ruleId: '7.27', signature: '{ do: "soulCharge", player, amount }', description: 'Put top N cards of deck into soul.' },
  { id: 'counterCharge', category: 'effect', ruleId: '7.26', signature: '{ do: "counterCharge", player, amount }', description: 'Turn face-down damage face up.' },
  { id: 'energyCharge', category: 'effect', ruleId: '7.48', signature: '{ do: "energyCharge", player, amount }', description: 'Increase energy.' },
  { id: 'powerBoost', category: 'effect', ruleId: '11.3.1.2', signature: '{ do: "powerBoost", target, amount, duration, scaleByZone? }', description: 'Modify Power for duration (optionally scaled by zone count).' },
  { id: 'criticalMod', category: 'effect', ruleId: '2.7', signature: '{ do: "criticalMod", target, amount, duration }', description: 'Modify Critical for duration.' },
  { id: 'driveMod', category: 'effect', ruleId: '2.17', signature: '{ do: "driveMod", target, amount, duration }', description: 'Modify Drive for duration.' },
  { id: 'shieldMod', category: 'effect', ruleId: '2.6', signature: '{ do: "shieldMod", target, amount, duration }', description: 'Modify Shield for duration.' },
  { id: 'stand', category: 'effect', ruleId: '7.2', signature: '{ do: "stand", target }', description: 'Stand target unit(s).' },
  { id: 'rest', category: 'effect', ruleId: '7.2', signature: '{ do: "rest", target }', description: 'Rest target unit(s).' },
  { id: 'retire', category: 'effect', ruleId: '7.18', signature: '{ do: "retire", target }', description: 'Retire target unit(s) to owner drop.' },
  { id: 'bind', category: 'effect', ruleId: '7.29', signature: '{ do: "bind", target, faceDown? }', description: 'Bind target cards.' },
  { id: 'lock', category: 'effect', ruleId: '7.30', signature: '{ do: "lock", target }', description: 'Lock target rear-guard(s).' },
  { id: 'unlock', category: 'effect', ruleId: '7.31', signature: '{ do: "unlock", target }', description: 'Unlock target locked card(s).' },
  { id: 'deleteVanguard', category: 'effect', ruleId: '7.32', signature: '{ do: "deleteVanguard", owner }', description: 'Delete vanguard.' },
  { id: 'superiorCall', category: 'effect', ruleId: '6.2.2.2', signature: '{ do: "superiorCall", fromZone, owner, amount, upTo?, filter?, orientation, openCircleOnly? }', description: 'Superior call matching units to RC.' },
  { id: 'superiorRide', category: 'effect', ruleId: '6.3.2.2', signature: '{ do: "superiorRide", fromZone, filter?, orientation }', description: 'Superior ride matching unit to VC.' },
  { id: 'search', category: 'effect', ruleId: '7.11', signature: '{ do: "search", fromZone, toZone, amount, upTo?, filter?, shuffleAfter, reveal }', description: 'Search zone for matching cards and move.' },
  { id: 'lookTopDeck', category: 'effect', ruleId: '7.7', signature: '{ do: "lookTopDeck", amount, pickUpTo, toZone, restToZone, splitPickedToZone?, filter? }', description: 'Look at top N cards of deck, take matching, optionally keep 1 in toZone and send other picked cards to splitPickedToZone, and place rest.' },
  { id: 'moveToZone', category: 'effect', ruleId: '7.4', signature: '{ do: "moveToZone", target, toZone }', description: 'Move target card(s) to another zone.' },
  { id: 'heal', category: 'effect', ruleId: '7.20', signature: '{ do: "heal", player, amount }', description: 'Heal cards from damage zone.' },
  { id: 'dealDamage', category: 'effect', ruleId: '7.35', signature: '{ do: "dealDamage", targetPlayer, amount }', description: 'Deal skill damage to vanguard.' },
  { id: 'getImaginaryGift', category: 'effect', ruleId: '16.3', signature: '{ do: "getImaginaryGift", player, clanType, giftType? }', description: 'Acquire an Imaginary Gift (Force/Accel/Protect).' },
  { id: 'createToken', category: 'effect', ruleId: '15.4', signature: '{ do: "createToken", player, tokenName, amount, openCircleOnly? }', description: 'Create token unit(s) on RC.' },
  { id: 'cannotBeHit', category: 'effect', ruleId: '15.3.3', signature: '{ do: "cannotBeHit", target, duration }', description: 'Target unit cannot be hit (Sentinel / PG).' },
  { id: 'grantRestriction', category: 'effect', ruleId: '1.3.3', signature: '{ do: "grantRestriction", target, restriction, duration }', description: 'Apply attack/guard/choose/stand restriction.' },
  { id: 'legionWithMate', category: 'effect', ruleId: '6.4', signature: '{ do: "legionWithMate", mateName }', description: 'Search deck for Legion Mate and Legion.' },
  { id: 'setPower', category: 'effect', ruleId: '11.11.1.9', signature: '{ do: "setPower", target, value, duration }', description: 'Layer 9: Set Power to exact value.' },
  { id: 'setCritical', category: 'effect', ruleId: '11.11.1.9', signature: '{ do: "setCritical", target, value, duration }', description: 'Layer 9: Set Critical to exact value.' },
  { id: 'setDrive', category: 'effect', ruleId: '11.11.1.9', signature: '{ do: "setDrive", target, value, duration }', description: 'Layer 9: Set Drive to exact value.' },
  { id: 'setShield', category: 'effect', ruleId: '11.11.1.9', signature: '{ do: "setShield", target, value, duration }', description: 'Layer 9: Set Shield to exact value.' },
  { id: 'gradeMod', category: 'effect', ruleId: '2.4', signature: '{ do: "gradeMod", target, amount, setValue?, duration }', description: 'Modify or set Grade.' },
  { id: 'shuffleDeck', category: 'effect', ruleId: '7.5', signature: '{ do: "shuffleDeck", player }', description: 'Shuffle deck.' },
  { id: 'discardTopDeck', category: 'effect', ruleId: '7.9', signature: '{ do: "discardTopDeck", player, amount }', description: 'Mill top N cards of deck to drop.' },
  { id: 'turnFaceUp', category: 'effect', ruleId: '7.3', signature: '{ do: "turnFaceUp", target }', description: 'Turn card(s) face up.' },
  { id: 'turnFaceDown', category: 'effect', ruleId: '7.3', signature: '{ do: "turnFaceDown", target }', description: 'Turn card(s) face down.' },
  { id: 'rescue', category: 'effect', ruleId: '14.19', signature: '{ do: "rescue", player, amount }', description: 'Heal N damage then deal N damage.' },
  { id: 'getCrest', category: 'effect', ruleId: '7.14.6', signature: '{ do: "getCrest", player, crestName }', description: 'Gain a Crest pseudo-card.' },
  { id: 'putRecordMarker', category: 'effect', ruleId: '7.4.2', signature: '{ do: "putRecordMarker", player, markerName, powerBonus?, ownTurnOnly? }', description: 'Place a record marker (Dragontree/Cradle/Infinity Eyes).' },
  { id: 'changeWorld', category: 'effect', ruleId: '7.43', signature: '{ do: "changeWorld", player, world }', description: 'Set player world (Dark Night / Abyssal Dark Night / Stray Garden).' },
  { id: 'setSpecialState', category: 'effect', ruleId: '5.2.2', signature: '{ do: "setSpecialState", target, stateName }', description: 'Put unit into a named special state.' },
  { id: 'putAsGauge', category: 'effect', ruleId: '7.40', signature: '{ do: "putAsGauge", player, amount, gaugeName? }', description: 'Put top deck cards as gauge.' },
  { id: 'payGauge', category: 'effect', ruleId: '17.16.5.4', signature: '{ do: "payGauge", player, amount }', description: 'Discard cards from gauge zone.' },
  { id: 'imprison', category: 'effect', ruleId: '17.5', signature: '{ do: "imprison", target }', description: 'Imprison target into Prison order zone.' },
  { id: 'timeLeap', category: 'effect', ruleId: '7.33', signature: '{ do: "timeLeap", target }', description: 'Bind target, call Grade+1 from deck, return at end of turn.' },
  { id: 'extraTurn', category: 'effect', ruleId: '18.2', signature: '{ do: "extraTurn", player }', description: 'Grant an extra turn (LIFO queue).' },
  { id: 'endTurnNow', category: 'effect', ruleId: '18.4', signature: '{ do: "endTurnNow" }', description: 'End current turn immediately.' },
  { id: 'winGame', category: 'effect', ruleId: '1.2.5', signature: '{ do: "winGame", player }', description: 'Win game by card effect.' },
  { id: 'loseGame', category: 'effect', ruleId: '1.2.5', signature: '{ do: "loseGame", player }', description: 'Lose game by card effect.' },
  { id: 'addName', category: 'effect', ruleId: '2.1.2', signature: '{ do: "addName", target, name, duration }', description: 'Also regard card as having specified name.' },
  { id: 'loseAbilities', category: 'effect', ruleId: '7.14.2', signature: '{ do: "loseAbilities", target, duration }', description: 'Suppress target abilities.' },
  { id: 'activatePersonaRide', category: 'effect', ruleId: '7.15.1.4', signature: '{ do: "activatePersonaRide", player }', description: 'Activate Persona Ride (+1 draw & front row +10000).' },
  { id: 'retryUnit', category: 'effect', ruleId: '17.15.2', signature: '{ do: "retryUnit", target }', description: 'Retry a unit (Stand & +5000).' },
  { id: 'putOrderToZone', category: 'effect', ruleId: '11.8.3.3', signature: '{ do: "putOrderToZone", fromZone, filter? }', description: 'Put matching Order into Order Zone.' },
  { id: 'dominate', category: 'effect', ruleId: '7.46', signature: '{ do: "dominate", target, powerBonus?, attackTarget?, retireAfterBattle?, afterBattleDominateVanguard?, startAttack? }', description: 'Dominate target opponent unit and optionally initiate its dominated attack.' },
  { id: 'grantSkill', category: 'effect', ruleId: '11.11.1.5', signature: '{ do: "grantSkill", target, skillIcon, duration }', description: 'Grant a skill icon (e.g. boost, intercept) until end of duration.' },
  { id: 'conditional', category: 'effect', ruleId: '11.3', signature: '{ do: "conditional", condition, thenEffects, elseEffects? }', description: 'Run thenEffects only if condition holds mid-resolution (else elseEffects).' },
  { id: 'reduceNextCBCost', category: 'effect', ruleId: '11.7', signature: '{ do: "reduceNextCBCost", target, amount, duration }', description: 'Reduce the next Counter-Blast cost of target unit/heart by amount.' },
  { id: 'chooseOneOf', category: 'effect', ruleId: '11.3', signature: '{ do: "chooseOneOf", options }', description: 'Choose one of the listed effect branches to perform.' },
  { id: 'replaceStrideCost', category: 'effect', ruleId: '14.12.3.1', signature: '{ do: "replaceStrideCost", counterChargeUpTo }', description: 'Used on [CONT](hand/drop): lets you pay a generic Stride discard cost by removing this card and Counter-Charging up to N.' },
  { id: 'restrictRideAndPersonaRide', category: 'effect', ruleId: '7.15', signature: '{ do: "restrictRideAndPersonaRide", player }', description: 'Prevents the player from riding or persona riding until end of turn.' },
];

export function buildCompilerPromptPrimitives(): string {
  const lines: string[] = [
    'CLOSED VOCABULARY PRIMITIVE REGISTRY (you MUST ONLY use these exact primitives; if a card requires anything outside this list, emit a needsPrimitive entry and stop):',
    'IMPORTANT ENGINE CAPABILITIES (do NOT emit needsPrimitive for these):',
    '- Orders playable from drop or soul: set type="order" and activeZones=["hand","drop"] or ["hand","soul"] (use playedFromZone condition for bonus "if played from soul/drop" effects). NEVER emit needsPrimitive "playFromDrop" or "playFromSoul".',
    '- Returning ride-deck cards from soul/drop to ride deck face up: use cost "returnRideDeckCards".',
    '- Alternative costs ("CB1 or EB3"): use cost "either".',
    '- Generic Stride discard cost replacement from hand/drop (e.g. Primordial Heartblaze): use type="cont", activeZones=["hand","drop"], effects=[{ do: "replaceStrideCost", counterChargeUpTo: 1 }].',
    '- Look top N, pick up to 2, keep 1 in hand and rest to soul: use "lookTopDeck" with pickUpTo=2, toZone="hand", splitPickedToZone="soul", restToZone="shuffle".',
    '',
  ];
  for (const cat of ['trigger', 'condition', 'cost', 'effect'] as const) {
    lines.push(`## ${cat.toUpperCase()}S`);
    for (const p of PRIMITIVE_REGISTRY.filter((x) => x.category === cat)) {
      lines.push(`- ${p.id} [CR ${p.ruleId}]: ${p.signature} — ${p.description}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function describeTarget(target: TargetSelector): string {
  if (target.kind === 'ref') {
    switch (target.ref) {
      case 'self':
        return 'this unit';
      case 'triggerCard':
        return 'the triggering card';
      case 'attackingUnit':
        return 'the attacking unit';
      case 'attackedUnit':
        return 'the unit being attacked';
      case 'boostingUnit':
        return 'the boosting unit';
      case 'boostedUnit':
        return 'the boosted unit';
      case 'heartCard':
        return 'your heart card';
      case 'vanguard':
        return 'your vanguard';
      case 'chosenTargets':
        return 'the chosen targets';
    }
  }
  const owner = target.owner === 'self' ? 'your' : target.owner === 'opponent' ? "your opponent's" : 'any';
  const f = target.filter;
  const parts: string[] = [];
  if (f?.gradeMax !== undefined) parts.push(`grade ${f.gradeMax} or less`);
  if (f?.gradeMin !== undefined) parts.push(`grade ${f.gradeMin} or greater`);
  if (f?.gradeExact !== undefined) parts.push(`grade ${f.gradeExact}`);
  if (f?.nameContains) parts.push(`with "${f.nameContains}" in its card name`);
  if (f?.row) parts.push(`${f.row}-row`);
  const desc = parts.length > 0 ? `${parts.join(' ')} ` : '';
  if (target.kind === 'all') {
    return `all of ${owner} ${desc}units in ${target.zone}`;
  }
  return `${target.upTo ? 'up to ' : ''}${target.max} of ${owner} ${desc}cards in ${target.zone}`;
}

function describeTrigger(trigger: TriggerSpec): string {
  switch (trigger.event) {
    case 'WHEN_PLACED':
      return trigger.fromZone ? `When this unit is placed from ${trigger.fromZone}` : 'When this unit is placed';
    case 'WHEN_RODE_UPON':
      return 'When rode upon';
    case 'WHEN_ATTACKS':
      return trigger.attackTargetKind === 'vanguard'
        ? 'When this unit attacks a vanguard'
        : 'When this unit attacks';
    case 'WHEN_ATTACKED':
      return 'When this unit is attacked';
    case 'WHEN_BOOSTS':
      return 'When this unit boosts';
    case 'WHEN_BOOSTED':
      return 'When this unit is boosted';
    case 'WHEN_INTERCEPTS':
      return 'When this unit intercepts';
    case 'WHEN_ATTACK_HITS':
      return trigger.attackTargetKind === 'vanguard'
        ? "When this unit's attack hits a vanguard"
        : "When this unit's attack hits";
    case 'WHEN_ATTACK_DID_NOT_HIT':
      return "When this unit's attack does not hit";
    case 'WHEN_END_OF_BATTLE':
      return 'At the end of the battle';
    case 'CARD_MOVED':
      return trigger.isRideDeckDiscard
        ? 'When discarded from hand to ride from ride deck'
        : `When a ${trigger.controller ?? 'any'} card moves${trigger.fromZone ? ` from ${trigger.fromZone}` : ''}${trigger.toZone ? ` to ${trigger.toZone}` : ''}`;
    case 'PHASE_START':
      return `At the beginning of ${trigger.whoseTurn === 'opponent' ? "opponent's " : ''}${trigger.step ?? trigger.phase} phase/step`;
    case 'PHASE_END':
      return `At the end of ${trigger.whoseTurn === 'opponent' ? "opponent's " : ''}turn`;
    case 'DRIVE_TRIGGER_REVEALED':
      return `When revealed by a drive check${trigger.triggerType ? ` (${trigger.triggerType})` : ''}`;
    default:
      return `On ${trigger.event}`;
  }
}

function describeCondition(c: Condition): string {
  switch (c.check) {
    case 'countInZone':
      return `if ${c.owner}'s ${c.zone} has ${c.min !== undefined ? `${c.min} or more` : `${c.max} or less`} matching cards`;
    case 'vanguardCondition':
      return `if ${c.owner}'s vanguard${c.gradeMin !== undefined ? ` is grade ${c.gradeMin}+` : ''}${c.nameContains ? ` has "${c.nameContains}" in name` : ''}`;
    case 'damageCount':
      return `if ${c.owner}'s damage zone has ${c.min ?? 0}+ cards`;
    case 'handCount':
      return `if ${c.owner}'s hand has ${c.min !== undefined ? `${c.min}+` : `<= ${c.max}`} cards`;
    case 'faceUpGUnitsCount':
      return `if ${c.owner} has ${c.min}+ face-up G units`;
    case 'isOwnTurn':
      return 'during your turn';
    case 'isOpponentTurn':
      return "during your opponent's turn";
    case 'isAttackingUnit':
      return 'while this unit is attacking';
    case 'isAttackedUnit':
      return 'while this unit is being attacked';
    case 'isBoosted':
      return 'while this unit is boosted';
    case 'personaRodeThisTurn':
      return 'if you persona rode this turn';
    case 'legionedThisTurn':
      return 'if this unit legioned this turn';
    case 'soulHasCardName':
      return c.sameAsSelf
        ? 'if soul has a card with the same name as this unit'
        : `if soul has "${c.nameContains ?? ''}"`;
    case 'energyAtLeast':
      return `if your energy is ${c.amount} or more`;
    case 'battleNumber':
      return `during battle #${c.exact ?? c.min}`;
    case 'calledCountThisTurn':
      return `if ${c.min}+ units were called this turn`;
    case 'putIntoSoulThisTurn':
      return 'if a card was put into soul this turn';
    case 'opponentNoStandInColumn':
      return "if opponent has no standing units in this unit's column";
    case 'soulCount':
      return `if ${c.owner}'s soul has ${c.min !== undefined ? `${c.min}+` : `${c.max} or less`} cards`;
    case 'worldIs':
      return `if ${c.owner}'s world is "${c.world}"`;
    case 'inSpecialState':
      return `if this unit is in "${c.stateName}" state`;
    case 'bindAllOddGrades':
      return `if all face-up cards in ${c.owner}'s bind zone have odd grades (White Wings)`;
    case 'bindAllEvenGrades':
      return `if all face-up cards in ${c.owner}'s bind zone have even grades (Black Wings)`;
    case 'differentNamesCount':
      return `if ${c.owner}'s ${c.zone} has ${c.min}+ cards with different names`;
    case 'hasCrestName':
      return `if ${c.owner} has crest "${c.nameContains}"`;
    case 'gaugeCount':
      return `if ${c.owner} has ${c.min}+ gauges`;
    case 'dominatedAttackedThisTurn':
      return `if a unit dominated by ${c.owner} attacked this turn`;
    case 'isGoingSecond':
      return 'if you went second';
    case 'rodeFromName':
      return `if you rode from a unit with "${c.nameContains}" in its card name`;
    case 'selfInZone':
      return `if this card is in ${c.zone}`;
    case 'calledFromSoulThisTurn':
      return `if ${c.owner}'s units called from soul${c.duringBattlePhaseOnly ? ' during battle phase' : ''} is ${c.min !== undefined ? `${c.min}+` : `${c.max ?? 0} or less`}`;
    case 'putIntoSoulDuringEndPhase':
      return `if ${c.owner} put ${c.min ?? 0}+ card(s) into soul during end phase`;
    case 'playedOrderThisTurn':
      return `if ${c.owner} played ${c.min ?? 1}+ order(s) this turn`;
    case 'playedFromZone':
      return `if this card was played from ${c.zone}`;
    case 'vanguardHasOnlyClan':
      return `if ${c.owner}'s vanguard only has clan "${c.clan}"`;
    case 'didNotRideThisTurn':
      return `if ${c.owner} did not ride this turn`;
    case 'anyOf':
      return c.conditions.map(describeCondition).join(' or ');
    case 'allOf':
      return c.conditions.map(describeCondition).join(' and ');
  }
}

function describeCost(cost: Cost): string {
  switch (cost.do) {
    case 'counterBlast':
      return `Counter-Blast ${cost.amount}`;
    case 'soulBlast':
      return `Soul-Blast ${cost.upTo ? 'up to ' : ''}${cost.amount}`;
    case 'energyBlast':
      return `Energy-Blast ${cost.amount}`;
    case 'discard':
      return `discard ${cost.amount} card(s) from hand`;
    case 'discardGradeSum':
      return `discard card(s) with total grade ${cost.minSum}+`;
    case 'retire':
      return `retire ${cost.amount} rear-guard(s)`;
    case 'putIntoSoul':
      return cost.selfOnly ? 'put this unit into soul' : `put ${cost.amount} card(s) from ${cost.zone} into soul`;
    case 'bindFromZone':
      return `bind ${cost.amount} card(s) from ${cost.zone}`;
    case 'restUnit':
      return `rest ${cost.target === 'self' ? 'this unit' : 'an ally rear-guard'}`;
    case 'gFlipFaceUp':
      return `turn ${cost.amount} face-down card(s) in G zone face up`;
    case 'returnFromDropToDeck':
      return `return ${cost.amount} card(s) from drop to ${cost.position} of deck`;
    case 'returnRideDeckCards':
      return `put ${cost.amount} card(s) from ${cost.fromZones.join(' or ')} that were in the ride deck into ride deck ${cost.facing === 'faceUp' ? 'face up' : 'face down'}`;
    case 'either':
      return cost.options.map(describeCost).join(' OR ');
  }
}

function describeEffect(eff: EffectPrimitive): string {
  switch (eff.do) {
    case 'draw':
      return `${eff.player === 'opponent' ? 'opponent draws' : 'draw'} ${eff.amount} card(s)`;
    case 'discard':
      return `${eff.player} discards ${eff.amount} card(s)`;
    case 'soulCharge':
      return `${eff.player === 'opponent' ? 'opponent Soul-Charges' : 'Soul-Charge'} ${eff.amount}`;
    case 'soulBlast':
      return `${eff.player} Soul-Blasts ${eff.amount}`;
    case 'counterBlast':
      return `${eff.player} Counter-Blasts ${eff.amount}`;
    case 'counterCharge':
      return `${eff.player === 'opponent' ? 'opponent Counter-Charges' : 'Counter-Charge'} ${eff.amount}`;
    case 'energyCharge':
      return `${eff.player} Energy-Charges ${eff.amount}`;
    case 'energyBlast':
      return `${eff.player} Energy-Blasts ${eff.amount}`;
    case 'powerBoost':
      return `${describeTarget(eff.target)} gets Power ${eff.amount >= 0 ? `+${eff.amount}` : eff.amount}${eff.scaleByZone && eff.scaleByZone !== 'none' ? ` for each card in ${eff.scaleByZone}` : ''} until end of ${eff.duration}`;
    case 'criticalMod':
      return `${describeTarget(eff.target)} gets Critical ${eff.amount >= 0 ? `+${eff.amount}` : eff.amount} until end of ${eff.duration}`;
    case 'driveMod':
      return `${describeTarget(eff.target)} gets Drive ${eff.amount >= 0 ? `+${eff.amount}` : eff.amount} until end of ${eff.duration}`;
    case 'shieldMod':
      return `${describeTarget(eff.target)} gets Shield ${eff.amount >= 0 ? `+${eff.amount}` : eff.amount} until end of ${eff.duration}`;
    case 'stand':
      return `stand ${describeTarget(eff.target)}`;
    case 'rest':
      return `rest ${describeTarget(eff.target)}`;
    case 'retire':
      return `retire ${describeTarget(eff.target)}`;
    case 'bind':
      return `bind ${describeTarget(eff.target)}${eff.faceDown ? ' face down' : ''}`;
    case 'lock':
      return `lock ${describeTarget(eff.target)}`;
    case 'unlock':
      return `unlock ${describeTarget(eff.target)}`;
    case 'deleteVanguard':
      return `delete ${eff.owner}'s vanguard`;
    case 'superiorCall':
      return `call ${eff.upTo ? 'up to ' : ''}${eff.amountFromLastCost ? 'that many' : eff.amount} card(s)${eff.differentNames ? ' with different names' : ''} from ${eff.fromZone} to RC as ${eff.orientation}${eff.magiaReturnToSoul ? ' (return to soul at end of turn)' : ''}`;
    case 'superiorRide':
      return `ride a matching card from ${eff.fromZone} as ${eff.orientation}`;
    case 'search':
      return `search ${eff.fromZone} for ${eff.upTo ? 'up to ' : ''}${eff.amount} card(s), put into ${eff.toZone}${eff.shuffleAfter ? ', and shuffle' : ''}`;
    case 'lookTopDeck':
      return `look at top ${eff.amount} cards of deck, put up to ${eff.pickUpTo} into ${eff.toZone}, and put rest to ${eff.restToZone}`;
    case 'moveToZone':
      return `move ${describeTarget(eff.target)} to ${eff.toZone}`;
    case 'heal':
      return `${eff.player} heals ${eff.amount}`;
    case 'dealDamage':
      return `deal ${eff.amount} damage to ${eff.targetPlayer}'s vanguard`;
    case 'getImaginaryGift':
      return `${eff.player} gets Imaginary Gift: ${eff.clanType}${eff.giftType ? ` ${eff.giftType}` : ''}`;
    case 'createToken':
      return `call ${eff.amount} ${eff.tokenName} token(s) to RC`;
    case 'cannotBeHit':
      return `${describeTarget(eff.target)} cannot be hit until end of ${eff.duration}`;
    case 'grantRestriction':
      return `${describeTarget(eff.target)} gains restriction (${eff.restriction}) until end of ${eff.duration}`;
    case 'legionWithMate':
      return `Legion with "${eff.mateName}"`;
    case 'setPower':
      return `set ${describeTarget(eff.target)} Power to ${eff.value} until end of ${eff.duration}`;
    case 'setCritical':
      return `set ${describeTarget(eff.target)} Critical to ${eff.value} until end of ${eff.duration}`;
    case 'setDrive':
      return `set ${describeTarget(eff.target)} Drive to ${eff.value} until end of ${eff.duration}`;
    case 'setShield':
      return `set ${describeTarget(eff.target)} Shield to ${eff.value} until end of ${eff.duration}`;
    case 'gradeMod':
      return eff.setValue !== undefined
        ? `set ${describeTarget(eff.target)} Grade to ${eff.setValue} until end of ${eff.duration}`
        : `${describeTarget(eff.target)} gets Grade ${eff.amount >= 0 ? `+${eff.amount}` : eff.amount} until end of ${eff.duration}`;
    case 'shuffleDeck':
      return `shuffle ${eff.player}'s deck`;
    case 'discardTopDeck':
      return `discard top ${eff.amount} card(s) of ${eff.player}'s deck`;
    case 'turnFaceUp':
      return `turn ${describeTarget(eff.target)} face up`;
    case 'turnFaceDown':
      return `turn ${describeTarget(eff.target)} face down`;
    case 'rescue':
      return `${eff.player} performs Rescue ${eff.amount}`;
    case 'getCrest':
      return `${eff.player} gains crest "${eff.crestName}"`;
    case 'putRecordMarker':
      return `put a "${eff.markerName}" marker on ${eff.player}'s RC`;
    case 'changeWorld':
      return `${eff.player}'s world becomes "${eff.world}"`;
    case 'setSpecialState':
      return `put ${describeTarget(eff.target)} into "${eff.stateName}" state`;
    case 'putAsGauge':
      return `put top ${eff.amount} card(s) of ${eff.player}'s deck as${eff.gaugeName ? ` ${eff.gaugeName}` : ''} gauge`;
    case 'payGauge':
      return `${eff.player} pays ${eff.amount} gauge`;
    case 'imprison':
      return `imprison ${describeTarget(eff.target)}`;
    case 'timeLeap':
      return `Time Leap ${describeTarget(eff.target)}`;
    case 'extraTurn':
      return `${eff.player} gets an extra turn`;
    case 'endTurnNow':
      return 'end the turn immediately';
    case 'winGame':
      return `${eff.player} wins the game`;
    case 'loseGame':
      return `${eff.player} loses the game`;
    case 'addName':
      return `${describeTarget(eff.target)} is also regarded as "${eff.name}" until end of ${eff.duration}`;
    case 'loseAbilities':
      return `${describeTarget(eff.target)} loses all abilities until end of ${eff.duration}`;
    case 'activatePersonaRide':
      return `${eff.player} activates Persona Ride`;
    case 'retryUnit':
      return `Retry ${describeTarget(eff.target)}`;
    case 'putOrderToZone':
      return `put an Order from ${eff.fromZone} into Order Zone`;
    case 'dominate':
      return `dominate ${describeTarget(eff.target)}${eff.powerBonus ? ` (Power +${eff.powerBonus})` : ''}${eff.startAttack ? ` and attack opponent's ${eff.attackTarget ?? 'otherUnit'}` : ''}${eff.retireAfterBattle ? ', retiring it after battle' : ''}${eff.afterBattleDominateVanguard ? ", then dominate opponent's vanguard to attack their rear-guard" : ''}`;
    case 'grantSkill':
      return `${describeTarget(eff.target)} gains "${eff.skillIcon}" until end of ${eff.duration}`;
    case 'conditional':
      return `if ${describeCondition(eff.condition)}, ${eff.thenEffects.map(describeEffect).join(', and ')}${eff.elseEffects?.length ? `, otherwise ${eff.elseEffects.map(describeEffect).join(', and ')}` : ''}`;
    case 'reduceNextCBCost':
      return `reduce the next Counter-Blast cost of ${describeTarget(eff.target)} by ${eff.amount} until end of ${eff.duration}`;
    case 'chooseOneOf':
      return `perform one of: ${eff.options.map((o) => o.label).join(' OR ')}`;
    case 'replaceStrideCost':
      return `may pay generic Stride cost by removing this card from hand/drop and turning up to ${eff.counterChargeUpTo} damage card(s) face up`;
    case 'restrictRideAndPersonaRide':
      return `${eff.player} cannot ride and cannot persona ride until end of turn`;
  }
}

export interface BackTranslatedClause {
  clauseIndex: number;
  abilityId: string;
  text: string;
}

/**
 * Pure deterministic Back-Translator (NEVER an LLM).
 * Converts validated Effect JSON into clause-aligned plain English.
 */
export function backTranslateAbilities(abilities: Ability[]): BackTranslatedClause[] {
  return abilities.map((ab, idx) => {
    const header = `[${ab.type.toUpperCase()}](${ab.activeZones.join('/')})${ab.keywords?.length ? `[${ab.keywords.join('/')}]` : ''}${ab.limit?.perTurn ? `[1/Turn]` : ''}${ab.limit?.perGame ? `[1/Game]` : ''}`;
    const parts: string[] = [];
    if (ab.trigger) parts.push(describeTrigger(ab.trigger));
    if (ab.conditions.length > 0) parts.push(ab.conditions.map(describeCondition).join(' and '));
    if (ab.costs.length > 0) {
      parts.push(`[COST][${ab.costs.map(describeCost).join(' & ')}]`);
    }
    if (ab.effects.length > 0) {
      parts.push(ab.effects.map(describeEffect).join(', and '));
    }
    return {
      clauseIndex: idx,
      abilityId: ab.id,
      text: `${header}: ${parts.join(', ')}.`,
    };
  });
}
