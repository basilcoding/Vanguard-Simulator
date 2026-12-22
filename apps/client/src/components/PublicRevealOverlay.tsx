import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles, X } from 'lucide-react';
import type { CardDefinition, PlayerId } from '@vanguard/schema';
import type { PublicRevealItem } from '@vanguard/protocol';
import { CardTile } from './CardTile.js';

const REVEAL_DURATION_MS = 2500;

interface PublicRevealOverlayProps {
  reveals: PublicRevealItem[];
  myPid: PlayerId;
  playersById: Record<PlayerId, string>;
  knownDefinitions: Record<string, CardDefinition>;
  animSpeed: 'normal' | 'fast' | 'instant';
}

function buildRevealHeading(r: PublicRevealItem, isMe: boolean, ownerName: string): string {
  const actor = isMe ? 'You' : ownerName;
  const ctx = r.contextLabel ? ` (${r.contextLabel})` : '';
  switch (r.kind) {
    case 'drive': {
      const num = r.checkNumber ? ` #${r.checkNumber}` : '';
      return r.triggerIcon
        ? `${actor} Drive Trigger Check${num}!`
        : `${actor} Drive Checked${num}`;
    }
    case 'damage':
      return r.triggerIcon
        ? `${actor} Damage Trigger Check!`
        : `${actor} Damage Checked`;
    case 'draw':
      return isMe
        ? `You Drew This Card${ctx}`
        : `${ownerName} Drew a Card${ctx}`;
    case 'lookPick':
      return r.defId
        ? `${actor} Revealed & Took This Card${ctx}`
        : `${ownerName} Took a Card${ctx}`;
    case 'ride':
      return `${actor} Rode`;
    case 'stride':
      return `${actor} Strode`;
    case 'call':
      return `${actor} Called This Unit`;
    case 'guard':
      return `${actor} Guarded With${ctx}`;
    case 'order':
      return `${actor} Played Order`;
    case 'heal':
      return `${actor} Healed This Card`;
    case 'soulBlast':
      return `${actor} Soul-Blasted${ctx}`;
    case 'soulCharge':
      return `${actor} Soul-Charged${ctx}`;
  }
}

