import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Lock, Shield, Skull, Sparkles, Sword, Wrench } from 'lucide-react';
import type { CardDefinition } from '@vanguard/schema';
import type { SanitizedCardView } from '@vanguard/protocol';
import { PowerBreakdownList } from './PowerBreakdownList.js';
import { getCardImageUrl } from '../utils/cardImage.js';

interface CardTileProps {
  instance?: SanitizedCardView;
  def?: CardDefinition;
  size?: 'compact' | 'board' | 'hand' | 'full' | 'sideways';
  compact?: boolean;
  selected?: boolean;
  highlighted?: boolean;
  dimmed?: boolean;
  forceFaceUp?: boolean;
  disableHoverPopup?: boolean;
  animSpeed?: 'normal' | 'fast' | 'instant';
  onClick?: () => void;
  onHover?: () => void;
  badgeText?: string;
  badgeTone?: 'emerald' | 'rose' | 'amber' | 'cyan';
}

const NATION_COLORS: Record<string, string> = {
  'Keter Sanctuary': 'from-sky-900/95 via-indigo-950 to-slate-900 border-sky-400/60',
  'United Sanctuary': 'from-sky-900/95 via-indigo-950 to-slate-900 border-sky-400/60',
  'Dragon Empire': 'from-rose-900/95 via-red-950 to-slate-900 border-rose-400/60',
  'Brandt Gate': 'from-cyan-900/95 via-slate-900 to-slate-950 border-cyan-400/60',
  'Star Gate': 'from-cyan-900/95 via-slate-900 to-slate-950 border-cyan-400/60',
  'Dark States': 'from-purple-900/95 via-fuchsia-950 to-slate-900 border-purple-400/60',
  'Dark Zone': 'from-purple-900/95 via-fuchsia-950 to-slate-900 border-purple-400/60',
  Stoicheia: 'from-emerald-900/95 via-teal-950 to-slate-900 border-emerald-400/60',
  'Lyrical Monasterio': 'from-pink-900/95 via-rose-950 to-slate-900 border-pink-400/60',
};

const ART_SIZE_CLASSES: Record<NonNullable<CardTileProps['size']>, string> = {
  compact: 'w-[74px] h-[106px]',
  board: 'w-[104px] h-[150px]',
  hand: 'w-[112px] h-[162px]',
  full: 'w-[220px] h-[318px]',
  sideways: 'w-[104px] h-[54px]',
};

const FALLBACK_PAD_CLASSES: Record<NonNullable<CardTileProps['size']>, string> = {
  compact: 'p-1',
  board: 'p-1.5',
  hand: 'p-1.5',
  full: 'p-2.5',
  sideways: 'px-1.5 py-0.5',
};

function formatShortPower(power: number): string {
  if (power >= 1000000) return '100M+';
  if (power >= 100000) return `${Math.round(power / 1000)}k`;
  const k = power / 1000;
  return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
}

