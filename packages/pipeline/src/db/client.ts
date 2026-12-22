import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { eq, sql } from 'drizzle-orm';
import { CR_4_59_RULES, STARTER_CARDS, STARTER_DECKS } from '@vanguard/rulesets';
import * as schema from './schema.js';

export type VanguardDb = BetterSQLite3Database<typeof schema> & {
  $sqlite: Database.Database;
};

export function createDatabase(dbPath: string): VanguardDb {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS rules_versions (
      version TEXT PRIMARY KEY,
      last_updated TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rules (
      id TEXT PRIMARY KEY,
      parent TEXT,
      section TEXT NOT NULL,
      title TEXT NOT NULL,
      text TEXT NOT NULL,
      page INTEGER NOT NULL,
      rules_version TEXT NOT NULL,
      formats_json TEXT NOT NULL,
      module TEXT NOT NULL,
      status TEXT NOT NULL,
      implementing_files_json TEXT NOT NULL DEFAULT '[]',
      test_files_json TEXT NOT NULL DEFAULT '[]',
      rulings_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT ''
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS rules_fts USING fts5(
      id UNINDEXED,
      section,
      title,
      text,
      content='rules',
      content_rowid='rowid'
    );
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      grade INTEGER NOT NULL,
      power INTEGER NOT NULL,
      shield INTEGER,
      critical INTEGER NOT NULL DEFAULT 1,
      clan TEXT,
      nation TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      confidence_tier TEXT NOT NULL DEFAULT 'red',
      rules_version TEXT NOT NULL DEFAULT '4.59',
      current_source_hash TEXT NOT NULL DEFAULT '',
      current_effect_hash TEXT NOT NULL DEFAULT '',
      definition_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS card_sources (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      verbatim_text TEXT NOT NULL,
      image_path TEXT,
      cropped_image_path TEXT,
      source_hash TEXT NOT NULL,
      extracted_a_json TEXT,
      extracted_b_json TEXT,
      adjudication_json TEXT,
      confirmed_by TEXT,
      confirmed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS effect_defs (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      effect_hash TEXT NOT NULL,
      effect_json TEXT NOT NULL,
      back_translation_json TEXT NOT NULL,
      compiler_name TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      role TEXT NOT NULL,
      provider TEXT NOT NULL,
      model_name TEXT NOT NULL,
      model_version TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      input_hash TEXT NOT NULL,
      raw_output TEXT NOT NULL,
      validated_output_json TEXT,
      tokens_used INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      outcome TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      repair_rounds INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      locked_until TEXT,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS compile_runs (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      round INTEGER NOT NULL,
      compile_a_json TEXT NOT NULL,
      compile_b_json TEXT NOT NULL,
      agreed INTEGER NOT NULL,
      diffs_json TEXT NOT NULL,
      schema_errors_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verifier_findings (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      effect_hash TEXT NOT NULL,
      verifier_role TEXT NOT NULL,
      clause_index INTEGER NOT NULL DEFAULT 0,
      quoted_source_phrase TEXT NOT NULL,
      severity TEXT NOT NULL,
      details_json TEXT NOT NULL,
      resolved_by TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS generated_tests (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      effect_hash TEXT NOT NULL,
      test_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      passed INTEGER NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verifications (
      id TEXT PRIMARY KEY,
      card_id TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      effect_hash TEXT NOT NULL,
      verifier_name TEXT NOT NULL,
      test_run_id TEXT NOT NULL,
      rules_version TEXT NOT NULL,
      verified_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS decks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      format TEXT NOT NULL,
      deck_json TEXT NOT NULL,
      owner_name TEXT NOT NULL DEFAULT 'system',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'player',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      format TEXT NOT NULL,
      seed INTEGER NOT NULL,
      strict_mode INTEGER NOT NULL,
      p0_name TEXT NOT NULL,
      p1_name TEXT NOT NULL,
      frozen_registry_json TEXT NOT NULL,
      setup_input_json TEXT NOT NULL,
      winner TEXT,
      final_hash TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS match_actions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      action_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      state_hash_after TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS error_reports (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      event_seq INTEGER NOT NULL,
      card_id TEXT,
      reporter_name TEXT NOT NULL,
      notes TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      regression_test_path TEXT,
      created_at TEXT NOT NULL
    );
  `);

  const db = Object.assign(drizzle(sqlite, { schema }), { $sqlite: sqlite });
  return db;
}

export function seedDatabase(db: VanguardDb): void {
  const now = new Date().toISOString();

  db.insert(schema.rulesVersions)
    .values({
      version: '4.59',
      lastUpdated: '2026-08-28',
      notes: 'Cardfight!! Vanguard Comprehensive Rules ver. 4.59',
      createdAt: now,
    })
    .onConflictDoNothing()
    .run();

  for (const r of CR_4_59_RULES) {
    db.insert(schema.rulesTable)
      .values({
        id: r.id,
        parent: r.parent,
        section: r.section,
        title: r.title,
        text: r.text,
        page: r.page,
        rulesVersion: r.rulesVersion,
        formatsJson: JSON.stringify(r.formats),
        module: r.module,
        status: r.status,
        implementingFilesJson: JSON.stringify(r.implementingFiles),
        testFilesJson: JSON.stringify(r.testFiles),
        rulingsJson: JSON.stringify(r.rulings),
        notes: r.notes,
      })
      .onConflictDoUpdate({
        target: schema.rulesTable.id,
        set: {
          title: r.title,
          text: r.text,
          status: r.status,
          module: r.module,
        },
      })
      .run();
  }

  // Rebuild SQLite FTS5 index for Rules Referee queries
  db.$sqlite.exec(`INSERT INTO rules_fts(rules_fts) VALUES('rebuild');`);

  for (const card of STARTER_CARDS) {
    const existing = db.select().from(schema.cardsTable).where(eq(schema.cardsTable.id, card.id)).get();
    if (!existing) {
      db.insert(schema.cardsTable)
        .values({
          id: card.id,
          name: card.name,
          grade: card.grade,
          power: card.power,
          shield: card.shield,
          critical: card.critical,
          clan: card.clan ?? null,
          nation: card.nation ?? null,
          status: card.status,
          confidenceTier: 'green',
          rulesVersion: card.rulesVersion,
          currentSourceHash: card.sourceHash,
          currentEffectHash: card.effectHash,
          definitionJson: JSON.stringify(card),
          updatedAt: now,
        })
        .run();

      db.insert(schema.cardSourcesTable)
        .values({
          id: `src-${card.id}`,
          cardId: card.id,
          verbatimText: card.verbatimText,
          sourceHash: card.sourceHash,
          confirmedBy: 'system-seed',
          confirmedAt: now,
          createdAt: now,
        })
        .run();

      db.insert(schema.effectDefsTable)
        .values({
          id: `eff-${card.id}`,
          cardId: card.id,
          sourceHash: card.sourceHash,
          effectHash: card.effectHash,
          effectJson: JSON.stringify(card.abilities),
          backTranslationJson: JSON.stringify([]),
          compilerName: 'golden-seed',
          promptVersion: 'v1',
          createdAt: now,
        })
        .run();

      db.insert(schema.verificationsTable)
        .values({
          id: `ver-${card.id}`,
          cardId: card.id,
          sourceHash: card.sourceHash,
          effectHash: card.effectHash,
          verifierName: 'system-seed',
          testRunId: 'seed-check',
          rulesVersion: card.rulesVersion,
          verifiedAt: now,
        })
        .run();
    } else if (existing.currentSourceHash.startsWith('seed-') && existing.status === 'verified') {
      db.update(schema.cardsTable)
        .set({
          definitionJson: JSON.stringify(card),
          updatedAt: now,
        })
        .where(eq(schema.cardsTable.id, card.id))
        .run();
    }
  }

  for (const deck of STARTER_DECKS) {
    db.insert(schema.decksTable)
      .values({
        id: deck.id,
        name: deck.name,
        format: deck.format,
        deckJson: JSON.stringify(deck),
        ownerName: 'system',
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.decksTable.id,
        set: {
          deckJson: JSON.stringify(deck),
          updatedAt: now,
        },
      })
      .run();
  }
}

export function searchRulesFts(
  db: VanguardDb,
  query: string,
  limit = 8,
): Array<{ id: string; section: string; title: string; text: string; page: number }> {
  const sanitized = query.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!sanitized) return [];
  const ftsQuery = sanitized
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w}*`)
    .join(' OR ');

  try {
    const stmt = db.$sqlite.prepare(`
      SELECT r.id, r.section, r.title, r.text, r.page
      FROM rules_fts f
      JOIN rules r ON r.rowid = f.rowid
      WHERE rules_fts MATCH ?
      LIMIT ?
    `);
    return stmt.all(ftsQuery, limit) as Array<{
      id: string;
      section: string;
      title: string;
      text: string;
      page: number;
    }>;
  } catch {
    return db
      .select({
        id: schema.rulesTable.id,
        section: schema.rulesTable.section,
        title: schema.rulesTable.title,
        text: schema.rulesTable.text,
        page: schema.rulesTable.page,
      })
      .from(schema.rulesTable)
      .where(sql`lower(${schema.rulesTable.text}) LIKE ${`%${sanitized.toLowerCase()}%`}`)
      .limit(limit)
      .all();
  }
}
