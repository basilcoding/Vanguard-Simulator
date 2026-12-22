import { z } from 'zod';
import {
  BattleStepSchema,
  CircleIdSchema,
  FacingSchema,
  FormatSchema,
  GameActionSchema,
  GameEventSchema,
  GameFormat,
  ManualOverrideActionSchema,
  OrientationSchema,
  PendingDecisionSchema,
  PhaseSchema,
  PlayerIdSchema,
  ZoneNameSchema,
} from '@vanguard/schema';
import { CardDefinitionSchema } from '@vanguard/schema';

export const PowerBreakdownEntrySchema = z.object({
  label: z.string(),
  delta: z.number().int().optional(),
  setValue: z.number().int().optional(),
  category: z.enum(['base', 'heart', 'marker', 'cont', 'modifier', 'boost', 'guard', 'override', 'penalty']),
});
export type PowerBreakdownEntry = z.infer<typeof PowerBreakdownEntrySchema>;

export const PublicRevealItemSchema = z.object({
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
export type PublicRevealItem = z.infer<typeof PublicRevealItemSchema>;

export const SanitizedCardViewSchema = z.object({
  uid: z.string(),
  defId: z.string().nullable(), // null when hidden to viewer
  hidden: z.boolean(),
  owner: PlayerIdSchema,
  controller: PlayerIdSchema,
  zone: ZoneNameSchema,
  circleId: CircleIdSchema.nullable(),
  orientation: OrientationSchema,
  facing: FacingSchema,
  isHeart: z.boolean(),
  heartOfUid: z.string().nullable(),
  isOriginalDress: z.boolean(),
  outerDressUid: z.string().nullable(),
  legionRole: z.enum(['none', 'leader', 'mate']),
  legionPartnerUid: z.string().nullable(),
  isLocked: z.boolean(),
  isDeleted: z.boolean(),
  isDominated: z.boolean(),
  dominatingPlayer: PlayerIdSchema.nullable(),
  bindPileId: z.string().nullable(),
  gaugeTargetUid: z.string().nullable(),
  gaugeName: z.string().nullable(),
  guardTargetUid: z.string().nullable(),
  guardOriginZone: z.enum(['hand', 'rearGuardCircle']).nullable().optional(),
  guardOriginCircleId: CircleIdSchema.nullable().optional(),
  specialStates: z.array(z.string()),
  computedPower: z.number().nullable(),
  computedCritical: z.number().nullable(),
  computedShield: z.number().nullable(),
  computedDrive: z.number().nullable(),
  computedNames: z.array(z.string()),
  powerBreakdown: z.array(PowerBreakdownEntrySchema).optional(),
  statNotes: z.array(z.string()).optional(),
  cannotBeHit: z.boolean(),
  cannotBeChosenByOpponent: z.boolean(),
});
export type SanitizedCardView = z.infer<typeof SanitizedCardViewSchema>;

export const PlayerTrackerSchema = z.object({
  normalRodeThisTurn: z.boolean(),
  strodeThisTurn: z.boolean(),
  dominatedAttackedThisTurn: z.boolean(),
  dominatedCountThisTurn: z.number().int().min(0),
  attacksThisTurn: z.number().int().min(0),
  calledToFieldOrGCThisTurn: z.number().int().min(0),
  putIntoSoulNonRideThisTurn: z.number().int().min(0),
  retiredByEffectThisTurn: z.number().int().min(0),
  boundThisTurn: z.number().int().min(0),
  lockedThisTurn: z.number().int().min(0),
  discardedThisTurn: z.number().int().min(0),
  drawnThisTurn: z.number().int().min(0),
  counterBlastedThisTurn: z.number().int().min(0),
  soulBlastedThisTurn: z.number().int().min(0),
  triggersRevealedThisTurn: z.number().int().min(0),
  faceUpGUnitsCount: z.number().int().min(0),
  totalDominatedThisGame: z.number().int().min(0),
  totalRidesThisGame: z.number().int().min(0),
  totalAttacksThisGame: z.number().int().min(0),
  totalAbilitiesActivatedThisGame: z.number().int().min(0),
  world: z.string(),
});
export type PlayerTracker = z.infer<typeof PlayerTrackerSchema>;

export const AbilityReadinessViewSchema = z.object({
  cardUid: z.string(),
  cardName: z.string(),
  abilityId: z.string(),
  type: z.enum(['auto', 'act', 'cont', 'order']),
  zoneMatch: z.boolean(),
  keywordsSatisfied: z.boolean(),
  usageAvailable: z.boolean(),
  conditionsMet: z.boolean(),
  costPayable: z.boolean(),
  ready: z.boolean(),
  blockers: z.array(z.string()),
});
export type AbilityReadinessView = z.infer<typeof AbilityReadinessViewSchema>;

export const BattleTotalsSchema = z.object({
  attackPower: z.number().int(),
  attackerBasePower: z.number().int().optional(),
  boostPower: z.number().int().optional(),
  boosterName: z.string().nullable().optional(),
  attackCritical: z.number().int(),
  defenderBasePower: z.number().int(),
  totalGuardShield: z.number().int(),
  totalDefensePower: z.number().int(),
  difference: z.number().int(),
  cannotBeHit: z.boolean(),
  guardianCount: z.number().int().min(0),
  attackerName: z.string().nullable(),
  defenderName: z.string().nullable(),
});
export type BattleTotals = z.infer<typeof BattleTotalsSchema>;

export const SanitizedPlayerViewSchema = z.object({
  id: PlayerIdSchema,
  name: z.string(),
  vanguardDamage: z.number(),
  energy: z.number(),
  energyLimit: z.number(),
  orderLimit: z.number(),
  ordersPlayedThisTurn: z.number(),
  personaRodeThisTurn: z.boolean(),
  legionedThisTurn: z.boolean(),
  firstGiftClanType: z.enum(['Force', 'Accel', 'Protect']).nullable(),
  hasRideDeck: z.boolean(),
  tracker: PlayerTrackerSchema.optional(),
  zoneCounts: z.record(ZoneNameSchema, z.number().int().min(0)),
  zoneCards: z.object({
    deck: z.array(SanitizedCardViewSchema),
    hand: z.array(SanitizedCardViewSchema),
    drop: z.array(SanitizedCardViewSchema),
    soul: z.array(SanitizedCardViewSchema),
    damage: z.array(SanitizedCardViewSchema),
    bind: z.array(SanitizedCardViewSchema),
    trigger: z.array(SanitizedCardViewSchema),
    gZone: z.array(SanitizedCardViewSchema),
    gauge: z.array(SanitizedCardViewSchema),
    orderArea: z.array(SanitizedCardViewSchema),
    orderZone: z.array(SanitizedCardViewSchema),
    rideDeck: z.array(SanitizedCardViewSchema),
    crest: z.array(SanitizedCardViewSchema),
    callCostZone: z.array(SanitizedCardViewSchema),
    removed: z.array(SanitizedCardViewSchema),
  }),
  circles: z.record(
    z.string(),
    z.object({
      id: z.string(),
      owner: PlayerIdSchema,
      type: z.string(),
      row: z.enum(['front', 'back', 'guard']),
      columnIndex: z.number(),
      isStage: z.boolean(),
      isAstralPlane: z.boolean(),
      cards: z.array(SanitizedCardViewSchema),
      markers: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          giftClanType: z.string().optional(),
          giftVariant: z.string().optional(),
          powerBonus: z.number().optional(),
          setOriginalCritical: z.number().optional(),
          interceptShieldBonus: z.number().optional(),
        }),
      ),
    }),
  ),
});
export type SanitizedPlayerView = z.infer<typeof SanitizedPlayerViewSchema>;

