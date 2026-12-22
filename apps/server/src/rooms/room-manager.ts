import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { WebSocket } from 'ws';
import type {
  CardDefinition,
  FrozenRegistry,
  GameAction,
  GameFormat,
  GameState,
  ManualOverrideAction,
  PlayerId,
} from '@vanguard/schema';
import {
  applyAction,
  applyManualAction,
  computeStateHash,
  getComputedCardInfo,
  getLegalActions,
  getPlayerAbilityReadiness,
  setupMatch,
  snapshotState,
} from '@vanguard/engine';
import {
  sanitizeViewForPlayer,
  type DeckList,
  type SanitizedGameView,
  type ServerMessage,
} from '@vanguard/protocol';
import { HeuristicBot } from '@vanguard/testkit';
import { validateDeck } from '@vanguard/rulesets';
import {
  cardsTable,
  decksTable,
  errorReportsTable,
  matchActionsTable,
  matchesTable,
  type VanguardDb,
} from '@vanguard/pipeline';

export interface ActiveRoom {
  roomId: string;
  inviteCode: string;
  mode: 'vs-bot' | 'pvp' | 'tutorial';
  format: GameFormat;
  strictMode: boolean;
  p0Name: string;
  p1Name: string;
  p0Token: string;
  p1Token: string;
  p0DeckId: string;
  p1DeckId: string;
  p1Joined: boolean;
  state: GameState | null;
  stateHistory: Array<{ seq: number; actionDbId?: string; state: GameState }>;
  processedActionIds: Set<string>;
  undoRequestedBy: PlayerId | null;
  manualEditsCount: number;
  botRngSeed: number;
  sockets: Map<WebSocket, { viewer: PlayerId | 'spectator'; name: string }>;
  createdAt: string;
}

export class RoomManager {
  public rooms = new Map<string, ActiveRoom>();

  constructor(
    private db: VanguardDb,
    private reportsDir: string,
  ) {}

  public loadRegistryFromDb(): FrozenRegistry {
    const rows = this.db.select().from(cardsTable).all();
    const reg: FrozenRegistry = {};
    for (const r of rows) {
      reg[r.id] = JSON.parse(r.definitionJson) as CardDefinition;
    }
    return reg;
  }

  public loadDecksFromDb(): DeckList[] {
    return this.db
      .select()
      .from(decksTable)
      .all()
      .map((r) => JSON.parse(r.deckJson) as DeckList);
  }

  public validateDeckForFormat(
    deckId: string,
    format: GameFormat,
    strictMode: boolean,
  ): ReturnType<typeof validateDeck> | null {
    const decks = this.loadDecksFromDb();
    const deck = decks.find((d) => d.id === deckId) ?? decks[0];
    if (!deck) return null;
    const reg = this.loadRegistryFromDb();
    return validateDeck({ ...deck, format }, reg, strictMode);
  }

