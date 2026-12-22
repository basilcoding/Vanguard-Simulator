import React, { useEffect, useMemo, useState } from 'react';
import type { GameFormat } from '@vanguard/schema';
import {
  Bot,
  BookOpen,
  Film,
  FolderOpen,
  GraduationCap,
  Loader2,
  ShieldCheck,
  Swords,
  Users,
  Wrench,
} from 'lucide-react';
import { useGameStore } from './store/gameStore.js';
import { ArenaBoard } from './components/ArenaBoard.js';
import { DeckBuilder } from './components/DeckBuilder.js';
import { ReplayViewer } from './components/ReplayViewer.js';
import { SymbolsGuide } from './components/SymbolsGuide.js';

const FORMAT_INFO: Record<GameFormat, { title: string; subtitle: string }> = {
  premium: {
    title: 'Premium – Clan Fight',
    subtitle: 'All Eras, single clan (+ matching nation cards), G-Deck 0–16, optional Ride Deck',
  },
  'premium-extreme': {
    title: 'Premium – Extreme Fight',
    subtitle: 'All Eras, mix any clans & nations freely, G-Deck 0–16, no Ride Deck',
  },
  'v-premium': {
    title: 'V Premium – Clan Fight',
    subtitle: '[V] Icon only, single clan, Imaginary Gifts, no Ride Deck & no G-Deck',
  },
  standard: {
    title: 'Standard – Nation Fight',
    subtitle: '[D] Icon only, single nation, 5-card Ride Deck (incl. Crest), ≤8 Crit/Draw/Front',
  },
};