export interface SanitizedGameView {
  matchId: string;
  viewer: z.infer<typeof PlayerIdSchema> | 'spectator';
  format: z.infer<typeof FormatSchema>;
  rulesVersion: string;
  strictMode: boolean;
  seq: number;
  turnNumber: number;
  turnPlayer: z.infer<typeof PlayerIdSchema>;
  goingFirstPlayer: z.infer<typeof PlayerIdSchema>;
  phase: z.infer<typeof PhaseSchema>;
  battleStep: z.infer<typeof BattleStepSchema>;
  winner: 'p0' | 'p1' | 'draw' | null;
  winReason: string | null;
  battle: {
    battleNumberThisTurn: number;
    attackingUnitUid: string | null;
    attackedUnitUids: string[];
    boostingUnitUid: string | null;
    driveUnitUid: string | null;
    driveChecksRemaining: number;
  };
  battleTotals?: BattleTotals | null;
  lastPublicReveal?: PublicRevealItem | null;
  publicRevealQueue?: PublicRevealItem[];
  players: {
    p0: SanitizedPlayerView;
    p1: SanitizedPlayerView;
  };
  pendingDecision: z.infer<typeof PendingDecisionSchema> | null;
  decisionCardViews?: Record<string, SanitizedCardView>;
  abilityReadiness?: AbilityReadinessView[];
  legalActions: z.infer<typeof GameActionSchema>[];
  standbyAutosCount: number;
  standbyAutosSummary: Array<{
    id: string;
    controller: z.infer<typeof PlayerIdSchema>;
    sourceCardName: string;
    sourceCardUid: string;
  }>;
  events: z.infer<typeof GameEventSchema>[];
  knownDefinitions: Record<string, z.infer<typeof CardDefinitionSchema>>;
  undoRequestedBy: z.infer<typeof PlayerIdSchema> | null;
  undoStepsAvailable?: number;
  manualEditsCount: number;
}

