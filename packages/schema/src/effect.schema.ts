import { z } from 'zod';
import {
  GiftClanTypeSchema,
  GiftVariantSchema,
  MainTypeSchema,
  OrientationSchema,
  FacingSchema,
  PhaseSchema,
  SkillIconSchema,
  SubTypeSchema,
  TriggerIconSchema,
  ZoneNameSchema,
} from './common.schema.js';

export const ActiveZoneScopeSchema = z.enum([
  'VC',
  'RC',
  'GC',
  'hand',
  'drop',
  'soul',
  'bind',
  'damage',
  'gZone',
  'orderZone',
  'crest',
  'deck',
  'ALL',
]);
export type ActiveZoneScope = z.infer<typeof ActiveZoneScopeSchema>;

export const DurationSchema = z.enum(['battle', 'turn', 'untilEndOfOpponentNextTurn', 'game']);
export type Duration = z.infer<typeof DurationSchema>;

export const KeywordTagSchema = z.enum([
  'LB4',
  'LB5',
  'GB1',
  'GB2',
  'boost',
  'intercept',
  'twinDrive',
  'tripleDrive',
  'restraint',
  'forerunner',
  'lord',
  'sentinel',
  'seekMate',
  'stride',
  'ultimateStride',
  'gGuardian',
  'resist',
  'brave',
  'oracle',
  'unite',
  'ritual',
  'revelation',
  'blaze',
  'darkness',
  'hollow',
  'harmony',
  'wave',
  'charge',
  'timeLeap',
  'shadowstitch',
  'thunderstrike',
  'rush',
  'overDress',
  'xoverDress',
  'glitter',
  'personaRide',
  'regalisPiece',
  'aceUnit',
  'dressUp',
  'divineSkill',
  'uniqueSkill',
  'afterimage',
  'dominate',
  'engorge',
  'burst',
  'magia',
  'bloom',
  'melody',
  'whiteWings',
  'blackWings',
  'dressBoost',
  'powerful',
  'friend',
  'revolDress',
  'draegDress',
  'cannonball',
  'unisonDress',
  'overcharge',
  'malwyrm',
  'rewrite',
  'mentalPollution',
  'happyToys',
  'sweetLink',
  'armaArms',
  'fantomeSkill',
  'overSoul',
  'volundr',
  'scout',
  'engage',
  'operate',
  'shinkenHissatsu',
  'homare',
  'nitouKaigan',
  'dangerousSkill',
  'retry',
  'versionUp',
  'deal',
  'oversized',
  'explosiveGrowth',
  'callCost',
  'soulguard',
  'arms',
  'flag',
  'rescue',
  'alchemix',
  'alchemagic',
  'doubleAttack',
  'darkDevice',
  'success',
  'finalRush',
  'finalBurst',
]);
export type KeywordTag = z.infer<typeof KeywordTagSchema>;

export const CardFilterSchema = z
  .object({
    gradeMin: z.number().int().min(0).max(20).optional(),
    gradeMax: z.number().int().min(0).max(20).optional(),
    gradeExact: z.number().int().min(0).max(20).optional(),
    powerMin: z.number().int().optional(),
    powerMax: z.number().int().optional(),
    nameContains: z.string().min(1).optional(),
    exactName: z.string().min(1).optional(),
    clan: z.string().min(1).optional(),
    nation: z.string().min(1).optional(),
    race: z.string().min(1).optional(),
    mainType: MainTypeSchema.optional(),
    subType: SubTypeSchema.optional(),
    triggerType: TriggerIconSchema.optional(),
    row: z.enum(['front', 'back']).optional(),
    orientation: OrientationSchema.optional(),
    excludeSelf: z.boolean().optional(),
    differentNameFromSelf: z.boolean().optional(),
    differentNameFromLastCost: z.boolean().optional(),
    sameColumnAsSelf: z.boolean().optional(),
    isLocked: z.boolean().optional(),
    isDeleted: z.boolean().optional(),
    isDominated: z.boolean().optional(),
    isDominatedOrPlacedByOpp: z.boolean().optional(),
    isSentinel: z.boolean().optional(),
    hasKeyword: KeywordTagSchema.optional(),
  })
  .strict();