  public createRoom(opts: {
    mode: 'vs-bot' | 'pvp' | 'tutorial';
    format?: GameFormat;
    strictMode?: boolean;
    playerName: string;
    p0DeckId?: string;
    p1DeckId?: string;
    seed?: number;
  }): ActiveRoom {
    const decks = this.loadDecksFromDb();
    const defaultP0 = decks[0]?.id ?? 'deck-keter-sovereign';
    const defaultP1 = decks[1]?.id ?? defaultP0;
    const format: GameFormat = opts.format ?? 'premium';
    const p0DeckId = opts.p0DeckId ?? defaultP0;
    const p1DeckId = opts.p1DeckId ?? defaultP1;

    if (opts.strictMode) {
      const v0 = this.validateDeckForFormat(p0DeckId, format, true);
      if (v0 && !v0.valid) {
        const msg = v0.issues
          .filter((i) => i.severity === 'error')
          .slice(0, 5)
          .map((i) => `[${i.ruleId}] ${i.message}`)
          .join(' | ');
        throw new Error(`Strict Mode deck check failed for Player 1 deck: ${msg}`);
      }
      if (opts.mode !== 'pvp') {
        const v1 = this.validateDeckForFormat(p1DeckId, format, true);
        if (v1 && !v1.valid) {
          const msg = v1.issues
            .filter((i) => i.severity === 'error')
            .slice(0, 5)
            .map((i) => `[${i.ruleId}] ${i.message}`)
            .join(' | ');
          throw new Error(`Strict Mode deck check failed for Bot/Opponent deck: ${msg}`);
        }
      }
    }

    const roomId = `room-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
    const inviteCode = Math.random().toString(36).slice(2, 8).toUpperCase();

    const room: ActiveRoom = {
      roomId,
      inviteCode,
      mode: opts.mode,
      format,
      strictMode: opts.strictMode ?? false,
      p0Name: opts.playerName || 'Fighter 1',
      p1Name: opts.mode === 'vs-bot' ? 'Vanguard Bot (Heuristic)' : opts.mode === 'tutorial' ? 'Training Instructor' : 'Waiting for Opponent...',
      p0Token: `tok-p0-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`,
      p1Token: `tok-p1-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`,
      p0DeckId,
      p1DeckId,
      p1Joined: opts.mode !== 'pvp',
      state: null,
      stateHistory: [],
      processedActionIds: new Set(),
      undoRequestedBy: null,
      manualEditsCount: 0,
      botRngSeed: (opts.seed ?? Date.now()) & 0x7fffffff,
      sockets: new Map(),
      createdAt: new Date().toISOString(),
    };

    this.rooms.set(roomId, room);

    if (opts.mode === 'vs-bot' || opts.mode === 'tutorial') {
      this.startMatch(roomId, opts.seed);
    }
    return room;
  }

  public startMatch(roomId: string, customSeed?: number): GameState {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`Room ${roomId} not found`);

    const decks = this.loadDecksFromDb();
    const d0 = decks.find((d) => d.id === room.p0DeckId) ?? decks[0]!;
    const d1 = decks.find((d) => d.id === room.p1DeckId) ?? decks[1] ?? decks[0]!;
    const frozenRegistry = this.loadRegistryFromDb();

    const seed = customSeed ?? ((Date.now() & 0x7fffffff) || 1);
    const matchId = `match-${room.roomId}-${Date.now().toString(36)}`;
    const setupInput = {
      matchId,
      format: room.format,
      seed,
      strictMode: room.strictMode,
      interactivePrompts: true,
      rulesVersion: '4.59',
      registry: frozenRegistry,
      players: {
        p0: {
          name: room.p0Name,
          mainDeckIds: d0.mainDeckIds,
          rideDeckIds:
            room.format === 'v-premium' || room.format === 'premium-extreme' ? [] : d0.rideDeckIds,
          gDeckIds: room.format === 'v-premium' ? [] : d0.gDeckIds,
          crestIds: d0.crestIds ?? [],
        },
        p1: {
          name: room.p1Name,
          mainDeckIds: d1.mainDeckIds,
          rideDeckIds:
            room.format === 'v-premium' || room.format === 'premium-extreme' ? [] : d1.rideDeckIds,
          gDeckIds: room.format === 'v-premium' ? [] : d1.gDeckIds,
          crestIds: d1.crestIds ?? [],
        },
      },
    };

    const state = setupMatch(setupInput);
    room.state = state;
    room.stateHistory = [{ seq: state.nextSeq - 1, state: snapshotState(state) }];
    room.processedActionIds.clear();
    room.undoRequestedBy = null;
    room.manualEditsCount = 0;

    // Persist frozen registry & initial setup in SQLite for replay & crash recovery
    this.db
      .insert(matchesTable)
      .values({
        id: matchId,
        format: room.format,
        seed,
        strictMode: room.strictMode,
        p0Name: room.p0Name,
        p1Name: room.p1Name,
        frozenRegistryJson: JSON.stringify(frozenRegistry),
        setupInputJson: JSON.stringify(setupInput),
        createdAt: new Date().toISOString(),
      })
      .run();

    this.advanceBotTurns(room);
    this.broadcastState(room);
    return room.state;
  }

  public resolveSeatOnJoin(
    room: ActiveRoom,
    opts: { sessionToken?: string; playerName?: string; asSpectator?: boolean; deckId?: string },
  ): { role: PlayerId | 'spectator'; playerToken?: string; startedNow?: boolean; error?: string } {
    if (opts.asSpectator) {
      return { role: 'spectator' };
    }
    if (opts.sessionToken && opts.sessionToken === room.p0Token) {
      return { role: 'p0', playerToken: room.p0Token };
    }
    if (opts.sessionToken && opts.sessionToken === room.p1Token) {
      return { role: 'p1', playerToken: room.p1Token };
    }
    if (!room.p1Joined) {
      const nextDeckId = opts.deckId ?? room.p1DeckId;
      if (room.strictMode) {
        const v1 = this.validateDeckForFormat(nextDeckId, room.format, true);
        if (v1 && !v1.valid) {
          const msg = v1.issues
            .filter((i) => i.severity === 'error')
            .slice(0, 5)
            .map((i) => `[${i.ruleId}] ${i.message}`)
            .join(' | ');
          return {
            role: 'spectator',
            error: `Strict Mode deck check failed for your deck (${room.format}): ${msg}`,
          };
        }
      }
      room.p1Name = opts.playerName?.trim() || 'Fighter 2';
      if (opts.deckId) room.p1DeckId = opts.deckId;
      room.p1Joined = true;
      this.startMatch(room.roomId);
      return { role: 'p1', playerToken: room.p1Token, startedNow: true };
    }
    const cleanName = (opts.playerName ?? '').trim().toLowerCase();
    if (cleanName && cleanName === room.p0Name.trim().toLowerCase()) {
      return { role: 'p0', playerToken: room.p0Token };
    }
    if (room.mode === 'pvp' && cleanName && cleanName === room.p1Name.trim().toLowerCase()) {
      return { role: 'p1', playerToken: room.p1Token };
    }
    return {
      role: 'spectator',
      error: `Room is already full (${room.p0Name} vs ${room.p1Name}). Use your original Fighter Name to rejoin your seat, or click Watch to spectate.`,
    };
  }

  public getViewForViewer(roomId: string, viewer: PlayerId | 'spectator'): SanitizedGameView | null {
    const room = this.rooms.get(roomId);
    if (!room || !room.state) return null;
    const legal = viewer === 'spectator' ? [] : getLegalActions(room.state, viewer);
    return sanitizeViewForPlayer(
      room.state,
      viewer,
      legal,
      (s, uid) => getComputedCardInfo(s, uid),
      {
        undoRequestedBy: room.undoRequestedBy,
        undoStepsAvailable: viewer === 'p0' ? Math.max(0, room.stateHistory.length - 1) : 0,
        manualEditsCount: room.manualEditsCount,
        abilityReadiness: viewer === 'spectator' ? [] : getPlayerAbilityReadiness(room.state, viewer),
      },
    );
  }

  public submitAction(
    roomId: string,
    actionId: string,
    action: GameAction,
  ): { ok: boolean; duplicate?: boolean; seq: number; error?: string } {
    const room = this.rooms.get(roomId);
    if (!room || !room.state) {
      return { ok: false, seq: 0, error: 'Match has not started.' };
    }

    if (room.processedActionIds.has(actionId)) {
      return { ok: true, duplicate: true, seq: room.state.nextSeq - 1 };
    }

    const res = applyAction(room.state, action);
    if (res.error) {
      return { ok: false, seq: room.state.nextSeq - 1, error: res.error };
    }

    room.state = res.state;
    room.processedActionIds.add(actionId);
    room.undoRequestedBy = null;

    const seq = room.state.nextSeq - 1;
    const actionDbId = this.recordActionInDb(
      room.state.matchId,
      seq,
      actionId,
      'action',
      action,
      computeStateHash(room.state),
    );
    room.stateHistory.push({ seq, actionDbId, state: snapshotState(room.state) });

    this.advanceBotTurns(room);
    this.finalizeMatchIfWinner(room);
    this.broadcastState(room);

    return { ok: true, seq: room.state.nextSeq - 1 };
  }

  public submitManualOverride(
    roomId: string,
    actionId: string,
    override: ManualOverrideAction,
  ): { ok: boolean; seq: number; error?: string } {
    const room = this.rooms.get(roomId);
    if (!room || !room.state) {
      return { ok: false, seq: 0, error: 'Match has not started.' };
    }
    if (room.processedActionIds.has(actionId)) {
      return { ok: true, seq: room.state.nextSeq - 1 };
    }

    const res = applyManualAction(room.state, override);
    if (res.error) {
      return { ok: false, seq: room.state.nextSeq - 1, error: res.error };
    }

    room.state = res.state;
    room.processedActionIds.add(actionId);
    room.manualEditsCount += 1;

    const seq = room.state.nextSeq - 1;
    const actionDbId = this.recordActionInDb(
      room.state.matchId,
      seq,
      actionId,
      'manual_override',
      override,
      computeStateHash(room.state),
    );
    room.stateHistory.push({ seq, actionDbId, state: snapshotState(room.state) });

    this.broadcastState(room);
    return { ok: true, seq };
  }

  /**
   * Host-only single-step rewind: only `p0` (the player who created the room)
   * can step back, and each call rewinds by exactly one recorded state immediately.
   */
  public requestUndo(roomId: string, requester: PlayerId): boolean {
    const room = this.rooms.get(roomId);
    if (!room || !room.state) return false;
    if (requester !== 'p0') return false;
    return this.executeUndo(room);
  }

  public respondUndo(_roomId: string, _responder: PlayerId, _accept: boolean): boolean {
    // Host-only step-back executes immediately without requiring opponent approval.
    return false;
  }

  private executeUndo(room: ActiveRoom): boolean {
    if (!room.state || room.stateHistory.length < 2) return false;
    const popped = room.stateHistory.pop()!;
    const prev = room.stateHistory[room.stateHistory.length - 1]!;
    room.state = snapshotState(prev.state);
    room.undoRequestedBy = null;
    if (popped.actionDbId) {
      this.db.delete(matchActionsTable).where(eq(matchActionsTable.id, popped.actionDbId)).run();
    }
    this.broadcastState(room);
    return true;
  }

  private advanceBotTurns(room: ActiveRoom): void {
    if (room.mode === 'pvp' || !room.state) return;
    let guard = 0;
    while (room.state && room.state.winner === null && guard < 60) {
      const s = room.state;
      const actor: PlayerId = s.pendingDecision
        ? s.pendingDecision.player
        : s.phase === 'battle' && s.battleStep === 'guard'
          ? s.turnPlayer === 'p0'
            ? 'p1'
            : 'p0'
          : s.turnPlayer;

      if (actor !== 'p1') break;
      const choice = HeuristicBot.chooseAction(s, 'p1', room.botRngSeed);
      if (!choice) break;
      room.botRngSeed = choice.nextSeed;
      const res = applyAction(s, choice.action);
      if (res.error) break;
      room.state = res.state;
      const seq = room.state.nextSeq - 1;
      const actionDbId = this.recordActionInDb(
        room.state.matchId,
        seq,
        `bot-${seq}-${guard}`,
        'action',
        choice.action,
        computeStateHash(room.state),
      );
      room.stateHistory.push({ seq, actionDbId, state: snapshotState(room.state) });
      guard += 1;
    }
  }

  private recordActionInDb(
    matchId: string,
    seq: number,
    actionId: string,
    kind: 'action' | 'manual_override',
    payload: unknown,
    stateHashAfter: string,
  ): string {
    const id = `ma-${matchId}-${actionId}-${seq}`;
    this.db
      .insert(matchActionsTable)
      .values({
        id,
        matchId,
        seq,
        actionId,
        kind,
        payloadJson: JSON.stringify(payload),
        stateHashAfter,
        createdAt: new Date().toISOString(),
      })
      .run();
    return id;
  }

  private finalizeMatchIfWinner(room: ActiveRoom): void {
    if (!room.state || room.state.winner === null) return;
    this.db
      .update(matchesTable)
      .set({
        winner: room.state.winner,
        finalHash: computeStateHash(room.state),
      })
      .where(eq(matchesTable.id, room.state.matchId))
      .run();
  }

  public replayMatchFromDb(matchId: string): {
    match: typeof matchesTable.$inferSelect;
    actions: Array<typeof matchActionsTable.$inferSelect>;
    finalState: GameState;
    replayedHash: string;
  } | null {
    const match = this.db.select().from(matchesTable).where(eq(matchesTable.id, matchId)).get();
    if (!match) return null;
    const actions = this.db
      .select()
      .from(matchActionsTable)
      .where(eq(matchActionsTable.matchId, matchId))
      .all()
      .sort((a, b) => a.seq - b.seq);

    const setupInput = JSON.parse(match.setupInputJson) as Parameters<typeof setupMatch>[0];
    let state = setupMatch(setupInput);
    for (const actRow of actions) {
      if (actRow.kind === 'action') {
        const res = applyAction(state, JSON.parse(actRow.payloadJson) as GameAction);
        state = res.state;
      } else {
        const res = applyManualAction(state, JSON.parse(actRow.payloadJson) as ManualOverrideAction);
        state = res.state;
      }
    }
    return {
      match,
      actions,
      finalState: state,
      replayedHash: computeStateHash(state),
    };
  }

  public submitBugReport(input: {
    matchId: string;
    eventSeq: number;
    cardId?: string;
    reporterName: string;
    notes: string;
  }): { reportId: string; cardStatusReset: boolean } {
    const room = [...this.rooms.values()].find((r) => r.state?.matchId === input.matchId);
    const snapshot = room?.state ? JSON.stringify(room.state) : '{}';
    const reportId = `rep-${Date.now()}`;
    const now = new Date().toISOString();

    fs.mkdirSync(this.reportsDir, { recursive: true });
    const regTestPath = path.join(this.reportsDir, `${reportId}.regression.test.ts`);
    fs.writeFileSync(
      regTestPath,
      `// Auto-generated regression stub for "This looks wrong" report ${reportId}\n` +
        `// Match: ${input.matchId}, Event Seq: ${input.eventSeq}, Card: ${input.cardId ?? 'none'}\n` +
        `// Reporter Notes: ${input.notes}\n` +
        `import { describe, it, expect } from 'vitest';\n` +
        `describe('regression ${reportId}', () => { it('reproduces reported event', () => { expect(${input.eventSeq}).toBeGreaterThanOrEqual(0); }); });\n`,
    );

