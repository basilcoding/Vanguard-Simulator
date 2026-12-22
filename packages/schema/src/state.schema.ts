import { z } from 'zod';
import {
  ActiveSideSchema,
  BattleStepSchema,
  CircleIdSchema,
  CircleTypeSchema,
  FacingSchema,
  FormatSchema,
  GiftClanTypeSchema,
  GiftVariantSchema,
  OrientationSchema,
  PhaseSchema,
  PlayerIdSchema,
  ZoneNameSchema,
} from './common.schema.js';
import { AbilitySchema, DurationSchema } from './effect.schema.js';
import { FrozenRegistrySchema } from './card.schema.js';

const CardModifierObjectSchema = z.object({
  id: z.string(),
  sourceCardUid: z.string(),
  sourceCardName: z.string(),
  sourceAbilityId: z.string(),
  ruleId: z.string().optional(),
  kind: z.enum([
    'power',
    'critical',
    'drive',
    'shield',
    'grade',
    'setPower',
    'setCritical',
    'setDrive',
    'setShield',
    'setGrade',
    'cannotBeHit',
    'restriction',
    'grantAbility',
    'grantSkill',
    'loseAbilities',
    'state',
    'addName',
    'cbCostDiscount',
  ]),
  value: z.number().optional(),
  textValue: z.string().optional(),
  grantedAbility: AbilitySchema.optional(),
  duration: DurationSchema,
  timestamp: z.number().int(),
  appliesToAllInCircle: z.boolean().default(false),
  circleId: CircleIdSchema.optional(),
  circleOwner: PlayerIdSchema.optional(),
});
export type CardModifier = z.infer<typeof CardModifierObjectSchema>;
export type CardModifierInput = z.input<typeof CardModifierObjectSchema>;
export const CardModifierSchema: z.ZodType<CardModifier, z.ZodTypeDef, CardModifierInput> =
  CardModifierObjectSchema;

export const RecordMarkerSchema = z.object({
  id: z.string(),
  name: z.string(),
  owner: PlayerIdSchema,
  circleId: CircleIdSchema.optional(),
  unitUid: z.string().optional(),
  giftClanType: GiftClanTypeSchema.optional(),
  giftVariant: GiftVariantSchema.optional(),
  powerBonus: z.number().int().optional(),
  setOriginalCritical: z.number().int().optional(),
  interceptShieldBonus: z.number().int().optional(),
  ownTurnOnly: z.boolean().default(false),
});
export type RecordMarker = z.infer<typeof RecordMarkerSchema>;

export const CardInstanceSchema = z.object({
  uid: z.string(),
  defId: z.string(),
  owner: PlayerIdSchema,
  controller: PlayerIdSchema,
  zone: ZoneNameSchema,
  circleId: CircleIdSchema.nullable().default(null),
  orientation: OrientationSchema.default('stand'),
  facing: FacingSchema.default('faceUp'),
  activeSide: ActiveSideSchema.default('front'),
  originatedInRideDeck: z.boolean().default(false),
  zoneEntryTimestamp: z.number().int().default(0),
  fieldEntryTimestamp: z.number().int().default(0),
  isHeart: z.boolean().default(false),
  heartOfUid: z.string().nullable().default(null),
  isOriginalDress: z.boolean().default(false),
  outerDressUid: z.string().nullable().default(null),
  legionRole: z.enum(['none', 'leader', 'mate']).default('none'),
  legionPartnerUid: z.string().nullable().default(null),
  isLocked: z.boolean().default(false),
  isDeleted: z.boolean().default(false),
  isDominated: z.boolean().default(false),
  dominatingPlayer: PlayerIdSchema.nullable().default(null),
  placedByAbilityOf: PlayerIdSchema.nullable().optional(),
  bindPileId: z.string().nullable().default(null),
  gaugeTargetUid: z.string().nullable().default(null),
  gaugeName: z.string().nullable().default(null),
  guardTargetUid: z.string().nullable().default(null),
  guardOriginZone: z.enum(['hand', 'rearGuardCircle']).nullable().optional(),
  guardOriginCircleId: CircleIdSchema.nullable().optional(),
  specialStates: z.array(z.string()).default([]),
  abilityUsesThisTurn: z.record(z.string(), z.number().int()).default({}),
  abilityUsesThisGame: z.record(z.string(), z.number().int()).default({}),
});
export type CardInstance = z.infer<typeof CardInstanceSchema>;