export type CardFilter = z.infer<typeof CardFilterSchema>;

export const TargetSelectorSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('ref'),
      ref: z.enum([
        'self',
        'triggerCard',
        'attackingUnit',
        'attackedUnit',
        'boostingUnit',
        'boostedUnit',
        'heartCard',
        'vanguard',
        'chosenTargets',
      ]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('choose'),
      owner: z.enum(['self', 'opponent', 'any']),
      zone: z.enum(['field', 'VC', 'RC', 'GC', 'hand', 'drop', 'soul', 'damage', 'bind', 'gZone']),
      min: z.number().int().min(0),
      max: z.number().int().min(1),
      upTo: z.boolean().optional(),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('all'),
      owner: z.enum(['self', 'opponent', 'any']),
      zone: z.enum(['field', 'VC', 'RC', 'GC', 'hand', 'drop', 'soul', 'damage', 'bind', 'gZone']),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
]);
export type TargetSelector = z.infer<typeof TargetSelectorSchema>;

export const TriggerSpecSchema = z
  .object({
    event: z.enum([
      'WHEN_PLACED',
      'WHEN_RODE_UPON',
      'WHEN_ATTACKS',
      'WHEN_ATTACKED',
      'WHEN_BOOSTS',
      'WHEN_BOOSTED',
      'WHEN_INTERCEPTS',
      'WHEN_ATTACK_HITS',
      'WHEN_ATTACK_DID_NOT_HIT',
      'WHEN_END_OF_BATTLE',
      'WHEN_STANDS',
      'WHEN_RESTS',
      'WHEN_RETIRED',
      'WHEN_UNLOCKED',
      'WHEN_BOUND',
      'WHEN_PUT_INTO_G_ZONE',
      'CARD_MOVED',
      'PHASE_START',
      'PHASE_END',
      'DAMAGE_RECEIVED',
      'DRIVE_TRIGGER_REVEALED',
      'WHEN_DELETED',
      'WHEN_LOCKED',
      'WHEN_TURNED_FACE_UP',
      'WHEN_LEGIONS',
      'WHEN_OVERDRESSED',
      'WHEN_SUNG',
      'WHEN_OPERATED',
      'WHEN_DOMINATED',
      'WHEN_STRIDE',
      'WHEN_SHUFFLED',
      'WHEN_DRAWS',
      'WHEN_DISCARDED',
      'WHEN_DAMAGE_TRIGGER_REVEALED',
      'WHEN_GAUGE_PUT',
      'WHEN_ALCHEMIX',
      'WHEN_HARMONY',
      'WHEN_TIME_LEAP',
    ]),
    fromZone: ZoneNameSchema.optional(),
    toZone: ZoneNameSchema.optional(),
    controller: z.enum(['self', 'opponent', 'any']).optional(),
    phase: z.enum(['stand', 'draw', 'gAssist', 'ride', 'stride', 'main', 'battle', 'end']).optional(),
    step: z.enum(['start', 'attack', 'guard', 'drive', 'damage', 'close']).optional(),
    whoseTurn: z.enum(['self', 'opponent', 'any']).optional(),
    triggerType: TriggerIconSchema.optional(),
    attackTargetKind: z.enum(['vanguard', 'rearGuard', 'any']).optional(),
    subjectZone: z.enum(['VC', 'RC', 'GC']).optional(),
    subjectDominated: z.boolean().optional(),
    isStrideCost: z.boolean().optional(),
    isRideDeckDiscard: z.boolean().optional(),
    excludePhase: PhaseSchema.optional(),
    onSelfOnly: z.boolean().optional(),
  })
  .strict();
export type TriggerSpec = z.infer<typeof TriggerSpecSchema>;

