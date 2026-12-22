import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const rulesVersions = sqliteTable('rules_versions', {
  version: text('version').primaryKey(),
  lastUpdated: text('last_updated').notNull(),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

export const rulesTable = sqliteTable('rules', {
  id: text('id').primaryKey(),
  parent: text('parent'),
  section: text('section').notNull(),
  title: text('title').notNull(),
  text: text('text').notNull(),
  page: integer('page').notNull(),
  rulesVersion: text('rules_version').notNull(),
  formatsJson: text('formats_json').notNull(),
  module: text('module').notNull(),
  status: text('status').notNull(),
  implementingFilesJson: text('implementing_files_json').notNull().default('[]'),
  testFilesJson: text('test_files_json').notNull().default('[]'),
  rulingsJson: text('rulings_json').notNull().default('[]'),
  notes: text('notes').notNull().default(''),
});

export const cardsTable = sqliteTable('cards', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  grade: integer('grade').notNull(),
  power: integer('power').notNull(),
  shield: integer('shield'),
  critical: integer('critical').notNull().default(1),
  clan: text('clan'),
  nation: text('nation'),
  status: text('status').notNull().default('draft'), // draft | compiled | verified | blocked | manual
  confidenceTier: text('confidence_tier').notNull().default('red'), // green | amber | red
  rulesVersion: text('rules_version').notNull().default('4.59'),
  currentSourceHash: text('current_source_hash').notNull().default(''),
  currentEffectHash: text('current_effect_hash').notNull().default(''),
  definitionJson: text('definition_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const cardSourcesTable = sqliteTable('card_sources', {
  id: text('id').primaryKey(),
  cardId: text('card_id').notNull(),
  verbatimText: text('verbatim_text').notNull(),
  imagePath: text('image_path'),
  croppedImagePath: text('cropped_image_path'),
  sourceHash: text('source_hash').notNull(),
  extractedAJson: text('extracted_a_json'),
  extractedBJson: text('extracted_b_json'),
  adjudicationJson: text('adjudication_json'),
  confirmedBy: text('confirmed_by'),
  confirmedAt: text('confirmed_at'),
  createdAt: text('created_at').notNull(),
});

export const effectDefsTable = sqliteTable('effect_defs', {
  id: text('id').primaryKey(),
  cardId: text('card_id').notNull(),
  sourceHash: text('source_hash').notNull(),
  effectHash: text('effect_hash').notNull(),
  effectJson: text('effect_json').notNull(),
  backTranslationJson: text('back_translation_json').notNull(),
  compilerName: text('compiler_name').notNull(),
  promptVersion: text('prompt_version').notNull(),
  createdAt: text('created_at').notNull(),
});

export const agentRunsTable = sqliteTable('agent_runs', {
  id: text('id').primaryKey(),
  cardId: text('card_id').notNull(),
  role: text('role').notNull(), // extractorA | extractorB | adjudicator | compilerA | compilerB | semanticVerifier | redTeamVerifier | rulesReferee
  provider: text('provider').notNull(), // gemini | mock-offline
  modelName: text('model_name').notNull(),
  modelVersion: text('model_version').notNull(),
  promptVersion: text('prompt_version').notNull(),
  inputHash: text('input_hash').notNull(),
  rawOutput: text('raw_output').notNull(),
  validatedOutputJson: text('validated_output_json'),
  tokensUsed: integer('tokens_used').notNull().default(0),
  costUsd: real('cost_usd').notNull().default(0),
  latencyMs: integer('latency_ms').notNull().default(0),
  outcome: text('outcome').notNull(), // ok | invalid_schema | error | cached
  createdAt: text('created_at').notNull(),
});

export const jobsTable = sqliteTable('jobs', {
  id: text('id').primaryKey(),
  cardId: text('card_id').notNull(),
  stage: text('stage').notNull(),
  repairRounds: integer('repair_rounds').notNull().default(0),
  lastError: text('last_error'),
  lockedUntil: text('locked_until'),
  updatedAt: text('updated_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const compileRunsTable = sqliteTable('compile_runs', {
  id: text('id').primaryKey(),
  cardId: text('card_id').notNull(),
  round: integer('round').notNull(),
  compileAJson: text('compile_a_json').notNull(),
  compileBJson: text('compile_b_json').notNull(),
  agreed: integer('agreed', { mode: 'boolean' }).notNull(),
  diffsJson: text('diffs_json').notNull(),
  schemaErrorsJson: text('schema_errors_json').notNull(),
  createdAt: text('created_at').notNull(),
});

export const verifierFindingsTable = sqliteTable('verifier_findings', {
  id: text('id').primaryKey(),
  cardId: text('card_id').notNull(),
  effectHash: text('effect_hash').notNull(),
  verifierRole: text('verifier_role').notNull(), // semantic | red_team | rules_referee
  clauseIndex: integer('clause_index').notNull().default(0),
  quotedSourcePhrase: text('quoted_source_phrase').notNull(),
  severity: text('severity').notNull(), // low | medium | high
  detailsJson: text('details_json').notNull(),
  resolvedBy: text('resolved_by'),
  createdAt: text('created_at').notNull(),
});

export const generatedTestsTable = sqliteTable('generated_tests', {
  id: text('id').primaryKey(),
  cardId: text('card_id').primaryKey() ? text('card_id').notNull() : text('card_id').notNull(),
  effectHash: text('effect_hash').notNull(),
  testName: text('test_name').notNull(),
  kind: text('kind').notNull(), // positive | missing_condition | unpayable_cost | red_team
  passed: integer('passed', { mode: 'boolean' }).notNull(),
  details: text('details').notNull(),
  createdAt: text('created_at').notNull(),
});

export const verificationsTable = sqliteTable('verifications', {
  id: text('id').primaryKey(),
  cardId: text('card_id').notNull(),
  sourceHash: text('source_hash').notNull(),
  effectHash: text('effect_hash').notNull(),
  verifierName: text('verifier_name').notNull(),
  testRunId: text('test_run_id').notNull(),
  rulesVersion: text('rules_version').notNull(),
  verifiedAt: text('verified_at').notNull(),
});

export const decksTable = sqliteTable('decks', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  format: text('format').notNull(),
  deckJson: text('deck_json').notNull(),
  ownerName: text('owner_name').notNull().default('system'),
  updatedAt: text('updated_at').notNull(),
});

export const usersTable = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  role: text('role').notNull().default('player'),
  createdAt: text('created_at').notNull(),
});

export const matchesTable = sqliteTable('matches', {
  id: text('id').primaryKey(),
  format: text('format').notNull(),
  seed: integer('seed').notNull(),
  strictMode: integer('strict_mode', { mode: 'boolean' }).notNull(),
  p0Name: text('p0_name').notNull(),
  p1Name: text('p1_name').notNull(),
  frozenRegistryJson: text('frozen_registry_json').notNull(),
  setupInputJson: text('setup_input_json').notNull(),
  winner: text('winner'),
  finalHash: text('final_hash'),
  createdAt: text('created_at').notNull(),
});

export const matchActionsTable = sqliteTable('match_actions', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull(),
  seq: integer('seq').notNull(),
  actionId: text('action_id').notNull(),
  kind: text('kind').notNull(), // action | manual_override
  payloadJson: text('payload_json').notNull(),
  stateHashAfter: text('state_hash_after').notNull(),
  createdAt: text('created_at').notNull(),
});

export const errorReportsTable = sqliteTable('error_reports', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull(),
  eventSeq: integer('event_seq').notNull(),
  cardId: text('card_id'),
  reporterName: text('reporter_name').notNull(),
  notes: text('notes').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  regressionTestPath: text('regression_test_path'),
  createdAt: text('created_at').notNull(),
});