export const PublicRevealOverlay: React.FC<PublicRevealOverlayProps> = ({
  reveals,
  myPid,
  playersById,
  knownDefinitions,
  animSpeed,
}) => {
  // Seed seenIds with any historical reveals present on mount so rejoining doesn't replay old history
  const seenIdsRef = useRef<Set<string>>(new Set(reveals.map((r) => r.id)));
  const queueRef = useRef<PublicRevealItem[]>([]);
  const [current, setCurrent] = useState<PublicRevealItem | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [progressPct, setProgressPct] = useState(100);

  const timerRef = useRef<number | null>(null);
  const tickRef = useRef<number | null>(null);
  const remainingRef = useRef<number>(REVEAL_DURATION_MS);
  const startedAtRef = useRef<number>(0);

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (tickRef.current !== null) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  const showNextRef = useRef<() => void>(() => {});

  const startCountdown = useCallback(
    (durationMs: number) => {
      clearTimers();
      remainingRef.current = durationMs;
      startedAtRef.current = Date.now();
      setProgressPct((durationMs / REVEAL_DURATION_MS) * 100);
      tickRef.current = window.setInterval(() => {
        const left = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
        setProgressPct((left / REVEAL_DURATION_MS) * 100);
      }, 50);
      timerRef.current = window.setTimeout(() => {
        clearTimers();
        showNextRef.current();
      }, durationMs);
    },
    [clearTimers],
  );

  showNextRef.current = () => {
    const next = queueRef.current.shift() ?? null;
    setQueuedCount(queueRef.current.length);
    setCurrent(next);
    setIsHovered(false);
    if (next) {
      startCountdown(REVEAL_DURATION_MS);
    }
  };

  useEffect(() => {
    const fresh = reveals.filter((r) => !seenIdsRef.current.has(r.id));
    if (fresh.length === 0) return;
    for (const r of fresh) {
      seenIdsRef.current.add(r.id);
      queueRef.current.push(r);
    }
    setQueuedCount(queueRef.current.length);
    if (!current) {
      showNextRef.current();
    }
  }, [reveals, current]);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  const dismissCurrent = () => {
    clearTimers();
    showNextRef.current();
  };

  const skipAll = () => {
    clearTimers();
    queueRef.current = [];
    setQueuedCount(0);
    setCurrent(null);
    setIsHovered(false);
  };

  const handleMouseEnter = () => {
    if (!current) return;
    setIsHovered(true);
    const left = Math.max(500, remainingRef.current - (Date.now() - startedAtRef.current));
    remainingRef.current = left;
    setProgressPct((left / REVEAL_DURATION_MS) * 100);
    clearTimers();
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
    if (current) {
      startCountdown(Math.max(500, remainingRef.current));
    }
  };

  const isMe = current ? current.owner === myPid : false;
  const ownerName = current ? (playersById[current.owner] ?? current.owner) : '';
  const heading = current ? buildRevealHeading(current, isMe, ownerName) : '';
  const cardDef = current?.defId ? knownDefinitions[current.defId] : undefined;
  const isTrigger = Boolean(
    current?.triggerIcon && (current.kind === 'drive' || current.kind === 'damage'),
  );

  return (
    <AnimatePresence>
      {current && (
        <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4">
          <motion.div
            key={current.id}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            initial={animSpeed === 'instant' ? { opacity: 1 } : { opacity: 0, scale: 0.78, y: -16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={animSpeed === 'instant' ? { opacity: 0 } : { opacity: 0, scale: 0.86, y: 12 }}
            transition={{ type: 'spring', stiffness: 320, damping: 24 }}
            className={`pointer-events-auto relative rounded-2xl border-2 p-5 shadow-2xl backdrop-blur-md flex flex-col items-center gap-3 min-w-72 max-w-sm ${
              isTrigger
                ? 'bg-gradient-to-b from-amber-950/95 via-slate-950/95 to-slate-950/95 border-amber-400 shadow-amber-500/40'
                : current.kind === 'ride' || current.kind === 'stride'
                  ? 'bg-gradient-to-b from-indigo-950/95 via-slate-950/95 to-slate-950/95 border-amber-300 shadow-amber-500/35'
                  : isMe
                    ? 'bg-slate-950/95 border-cyan-400 shadow-cyan-500/35'
                    : 'bg-slate-950/95 border-rose-400 shadow-rose-500/35'
            }`}
          >
            <div className="absolute top-2.5 right-2.5 flex items-center gap-1">
              {queuedCount > 0 && (
                <button
                  type="button"
                  onClick={skipAll}
                  className="px-2 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-300 text-[10px] font-bold shadow"
                  title="Skip remaining queued reveals"
                >
                  Skip ({queuedCount + 1})
                </button>
              )}
              <button
                type="button"
                onClick={dismissCurrent}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-[11px] font-bold inline-flex items-center gap-1 shadow"
                title="Close preview immediately"
              >
                <X className="w-3.5 h-3.5" /> Close
              </button>
            </div>

            <div className="text-center pr-20 pl-2">
              <div
                className={`text-[11px] font-black uppercase tracking-wider inline-flex items-center gap-1 ${
                  isTrigger || current.kind === 'ride' || current.kind === 'stride'
                    ? 'text-amber-300'
                    : isMe
                      ? 'text-cyan-300'
                      : 'text-rose-300'
                }`}
              >
                {isTrigger && <Sparkles className="w-3.5 h-3.5" />}
                {heading}
              </div>
              <div className="text-base font-black text-white mt-0.5">
                {current.defId ? current.cardName : 'Hidden Card (Drawn to Hand)'}
              </div>
              {isTrigger && current.triggerIcon && (
                <div className="mt-1 inline-block px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase shadow">
                  {current.triggerIcon} TRIGGER!
                </div>
              )}
            </div>

            {cardDef && current.defId ? (
              <CardTile def={cardDef} size="full" forceFaceUp disableHoverPopup animSpeed="instant" />
            ) : (
              <div className="w-44 h-64 rounded-xl border border-cyan-500/40 overflow-hidden bg-slate-900 shadow-inner">
                <img src="/card-back.webp" alt="Hidden card drawn" className="w-full h-full object-cover" />
              </div>
            )}

            {/* 2.5-second countdown bar (pauses while hovered!) */}
            <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                style={{ width: `${progressPct}%` }}
                className={`h-full transition-[width] duration-75 ${
                  isTrigger ? 'bg-amber-400' : isMe ? 'bg-cyan-400' : 'bg-rose-400'
                }`}
              />
            </div>
            <div className="text-[10px] text-slate-400">
              {isHovered ? (
                <strong className="text-amber-300">Paused while hovering — move away to resume</strong>
              ) : (
                <>
                  Shown to both players for 2.5s — hover to keep or click <strong>Close</strong>
                </>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
