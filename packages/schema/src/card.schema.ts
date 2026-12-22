import { z } from 'zod';
import {
  CardStatusSchema,
  EraIconSchema,
  FighterIconSchema,
  MainTypeSchema,
  SkillIconSchema,
  SpecialIconSchema,
  SpecialTypeSchema,
  SubTypeSchema,
  TriggerIconSchema,
} from './common.schema.js';
import { AbilitySchema, CardFilterSchema, NeedsPrimitiveSchema } from './effect.schema.js';

const CardDefinitionObjectSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    additionalNames: z.array(z.string().min(1)).default([]),
    clan: z.string().optional(),
    clans: z.array(z.string().min(1)).default([]),
    nation: z.string().optional(),
    nations: z.array(z.string().min(1)).default([]),
    race: z.string().optional(),
    grade: z.number().int().min(0).max(20),
    power: z.number().int().min(0),
    shield: z.number().int().min(0).nullable().default(null),
    critical: z.number().int().min(0).default(1),
    triggerIcon: TriggerIconSchema.nullable().default(null),
    triggerPower: z.number().int().min(0).default(0),
    mainType: MainTypeSchema.default('unit'),
    subType: SubTypeSchema.default('normal'),
    specialType: SpecialTypeSchema.nullable().default(null),
    skillIcon: SkillIconSchema.nullable().default(null),
    specialIcon: SpecialIconSchema.nullable().default(null),
    fighterIcon: FighterIconSchema.nullable().default(null),
    collectionNumber: z.string().optional(),
    verbatimText: z.string().default(''),
    flavorText: z.string().optional(),
    isToken: z.boolean().default(false),
    isSentinel: z.boolean().default(false),
    isRegalisPiece: z.boolean().default(false),
    isAceUnit: z.boolean().default(false),
    isFlag: z.boolean().default(false),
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
    latestPrintRef: z.string().optional(),
    isMermaidText: z.boolean().optional(),
    strideSkill: z
      .object({
        timing: z.enum(['strideStep']).default('strideStep'),
        minGradeSum: z.number().int().min(0).default(3),
        isUltimateStride: z.boolean().default(false),
        requiredDiscardFilter: CardFilterSchema.optional(),
        requiredDiscardCount: z.number().int().min(1).optional(),
      })
      .optional(),
    gGuardianCost: z
      .object({
        discardHealCount: z.number().int().min(0).default(1),
      })
      .optional(),
    abilities: z.array(AbilitySchema).default([]),
    needsPrimitive: z.array(NeedsPrimitiveSchema).default([]),
    status: CardStatusSchema.default('draft'),
    rulesVersion: z.string().default('4.59'),
    sourceHash: z.string().default(''),
    effectHash: z.string().default(''),
    imagePath: z.string().optional(),
    verifiedBy: z.string().optional(),
    verifiedAt: z.string().optional(),
    testRunId: z.string().optional(),
  })
  .strict();

export type CardDefinition = z.infer<typeof CardDefinitionObjectSchema>;
export type CardDefinitionInput = z.input<typeof CardDefinitionObjectSchema>;
export const CardDefinitionSchema: z.ZodType<CardDefinition, z.ZodTypeDef, CardDefinitionInput> =
  CardDefinitionObjectSchema;

export type FrozenRegistry = Record<string, CardDefinition>;
export const FrozenRegistrySchema: z.ZodType<FrozenRegistry, z.ZodTypeDef, Record<string, CardDefinitionInput>> =
  z.record(z.string(), CardDefinitionSchema);