export const SanitizedGameViewSchema: z.ZodType<SanitizedGameView, z.ZodTypeDef, unknown> =
  z.object({
    matchId: z.string(),
    viewer: z.union([PlayerIdSchema, z.literal('spectator')]),
    format: FormatSchema,
    rulesVersion: z.string(),
    strictMode: z.boolean(),
    seq: z.number().int(),
    turnNumber: z.number().int(),
    turnPlayer: PlayerIdSchema,
    goingFirstPlayer: PlayerIdSchema,
    phase: PhaseSchema,
    battleStep: BattleStepSchema,
    winner: z.enum(['p0', 'p1', 'draw']).nullable(),
    winReason: z.string().nullable(),
    battle: z.object({
      battleNumberThisTurn: z.number(),
      attackingUnitUid: z.string().nullable(),
      attackedUnitUids: z.array(z.string()),
      boostingUnitUid: z.string().nullable(),
      driveUnitUid: z.string().nullable(),
      driveChecksRemaining: z.number(),
    }),
    battleTotals: BattleTotalsSchema.nullable().optional(),
    lastPublicReveal: PublicRevealItemSchema.nullable().optional(),
    publicRevealQueue: z.array(PublicRevealItemSchema).optional(),
    players: z.object({
      p0: SanitizedPlayerViewSchema,
      p1: SanitizedPlayerViewSchema,
    }),
    pendingDecision: PendingDecisionSchema.nullable(),
    decisionCardViews: z.record(z.string(), SanitizedCardViewSchema).optional(),
    abilityReadiness: z.array(AbilityReadinessViewSchema).optional(),
    legalActions: z.array(GameActionSchema),
    standbyAutosCount: z.number().int().min(0),
    standbyAutosSummary: z.array(
      z.object({
        id: z.string(),
        controller: PlayerIdSchema,
        sourceCardName: z.string(),
        sourceCardUid: z.string(),
      }),
    ),
    events: z.array(GameEventSchema),
    knownDefinitions: z.record(z.string(), CardDefinitionSchema),
    undoRequestedBy: PlayerIdSchema.nullable(),
    undoStepsAvailable: z.number().int().min(0).optional(),
    manualEditsCount: z.number().int().min(0),
  });

