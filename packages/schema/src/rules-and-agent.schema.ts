import { z } from 'zod';
import {
  CardStatusSchema,
  ConfidenceTierSchema,
  EraIconSchema,
  FighterIconSchema,
  FormatSchema,
  MainTypeSchema,
  SkillIconSchema,
  SpecialIconSchema,
  SubTypeSchema,
  TriggerIconSchema,
} from './common.schema.js';
import { AbilitySchema, NeedsPrimitiveSchema } from './effect.schema.js';
import { zodToJsonSchema } from 'zod-to-json-schema';

export const RuleRecordSchema = z.object({
  id: z.string().min(1),
  parent: z.string().nullable(),
  section: z.string().min(1),
  title: z.string().default(''),
  text: z.string().min(1),
  page: z.number().int().min(1),
  rulesVersion: z.string().default('4.59'),
  formats: z.array(FormatSchema),
  module: z.string().default('core'),
  status: z.enum(['implemented', 'partial', 'unimplemented', 'informational']),
  implementingFiles: z.array(z.string()).default([]),
  testFiles: z.array(z.string()).default([]),
  rulings: z.array(z.string()).default([]),
  notes: z.string().default(''),
});
export type RuleRecord = z.infer<typeof RuleRecordSchema>;

export const ExtractedCardSchema = z
  .object({
    name: z.string().min(1),
    grade: z.number().int().min(0).max(20),
    power: z.number().int().min(0),
    shield: z.number().int().min(0).nullable(),
    critical: z.number().int().min(0),
    clan: z.string().nullable(),
    nation: z.string().nullable(),
    race: z.string().nullable(),
    mainType: MainTypeSchema,
    subType: SubTypeSchema,
    triggerIcon: TriggerIconSchema.nullable(),
    triggerPower: z.number().int().min(0),
    skillIcon: SkillIconSchema.nullable(),
    specialIcon: SpecialIconSchema.nullable(),
    fighterIcon: FighterIconSchema.nullable(),
    collectionNumber: z.string().nullable(),
    verbatimText: z.string(),
    flavorText: z.string().nullable(),
  })
  .strict();
export type ExtractedCard = z.infer<typeof ExtractedCardSchema>;

export const TextAdjudicationSchema = z
  .object({
    proposedCard: ExtractedCardSchema,
    fieldReasons: z.array(
      z.object({
        field: z.string(),
        chosenSource: z.enum(['A', 'B', 'corrected']),
        reason: z.string(),
      }),
    ),
  })
  .strict();
export type TextAdjudication = z.infer<typeof TextAdjudicationSchema>;

const CompiledEffectResultObjectSchema = z
  .object({
    abilities: z.array(AbilitySchema),
    needsPrimitive: z.array(NeedsPrimitiveSchema),
    notes: z.string().optional(),
  })
  .strict();
export type CompiledEffectResult = z.infer<typeof CompiledEffectResultObjectSchema>;
export type CompiledEffectResultInput = z.input<typeof CompiledEffectResultObjectSchema>;
export const CompiledEffectResultSchema: z.ZodType<
  CompiledEffectResult,
  z.ZodTypeDef,
  CompiledEffectResultInput
> = CompiledEffectResultObjectSchema;