const BaseConditionTuple = [
  z
    .object({
      check: z.literal('countInZone'),
      owner: z.enum(['self', 'opponent']).default('self'),
      zone: z.enum(['hand', 'drop', 'soul', 'damage', 'bind', 'gZone', 'field', 'RC', 'orderZone']),
      min: z.number().int().min(0).optional(),
      max: z.number().int().min(0).optional(),
      faceUpOnly: z.boolean().optional(),
      faceDownOnly: z.boolean().optional(),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('vanguardCondition'),
      owner: z.enum(['self', 'opponent']).default('self'),
      gradeMin: z.number().int().min(0).optional(),
      gradeMax: z.number().int().min(0).optional(),
      driveMin: z.number().int().min(0).optional(),
      nameContains: z.string().min(1).optional(),
      hasClanIcon: z.boolean().optional(),
      hasPersonaRideIcon: z.boolean().optional(),
      isLegion: z.boolean().optional(),
      isStriding: z.boolean().optional(),
      isBlazing: z.boolean().optional(),
      isDeleted: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('damageCount'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(0).optional(),
      max: z.number().int().min(0).optional(),
      comparedToOpponent: z.enum(['gte', 'gt', 'lte']).optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('handCount'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(0).optional(),
      max: z.number().int().min(0).optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('faceUpGUnitsCount'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(0),
    })
    .strict(),
  z
    .object({
      check: z.literal('isOwnTurn'),
    })
    .strict(),
  z
    .object({
      check: z.literal('isOpponentTurn'),
    })
    .strict(),
  z
    .object({
      check: z.literal('isAttackingUnit'),
    })
    .strict(),
  z
    .object({
      check: z.literal('isAttackedUnit'),
    })
    .strict(),
  z
    .object({
      check: z.literal('isBoosted'),
    })
    .strict(),
  z
    .object({
      check: z.literal('personaRodeThisTurn'),
    })
    .strict(),
  z
    .object({
      check: z.literal('legionedThisTurn'),
    })
    .strict(),
  z
    .object({
      check: z.literal('soulHasCardName'),
      nameContains: z.string().min(1).optional(),
      sameAsSelf: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('energyAtLeast'),
      amount: z.number().int().min(0),
    })
    .strict(),
  z
    .object({
      check: z.literal('battleNumber'),
      min: z.number().int().min(1).optional(),
      exact: z.number().int().min(1).optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('calledCountThisTurn'),
      min: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      check: z.literal('putIntoSoulThisTurn'),
      nonRideOnly: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('opponentNoStandInColumn'),
    })
    .strict(),
  z
    .object({
      check: z.literal('soulCount'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(0).optional(),
      max: z.number().int().min(0).optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('worldIs'),
      owner: z.enum(['self', 'opponent']).default('self'),
      world: z.string().min(1),
    })
    .strict(),
  z
    .object({
      check: z.literal('inSpecialState'),
      stateName: z.string().min(1),
    })
    .strict(),
  z
    .object({
      check: z.literal('bindAllOddGrades'),
      owner: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
  z
    .object({
      check: z.literal('bindAllEvenGrades'),
      owner: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
  z
    .object({
      check: z.literal('differentNamesCount'),
      owner: z.enum(['self', 'opponent']).default('self'),
      zone: z.enum(['field', 'RC', 'drop', 'soul', 'bind', 'hand']),
      min: z.number().int().min(0),
    })
    .strict(),
  z
    .object({
      check: z.literal('hasCrestName'),
      owner: z.enum(['self', 'opponent']).default('self'),
      nameContains: z.string().min(1),
    })
    .strict(),
  z
    .object({
      check: z.literal('gaugeCount'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(0),
    })
    .strict(),
  z
    .object({
      check: z.literal('dominatedAttackedThisTurn'),
      owner: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
  z
    .object({
      check: z.literal('isGoingSecond'),
    })
    .strict(),
  z
    .object({
      check: z.literal('rodeFromName'),
      nameContains: z.string().min(1),
    })
    .strict(),
  z
    .object({
      check: z.literal('selfInZone'),
      zone: ActiveZoneScopeSchema,
    })
    .strict(),
  z
    .object({
      check: z.literal('calledFromSoulThisTurn'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(0).optional(),
      max: z.number().int().min(0).optional(),
      duringBattlePhaseOnly: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('putIntoSoulDuringEndPhase'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(0).optional(),
      max: z.number().int().min(0).optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('playedOrderThisTurn'),
      owner: z.enum(['self', 'opponent']).default('self'),
      min: z.number().int().min(1).optional(),
    })
    .strict(),
  z
    .object({
      check: z.literal('playedFromZone'),
      zone: ZoneNameSchema,
    })
    .strict(),
  z
    .object({
      check: z.literal('vanguardHasOnlyClan'),
      owner: z.enum(['self', 'opponent']).default('self'),
      clan: z.string().min(1),
    })
    .strict(),
  z
    .object({
      check: z.literal('didNotRideThisTurn'),
      owner: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
] as const;

const BaseConditionSchema = z.discriminatedUnion('check', BaseConditionTuple);
type BaseCondition = z.infer<typeof BaseConditionSchema>;
type BaseConditionInput = z.input<typeof BaseConditionSchema>;

const AnyOfConditionSchema = z
  .object({
    check: z.literal('anyOf'),
    conditions: z.array(BaseConditionSchema).min(1),
  })
  .strict();

const AllOfConditionSchema = z
  .object({
    check: z.literal('allOf'),
    conditions: z.array(BaseConditionSchema).min(1),
  })
  .strict();

const ConditionUnionSchema = z.discriminatedUnion('check', [
  ...BaseConditionTuple,
  AnyOfConditionSchema,
  AllOfConditionSchema,
]);
export type Condition =
  | BaseCondition
  | {
      check: 'anyOf';
      conditions: BaseCondition[];
    }
  | {
      check: 'allOf';
      conditions: BaseCondition[];
    };
export type ConditionInput =
  | BaseConditionInput
  | {
      check: 'anyOf';
      conditions: BaseConditionInput[];
    }
  | {
      check: 'allOf';
      conditions: BaseConditionInput[];
    };
export const ConditionSchema: z.ZodType<Condition, z.ZodTypeDef, ConditionInput> = ConditionUnionSchema;

const BaseCostTuple = [
  z
    .object({
      do: z.literal('counterBlast'),
      amount: z.number().int().min(1),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('soulBlast'),
      amount: z.number().int().min(1),
      upTo: z.boolean().optional(),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('energyBlast'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('discard'),
      amount: z.number().int().min(1),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('discardGradeSum'),
      minSum: z.number().int().min(1),
      minCards: z.number().int().min(1).default(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('retire'),
      amount: z.number().int().min(1),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('putIntoSoul'),
      zone: z.enum(['field', 'RC', 'hand', 'drop']),
      amount: z.number().int().min(1),
      selfOnly: z.boolean().optional(),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('bindFromZone'),
      zone: z.enum(['field', 'hand', 'drop', 'soul']),
      amount: z.number().int().min(1),
      faceDown: z.boolean().optional(),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('restUnit'),
      target: z.enum(['self', 'allyRG']),
    })
    .strict(),
  z
    .object({
      do: z.literal('gFlipFaceUp'),
      amount: z.number().int().min(1),
      sameNameOnly: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('returnFromDropToDeck'),
      amount: z.number().int().min(1),
      position: z.enum(['top', 'bottom', 'shuffle']),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('returnRideDeckCards'),
      amount: z.number().int().min(1),
      fromZones: z.array(z.enum(['soul', 'drop'])).min(1).default(['soul', 'drop']),
      facing: FacingSchema.default('faceUp'),
    })
    .strict(),
] as const;

const BaseCostSchema = z.discriminatedUnion('do', BaseCostTuple);
type BaseCost = z.infer<typeof BaseCostSchema>;
type BaseCostInput = z.input<typeof BaseCostSchema>;

const EitherCostSchema = z
  .object({
    do: z.literal('either'),
    options: z.array(BaseCostSchema).min(2),
  })
  .strict();

const CostUnionSchema = z.discriminatedUnion('do', [
  ...BaseCostTuple,
  EitherCostSchema,
]);
export type Cost =
  | BaseCost
  | {
      do: 'either';
      options: BaseCost[];
    };
export type CostInput =
  | BaseCostInput
  | {
      do: 'either';
      options: BaseCostInput[];
    };
export const CostSchema: z.ZodType<Cost, z.ZodTypeDef, CostInput> = CostUnionSchema;

const BaseEffectPrimitiveTupleA = [
  z
    .object({
      do: z.literal('draw'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('discard'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('soulCharge'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('soulBlast'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('counterBlast'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('counterCharge'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('energyCharge'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('energyBlast'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('powerBoost'),
      target: TargetSelectorSchema,
      amount: z.number().int(),
      duration: DurationSchema,
      scaleByZone: z
        .enum([
          'none',
          'soul',
          'faceUpGZone',
          'drop',
          'damage',
          'rearGuards',
          'dominatedAttacksThisTurn',
          'dominatedHitsThisTurn',
        ])
        .optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('criticalMod'),
      target: TargetSelectorSchema,
      amount: z.number().int(),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('driveMod'),
      target: TargetSelectorSchema,
      amount: z.number().int(),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('shieldMod'),
      target: TargetSelectorSchema,
      amount: z.number().int(),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('stand'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('rest'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('retire'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('bind'),
      target: TargetSelectorSchema,
      faceDown: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('lock'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('unlock'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('deleteVanguard'),
      owner: z.enum(['opponent', 'self']).default('opponent'),
    })
    .strict(),
  z
    .object({
      do: z.literal('superiorCall'),
      fromZone: z.enum(['deck', 'hand', 'drop', 'soul', 'bind']),
      owner: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
      upTo: z.boolean().optional(),
      callSelf: z.boolean().optional(),
      filter: CardFilterSchema.optional(),
      orientation: OrientationSchema.default('stand'),
      openCircleOnly: z.boolean().optional(),
      retireAtEndOfTurn: z.boolean().optional(),
      magiaReturnToSoul: z.boolean().optional(),
      differentNames: z.boolean().optional(),
      amountFromLastCost: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('superiorRide'),
      fromZone: z.enum(['deck', 'hand', 'drop', 'soul']),
      filter: CardFilterSchema.optional(),
      orientation: OrientationSchema.default('stand'),
    })
    .strict(),
  z
    .object({
      do: z.literal('search'),
      fromZone: z.enum(['deck', 'drop', 'soul', 'deckOrDrop']),
      toZone: z.enum(['hand', 'soul', 'drop', 'bind']),
      amount: z.number().int().min(1),
      upTo: z.boolean().optional(),
      filter: CardFilterSchema.optional(),
      shuffleAfter: z.boolean().default(true),
      reveal: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      do: z.literal('lookTopDeck'),
      amount: z.number().int().min(1).max(10),
      pickUpTo: z.number().int().min(0).max(5),
      toZone: z.enum(['hand', 'soul', 'drop', 'rearGuardCircle']),
      restToZone: z.enum(['bottom', 'top', 'drop', 'shuffle']),
      splitPickedToZone: z.enum(['soul', 'drop', 'bottom']).optional(),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('moveToZone'),
      target: TargetSelectorSchema,
      toZone: z.enum(['hand', 'soul', 'drop', 'bind', 'deckTop', 'deckBottom', 'removed']),
    })
    .strict(),
  z
    .object({
      do: z.literal('heal'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('dealDamage'),
      targetPlayer: z.enum(['self', 'opponent']).default('opponent'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('getImaginaryGift'),
      player: z.enum(['self', 'opponent']).default('self'),
      clanType: GiftClanTypeSchema,
      giftType: GiftVariantSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('createToken'),
      player: z.enum(['self', 'opponent']).default('self'),
      tokenName: z.string().min(1),
      amount: z.number().int().min(1).max(5),
      openCircleOnly: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('cannotBeHit'),
      target: TargetSelectorSchema,
      duration: z.enum(['battle', 'turn']).default('battle'),
    })
    .strict(),
  z
    .object({
      do: z.literal('grantRestriction'),
      target: TargetSelectorSchema,
      restriction: z.enum([
        'cannotAttack',
        'cannotIntercept',
        'cannotBoost',
        'cannotBeChosenByOpponent',
        'cannotCallSentinelToGC',
        'cannotCallGrade1OrGreaterToGC',
        'cannotStandInStandPhase',
      ]),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('legionWithMate'),
      mateName: z.string().min(1),
    })
    .strict(),
] as const;

const BaseEffectPrimitiveTupleB = [
  z
    .object({
      do: z.literal('setPower'),
      target: TargetSelectorSchema,
      value: z.number().int(),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('setCritical'),
      target: TargetSelectorSchema,
      value: z.number().int().min(0),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('setDrive'),
      target: TargetSelectorSchema,
      value: z.number().int().min(0),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('setShield'),
      target: TargetSelectorSchema,
      value: z.number().int().min(0),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('gradeMod'),
      target: TargetSelectorSchema,
      amount: z.number().int(),
      setValue: z.number().int().min(0).optional(),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('shuffleDeck'),
      player: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
  z
    .object({
      do: z.literal('discardTopDeck'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('turnFaceUp'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('turnFaceDown'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('rescue'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('getCrest'),
      player: z.enum(['self', 'opponent']).default('self'),
      crestName: z.string().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('putRecordMarker'),
      player: z.enum(['self', 'opponent']).default('self'),
      markerName: z.string().min(1),
      powerBonus: z.number().int().optional(),
      ownTurnOnly: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('changeWorld'),
      player: z.enum(['self', 'opponent']).default('self'),
      world: z.string().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('setSpecialState'),
      target: TargetSelectorSchema,
      stateName: z.string().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('putAsGauge'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
      gaugeName: z.string().optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('payGauge'),
      player: z.enum(['self', 'opponent']).default('self'),
      amount: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('imprison'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('timeLeap'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('extraTurn'),
      player: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
  z
    .object({
      do: z.literal('endTurnNow'),
    })
    .strict(),
  z
    .object({
      do: z.literal('winGame'),
      player: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
  z
    .object({
      do: z.literal('loseGame'),
      player: z.enum(['self', 'opponent']).default('opponent'),
    })
    .strict(),
  z
    .object({
      do: z.literal('addName'),
      target: TargetSelectorSchema,
      name: z.string().min(1),
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('loseAbilities'),
      target: TargetSelectorSchema,
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('activatePersonaRide'),
      player: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
  z
    .object({
      do: z.literal('retryUnit'),
      target: TargetSelectorSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('putOrderToZone'),
      fromZone: z.enum(['deck', 'drop', 'hand']),
      filter: CardFilterSchema.optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('grantSkill'),
      target: TargetSelectorSchema,
      skillIcon: SkillIconSchema,
      duration: DurationSchema,
    })
    .strict(),
  z
    .object({
      do: z.literal('dominate'),
      target: TargetSelectorSchema,
      powerBonus: z.number().int().optional(),
      attackTarget: z.enum(['otherUnit', 'vanguard', 'rearGuard']).optional(),
      retireAfterBattle: z.boolean().optional(),
      afterBattleDominateVanguard: z.boolean().optional(),
      startAttack: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      do: z.literal('reduceNextCBCost'),
      target: TargetSelectorSchema,
      amount: z.number().int().min(1).default(1),
      duration: DurationSchema.default('turn'),
    })
    .strict(),
  z
    .object({
      do: z.literal('replaceStrideCost'),
      counterChargeUpTo: z.number().int().min(0).default(1),
    })
    .strict(),
  z
    .object({
      do: z.literal('restrictRideAndPersonaRide'),
      player: z.enum(['self', 'opponent']).default('self'),
    })
    .strict(),
] as const;

type BaseEffectPrimitiveA = z.infer<(typeof BaseEffectPrimitiveTupleA)[number]>;
type BaseEffectPrimitiveB = z.infer<(typeof BaseEffectPrimitiveTupleB)[number]>;
type BaseEffectPrimitiveAInput = z.input<(typeof BaseEffectPrimitiveTupleA)[number]>;
type BaseEffectPrimitiveBInput = z.input<(typeof BaseEffectPrimitiveTupleB)[number]>;
type BaseEffectPrimitive = BaseEffectPrimitiveA | BaseEffectPrimitiveB;
type BaseEffectPrimitiveInput = BaseEffectPrimitiveAInput | BaseEffectPrimitiveBInput;
const BaseEffectPrimitiveSchema: z.ZodType<
  BaseEffectPrimitive,
  z.ZodTypeDef,
  BaseEffectPrimitiveInput
> = z.discriminatedUnion('do', [...BaseEffectPrimitiveTupleA, ...BaseEffectPrimitiveTupleB]);

const ConditionalEffectSchema = z
  .object({
    do: z.literal('conditional'),
    condition: ConditionSchema,
    thenEffects: z.array(BaseEffectPrimitiveSchema),
    elseEffects: z.array(BaseEffectPrimitiveSchema).optional(),
  })
  .strict();

const ChooseOneOfEffectSchema = z
  .object({
    do: z.literal('chooseOneOf'),
    options: z
      .array(
        z
          .object({
            label: z.string().min(1),
            effects: z.array(BaseEffectPrimitiveSchema).min(1),
          })
          .strict(),
      )
      .min(2),
  })
  .strict();

const EffectPrimitiveUnionSchema = z.discriminatedUnion('do', [
  ...BaseEffectPrimitiveTupleA,
  ...BaseEffectPrimitiveTupleB,
  ConditionalEffectSchema,
  ChooseOneOfEffectSchema,
]);
export type EffectPrimitive =
  | BaseEffectPrimitive
  | {
      do: 'conditional';
      condition: Condition;
      thenEffects: BaseEffectPrimitive[];
      elseEffects?: BaseEffectPrimitive[];
    }
  | {
      do: 'chooseOneOf';
      options: Array<{
        label: string;
        effects: BaseEffectPrimitive[];
      }>;
    };
export type EffectPrimitiveInput =
  | BaseEffectPrimitiveInput
  | {
      do: 'conditional';
      condition: ConditionInput;
      thenEffects: BaseEffectPrimitiveInput[];
      elseEffects?: BaseEffectPrimitiveInput[];
    }
  | {
      do: 'chooseOneOf';
      options: Array<{
        label: string;
        effects: BaseEffectPrimitiveInput[];
      }>;
    };
export const EffectPrimitiveSchema: z.ZodType<
  EffectPrimitive,
  z.ZodTypeDef,
  EffectPrimitiveInput
> = EffectPrimitiveUnionSchema;

export const AbilityLimitSchema = z
  .object({
    perTurn: z.number().int().min(1).optional(),
    perGame: z.number().int().min(1).optional(),
    divineSkill: z.boolean().optional(),
    uniqueSkill: z.boolean().optional(),
  })
  .strict();
export type AbilityLimit = z.infer<typeof AbilityLimitSchema>;

const AbilityObjectSchema = z
  .object({
    id: z.string().min(1),
    type: z.enum(['auto', 'act', 'cont', 'order']),
    activeZones: z.array(ActiveZoneScopeSchema).min(1),
    keywords: z.array(KeywordTagSchema).optional(),
    trigger: TriggerSpecSchema.optional(),
    limit: AbilityLimitSchema.optional(),
    optional: z.boolean().default(false),
    freeIfCondition: ConditionSchema.optional(),
    conditions: z.array(ConditionSchema).default([]),
    costs: z.array(CostSchema).default([]),
    effects: z.array(EffectPrimitiveSchema).default([]),
  })
  .strict();
export type Ability = z.infer<typeof AbilityObjectSchema>;
export type AbilityInput = z.input<typeof AbilityObjectSchema>;
export const AbilitySchema: z.ZodType<Ability, z.ZodTypeDef, AbilityInput> = AbilityObjectSchema;

export const NeedsPrimitiveSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().min(1),
    sourcePhrase: z.string().min(1),
  })
  .strict();
export type NeedsPrimitive = z.infer<typeof NeedsPrimitiveSchema>;