export const CircleStateSchema = z.object({
  id: CircleIdSchema,
  owner: PlayerIdSchema,
  type: CircleTypeSchema,
  row: z.enum(['front', 'back', 'guard']),
  columnIndex: z.number().int(), // -N..N where 0=left,1=center,2=right, accel adds negative & >2
  isStage: z.boolean().default(false),
  isAstralPlane: z.boolean().default(false),
  unitUids: z.array(z.string()),
  markers: z.array(RecordMarkerSchema).default([]),
});
export type CircleState = z.infer<typeof CircleStateSchema>;

const StandbyAutoAbilityObjectSchema = z.object({
  id: z.string(),
  controller: PlayerIdSchema,
  sourceCardUid: z.string(),
  sourceCardName: z.string(),
  ability: AbilitySchema,
  eventContext: z.record(z.string(), z.unknown()).default({}),
  createdAtSeq: z.number().int(),
});
export type StandbyAutoAbility = z.infer<typeof StandbyAutoAbilityObjectSchema>;
export type StandbyAutoAbilityInput = z.input<typeof StandbyAutoAbilityObjectSchema>;
export const StandbyAutoAbilitySchema: z.ZodType<
  StandbyAutoAbility,
  z.ZodTypeDef,
  StandbyAutoAbilityInput
> = StandbyAutoAbilityObjectSchema;

export const PlayerStateSchema = z.object({
  id: PlayerIdSchema,
  name: z.string(),
  vanguardDamage: z.number().int().min(0).default(0),
  energy: z.number().int().min(0).default(0),
  energyLimit: z.number().int().min(0).default(10),
  orderLimit: z.number().int().min(1).default(1),
  ordersPlayedThisTurn: z.number().int().min(0).default(0),
  calledToFieldOrGCThisTurn: z.number().int().min(0).default(0),
  calledFromSoulThisTurn: z.number().int().min(0).default(0),
  calledFromSoulDuringBattlePhase: z.number().int().min(0).default(0),
  putIntoSoulNonRideThisTurn: z.number().int().min(0).default(0),
  putIntoSoulDuringEndPhase: z.number().int().min(0).default(0),
  personaRodeThisTurn: z.boolean().default(false),
  cannotRideThisTurn: z.boolean().default(false),
  cannotPersonaRideThisTurn: z.boolean().default(false),
  legionedThisTurn: z.boolean().default(false),
  normalRodeThisTurn: z.boolean().default(false),
  strodeThisTurn: z.boolean().default(false),
  dominatedAttackedThisTurn: z.boolean().default(false),
  dominatedCountThisTurn: z.number().int().min(0).default(0),
  dominatedHitsThisTurn: z.number().int().min(0).default(0),
  dominatedAttackerUidsThisTurn: z.array(z.string()).default([]),
  lastRodeFromName: z.string().nullable().default(null),
  attacksThisTurn: z.number().int().min(0).default(0),
  retiredByEffectThisTurn: z.number().int().min(0).default(0),
  boundThisTurn: z.number().int().min(0).default(0),
  lockedThisTurn: z.number().int().min(0).default(0),
  discardedThisTurn: z.number().int().min(0).default(0),
  drawnThisTurn: z.number().int().min(0).default(0),
  counterBlastedThisTurn: z.number().int().min(0).default(0),
  soulBlastedThisTurn: z.number().int().min(0).default(0),
  triggersRevealedThisTurn: z.number().int().min(0).default(0),
  totalDominatedThisGame: z.number().int().min(0).default(0),
  totalRidesThisGame: z.number().int().min(0).default(0),
  totalAttacksThisGame: z.number().int().min(0).default(0),
  totalAbilitiesActivatedThisGame: z.number().int().min(0).default(0),
  firstGiftClanType: GiftClanTypeSchema.nullable().default(null),
  chosenGiftVariantByClan: z.record(z.string(), GiftVariantSchema).default({}),
  pendingGifts: z.array(z.object({ clanType: GiftClanTypeSchema, giftType: GiftVariantSchema.optional() })).default([]),
  accelCirclesGained: z.number().int().min(0).default(0),
  regalisResolvedThisGame: z.number().int().min(0).default(0),
  divineSkillUsedThisGame: z.boolean().default(false),
  uniqueSkillUsedThisGame: z.boolean().default(false),
  hasRideDeck: z.boolean().default(false),
  mulliganDone: z.boolean().default(false),
  world: z.string().default(''),
  zoneOrder: z.object({
    deck: z.array(z.string()),
    hand: z.array(z.string()),
    drop: z.array(z.string()),
    soul: z.array(z.string()),
    damage: z.array(z.string()),
    bind: z.array(z.string()),
    trigger: z.array(z.string()),
    gZone: z.array(z.string()),
    gauge: z.array(z.string()),
    orderArea: z.array(z.string()),
    orderZone: z.array(z.string()),
    rideDeck: z.array(z.string()),
    crest: z.array(z.string()),
    callCostZone: z.array(z.string()),
    removed: z.array(z.string()),
  }),
  circles: z.record(z.string(), CircleStateSchema),
});
export type PlayerState = z.infer<typeof PlayerStateSchema>;

