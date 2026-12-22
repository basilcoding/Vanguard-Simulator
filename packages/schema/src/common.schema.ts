import { z } from 'zod';

export const PlayerIdSchema = z.enum(['p0', 'p1']);
export type PlayerId = z.infer<typeof PlayerIdSchema>;

export const FormatSchema = z.enum(['premium', 'premium-extreme', 'v-premium', 'standard']);
export type GameFormat = z.infer<typeof FormatSchema>;

export const EraIconSchema = z.enum(['D', 'V', 'G', 'OG']);
export type EraIcon = z.infer<typeof EraIconSchema>;

export const CardStatusSchema = z.enum(['draft', 'compiled', 'verified', 'blocked', 'manual']);
export type CardStatus = z.infer<typeof CardStatusSchema>;

export const ConfidenceTierSchema = z.enum(['green', 'amber', 'red']);
export type ConfidenceTier = z.infer<typeof ConfidenceTierSchema>;

export const MainTypeSchema = z.enum([
  'unit',
  'order',
  'heart',
  'originalDress',
  'crest',
  'rideDeckCrest',
  'growthFactor',
  'impact',
]);
export type MainType = z.infer<typeof MainTypeSchema>;

export const SubTypeSchema = z.enum([
  'normal',
  'trigger',
  'G',
  'blitz',
  'set',
  'music',
  'prison',
  'song',
  'arms',
  'product',
]);
export type SubType = z.infer<typeof SubTypeSchema>;

export const SpecialTypeSchema = z.enum(['protect', 'ticket', 'attached', 'marker']);
export type SpecialType = z.infer<typeof SpecialTypeSchema>;

export const TriggerIconSchema = z.enum([
  'critical',
  'draw',
  'stand',
  'heal',
  'front',
  'over',
]);
export type TriggerIcon = z.infer<typeof TriggerIconSchema>;

export const SkillIconSchema = z.enum(['boost', 'intercept', 'twinDrive', 'tripleDrive']);
export type SkillIcon = z.infer<typeof SkillIconSchema>;

export const SpecialIconSchema = z.enum([
  'giftForce',
  'giftAccel',
  'giftProtect',
  'personaRide',
  'aceUnit',
]);
export type SpecialIcon = z.infer<typeof SpecialIconSchema>;

export const FighterIconSchema = z.enum(['aichi', 'kai', 'chrono', 'shinemon', 'ren']);
export type FighterIcon = z.infer<typeof FighterIconSchema>;

export const GiftClanTypeSchema = z.enum(['Force', 'Accel', 'Protect']);
export type GiftClanType = z.infer<typeof GiftClanTypeSchema>;

export const GiftVariantSchema = z.enum(['I', 'II']);
export type GiftVariant = z.infer<typeof GiftVariantSchema>;

export const OrientationSchema = z.enum(['stand', 'rest']);
export type Orientation = z.infer<typeof OrientationSchema>;

export const FacingSchema = z.enum(['faceUp', 'faceDown']);
export type Facing = z.infer<typeof FacingSchema>;

export const ActiveSideSchema = z.enum(['front', 'back']);
export type ActiveSide = z.infer<typeof ActiveSideSchema>;

export const ZoneNameSchema = z.enum([
  'deck',
  'hand',
  'drop',
  'vanguardCircle',
  'rearGuardCircle',
  'guardianCircle',
  'soul',
  'damage',
  'bind',
  'trigger',
  'gZone',
  'gauge',
  'orderArea',
  'orderZone',
  'rideDeck',
  'crest',
  'callCostZone',
  'removed',
]);
export type ZoneName = z.infer<typeof ZoneNameSchema>;

export const CircleTypeSchema = z.enum([
  'Vanguard',
  'Rear-guard',
  'Guardian',
  'Lock',
  'Astral Plane',
  'Stage',
]);
export type CircleType = z.infer<typeof CircleTypeSchema>;

export const StandardCircleIdSchema = z.enum([
  'VC',
  'RC_LF',
  'RC_RF',
  'RC_LB',
  'RC_CB',
  'RC_RB',
  'GC',
]);
export type StandardCircleId = z.infer<typeof StandardCircleIdSchema>;

export const CircleIdSchema = z.string().min(2);
export type CircleId = z.infer<typeof CircleIdSchema>;

export const PhaseSchema = z.enum([
  'setup',
  'stand',
  'draw',
  'gAssist',
  'ride',
  'stride',
  'main',
  'battle',
  'end',
  'finished',
]);
export type Phase = z.infer<typeof PhaseSchema>;

export const BattleStepSchema = z.enum([
  'none',
  'start',
  'attack',
  'guard',
  'drive',
  'damage',
  'close',
]);
export type BattleStep = z.infer<typeof BattleStepSchema>;
