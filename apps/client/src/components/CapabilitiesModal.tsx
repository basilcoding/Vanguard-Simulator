import React from 'react';
import { motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Radar, X, Zap } from 'lucide-react';
import type { AbilityReadinessView, PlayerTracker } from '@vanguard/protocol';

interface CapabilitiesModalProps {
  playerName: string;
  tracker?: PlayerTracker;
  readiness: AbilityReadinessView[];
  onClose: () => void;
}

export const CapabilitiesModal: React.FC<CapabilitiesModalProps> = ({
  playerName,
  tracker,
  readiness,
  onClose,
}) => {
  const readyNow = readiness.filter((r) => r.ready);
  const blocked = readiness.filter((r) => !r.ready);

  const counterCards: Array<{ label: string; value: string | number; accent: string }> = tracker
    ? [
        { label: 'Rode This Turn', value: tracker.normalRodeThisTurn ? 'YES (1/1 max)' : 'NO (0/1)', accent: tracker.normalRodeThisTurn ? 'text-amber-300' : 'text-emerald-300' },
        { label: 'Strode This Turn', value: tracker.strodeThisTurn ? 'YES' : 'NO', accent: 'text-cyan-300' },
        { label: 'Dominated Unit Attacked', value: tracker.dominatedAttackedThisTurn ? 'YES ✅' : 'NO', accent: tracker.dominatedAttackedThisTurn ? 'text-fuchsia-300' : 'text-slate-400' },
        { label: 'Dominated This Turn / Game', value: `${tracker.dominatedCountThisTurn} / ${tracker.totalDominatedThisGame}`, accent: 'text-fuchsia-300' },
        { label: 'Face-Up G Units (GB)', value: tracker.faceUpGUnitsCount, accent: 'text-amber-300' },
        { label: 'Attacks This Turn / Game', value: `${tracker.attacksThisTurn} / ${tracker.totalAttacksThisGame}`, accent: 'text-rose-300' },
        { label: 'Called This Turn (Unite)', value: tracker.calledToFieldOrGCThisTurn, accent: 'text-emerald-300' },
        { label: 'Put into Soul (Darkness)', value: tracker.putIntoSoulNonRideThisTurn, accent: 'text-purple-300' },
        { label: 'Cards Drawn This Turn', value: tracker.drawnThisTurn, accent: 'text-sky-300' },
        { label: 'Discarded This Turn', value: tracker.discardedThisTurn, accent: 'text-slate-200' },
        { label: 'Retired by Effect', value: tracker.retiredByEffectThisTurn, accent: 'text-rose-300' },
        { label: 'CB / SB Paid This Turn', value: `${tracker.counterBlastedThisTurn} / ${tracker.soulBlastedThisTurn}`, accent: 'text-amber-200' },
        { label: 'Bound / Locked This Turn', value: `${tracker.boundThisTurn} / ${tracker.lockedThisTurn}`, accent: 'text-indigo-300' },
        { label: 'Triggers Revealed Turn', value: tracker.triggersRevealedThisTurn, accent: 'text-yellow-300' },
        { label: 'Total Abilities Activated', value: tracker.totalAbilitiesActivatedThisGame, accent: 'text-cyan-300' },
        { label: 'World State', value: tracker.world || 'None', accent: 'text-purple-200' },
      ]
    : [];

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="max-w-4xl w-full max-h-[88vh] flex flex-col bg-slate-900 border border-cyan-500/50 rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
          <div className="flex items-center gap-2">
            <Radar className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="font-bold text-base text-white">{playerName} — Live Game Tracker & Future Capabilities</h2>
              <p className="text-[11px] text-slate-400">
                Real-time counters tracked every play so you know which card skills are ready now and exactly what is blocking the rest.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Live Tracked Counters */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase text-cyan-300">Live Turn & Game State Counters</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {counterCards.map((c) => (
                <div key={c.label} className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5">
                  <div className="text-[10px] text-slate-400 uppercase font-semibold">{c.label}</div>
                  <div className={`text-sm font-black mt-0.5 ${c.accent}`}>{c.value}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Ready Now */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Ready / Requirements Met ({readyNow.length})
            </h3>
            {readyNow.length === 0 ? (
              <p className="text-xs text-slate-500 bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                No abilities currently have all conditions & costs satisfied.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {readyNow.map((r) => (
                  <div key={`${r.cardUid}-${r.abilityId}`} className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/40 text-xs space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white flex items-center gap-1">
                        <Zap className="w-3.5 h-3.5 text-emerald-400" /> {r.cardName}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-bold uppercase text-[10px]">
                        {r.type}
                      </span>
                    </div>
                    <div className="text-[11px] text-emerald-200">
                      All zone, keyword, condition & cost checks satisfied!
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Blocked / Waiting */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase text-amber-300 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4" /> Locked / Missing Requirements ({blocked.length})
            </h3>
            {blocked.length === 0 ? (
              <p className="text-xs text-slate-500 bg-slate-950/50 border border-slate-800 rounded-lg p-3">
                No blocked abilities on your visible cards.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {blocked.map((r) => (
                  <div key={`${r.cardUid}-${r.abilityId}`} className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-100">{r.cardName}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-bold uppercase text-[10px]">
                        {r.type}
                      </span>
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-200/95">
                      {r.blockers.map((b, idx) => (
                        <li key={idx}>{b}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
