import fs from 'node:fs';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import {
  CardDefinitionSchema,
  type CardDefinition,
  type ConfidenceTier,
  type ExtractedCard,
  type SingleCardScanResult,
} from '@vanguard/schema';
import {
  agentRunsTable,
  cardSourcesTable,
  cardsTable,
  compileRunsTable,
  effectDefsTable,
  generatedTestsTable,
  jobsTable,
  verificationsTable,
  verifierFindingsTable,
} from '../db/schema.js';
import type { VanguardDb } from '../db/client.js';
import { prepareCardImage, sha256Hex } from '../stages/image-prep.js';
import {
  compareExtractions,
  generateAndRunCardTests,
  runDeterministicBackTranslation,
  validateCardSoftwareRules,
} from '../gates/gates.js';
import {
  runExtractorA,
  runExtractorB,
  runSingleCardAgent,
  runTextAdjudicator,
} from '../agents/pipeline-agents.js';

const MAX_REPAIR_ROUNDS = 3;

export function scanLocalImageDirectory(
  db: VanguardDb,
  imagesDir: string,
): Array<{ cardId: string; imagePath: string }> {
  if (!fs.existsSync(imagesDir)) return [];
  const exts = new Set(['.png', '.jpg', '.jpeg', '.webp']);
  const files = fs
    .readdirSync(imagesDir)
    .filter((f) => exts.has(path.extname(f).toLowerCase()));

  const queued: Array<{ cardId: string; imagePath: string }> = [];
  const now = new Date().toISOString();

  // Collect all already-registered image paths & basenames so re-scanning never creates duplicates
  // for cards previously uploaded with timestamp/random suffixes.
  const existingRows = db.select().from(cardsTable).all();
  const existingIds = new Set(existingRows.map((r) => r.id));
  const existingPaths = new Set<string>();
  const existingBasenames = new Set<string>();
  for (const row of existingRows) {
    try {
      const def = JSON.parse(row.definitionJson) as CardDefinition;
      if (def.imagePath) {
        existingPaths.add(path.resolve(def.imagePath).toLowerCase());
        existingBasenames.add(path.basename(def.imagePath).toLowerCase());
      }
    } catch {
      // ignore malformed rows
    }
  }

  for (const file of files) {
    const fullPath = path.join(imagesDir, file);
    const resolvedLower = path.resolve(fullPath).toLowerCase();
    const baseLower = path.basename(file).toLowerCase();
    const slug = path
      .basename(file, path.extname(file))
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const cardId = `img-${slug}`;

    if (
      existingIds.has(cardId) ||
      existingPaths.has(resolvedLower) ||
      existingBasenames.has(baseLower)
    ) {
      continue;
    }

    const placeholderDef: CardDefinition = CardDefinitionSchema.parse({
      id: cardId,
      name: path.basename(file, path.extname(file)),
      grade: 0,
      power: 5000,
      shield: 5000,
      verbatimText: '',
      status: 'draft',
      imagePath: fullPath,
    });

    db.insert(cardsTable)
      .values({
        id: cardId,
        name: placeholderDef.name,
        grade: 0,
        power: 5000,
        shield: 5000,
        critical: 1,
        status: 'draft',
        confidenceTier: 'red',
        rulesVersion: '4.59',
        currentSourceHash: '',
        currentEffectHash: '',
        definitionJson: JSON.stringify(placeholderDef),
        updatedAt: now,
      })
      .run();

    db.insert(jobsTable)
      .values({
        id: `job-${cardId}`,
        cardId,
        stage: 'queued',
        repairRounds: 0,
        updatedAt: now,
        createdAt: now,
      })
      .run();

    queued.push({ cardId, imagePath: fullPath });
  }
  return queued;
}

function applyExtractedMetadata(baseDef: CardDefinition, ext: ExtractedCard): CardDefinition {
  const isSentinel = /sentinel|\bpg\b|perfect guard/i.test(`${ext.name} ${ext.verbatimText}`);
  return CardDefinitionSchema.parse({
    ...baseDef,
    name: ext.name,
    grade: ext.grade,
    power: ext.power,
    shield: ext.shield,
    critical: ext.critical,
    clan: ext.clan ?? undefined,
    clans: ext.clan ? [ext.clan] : baseDef.clans,
    nation: ext.nation ?? undefined,
    nations: ext.nation ? [ext.nation] : baseDef.nations,
    race: ext.race ?? baseDef.race,
    mainType: ext.mainType,
    subType: ext.subType,
    triggerIcon: ext.triggerIcon,
    triggerPower: ext.triggerPower,
    skillIcon: ext.skillIcon,
    specialIcon: ext.specialIcon,
    fighterIcon: ext.fighterIcon,
    collectionNumber: ext.collectionNumber ?? baseDef.collectionNumber,
    verbatimText: ext.verbatimText,
    flavorText: ext.flavorText ?? baseDef.flavorText,
    isSentinel: isSentinel || baseDef.isSentinel,
  });
}

/**
 * Runs extraction stages (image_prep -> extract -> compare_extract -> awaiting_source_confirm).
 * Applies extracted metadata to the card definition when Gemini responds or `applyMetadata` is requested.
 */
