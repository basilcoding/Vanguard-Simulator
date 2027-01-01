import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { CardDefinition, GameEvent, PlayerId } from '@vanguard/schema';
import { getCardImageUrl } from '../utils/cardImage.js';

interface FlightItem {
  id: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  delay: number;
  duration: number;
  label: string;
  showBack: boolean;
  cardDef?: CardDefinition;
}

interface CardFlightOverlayProps {
  events: GameEvent[];
  myPid: PlayerId;
  knownDefinitions: Record<string, CardDefinition>;
  animSpeed: 'normal' | 'fast' | 'instant';
}

function findAnchorRect(pid: string, zone: string, circleId?: string | null): DOMRect | null {
  const candidates: string[] = [];
  if (circleId) {
    if (zone === 'guardianCircle' || circleId === 'GC') {
      candidates.push('[data-zone-anchor="shared:GC"]');
    }
    candidates.push(`[data-circle-anchor="${pid}:${circleId}"]`);
  }
  candidates.push(`[data-zone-anchor="${pid}:${zone}"]`);
  if (zone === 'trigger' || zone === 'orderArea') {
    candidates.push('[data-zone-anchor="shared:CENTER"]');
  }
  if (zone === 'vanguardCircle') {
    candidates.push(`[data-circle-anchor="${pid}:VC"]`);
  }
  if (zone === 'rearGuardCircle') {
    candidates.push(`[data-circle-anchor="${pid}:RC_LF"]`);
  }
  if (zone === 'guardianCircle') {
    candidates.push('[data-zone-anchor="shared:GC"]');
  }

  for (const sel of candidates) {
    const el = document.querySelector(sel);
    if (el) return el.getBoundingClientRect();
  }
  return null;
}

function centerOf(rect: DOMRect | null, fallbackX: number, fallbackY: number): { x: number; y: number } {
  if (!rect) return { x: fallbackX, y: fallbackY };
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export const CardFlightOverlay: React.FC<CardFlightOverlayProps> = ({
  events,
  myPid,
  knownDefinitions,
  animSpeed,
}) => {
  const seenSeqRef = useRef<number>(events[events.length - 1]?.seq ?? 0);
  const timersRef = useRef<number[]>([]);
  const [flights, setFlights] = useState<FlightItem[]>([]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    const fresh = events.filter((e) => e.seq > seenSeqRef.current);
    if (fresh.length === 0) return;
    seenSeqRef.current = fresh[fresh.length - 1]!.seq;
    if (animSpeed === 'instant') return;

    const moveEvents = fresh.filter((e) => e.type === 'CARD_MOVED').slice(-8);
    if (moveEvents.length === 0) return;

    const duration = animSpeed === 'fast' ? 0.32 : 0.72;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;

    const nextFlights: FlightItem[] = [];
    moveEvents.forEach((ev, idx) => {
      const p = ev.payload;
      const fromZone = String(p['fromZone'] ?? '');
      const toZone = String(p['toZone'] ?? '');
      if (!fromZone || !toZone) return;
      if (fromZone === toZone && p['fromCircleId'] === p['toCircleId']) return;

      const owner = String(p['owner'] ?? ev.actor ?? myPid);
      const fromCircleId = p['fromCircleId'] ? String(p['fromCircleId']) : null;
      const toCircleId = p['toCircleId'] ? String(p['toCircleId']) : null;
      const defId = p['defId'] ? String(p['defId']) : null;
      const cardDef = defId ? knownDefinitions[defId] : undefined;

      const isMine = owner === myPid;
      const fromRect = findAnchorRect(owner, fromZone, fromCircleId);
      const toRect = findAnchorRect(owner, toZone, toCircleId);

      const start = centerOf(fromRect, isMine ? vw * 0.78 : vw * 0.78, isMine ? vh * 0.62 : vh * 0.22);
      const end = centerOf(toRect, vw * 0.5, isMine ? vh * 0.78 : vh * 0.22);

      // Preserve hidden information: never reveal opponent hand draws or face-down deck->soul cards
      const isHiddenMove =
        toZone === 'deck' ||
        fromZone === 'deck' && (toZone === 'soul' || (!isMine && toZone === 'hand'));
      const showBack = isHiddenMove || !cardDef;

      const shortLabel =
        fromZone === 'deck' && toZone === 'hand'
          ? 'DRAW'
          : fromZone === 'deck' && toZone === 'soul'
            ? 'SOUL CHARGE'
            : fromZone === 'soul' && toZone === 'drop'
              ? 'SOUL BLAST'
              : toZone === 'damage'
                ? 'DAMAGE'
                : toZone === 'trigger'
                  ? 'TRIGGER!'
                  : toZone === 'guardianCircle'
                    ? 'GUARD'
                    : toZone === 'vanguardCircle'
                      ? 'RIDE'
                      : toZone === 'rearGuardCircle'
                        ? 'CALL'
                        : '';

      nextFlights.push({
        id: `fly-${ev.seq}-${idx}`,
        startX: start.x - 36,
        startY: start.y - 50,
        endX: end.x - 36,
        endY: end.y - 50,
        delay: idx * (animSpeed === 'fast' ? 0.08 : 0.16),
        duration,
        label: shortLabel,
        showBack,
        cardDef: showBack ? undefined : cardDef,
      });
    });

    if (nextFlights.length === 0) return;

    setFlights((prev) => [...prev, ...nextFlights].slice(-12));
    const maxEndMs = Math.ceil(
      Math.max(...nextFlights.map((f) => (f.delay + f.duration) * 1000)) + 260,
    );
    const ids = new Set(nextFlights.map((f) => f.id));
    const t = window.setTimeout(() => {
      setFlights((prev) => prev.filter((f) => !ids.has(f.id)));
      timersRef.current = timersRef.current.filter((x) => x !== t);
    }, maxEndMs);
    timersRef.current.push(t);
  }, [events, myPid, knownDefinitions, animSpeed]);

  if (animSpeed === 'instant') return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      <AnimatePresence>
        {flights.map((f) => (
          <motion.div
            key={f.id}
            initial={{ x: f.startX, y: f.startY, scale: 0.78, opacity: 0.95, rotate: -6 }}
            animate={{ x: f.endX, y: f.endY, scale: 1, opacity: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{
              delay: f.delay,
              duration: f.duration,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="absolute w-[72px] h-[100px] rounded-lg border-2 border-cyan-300/80 shadow-2xl shadow-cyan-500/40 overflow-hidden bg-slate-950"
          >
            {f.showBack || !f.cardDef ? (
              <img
                src="/card-back.webp"
                alt="Flying card"
                decoding="async"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="relative w-full h-full bg-gradient-to-b from-slate-800 to-slate-950 flex flex-col justify-between p-1">
                {f.cardDef.imagePath && (
                  <img
                    src={getCardImageUrl(f.cardDef)}
                    alt={f.cardDef.name}
                    decoding="async"
                    className="absolute inset-0 w-full h-full object-cover opacity-55"
                  />
                )}
                <span className="relative z-10 text-[9px] font-black text-amber-300 bg-slate-950/85 px-1 rounded w-fit">
                  G{f.cardDef.grade}
                </span>
                <span className="relative z-10 text-[8px] font-bold text-white leading-tight line-clamp-2 drop-shadow bg-slate-950/60 px-0.5 rounded">
                  {f.cardDef.name}
                </span>
              </div>
            )}
            {f.label && (
              <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded-full bg-cyan-400 text-slate-950 text-[8px] font-black whitespace-nowrap shadow">
                {f.label}
              </span>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
