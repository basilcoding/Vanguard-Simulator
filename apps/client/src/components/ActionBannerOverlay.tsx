import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Shield, Skull, Sparkles, Sword, X, Zap } from 'lucide-react';
import type { GameEvent } from '@vanguard/schema';

interface BannerItem {
  id: string;
  kind: 'hit' | 'blocked' | 'perfect' | 'trigger' | 'ability' | 'condition' | 'skipped' | 'move' | 'attack' | 'dominate';
  title: string;
  subtitle: string;
}

interface ActionBannerOverlayProps {
  events: GameEvent[];
  animSpeed: 'normal' | 'fast' | 'instant';
}

function eventToBanner(ev: GameEvent): BannerItem | null {
  const p = ev.payload;
  switch (ev.type) {
    case 'ATTACK_DECLARED':
      return {
        id: `ev-${ev.seq}`,
        kind: 'attack',
        title: 'ATTACK DECLARED!',
        subtitle: ev.summary,
      };
    case 'ATTACK_HIT':
      return {
        id: `ev-${ev.seq}`,
        kind: 'hit',
        title: `ATTACK HIT! (${Number(p['atkPower'] ?? 0).toLocaleString()} vs ${Number(p['defPower'] ?? 0).toLocaleString()})`,
        subtitle: ev.summary,
      };
    case 'ATTACK_BLOCKED':
      return {
        id: `ev-${ev.seq}`,
        kind: 'blocked',
        title: `ATTACK BLOCKED! (${Number(p['atkPower'] ?? 0).toLocaleString()} < ${Number(p['defPower'] ?? 0).toLocaleString()})`,
        subtitle: ev.summary,
      };
    case 'ATTACK_GUARDED_PERFECT':
      return {
        id: `ev-${ev.seq}`,
        kind: 'perfect',
        title: 'PERFECT GUARD — CANNOT BE HIT!',
        subtitle: ev.summary,
      };
    case 'TRIGGER_RESOLVED':
      return {
        id: `ev-${ev.seq}`,
        kind: 'trigger',
        title: 'TRIGGER RESOLVED!',
        subtitle: ev.summary,
      };
    case 'PERSONA_RIDE':
      return {
        id: `ev-${ev.seq}`,
        kind: 'trigger',
        title: 'PERSONA RIDE! (+10,000 Front Row • Draw 1)',
        subtitle: ev.summary,
      };
    case 'UNIT_DOMINATED':
      return {
        id: `ev-${ev.seq}`,
        kind: 'dominate',
        title: 'UNIT DOMINATED!',
        subtitle: ev.summary,
      };
    case 'CONDITION_MET':
      return {
        id: `ev-${ev.seq}`,
        kind: 'condition',
        title: 'CONDITION MET',
        subtitle: ev.summary,
      };
    case 'CONDITION_NOT_MET':
      return {
        id: `ev-${ev.seq}`,
        kind: 'skipped',
        title: 'BONUS CONDITION NOT MET',
        subtitle: ev.summary,
      };
    case 'ABILITY_SKIPPED':
      return {
        id: `ev-${ev.seq}`,
        kind: 'skipped',
        title: 'ABILITY NOT ACTIVATED',
        subtitle: ev.summary,
      };
    case 'ABILITY_RESOLVED':
    case 'TOP_DECK_REVEALED':
    case 'LOOK_TOP_DECK_RESOLVED':
      return {
        id: `ev-${ev.seq}`,
        kind: 'ability',
        title: ev.causeCardName ?? 'ABILITY',
        subtitle: ev.summary,
      };
    case 'CARD_MOVED': {
      const to = String(p['toZone'] ?? '');
      const from = String(p['fromZone'] ?? '');
      if (from === 'deck' && to === 'hand') {
        return { id: `ev-${ev.seq}`, kind: 'move', title: 'CARD DRAWN', subtitle: ev.summary };
      }
      if (to === 'vanguardCircle') {
        return { id: `ev-${ev.seq}`, kind: 'ability', title: 'RIDE / STRIDE', subtitle: ev.summary };
      }
      return null;
    }
    default:
      return null;
  }
}