export async function processExtractionStages(
  db: VanguardDb,
  cardId: string,
  processedImagesDir: string,
  hintText = '',
  opts?: { applyMetadata?: boolean },
): Promise<{
  stage: string;
  agreed: boolean;
  aiProvider: 'gemini' | 'mock-offline';
  extracted: ExtractedCard | null;
}> {
  const cardRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  if (!cardRow) throw new Error(`Card ${cardId} not found`);
  const def = JSON.parse(cardRow.definitionJson) as CardDefinition;
  const now = new Date().toISOString();

  const imagePaths: string[] = [];
  let croppedPath: string | null = null;
  if (def.imagePath && fs.existsSync(def.imagePath)) {
    const prep = await prepareCardImage(def.imagePath, processedImagesDir);
    imagePaths.push(prep.normalizedPath, prep.textCropPath);
    croppedPath = prep.textCropPath;
  }

  const [extA, extB] = await Promise.all([
    runExtractorA(db, cardId, imagePaths, hintText || def.verbatimText),
    runExtractorB(db, cardId, imagePaths, hintText || def.verbatimText),
  ]);

  const latestExtractRun = db
    .select()
    .from(agentRunsTable)
    .where(eq(agentRunsTable.cardId, cardId))
    .orderBy(desc(agentRunsTable.createdAt))
    .get();
  const aiProvider: 'gemini' | 'mock-offline' =
    latestExtractRun?.provider === 'gemini' ? 'gemini' : 'mock-offline';

  let agreed = false;
  let adjudicationJson: string | null = null;
  let candidateText = hintText || def.verbatimText;
  let chosenExtracted: ExtractedCard | null = extA ?? extB;

  if (extA && extB) {
    const cmp = compareExtractions(extA, extB);
    agreed = cmp.agreed;
    candidateText = extA.verbatimText;
    chosenExtracted = extA;
    if (!agreed) {
      const adj = await runTextAdjudicator(db, cardId, imagePaths, extA, extB);
      if (adj) {
        adjudicationJson = JSON.stringify(adj);
        candidateText = adj.proposedCard.verbatimText;
        chosenExtracted = adj.proposedCard;
      }
    }
  }

  const sourceHash = sha256Hex(candidateText);
  db.insert(cardSourcesTable)
    .values({
      id: `src-${cardId}-${Date.now()}`,
      cardId,
      verbatimText: candidateText,
      imagePath: def.imagePath ?? null,
      croppedImagePath: croppedPath,
      sourceHash,
      extractedAJson: extA ? JSON.stringify(extA) : null,
      extractedBJson: extB ? JSON.stringify(extB) : null,
      adjudicationJson,
      createdAt: now,
    })
    .run();

  if (chosenExtracted && (opts?.applyMetadata || aiProvider === 'gemini')) {
    const updatedDef = applyExtractedMetadata(def, chosenExtracted);
    db.update(cardsTable)
      .set({
        name: updatedDef.name,
        grade: updatedDef.grade,
        power: updatedDef.power,
        shield: updatedDef.shield,
        critical: updatedDef.critical,
        clan: updatedDef.clan ?? null,
        nation: updatedDef.nation ?? null,
        currentSourceHash: sourceHash,
        definitionJson: JSON.stringify(updatedDef),
        updatedAt: now,
      })
      .where(eq(cardsTable.id, cardId))
      .run();
  }

  db.update(jobsTable)
    .set({ stage: 'awaiting_source_confirm', updatedAt: now })
    .where(eq(jobsTable.cardId, cardId))
    .run();

  return { stage: 'awaiting_source_confirm', agreed, aiProvider, extracted: chosenExtracted };
}

/**
 * Human confirms source text (Section 6 step 4). Updates sourceHash and triggers compile/verify/test.
 * Automatically reverts 'verified' status if sourceHash changed!
 */
export async function confirmSourceAndCompile(
  db: VanguardDb,
  cardId: string,
  confirmedText: string,
  confirmedBy: string,
  updatedFields?: Partial<CardDefinition>,
): Promise<{ status: string; tier: ConfidenceTier; stage: string }> {
  const cardRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  if (!cardRow) throw new Error(`Card ${cardId} not found`);

  const now = new Date().toISOString();
  const prevDef = JSON.parse(cardRow.definitionJson) as CardDefinition;
  const sourceHash = sha256Hex(confirmedText);

  const mergedDef: CardDefinition = {
    ...prevDef,
    ...updatedFields,
    verbatimText: confirmedText,
    sourceHash,
    // Revert verified status if source changed (Build Guide Section 12)
    status: cardRow.currentSourceHash !== sourceHash ? 'draft' : prevDef.status,
  };

  db.insert(cardSourcesTable)
    .values({
      id: `src-${cardId}-${Date.now()}`,
      cardId,
      verbatimText: confirmedText,
      imagePath: mergedDef.imagePath ?? null,
      sourceHash,
      confirmedBy,
      confirmedAt: now,
      createdAt: now,
    })
    .run();

  db.update(cardsTable)
    .set({
      name: mergedDef.name,
      grade: mergedDef.grade,
      power: mergedDef.power,
      shield: mergedDef.shield,
      critical: mergedDef.critical,
      clan: mergedDef.clan ?? null,
      nation: mergedDef.nation ?? null,
      status: 'draft',
      currentSourceHash: sourceHash,
      definitionJson: JSON.stringify(mergedDef),
      updatedAt: now,
    })
    .where(eq(cardsTable.id, cardId))
    .run();

  return runCompileVerifyTestPipeline(db, cardId);
}