export const CardTile: React.FC<CardTileProps> = ({
  instance,
  def,
  size,
  compact = false,
  selected = false,
  highlighted = false,
  dimmed = false,
  forceFaceUp = false,
  disableHoverPopup = false,
  animSpeed = 'normal',
  onClick,
  onHover,
  badgeText,
  badgeTone = 'cyan',
}) => {
  const effectiveSize: NonNullable<CardTileProps['size']> = size ?? (compact ? 'compact' : 'board');
  const isHidden =
    Boolean(instance?.hidden) ||
    (!forceFaceUp && instance?.facing === 'faceDown' && instance.zone !== 'damage');
  const isRest = instance?.orientation === 'rest' && effectiveSize !== 'sideways';
  const duration = animSpeed === 'instant' ? 0 : animSpeed === 'fast' ? 0.22 : 0.55;
  const [imgBroken, setImgBroken] = useState(false);

  const power = instance?.computedPower ?? def?.power ?? 0;
  const prevPowerRef = useRef<number>(power);
  const prevUidRef = useRef<string | undefined>(instance?.uid ?? def?.id);
  const [powerDelta, setPowerDelta] = useState<number | null>(null);

  // 0.5-second delayed enlarged hover zoom popup anchored at card's top-right corner
  const hostRef = useRef<HTMLButtonElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [popupPos, setPopupPos] = useState<{ left: number; top: number; wide: boolean } | null>(null);

  const cancelHoverPopup = () => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setPopupPos(null);
  };

  useEffect(() => {
    return () => cancelHoverPopup();
  }, []);

  useEffect(() => {
    setImgBroken(false);
  }, [def?.id]);

  const hasImage = Boolean(def?.imagePath && !imgBroken);

  const scheduleHoverPopup = () => {
    onHover?.();
    if (disableHoverPopup || effectiveSize === 'full' || isHidden || !def) return;
    if (hoverTimerRef.current !== null) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      const el = hostRef.current;
      if (!el || typeof window === 'undefined') return;
      const rect = el.getBoundingClientRect();
      const wide = Boolean(def.imagePath && !imgBroken) && window.innerWidth >= 700;
      const popW = wide ? 630 : 340;
      const popH = wide ? 520 : 480;
      const margin = 12;
      // Anchor at top-right corner of the smaller card; flip left if near right viewport edge
      let left = rect.right + 12;
      if (left + popW > window.innerWidth - margin) {
        left = Math.max(margin, rect.left - popW - 12);
      }
      let top = rect.top - 8;
      if (top + popH > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - popH - margin);
      }
      if (top < margin) top = margin;
      setPopupPos({ left, top, wide });
    }, 500);
  };

  useEffect(() => {
    const key = instance?.uid ?? def?.id;
    if (prevUidRef.current !== key) {
      prevUidRef.current = key;
      prevPowerRef.current = power;
      setPowerDelta(null);
      return undefined;
    }
    const prev = prevPowerRef.current;
    if (prev !== power && def && !isHidden) {
      const diff = power - prev;
      prevPowerRef.current = power;
      setPowerDelta(diff);
      const t = setTimeout(() => setPowerDelta(null), animSpeed === 'instant' ? 0 : 950);
      return () => clearTimeout(t);
    }
    prevPowerRef.current = power;
    return undefined;
  }, [power, def, isHidden, animSpeed, instance?.uid]);

  if (isHidden || !def) {
    return (
      <motion.div
        layout={animSpeed !== 'instant'}
        animate={{ rotate: isRest ? 90 : 0, opacity: dimmed ? 0.45 : 1 }}
        transition={{ duration }}
        onClick={onClick}
        onMouseEnter={onHover}
        className={`relative select-none rounded-lg border border-cyan-500/40 bg-slate-950 shadow-md overflow-hidden flex items-center justify-center cursor-pointer shrink-0 ${
          ART_SIZE_CLASSES[effectiveSize]
        } ${selected ? 'ring-2 ring-amber-400' : ''} ${highlighted ? 'ring-2 ring-cyan-400 animate-pulse' : ''}`}
      >
        <img
          src="/card-back.webp"
          alt="Cardfight!! Vanguard card back"
          draggable={false}
          className="w-full h-full object-cover"
        />
        {instance?.isLocked && (
          <span className="absolute bottom-1 inline-flex items-center gap-0.5 text-[8px] px-1 rounded bg-rose-900/95 text-rose-100 font-bold shadow">
            <Lock className="w-2.5 h-2.5" /> LOCK
          </span>
        )}
        {instance?.zone === 'damage' && instance.facing === 'faceDown' && (
          <span className="absolute inset-x-1 bottom-1 text-center text-[8px] font-black px-1 py-0.5 rounded bg-slate-950/85 border border-slate-600 text-slate-200">
            CB Down
          </span>
        )}
      </motion.div>
    );
  }

  const nationStyle =
    NATION_COLORS[def.nation ?? ''] ?? 'from-slate-800 via-slate-900 to-slate-950 border-slate-500/50';
  const crit = instance?.computedCritical ?? def.critical;
  const shield = instance?.computedShield ?? def.shield;
  const isCrestCard = def.mainType === 'crest' || def.mainType === 'rideDeckCrest';
  const isBoosted = power > def.power;
  const isReduced = power < def.power;
  const battleBoostDelta = (instance?.powerBreakdown ?? [])
    .filter((e) => e.category === 'boost')
    .reduce((acc, e) => acc + (e.delta ?? 0), 0);

  const toneClass =
    badgeTone === 'emerald'
      ? 'bg-emerald-500 text-slate-950'
      : badgeTone === 'rose'
        ? 'bg-rose-500 text-white'
        : badgeTone === 'amber'
          ? 'bg-amber-400 text-slate-950'
          : 'bg-cyan-400 text-slate-950';

  const hoverPortal =
    popupPos && typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            <motion.div
              key={`hover-zoom-${instance?.uid ?? def.id}`}
              initial={{ opacity: 0, scale: 0.9, x: -6, y: 6 }}
              animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              style={{ left: popupPos.left, top: popupPos.top }}
              className={`pointer-events-none fixed z-[95] rounded-2xl border-2 border-cyan-400/90 bg-slate-950/96 shadow-2xl shadow-cyan-950/85 p-3 backdrop-blur-md max-h-[calc(100vh-24px)] overflow-y-auto ${
                popupPos.wide ? 'w-[630px] flex items-start gap-3.5' : 'w-[340px] space-y-2.5'
              }`}
            >
              {/* Enlarged crystal-clear transparent artwork (zero overlay so printed card text is readable!) */}
              {hasImage ? (
                <div
                  className={`relative shrink-0 rounded-xl bg-transparent flex items-center justify-center overflow-hidden ${
                    popupPos.wide ? 'w-[328px] h-[478px]' : 'w-full h-[320px]'
                  }`}
                >
                  <img
                    src={getCardImageUrl(def)}
                    alt={def.name}
                    decoding="async"
                    className="w-full h-full object-contain drop-shadow-2xl"
                  />
                </div>
              ) : (
                <div className={`rounded-xl border bg-gradient-to-b ${nationStyle} h-24 flex items-center justify-center text-cyan-200 font-black text-base px-3 text-center`}>
                  {def.name}
                </div>
              )}

              {/* Separate readable info, stats & live power breakdown panel */}
              <div className="flex-1 min-w-0 space-y-2.5">
                <div className="rounded-xl bg-slate-900/95 border border-slate-700/80 p-2.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-white leading-tight">{def.name}</div>
                      <div className="text-[11px] text-cyan-200 font-semibold mt-0.5">
                        G{def.grade} • {def.nation ?? 'Cray'}
                        {def.clan ? ` • ${def.clan}` : ''}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                        def.status === 'verified'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {def.status === 'verified' ? <CheckCircle2 className="w-3 h-3" /> : <Wrench className="w-3 h-3" />}
                      {def.status}
                    </span>
                  </div>

                  {!isCrestCard && (
                    <div className="flex items-center justify-between text-xs font-black bg-slate-950/90 rounded-lg px-2.5 py-1.5 border border-white/10">
                      <span className={`inline-flex items-center gap-1 ${isBoosted ? 'text-emerald-300' : isReduced ? 'text-rose-300' : 'text-white'}`}>
                        <Sword className="w-3.5 h-3.5 text-rose-400" />
                        {power >= 1000000 ? '100,000,000+' : power.toLocaleString()}
                      </span>
                      <span className="text-amber-300">★{crit}</span>
                      <span className="inline-flex items-center gap-0.5 text-sky-300">
                        <Shield className="w-3.5 h-3.5" />
                        {shield !== null ? shield.toLocaleString() : '—'}
                      </span>
                    </div>
                  )}

                  {def.verbatimText && (
                    <p className="text-[11px] leading-snug text-slate-100 bg-slate-950/85 border border-white/10 rounded-lg p-2 max-h-44 overflow-y-auto whitespace-pre-wrap">
                      {def.verbatimText}
                    </p>
                  )}
                </div>

                {/* Extra Power & Modifier Breakdown */}
                <PowerBreakdownList
                  totalPower={power}
                  powerBreakdown={instance?.powerBreakdown}
                  statNotes={instance?.statNotes}
                />
              </div>
            </motion.div>
          </AnimatePresence>,
          document.body,
        )
      : null;

  if (effectiveSize === 'sideways') {
    const faceDown = !forceFaceUp && instance?.facing === 'faceDown';
    return (
      <>
        <motion.button
          ref={hostRef}
          type="button"
          layout={animSpeed !== 'instant'}
          initial={{ opacity: 0, x: -16 }}
          animate={{ opacity: dimmed ? 0.45 : 1, x: 0 }}
          transition={{ duration }}
          onClick={onClick}
          onMouseEnter={scheduleHoverPopup}
          onMouseLeave={cancelHoverPopup}
          onPointerDown={cancelHoverPopup}
          className={`relative rounded-md border text-left overflow-hidden flex items-center justify-between ${ART_SIZE_CLASSES.sideways} ${
            faceDown
              ? 'bg-slate-800/95 border-slate-600 text-slate-300'
              : hasImage
                ? 'bg-transparent border-white/25 text-white'
                : `bg-gradient-to-r ${nationStyle} text-white`
          } shadow-md ${selected ? 'ring-2 ring-amber-400' : ''} ${highlighted ? 'ring-2 ring-emerald-400' : ''}`}
        >
          {hasImage && !faceDown ? (
            <>
              <img
                src={getCardImageUrl(def)}
                alt={def.name}
                decoding="async"
                onError={() => setImgBroken(true)}
                className="absolute inset-0 w-full h-full object-cover opacity-100"
              />
              <span className="relative z-10 ml-1 px-1 py-0.5 rounded bg-slate-950/85 text-[8px] font-black text-amber-300 border border-white/15 shrink-0">
                G{def.grade}
              </span>
              <span className="relative z-10 mr-1 text-[8px] font-black px-1 py-0.5 rounded bg-emerald-500/95 text-slate-950 shrink-0">
                UP
              </span>
            </>
          ) : (
            <div className="relative z-10 flex items-center justify-between w-full px-1.5 py-0.5 gap-1">
              <div className="flex items-center gap-1 min-w-0">
                <span className="px-1 rounded bg-slate-950/90 text-[9px] font-black text-amber-300 shrink-0">
                  G{def.grade}
                </span>
                <span className="text-[9px] font-bold truncate">{faceDown ? 'CB Down' : def.name}</span>
              </div>
              <span
                className={`text-[8px] font-black px-1 rounded shrink-0 ${
                  faceDown ? 'bg-slate-950 text-slate-400' : 'bg-emerald-500/85 text-slate-950'
                }`}
              >
                {faceDown ? 'DOWN' : 'UP'}
              </span>
            </div>
          )}
        </motion.button>
        {hoverPortal}
      </>
    );
  }

  const ringClasses = `${selected ? 'ring-2 ring-amber-400 shadow-amber-500/35' : ''} ${
    highlighted ? 'ring-2 ring-emerald-400 shadow-emerald-500/40' : ''
  } ${instance?.cannotBeHit ? 'ring-2 ring-cyan-300 shadow-cyan-400/50' : ''} ${
    instance?.isDominated ? 'ring-2 ring-fuchsia-500 shadow-fuchsia-500/50' : ''
  }`;

  const renderFloatingStatsBox = () => {
    if (isCrestCard && effectiveSize !== 'full') return null;

    if (effectiveSize === 'full') {
      return (
        <div className="w-[220px] rounded-xl bg-slate-950/94 border border-white/15 p-2 shadow-xl space-y-1.5 text-left">
          <div className="flex items-start justify-between gap-1.5">
            <div className="min-w-0">
              <div className="text-xs font-black text-white leading-tight line-clamp-2">{def.name}</div>
              <div className="text-[10px] text-cyan-200 font-semibold truncate">
                G{def.grade} • {def.nation ?? 'Cray'}
                {def.clan ? ` • ${def.clan}` : ''}
              </div>
            </div>
            {def.status === 'verified' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <Wrench className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            )}
          </div>
          {!isCrestCard && (
            <div className="flex items-center justify-between text-[11px] font-black bg-slate-900/95 rounded-lg px-2 py-1 border border-white/10">
              <span className={`inline-flex items-center gap-0.5 ${isBoosted ? 'text-emerald-300' : isReduced ? 'text-rose-300' : 'text-slate-100'}`}>
                <Sword className="w-3 h-3 text-rose-400" />
                {power >= 1000000 ? '100M+' : power.toLocaleString()}
              </span>
              <span className="text-amber-300">★{crit}</span>
              <span className="inline-flex items-center gap-0.5 text-sky-300">
                <Shield className="w-3 h-3" />
                {shield !== null ? shield.toLocaleString() : '—'}
              </span>
            </div>
          )}
          {def.verbatimText && (
            <p className="text-[10px] leading-snug text-slate-100 bg-slate-900/80 border border-white/10 rounded p-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap">
              {def.verbatimText}
            </p>
          )}
        </div>
      );
    }

    // Compact floating horizontal stats pill strictly BELOW the card artwork (always upright even when rested!)
    return (
      <div
        className={`relative z-20 flex flex-col items-center gap-0.5 ${
          effectiveSize === 'compact' ? 'min-w-[74px]' : 'min-w-[100px]'
        }`}
      >
        {(instance?.isDominated || battleBoostDelta > 0) && (
          <div className="flex items-center justify-center gap-1">
            {instance?.isDominated && (
              <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-fuchsia-600 text-white text-[8px] font-black shadow">
                <Skull className="w-2.5 h-2.5" /> DOM
              </span>
            )}
            {battleBoostDelta > 0 && (
              <span
                className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-emerald-500 text-slate-950 text-[8px] font-black shadow"
                title={`Total shown already includes +${battleBoostDelta.toLocaleString()} Boost power`}
              >
                +{Math.round(battleBoostDelta / 1000)}k BST
              </span>
            )}
          </div>
        )}
        <div
          className={`flex items-center justify-center gap-1.5 font-black bg-slate-950/95 backdrop-blur-sm rounded-lg border border-white/20 shadow-lg shadow-black/60 whitespace-nowrap ${
            effectiveSize === 'compact' ? 'text-[9px] px-1.5 py-0.5' : 'text-[10px] px-2 py-0.5'
          }`}
        >
          <span className={`inline-flex items-center gap-0.5 ${isBoosted ? 'text-emerald-300' : isReduced ? 'text-rose-300' : 'text-slate-100'}`}>
            <Sword className={`${effectiveSize === 'compact' ? 'w-2.5 h-2.5' : 'w-3 h-3'} text-rose-400`} />
            {formatShortPower(power)}
          </span>
          <span className="text-amber-300">★{crit}</span>
          {shield !== null && (
            <span className="inline-flex items-center gap-0.5 text-sky-300">
              <Shield className={effectiveSize === 'compact' ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
              {formatShortPower(shield)}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <motion.button
        ref={hostRef}
        type="button"
        layout={animSpeed !== 'instant'}
        initial={animSpeed === 'instant' ? false : { opacity: 0, scale: 0.92 }}
        animate={{
          opacity: dimmed ? 0.42 : 1,
          scale: selected ? 1.04 : 1,
        }}
        whileHover={animSpeed === 'instant' ? undefined : { scale: effectiveSize === 'full' ? 1.01 : 1.05, zIndex: 25 }}
        transition={{ type: 'spring', stiffness: 220, damping: 24, duration }}
        onClick={onClick}
        onMouseEnter={scheduleHoverPopup}
        onMouseLeave={cancelHoverPopup}
        onPointerDown={cancelHoverPopup}
        className="group relative inline-flex flex-col items-center gap-1 bg-transparent border-0 p-0 focus:outline-none shrink-0 cursor-pointer"
      >
        {/* Rotating card artwork container — TRANSPARENT pure image when card has image! */}
        <motion.div
          animate={{ rotate: isRest ? 90 : 0 }}
          transition={{ type: 'spring', stiffness: 210, damping: 24, duration }}
          className={`relative rounded-xl overflow-hidden shadow-lg shrink-0 ${ART_SIZE_CLASSES[effectiveSize]} ${
            hasImage
              ? 'bg-transparent border border-white/25'
              : `border bg-gradient-to-b ${nationStyle} ${FALLBACK_PAD_CLASSES[effectiveSize]} flex flex-col justify-between text-left`
          } ${ringClasses}`}
        >
          {hasImage ? (
            <img
              src={getCardImageUrl(def)}
              alt={def.name}
              draggable={false}
              decoding="async"
              onError={() => setImgBroken(true)}
              className={`w-full h-full ${effectiveSize === 'full' || isCrestCard ? 'object-contain bg-transparent' : 'object-cover'} opacity-100`}
            />
          ) : (
            <>
              {/* Stylized fallback layout strictly for cards without uploaded artwork */}
              <div className="relative z-10 flex items-center justify-between gap-1 w-full">
                <span
                  className={`px-1 py-0.5 rounded bg-slate-950/90 font-extrabold text-amber-300 border border-amber-500/40 ${
                    effectiveSize === 'full' ? 'text-xs px-1.5' : 'text-[10px]'
                  }`}
                >
                  G{def.grade}
                </span>
                <div className="flex items-center gap-0.5">
                  {def.triggerIcon && (
                    <span className="px-1 rounded bg-amber-400 text-slate-950 text-[8px] font-black uppercase">
                      {def.triggerIcon.slice(0, 4)}
                    </span>
                  )}
                  {def.status === 'verified' ? (
                    <CheckCircle2 className={`${effectiveSize === 'full' ? 'w-4 h-4' : 'w-3 h-3'} text-emerald-400 shrink-0`} />
                  ) : (
                    <Wrench className={`${effectiveSize === 'full' ? 'w-4 h-4' : 'w-3 h-3'} text-amber-400 shrink-0`} />
                  )}
                </div>
              </div>
              <div className="relative z-10 my-auto px-0.5 w-full space-y-1">
                <div
                  className={`font-extrabold leading-tight text-white drop-shadow ${
                    effectiveSize === 'full' ? 'text-sm line-clamp-2' : 'text-[11px] line-clamp-3'
                  }`}
                >
                  {def.name}
                </div>
                {effectiveSize !== 'full' && (
                  <div className="text-[9px] text-cyan-200/90 font-semibold truncate">
                    {def.clan ?? def.nation ?? ''}
                  </div>
                )}
                {effectiveSize !== 'full' && def.specialIcon && (
                  <div className="inline-flex items-center gap-0.5 text-[8px] text-cyan-300 font-semibold">
                    <Sparkles className="w-2.5 h-2.5" />
                    {def.specialIcon.replace('gift', '')}
                  </div>
                )}
              </div>
              <div className="h-1" />
            </>
          )}

          {/* Animated Power Change Floating Pop */}
          <AnimatePresence>
            {powerDelta !== null && powerDelta !== 0 && animSpeed !== 'instant' && (
              <motion.span
                initial={{ opacity: 0, y: 12, scale: 0.7 }}
                animate={{ opacity: 1, y: -14, scale: 1.15 }}
                exit={{ opacity: 0, y: -28 }}
                transition={{ duration: animSpeed === 'fast' ? 0.35 : 0.75 }}
                className={`pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 z-30 px-1.5 py-0.5 rounded-full text-[10px] font-black shadow-lg ${
                  powerDelta > 0 ? 'bg-emerald-500 text-slate-950' : 'bg-rose-500 text-white'
                }`}
              >
                {powerDelta > 0 ? `+${powerDelta}` : powerDelta}
              </motion.span>
            )}
          </AnimatePresence>

          {instance?.zone === 'damage' && instance.facing === 'faceDown' && (
            <div className="absolute inset-0 z-20 bg-slate-950/75 flex items-center justify-center">
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 border border-slate-600 text-slate-300">
                CB (Down)
              </span>
            </div>
          )}
        </motion.div>

        {badgeText && (
          <span className={`absolute -top-2 left-1/2 -translate-x-1/2 z-30 px-1.5 py-0.5 rounded-full text-[8px] font-black shadow whitespace-nowrap ${toneClass}`}>
            {badgeText}
          </span>
        )}

        {/* Separate floating horizontal stats box strictly BELOW the card */}
        {renderFloatingStatsBox()}
      </motion.button>
      {hoverPortal}
    </>
  );
};