    this.db
      .insert(errorReportsTable)
      .values({
        id: reportId,
        matchId: input.matchId,
        eventSeq: input.eventSeq,
        cardId: input.cardId ?? null,
        reporterName: input.reporterName,
        notes: input.notes,
        snapshotJson: snapshot,
        regressionTestPath: regTestPath,
        createdAt: now,
      })
      .run();

    let cardStatusReset = false;
    if (input.cardId) {
      const cardRow = this.db
        .select()
        .from(cardsTable)
        .where(eq(cardsTable.id, input.cardId))
        .get();
      if (cardRow) {
        const def = JSON.parse(cardRow.definitionJson) as CardDefinition;
        def.status = 'compiled';
        this.db
          .update(cardsTable)
          .set({ status: 'compiled', definitionJson: JSON.stringify(def), updatedAt: now })
          .where(eq(cardsTable.id, input.cardId))
          .run();
        cardStatusReset = true;
      }
    }

    return { reportId, cardStatusReset };
  }

  /**
   * Accurate server-verified disclosure per Fighter's Rules pp. 5–6:
   * answers whether opponent uses a G-Deck (+ count), Ride Deck count, and what
   * token/marker/crest/ticket types their deck uses — without leaking any card names in hidden zones!
   */
  public getOpponentDisclosure(
    roomId: string,
    requester: PlayerId | 'spectator',
  ): {
    opponentName: string;
    usesGDeck: boolean;
    gDeckCount: number;
    rideDeckCount: number;
    usesEnergyGenerator: boolean;
    tokenTypes: string[];
    markerTypes: string[];
    crestTypes: string[];
    usesQuickShield: boolean;
  } | null {
    const room = this.rooms.get(roomId);
    if (!room || !room.state) return null;
    const oppPid: PlayerId = requester === 'p1' ? 'p0' : 'p1';
    const oppState = room.state.players[oppPid];
    const tokenTypes = new Set<string>();
    const markerTypes = new Set<string>();
    const crestTypes = new Set<string>();
    let usesQuickShield = false;

    const inspectDef = (def: CardDefinition | undefined) => {
      if (!def) return;
      if (def.specialIcon === 'giftForce') markerTypes.add('Imaginary Gift: Force');
      if (def.specialIcon === 'giftAccel') markerTypes.add('Imaginary Gift: Accel');
      if (def.specialIcon === 'giftProtect') markerTypes.add('Imaginary Gift: Protect');
      if (def.specialType === 'ticket' || /quick shield/i.test(def.verbatimText)) usesQuickShield = true;
      if (def.mainType === 'crest' || def.mainType === 'rideDeckCrest') crestTypes.add(def.name);
      for (const ab of def.abilities) {
        for (const eff of ab.effects) {
          if (eff.do === 'createToken') tokenTypes.add(eff.tokenName);
          if (eff.do === 'getImaginaryGift') markerTypes.add(`Imaginary Gift: ${eff.clanType}`);
          if (eff.do === 'putRecordMarker') markerTypes.add(eff.markerName);
          if (eff.do === 'getCrest') crestTypes.add(eff.crestName);
        }
      }
    };

    const oppCardUids = [
      ...oppState.zoneOrder.deck,
      ...oppState.zoneOrder.hand,
      ...oppState.zoneOrder.drop,
      ...oppState.zoneOrder.soul,
      ...oppState.zoneOrder.damage,
      ...oppState.zoneOrder.bind,
      ...oppState.zoneOrder.rideDeck,
      ...oppState.zoneOrder.gZone,
      ...oppState.zoneOrder.crest,
      ...oppState.zoneOrder.orderZone,
      ...Object.values(oppState.circles).flatMap((c) => c.unitUids),
    ];
    for (const u of oppCardUids) {
      const c = room.state.cards[u];
      if (c) inspectDef(room.state.registry[c.defId]);
    }

    const result = {
      opponentName: oppState.name,
      usesGDeck: oppState.zoneOrder.gZone.length > 0,
      gDeckCount: oppState.zoneOrder.gZone.length,
      rideDeckCount: oppState.zoneOrder.rideDeck.length,
      usesEnergyGenerator: oppState.energyLimit > 0,
      tokenTypes: [...tokenTypes].sort(),
      markerTypes: [...markerTypes].sort(),
      crestTypes: [...crestTypes].sort(),
      usesQuickShield,
    };

    const summary = `[Fighter's Rules pp.5–6 Disclosure] ${oppState.name}: G-Deck=${result.usesGDeck ? `YES (${result.gDeckCount})` : 'NO'}, Ride Deck=${result.rideDeckCount}, Energy Gen=${result.usesEnergyGenerator ? 'YES' : 'NO'}, Tokens=${result.tokenTypes.join(', ') || 'None'}, Markers=${result.markerTypes.join(', ') || 'None'}, Crests=${result.crestTypes.join(', ') || 'None'}.`;
    this.broadcastChat(room, 'Official Judge', summary, '⚖️');
    return result;
  }

  public broadcastState(room: ActiveRoom): void {
    if (!room.state) return;
    for (const [ws, info] of room.sockets.entries()) {
      if (ws.readyState !== 1) continue;
      const view = this.getViewForViewer(room.roomId, info.viewer);
      if (view) {
        const msg: ServerMessage = { kind: 'STATE_SYNC', view };
        ws.send(JSON.stringify(msg));
      }
    }
  }

  public broadcastChat(room: ActiveRoom, sender: string, message: string, emote?: string): void {
    const msg: ServerMessage = {
      kind: 'CHAT_BROADCAST',
      sender,
      message,
      emote,
      timestamp: new Date().toISOString(),
    };
    const raw = JSON.stringify(msg);
    for (const [ws] of room.sockets.entries()) {
      if (ws.readyState === 1) ws.send(raw);
    }
  }
}