/**
 * Deterministic compile -> gates -> repair loop (max 3) -> back-translate -> verify -> test.
 */
/**
 * Unified Single-AI Card Scan + Deterministic Software Verification Loop.
 * - Spawns EXACTLY ONE AI call per attempt (NO verifying AI agents!).
 * - Runs strict CR 4.59 software rules + Zod schema + engine dry-run tests.
 * - If software detects ANY violation, loops up to 3 attempts feeding exact errors back to the AI.
 * - If still invalid after 3 attempts, marks the card blocked with clear `needsRescan: true` reason.
 */
export async function scanCardWithSingleAiLoop(
  db: VanguardDb,
  cardId: string,
  processedImagesDir: string,
): Promise<{
  ok: boolean;
  status: string;
  tier: ConfidenceTier;
  stage: string;
  needsRescan: boolean;
  rescanReason?: string;
  errors: string[];
  attempts: number;
  aiProvider: 'gemini' | 'mock-offline';
  card: CardDefinition;
}> {
  const cardRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  if (!cardRow) throw new Error(`Card ${cardId} not found`);
  const baseDef = JSON.parse(cardRow.definitionJson) as CardDefinition;
  const now = new Date().toISOString();

  const imagePaths: string[] = [];
  let croppedPath: string | null = null;
  if (baseDef.imagePath && fs.existsSync(baseDef.imagePath)) {
    const prep = await prepareCardImage(baseDef.imagePath, processedImagesDir);
    imagePaths.push(prep.normalizedPath, prep.textCropPath);
    croppedPath = prep.textCropPath;
  }

  let attempt = 0;
  let repairFeedback: string | undefined;
  let lastErrors: string[] = [];
  let lastProvider: 'gemini' | 'mock-offline' = 'mock-offline';
  let lastResult: SingleCardScanResult | null = null;
  let passedDef: CardDefinition | null = null;
  let passedEffectHash = '';
  let lastTests: ReturnType<typeof generateAndRunCardTests> = [];

  while (attempt < MAX_REPAIR_ROUNDS) {
    attempt += 1;
    const aiRes = await runSingleCardAgent({
      db,
      cardId,
      imagePaths,
      hintName: path.basename(baseDef.imagePath ?? baseDef.name),
      hintText: baseDef.verbatimText,
      repairFeedback,
    });
    lastProvider = aiRes.provider;

    if (!aiRes.output) {
      lastErrors = [aiRes.error ?? 'AI returned invalid or empty JSON.'];
      repairFeedback = lastErrors.join('\n');
      db.insert(compileRunsTable)
        .values({
          id: `cmp-${cardId}-${attempt}-${Date.now()}`,
          cardId,
          round: attempt,
          compileAJson: aiRes.rawOutput,
          compileBJson: '{}',
          agreed: false,
          diffsJson: '[]',
          schemaErrorsJson: JSON.stringify(lastErrors),
          createdAt: now,
        })
        .run();
      continue;
    }

    lastResult = aiRes.output;
    const swCheck = validateCardSoftwareRules(aiRes.output);
    const blockedByPrimitive = swCheck.blockedByPrimitive;

    const candidateDef: CardDefinition = CardDefinitionSchema.parse({
      ...baseDef,
      name: aiRes.output.name,
      grade: aiRes.output.grade,
      power: aiRes.output.power,
      shield: aiRes.output.shield,
      critical: aiRes.output.critical,
      clan: aiRes.output.clan ?? undefined,
      clans: aiRes.output.clan ? [aiRes.output.clan] : baseDef.clans,
      nation: aiRes.output.nation ?? undefined,
      nations: aiRes.output.nation ? [aiRes.output.nation] : baseDef.nations,
      race: aiRes.output.race ?? baseDef.race,
      mainType: aiRes.output.mainType,
      subType: aiRes.output.subType,
      triggerIcon: aiRes.output.triggerIcon,
      triggerPower: aiRes.output.triggerPower,
      skillIcon: aiRes.output.skillIcon,
      specialIcon: aiRes.output.specialIcon,
      fighterIcon: aiRes.output.fighterIcon,
      collectionNumber: aiRes.output.collectionNumber ?? baseDef.collectionNumber,
      additionalNames: aiRes.output.additionalNames ?? baseDef.additionalNames,
      verbatimText: aiRes.output.verbatimText,
      flavorText: aiRes.output.flavorText ?? baseDef.flavorText,
      eraIcon: aiRes.output.eraIcon ?? baseDef.eraIcon,
      isSentinel: aiRes.output.isSentinel,
      isRegalisPiece: aiRes.output.isRegalisPiece ?? baseDef.isRegalisPiece,
      isAceUnit: aiRes.output.isAceUnit ?? baseDef.isAceUnit,
      isFlag: aiRes.output.isFlag ?? baseDef.isFlag,
      maxCopiesInDeck: aiRes.output.maxCopiesInDeck ?? baseDef.maxCopiesInDeck,
      deckSizeOverride: aiRes.output.deckSizeOverride ?? baseDef.deckSizeOverride,
      isDeckRuleOnly: aiRes.output.isDeckRuleOnly ?? baseDef.isDeckRuleOnly,
      isCalamity: aiRes.output.isCalamity ?? baseDef.isCalamity,
      isBlessing: aiRes.output.isBlessing ?? baseDef.isBlessing,
      isTrainingEquipment: aiRes.output.isTrainingEquipment ?? baseDef.isTrainingEquipment,
      isBuddyMonster: aiRes.output.isBuddyMonster ?? baseDef.isBuddyMonster,
      enablesStrideInStandard: aiRes.output.enablesStrideInStandard ?? baseDef.enablesStrideInStandard,
      grantsEnergyGenerator: aiRes.output.grantsEnergyGenerator ?? baseDef.grantsEnergyGenerator,
      abilities: aiRes.output.abilities,
      needsPrimitive: aiRes.output.needsPrimitive,
      sourceHash: sha256Hex(aiRes.output.verbatimText),
      effectHash: sha256Hex(JSON.stringify(aiRes.output.abilities)),
    });

    const engineTests = swCheck.passed ? generateAndRunCardTests(candidateDef) : [];
    const failedTests = engineTests.filter((t) => !t.passed);
    lastTests = engineTests;

    const roundErrors = [
      ...swCheck.errors,
      ...failedTests.map((t) => `Engine test failed (${t.testName}): ${t.details}`),
    ];

    db.insert(compileRunsTable)
      .values({
        id: `cmp-${cardId}-${attempt}-${Date.now()}`,
        cardId,
        round: attempt,
        compileAJson: JSON.stringify(aiRes.output),
        compileBJson: '{"verifier":"software-only"}',
        agreed: roundErrors.length === 0,
        diffsJson: '[]',
        schemaErrorsJson: JSON.stringify(roundErrors),
        createdAt: now,
      })
      .run();

    if (roundErrors.length === 0) {
      passedDef = candidateDef;
      passedEffectHash = candidateDef.effectHash;
      lastErrors = [];
      break;
    }

    lastErrors = roundErrors;
    repairFeedback = roundErrors.join('\n');
    if (blockedByPrimitive) break;
  }

  // Persist source & deterministic back-translation
  const finalDefBase = passedDef ?? (lastResult ? applyExtractedMetadata(baseDef, lastResult) : baseDef);
  const srcHash = sha256Hex(finalDefBase.verbatimText);
  db.insert(cardSourcesTable)
    .values({
      id: `src-${cardId}-${Date.now()}`,
      cardId,
      verbatimText: finalDefBase.verbatimText,
      imagePath: finalDefBase.imagePath ?? null,
      croppedImagePath: croppedPath,
      sourceHash: srcHash,
      extractedAJson: lastResult ? JSON.stringify(lastResult) : null,
      extractedBJson: null,
      confirmedBy: 'single-ai-software-verified',
      confirmedAt: now,
      createdAt: now,
    })
    .run();

  const backTranslated = runDeterministicBackTranslation(finalDefBase.abilities);
  const effHash = passedEffectHash || sha256Hex(JSON.stringify(finalDefBase.abilities));
  db.insert(effectDefsTable)
    .values({
      id: `eff-${cardId}-${Date.now()}`,
      cardId,
      sourceHash: srcHash,
      effectHash: effHash,
      effectJson: JSON.stringify(finalDefBase.abilities),
      backTranslationJson: JSON.stringify(backTranslated),
      compilerName: 'single-card-ai',
      promptVersion: 'single-card-v1',
      createdAt: now,
    })
    .run();

  for (const t of lastTests) {
    db.insert(generatedTestsTable)
      .values({
        id: `gt-${cardId}-${Date.now()}-${Math.random()}`,
        cardId,
        effectHash: effHash,
        testName: t.testName,
        kind: t.kind,
        passed: t.passed,
        details: t.details,
        createdAt: now,
      })
      .run();
  }

  if (passedDef) {
    const testRunId = `sw-tr-${Date.now()}`;
    const verifiedDef: CardDefinition = {
      ...passedDef,
      status: 'verified',
      verifiedBy: 'software-verifier',
      verifiedAt: now,
      testRunId,
    };
    const tier: ConfidenceTier = attempt === 1 ? 'green' : 'amber';
    db.insert(verificationsTable)
      .values({
        id: `ver-${cardId}-${Date.now()}`,
        cardId,
        sourceHash: srcHash,
        effectHash: effHash,
        verifierName: 'software-verifier',
        testRunId,
        rulesVersion: '4.59',
        verifiedAt: now,
      })
      .run();
    db.update(cardsTable)
      .set({
        name: verifiedDef.name,
        grade: verifiedDef.grade,
        power: verifiedDef.power,
        shield: verifiedDef.shield,
        critical: verifiedDef.critical,
        clan: verifiedDef.clan ?? null,
        nation: verifiedDef.nation ?? null,
        status: 'verified',
        confidenceTier: tier,
        currentSourceHash: srcHash,
        currentEffectHash: effHash,
        definitionJson: JSON.stringify(verifiedDef),
        updatedAt: now,
      })
      .where(eq(cardsTable.id, cardId))
      .run();
    db.update(jobsTable)
      .set({ stage: 'verified', repairRounds: attempt, lastError: null, updatedAt: now })
      .where(eq(jobsTable.cardId, cardId))
      .run();

    return {
      ok: true,
      status: 'verified',
      tier,
      stage: 'verified',
      needsRescan: false,
      errors: [],
      attempts: attempt,
      aiProvider: lastProvider,
      card: verifiedDef,
    };
  }

  // Failed after loop -> report clearly to player to scan again
  const rescanReason = `AI output failed CR 4.59 software checks after ${attempt} attempt(s): ${lastErrors[0] ?? 'Invalid card data.'}. Please scan the image again or edit manually.`;
  const blockedDef: CardDefinition = {
    ...finalDefBase,
    abilities: lastResult?.abilities ?? finalDefBase.abilities,
    needsPrimitive: lastResult?.needsPrimitive ?? [],
    status: 'blocked',
    sourceHash: srcHash,
    effectHash: effHash,
  };
  for (const errText of lastErrors) {
    db.insert(verifierFindingsTable)
      .values({
        id: `vf-sw-${cardId}-${Date.now()}-${Math.random()}`,
        cardId,
        effectHash: effHash,
        verifierRole: 'software_validator',
        clauseIndex: 0,
        quotedSourcePhrase: errText,
        severity: 'high',
        detailsJson: JSON.stringify({ error: errText, attempts: attempt }),
        createdAt: now,
      })
      .run();
  }
  db.update(cardsTable)
    .set({
      name: blockedDef.name,
      grade: blockedDef.grade,
      power: blockedDef.power,
      shield: blockedDef.shield,
      critical: blockedDef.critical,
      clan: blockedDef.clan ?? null,
      nation: blockedDef.nation ?? null,
      status: 'blocked',
      confidenceTier: 'red',
      currentSourceHash: srcHash,
      currentEffectHash: effHash,
      definitionJson: JSON.stringify(blockedDef),
      updatedAt: now,
    })
    .where(eq(cardsTable.id, cardId))
    .run();
  db.update(jobsTable)
    .set({ stage: 'blocked', repairRounds: attempt, lastError: rescanReason, updatedAt: now })
    .where(eq(jobsTable.cardId, cardId))
    .run();

  return {
    ok: false,
    status: 'blocked',
    tier: 'red',
    stage: 'blocked',
    needsRescan: true,
    rescanReason,
    errors: lastErrors,
    attempts: attempt,
    aiProvider: lastProvider,
    card: blockedDef,
  };
}