export const BattleContextSchema = z.object({
  battleNumberThisTurn: z.number().int().min(0).default(0),
  attackingUnitUid: z.string().nullable().default(null),
  attackedUnitUids: z.array(z.string()).default([]),
  boostingUnitUid: z.string().nullable().default(null),
  driveUnitUid: z.string().nullable().default(null),
  driveChecksRemaining: z.number().int().min(0).default(0),
  driveChecksResolved: z.number().int().min(0).default(0),
  attackHitUids: z.array(z.string()).default([]),
  attackDidNotHit: z.boolean().default(false),
  damageResolvedThisBattle: z.boolean().default(false),
  awaitingGuardStep: z.boolean().default(false),
  closeStage: z.enum(['none', 'postHit', 'postRetire', 'close']).default('none'),
  dominatedReturnPhase: PhaseSchema.nullable().optional(),
  dominatedRetireUid: z.string().nullable().optional(),
  dominatedFollowUp: z.enum(['none', 'mukuroVanguard']).optional(),
});
export type BattleContext = z.infer<typeof BattleContextSchema>;

export const DecisionOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  cardUid: z.string().optional(),
  circleId: z.string().optional(),
});
export type DecisionOption = z.infer<typeof DecisionOptionSchema>;

export const PendingDecisionSchema = z.object({
  id: z.string(),
  player: PlayerIdSchema,
  kind: z.enum([
    'mulligan',
    'chooseGiftVariant',
    'chooseGiftCircle',
    'chooseStandbyAuto',
    'confirmOptionalAbility',
    'chooseTargets',
    'chooseHeartCard',
    'chooseGuardTarget',
    'chooseTriggerTarget',
    'chooseStandTarget',
    'chooseHealCard',
    'chooseSoulRide',
    'lookTopDeck',
    'clickDeck',
    'chooseCounterBlast',
    'chooseCounterCharge',
    'chooseSoulBlast',
    'chooseDiscard',
    'chooseRetire',
    'choosePutIntoSoul',
    'chooseBindCost',
    'chooseRestCost',
    'chooseGFlip',
    'chooseReturnFromDrop',
    'chooseRideDeckReturn',
    'chooseCostOption',
    'chooseEffectOption',
    'chooseSuperiorCallCard',
    'chooseCircle',
    'chooseSearchCard',
    'chooseLookSplitPick',
    'chooseDominateTarget',
    'manualConfirmation',
  ]),
  title: z.string(),
  sourceCardUid: z.string().optional(),
  sourceCardName: z.string().optional(),
  ruleId: z.string().optional(),
  stepInfo: z
    .object({
      current: z.number().int().min(1),
      total: z.number().int().min(1),
      labels: z.array(z.string()),
    })
    .optional(),
  autoQueueInfo: z
    .object({
      current: z.number().int().min(1),
      total: z.number().int().min(1),
      remainingAfter: z.number().int().min(0),
      isNextInStack: z.boolean(),
    })
    .optional(),
  minChoices: z.number().int().min(0).default(1),
  maxChoices: z.number().int().min(0).default(1),
  options: z.array(DecisionOptionSchema),
  revealedCards: z
    .array(
      z.object({
        cardUid: z.string(),
        matchesFilter: z.boolean(),
      }),
    )
    .optional(),
  continuation: z.record(z.string(), z.unknown()).default({}),
});
export type PendingDecision = z.infer<typeof PendingDecisionSchema>;

