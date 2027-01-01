import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeStateHash } from '@vanguard/engine';
import { agentRunsTable, cardsTable } from '@vanguard/pipeline';
import { HeuristicBot } from '@vanguard/testkit';
import { buildServer } from './index.js';

describe('@vanguard/server authoritative match, replay & admin gates', () => {
  it('runs a full scripted bot match, preserves frozen registry, verifies idempotency, and replays identically from DB', async () => {
    const { app, roomManager } = await buildServer({
      dbPath: ':memory:',
      reportsDir: path.join(os.tmpdir(), 'vg-test-reports'),
    });
    await app.ready();

    // Create PvP room with deterministic seed and join as p1
    const room = roomManager.createRoom({
      mode: 'pvp',
      format: 'premium',
      playerName: 'Aichi',
      seed: 20260828,
    });
    room.p1Name = 'Kai';
    room.p1Joined = true;
    roomManager.startMatch(room.roomId, 20260828);

    const matchId = room.state!.matchId;
    let botSeed = 111;
    let steps = 0;

    while (room.state!.winner === null && steps < 1500) {
      const s = room.state!;
      const actor = s.pendingDecision
        ? s.pendingDecision.player
        : s.phase === 'battle' && s.battleStep === 'guard'
          ? s.turnPlayer === 'p0'
            ? 'p1'
            : 'p0'
          : s.turnPlayer;

      const picked = HeuristicBot.chooseAction(s, actor, botSeed);
      expect(picked).not.toBeNull();
      botSeed = picked!.nextSeed;

      const actionId = `act-${steps}`;
      const res = roomManager.submitAction(room.roomId, actionId, picked!.action);
      expect(res.ok).toBe(true);

      // Re-sending same actionId is strictly idempotent
      const dup = roomManager.submitAction(room.roomId, actionId, picked!.action);
      expect(dup.ok).toBe(true);
      expect(dup.duplicate).toBe(true);

      steps += 1;
    }

    expect(room.state!.winner).not.toBeNull();
    const liveHash = computeStateHash(room.state!);

    // Crash recovery / Replay from SQLite
    const replay = roomManager.replayMatchFromDb(matchId);
    expect(replay).not.toBeNull();
    expect(replay!.replayedHash).toBe(liveHash);

    // Bug report resets card to compiled
    const rep = roomManager.submitBugReport({
      matchId,
      eventSeq: 1,
      cardId: 'ks-g3-sovereign',
      reporterName: 'Aichi',
      notes: 'Test report',
    });
    expect(rep.cardStatusReset).toBe(true);

    // Sanitized views hide opponent hand
    const viewP0 = roomManager.getViewForViewer(room.roomId, 'p0')!;
    expect(viewP0.players.p1.zoneCards.hand.every((c) => c.hidden && c.defId === null)).toBe(true);

    // If lastPublicReveal is a private draw owned by p1, p0 sees card-back (defId: null) while p1 sees full card!
    if (room.state?.lastPublicReveal) {
      room.state.lastPublicReveal = {
        id: 'rev-privacy-check',
        owner: 'p1',
        kind: 'draw',
        defId: 'ks-g3-sovereign',
        cardName: 'Test Sovereign',
        triggerIcon: null,
        contextLabel: 'Draw Trigger',
        privateToOwner: true,
      };
      const v0Priv = roomManager.getViewForViewer(room.roomId, 'p0')!;
      const v1Priv = roomManager.getViewForViewer(room.roomId, 'p1')!;
      expect(v0Priv.lastPublicReveal?.defId).toBeNull();
      expect(v1Priv.lastPublicReveal?.defId).toBe('ks-g3-sovereign');
    }

    // Queue sanitizes private draws independently from public criteria-based lookPick reveals!
    if (room.state) {
      room.state.publicRevealQueue = [
        {
          id: 'rev-q-pub-look',
          owner: 'p1',
          kind: 'lookPick',
          defId: 'ks-g3-sovereign',
          cardName: 'Test Sovereign',
          triggerIcon: null,
          contextLabel: 'Dawnlight Herald',
          privateToOwner: false,
        },
        {
          id: 'rev-q-priv-draw',
          owner: 'p1',
          kind: 'draw',
          defId: 'ks-g3-sovereign',
          cardName: 'Secret Draw',
          triggerIcon: null,
          contextLabel: 'Draw Phase',
          privateToOwner: true,
        },
      ];
      const v0Q = roomManager.getViewForViewer(room.roomId, 'p0')!;
      expect(v0Q.publicRevealQueue?.find((r) => r.id === 'rev-q-pub-look')?.defId).toBe('ks-g3-sovereign');
      expect(v0Q.publicRevealQueue?.find((r) => r.id === 'rev-q-priv-draw')?.defId).toBeNull();
    }

    await app.close();
  });

  it('supports simple manual card creation, image upload choice modes, card unblocking, and all 3 formats', async () => {
    const prevGeminiKey = process.env['GEMINI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    const tmpImages = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-test-imgs-'));
    try {
    const { app, db, roomManager } = await buildServer({
      dbPath: ':memory:',
      reportsDir: path.join(os.tmpdir(), 'vg-test-reports-2'),
      imagesDir: tmpImages,
      skipEnvFile: true,
    });
    await app.ready();

    // Create card via simple API
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/admin/cards',
      payload: {
        name: 'Simple Custom Paladin',
        grade: 1,
        power: 8000,
        shield: 5000,
        nation: 'Keter Sanctuary',
        clan: 'Royal Paladin',
        verbatimText: '[AUTO](RC): When placed, draw a card.',
        mode: 'manual',
      },
    });
    expect(createRes.statusCode).toBe(200);
    const createdBody = createRes.json() as { card: { id: string; status: string } };
    expect(createdBody.card.status).toBe('manual');

    // Block then unblock via API
    await app.inject({
      method: 'POST',
      url: `/api/admin/cards/${createdBody.card.id}/status`,
      payload: { status: 'blocked' },
    });
    const unblockRes = await app.inject({
      method: 'POST',
      url: `/api/admin/cards/${createdBody.card.id}/unblock`,
      payload: { target: 'manual' },
    });
    expect(unblockRes.statusCode).toBe(200);
    expect((unblockRes.json() as { status: string }).status).toBe('manual');

    // Standard & V-Premium rooms start cleanly with appropriate format decks
    const stdRoom = roomManager.createRoom({
      mode: 'vs-bot',
      format: 'standard',
      playerName: 'Yu-yu',
      p0DeckId: 'deck-keter-standard',
      p1DeckId: 'deck-dragon-standard',
      seed: 42,
    });
    expect(stdRoom.state?.format).toBe('standard');
    expect(stdRoom.state?.players.p0.zoneOrder.rideDeck.length).toBeGreaterThanOrEqual(3);

    const vRoom = roomManager.createRoom({
      mode: 'vs-bot',
      format: 'v-premium',
      playerName: 'Ren',
      p0DeckId: 'deck-keter-v',
      p1DeckId: 'deck-dragon-v',
      seed: 43,
    });
    expect(vRoom.state?.format).toBe('v-premium');
    expect(vRoom.state?.players.p0.zoneOrder.gZone.length).toBe(0);

    // Custom deck folder create & delete
    const saveDeckRes = await app.inject({
      method: 'POST',
      url: '/api/decks',
      payload: {
        id: 'folder-test-1',
        name: 'My Folder',
        format: 'standard',
        mainDeckIds: [],
        rideDeckIds: [],
        gDeckIds: [],
      },
    });
    expect(saveDeckRes.statusCode).toBe(200);
    const delDeckRes = await app.inject({ method: 'DELETE', url: '/api/decks/folder-test-1' });
    expect(delDeckRes.statusCode).toBe(200);

    // Symbols reference endpoint serves all CR 4.59 icon sections & Supplement B nations
    const symRes = await app.inject({ method: 'GET', url: '/api/symbols' });
    expect(symRes.statusCode).toBe(200);
    const symBody = symRes.json() as { rulesVersion: string; sections: Array<{ id: string; items: unknown[] }>; nations: unknown[] };
    expect(symBody.rulesVersion).toBe('4.59');
    expect(symBody.sections.length).toBeGreaterThanOrEqual(7);
    expect(symBody.nations.length).toBeGreaterThanOrEqual(6);

    // Batch multi-image upload spawns 1 independent singleCardAgent per uploaded card (0 verifier AI agents)
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const boundary = '----VgBatchTestBoundary';
    const part = (name: string) =>
      Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
        pngBytes,
        Buffer.from('\r\n'),
      ]);
    const payload = Buffer.concat([
      part('batch_card_alpha.png'),
      part('batch_card_beta.png'),
      Buffer.from(`--${boundary}--\r\n`),
    ]);

    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/admin/upload-images?mode=ai_scan',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(batchRes.statusCode).toBe(200);
    const batchBody = batchRes.json() as { count: number; mode: string; results: Array<{ cardId: string; status: string }> };
    expect(batchBody.count).toBe(2);
    expect(batchBody.mode).toBe('ai_scan');
    expect(batchBody.results.length).toBe(2);

    const agentRuns = db.select().from(agentRunsTable).all();
    expect(agentRuns.length).toBe(2);
    expect(agentRuns.every((r) => r.role === 'singleCardAgent')).toBe(true);

    await app.close();
    fs.rmSync(tmpImages, { recursive: true, force: true });
    } finally {
      if (prevGeminiKey !== undefined) process.env['GEMINI_API_KEY'] = prevGeminiKey;
      else delete process.env['GEMINI_API_KEY'];
    }
  });

  it('reclaims exact player seat & keeps hand visible on session rejoin, rejects strangers with 409, and honors asSpectator', async () => {
    const { app } = await buildServer({
      dbPath: ':memory:',
      reportsDir: path.join(os.tmpdir(), 'vg-test-reports-3'),
      skipEnvFile: true,
    });
    await app.ready();

    // 1. Create PvP room -> host gets p0 + playerToken
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: { mode: 'pvp', format: 'premium', playerName: 'Aichi', seed: 101 },
    });
    expect(createRes.statusCode).toBe(200);
    const created = createRes.json() as {
      roomId: string;
      inviteCode: string;
      role: string;
      playerToken: string;
    };
    expect(created.role).toBe('p0');
    expect(created.playerToken).toBeTruthy();

    // 2. Second player joins -> gets p1 + playerToken + visible hand!
    const joinRes = await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      payload: { inviteCode: created.inviteCode, playerName: 'Kai' },
    });
    expect(joinRes.statusCode).toBe(200);
    const joined = joinRes.json() as {
      role: string;
      playerToken: string;
      view: { players: { p0: { zoneCards: { hand: Array<{ hidden: boolean; defId: string | null }> } }; p1: { zoneCards: { hand: Array<{ hidden: boolean; defId: string | null }> } } } };
    };
    expect(joined.role).toBe('p1');
    expect(joined.playerToken).toBeTruthy();
    expect(joined.playerToken).not.toBe(created.playerToken);
    expect(joined.view.players.p1.zoneCards.hand.length).toBeGreaterThan(0);
    expect(joined.view.players.p1.zoneCards.hand.every((c) => !c.hidden && c.defId !== null)).toBe(true);
    expect(joined.view.players.p0.zoneCards.hand.every((c) => c.hidden && c.defId === null)).toBe(true);

    // 3. p1 leaves & rejoins using sessionToken -> keeps exact p1 seat and hand!
    const rejoinTokenRes = await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      payload: { inviteCode: created.inviteCode, playerName: 'Kai', sessionToken: joined.playerToken },
    });
    expect(rejoinTokenRes.statusCode).toBe(200);
    const rejoinedToken = rejoinTokenRes.json() as typeof joined;
    expect(rejoinedToken.role).toBe('p1');
    expect(rejoinedToken.view.players.p1.zoneCards.hand.every((c) => !c.hidden && c.defId !== null)).toBe(true);

    // 4. p0 rejoins by matching playerName (no token) -> keeps exact p0 seat and hand!
    const rejoinNameRes = await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      payload: { inviteCode: created.inviteCode, playerName: 'Aichi' },
    });
    expect(rejoinNameRes.statusCode).toBe(200);
    const rejoinedName = rejoinNameRes.json() as typeof joined;
    expect(rejoinedName.role).toBe('p0');
    expect(rejoinedName.view.players.p0.zoneCards.hand.every((c) => !c.hidden && c.defId !== null)).toBe(true);

    // 5. Unknown 3rd player gets 409 Conflict instead of silently downgrading to spectator / wrong side!
    const fullRes = await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      payload: { inviteCode: created.inviteCode, playerName: 'Stranger' },
    });
    expect(fullRes.statusCode).toBe(409);

    // 6. Explicit spectator gets role='spectator' and BOTH hands hidden!
    const specRes = await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      payload: { inviteCode: created.inviteCode, playerName: 'Viewer', asSpectator: true },
    });
    expect(specRes.statusCode).toBe(200);
    const spec = specRes.json() as typeof joined;
    expect(spec.role).toBe('spectator');
    expect(spec.view.players.p0.zoneCards.hand.every((c) => c.hidden)).toBe(true);
    expect(spec.view.players.p1.zoneCards.hand.every((c) => c.hidden)).toBe(true);

    await app.close();
  });

  it('enforces deck validation summary, strict-mode room rejection (400), premium-extreme, and card deck-rule flags', async () => {
    const { app } = await buildServer({
      dbPath: ':memory:',
      reportsDir: path.join(os.tmpdir(), 'vg-test-reports-4'),
      skipEnvFile: true,
    });
    await app.ready();

    // 1. Card create API persists eraIcon, additionalNames, isRegalisPiece, isAceUnit, isFlag, etc.
    const cRes = await app.inject({
      method: 'POST',
      url: '/api/admin/cards',
      payload: {
        name: 'Custom Ace Regalis',
        additionalNames: ['Alt Ace Name'],
        grade: 3,
        power: 13000,
        shield: null,
        nation: 'Keter Sanctuary',
        clan: 'Royal Paladin',
        eraIcon: 'D',
        collectionNumber: 'DZ-BT01/001EN',
        isRegalisPiece: true,
        isAceUnit: true,
        isFlag: true,
        mode: 'manual',
      },
    });
    expect(cRes.statusCode).toBe(200);
    const createdCard = (cRes.json() as { card: Record<string, unknown> }).card;
    expect(createdCard['eraIcon']).toBe('D');
    expect(createdCard['additionalNames']).toEqual(['Alt Ace Name']);
    expect(createdCard['isRegalisPiece']).toBe(true);
    expect(createdCard['isAceUnit']).toBe(true);
    expect(createdCard['isFlag']).toBe(true);

    // 2. Save an intentionally illegal deck folder & verify /api/decks returns validation summary
    const badDeckRes = await app.inject({
      method: 'POST',
      url: '/api/decks',
      payload: {
        id: 'illegal-strict-test',
        name: 'Illegal Deck',
        format: 'standard',
        mainDeckIds: [],
        rideDeckIds: [],
        gDeckIds: ['ks-g4-stride'],
      },
    });
    expect(badDeckRes.statusCode).toBe(200);
    const badDeckBody = badDeckRes.json() as { validation: { valid: boolean; summary: { expectedMainCount: number; gCount: number } } };
    expect(badDeckBody.validation.valid).toBe(false);
    expect(badDeckBody.validation.summary.expectedMainCount).toBe(50);
    expect(badDeckBody.validation.summary.gCount).toBe(1);

    // 3. Strict-mode room creation REJECTS illegal deck with 400!
    const rejectRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        mode: 'vs-bot',
        format: 'standard',
        strictMode: true,
        playerName: 'Yu-yu',
        p0DeckId: 'illegal-strict-test',
        p1DeckId: 'deck-dragon-standard',
      },
    });
    expect(rejectRes.statusCode).toBe(400);
    expect((rejectRes.json() as { error: string }).error).toContain('Strict Mode');

    // 4. Premium-Extreme Fight room starts cleanly & strips Ride Deck!
    const extRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: {
        mode: 'vs-bot',
        format: 'premium-extreme',
        strictMode: false,
        playerName: 'Fighter X',
        p0DeckId: 'deck-keter-standard',
        p1DeckId: 'deck-dragon-standard',
        seed: 55,
      },
    });
    expect(extRes.statusCode).toBe(200);
    const extBody = extRes.json() as { view: { format: string; players: { p0: { zoneCards: { rideDeck: unknown[] }; hasRideDeck: boolean } } } };
    expect(extBody.view.format).toBe('premium-extreme');
    expect(extBody.view.players.p0.hasRideDeck).toBe(false);
    expect(extBody.view.players.p0.zoneCards.rideDeck.length).toBe(0);

    // 5. DELETE /api/admin/cards/:cardId deletes card & reports referenced decks; unknown card returns 404
    const del404 = await app.inject({ method: 'DELETE', url: '/api/admin/cards/does-not-exist' });
    expect(del404.statusCode).toBe(404);
    const createdCardId = String(createdCard['id']);
    const delOk = await app.inject({ method: 'DELETE', url: `/api/admin/cards/${createdCardId}` });
    expect(delOk.statusCode).toBe(200);
    expect((delOk.json() as { ok: boolean; cardId: string }).ok).toBe(true);
    const checkGone = await app.inject({ method: 'GET', url: `/api/admin/cards/${createdCardId}` });
    expect(checkGone.statusCode).toBe(404);

    // 6. Fighter's Rules pp. 1–12 served via /api/symbols & opponent G-Deck/Token disclosure endpoint works
    const symRes = await app.inject({ method: 'GET', url: '/api/symbols' });
    expect(symRes.statusCode).toBe(200);
    const symBody = symRes.json() as {
      fightersRules: {
        mermaidTextCards: unknown[];
        validSleeveCombos: unknown[];
        prohibitedSleeves: unknown[];
        errataPrints: Array<{ oldCollectionNumber: string; latestCollectionNumber: string }>;
      };
    };
    expect(symBody.fightersRules.mermaidTextCards.length).toBe(12);
    expect(symBody.fightersRules.validSleeveCombos.length).toBe(6);
    expect(symBody.fightersRules.prohibitedSleeves.length).toBe(7);
    expect(symBody.fightersRules.errataPrints.some((e) => e.oldCollectionNumber === 'G-BT02/103EN' && e.latestCollectionNumber === 'PR/0463EN')).toBe(true);

    const extRoomId = (extRes.json() as { roomId: string }).roomId;
    const discRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${extRoomId}/disclosure`,
      payload: { requester: 'p0' },
    });
    expect(discRes.statusCode).toBe(200);
    const discBody = discRes.json() as { usesGDeck: boolean; gDeckCount: number; rideDeckCount: number; tokenTypes: string[]; markerTypes: string[]; crestTypes: string[] };
    expect(typeof discBody.usesGDeck).toBe('boolean');
    expect(typeof discBody.gDeckCount).toBe('number');
    expect(discBody.rideDeckCount).toBe(0);
    expect(Array.isArray(discBody.tokenTypes)).toBe(true);
    expect(Array.isArray(discBody.markerTypes)).toBe(true);
    expect(Array.isArray(discBody.crestTypes)).toBe(true);

    await app.close();
  });

  it('allows only room creator (p0) to step back exactly 1 state per press immediately in PvP and keeps DB replay in sync', async () => {
    const { app, roomManager } = await buildServer({
      dbPath: ':memory:',
      reportsDir: path.join(os.tmpdir(), 'vg-test-reports-undo'),
      skipEnvFile: true,
    });
    await app.ready();

    const room = roomManager.createRoom({
      mode: 'pvp',
      format: 'standard',
      playerName: 'HostP0',
      p0DeckId: 'deck-keter-standard',
      p1DeckId: 'deck-dragon-standard',
      seed: 77,
    });
    roomManager.resolveSeatOnJoin(room, { playerName: 'GuestP1', deckId: 'deck-dragon-standard' });
    expect(room.state).not.toBeNull();
    const s0 = room.state!;
    const h0 = computeStateHash(s0);
    expect(roomManager.getViewForViewer(room.roomId, 'p0')?.undoStepsAvailable).toBe(0);
    expect(roomManager.getViewForViewer(room.roomId, 'p1')?.undoStepsAvailable).toBe(0);

    // Step 1: resolve initial decision (mulligan for first player)
    const d1 = s0.pendingDecision!;
    const r1 = roomManager.submitAction(room.roomId, 'u-act-1', {
      type: 'RESOLVE_DECISION',
      player: d1.player,
      decisionId: d1.id,
      selectedOptionIds: [],
    });
    expect(r1.ok).toBe(true);
    const h1 = computeStateHash(room.state!);
    expect(h1).not.toBe(h0);
    expect(roomManager.getViewForViewer(room.roomId, 'p0')?.undoStepsAvailable).toBe(1);
    expect(roomManager.getViewForViewer(room.roomId, 'p1')?.undoStepsAvailable).toBe(0);

    // Step 2: resolve second player's mulligan
    const d2 = room.state!.pendingDecision!;
    const r2 = roomManager.submitAction(room.roomId, 'u-act-2', {
      type: 'RESOLVE_DECISION',
      player: d2.player,
      decisionId: d2.id,
      selectedOptionIds: [],
    });
    expect(r2.ok).toBe(true);
    const h2 = computeStateHash(room.state!);
    expect(h2).not.toBe(h1);
    expect(roomManager.getViewForViewer(room.roomId, 'p0')?.undoStepsAvailable).toBe(2);

    // Guest (p1) CANNOT undo!
    expect(roomManager.requestUndo(room.roomId, 'p1')).toBe(false);
    expect(computeStateHash(room.state!)).toBe(h2);

    // Host (p0) immediately steps back exactly 1 state -> h1 (no opponent approval required!)
    expect(roomManager.requestUndo(room.roomId, 'p0')).toBe(true);
    expect(computeStateHash(room.state!)).toBe(h1);
    expect(room.undoRequestedBy).toBeNull();
    expect(roomManager.getViewForViewer(room.roomId, 'p0')?.undoStepsAvailable).toBe(1);

    // DB replay matches rewound state h1 exactly!
    const replay = roomManager.replayMatchFromDb(room.state!.matchId);
    expect(replay?.replayedHash).toBe(h1);
    expect(replay?.actions.length).toBe(1);

    // Host (p0) steps back again -> h0; further undo returns false cleanly
    expect(roomManager.requestUndo(room.roomId, 'p0')).toBe(true);
    expect(computeStateHash(room.state!)).toBe(h0);
    expect(roomManager.getViewForViewer(room.roomId, 'p0')?.undoStepsAvailable).toBe(0);
    expect(roomManager.requestUndo(room.roomId, 'p0')).toBe(false);

    await app.close();
  });

  it('serves card images with immutable Cache-Control, ETag, and 304 Not Modified responses', async () => {
    const tmpImages = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-img-cache-'));
    const imgPath = path.join(tmpImages, 'sample.png');
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    fs.writeFileSync(imgPath, pngBytes);

    const { app, db } = await buildServer({
      dbPath: ':memory:',
      imagesDir: tmpImages,
      reportsDir: path.join(os.tmpdir(), 'vg-test-reports-cache'),
      skipEnvFile: true,
    });
    await app.ready();

    const cardId = 'cache-test-card';
    const def = {
      id: cardId,
      name: 'Cache Test Card',
      additionalNames: [],
      clans: [],
      nations: ['Keter Sanctuary'],
      grade: 1,
      power: 8000,
      shield: 5000,
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit',
      subType: 'normal',
      specialType: null,
      skillIcon: 'boost',
      specialIcon: null,
      fighterIcon: null,
      verbatimText: '',
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      abilities: [],
      needsPrimitive: [],
      status: 'manual',
      rulesVersion: '4.59',
      sourceHash: 'deadbeef1234',
      effectHash: 'deadbeef1234',
      imagePath: imgPath,
    };
    db.insert(cardsTable)
      .values({
        id: cardId,
        name: def.name,
        grade: 1,
        power: 8000,
        shield: 5000,
        critical: 1,
        clan: null,
        nation: 'Keter Sanctuary',
        status: 'manual',
        confidenceTier: 'green',
        rulesVersion: '4.59',
        currentSourceHash: def.sourceHash,
        currentEffectHash: def.effectHash,
        definitionJson: JSON.stringify(def),
        updatedAt: new Date().toISOString(),
      })
      .run();

    const resImmutable = await app.inject({
      method: 'GET',
      url: `/api/admin/images/${cardId}?v=deadbeef`,
    });
    expect(resImmutable.statusCode).toBe(200);
    expect(resImmutable.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const etag = resImmutable.headers['etag'];
    expect(etag).toBeTruthy();
    expect(resImmutable.headers['last-modified']).toBeTruthy();

    const res304 = await app.inject({
      method: 'GET',
      url: `/api/admin/images/${cardId}?v=deadbeef`,
      headers: { 'if-none-match': String(etag) },
    });
    expect(res304.statusCode).toBe(304);

    const resPlain = await app.inject({
      method: 'GET',
      url: `/api/admin/images/${cardId}`,
    });
    expect(resPlain.statusCode).toBe(200);
    expect(resPlain.headers['cache-control']).toBe('public, max-age=604800, stale-while-revalidate=2592000');

    await app.close();
    fs.rmSync(tmpImages, { recursive: true, force: true });
  });
});