/**
 * Single-AI compile + deterministic software CR 4.59 validation + engine tests (NO verifying AI agents!).
 */
export async function runCompileVerifyTestPipeline(
  db: VanguardDb,
  cardId: string,
): Promise<{ status: string; tier: ConfidenceTier; stage: string; needsRescan?: boolean; errors?: string[] }> {
  const cardRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  if (!cardRow) throw new Error(`Card ${cardId} not found`);
  const def = JSON.parse(cardRow.definitionJson) as CardDefinition;
  const now = new Date().toISOString();

  let round = 0;
  let repairFeedback: string | undefined;
  let chosenResult: SingleCardScanResult | null = null;
  let lastErrors: string[] = [];
  let blockedByPrimitive = false;
  let lastTests: ReturnType<typeof generateAndRunCardTests> = [];

  while (round < MAX_REPAIR_ROUNDS) {
    round += 1;
    const aiRes = await runSingleCardAgent({
      db,
      cardId,
      imagePaths: [],
      hintName: def.name,
      hintText: def.verbatimText,
      repairFeedback,
    });

    if (!aiRes.output) {
      lastErrors = [aiRes.error ?? 'Single AI failed to produce valid JSON.'];
      repairFeedback = lastErrors.join('\n');
      continue;
    }

    // Preserve user-confirmed metadata when re-compiling text-only edits
    const candidateMerged: SingleCardScanResult = {
      ...aiRes.output,
      name: def.name,
      grade: def.grade,
      power: def.power,
      shield: def.shield,
      critical: def.critical,
      clan: def.clan ?? null,
      nation: def.nation ?? null,
      race: def.race ?? null,
      mainType: def.mainType,
      subType: def.subType,
      triggerIcon: def.triggerIcon,
      triggerPower: def.triggerPower,
      skillIcon: def.skillIcon,
      specialIcon: def.specialIcon,
      fighterIcon: def.fighterIcon,
      collectionNumber: def.collectionNumber ?? null,
      additionalNames: def.additionalNames,
      eraIcon: def.eraIcon,
      verbatimText: def.verbatimText,
      flavorText: def.flavorText ?? null,
      isSentinel: def.isSentinel,
      isRegalisPiece: def.isRegalisPiece,
      isAceUnit: def.isAceUnit,
      isFlag: def.isFlag,
      maxCopiesInDeck: def.maxCopiesInDeck,
      deckSizeOverride: def.deckSizeOverride,
      isDeckRuleOnly: def.isDeckRuleOnly,
      isCalamity: def.isCalamity,
      isBlessing: def.isBlessing,
      isTrainingEquipment: def.isTrainingEquipment,
      isBuddyMonster: def.isBuddyMonster,
      enablesStrideInStandard: def.enablesStrideInStandard,
      grantsEnergyGenerator: def.grantsEnergyGenerator,
    };

    const sw = validateCardSoftwareRules(candidateMerged);
    blockedByPrimitive = sw.blockedByPrimitive;
    chosenResult = candidateMerged;

    const candidateDef: CardDefinition = {
      ...def,
      abilities: candidateMerged.abilities,
      needsPrimitive: candidateMerged.needsPrimitive,
      effectHash: sha256Hex(JSON.stringify(candidateMerged.abilities)),
    };
    const tests = sw.passed ? generateAndRunCardTests(candidateDef) : [];
    const failedTests = tests.filter((t) => !t.passed);
    lastTests = tests;

    const errs = [
      ...sw.errors,
      ...failedTests.map((t) => `Engine test failed (${t.testName}): ${t.details}`),
    ];

    db.insert(compileRunsTable)
      .values({
        id: `cmp-${cardId}-${round}-${Date.now()}`,
        cardId,
        round,
        compileAJson: JSON.stringify(candidateMerged.abilities),
        compileBJson: '{"verifier":"software-only"}',
        agreed: errs.length === 0,
        diffsJson: '[]',
        schemaErrorsJson: JSON.stringify(errs),
        createdAt: now,
      })
      .run();

    if (errs.length === 0) {
      lastErrors = [];
      break;
    }
    lastErrors = errs;
    repairFeedback = errs.join('\n');
    if (blockedByPrimitive) break;
  }

  if (!chosenResult || lastErrors.length > 0 || blockedByPrimitive) {
    const errSummary = `Software check failed (${lastErrors.length} error(s)): ${lastErrors[0] ?? 'Compile failed.'}`;
    const blockedDef: CardDefinition = {
      ...def,
      abilities: chosenResult?.abilities ?? [],
      needsPrimitive: chosenResult?.needsPrimitive ?? [],
      status: 'blocked',
      effectHash: sha256Hex(JSON.stringify(chosenResult?.abilities ?? [])),
    };
    db.update(cardsTable)
      .set({
        status: 'blocked',
        confidenceTier: 'red',
        currentEffectHash: blockedDef.effectHash,
        definitionJson: JSON.stringify(blockedDef),
        updatedAt: now,
      })
      .where(eq(cardsTable.id, cardId))
      .run();
    db.update(jobsTable)
      .set({ stage: 'blocked', repairRounds: round, lastError: errSummary, updatedAt: now })
      .where(eq(jobsTable.cardId, cardId))
      .run();
    return { status: 'blocked', tier: 'red', stage: 'blocked', needsRescan: true, errors: lastErrors };
  }

  const effectHash = sha256Hex(JSON.stringify(chosenResult.abilities));
  const backTranslated = runDeterministicBackTranslation(chosenResult.abilities);

  db.insert(effectDefsTable)
    .values({
      id: `eff-${cardId}-${Date.now()}`,
      cardId,
      sourceHash: cardRow.currentSourceHash,
      effectHash,
      effectJson: JSON.stringify(chosenResult.abilities),
      backTranslationJson: JSON.stringify(backTranslated),
      compilerName: 'single-card-ai',
      promptVersion: 'single-card-v1',
      createdAt: now,
    })
    .run();

  for (const t of lastTests) {
    db.insert(generatedTestsTable)
      .values({
        id: `gt-${cardId}-${Date.now()}-${Math.random()}`,
        cardId,
        effectHash,
        testName: t.testName,
        kind: t.kind,
        passed: t.passed,
        details: t.details,
        createdAt: now,
      })
      .run();
  }

  const compiledDef: CardDefinition = {
    ...def,
    abilities: chosenResult.abilities,
    needsPrimitive: [],
    status: 'compiled',
    effectHash,
  };
  const tier: ConfidenceTier = round > 1 ? 'amber' : 'green';

  db.update(cardsTable)
    .set({
      status: 'compiled',
      confidenceTier: tier,
      currentEffectHash: effectHash,
      definitionJson: JSON.stringify(compiledDef),
      updatedAt: now,
    })
    .where(eq(cardsTable.id, cardId))
    .run();

  db.update(jobsTable)
    .set({ stage: 'review_queue', repairRounds: round, lastError: null, updatedAt: now })
    .where(eq(jobsTable.cardId, cardId))
    .run();

  return { status: 'compiled', tier, stage: 'review_queue', needsRescan: false, errors: [] };
}

