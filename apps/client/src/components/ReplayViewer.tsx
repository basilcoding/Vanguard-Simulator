import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Play, RotateCcw, ShieldCheck, SkipBack, SkipForward } from 'lucide-react';
import type { GameEvent } from '@vanguard/schema';

interface MatchSummary {
  id: string;
  format: string;
  seed: number;
  p0Name: string;
  p1Name: string;
  winner: string | null;
  finalHash: string | null;
  createdAt: string;
}

interface ReplayData {
  matchId: string;
  seed: number;
  format: string;
  winner: string | null;
  replayedHash: string;
  storedHash: string | null;
  actionCount: number;
  events: GameEvent[];
}

export const ReplayViewer: React.FC = () => {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selected, setSelected] = useState<ReplayData | null>(null);
  const [cursor, setCursor] = useState(0);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/matches')
      .then((r) => r.json())
      .then((d) => setMatches((d as { matches: MatchSummary[] }).matches || []))
      .catch(() => {});
  }, []);

  const loadReplay = async (matchId: string) => {
    setLoadingId(matchId);
    try {
      const res = await fetch(`/api/matches/${matchId}/replay`);
      if (!res.ok) return;
      const data = (await res.json()) as ReplayData;
      setSelected(data);
      setCursor(Math.min(10, data.events.length));
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-4 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-3">
        <h2 className="text-lg font-bold text-white">Stored Replays</h2>
        {matches.length === 0 && (
          <p className="text-sm text-slate-400">Play a match vs Bot or PvP to record deterministic replays.</p>
        )}
        <div className="space-y-2 max-h-[70vh] overflow-y-auto">
          {matches.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => loadReplay(m.id)}
              className={`w-full text-left p-3 rounded-lg border transition ${
                selected?.matchId === m.id
                  ? 'bg-cyan-950/50 border-cyan-500/60'
                  : 'bg-slate-950/70 border-slate-800 hover:border-slate-600'
              }`}
            >
              <div className="flex items-center justify-between text-sm font-bold text-white">
                <span className="inline-flex items-center gap-1.5">
                  {loadingId === m.id && <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />}
                  {m.p0Name} vs {m.p1Name}
                </span>
                <span className="text-xs px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 uppercase">
                  {m.format}
                </span>
              </div>
              <div className="text-xs text-slate-400 mt-1">
                Winner: {m.winner ?? 'In Progress'} • Seed: {m.seed}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="lg:col-span-8 bg-slate-900/70 border border-slate-800 rounded-xl p-4 flex flex-col gap-4">
        {!selected ? (
          <div className="h-64 flex items-center justify-center text-slate-400 text-sm">
            Select a match to verify deterministic seed replay and scrub events.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-lg font-bold text-white">Replay: {selected.matchId}</h3>
                <div className="text-xs text-slate-400 flex items-center gap-3 mt-1">
                  <span>Seed: {selected.seed}</span>
                  <span>Actions: {selected.actionCount}</span>
                  <span className="inline-flex items-center gap-1 text-emerald-300 font-mono">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Replayed Hash: {selected.replayedHash}
                  </span>
                  {selected.storedHash && selected.storedHash === selected.replayedHash && (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Hash Verified
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCursor(0)}
                  className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setCursor(Math.max(0, cursor - 1))}
                  className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setCursor(Math.min(selected.events.length, cursor + 1))}
                  className="p-2 rounded bg-cyan-600 hover:bg-cyan-500 text-white"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setCursor(selected.events.length)}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white inline-flex items-center gap-1"
                >
                  <Play className="w-3.5 h-3.5" /> End ({selected.events.length})
                </button>
              </div>
            </div>

            <input
              type="range"
              min={0}
              max={selected.events.length}
              value={cursor}
              onChange={(e) => setCursor(Number(e.target.value))}
              className="w-full accent-cyan-400"
            />

            <div className="max-h-[56vh] overflow-y-auto space-y-1.5 pr-1">
              {selected.events.slice(0, cursor).map((ev) => (
                <div
                  key={ev.seq}
                  className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 text-xs flex items-start justify-between gap-2"
                >
                  <div>
                    <span className="font-mono text-cyan-400 mr-2">#{ev.seq}</span>
                    <span className="font-semibold text-slate-200">{ev.summary}</span>
                  </div>
                  {ev.ruleId && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-950 border border-indigo-500/30 text-indigo-300 font-mono text-[10px] shrink-0">
                      CR {ev.ruleId}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