const SingleCardScanResultObjectSchema = ExtractedCardSchema.extend({
  additionalNames: z.array(z.string().min(1)).optional(),
  isSentinel: z.boolean().default(false),
  isRegalisPiece: z.boolean().optional(),
  isAceUnit: z.boolean().optional(),
  isFlag: z.boolean().optional(),
  eraIcon: EraIconSchema.nullable().optional(),
  maxCopiesInDeck: z.number().int().min(0).max(50).optional(),
  deckSizeOverride: z.number().int().min(1).max(100).optional(),
  isDeckRuleOnly: z.boolean().optional(),
  isCalamity: z.boolean().optional(),
  isBlessing: z.boolean().optional(),
  isTrainingEquipment: z.boolean().optional(),
  isBuddyMonster: z.boolean().optional(),
  enablesStrideInStandard: z.boolean().optional(),
  grantsEnergyGenerator: z.boolean().optional(),
  abilities: z.array(AbilitySchema).default([]),
  needsPrimitive: z.array(NeedsPrimitiveSchema).default([]),
  notes: z.string().optional(),
}).strict();
export type SingleCardScanResult = z.infer<typeof SingleCardScanResultObjectSchema>;
export type SingleCardScanResultInput = z.input<typeof SingleCardScanResultObjectSchema>;
export const SingleCardScanResultSchema: z.ZodType<
  SingleCardScanResult,
  z.ZodTypeDef,
  SingleCardScanResultInput
> = SingleCardScanResultObjectSchema;

export const VerifierFindingSchema = z
  .object({
    clauseIndex: z.number().int().min(0),
    quotedSourcePhrase: z.string().min(1),
    backTranslationPhrase: z.string(),
    issueType: z.enum([
      'added_condition',
      'dropped_condition',
      'changed_cost',
      'changed_target',
      'changed_timing',
      'changed_limit',
      'other',
    ]),
    severity: z.enum(['low', 'medium', 'high']),
    explanation: z.string().min(1),
  })
  .strict();
export type VerifierFinding = z.infer<typeof VerifierFindingSchema>;

export const SemanticVerifierResultSchema = z
  .object({
    approved: z.boolean(),
    findings: z.array(VerifierFindingSchema),
  })
  .strict();
export type SemanticVerifierResult = z.infer<typeof SemanticVerifierResultSchema>;

export const RedTeamScenarioSchema = z
  .object({
    title: z.string().min(1),
    description: z.string().min(1),
    quotedSourcePhrase: z.string().min(1),
    expectedBehavior: z.string().min(1),
    severity: z.enum(['low', 'medium', 'high']),
    testKind: z.enum(['positive', 'missing_condition', 'unpayable_cost', 'edge_timing']),
  })
  .strict();
export type RedTeamScenario = z.infer<typeof RedTeamScenarioSchema>;

export const RedTeamVerifierResultSchema = z
  .object({
    scenarios: z.array(RedTeamScenarioSchema),
  })
  .strict();
export type RedTeamVerifierResult = z.infer<typeof RedTeamVerifierResultSchema>;

export const RulesRefereeCitationSchema = z
  .object({
    ruleId: z.string().min(1),
    quotedRuleText: z.string().min(1),
    relevance: z.string().min(1),
  })
  .strict();
export type RulesRefereeCitation = z.infer<typeof RulesRefereeCitationSchema>;

export const RulesRefereeResultSchema = z
  .object({
    citations: z.array(RulesRefereeCitationSchema),
    summary: z.string().min(1),
  })
  .strict();
export type RulesRefereeResult = z.infer<typeof RulesRefereeResultSchema>;

export const JobStageSchema = z.enum([
  'queued',
  'image_prep',
  'extract',
  'compare_extract',
  'awaiting_source_confirm',
  'compile',
  'gates',
  'verify',
  'test',
  'review_queue',
  'verified',
  'blocked',
  'manual',
  'failed',
]);
export type JobStage = z.infer<typeof JobStageSchema>;

export const CardPipelineSummarySchema = z.object({
  cardId: z.string(),
  name: z.string(),
  status: CardStatusSchema,
  stage: JobStageSchema,
  tier: ConfidenceTierSchema,
  repairRounds: z.number().int().min(0),
});
export type CardPipelineSummary = z.infer<typeof CardPipelineSummarySchema>;

export function toGeminiResponseSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const convert = zodToJsonSchema as unknown as (
    s: z.ZodTypeAny,
    opts?: { target?: string },
  ) => Record<string, unknown>;
  const json = convert(schema, { target: 'openApi3' });
  delete json['$schema'];
  return json;
}
