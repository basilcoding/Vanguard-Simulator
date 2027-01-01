import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import {
  CardDefinitionSchema,
  FormatSchema,
  type CardDefinition,
} from '@vanguard/schema';
import { CARD_SYMBOLS_SECTIONS, FIGHTERS_RULES_DATA, FORMAT_PROFILES, SUPPLEMENT_B_NATIONS, validateDeck } from '@vanguard/rulesets';
import { computeRuleCoverageReport } from '@vanguard/testkit';
import {
  agentRunsTable,
  cardSourcesTable,
  cardsTable,
  compileRunsTable,
  confirmSourceAndCompile,
  createOrSaveCardSimple,
  decksTable,
  effectDefsTable,
  errorReportsTable,
  generatedTestsTable,
  jobsTable,
  matchesTable,
  runCompileVerifyTestPipeline,
  scanCardWithSingleAiLoop,
  scanLocalImageDirectory,
  searchRulesFts,
  setCardManualOrBlocked,
  unblockCard,
  verificationsTable,
  verifierFindingsTable,
  verifyCardByHuman,
  type SimpleCardInput,
  type VanguardDb,
} from '@vanguard/pipeline';
import type { DeckList } from '@vanguard/protocol';
import type { RoomManager } from '../rooms/room-manager.js';