export const App: React.FC = () => {
  const {
    screen,
    setScreen,
    playerName,
    setPlayerName,
    decksCatalog,
    loadCatalog,
    createAndJoinRoom,
    joinRoomByCode,
    rejoinSavedSession,
    savedSession,
    lobbyPendingAction,
    lastError,
  } = useGameStore();

  const [format, setFormat] = useState<GameFormat>('premium');
  const [p0DeckId, setP0DeckId] = useState('deck-keter-sovereign');
  const [p1DeckId, setP1DeckId] = useState('deck-dragon-tempest');
  const [inviteInput, setInviteInput] = useState('');
  const [strictMode, setStrictMode] = useState(false);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const matchingFormatDecks = useMemo(() => {
    const exact = decksCatalog.filter((d) => d.format === format);
    return exact.length > 0 ? exact : decksCatalog;
  }, [decksCatalog, format]);

  const handleFormatChange = (nextFmt: GameFormat) => {
    setFormat(nextFmt);
    const matching = decksCatalog.filter((d) => d.format === nextFmt);
    if (matching.length > 0) {
      setP0DeckId(matching[0]!.id);
      setP1DeckId((matching[1] ?? matching[0])!.id);
    }
  };

  if (screen === 'arena') {
    return <ArenaBoard />;
  }

  const busy = lobbyPendingAction !== null;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Global Navbar */}
      <nav className="border-b border-slate-800 bg-slate-900/90 backdrop-blur px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Swords className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="font-black text-base tracking-tight text-white">VANGUARD ARENA 2.0</div>
            <div className="text-[11px] text-cyan-300 font-semibold">
              CR ver. 4.59 &amp; Fighter's Rules • All 4 Official Formats
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => setScreen('lobby')}
            className={`px-3 py-1.5 rounded-lg font-semibold ${screen === 'lobby' ? 'bg-cyan-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            Play Lobby
          </button>
          <button
            type="button"
            onClick={() => setScreen('decks')}
            className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${screen === 'decks' ? 'bg-cyan-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            <FolderOpen className="w-4 h-4" /> Deck Folders & Cards
          </button>
          <button
            type="button"
            onClick={() => setScreen('replays')}
            className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${screen === 'replays' ? 'bg-cyan-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            <Film className="w-4 h-4" /> Replays
          </button>
          <button
            type="button"
            onClick={() => setScreen('symbols')}
            className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${screen === 'symbols' ? 'bg-cyan-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            <BookOpen className="w-4 h-4" /> Symbols & Icons
          </button>
          <a
            href="http://localhost:5174"
            target="_blank"
            rel="noreferrer"
            className="px-3 py-1.5 rounded-lg font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 inline-flex items-center gap-1.5"
          >
            <Wrench className="w-4 h-4" /> Card Studio & AI Scanner
          </a>
        </div>
      </nav>

      {screen === 'decks' && <DeckBuilder />}
      {screen === 'replays' && <ReplayViewer />}
      {screen === 'symbols' && <SymbolsGuide />}

      {screen === 'lobby' && (
        <div className="max-w-6xl mx-auto w-full p-6 space-y-6">
          {savedSession && (
            <div className="bg-cyan-950/60 border border-cyan-400/50 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs space-y-0.5">
                <div className="font-black text-sm text-cyan-200">Active Session Saved — Rejoin Your Exact Seat!</div>
                <div className="text-slate-300">
                  Invite: <strong className="font-mono text-amber-300">{savedSession.inviteCode}</strong> • Seat:{' '}
                  <strong className="uppercase text-emerald-300">{savedSession.playerRole}</strong> ({savedSession.playerName})
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void rejoinSavedSession()}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow"
              >
                {lobbyPendingAction === 'join' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Rejoin Match (Keep Hand & Seat)
              </button>
            </div>
          )}
          {/* Format Switcher Pills */}
          <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase text-slate-400">Select Game Format</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(['premium', 'premium-extreme', 'v-premium', 'standard'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => handleFormatChange(fmt)}
                    className={`p-3 rounded-xl border text-left transition ${
                      format === fmt
                        ? 'bg-cyan-950/60 border-cyan-400 shadow-lg shadow-cyan-500/10'
                        : 'bg-slate-950/70 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="font-bold text-sm text-white">{FORMAT_INFO[fmt].title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{FORMAT_INFO[fmt].subtitle}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-2 border-t border-slate-800">
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase text-slate-400">Fighter Name</label>
                <input
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm"
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase text-slate-400">Your Deck Folder</label>
                <select
                  value={p0DeckId}
                  onChange={(e) => setP0DeckId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm"
                >
                  {matchingFormatDecks.map((d) => (
                    <option key={d.id} value={d.id}>
                      [{d.format.toUpperCase()}] {d.name}
                    </option>
                  ))}
                  {matchingFormatDecks.length !== decksCatalog.length && (
                    <optgroup label="Other Formats">
                      {decksCatalog
                        .filter((d) => d.format !== format)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            [{d.format.toUpperCase()}] {d.name}
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase text-slate-400">Bot / Opponent Deck Folder</label>
                <select
                  value={p1DeckId}
                  onChange={(e) => setP1DeckId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm"
                >
                  {matchingFormatDecks.map((d) => (
                    <option key={d.id} value={d.id}>
                      [{d.format.toUpperCase()}] {d.name}
                    </option>
                  ))}
                  {matchingFormatDecks.length !== decksCatalog.length && (
                    <optgroup label="Other Formats">
                      {decksCatalog
                        .filter((d) => d.format !== format)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            [{d.format.toUpperCase()}] {d.name}
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-xs text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={strictMode}
                  onChange={(e) => setStrictMode(e.target.checked)}
                  className="accent-cyan-500"
                />
                <span>
                  Strict Verification Mode (unchecked = <strong>Lenient Mode</strong> with Manual Panel fallback for unverified/manual cards)
                </span>
              </label>
              <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                <ShieldCheck className="w-4 h-4" /> Pure Authoritative Server • 0 Hidden Info Leaks
              </span>
            </div>
          </div>

          {lastError && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-sm">
              {lastError}
            </div>
          )}

          {/* Mode Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-slate-900/70 border border-slate-800 hover:border-cyan-500/50 rounded-2xl p-6 flex flex-col justify-between gap-4 transition">
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-xl bg-cyan-500/15 text-cyan-300 flex items-center justify-center">
                  <Bot className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-bold text-white">Solo vs Tactical Bot</h2>
                <p className="text-sm text-slate-400">
                  Play {FORMAT_INFO[format].title} immediately against the heuristic AI.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => createAndJoinRoom({ mode: 'vs-bot', format, p0DeckId, p1DeckId, strictMode })}
                className="w-full py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white font-bold text-sm inline-flex items-center justify-center gap-2"
              >
                {lobbyPendingAction === 'vs-bot' && <Loader2 className="w-4 h-4 animate-spin" />}
                {lobbyPendingAction === 'vs-bot' ? 'Starting Solo Match...' : 'Launch Solo Match'}
              </button>
            </div>

            <div className="bg-slate-900/70 border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-6 flex flex-col justify-between gap-4 transition">
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center">
                  <Users className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-bold text-white">Online Multiplayer PvP</h2>
                <p className="text-sm text-slate-400">
                  Host a private {FORMAT_INFO[format].title} room with invite code & spectating.
                </p>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => createAndJoinRoom({ mode: 'pvp', format, p0DeckId, p1DeckId, strictMode })}
                  className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-sm inline-flex items-center justify-center gap-2"
                >
                  {lobbyPendingAction === 'pvp' && <Loader2 className="w-4 h-4 animate-spin" />}
                  {lobbyPendingAction === 'pvp' ? 'Creating Invite Room...' : 'Create PvP Invite Room'}
                </button>
                <div className="flex gap-1.5">
                  <input
                    value={inviteInput}
                    onChange={(e) => setInviteInput(e.target.value)}
                    placeholder="Invite Code..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white uppercase font-mono"
                  />
                  <button
                    type="button"
                    disabled={busy || !inviteInput.trim()}
                    onClick={() => joinRoomByCode(inviteInput.trim(), p0DeckId, false)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-bold text-white inline-flex items-center gap-1"
                  >
                    {lobbyPendingAction === 'join' && <Loader2 className="w-3 h-3 animate-spin" />}
                    Join
                  </button>
                  <button
                    type="button"
                    disabled={busy || !inviteInput.trim()}
                    onClick={() => joinRoomByCode(inviteInput.trim(), p0DeckId, true)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs text-slate-300 inline-flex items-center gap-1"
                  >
                    {lobbyPendingAction === 'watch' && <Loader2 className="w-3 h-3 animate-spin" />}
                    Watch
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-slate-900/70 border border-slate-800 hover:border-indigo-500/50 rounded-2xl p-6 flex flex-col justify-between gap-4 transition">
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center">
                  <GraduationCap className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-bold text-white">Guided Interactive Tutorial</h2>
                <p className="text-sm text-slate-400">
                  Learn Mulligans, Ride/Stride, Boosts, Guarding, and Triggers live on the arena.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => createAndJoinRoom({ mode: 'tutorial', format, p0DeckId, p1DeckId, strictMode: false })}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-sm inline-flex items-center justify-center gap-2"
              >
                {lobbyPendingAction === 'tutorial' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <BookOpen className="w-4 h-4" />
                )}
                {lobbyPendingAction === 'tutorial' ? 'Loading Tutorial...' : 'Start Guided Tutorial'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