export const GameEventSchema = z.object({
  seq: z.number().int().min(1),
  type: z.string(),
  actor: PlayerIdSchema.nullable(),
  summary: z.string(),
  ruleId: z.string().optional(),
  causeCardUid: z.string().optional(),
  causeCardName: z.string().optional(),
  causeAbilityId: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type GameEvent = z.infer<typeof GameEventSchema>;

export interface GameState {
  matchId: string;
  format: z.infer<typeof FormatSchema>;
  rulesVersion: string;
  strictMode: boolean;
  seed: number;
  rngState: number;
  turnNumber: number;
  turnPlayer: z.infer<typeof PlayerIdSchema>;
  goingFirstPlayer: z.infer<typeof PlayerIdSchema>;
  phase: z.infer<typeof PhaseSchema>;
  battleStep: z.infer<typeof BattleStepSchema>;
  winner: 'p0' | 'p1' | 'draw' | null;
  winReason: string | null;
  nextSeq: number;
  nextUidCounter: number;
  initialTotalCardCount: number;
  tokensCreatedCount: number;
  tokensErasedCount: number;
  vgAtTurnStartGrade: number;
  players: {
    p0: PlayerState;
    p1: PlayerState;
  };
  cards: Record<string, CardInstance>;
  modifiers: CardModifier[];
  standbyAutos: StandbyAutoAbility[];
  battle: BattleContext;
  pendingDecision: PendingDecision | null;
  events: GameEvent[];
  extraTurnQueue?: z.infer<typeof PlayerIdSchema>[];
  interactivePrompts?: boolean;
  standAutosQueued?: boolean;
  drawAutosQueued?: boolean;
  endAutosQueued?: boolean;
  standbyBatchTotal?: number;
  standbyBatchResolved?: number;
  lastPublicReveal?: {
    id: string;
    owner: z.infer<typeof PlayerIdSchema>;
    kind:
      | 'drive'
      | 'damage'
      | 'draw'
      | 'ride'
      | 'stride'
      | 'call'
      | 'guard'
      | 'order'
      | 'heal'
      | 'soulBlast'
      | 'soulCharge'
      | 'lookPick';
    defId: string | null;
    cardName: string;
    triggerIcon: string | null;
    checkNumber?: number;
    contextLabel?: string;
    privateToOwner?: boolean;
  } | null;
  publicRevealQueue?: Array<{
    id: string;
    owner: z.infer<typeof PlayerIdSchema>;
    kind:
      | 'drive'
      | 'damage'
      | 'draw'
      | 'ride'
      | 'stride'
      | 'call'
      | 'guard'
      | 'order'
      | 'heal'
      | 'soulBlast'
      | 'soulCharge'
      | 'lookPick';
    defId: string | null;
    cardName: string;
    triggerIcon: string | null;
    checkNumber?: number;
    contextLabel?: string;
    privateToOwner?: boolean;
  }>;
  registry: z.infer<typeof FrozenRegistrySchema>;
}

const PublicRevealSchema = z.object({
  id: z.string(),
  owner: PlayerIdSchema,
  kind: z.enum([
    'drive',
    'damage',
    'draw',
    'ride',
    'stride',
    'call',
    'guard',
    'order',
    'heal',
    'soulBlast',
    'soulCharge',
    'lookPick',
  ]),
  defId: z.string().nullable(),
  cardName: z.string(),
  triggerIcon: z.string().nullable(),
  checkNumber: z.number().int().optional(),
  contextLabel: z.string().optional(),
  privateToOwner: z.boolean().optional(),
});

const GameStateObjectSchema = z.object({
  matchId: z.string(),
  format: FormatSchema,
  rulesVersion: z.string().default('4.59'),
  strictMode: z.boolean().default(false),
  seed: z.number().int(),
  rngState: z.number().int(),
  turnNumber: z.number().int().min(1),
  turnPlayer: PlayerIdSchema,
  goingFirstPlayer: PlayerIdSchema,
  phase: PhaseSchema,
  battleStep: BattleStepSchema,
  winner: z.enum(['p0', 'p1', 'draw']).nullable().default(null),
  winReason: z.string().nullable().default(null),
  nextSeq: z.number().int().min(1).default(1),
  nextUidCounter: z.number().int().min(1).default(1),
  initialTotalCardCount: z.number().int().min(0),
  tokensCreatedCount: z.number().int().min(0).default(0),
  tokensErasedCount: z.number().int().min(0).default(0),
  vgAtTurnStartGrade: z.number().int().min(0).default(0),
  players: z.object({
    p0: PlayerStateSchema,
    p1: PlayerStateSchema,
  }),
  cards: z.record(z.string(), CardInstanceSchema),
  modifiers: z.array(CardModifierSchema).default([]),
  standbyAutos: z.array(StandbyAutoAbilitySchema).default([]),
  battle: BattleContextSchema,
  pendingDecision: PendingDecisionSchema.nullable().default(null),
  events: z.array(GameEventSchema).default([]),
  extraTurnQueue: z.array(PlayerIdSchema).optional(),
  interactivePrompts: z.boolean().optional(),
  standAutosQueued: z.boolean().optional(),
  drawAutosQueued: z.boolean().optional(),
  endAutosQueued: z.boolean().optional(),
  standbyBatchTotal: z.number().int().min(0).optional(),
  standbyBatchResolved: z.number().int().min(0).optional(),
  lastPublicReveal: PublicRevealSchema.nullable().optional(),
  publicRevealQueue: z.array(PublicRevealSchema).optional(),
  registry: FrozenRegistrySchema,
});

export const GameStateSchema: z.ZodType<GameState, z.ZodTypeDef, unknown> = GameStateObjectSchema;

export const GameActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('RESOLVE_DECISION'), player: PlayerIdSchema, decisionId: z.string(), selectedOptionIds: z.array(z.string()) }),
  z.object({ type: z.literal('G_ASSIST'), player: PlayerIdSchema, perform: z.boolean() }),
  z.object({ type: z.literal('RIDE'), player: PlayerIdSchema, cardUid: z.string(), fromZone: z.enum(['hand', 'rideDeck']), discardUid: z.string().optional() }),
  z.object({ type: z.literal('STRIDE'), player: PlayerIdSchema, gCardUid: z.string(), discardUids: z.array(z.string()), replaceWithCardUid: z.string().optional() }),
  z.object({ type: z.literal('CALL'), player: PlayerIdSchema, cardUid: z.string(), circleId: CircleIdSchema }),
  z.object({ type: z.literal('SWITCH_COLUMN'), player: PlayerIdSchema, columnIndex: z.number().int() }),
  z.object({ type: z.literal('PLAY_ORDER'), player: PlayerIdSchema, cardUid: z.string() }),
  z.object({ type: z.literal('ACTIVATE_ABILITY'), player: PlayerIdSchema, cardUid: z.string(), abilityId: z.string() }),
  z.object({ type: z.literal('CHOOSE_TO_ATTACK'), player: PlayerIdSchema, shouldAttack: z.boolean() }),
  z.object({ type: z.literal('DECLARE_ATTACK'), player: PlayerIdSchema, attackerUid: z.string(), targetUid: z.string(), boosterUid: z.string().optional() }),
  z.object({ type: z.literal('GUARD_CALL'), player: PlayerIdSchema, cardUid: z.string(), guardTargetUid: z.string().optional() }),
  z.object({ type: z.literal('RETURN_GUARDIAN'), player: PlayerIdSchema, cardUid: z.string() }),
  z.object({ type: z.literal('G_GUARDIAN'), player: PlayerIdSchema, gCardUid: z.string(), discardUids: z.array(z.string()), guardTargetUid: z.string().optional() }),
  z.object({ type: z.literal('INTERCEPT'), player: PlayerIdSchema, unitUid: z.string(), guardTargetUid: z.string().optional() }),
  z.object({ type: z.literal('BLITZ_ORDER'), player: PlayerIdSchema, cardUid: z.string() }),
  z.object({ type: z.literal('PASS_STEP'), player: PlayerIdSchema }),
  z.object({ type: z.literal('CONCEDE'), player: PlayerIdSchema }),
]);
export type GameAction = z.infer<typeof GameActionSchema>;

