import { create } from 'zustand';
import type {
  CardDefinition,
  GameAction,
  GameEvent,
  GameFormat,
  ManualOverrideAction,
  PlayerId,
} from '@vanguard/schema';
import type {
  ClientIntent,
  DeckList,
  SanitizedCardView,
  SanitizedGameView,
  ServerMessage,
} from '@vanguard/protocol';
import { soundFx } from '../audio/sound-fx.js';
import { preloadCardImages } from '../utils/cardImage.js';

export interface ChatEntry {
  sender: string;
  message: string;
  emote?: string;
  timestamp: string;
}

interface SavedSession {
  roomId: string;
  inviteCode: string;
  roomMode: 'vs-bot' | 'pvp' | 'tutorial';
  playerRole: PlayerId | 'spectator';
  playerName: string;
  sessionToken?: string;
}

const SESSION_KEY = 'vanguard_active_session_v1';
const CATALOG_CACHE_KEY = 'vanguard_catalog_cache_v1';

function loadSavedSession(): SavedSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as SavedSession) : null;
  } catch {
    return null;
  }
}

function saveSession(s: SavedSession | null): void {
  try {
    if (!s) window.localStorage.removeItem(SESSION_KEY);
    else window.localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}

interface GameStoreState {
  screen: 'lobby' | 'arena' | 'decks' | 'replays' | 'symbols';
  cardsCatalog: CardDefinition[];
  decksCatalog: DeckList[];
  roomId: string | null;
  inviteCode: string | null;
  sessionToken: string | null;
  savedSession: SavedSession | null;
  roomMode: 'vs-bot' | 'pvp' | 'tutorial';
  playerRole: PlayerId | 'spectator';
  playerName: string;
  wsConnected: boolean;
  lobbyPendingAction: string | null;
  pendingArenaAction: boolean;
  pendingActionLabel: string | null;
  view: SanitizedGameView | null;
  lastError: string | null;
  hoveredCard: { def?: CardDefinition; instance?: SanitizedCardView } | null;
  selectedHandUid: string | null;
  selectedAttackerUid: string | null;
  selectedBoosterUid: string | null;
  whyEvent: GameEvent | null;
  manualPanelOpen: boolean;
  bugModalEvent: GameEvent | null;
  soundMuted: boolean;
  animSpeed: 'normal' | 'fast' | 'instant';
  chats: ChatEntry[];
  ws: WebSocket | null;
  lastProcessedEventSeq: number;

  setScreen: (s: 'lobby' | 'decks' | 'replays' | 'arena' | 'symbols') => void;
  setPlayerName: (name: string) => void;
  loadCatalog: () => Promise<void>;
  createAndJoinRoom: (opts: {
    mode: 'vs-bot' | 'pvp' | 'tutorial';
    format?: GameFormat;
    p0DeckId: string;
    p1DeckId: string;
    strictMode?: boolean;
  }) => Promise<void>;
  joinRoomByCode: (inviteCode: string, deckId: string, asSpectator?: boolean) => Promise<void>;
  rejoinSavedSession: () => Promise<void>;
  connectWebSocket: (roomId: string, role: PlayerId | 'spectator', token?: string | null) => void;
  disconnectRoom: () => void;
  sendIntent: (intent: ClientIntent) => void;
  submitAction: (action: GameAction) => void;
  submitManualOverride: (override: ManualOverrideAction) => void;
  requestUndo: () => void;
  respondUndo: (accept: boolean) => void;
  rematch: () => void;
  sendChat: (message: string, emote?: string) => void;
  setHoveredCard: (h: { def?: CardDefinition; instance?: SanitizedCardView } | null) => void;
  setSelectedHandUid: (uid: string | null) => void;
  setSelectedAttackerUid: (uid: string | null) => void;
  setSelectedBoosterUid: (uid: string | null) => void;
  setWhyEvent: (e: GameEvent | null) => void;
  setManualPanelOpen: (open: boolean) => void;
  setBugModalEvent: (e: GameEvent | null) => void;
  toggleMute: () => void;
  setAnimSpeed: (spd: 'normal' | 'fast' | 'instant') => void;
  clearError: () => void;
}

function triggerSoundsForNewEvents(events: GameEvent[], prevSeq: number): number {
  let maxSeq = prevSeq;
  for (const ev of events) {
    if (ev.seq <= prevSeq) continue;
    maxSeq = Math.max(maxSeq, ev.seq);
    if (ev.type === 'CARD_MOVED' && ev.payload['toZone'] === 'vanguardCircle') soundFx.playRide();
    else if (ev.type === 'CARD_MOVED' && ev.payload['toZone'] === 'rearGuardCircle') soundFx.playCall();
    else if (ev.type === 'ATTACK_DECLARED') soundFx.playAttack();
    else if (ev.type === 'CARD_MOVED' && ev.payload['toZone'] === 'guardianCircle') soundFx.playGuard();
    else if (ev.type === 'TRIGGER_RESOLVED') soundFx.playTrigger(ev.summary.includes('OVER'));
    else if (ev.type === 'ATTACK_HIT' || ev.type === 'DAMAGE_CHECK') soundFx.playDamage();
    else if (ev.type === 'GAME_ENDED') soundFx.playVictory();
  }
  return maxSeq;
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  screen: 'lobby',
  cardsCatalog: [],
  decksCatalog: [],
  roomId: null,
  inviteCode: null,
  sessionToken: null,
  savedSession: typeof window !== 'undefined' ? loadSavedSession() : null,
  roomMode: 'vs-bot',
  playerRole: 'p0',
  playerName: 'Aichi',
  wsConnected: false,
  lobbyPendingAction: null,
  pendingArenaAction: false,
  pendingActionLabel: null,
  view: null,
  lastError: null,
  hoveredCard: null,
  selectedHandUid: null,
  selectedAttackerUid: null,
  selectedBoosterUid: null,
  whyEvent: null,
  manualPanelOpen: false,
  bugModalEvent: null,
  soundMuted: false,
  animSpeed: 'normal',
  chats: [],
  ws: null,
  lastProcessedEventSeq: 0,

  setScreen: (screen) => set({ screen }),
  setPlayerName: (playerName) => set({ playerName }),

  loadCatalog: async () => {
    // Hydrate cached saved cards & decks instantly on reload/over ngrok, then revalidate in background.
    try {
      const cachedRaw = window.localStorage.getItem(CATALOG_CACHE_KEY);
      if (cachedRaw && get().cardsCatalog.length === 0) {
        const cached = JSON.parse(cachedRaw) as { cards?: CardDefinition[]; decks?: DeckList[] };
        if (Array.isArray(cached.cards) && Array.isArray(cached.decks)) {
          set({ cardsCatalog: cached.cards, decksCatalog: cached.decks });
          setTimeout(() => preloadCardImages(cached.cards!, false), 200);
        }
      }
    } catch {
      // ignore corrupted/unavailable cache
    }
    const res = await fetch('/api/catalog');
    if (!res.ok) return;
    const data = (await res.json()) as { cards: CardDefinition[]; decks: DeckList[] };
    set({ cardsCatalog: data.cards, decksCatalog: data.decks });
    try {
      window.localStorage.setItem(
        CATALOG_CACHE_KEY,
        JSON.stringify({ cards: data.cards, decks: data.decks }),
      );
    } catch {
      // ignore storage quota errors
    }
    // Warm browser image cache quietly for all saved cards.
    setTimeout(() => preloadCardImages(data.cards, false), 600);
  },

  createAndJoinRoom: async (opts) => {
    set({ lobbyPendingAction: opts.mode, lastError: null });
    try {
      const playerName = get().playerName || 'Fighter 1';
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: opts.mode,
          format: opts.format ?? 'premium',
          strictMode: opts.strictMode ?? false,
          playerName,
          p0DeckId: opts.p0DeckId,
          p1DeckId: opts.p1DeckId,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        set({ lastError: err.error ?? 'Failed to create room.' });
        return;
      }
      const data = (await res.json()) as {
        roomId: string;
        inviteCode: string;
        mode: 'vs-bot' | 'pvp' | 'tutorial';
        role?: PlayerId;
        playerToken?: string;
        view: SanitizedGameView | null;
      };
      const role = data.role ?? 'p0';
      const token = data.playerToken ?? null;
      const saved: SavedSession = {
        roomId: data.roomId,
        inviteCode: data.inviteCode,
        roomMode: data.mode,
        playerRole: role,
        playerName,
        sessionToken: token ?? undefined,
      };
      saveSession(saved);
      set({
        roomId: data.roomId,
        inviteCode: data.inviteCode,
        roomMode: data.mode,
        playerRole: role,
        sessionToken: token,
        savedSession: saved,
        view: data.view,
        screen: 'arena',
        lastError: null,
        lastProcessedEventSeq: data.view?.events[data.view.events.length - 1]?.seq ?? 0,
      });
      get().connectWebSocket(data.roomId, role, token);
    } finally {
      set({ lobbyPendingAction: null });
    }
  },

  joinRoomByCode: async (inviteCode, deckId, asSpectator = false) => {
    set({ lobbyPendingAction: asSpectator ? 'watch' : 'join', lastError: null });
    try {
      const playerName = get().playerName || 'Fighter 2';
      const saved = get().savedSession;
      const matchingToken =
        saved && (saved.inviteCode === inviteCode.toUpperCase() || saved.roomId === inviteCode)
          ? saved.sessionToken
          : undefined;
      const res = await fetch('/api/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inviteCode,
          playerName,
          deckId,
          asSpectator,
          sessionToken: asSpectator ? undefined : matchingToken,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        set({ lastError: err.error ?? 'Failed to join room.' });
        return;
      }
      const data = (await res.json()) as {
        roomId: string;
        inviteCode?: string;
        mode?: 'vs-bot' | 'pvp' | 'tutorial';
        role: PlayerId | 'spectator';
        playerToken?: string;
        view: SanitizedGameView | null;
      };
      const token = data.playerToken ?? null;
      const mode = data.mode ?? 'pvp';
      const nextSaved: SavedSession | null =
        data.role === 'spectator'
          ? get().savedSession
          : {
              roomId: data.roomId,
              inviteCode: data.inviteCode ?? inviteCode.toUpperCase(),
              roomMode: mode,
              playerRole: data.role,
              playerName,
              sessionToken: token ?? undefined,
            };
      if (data.role !== 'spectator') saveSession(nextSaved);
      set({
        roomId: data.roomId,
        inviteCode: data.inviteCode ?? inviteCode.toUpperCase(),
        roomMode: mode,
        playerRole: data.role,
        sessionToken: token,
        savedSession: nextSaved,
        view: data.view,
        screen: 'arena',
        lastError: null,
        lastProcessedEventSeq: data.view?.events[data.view.events.length - 1]?.seq ?? 0,
      });
      get().connectWebSocket(data.roomId, data.role, token);
    } finally {
      set({ lobbyPendingAction: null });
    }
  },

  rejoinSavedSession: async () => {
    const saved = get().savedSession;
    if (!saved) return;
    set({ playerName: saved.playerName });
    await get().joinRoomByCode(saved.roomId, 'deck-keter-sovereign', false);
  },

  connectWebSocket: (roomId, role, tokenArg) => {
    const existing = get().ws;
    if (existing) existing.close();

    const token = tokenArg !== undefined ? tokenArg : get().sessionToken;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const name = encodeURIComponent(get().playerName || 'Fighter');
    const tokParam = token ? `&token=${encodeURIComponent(token)}` : '';
    const url = `${proto}//${window.location.host}/ws?roomId=${roomId}&playerId=${role}&name=${name}${tokParam}`;
    const ws = new WebSocket(url);

    ws.onopen = () => {
      set({ wsConnected: true });
      const v = get().view;
      if (v) {
        ws.send(
          JSON.stringify({
            kind: 'REQUEST_RESYNC',
            matchId: v.matchId,
            lastSeenSeq: v.seq,
          } satisfies ClientIntent),
        );
      }
    };

    ws.onmessage = (evt) => {
      const msg = JSON.parse(String(evt.data)) as ServerMessage;
      if (msg.kind === 'STATE_SYNC') {
        const nextSeq = triggerSoundsForNewEvents(msg.view.events, get().lastProcessedEventSeq);
        preloadCardImages(Object.values(msg.view.knownDefinitions), true);
        set({
          view: msg.view,
          lastProcessedEventSeq: nextSeq,
          pendingArenaAction: false,
          pendingActionLabel: null,
          selectedHandUid: null,
          selectedAttackerUid: null,
          selectedBoosterUid: null,
        });
      } else if (msg.kind === 'ERROR') {
        set({ lastError: msg.message, pendingArenaAction: false, pendingActionLabel: null });
      } else if (msg.kind === 'CHAT_BROADCAST') {
        set((s) => ({
          chats: [
            ...s.chats.slice(-49),
            { sender: msg.sender, message: msg.message, emote: msg.emote, timestamp: msg.timestamp },
          ],
        }));
      }
    };

    ws.onclose = () => {
      set({ wsConnected: false });
      // Auto reconnect if still inside a room
      const currentRoom = get().roomId;
      if (currentRoom === roomId && get().screen === 'arena') {
        setTimeout(() => {
          if (get().roomId === roomId) {
            get().connectWebSocket(roomId, role, token);
          }
        }, 1500);
      }
    };

    set({ ws });
  },

  disconnectRoom: () => {
    const ws = get().ws;
    if (ws) ws.close();
    set({
      ws: null,
      wsConnected: false,
      roomId: null,
      view: null,
      screen: 'lobby',
      chats: [],
    });
  },

  sendIntent: (intent) => {
    const ws = get().ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(intent));
    }
  },

  submitAction: (action) => {
    const view = get().view;
    if (!view) return;
    set({ pendingArenaAction: true, pendingActionLabel: action.type });
    setTimeout(() => {
      if (get().pendingArenaAction) set({ pendingArenaAction: false, pendingActionLabel: null });
    }, 4000);
    get().sendIntent({
      kind: 'SUBMIT_ACTION',
      matchId: view.matchId,
      actionId: `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
    });
  },

  submitManualOverride: (override) => {
    const view = get().view;
    if (!view) return;
    set({ pendingArenaAction: true, pendingActionLabel: 'MANUAL' });
    setTimeout(() => {
      if (get().pendingArenaAction) set({ pendingArenaAction: false, pendingActionLabel: null });
    }, 4000);
    get().sendIntent({
      kind: 'MANUAL_OVERRIDE',
      matchId: view.matchId,
      actionId: `man-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      override,
    });
  },

  requestUndo: () => {
    const view = get().view;
    if (view) get().sendIntent({ kind: 'REQUEST_UNDO', matchId: view.matchId });
  },

  respondUndo: (accept) => {
    const view = get().view;
    if (view) get().sendIntent({ kind: 'RESPOND_UNDO', matchId: view.matchId, accept });
  },

  rematch: () => {
    const roomId = get().roomId;
    if (roomId) get().sendIntent({ kind: 'REMATCH', roomId });
  },

  sendChat: (message, emote) => {
    const roomId = get().roomId;
    if (roomId) get().sendIntent({ kind: 'CHAT', roomId, message, emote });
  },

  setHoveredCard: (hoveredCard) => set({ hoveredCard }),
  setSelectedHandUid: (selectedHandUid) => set({ selectedHandUid }),
  setSelectedAttackerUid: (selectedAttackerUid) => set({ selectedAttackerUid }),
  setSelectedBoosterUid: (selectedBoosterUid) => set({ selectedBoosterUid }),
  setWhyEvent: (whyEvent) => set({ whyEvent }),
  setManualPanelOpen: (manualPanelOpen) => set({ manualPanelOpen }),
  setBugModalEvent: (bugModalEvent) => set({ bugModalEvent }),
  toggleMute: () => {
    const next = !get().soundMuted;
    soundFx.muted = next;
    set({ soundMuted: next });
  },
  setAnimSpeed: (animSpeed) => set({ animSpeed }),
  clearError: () => set({ lastError: null }),
}));
