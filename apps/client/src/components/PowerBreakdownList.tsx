import React from 'react';
import { Shield, Sparkles, Sword } from 'lucide-react';
import type { PowerBreakdownEntry } from '@vanguard/protocol';

interface PowerBreakdownListProps {
  totalPower: number;
  powerBreakdown?: PowerBreakdownEntry[];
  statNotes?: string[];
}

export const PowerBreakdownList: React.FC<PowerBreakdownListProps> = ({
  totalPower,
  powerBreakdown = [],
  statNotes = [],
}) => {
  if (powerBreakdown.length === 0 && statNotes.length === 0) return null;

  return (
    <div className="rounded-lg bg-slate-950/95 border border-cyan-500/35 p-2 space-y-1.5 text-[11px] w-full">
      {powerBreakdown.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-black uppercase tracking-wide text-cyan-300 flex items-center gap-1">
            <Sword className="w-3 h-3 text-rose-400" /> Power Breakdown
          </div>
          <div className="space-y-0.5">
            {powerBreakdown.map((entry, idx) => {
              const isSet = entry.setValue !== undefined;
              const delta = entry.delta ?? 0;
              const valClass = isSet
                ? 'text-amber-300'
                : entry.category === 'base'
                  ? 'text-slate-200'
                  : delta >= 0
                    ? 'text-emerald-300'
                    : 'text-rose-300';
              return (
                <div key={idx} className="flex items-start justify-between gap-2 leading-tight">
                  <span className="text-slate-300 break-words min-w-0">{entry.label}</span>
                  <span className={`font-mono font-bold shrink-0 ${valClass}`}>
                    {isSet
                      ? `= ${entry.setValue!.toLocaleString()}`
                      : entry.category === 'base'
                        ? delta.toLocaleString()
                        : delta >= 0
                          ? `+${delta.toLocaleString()}`
                          : delta.toLocaleString()}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="pt-1 border-t border-slate-800 flex items-center justify-between font-black text-white">
            <span>Total Power</span>
            <span className="font-mono text-emerald-300">{totalPower.toLocaleString()}</span>
          </div>
        </div>
      )}

      {statNotes.length > 0 && (
        <div className="pt-1 border-t border-slate-800 space-y-0.5">
          <div className="text-[10px] font-black uppercase tracking-wide text-amber-300 flex items-center gap-1">
            <Sparkles className="w-3 h-3" /> Active Effects / Stats
          </div>
          {statNotes.map((note, idx) => (
            <div key={idx} className="text-[10px] text-amber-100/95 leading-snug flex items-start gap-1">
              <Shield className="w-2.5 h-2.5 text-sky-300 mt-0.5 shrink-0" />
              <span>{note}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