export const ActionBannerOverlay: React.FC<ActionBannerOverlayProps> = ({ events, animSpeed }) => {
  const seenSeqRef = useRef<number>(events[events.length - 1]?.seq ?? 0);
  const [heroBanner, setHeroBanner] = useState<BannerItem | null>(null);
  const [heroHovered, setHeroHovered] = useState(false);
  const heroTimerRef = useRef<number | null>(null);
  const heroRemainingRef = useRef<number>(0);
  const heroStartedAtRef = useRef<number>(0);
  const heroIdRef = useRef<string | null>(null);

  const [toasts, setToasts] = useState<BannerItem[]>([]);
  const [toastsHovered, setToastsHovered] = useState(false);
  const toastTimersRef = useRef<Map<string, { timer: number | null; remaining: number; startedAt: number }>>(new Map());

  const clearHeroTimer = useCallback(() => {
    if (heroTimerRef.current !== null) {
      clearTimeout(heroTimerRef.current);
      heroTimerRef.current = null;
    }
  }, []);

  const startHeroTimer = useCallback(
    (id: string, ms: number) => {
      clearHeroTimer();
      heroIdRef.current = id;
      heroRemainingRef.current = ms;
      heroStartedAtRef.current = Date.now();
      heroTimerRef.current = window.setTimeout(() => {
        heroTimerRef.current = null;
        heroIdRef.current = null;
        setHeroBanner((cur) => (cur?.id === id ? null : cur));
      }, ms);
    },
    [clearHeroTimer],
  );

  const startToastTimer = useCallback((id: string, ms: number) => {
    const existing = toastTimersRef.current.get(id);
    if (existing?.timer !== null && existing?.timer !== undefined) {
      clearTimeout(existing.timer);
    }
    const startedAt = Date.now();
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, ms);
    toastTimersRef.current.set(id, { timer, remaining: ms, startedAt });
  }, []);

  // Cleanup timers ONLY on unmount — NEVER cancel hero/toast timers when unrelated events arrive!
  useEffect(() => {
    const mapAtMount = toastTimersRef.current;
    return () => {
      clearHeroTimer();
      for (const entry of mapAtMount.values()) {
        if (entry.timer !== null) clearTimeout(entry.timer);
      }
      mapAtMount.clear();
    };
  }, [clearHeroTimer]);

  // Process newly arrived events
  useEffect(() => {
    const fresh = events.filter((e) => e.seq > seenSeqRef.current);
    if (fresh.length === 0) return;
    seenSeqRef.current = fresh[fresh.length - 1]!.seq;

    const mapped = fresh.map(eventToBanner).filter((b): b is BannerItem => b !== null);
    if (mapped.length === 0) return;

    const displayMs = animSpeed === 'instant' ? 1800 : animSpeed === 'fast' ? 2200 : 3000;
    const hero = [...mapped]
      .reverse()
      .find((b) => b.kind === 'hit' || b.kind === 'blocked' || b.kind === 'perfect' || b.kind === 'trigger' || b.kind === 'dominate');

    if (hero) {
      setHeroBanner(hero);
      setHeroHovered(false);
      startHeroTimer(hero.id, displayMs);
    }

    const newToasts = mapped.filter((m) => m.id !== hero?.id);
    if (newToasts.length > 0) {
      setToasts((prev) => [...newToasts, ...prev].slice(0, 4));
      for (const t of newToasts) {
        if (!toastsHovered) {
          startToastTimer(t.id, displayMs + 800);
        } else {
          toastTimersRef.current.set(t.id, { timer: null, remaining: displayMs + 800, startedAt: Date.now() });
        }
      }
    }
  }, [events, animSpeed, startHeroTimer, startToastTimer, toastsHovered]);

  const handleHeroEnter = () => {
    if (!heroBanner) return;
    setHeroHovered(true);
    if (heroTimerRef.current !== null) {
      const elapsed = Date.now() - heroStartedAtRef.current;
      heroRemainingRef.current = Math.max(800, heroRemainingRef.current - elapsed);
      clearHeroTimer();
    }
  };

  const handleHeroLeave = () => {
    setHeroHovered(false);
    if (heroBanner && heroIdRef.current === heroBanner.id) {
      startHeroTimer(heroBanner.id, Math.max(800, heroRemainingRef.current));
    }
  };

  const handleToastsEnter = () => {
    setToastsHovered(true);
    const now = Date.now();
    for (const [id, entry] of toastTimersRef.current.entries()) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        const rem = Math.max(800, entry.remaining - (now - entry.startedAt));
        toastTimersRef.current.set(id, { timer: null, remaining: rem, startedAt: now });
      }
    }
  };

  const handleToastsLeave = () => {
    setToastsHovered(false);
    for (const [id, entry] of toastTimersRef.current.entries()) {
      if (entry.timer === null) {
        startToastTimer(id, Math.max(800, entry.remaining));
      }
    }
  };

  const heroColor =
    heroBanner?.kind === 'hit'
      ? 'from-rose-600 via-red-600 to-amber-500 border-amber-300 shadow-rose-500/60'
      : heroBanner?.kind === 'blocked'
        ? 'from-emerald-600 via-teal-600 to-sky-500 border-emerald-200 shadow-emerald-500/60'
        : heroBanner?.kind === 'perfect'
          ? 'from-cyan-500 via-sky-500 to-indigo-600 border-cyan-200 shadow-cyan-400/60'
          : heroBanner?.kind === 'dominate'
            ? 'from-fuchsia-700 via-purple-700 to-rose-700 border-fuchsia-300 shadow-fuchsia-500/60'
            : 'from-amber-500 via-yellow-500 to-orange-500 border-yellow-200 shadow-amber-400/60';

  const iconForKind = (k: BannerItem['kind']) => {
    if (k === 'hit' || k === 'attack') return <Sword className="w-4 h-4 shrink-0" />;
    if (k === 'blocked' || k === 'perfect') return <Shield className="w-4 h-4 shrink-0" />;
    if (k === 'dominate') return <Skull className="w-4 h-4 shrink-0" />;
    if (k === 'trigger') return <Sparkles className="w-4 h-4 shrink-0" />;
    if (k === 'condition') return <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-300" />;
    if (k === 'skipped') return <AlertTriangle className="w-4 h-4 shrink-0 text-amber-300" />;
    return <Zap className="w-4 h-4 shrink-0 text-cyan-300" />;
  };

  return (
    <>
      {/* Center Dramatic Combat / Trigger Impact Splash (hover keeps on screen, click X to close!) */}
      <div className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center px-4">
        <AnimatePresence>
          {heroBanner && (
            <motion.div
              key={heroBanner.id}
              onMouseEnter={handleHeroEnter}
              onMouseLeave={handleHeroLeave}
              initial={animSpeed === 'instant' ? { opacity: 1 } : { opacity: 0, scale: 0.65, y: -24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={animSpeed === 'instant' ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: -20 }}
              transition={{ type: 'spring', stiffness: 420, damping: 22 }}
              className={`pointer-events-auto relative max-w-xl w-full rounded-2xl border-2 bg-gradient-to-r px-6 py-3 text-center text-white shadow-2xl ${heroColor}`}
            >
              <button
                type="button"
                onClick={() => {
                  clearHeroTimer();
                  heroIdRef.current = null;
                  setHeroBanner(null);
                }}
                className="absolute top-2 right-2 p-1 rounded-lg bg-slate-950/35 hover:bg-slate-950/60 text-white"
                title="Close banner"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <div className="text-lg sm:text-2xl font-black tracking-wide drop-shadow pr-6">
                {heroBanner.title}
              </div>
              <div className="text-xs sm:text-sm font-semibold text-white/95 mt-0.5">
                {heroBanner.subtitle}
              </div>
              <div className="text-[9px] text-white/80 mt-0.5">
                {heroHovered ? 'Paused while hovering' : 'Hover to keep on screen'}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Live Ability & Card-Flow Announcement Stack (Middle-Left; hover keeps on screen!) */}
      <div
        onMouseEnter={handleToastsEnter}
        onMouseLeave={handleToastsLeave}
        className="pointer-events-auto fixed top-1/2 -translate-y-1/2 left-4 z-40 flex flex-col gap-1.5 max-w-xs"
      >
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={animSpeed === 'instant' ? { opacity: 1 } : { opacity: 0, x: -30, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={animSpeed === 'instant' ? { opacity: 0 } : { opacity: 0, x: -40 }}
              transition={{ duration: animSpeed === 'fast' ? 0.12 : 0.22 }}
              className={`rounded-xl border px-3 py-2 text-xs shadow-xl backdrop-blur ${
                t.kind === 'skipped'
                  ? 'bg-amber-950/90 border-amber-400/60 text-amber-100'
                  : t.kind === 'condition'
                    ? 'bg-emerald-950/90 border-emerald-400/60 text-emerald-100'
                    : 'bg-slate-900/92 border-cyan-500/50 text-slate-100'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                {iconForKind(t.kind)} {t.title}
              </div>
              <div className="text-[11px] opacity-90 mt-0.5">{t.subtitle}</div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </>
  );
};