export const ClientIntentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('JOIN_ROOM'), roomId: z.string(), playerName: z.string(), asSpectator: z.boolean().optional() }),
  z.object({ kind: z.literal('SUBMIT_ACTION'), matchId: z.string(), actionId: z.string(), action: GameActionSchema }),
  z.object({ kind: z.literal('MANUAL_OVERRIDE'), matchId: z.string(), actionId: z.string(), override: ManualOverrideActionSchema }),
  z.object({ kind: z.literal('REQUEST_UNDO'), matchId: z.string() }),
  z.object({ kind: z.literal('RESPOND_UNDO'), matchId: z.string(), accept: z.boolean() }),
  z.object({ kind: z.literal('REQUEST_RESYNC'), matchId: z.string(), lastSeenSeq: z.number().int() }),
  z.object({ kind: z.literal('CHAT'), roomId: z.string(), message: z.string().max(300), emote: z.string().optional() }),
  z.object({ kind: z.literal('REMATCH'), roomId: z.string() }),
]);
export type ClientIntent = z.infer<typeof ClientIntentSchema>;

export type ServerMessage =
  | { kind: 'STATE_SYNC'; view: SanitizedGameView }
  | { kind: 'ACTION_ACK'; actionId: string; seq: number; duplicate: boolean }
  | { kind: 'ERROR'; code: string; message: string }
  | { kind: 'ROOM_UPDATED'; room: Record<string, unknown> }
  | { kind: 'CHAT_BROADCAST'; sender: string; message: string; emote?: string; timestamp: string };

export const ServerMessageSchema: z.ZodType<ServerMessage, z.ZodTypeDef, unknown> =
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('STATE_SYNC'), view: SanitizedGameViewSchema }),
    z.object({ kind: z.literal('ACTION_ACK'), actionId: z.string(), seq: z.number().int(), duplicate: z.boolean() }),
    z.object({ kind: z.literal('ERROR'), code: z.string(), message: z.string() }),
    z.object({ kind: z.literal('ROOM_UPDATED'), room: z.record(z.string(), z.unknown()) }),
    z.object({ kind: z.literal('CHAT_BROADCAST'), sender: z.string(), message: z.string(), emote: z.string().optional(), timestamp: z.string() }),
  ]);

export interface DeckValidationIssue {
  ruleId: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface DeckValidationSummary {
  format: GameFormat;
  mainCount: number;
  expectedMainCount: number;
  rideCount: number;
  expectedRideLabel: string;
  gCount: number;
  maxGCount: number;
  triggerCount: number;
  criticalCount: number;
  drawCount: number;
  frontCount: number;
  standCount: number;
  healCount: number;
  overCount: number;
  sentinelCount: number;
  regalisCount: number;
  aceCount: number;
  flagCount: number;
  detectedNations: string[];
  detectedClans: string[];
  hasEnergyGenerator: boolean;
  hasStrideCrest: boolean;
  rideCrestCount?: number;
  crestCount?: number;
  mermaidTextCards?: string[];
  errataCards?: string[];
  sleeveCompliant?: boolean;
  specialRideDeckType: string | null;
  eraMismatches: number;
  duplicateNameViolations: string[];
}

export interface TournamentPrepConfig {
  mainSleeveLayers: number;
  mainSleeveStyle: 'opaque-mini' | 'clear-only' | 'regular-only' | 'opaque-over-patterned' | 'card-loader';
  mainSleeveColor: string;
  rideGSleeveColor: string;
  rideGSleeveDifferentFromMain: boolean;
  energyTracker?: 'energyCards10' | 'energyCounterCoin';
  playmatApproved?: boolean;
  mermaidRefPrinted?: boolean;
}

export interface DeckList {
  id: string;
  name: string;
  format: GameFormat;
  mainDeckIds: string[];
  rideDeckIds: string[];
  gDeckIds: string[];
  crestIds?: string[];
  tournamentPrep?: TournamentPrepConfig;
}
