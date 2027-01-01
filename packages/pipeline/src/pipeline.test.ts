import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { CardDefinitionSchema } from '@vanguard/schema';
import {
  agentRunsTable,
  cardsTable,
  confirmSourceAndCompile,
  createDatabase,
  createOrSaveCardSimple,
  processExtractionStages,
  scanCardWithSingleAiLoop,
  scanLocalImageDirectory,
  searchRulesFts,
  seedDatabase,
  unblockCard,
  validateCardSoftwareRules,
  verifyCardByHuman,
} from './index.js';

describe('@vanguard/pipeline orchestrator & gates', () => {
  it('seeds CR 4.59 FTS5 rules, compiles a card, passes gates, verifies, and reverts on edit', async () => {
    const db = createDatabase(':memory:');
    seedDatabase(db);

    // 1. Rules FTS5 search
    const ruleHits = searchRulesFts(db, 'Persona Ride');
    expect(ruleHits.length).toBeGreaterThan(0);

    // 2. Insert a draft card
    const cardId = 'test-pipe-card';
    const def = CardDefinitionSchema.parse({
      id: cardId,
      name: 'Pipeline Test Knight',
      grade: 2,
      power: 10000,
      shield: 5000,
      clan: 'Royal Paladin',
      nation: 'Keter Sanctuary',
      verbatimText: '[AUTO](RC): When placed, [COST][Counter-Blast 1], draw a card, and this unit gets [Power]+5000 until end of turn.',
      status: 'draft',
    });

    const now = new Date().toISOString();
    db.insert(cardsTable)
      .values({
        id: cardId,
        name: def.name,
        grade: def.grade,
        power: def.power,
        shield: def.shield,
        critical: 1,
        clan: def.clan ?? null,
        nation: def.nation ?? null,
        status: 'draft',
        confidenceTier: 'red',
        rulesVersion: '4.59',
        currentSourceHash: '',
        currentEffectHash: '',
        definitionJson: JSON.stringify(def),
        updatedAt: now,
      })
      .run();

    // Insert job row
    db.$sqlite
      .prepare(
        `INSERT INTO jobs (id, card_id, stage, repair_rounds, updated_at, created_at) VALUES (?, ?, 'queued', 0, ?, ?)`,
      )
      .run(`job-${cardId}`, cardId, now, now);

    // 3. Extraction stages (offline mock adapter)
    const ext = await processExtractionStages(db, cardId, './tmp-test-img', def.verbatimText);
    expect(ext.stage).toBe('awaiting_source_confirm');
    expect(ext.agreed).toBe(true);

    // 4. Confirm source & compile + verify + test
    const compiled = await confirmSourceAndCompile(db, cardId, def.verbatimText, 'human-tester');
    expect(compiled.status).toBe('compiled');
    expect(compiled.tier).toBe('green');

    // 5. Human verification succeeds
    const ver = verifyCardByHuman(db, cardId, 'human-tester');
    expect(ver.verified).toBe(true);
    expect(db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get()?.status).toBe('verified');

    // 6. Changing source text reverts verified status cleanly!
    const edited = await confirmSourceAndCompile(
      db,
      cardId,
      '[AUTO](RC): When placed, [COST][Counter-Blast 1], draw 2 cards.',
      'human-tester',
    );
    expect(edited.status).toBe('compiled');
    expect(db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get()?.status).toBe('compiled');
  });

  it('blocks cards needing unknown primitives and rejects human verification', async () => {
    const db = createDatabase(':memory:');
    seedDatabase(db);

    const cardId = 'test-blocked-card';
    const def = CardDefinitionSchema.parse({
      id: cardId,
      name: 'Alien Mechanic Card',
      grade: 3,
      power: 13000,
      shield: null,
      verbatimText: '[AUTO](VC): Shuffle your opponent hand into their G zone upside down.',
      status: 'draft',
    });

    const now = new Date().toISOString();
    db.insert(cardsTable)
      .values({
        id: cardId,
        name: def.name,
        grade: 3,
        power: 13000,
        shield: null,
        critical: 1,
        status: 'draft',
        confidenceTier: 'red',
        rulesVersion: '4.59',
        currentSourceHash: '',
        currentEffectHash: '',
        definitionJson: JSON.stringify(def),
        updatedAt: now,
      })
      .run();
    db.$sqlite
      .prepare(
        `INSERT INTO jobs (id, card_id, stage, repair_rounds, updated_at, created_at) VALUES (?, ?, 'queued', 0, ?, ?)`,
      )
      .run(`job-${cardId}`, cardId, now, now);

    const res = await confirmSourceAndCompile(db, cardId, def.verbatimText, 'human-tester');
    expect(res.status).toBe('blocked');
    expect(res.tier).toBe('red');

    const ver = verifyCardByHuman(db, cardId, 'human-tester');
    expect(ver.verified).toBe(false);

    // Unblocking card unlocks it for manual play & clears unresolved blocker
    const unblocked = await unblockCard(db, cardId, 'manual');
    expect(unblocked.ok).toBe(true);
    expect(unblocked.status).toBe('manual');
    expect(db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get()?.status).toBe('manual');

    // Simple manual card entry works in one call
    const created = await createOrSaveCardSimple(
      db,
      {
        name: 'Quick Test Striker',
        grade: 2,
        power: 10000,
        shield: 5000,
        nation: 'Keter Sanctuary',
        clan: 'Royal Paladin',
        verbatimText: '[AUTO](RC): When placed, draw a card.',
      },
      'compile',
    );
    expect(created.card.name).toBe('Quick Test Striker');
    expect(created.status).toBe('compiled');
  });

  it('validates CR 4.59 rules purely in software and spawns ONLY 1 AI role (zero verifying AI agents)', async () => {
    // 1. Valid card passes software verifier
    const valid = validateCardSoftwareRules({
      name: 'Verified Knight',
      grade: 2,
      power: 10000,
      shield: 5000,
      critical: 1,
      clan: 'Royal Paladin',
      nation: 'Keter Sanctuary',
      race: 'Human',
      mainType: 'unit',
      subType: 'normal',
      triggerIcon: null,
      triggerPower: 0,
      skillIcon: 'intercept',
      specialIcon: null,
      fighterIcon: null,
      collectionNumber: null,
      verbatimText: '[AUTO](RC): When placed, draw a card.',
      flavorText: null,
      isSentinel: false,
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_PLACED' },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
      needsPrimitive: [],
    });
    expect(valid.passed).toBe(true);
    expect(valid.needsRescan).toBe(false);

    // 2. Rejects bad G-unit grade, conflicting Nation/Clan, AUTO without trigger, CONT with trigger, trigger without icon
    const bad = validateCardSoftwareRules({
      name: 'Broken Card',
      grade: 2,
      power: 10000,
      shield: 5000,
      critical: 1,
      clan: 'Kagero',
      nation: 'Keter Sanctuary',
      race: null,
      mainType: 'unit',
      subType: 'G',
      triggerIcon: null,
      triggerPower: 0,
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      collectionNumber: null,
      verbatimText: '',
      flavorText: null,
      isSentinel: false,
      abilities: [
        {
          id: 'dup',
          type: 'auto',
          activeZones: ['VC'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [],
        },
        {
          id: 'dup',
          type: 'cont',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_PLACED' },
          optional: false,
          conditions: [],
          costs: [],
          effects: [],
        },
      ],
      needsPrimitive: [],
    });
    expect(bad.passed).toBe(false);
    expect(bad.needsRescan).toBe(true);
    expect(bad.errors.some((e) => e.includes('Grade 4'))).toBe(true);
    expect(bad.errors.some((e) => e.includes('conflicts with nation'))).toBe(true);
    expect(bad.errors.some((e) => e.includes('missing a trigger'))).toBe(true);
    expect(bad.errors.some((e) => e.includes('must not specify a trigger'))).toBe(true);
    expect(bad.errors.some((e) => e.includes('Duplicate ability id'))).toBe(true);

    // 3. scanCardWithSingleAiLoop spawns ONLY singleCardAgent (NO verifying AI agents!)
    const db = createDatabase(':memory:');
    seedDatabase(db);
    const now = new Date().toISOString();
    const cardId = 'single-ai-card';
    const def = CardDefinitionSchema.parse({
      id: cardId,
      name: 'Single AI Paladin',
      grade: 2,
      power: 10000,
      shield: 5000,
      clan: 'Royal Paladin',
      nation: 'Keter Sanctuary',
      verbatimText: '[AUTO](RC): When placed, draw a card.',
      status: 'draft',
    });
    db.insert(cardsTable)
      .values({
        id: cardId,
        name: def.name,
        grade: def.grade,
        power: def.power,
        shield: def.shield,
        critical: 1,
        clan: def.clan ?? null,
        nation: def.nation ?? null,
        status: 'draft',
        confidenceTier: 'red',
        rulesVersion: '4.59',
        currentSourceHash: '',
        currentEffectHash: '',
        definitionJson: JSON.stringify(def),
        updatedAt: now,
      })
      .run();
    db.$sqlite
      .prepare(
        `INSERT INTO jobs (id, card_id, stage, repair_rounds, updated_at, created_at) VALUES (?, ?, 'queued', 0, ?, ?)`,
      )
      .run(`job-${cardId}`, cardId, now, now);

    const scanRes = await scanCardWithSingleAiLoop(db, cardId, './tmp-single-ai-img');
    expect(scanRes.ok).toBe(true);
    expect(scanRes.status).toBe('verified');
    expect(scanRes.needsRescan).toBe(false);
    expect(scanRes.card.verifiedBy).toBe('software-verifier');

    const runs = db.select().from(agentRunsTable).all();
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((r) => r.role === 'singleCardAgent')).toBe(true);

    // 4. Stealth Dragon, Sekiei validates cleanly with dominatedAttackedThisTurn + conditional + subjectZone
    const sekieiCheck = validateCardSoftwareRules({
      name: 'Stealth Dragon, Sekiei',
      grade: 2,
      power: 9000,
      shield: 5000,
      critical: 1,
      clan: 'Nubatama',
      nation: 'Dragon Empire',
      race: 'Abyss Dragon',
      mainType: 'unit',
      subType: 'normal',
      triggerIcon: null,
      triggerPower: 0,
      skillIcon: 'intercept',
      specialIcon: null,
      fighterIcon: null,
      collectionNumber: null,
      verbatimText: '[AUTO](RC):When your vanguard attacks, if a unit dominated by you attacked this turn, [COST][Soul-Blast 1], [Stand] this unit, if your G zone has two or more face up cards, draw a card, and this unit gets Power +10000 until end of turn.',
      flavorText: null,
      isSentinel: false,
      abilities: [
        {
          id: 'sekiei-auto',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_ATTACKS', controller: 'self', subjectZone: 'VC', onSelfOnly: false },
          optional: false,
          conditions: [{ check: 'dominatedAttackedThisTurn', owner: 'self' }],
          costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [
            { do: 'stand', target: { kind: 'ref', ref: 'self' } },
            {
              do: 'conditional',
              condition: { check: 'faceUpGUnitsCount', owner: 'self', min: 2 },
              thenEffects: [
                { do: 'draw', player: 'self', amount: 1 },
                { do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 10000, duration: 'turn' },
              ],
            },
          ],
        },
      ],
      needsPrimitive: [],
    });
    expect(sekieiCheck.passed).toBe(true);
    expect(sekieiCheck.errors).toEqual([]);
  });

  it('skips images whose imagePath or filename already exists under a timestamped card ID', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-scan-dedupe-'));
    try {
      const existingImg = path.join(tmpDir, 'mxxst47b-Gokuoh.png');
      const newImg = path.join(tmpDir, 'brand-new-card.png');
      fs.writeFileSync(existingImg, Buffer.from([1, 2, 3]));
      fs.writeFileSync(newImg, Buffer.from([4, 5, 6]));

      const db = createDatabase(':memory:');
      seedDatabase(db);
      const now = new Date().toISOString();
      const uploadedDef = CardDefinitionSchema.parse({
        id: 'img-gokuoh-mxxst47k-375',
        name: '"Usotsuki! Gokuoh-kun" Gokuoh',
        grade: 1,
        power: 0,
        shield: null,
        imagePath: existingImg,
        status: 'verified',
      });
      db.insert(cardsTable)
        .values({
          id: uploadedDef.id,
          name: uploadedDef.name,
          grade: 1,
          power: 0,
          shield: null,
          critical: 0,
          status: 'verified',
          confidenceTier: 'green',
          rulesVersion: '4.59',
          currentSourceHash: '',
          currentEffectHash: '',
          definitionJson: JSON.stringify(uploadedDef),
          updatedAt: now,
        })
        .run();

      const firstScan = scanLocalImageDirectory(db, tmpDir);
      expect(firstScan.length).toBe(1);
      expect(firstScan[0]!.imagePath).toBe(newImg);

      // Second scan must queue nothing (idempotent)
      const secondScan = scanLocalImageDirectory(db, tmpDir);
      expect(secondScan.length).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