/**
 * Human-only verification gate (Build Guide Section 4 & 11).
 * Refuses verification unless every deterministic gate is green and zero tests failed!
 */
export function verifyCardByHuman(
  db: VanguardDb,
  cardId: string,
  verifierName: string,
): { verified: boolean; error?: string } {
  const cardRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  if (!cardRow) return { verified: false, error: 'Card not found' };
  const def = JSON.parse(cardRow.definitionJson) as CardDefinition;

  if (def.needsPrimitive.length > 0) {
    return { verified: false, error: 'Cannot verify card with unresolved needsPrimitive requests.' };
  }
  const tests = db
    .select()
    .from(generatedTestsTable)
    .where(eq(generatedTestsTable.cardId, cardId))
    .all()
    .filter((t) => t.effectHash === cardRow.currentEffectHash);

  if (tests.length === 0 || tests.some((t) => !t.passed)) {
    return { verified: false, error: 'All generated tests for current effect version must pass before verification.' };
  }

  const now = new Date().toISOString();
  const testRunId = `tr-${Date.now()}`;
  const verifiedDef: CardDefinition = {
    ...def,
    status: 'verified',
    verifiedBy: verifierName,
    verifiedAt: now,
    testRunId,
  };

  db.insert(verificationsTable)
    .values({
      id: `ver-${cardId}-${Date.now()}`,
      cardId,
      sourceHash: cardRow.currentSourceHash,
      effectHash: cardRow.currentEffectHash,
      verifierName,
      testRunId,
      rulesVersion: cardRow.rulesVersion,
      verifiedAt: now,
    })
    .run();

  db.update(cardsTable)
    .set({
      status: 'verified',
      definitionJson: JSON.stringify(verifiedDef),
      updatedAt: now,
    })
    .where(eq(cardsTable.id, cardId))
    .run();

  db.update(jobsTable)
    .set({ stage: 'verified', updatedAt: now })
    .where(eq(jobsTable.cardId, cardId))
    .run();

  return { verified: true };
}