export function registerRoutes(
  app: FastifyInstance,
  opts: {
    db: VanguardDb;
    roomManager: RoomManager;
    repoRoot: string;
    imagesDir: string;
    processedImagesDir: string;
  },
): void {
  const { db, roomManager, repoRoot, imagesDir, processedImagesDir } = opts;
  const imageCache = new Map<
    string,
    { buf: Buffer; mime: string; etag: string; lastModified: string; mtimeMs: number; size: number }
  >();

  app.get('/api/health', async () => ({
    ok: true,
    rulesVersion: '4.59',
    geminiConfigured: Boolean(process.env['GEMINI_API_KEY']?.trim()),
  }));

  app.get('/api/symbols', async () => ({
    rulesVersion: '4.59',
    sections: CARD_SYMBOLS_SECTIONS,
    nations: SUPPLEMENT_B_NATIONS,
    fightersRules: FIGHTERS_RULES_DATA,
  }));

  app.get('/api/catalog', async (req, reply) => {
    const cards = db
      .select()
      .from(cardsTable)
      .all()
      .map((r) => JSON.parse(r.definitionJson) as CardDefinition);
    const decks = roomManager.loadDecksFromDb();
    const payload = JSON.stringify({ cards, decks, formats: FORMAT_PROFILES });
    const etag = `"${crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16)}"`;
    reply.header('Cache-Control', 'no-cache');
    reply.header('ETag', etag);
    if (req.headers['if-none-match'] === etag) {
      return reply.code(304).send();
    }
    return reply.type('application/json').send(payload);
  });

  app.post('/api/decks/validate', async (req) => {
    const body = req.body as { deck: DeckList; strictMode?: boolean };
    const reg = roomManager.loadRegistryFromDb();
    return validateDeck(body.deck, reg, body.strictMode ?? false);
  });

  app.post('/api/decks', async (req) => {
    const body = req.body as DeckList & { ownerName?: string };
    const now = new Date().toISOString();
    const id = body.id || `deck-${Date.now().toString(36)}`;
    const deck: DeckList = {
      id,
      name: body.name,
      format: FormatSchema.parse(body.format),
      mainDeckIds: body.mainDeckIds,
      rideDeckIds: body.rideDeckIds ?? [],
      gDeckIds: body.gDeckIds ?? [],
      crestIds: body.crestIds ?? [],
      tournamentPrep: body.tournamentPrep,
    };
    db.insert(decksTable)
      .values({
        id,
        name: deck.name,
        format: deck.format,
        deckJson: JSON.stringify(deck),
        ownerName: body.ownerName ?? 'player',
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: decksTable.id,
        set: { name: deck.name, format: deck.format, deckJson: JSON.stringify(deck), updatedAt: now },
      })
      .run();
    const reg = roomManager.loadRegistryFromDb();
    const validation = validateDeck(deck, reg, false);
    return { ok: true, deck, validation };
  });

  app.delete('/api/decks/:deckId', async (req) => {
    const { deckId } = req.params as { deckId: string };
    db.delete(decksTable).where(eq(decksTable.id, deckId)).run();
    return { ok: true, deckId };
  });

  app.get('/api/rooms', async () => {
    return {
      rooms: [...roomManager.rooms.values()].map((r) => ({
        roomId: r.roomId,
        inviteCode: r.inviteCode,
        mode: r.mode,
        format: r.format,
        p0Name: r.p0Name,
        p1Name: r.p1Name,
        p1Joined: r.p1Joined,
        started: r.state !== null,
        winner: r.state?.winner ?? null,
        createdAt: r.createdAt,
      })),
    };
  });

  app.post('/api/rooms', async (req, reply) => {
    const body = req.body as {
      mode?: 'vs-bot' | 'pvp' | 'tutorial';
      format?: 'premium' | 'premium-extreme' | 'v-premium' | 'standard';
      strictMode?: boolean;
      playerName?: string;
      p0DeckId?: string;
      p1DeckId?: string;
      seed?: number;
    };
    const parsedFormat = FormatSchema.safeParse(body.format ?? 'premium');
    if (!parsedFormat.success) {
      return reply.code(400).send({ error: `Invalid format '${body.format}'.` });
    }
    try {
      const room = roomManager.createRoom({
        mode: body.mode ?? 'vs-bot',
        format: parsedFormat.data,
        strictMode: body.strictMode ?? false,
        playerName: body.playerName ?? 'Fighter 1',
        p0DeckId: body.p0DeckId,
        p1DeckId: body.p1DeckId,
        seed: body.seed,
      });
      const deckWarnings = [
        ...(roomManager.validateDeckForFormat(room.p0DeckId, room.format, false)?.issues ?? []),
      ].filter((i) => i.severity === 'error' || i.severity === 'warning');
      return {
        roomId: room.roomId,
        inviteCode: room.inviteCode,
        mode: room.mode,
        role: 'p0' as const,
        playerToken: room.p0Token,
        deckWarnings,
        view: roomManager.getViewForViewer(room.roomId, 'p0'),
      };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/rooms/join', async (req, reply) => {
    const body = req.body as {
      inviteCode: string;
      playerName?: string;
      deckId?: string;
      asSpectator?: boolean;
      sessionToken?: string;
    };
    const needle = (body.inviteCode ?? '').trim();
    const room = [...roomManager.rooms.values()].find(
      (r) => r.inviteCode === needle.toUpperCase() || r.roomId === needle,
    );
    if (!room) {
      return reply.code(404).send({ error: 'Room not found for invite code.' });
    }
    const seat = roomManager.resolveSeatOnJoin(room, {
      sessionToken: body.sessionToken,
      playerName: body.playerName,
      asSpectator: body.asSpectator,
      deckId: body.deckId,
    });
    if (seat.error) {
      const code = seat.error.startsWith('Strict Mode') ? 400 : 409;
      return reply.code(code).send({ error: seat.error });
    }
    return {
      roomId: room.roomId,
      inviteCode: room.inviteCode,
      mode: room.mode,
      role: seat.role,
      playerToken: seat.playerToken,
      view: roomManager.getViewForViewer(room.roomId, seat.role),
    };
  });

  // Fighter's Rules pp. 5–6: Accurate server-verified opponent G-Deck & Token/Marker/Crest disclosure
  app.post('/api/rooms/:roomId/disclosure', async (req, reply) => {
    const { roomId } = req.params as { roomId: string };
    const body = (req.body ?? {}) as { requester?: 'p0' | 'p1' | 'spectator' };
    const info = roomManager.getOpponentDisclosure(roomId, body.requester ?? 'p0');
    if (!info) return reply.code(404).send({ error: 'Active room or match not found.' });
    return info;
  });

  app.get('/api/matches', async () => {
    const rows = db.select().from(matchesTable).orderBy(desc(matchesTable.createdAt)).limit(30).all();
    return {
      matches: rows.map((m) => ({
        id: m.id,
        format: m.format,
        seed: m.seed,
        p0Name: m.p0Name,
        p1Name: m.p1Name,
        winner: m.winner,
        finalHash: m.finalHash,
        createdAt: m.createdAt,
      })),
    };
  });

  app.get('/api/matches/:matchId/replay', async (req, reply) => {
    const { matchId } = req.params as { matchId: string };
    const replay = roomManager.replayMatchFromDb(matchId);
    if (!replay) return reply.code(404).send({ error: 'Match not found.' });
    return {
      matchId,
      seed: replay.match.seed,
      format: replay.match.format,
      winner: replay.finalState.winner,
      replayedHash: replay.replayedHash,
      storedHash: replay.match.finalHash,
      actionCount: replay.actions.length,
      events: replay.finalState.events,
      actions: replay.actions,
    };
  });

  app.post('/api/reports/bug', async (req) => {
    const body = req.body as {
      matchId: string;
      eventSeq: number;
      cardId?: string;
      reporterName?: string;
      notes: string;
    };
    return roomManager.submitBugReport({
      matchId: body.matchId,
      eventSeq: body.eventSeq,
      cardId: body.cardId,
      reporterName: body.reporterName ?? 'player',
      notes: body.notes,
    });
  });

  // ---------------- ADMIN & PIPELINE ENDPOINTS ----------------

  app.get('/api/admin/queue', async () => {
    const cards = db.select().from(cardsTable).all();
    const jobs = db.select().from(jobsTable).all();
    const jobMap = new Map(jobs.map((j) => [j.cardId, j]));

    return {
      items: cards.map((c) => {
        const j = jobMap.get(c.id);
        return {
          cardId: c.id,
          name: c.name,
          grade: c.grade,
          power: c.power,
          clan: c.clan,
          nation: c.nation,
          status: c.status,
          confidenceTier: c.confidenceTier,
          stage: j?.stage ?? (c.status === 'verified' ? 'verified' : 'review_queue'),
          repairRounds: j?.repairRounds ?? 0,
          updatedAt: c.updatedAt,
        };
      }),
    };
  });

  app.get('/api/admin/cards/:cardId', async (req, reply) => {
    const { cardId } = req.params as { cardId: string };
    const card = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
    if (!card) return reply.code(404).send({ error: 'Card not found' });

    const sources = db
      .select()
      .from(cardSourcesTable)
      .where(eq(cardSourcesTable.cardId, cardId))
      .orderBy(desc(cardSourcesTable.createdAt))
      .all();
    const effects = db
      .select()
      .from(effectDefsTable)
      .where(eq(effectDefsTable.cardId, cardId))
      .orderBy(desc(effectDefsTable.createdAt))
      .all();
    const compileRuns = db
      .select()
      .from(compileRunsTable)
      .where(eq(compileRunsTable.cardId, cardId))
      .orderBy(desc(compileRunsTable.createdAt))
      .all();
    const findings = db
      .select()
      .from(verifierFindingsTable)
      .where(eq(verifierFindingsTable.cardId, cardId))
      .orderBy(desc(verifierFindingsTable.createdAt))
      .all();
    const tests = db
      .select()
      .from(generatedTestsTable)
      .where(eq(generatedTestsTable.cardId, cardId))
      .orderBy(desc(generatedTestsTable.createdAt))
      .all();
    const agentRuns = db
      .select()
      .from(agentRunsTable)
      .where(eq(agentRunsTable.cardId, cardId))
      .orderBy(desc(agentRunsTable.createdAt))
      .all();
    const verifications = db
      .select()
      .from(verificationsTable)
      .where(eq(verificationsTable.cardId, cardId))
      .orderBy(desc(verificationsTable.verifiedAt))
      .all();
    const job = db.select().from(jobsTable).where(eq(jobsTable.cardId, cardId)).get();

    return {
      card: JSON.parse(card.definitionJson) as CardDefinition,
      confidenceTier: card.confidenceTier,
      job,
      sources,
      effects,
      compileRuns,
      findings,
      tests,
      agentRuns,
      verifications,
    };
  });

  app.get('/api/admin/images/:cardId', async (req, reply) => {
    const { cardId } = req.params as { cardId: string };
    const { v } = (req.query as { v?: string } | undefined) ?? {};
    const card = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
    if (!card) return reply.code(404).send({ error: 'Card not found' });
    const def = JSON.parse(card.definitionJson) as CardDefinition;
    if (!def.imagePath || !fs.existsSync(def.imagePath)) {
      return reply.code(404).send({ error: 'No local image stored for this card' });
    }
    const stat = fs.statSync(def.imagePath);
    let entry = imageCache.get(def.imagePath);
    if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
      const ext = path.extname(def.imagePath).toLowerCase();
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
      entry = {
        buf: fs.readFileSync(def.imagePath),
        mime,
        etag: `"${stat.size}-${Math.floor(stat.mtimeMs)}"`,
        lastModified: stat.mtime.toUTCString(),
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      };
      imageCache.set(def.imagePath, entry);
    }
    const cacheControl = v
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=604800, stale-while-revalidate=2592000';
    reply.header('Cache-Control', cacheControl);
    reply.header('ETag', entry.etag);
    reply.header('Last-Modified', entry.lastModified);
    if (
      req.headers['if-none-match'] === entry.etag ||
      req.headers['if-modified-since'] === entry.lastModified
    ) {
      return reply.code(304).send();
    }
    return reply.type(entry.mime).send(entry.buf);
  });

  app.post('/api/admin/scan-images', async () => {
    const queued = scanLocalImageDirectory(db, imagesDir);
    const results = await Promise.all(
      queued.map(async (item) => {
        const res = await scanCardWithSingleAiLoop(db, item.cardId, processedImagesDir);
        return { ...item, ...res };
      }),
    );
    return { scanned: queued.length, results };
  });

  app.post('/api/admin/upload-image', async (req, reply) => {
    const part = await req.file();
    if (!part) return reply.code(400).send({ error: 'No image uploaded' });
    const q = (req.query as { mode?: string } | undefined) ?? {};
    const mode = q.mode === 'manual' ? 'manual' : 'ai_scan';

    fs.mkdirSync(imagesDir, { recursive: true });
    const safeName = part.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const destPath = path.join(imagesDir, `${Date.now().toString(36)}-${safeName}`);
    const buffer = await part.toBuffer();
    fs.writeFileSync(destPath, buffer);

    const slug = path.basename(safeName, path.extname(safeName)).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const cardId = `img-${slug || 'card'}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
    const now = new Date().toISOString();
    const def = CardDefinitionSchema.parse({
      id: cardId,
      name: path.basename(safeName, path.extname(safeName)).replace(/[_-]+/g, ' ').trim() || 'New Card',
      grade: 0,
      power: 5000,
      shield: 5000,
      verbatimText: '',
      status: 'draft',
      imagePath: destPath,
    });

    db.insert(cardsTable)
      .values({
        id: cardId,
        name: def.name,
        grade: 0,
        power: 5000,
        shield: 5000,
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
    db.insert(jobsTable)
      .values({
        id: `job-${cardId}`,
        cardId,
        stage: mode === 'manual' ? 'awaiting_source_confirm' : 'queued',
        repairRounds: 0,
        updatedAt: now,
        createdAt: now,
      })
      .run();

    if (mode === 'manual') {
      return {
        cardId,
        imagePath: destPath,
        mode: 'manual',
        stage: 'awaiting_source_confirm',
        card: def,
      };
    }

    const scanRes = await scanCardWithSingleAiLoop(db, cardId, processedImagesDir);
    return {
      cardId,
      imagePath: destPath,
      mode: 'ai_scan',
      ...scanRes,
    };
  });

  app.post('/api/admin/upload-images', async (req) => {
    const q = (req.query as { mode?: string } | undefined) ?? {};
    const mode = q.mode === 'manual' ? 'manual' : 'ai_scan';
    fs.mkdirSync(imagesDir, { recursive: true });

    const created: Array<{ cardId: string; imagePath: string; card: CardDefinition }> = [];
    for await (const part of req.files()) {
      const safeName = part.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      const destPath = path.join(imagesDir, `${Date.now().toString(36)}-${Math.floor(Math.random() * 10000)}-${safeName}`);
      const buffer = await part.toBuffer();
      fs.writeFileSync(destPath, buffer);

      const slug = path.basename(safeName, path.extname(safeName)).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const cardId = `img-${slug || 'card'}-${Date.now().toString(36)}-${Math.floor(Math.random() * 10000)}`;
      const now = new Date().toISOString();
      const def = CardDefinitionSchema.parse({
        id: cardId,
        name: path.basename(safeName, path.extname(safeName)).replace(/[_-]+/g, ' ').trim() || 'New Card',
        grade: 0,
        power: 5000,
        shield: 5000,
        verbatimText: '',
        status: 'draft',
        imagePath: destPath,
      });

      db.insert(cardsTable)
        .values({
          id: cardId,
          name: def.name,
          grade: 0,
          power: 5000,
          shield: 5000,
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
      db.insert(jobsTable)
        .values({
          id: `job-${cardId}`,
          cardId,
          stage: mode === 'manual' ? 'awaiting_source_confirm' : 'queued',
          repairRounds: 0,
          updatedAt: now,
          createdAt: now,
        })
        .run();
      created.push({ cardId, imagePath: destPath, card: def });
    }

    if (mode === 'manual') {
      return { count: created.length, mode: 'manual', results: created };
    }

    // Spawn 1 independent AI call per uploaded card in parallel
    const results = await Promise.all(
      created.map(async (item) => {
        const scanRes = await scanCardWithSingleAiLoop(db, item.cardId, processedImagesDir);
        return { ...item, ...scanRes };
      }),
    );
    return { count: results.length, mode: 'ai_scan', results };
  });

  app.post('/api/admin/cards', async (req) => {
    const body = req.body as SimpleCardInput & { mode?: 'manual' | 'compile' };
    return createOrSaveCardSimple(db, body, body.mode ?? 'manual');
  });

  app.put('/api/admin/cards/:cardId', async (req) => {
    const { cardId } = req.params as { cardId: string };
    const body = req.body as SimpleCardInput & { mode?: 'manual' | 'compile' };
    return createOrSaveCardSimple(db, { ...body, id: cardId }, body.mode ?? 'compile');
  });

  app.post('/api/admin/cards/:cardId/scan', async (req, reply) => {
    const { cardId } = req.params as { cardId: string };
    const row = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
    if (!row) return reply.code(404).send({ error: 'Card not found' });
    const scanRes = await scanCardWithSingleAiLoop(db, cardId, processedImagesDir);
    return { cardId, ...scanRes };
  });

  app.post('/api/admin/cards/:cardId/unblock', async (req, reply) => {
    const { cardId } = req.params as { cardId: string };
    const body = (req.body as { target?: 'manual' | 'draft' | 'rerun' } | undefined) ?? {};
    const res = await unblockCard(db, cardId, body.target ?? 'manual');
    if (!res.ok) return reply.code(404).send(res);
    return res;
  });

  app.post('/api/admin/cards/:cardId/confirm-source', async (req) => {
    const { cardId } = req.params as { cardId: string };
    const body = req.body as {
      verbatimText: string;
      confirmedBy?: string;
      name?: string;
      grade?: number;
      power?: number;
      shield?: number | null;
      clan?: string;
      nation?: string;
    };
    return confirmSourceAndCompile(db, cardId, body.verbatimText, body.confirmedBy ?? 'admin', {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.grade !== undefined ? { grade: body.grade } : {}),
      ...(body.power !== undefined ? { power: body.power } : {}),
      ...(body.shield !== undefined ? { shield: body.shield } : {}),
      ...(body.clan !== undefined ? { clan: body.clan, clans: [body.clan] } : {}),
      ...(body.nation !== undefined ? { nation: body.nation, nations: [body.nation] } : {}),
    });
  });

  app.post('/api/admin/cards/:cardId/rerun', async (req) => {
    const { cardId } = req.params as { cardId: string };
    return runCompileVerifyTestPipeline(db, cardId);
  });

  app.post('/api/admin/cards/:cardId/verify', async (req, reply) => {
    const { cardId } = req.params as { cardId: string };
    const body = (req.body as { verifierName?: string } | undefined) ?? {};
    const res = verifyCardByHuman(db, cardId, body.verifierName ?? 'human-reviewer');
    if (!res.verified) {
      return reply.code(400).send(res);
    }
    return res;
  });

  app.post('/api/admin/cards/:cardId/status', async (req) => {
    const { cardId } = req.params as { cardId: string };
    const body = req.body as { status: 'manual' | 'blocked' | 'draft' };
    setCardManualOrBlocked(db, cardId, body.status);
    return { ok: true, cardId, status: body.status };
  });

  app.delete('/api/admin/cards/:cardId', async (req, reply) => {
    const { cardId } = req.params as { cardId: string };
    const existing = db.select().from(cardsTable).where(eq(cardsTable.id, cardId)).get();
    if (!existing) return reply.code(404).send({ error: 'Card not found' });
    const existingDef = JSON.parse(existing.definitionJson) as CardDefinition;
    if (existingDef.imagePath) imageCache.delete(existingDef.imagePath);

    const allDecks = roomManager.loadDecksFromDb();
    const referencedDecks = allDecks
      .filter(
        (d) =>
          d.mainDeckIds.includes(cardId) ||
          d.rideDeckIds.includes(cardId) ||
          d.gDeckIds.includes(cardId),
      )
      .map((d) => d.name);

    db.delete(cardSourcesTable).where(eq(cardSourcesTable.cardId, cardId)).run();
    db.delete(effectDefsTable).where(eq(effectDefsTable.cardId, cardId)).run();
    db.delete(agentRunsTable).where(eq(agentRunsTable.cardId, cardId)).run();
    db.delete(jobsTable).where(eq(jobsTable.cardId, cardId)).run();
    db.delete(compileRunsTable).where(eq(compileRunsTable.cardId, cardId)).run();
    db.delete(verifierFindingsTable).where(eq(verifierFindingsTable.cardId, cardId)).run();
    db.delete(generatedTestsTable).where(eq(generatedTestsTable.cardId, cardId)).run();
    db.delete(verificationsTable).where(eq(verificationsTable.cardId, cardId)).run();
    db.delete(cardsTable).where(eq(cardsTable.id, cardId)).run();

    return { ok: true, cardId, deletedName: existing.name, referencedDecks };
  });

  app.get('/api/admin/rules', async (req) => {
    const q = (req.query as { q?: string }).q ?? '';
    const hits = q.trim()
      ? searchRulesFts(db, q, 25)
      : db.$sqlite.prepare(`SELECT id, section, title, text, page, module, status FROM rules LIMIT 200`).all();
    const coverage = computeRuleCoverageReport(repoRoot);
    return { rules: hits, coverage };
  });

  app.get('/api/admin/metrics', async () => {
    const runs = db.select().from(agentRunsTable).all();
    const compiles = db.select().from(compileRunsTable).all();
    const reports = db.select().from(errorReportsTable).orderBy(desc(errorReportsTable.createdAt)).all();
    const totalCostUsd = runs.reduce((acc, r) => acc + r.costUsd, 0);
    const compilerAgreeRate =
      compiles.length === 0 ? 1 : compiles.filter((c) => c.agreed).length / compiles.length;
    return {
      totalAgentRuns: runs.length,
      totalCostUsd,
      compilerAgreeRate,
      errorReports: reports,
    };
  });
}