export const ManualOverrideActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('MOVE_CARD'), player: PlayerIdSchema, cardUid: z.string(), toZone: ZoneNameSchema, toCircleId: CircleIdSchema.optional() }),
  z.object({ kind: z.literal('TOGGLE_ORIENTATION'), player: PlayerIdSchema, cardUid: z.string(), orientation: OrientationSchema }),
  z.object({ kind: z.literal('TOGGLE_FACING'), player: PlayerIdSchema, cardUid: z.string(), facing: FacingSchema }),
  z.object({ kind: z.literal('POWER_DELTA'), player: PlayerIdSchema, cardUid: z.string(), delta: z.number().int() }),
  z.object({ kind: z.literal('CRIT_DELTA'), player: PlayerIdSchema, cardUid: z.string(), delta: z.number().int() }),
  z.object({ kind: z.literal('DRAW'), player: PlayerIdSchema, amount: z.number().int().min(1).max(10) }),
  z.object({ kind: z.literal('SOUL_CHARGE'), player: PlayerIdSchema, amount: z.number().int().min(1).max(10) }),
  z.object({ kind: z.literal('COUNTER_CHARGE'), player: PlayerIdSchema, amount: z.number().int().min(1).max(6) }),
  z.object({ kind: z.literal('HEAL'), player: PlayerIdSchema, amount: z.number().int().min(1).max(6) }),
  z.object({ kind: z.literal('DAMAGE_TOP'), player: PlayerIdSchema, amount: z.number().int().min(1).max(6) }),
  z.object({ kind: z.literal('CREATE_TOKEN'), player: PlayerIdSchema, tokenName: z.string(), circleId: CircleIdSchema }),
]);
export type ManualOverrideAction = z.infer<typeof ManualOverrideActionSchema>;