export function setCardManualOrBlocked(
  db: VanguardDb,
  cardId: string,
  targetStatus: 'manual' | 'blocked' | 'draft',
): void {
  const cardRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  if (!cardRow) return;
  const now = new Date().toISOString();
  const def = JSON.parse(cardRow.definitionJson) as CardDefinition;
  def.status = targetStatus;
  if (targetStatus !== 'blocked') {
    def.needsPrimitive = [];
  }
  db.update(cardsTable)
    .set({ status: targetStatus, definitionJson: JSON.stringify(def), updatedAt: now })
    .where(eq(cardsTable.id, cardId))
    .run();
  db.update(jobsTable)
    .set({
      stage: targetStatus === 'draft' ? 'review_queue' : targetStatus,
      lastError: targetStatus === 'blocked' ? 'Blocked by reviewer' : null,
      updatedAt: now,
    })
    .where(eq(jobsTable.cardId, cardId))
    .run();
}

export async function unblockCard(
  db: VanguardDb,
  cardId: string,
  target: 'manual' | 'draft' | 'rerun' = 'manual',
): Promise<{ ok: boolean; status: string; stage: string; error?: string }> {
  const cardRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  if (!cardRow) return { ok: false, status: 'blocked', stage: 'blocked', error: 'Card not found' };

  if (target === 'rerun') {
    const def = JSON.parse(cardRow.definitionJson) as CardDefinition;
    def.status = 'draft';
    def.needsPrimitive = [];
    const now = new Date().toISOString();
    db.update(cardsTable)
      .set({ status: 'draft', definitionJson: JSON.stringify(def), updatedAt: now })
      .where(eq(cardsTable.id, cardId))
      .run();
    db.update(jobsTable)
      .set({ lastError: null, stage: 'compile', updatedAt: now })
      .where(eq(jobsTable.cardId, cardId))
      .run();
    const res = await runCompileVerifyTestPipeline(db, cardId);
    return { ok: true, status: res.status, stage: res.stage };
  }

  setCardManualOrBlocked(db, cardId, target);
  return {
    ok: true,
    status: target,
    stage: target === 'draft' ? 'review_queue' : target,
  };
}

export interface SimpleCardInput {
  id?: string;
  name: string;
  additionalNames?: string[];
  grade: number;
  power: number;
  shield: number | null;
  critical?: number;
  clan?: string;
  nation?: string;
  race?: string;
  mainType?: CardDefinition['mainType'];
  subType?: CardDefinition['subType'];
  triggerIcon?: CardDefinition['triggerIcon'];
  triggerPower?: number;
  skillIcon?: CardDefinition['skillIcon'];
  specialIcon?: CardDefinition['specialIcon'];
  eraIcon?: CardDefinition['eraIcon'];
  collectionNumber?: string;
  isSentinel?: boolean;
  isRegalisPiece?: boolean;
  isAceUnit?: boolean;
  isFlag?: boolean;
  maxCopiesInDeck?: number;
  deckSizeOverride?: number;
  isDeckRuleOnly?: boolean;
  isCalamity?: boolean;
  isBlessing?: boolean;
  isTrainingEquipment?: boolean;
  isBuddyMonster?: boolean;
  enablesStrideInStandard?: boolean;
  grantsEnergyGenerator?: boolean;
  verbatimText?: string;
  imagePath?: string;
}

export async function createOrSaveCardSimple(
  db: VanguardDb,
  input: SimpleCardInput,
  mode: 'manual' | 'compile' = 'manual',
  confirmedBy = 'human-editor',
): Promise<{ card: CardDefinition; status: string; tier: ConfidenceTier; stage: string }> {
  const now = new Date().toISOString();
  const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'card';
  const cardId = input.id?.trim() || `card-${slug}-${Date.now().toString(36)}`;
  const existing = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
  const prevDef = existing ? (JSON.parse(existing.definitionJson) as CardDefinition) : undefined;

  const text = (input.verbatimText ?? prevDef?.verbatimText ?? '').trim();
  const sourceHash = sha256Hex(text);
  const nextStatus: CardDefinition['status'] = mode === 'manual' ? 'manual' : 'draft';

  const parsed = CardDefinitionSchema.parse({
    ...(prevDef ?? {}),
    id: cardId,
    name: input.name.trim(),
    additionalNames: input.additionalNames ?? prevDef?.additionalNames ?? [],
    grade: input.grade,
    power: input.power,
    shield: input.shield,
    critical: input.critical ?? prevDef?.critical ?? 1,
    clan: input.clan !== undefined ? (input.clan.trim() || undefined) : prevDef?.clan,
    clans: input.clan !== undefined ? (input.clan.trim() ? [input.clan.trim()] : []) : (prevDef?.clans ?? []),
    nation: input.nation !== undefined ? (input.nation.trim() || undefined) : prevDef?.nation,
    nations: input.nation !== undefined ? (input.nation.trim() ? [input.nation.trim()] : []) : (prevDef?.nations ?? []),
    race: input.race?.trim() || prevDef?.race || undefined,
    mainType: input.mainType ?? prevDef?.mainType ?? 'unit',
    subType: input.subType ?? prevDef?.subType ?? (input.triggerIcon ? 'trigger' : input.grade >= 4 ? 'G' : 'normal'),
    triggerIcon: input.triggerIcon ?? null,
    triggerPower:
      input.triggerPower ??
      (input.triggerIcon === 'over' ? 100000000 : input.triggerIcon === 'stand' ? 5000 : input.triggerIcon ? 10000 : 0),
    skillIcon:
      input.skillIcon !== undefined
        ? input.skillIcon
        : input.mainType === 'rideDeckCrest' || input.mainType === 'order' || input.mainType === 'crest'
          ? null
          : input.grade === 4
            ? 'tripleDrive'
            : input.grade === 3
              ? 'twinDrive'
              : input.grade === 2
                ? 'intercept'
                : 'boost',
    specialIcon: input.specialIcon ?? null,
    eraIcon: input.eraIcon !== undefined ? input.eraIcon : (prevDef?.eraIcon ?? null),
    collectionNumber: input.collectionNumber !== undefined ? (input.collectionNumber.trim() || undefined) : prevDef?.collectionNumber,
    isSentinel: input.isSentinel ?? /sentinel|\bpg\b/i.test(`${input.name} ${text}`),
    isRegalisPiece: input.isRegalisPiece ?? prevDef?.isRegalisPiece ?? false,
    isAceUnit: input.isAceUnit ?? (input.specialIcon === 'aceUnit' || prevDef?.isAceUnit || false),
    isFlag: input.isFlag ?? prevDef?.isFlag ?? false,
    maxCopiesInDeck: input.maxCopiesInDeck ?? prevDef?.maxCopiesInDeck,
    deckSizeOverride: input.deckSizeOverride ?? prevDef?.deckSizeOverride,
    isDeckRuleOnly: input.isDeckRuleOnly ?? prevDef?.isDeckRuleOnly,
    isCalamity: input.isCalamity ?? prevDef?.isCalamity,
    isBlessing: input.isBlessing ?? prevDef?.isBlessing,
    isTrainingEquipment: input.isTrainingEquipment ?? prevDef?.isTrainingEquipment,
    isBuddyMonster: input.isBuddyMonster ?? prevDef?.isBuddyMonster,
    enablesStrideInStandard: input.enablesStrideInStandard ?? prevDef?.enablesStrideInStandard,
    grantsEnergyGenerator:
      input.grantsEnergyGenerator ??
      (input.name.trim().toLowerCase() === 'energy generator' || prevDef?.grantsEnergyGenerator),
    verbatimText: text,
    imagePath: input.imagePath ?? prevDef?.imagePath,
    needsPrimitive: mode === 'manual' ? [] : prevDef?.needsPrimitive ?? [],
    status: nextStatus,
    sourceHash,
  });

  if (existing) {
    db.update(cardsTable)
      .set({
        name: parsed.name,
        grade: parsed.grade,
        power: parsed.power,
        shield: parsed.shield,
        critical: parsed.critical,
        clan: parsed.clan ?? null,
        nation: parsed.nation ?? null,
        status: nextStatus,
        confidenceTier: mode === 'manual' ? 'amber' : 'red',
        currentSourceHash: sourceHash,
        definitionJson: JSON.stringify(parsed),
        updatedAt: now,
      })
      .where(eq(cardsTable.id, cardId))
      .run();
    db.update(jobsTable)
      .set({
        stage: mode === 'manual' ? 'manual' : 'compile',
        lastError: null,
        updatedAt: now,
      })
      .where(eq(jobsTable.cardId, cardId))
      .run();
  } else {
    db.insert(cardsTable)
      .values({
        id: cardId,
        name: parsed.name,
        grade: parsed.grade,
        power: parsed.power,
        shield: parsed.shield,
        critical: parsed.critical,
        clan: parsed.clan ?? null,
        nation: parsed.nation ?? null,
        status: nextStatus,
        confidenceTier: mode === 'manual' ? 'amber' : 'red',
        rulesVersion: '4.59',
        currentSourceHash: sourceHash,
        currentEffectHash: '',
        definitionJson: JSON.stringify(parsed),
        updatedAt: now,
      })
      .run();
    db.insert(jobsTable)
      .values({
        id: `job-${cardId}`,
        cardId,
        stage: mode === 'manual' ? 'manual' : 'queued',
        repairRounds: 0,
        updatedAt: now,
        createdAt: now,
      })
      .run();
  }

  db.insert(cardSourcesTable)
    .values({
      id: `src-${cardId}-${Date.now()}`,
      cardId,
      verbatimText: text,
      imagePath: parsed.imagePath ?? null,
      sourceHash,
      confirmedBy,
      confirmedAt: now,
      createdAt: now,
    })
    .run();

  if (mode === 'compile') {
    const res = await runCompileVerifyTestPipeline(db, cardId);
    const updatedRow = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get()!;
    return {
      card: JSON.parse(updatedRow.definitionJson) as CardDefinition,
      status: res.status,
      tier: res.tier,
      stage: res.stage,
    };
  }

  return {
    card: parsed,
    status: 'manual',
    tier: 'amber',
    stage: 'manual',
  };
}
