import React, { useEffect, useMemo, useState } from 'react';
import { getCardImageUrl } from '../utils/cardImage.js';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  FastForward,
  Flag,
  HelpCircle,
  Layers,
  Loader2,
  MessageSquare,
  Radar,
  RotateCcw,
  Shield,
  Sparkles,
  Sword,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type { CardDefinition, GameAction, PlayerId, ZoneName } from '@vanguard/schema';
import type { SanitizedCardView } from '@vanguard/protocol';
import { useGameStore } from '../store/gameStore.js';
import { ActionBannerOverlay } from './ActionBannerOverlay.js';
import { CapabilitiesModal } from './CapabilitiesModal.js';
import { CardFlightOverlay } from './CardFlightOverlay.js';
import { CardTile } from './CardTile.js';
import { PowerBreakdownList } from './PowerBreakdownList.js';
import { PublicRevealOverlay } from './PublicRevealOverlay.js';

const TUTORIAL_HINTS: Record<string, string> = {
  setup: 'Tutorial (Mulligan): Select unwanted triggers or extra Grade 3s to return to the bottom of your deck and redraw.',
  gAssist: 'Tutorial (G Assist): Missing the next grade in hand? Check top 5 for +1 Grade at a 2-card cost.',
  ride: 'Tutorial (Ride Step): Drag or click a unit 1 grade higher than your Vanguard onto VC (once per turn!).',
  stride: 'Tutorial (Stride Step): Both Vanguards are G3+! Discard cards totaling Grade 3+ to Stride a G-Unit!',
  main: 'Tutorial (Main Phase): Drag units from hand onto glowing RC circles, activate [ACT] skills, play Orders, or advance to Battle!',
  battle: 'Tutorial (Battle Phase): Drag or click a standing front-row attacker onto an enemy target. On defense, drag Shield/Sentinel cards to Guardian Circle!',
};

interface DraggableData {
  kind: 'hand' | 'rc' | 'deck' | 'gc';
  uid: string;
  def?: CardDefinition;
  instance?: SanitizedCardView;
}

const DraggableCardWrap: React.FC<{
  id: string;
  data: DraggableData;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ id, data, disabled, children }) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id,
    data,
    disabled,
  });
  const style: React.CSSProperties = {
    transform: transform ? CSS.Translate.toString(transform) : undefined,
    opacity: isDragging ? 0.35 : 1,
    touchAction: 'none',
  };
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} className="inline-flex">
      {children}
    </div>
  );
};

const DroppableZoneWrap: React.FC<{
  id: string;
  className?: string;
  onClick?: () => void;
  children: React.ReactNode;
}> = ({ id, className = '', onClick, children }) => {
  const { isOver, setNodeRef } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      onClick={onClick}
      className={`${className} ${isOver ? 'scale-[1.04] ring-4 ring-white/80' : ''}`}
    >
      {children}
    </div>
  );
};

export const ArenaBoard: React.FC = () => {
  const {
    view,
    playerRole,
    roomId,
    inviteCode,
    roomMode,
    wsConnected,
    pendingArenaAction,
    pendingActionLabel,
    lastError,
    hoveredCard,
    selectedHandUid,
    selectedAttackerUid,
    whyEvent,
    manualPanelOpen,
    bugModalEvent,
    soundMuted,
    animSpeed,
    chats,
    submitAction,
    submitManualOverride,
    requestUndo,
    rematch,
    sendChat,
    disconnectRoom,
    setHoveredCard,
    setSelectedHandUid,
    setSelectedAttackerUid,
    setWhyEvent,
    setManualPanelOpen,
    setBugModalEvent,
    toggleMute,
    setAnimSpeed,
    clearError,
  } = useGameStore();

  const [multiSelectIds, setMultiSelectIds] = useState<string[]>([]);
  const [zoneDrawer, setZoneDrawer] = useState<{ player: PlayerId; zone: string } | null>(null);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [chatText, setChatText] = useState('');
  const [bugNotes, setBugNotes] = useState('');
  const [bugSentMsg, setBugSentMsg] = useState('');
  const [bugSubmitting, setBugSubmitting] = useState(false);
  const [manualDeltaCardUid, setManualDeltaCardUid] = useState('');
  const [manualMoveZone, setManualMoveZone] = useState<ZoneName>('drop');
  const [activeDrag, setActiveDrag] = useState<DraggableData | null>(null);
  const [dropRejectMsg, setDropRejectMsg] = useState<string | null>(null);
  const [soulModalMinimized, setSoulModalMinimized] = useState(false);
  const [rideDeckTargetUid, setRideDeckTargetUid] = useState<string | null>(null);
  const [strideTargetGCardUid, setStrideTargetGCardUid] = useState<string | null>(null);
  const [strideDiscardIds, setStrideDiscardIds] = useState<string[]>([]);
  const [boostPrompt, setBoostPrompt] = useState<{
    boosted: Extract<GameAction, { type: 'DECLARE_ATTACK' }>;
    plain: Extract<GameAction, { type: 'DECLARE_ATTACK' }>;
  } | null>(null);
  const [disclosureLoading, setDisclosureLoading] = useState(false);
  const [disclosureBanner, setDisclosureBanner] = useState<string | null>(null);

  const handleAskDisclosure = async () => {
    if (!roomId) return;
    setDisclosureLoading(true);
    try {
      const res = await fetch(`/api/rooms/${roomId}/disclosure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requester: playerRole === 'p1' ? 'p1' : playerRole === 'p0' ? 'p0' : 'spectator' }),
      });
      if (res.ok) {
        const d = (await res.json()) as {
          opponentName: string;
          usesGDeck: boolean;
          gDeckCount: number;
          rideDeckCount: number;
          usesEnergyGenerator: boolean;
          tokenTypes: string[];
          markerTypes: string[];
          crestTypes: string[];
        };
        setDisclosureBanner(
          `${d.opponentName} Disclosure — G-Deck: ${d.usesGDeck ? `YES (${d.gDeckCount})` : 'NO'} • Ride Deck: ${d.rideDeckCount} • Energy Gen: ${d.usesEnergyGenerator ? 'YES' : 'NO'} • Tokens: ${d.tokenTypes.join(', ') || 'None'} • Markers: ${d.markerTypes.join(', ') || 'None'} • Crests: ${d.crestTypes.join(', ') || 'None'}`,
        );
      }
    } finally {
      setDisclosureLoading(false);
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 140, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const isSpectator = playerRole === 'spectator';
  const myPid: PlayerId = playerRole === 'p1' ? 'p1' : 'p0';
  const oppPid: PlayerId = myPid === 'p0' ? 'p1' : 'p0';
  const pendingId = view?.pendingDecision?.id ?? null;

  useEffect(() => {
    setMultiSelectIds([]);
    setSoulModalMinimized(false);
    setRideDeckTargetUid(null);
    setStrideTargetGCardUid(null);
    setStrideDiscardIds([]);
    setBoostPrompt(null);
  }, [pendingId, view?.phase]);

  const legal = useMemo(() => (isSpectator ? [] : (view?.legalActions ?? [])), [isSpectator, view]);
  const canPass = useMemo(() => legal.some((a) => a.type === 'PASS_STEP'), [legal]);

  // Keep ALL React hooks strictly above the `if (!view)` early return so PvP room creator never hits hook-mismatch crash when p1 joins!
  const uniqueRideDeckOptions = useMemo(() => {
    const seen = new Map<string, Extract<GameAction, { type: 'RIDE' }>>();
    for (const a of legal) {
      if (a.type === 'RIDE' && a.fromZone === 'rideDeck' && !seen.has(a.cardUid)) {
        seen.set(a.cardUid, a);
      }
    }
    return [...seen.values()];
  }, [legal]);

  const uniqueStrideGUnits = useMemo(() => {
    const seen = new Set<string>();
    for (const a of legal) {
      if (a.type === 'STRIDE') seen.add(a.gCardUid);
    }
    return [...seen];
  }, [legal]);

  // Always resolve hoveredCard against the latest live `view` so power/breakdown never stays stale across turns!
  const liveHoveredCard = useMemo(() => {
    if (!hoveredCard) return null;
    const targetUid = hoveredCard.instance?.uid;
    if (!view || !targetUid) return hoveredCard;
    for (const pid of ['p0', 'p1'] as const) {
      const pv = view.players[pid];
      for (const circle of Object.values(pv.circles)) {
        const hit = circle.cards.find((c) => c.uid === targetUid);
        if (hit) {
          return {
            instance: hit,
            def: hit.defId ? (view.knownDefinitions[hit.defId] ?? hoveredCard.def) : hoveredCard.def,
          };
        }
      }
      for (const zoneList of Object.values(pv.zoneCards)) {
        const hit = zoneList.find((c) => c.uid === targetUid);
        if (hit) {
          return {
            instance: hit,
            def: hit.defId ? (view.knownDefinitions[hit.defId] ?? hoveredCard.def) : hoveredCard.def,
          };
        }
      }
    }
    const decHit = view.decisionCardViews?.[targetUid];
    if (decHit) {
      return {
        instance: decHit,
        def: decHit.defId ? (view.knownDefinitions[decHit.defId] ?? hoveredCard.def) : hoveredCard.def,
      };
    }
    return hoveredCard;
  }, [hoveredCard, view]);

  // Compute legal drop target IDs while dragging (strictly from server's legalActions!)
  const legalDropTargetIds = useMemo(() => {
    const ids = new Set<string>();
    if (!activeDrag || isSpectator) return ids;
    if (activeDrag.kind === 'deck') {
      const dec = view?.pendingDecision;
      if (dec?.kind === 'clickDeck' && dec.player === myPid) {
        const deckAct = String(dec.continuation?.['deckAction'] ?? 'normalDraw');
        if (deckAct === 'soulCharge') ids.add('drop:my:SOUL');
        else if (deckAct === 'lookTopDeck') {
          ids.add('drop:my:HAND');
          ids.add('drop:ORDER');
        } else {
          ids.add('drop:my:HAND');
        }
      }
    } else if (activeDrag.kind === 'hand') {
      if (legal.some((a) => a.type === 'RIDE' && a.cardUid === activeDrag.uid)) ids.add('drop:my:VC');
      if (legal.some((a) => (a.type === 'GUARD_CALL' || a.type === 'BLITZ_ORDER') && a.cardUid === activeDrag.uid)) ids.add('drop:GC');
      if (legal.some((a) => (a.type === 'PLAY_ORDER' || a.type === 'BLITZ_ORDER') && a.cardUid === activeDrag.uid)) ids.add('drop:ORDER');
      for (const a of legal) {
        if (a.type === 'CALL' && a.cardUid === activeDrag.uid) ids.add(`drop:my:${a.circleId}`);
      }
    } else if (activeDrag.kind === 'rc') {
      if (legal.some((a) => a.type === 'INTERCEPT' && a.unitUid === activeDrag.uid)) ids.add('drop:GC');
      for (const a of legal) {
        if (a.type === 'DECLARE_ATTACK' && a.attackerUid === activeDrag.uid) {
          ids.add(`drop:opp-unit:${a.targetUid}`);
        }
      }
    } else if (activeDrag.kind === 'gc') {
      if (legal.some((a) => a.type === 'RETURN_GUARDIAN' && a.cardUid === activeDrag.uid)) {
        if (activeDrag.instance?.guardOriginZone === 'rearGuardCircle' && activeDrag.instance.guardOriginCircleId) {
          ids.add(`drop:my:${activeDrag.instance.guardOriginCircleId}`);
        } else {
          ids.add('drop:my:HAND');
        }
      }
    }
    return ids;
  }, [activeDrag, legal, isSpectator, view?.pendingDecision, myPid]);

  const showDropReject = (msg: string) => {
    setDropRejectMsg(msg);
    setTimeout(() => setDropRejectMsg((cur) => (cur === msg ? null : cur)), 2600);
  };

  const fieldPromptCircleIds = useMemo(() => {
    const p = view?.pendingDecision;
    if (
      !p ||
      p.player !== myPid ||
      isSpectator ||
      (p.kind !== 'chooseRetire' &&
        p.kind !== 'chooseRestCost' &&
        p.kind !== 'choosePutIntoSoul' &&
        p.kind !== 'chooseBindCost' &&
        p.kind !== 'chooseStandTarget')
    ) {
      return new Set<string>();
    }
    return new Set(p.options.map((o) => o.circleId).filter((x): x is string => Boolean(x)));
  }, [view?.pendingDecision, myPid, isSpectator]);

  if (!view) {
    return (
      <div className="max-w-4xl mx-auto p-12 text-center space-y-4">
        <h2 className="text-2xl font-bold text-white">Waiting for Opponent to Join Room</h2>
        {inviteCode && (
          <div className="inline-block px-6 py-3 rounded-xl bg-slate-900 border border-cyan-500/40">
            <div className="text-xs text-slate-400 uppercase">Invite Code</div>
            <div className="text-3xl font-mono font-black text-cyan-300 tracking-widest mt-1">
              {inviteCode}
            </div>
          </div>
        )}
        <div>
          <button
            type="button"
            onClick={disconnectRoom}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200"
          >
            Back to Lobby
          </button>
        </div>
      </div>
    );
  }

  const me = view.players[myPid];
  const opp = view.players[oppPid];
  const defs = view.knownDefinitions;
  const battleTotals = view.battleTotals ?? null;
  const readiness = view.abilityReadiness ?? [];
  const decisionCardViews = view.decisionCardViews ?? {};

  const inspectCard = (c: SanitizedCardView) => {
    setHoveredCard({ instance: c, def: c.defId ? defs[c.defId] : undefined });
    setManualDeltaCardUid(c.uid);
  };

  const handCardRideAction = (uid: string) =>
    legal.find((a) => a.type === 'RIDE' && a.fromZone === 'hand' && a.cardUid === uid);
  const handCardActActions = (uid: string) =>
    legal.filter((a): a is Extract<GameAction, { type: 'ACTIVATE_ABILITY' }> => a.type === 'ACTIVATE_ABILITY' && a.cardUid === uid);
  const handCardOrderAction = (uid: string) =>
    legal.find((a) => (a.type === 'PLAY_ORDER' || a.type === 'BLITZ_ORDER') && a.cardUid === uid);
  const handCardGuardAction = (uid: string) => legal.find((a) => a.type === 'GUARD_CALL' && a.cardUid === uid);
  const handCardCallCircles = (uid: string) =>
    legal
      .filter((a): a is Extract<GameAction, { type: 'CALL' }> => a.type === 'CALL' && a.cardUid === uid)
      .map((a) => a.circleId);

  const findMyCardByUid = (uid: string): SanitizedCardView | undefined =>
    Object.values(me.circles).flatMap((c) => c.cards).find((c) => c.uid === uid) ??
    me.zoneCards.hand.find((c) => c.uid === uid) ??
    me.zoneCards.drop.find((c) => c.uid === uid) ??
    me.zoneCards.crest.find((c) => c.uid === uid) ??
    me.zoneCards.orderZone.find((c) => c.uid === uid) ??
    me.zoneCards.gZone.find((c) => c.uid === uid) ??
    me.zoneCards.rideDeck.find((c) => c.uid === uid);

  const explainIllegalDrop = (data: DraggableData, targetId: string): string => {
    if (data.kind === 'deck') {
      return targetId === 'drop:my:SOUL'
        ? 'Drop on Soul Zone to Soul-Charge (or just click your glowing Deck!).'
        : 'Drop on your Hand (or just click your glowing Deck!) to draw/reveal.';
    }
    if (data.kind === 'gc') {
      return data.instance?.guardOriginZone === 'rearGuardCircle' && data.instance.guardOriginCircleId
        ? `Drag back to ${data.instance.guardOriginCircleId} to undo this Intercept.`
        : 'Drag back to your Hand to take this Guardian out.';
    }
    if (data.kind === 'hand') {
      if (targetId === 'drop:my:VC') {
        if (view.phase !== 'ride') return `Cannot ride during ${view.phase} phase.`;
        if (me.tracker?.normalRodeThisTurn) return 'Already performed your 1 normal ride this turn!';
        return 'Grade must match current Vanguard or be exactly +1.';
      }
      if (targetId === 'drop:GC') {
        if (view.battleStep !== 'guard') return 'Can only call Guardians or play Blitz Orders during Guard Step.';
        if (view.turnPlayer === myPid) return 'Only the defending player can guard.';
        if (data.def?.mainType === 'order' && data.def.subType === 'blitz') {
          return 'Cannot play this Blitz Order right now (check VG grade, cost, or 1/turn order limit).';
        }
        return 'This card has no Shield / Sentinel guard ability.';
      }
      if (targetId === 'drop:ORDER') {
        return 'Cannot play this Order right now (check phase, grade, or 1/turn order limit).';
      }
      if (targetId.startsWith('drop:my:')) {
        if (view.phase !== 'main') return `Cannot call rear-guards during ${view.phase} phase.`;
        const vgUid = me.circles['VC']?.cards.find((c) => !c.isHeart)?.uid;
        const vgGrade = vgUid ? (defs[me.circles['VC']?.cards.find((c) => c.uid === vgUid)?.defId ?? '']?.grade ?? 0) : 0;
        if ((data.def?.grade ?? 0) > vgGrade) return `Grade ${data.def?.grade} exceeds your Vanguard Grade ${vgGrade}.`;
        return 'Illegal rear-guard target.';
      }
    }
    return 'Illegal drop — card snapped back.';
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as DraggableData | undefined;
    if (data) {
      setActiveDrag(data);
      if (data.instance) inspectCard(data.instance);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const data = event.active.data.current as DraggableData | undefined;
    const overId = event.over?.id ? String(event.over.id) : null;
    setActiveDrag(null);
    if (!data || !overId) return;

    if (!legalDropTargetIds.has(overId)) {
      showDropReject(explainIllegalDrop(data, overId));
      return;
    }

    if (data.kind === 'deck') {
      const dec = view.pendingDecision;
      if (dec?.kind === 'clickDeck' && dec.player === myPid) {
        submitAction({
          type: 'RESOLVE_DECISION',
          player: myPid,
          decisionId: dec.id,
          selectedOptionIds: ['click_deck'],
        });
      }
      return;
    }

    if (data.kind === 'gc') {
      submitAction({ type: 'RETURN_GUARDIAN', player: myPid, cardUid: data.uid });
      return;
    }

    if (data.kind === 'hand') {
      if (overId === 'drop:my:VC') {
        const act = handCardRideAction(data.uid);
        if (act) submitAction(act);
      } else if (overId === 'drop:GC') {
        const act = handCardGuardAction(data.uid);
        if (act) {
          submitAction(act);
        } else {
          const ord = handCardOrderAction(data.uid);
          if (ord?.type === 'BLITZ_ORDER') submitAction(ord);
        }
      } else if (overId === 'drop:ORDER') {
        const act = handCardOrderAction(data.uid);
        if (act) submitAction(act);
      } else if (overId.startsWith('drop:my:')) {
        const circleId = overId.replace('drop:my:', '');
        submitAction({ type: 'CALL', player: myPid, cardUid: data.uid, circleId });
      }
      setSelectedHandUid(null);
      return;
    }

    if (data.kind === 'rc') {
      if (overId === 'drop:GC') {
        const act = legal.find((a) => a.type === 'INTERCEPT' && a.unitUid === data.uid);
        if (act) submitAction(act);
      } else if (overId.startsWith('drop:opp-unit:')) {
        const targetUid = overId.replace('drop:opp-unit:', '');
        const boosted = legal.find(
          (a): a is Extract<GameAction, { type: 'DECLARE_ATTACK' }> =>
            a.type === 'DECLARE_ATTACK' && a.attackerUid === data.uid && a.targetUid === targetUid && Boolean(a.boosterUid),
        );
        const plain = legal.find(
          (a): a is Extract<GameAction, { type: 'DECLARE_ATTACK' }> =>
            a.type === 'DECLARE_ATTACK' && a.attackerUid === data.uid && a.targetUid === targetUid && !a.boosterUid,
        );
        if (boosted && plain) setBoostPrompt({ boosted, plain });
        else if (boosted) submitAction(boosted);
        else if (plain) submitAction(plain);
      }
      setSelectedAttackerUid(null);
    }
  };

  const selectedCallCircles = selectedHandUid ? handCardCallCircles(selectedHandUid) : [];
  const attackTargetUidsForSelected = selectedAttackerUid
    ? legal
        .filter(
          (a): a is Extract<GameAction, { type: 'DECLARE_ATTACK' }> =>
            a.type === 'DECLARE_ATTACK' && a.attackerUid === selectedAttackerUid,
        )
        .map((a) => a.targetUid)
    : [];

  const handleMyCircleClick = (circleId: string, cards: SanitizedCardView[]) => {
    if (selectedHandUid && circleId === 'VC' && handCardRideAction(selectedHandUid)) {
      submitAction(handCardRideAction(selectedHandUid)!);
      setSelectedHandUid(null);
      return;
    }
    if (selectedHandUid && selectedCallCircles.includes(circleId)) {
      submitAction({ type: 'CALL', player: myPid, cardUid: selectedHandUid, circleId });
      setSelectedHandUid(null);
      return;
    }
    const topUnit = cards.find((c) => !c.isHeart && !c.isOriginalDress);
    if (!topUnit) return;

    const interceptAct = legal.find((a) => a.type === 'INTERCEPT' && a.unitUid === topUnit.uid);
    if (interceptAct) {
      submitAction(interceptAct);
      return;
    }
    const canAttackWith = legal.some((a) => a.type === 'DECLARE_ATTACK' && a.attackerUid === topUnit.uid);
    if (canAttackWith) {
      setSelectedAttackerUid(selectedAttackerUid === topUnit.uid ? null : topUnit.uid);
      inspectCard(topUnit);
      return;
    }
    inspectCard(topUnit);
  };

  const handleOpponentCircleClick = (cards: SanitizedCardView[]) => {
    const topUnit = cards.find((c) => !c.isHeart && !c.isOriginalDress);
    if (!topUnit) return;

    if (selectedAttackerUid && attackTargetUidsForSelected.includes(topUnit.uid)) {
      const boosted = legal.find(
        (a): a is Extract<GameAction, { type: 'DECLARE_ATTACK' }> =>
          a.type === 'DECLARE_ATTACK' &&
          a.attackerUid === selectedAttackerUid &&
          a.targetUid === topUnit.uid &&
          Boolean(a.boosterUid),
      );
      const plain = legal.find(
        (a): a is Extract<GameAction, { type: 'DECLARE_ATTACK' }> =>
          a.type === 'DECLARE_ATTACK' &&
          a.attackerUid === selectedAttackerUid &&
          a.targetUid === topUnit.uid &&
          !a.boosterUid,
      );
      if (boosted && plain) setBoostPrompt({ boosted, plain });
      else if (boosted) submitAction(boosted);
      else if (plain) submitAction(plain);
      setSelectedAttackerUid(null);
      return;
    }
    inspectCard(topUnit);
  };

  const myFrontCircles = Object.values(me.circles)
    .filter((c) => c.row === 'front')
    .sort((a, b) => a.columnIndex - b.columnIndex);
  const myBackCircles = Object.values(me.circles)
    .filter((c) => c.row === 'back')
    .sort((a, b) => a.columnIndex - b.columnIndex);
  const oppFrontCircles = Object.values(opp.circles)
    .filter((c) => c.row === 'front')
    .sort((a, b) => b.columnIndex - a.columnIndex);
  const oppBackCircles = Object.values(opp.circles)
    .filter((c) => c.row === 'back')
    .sort((a, b) => b.columnIndex - a.columnIndex);

  const renderCircle = (circle: (typeof me.circles)[string], isMine: boolean) => {
    const primaryCard = circle.cards.find((c) => !c.isHeart && !c.isOriginalDress);
    const heartCount = circle.cards.filter((c) => c.isHeart).length;
    const dropId = isMine
      ? `drop:my:${circle.id}`
      : primaryCard
        ? `drop:opp-unit:${primaryCard.uid}`
        : `drop:opp-empty:${circle.id}`;

    const isDragLegal = activeDrag ? legalDropTargetIds.has(dropId) : false;
    const isDimmedByDrag = Boolean(activeDrag && !isDragLegal);

    const isValidCallDest = isMine && (selectedCallCircles.includes(circle.id) || (circle.id === 'VC' && selectedHandUid && Boolean(handCardRideAction(selectedHandUid))));
    const isValidAttackTarget = !isMine && primaryCard && attackTargetUidsForSelected.includes(primaryCard.uid);
    const isSelectedAttacker = isMine && primaryCard && selectedAttackerUid === primaryCard.uid;
    const canStartAttackHere = isMine && primaryCard && legal.some((a) => a.type === 'DECLARE_ATTACK' && a.attackerUid === primaryCard.uid);
    const canInterceptHere = isMine && primaryCard && legal.some((a) => a.type === 'INTERCEPT' && a.unitUid === primaryCard.uid);
    const isDraggableRc = Boolean(isMine && primaryCard && (canStartAttackHere || canInterceptHere));

    const tile = primaryCard ? (
      <CardTile
        instance={primaryCard}
        def={primaryCard.defId ? defs[primaryCard.defId] : undefined}
        selected={Boolean(isSelectedAttacker)}
        highlighted={Boolean(isValidAttackTarget || canInterceptHere || isDragLegal)}
        animSpeed={animSpeed}
        onHover={() => inspectCard(primaryCard)}
        badgeText={canInterceptHere ? 'INT' : canStartAttackHere ? 'ATK' : undefined}
        badgeTone={canInterceptHere ? 'cyan' : 'rose'}
      />
    ) : (
      <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
        {circle.type === 'Vanguard' ? 'VG' : 'RC'}
      </div>
    );

    const isPromptFieldCircle = isMine && fieldPromptCircleIds.has(circle.id);
    return (
      <DroppableZoneWrap
        key={`${isMine ? 'my' : 'opp'}-${circle.id}`}
        id={dropId}
        onClick={() =>
          isMine
            ? handleMyCircleClick(circle.id, circle.cards)
            : handleOpponentCircleClick(circle.cards)
        }
        className={`relative w-[134px] min-h-[200px] py-1.5 px-1 rounded-xl border-2 border-dashed flex flex-col items-center justify-center transition-all cursor-pointer ${
          circle.type === 'Vanguard'
            ? 'border-amber-400/70 bg-amber-950/20'
            : circle.id.startsWith('ACCEL')
              ? 'border-cyan-400/70 bg-cyan-950/20'
              : 'border-slate-700/80 bg-slate-900/40'
        } ${isPromptFieldCircle ? 'ring-4 ring-amber-400 bg-amber-950/35 animate-pulse' : ''} ${isValidCallDest || (isDragLegal && isMine) ? 'ring-2 ring-emerald-400 bg-emerald-950/40 shadow-lg shadow-emerald-500/30' : ''} ${
          isValidAttackTarget || (isDragLegal && !isMine) ? 'ring-2 ring-rose-500 bg-rose-950/40 shadow-lg shadow-rose-500/40' : ''
        } ${isDimmedByDrag ? 'opacity-35' : 'opacity-100'} ${canStartAttackHere || canInterceptHere ? 'ring-2 ring-cyan-400/60' : ''}`}
      >
        <span
          data-circle-anchor={`${isMine ? myPid : oppPid}:${circle.id}`}
          className="pointer-events-none absolute inset-0"
        />
        <span className="absolute top-1 left-1.5 text-[9px] font-bold uppercase text-slate-400">
          {circle.id}
        </span>
        {heartCount > 0 && (
          <span className="absolute top-1 right-1 px-1 rounded bg-purple-900/80 text-[8px] font-bold text-purple-200">
            Heart×{heartCount}
          </span>
        )}
        {isDraggableRc && primaryCard ? (
          <DraggableCardWrap
            id={`rc:${primaryCard.uid}`}
            data={{ kind: 'rc', uid: primaryCard.uid, def: primaryCard.defId ? defs[primaryCard.defId] : undefined, instance: primaryCard }}
          >
            {tile}
          </DraggableCardWrap>
        ) : (
          tile
        )}
        {circle.markers.length > 0 && (
          <div className="absolute -bottom-2 flex gap-1 z-20">
            {circle.markers.map((m) => (
              <span
                key={m.id}
                className="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[8px] font-black shadow"
              >
                {m.giftClanType ? `${m.giftClanType} ${m.giftVariant}` : m.name}
              </span>
            ))}
          </div>
        )}
      </DroppableZoneWrap>
    );
  };

  const pending = view.pendingDecision;
  const isMyClickDeck = Boolean(pending?.kind === 'clickDeck' && pending.player === myPid && !isSpectator && view.winner === null);
  const isMyChooseCB = Boolean(pending?.kind === 'chooseCounterBlast' && pending.player === myPid && !isSpectator && view.winner === null);
  const isMyChooseHeal = Boolean(pending?.kind === 'chooseHealCard' && pending.player === myPid && !isSpectator && view.winner === null);
  const isMyChooseSB = Boolean(pending?.kind === 'chooseSoulBlast' && pending.player === myPid && !isSpectator && view.winner === null);
  const isMyChooseDiscard = Boolean(pending?.kind === 'chooseDiscard' && pending.player === myPid && !isSpectator && view.winner === null);
  const isMyChooseDrop = Boolean(pending?.kind === 'chooseReturnFromDrop' && pending.player === myPid && !isSpectator && view.winner === null);
  const isMyChooseGFlip = Boolean(pending?.kind === 'chooseGFlip' && pending.player === myPid && !isSpectator && view.winner === null);
  const isMyDamageSelect = isMyChooseCB || isMyChooseHeal;
  const damageEligibleIds = new Set(
    isMyDamageSelect && pending ? pending.options.map((o) => o.cardUid ?? o.id) : [],
  );
  const pendingDeckAction = isMyClickDeck && pending ? String(pending.continuation?.['deckAction'] ?? 'normalDraw') : '';
  const deckBadgeText =
    pendingDeckAction === 'soulCharge'
      ? 'CLICK: SC!'
      : pendingDeckAction === 'lookTopDeck'
        ? 'CLICK: LOOK!'
        : pendingDeckAction === 'driveCheck'
          ? 'CLICK: DRIVE!'
          : pendingDeckAction === 'damageCheck'
            ? 'CLICK: DMG!'
            : pendingDeckAction === 'drawTrigger' ||
                pendingDeckAction === 'overTriggerDraw' ||
                pendingDeckAction === 'personaRideDraw' ||
                pendingDeckAction === 'accelIIDraw'
              ? 'CLICK: DRAW!'
              : 'CLICK DECK!';
  const deckButtonLabel =
    pendingDeckAction === 'soulCharge'
      ? 'Soul-Charge'
      : pendingDeckAction === 'lookTopDeck'
        ? 'Reveal Top'
        : pendingDeckAction === 'driveCheck'
          ? 'Drive Check'
          : pendingDeckAction === 'damageCheck'
            ? 'Damage Check'
            : pendingDeckAction === 'drawTrigger'
              ? 'Draw Trigger'
              : pendingDeckAction === 'overTriggerDraw'
                ? 'Over Trigger Draw'
                : pendingDeckAction === 'personaRideDraw'
                  ? 'Persona Ride Draw'
                  : pendingDeckAction === 'accelIIDraw'
                    ? 'Accel II Draw'
                    : 'Draw';

  const renderAutoQueueBanner = (autoQueueInfo: NonNullable<typeof pending>['autoQueueInfo']) => {
    if (!autoQueueInfo) return null;
    const isNext = autoQueueInfo.isNextInStack;
    return (
      <div
        className={`mt-2 px-3 py-1.5 rounded-lg border text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
          isNext
            ? 'bg-amber-950/75 border-amber-400 text-amber-100 shadow-lg shadow-amber-500/20'
            : 'bg-emerald-950/60 border-emerald-400/70 text-emerald-100'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className={`w-3.5 h-3.5 ${isNext ? 'text-amber-300 animate-pulse' : 'text-emerald-300'}`} />
          <strong>
            {isNext ? 'NEXT AUTO ABILITY' : 'STACKED AUTO QUEUE'} — Ability #{autoQueueInfo.current} of {autoQueueInfo.total}
          </strong>
        </span>
        <span className="px-2 py-0.5 rounded-full bg-slate-950/80 border border-white/15 text-[10px] font-black">
          {autoQueueInfo.remainingAfter > 0
            ? `${autoQueueInfo.remainingAfter} more queued after this`
            : 'Final ability in stack'}
        </span>
      </div>
    );
  };

  const renderStepTracker = (stepInfo: NonNullable<typeof pending>['stepInfo']) => {
    if (!stepInfo || stepInfo.labels.length === 0) return null;
    return (
      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
        {stepInfo.labels.map((lbl, idx) => {
          const stepNum = idx + 1;
          const active = stepNum === stepInfo.current;
          const done = stepNum < stepInfo.current;
          return (
            <span
              key={idx}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                active
                  ? 'bg-amber-400 text-slate-950 border-amber-200 shadow'
                  : done
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 line-through'
                    : 'bg-slate-800/80 text-slate-400 border-slate-700'
              }`}
            >
              {stepNum}. {lbl}
            </span>
          );
        })}
      </div>
    );
  };

  const triggerClickDeck = () => {
    if (!isMyClickDeck || !pending) return;
    submitAction({
      type: 'RESOLVE_DECISION',
      player: myPid,
      decisionId: pending.id,
      selectedOptionIds: ['click_deck'],
    });
  };

  const renderDeckStack = (player: typeof me, pid: PlayerId, isMine: boolean) => {
    const count = player.zoneCounts.deck ?? 0;
    const glowing = isMine && isMyClickDeck;
    const deckVisual = (
      <motion.button
        type="button"
        data-zone-anchor={`${pid}:deck`}
        onClick={glowing ? triggerClickDeck : undefined}
        animate={
          glowing
            ? {
                scale: [1, 1.05, 1],
                boxShadow: [
                  '0 0 0 0 rgba(34,211,238,0.0)',
                  '0 0 28px 6px rgba(34,211,238,0.85)',
                  '0 0 0 0 rgba(251,191,36,0.0)',
                ],
              }
            : { scale: 1 }
        }
        transition={glowing ? { repeat: Infinity, duration: 1.35 } : { duration: 0.25 }}
        className={`relative w-24 h-34 shrink-0 rounded-xl border-2 transition focus:outline-none ${
          glowing
            ? 'border-amber-300 ring-4 ring-cyan-400/90 cursor-pointer z-20'
            : 'border-slate-700/80 cursor-default'
        }`}
        title={glowing ? 'Click (or drag top card) to draw / soul-charge / reveal!' : `${player.name}'s Deck (${count} cards)`}
      >
        {/* Stacked card depth layers */}
        {count > 2 && (
          <div className="pointer-events-none absolute -right-1.5 top-1.5 inset-0 rounded-xl border border-slate-700/80 bg-slate-900/90" />
        )}
        {count > 1 && (
          <div className="pointer-events-none absolute -right-0.5 top-0.5 inset-0 rounded-xl border border-cyan-900/70 bg-slate-950" />
        )}
        {/* Top card-back image */}
        <div className="relative w-full h-full rounded-[10px] overflow-hidden bg-slate-950 flex items-center justify-center">
          {count > 0 ? (
            <img
              src="/card-back.webp"
              alt={`${player.name} Deck`}
              draggable={false}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-[10px] font-black text-rose-400 uppercase px-1 text-center">Deck Out</span>
          )}
          <div className="absolute inset-x-1 bottom-1 flex items-center justify-center">
            <span className="px-2 py-0.5 rounded-full bg-slate-950/90 border border-cyan-400/60 text-[10px] font-black text-cyan-200 shadow">
              {count}
            </span>
          </div>
          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-slate-950/85 text-[8px] font-black uppercase text-slate-200 border border-white/15">
            {isMine ? 'My Deck' : 'Deck'}
          </span>
        </div>
        {glowing && (
          <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[9px] font-black whitespace-nowrap shadow-lg animate-bounce">
            {deckBadgeText}
          </span>
        )}
      </motion.button>
    );

    if (glowing && count > 0) {
      return (
        <DraggableCardWrap
          id="deck:top"
          data={{ kind: 'deck', uid: 'deck_top' }}
        >
          {deckVisual}
        </DraggableCardWrap>
      );
    }
    return deckVisual;
  };

  const renderCrestZone = (player: typeof me, pid: PlayerId, label: string, accent: string, isMine: boolean) => {
    const crests = player.zoneCards.crest;
    return (
      <div
        data-zone-anchor={`${pid}:crest`}
        className={`flex flex-col gap-1 rounded-xl p-2 w-32 shrink-0 border-2 transition ${
          crests.length > 0
            ? 'bg-fuchsia-950/30 border-fuchsia-500/50 shadow-sm shadow-fuchsia-500/15'
            : 'bg-slate-950/60 border-slate-800/80'
        }`}
      >
        <div className="text-[10px] font-black uppercase flex items-center justify-between">
          <span className={accent}>{label}</span>
          <span className="text-slate-300">{crests.length}</span>
        </div>
        <div className="flex items-center justify-between text-[9px] font-semibold">
          {player.energyLimit > 0 ? (
            <span className="text-emerald-300 font-bold" title="Energy Gauge (Energy Generator active)">
              ⚡ E: {player.energy}/{player.energyLimit}
            </span>
          ) : (
            <span className="text-slate-500">Crest Zone</span>
          )}
          {crests.length > 0 && (
            <button
              type="button"
              onClick={() => setZoneDrawer({ player: pid, zone: 'crest' })}
              className="text-fuchsia-300 hover:underline"
            >
              View
            </button>
          )}
        </div>
        {crests.length === 0 ? (
          <div className="text-[9px] text-slate-600 text-center py-2 border border-dashed border-slate-800 rounded">
            Empty
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5 max-h-44 overflow-y-auto pr-0.5">
            {crests.map((cc) => {
              const cDef = cc.defId ? defs[cc.defId] : undefined;
              const crestAct = isMine && !isSpectator
                ? legal.find(
                    (a): a is Extract<GameAction, { type: 'ACTIVATE_ABILITY' }> =>
                      a.type === 'ACTIVATE_ABILITY' && a.cardUid === cc.uid,
                  )
                : undefined;
              return (
                <div key={cc.uid} className="flex flex-col items-center gap-0.5">
                  <CardTile
                    instance={cc}
                    def={cDef}
                    size="compact"
                    forceFaceUp
                    highlighted={Boolean(crestAct)}
                    badgeText={crestAct ? 'ACT' : undefined}
                    badgeTone="emerald"
                    animSpeed={animSpeed}
                    onHover={() => inspectCard(cc)}
                    onClick={() => {
                      inspectCard(cc);
                      if (crestAct) {
                        submitAction(crestAct);
                      } else {
                        setZoneDrawer({ player: pid, zone: 'crest' });
                      }
                    }}
                  />
                  {crestAct && (
                    <button
                      type="button"
                      onClick={() => submitAction(crestAct)}
                      className="px-1.5 py-0.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[8px] font-black shadow"
                    >
                      Use [ACT]
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderDamageRail = (player: typeof me, pid: PlayerId, label: string, accent: string, isMine: boolean) => {
    const faceUpCount = player.zoneCards.damage.filter((d) => d.facing === 'faceUp').length;
    const selectingDmgHere = isMine && isMyDamageSelect && pending;
    const isHeal = isMine && isMyChooseHeal;
    return (
      <div
        data-zone-anchor={`${pid}:damage`}
        className={`flex flex-col gap-1 rounded-xl p-2 w-32 shrink-0 border-2 transition ${
          selectingDmgHere
            ? isHeal
              ? 'bg-emerald-950/60 border-lime-300 ring-4 ring-emerald-400/80 shadow-lg shadow-emerald-500/40'
              : 'bg-emerald-950/45 border-amber-400 ring-4 ring-emerald-400/70 shadow-lg shadow-emerald-500/30'
            : 'bg-slate-950/70 border-slate-800'
        }`}
      >
        <div className="text-[10px] font-black uppercase flex items-center justify-between">
          <span className={accent}>{label}</span>
          <span className="text-slate-300">{player.zoneCounts.damage}/6</span>
        </div>
        <div className="flex items-center justify-between text-[9px] font-semibold">
          <span className="text-emerald-300">CB: {faceUpCount}</span>
          <button
            type="button"
            onClick={() => setZoneDrawer({ player: pid, zone: 'damage' })}
            className="text-cyan-300 hover:underline"
          >
            View
          </button>
        </div>
        {selectingDmgHere && (
          <div className="text-[9px] font-black text-amber-300 bg-amber-500/20 border border-amber-400/50 rounded px-1 py-0.5 text-center animate-pulse">
            {isHeal ? 'SELECT HEAL!' : `SELECT ${pending.minChoices} CB!`}
          </div>
        )}
        <div className="flex flex-col gap-1 max-h-56 overflow-y-auto pr-0.5">
          {player.zoneCards.damage.length === 0 ? (
            <div className="text-[10px] text-slate-600 text-center py-4 border border-dashed border-slate-800 rounded">
              0 DMG
            </div>
          ) : (
            player.zoneCards.damage.map((dc) => {
              const eligible = Boolean(selectingDmgHere && damageEligibleIds.has(dc.uid));
              const picked = eligible && multiSelectIds.includes(dc.uid);
              return (
                <CardTile
                  key={dc.uid}
                  instance={dc}
                  def={dc.defId ? defs[dc.defId] : undefined}
                  size="sideways"
                  selected={picked}
                  highlighted={eligible && !picked}
                  dimmed={Boolean(selectingDmgHere && !eligible)}
                  badgeText={picked ? (isHeal ? 'HEAL ✓' : 'CB ✓') : eligible ? (isHeal ? 'HEAL' : 'CB') : undefined}
                  badgeTone={picked ? 'amber' : 'emerald'}
                  animSpeed={animSpeed}
                  onHover={() => inspectCard(dc)}
                  onClick={() => {
                    inspectCard(dc);
                    if (eligible && pending) {
                      if (isHeal) {
                        submitAction({
                          type: 'RESOLVE_DECISION',
                          player: myPid,
                          decisionId: pending.id,
                          selectedOptionIds: [dc.uid],
                        });
                        setMultiSelectIds([]);
                        return;
                      }
                      setMultiSelectIds((prev) =>
                        prev.includes(dc.uid)
                          ? prev.filter((x) => x !== dc.uid)
                          : prev.length < pending.maxChoices
                            ? [...prev, dc.uid]
                            : [...prev.slice(1), dc.uid],
                      );
                    } else if (!selectingDmgHere) {
                      setZoneDrawer({ player: pid, zone: 'damage' });
                    }
                  }}
                />
              );
            })
          )}
        </div>
      </div>
    );
  };
  const activeHandActList = selectedHandUid ? legal.filter((a) => 'cardUid' in a && a.cardUid === selectedHandUid) : [];
  const gcCards = [...(me.circles['GC']?.cards ?? []), ...(opp.circles['GC']?.cards ?? [])];
  const gcDropLegal = activeDrag ? legalDropTargetIds.has('drop:GC') : false;
  const orderDropLegal = activeDrag ? legalDropTargetIds.has('drop:ORDER') : false;

  const hoveredReadiness = liveHoveredCard?.instance
    ? readiness.filter((r) => r.cardUid === liveHoveredCard.instance!.uid)
    : [];

  const renderBattleTotalsStrip = () =>
    battleTotals ? (
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950/90 border border-rose-500/40 rounded-xl px-3 py-2">
        <div className="flex items-center gap-2 text-xs">
          <Sword className="w-5 h-5 text-rose-400" />
          <div>
            <div className="text-[10px] uppercase text-rose-300 font-bold">
              Attack Power
              {(battleTotals.boostPower ?? 0) > 0 && (
                <span className="ml-1 text-emerald-300">
                  ({(battleTotals.attackerBasePower ?? battleTotals.attackPower - (battleTotals.boostPower ?? 0)).toLocaleString()} + {(battleTotals.boostPower ?? 0).toLocaleString()} Boost)
                </span>
              )}
            </div>
            <div className="text-lg font-black text-white leading-none">
              {battleTotals.attackPower.toLocaleString()}
              <span className="text-amber-300 text-xs ml-1.5">★{battleTotals.attackCritical}</span>
            </div>
          </div>
        </div>

        <div className="text-center">
          <div className="text-[10px] uppercase font-bold text-slate-400">
            Battle #{view.battle.battleNumberThisTurn} • {view.battleStep.toUpperCase()} STEP
          </div>
          {battleTotals.cannotBeHit ? (
            <div className="px-3 py-0.5 mt-0.5 rounded-full bg-cyan-500 text-slate-950 font-black text-xs">
              ✨ CANNOT BE HIT (Sentinel / PG)
            </div>
          ) : battleTotals.totalDefensePower > battleTotals.attackPower ? (
            <div className="px-3 py-0.5 mt-0.5 rounded-full bg-emerald-500 text-slate-950 font-black text-xs">
              🛡️ GUARDED (+{(battleTotals.totalDefensePower - battleTotals.attackPower).toLocaleString()} over)
            </div>
          ) : (
            <div className="px-3 py-0.5 mt-0.5 rounded-full bg-rose-600 text-white font-black text-xs">
              ⚠️ HITS! Need +{(battleTotals.attackPower - battleTotals.totalDefensePower + 1).toLocaleString()} Shield
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-right">
          <div>
            <div className="text-[10px] uppercase text-sky-300 font-bold">
              Total Defense ({battleTotals.defenderBasePower.toLocaleString()} + {battleTotals.totalGuardShield.toLocaleString()} Shield)
            </div>
            <div className="text-lg font-black text-sky-200 leading-none">
              {battleTotals.totalDefensePower.toLocaleString()}
            </div>
          </div>
          <Shield className="w-5 h-5 text-sky-400" />
        </div>
      </div>
    ) : null;

  const activeZoneCards = zoneDrawer
    ? (view.players[zoneDrawer.player].zoneCards[zoneDrawer.zone as keyof typeof me.zoneCards] ?? [])
    : [];

  return (
    <MotionConfig reducedMotion={animSpeed === 'instant' ? 'always' : 'user'}>
      <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
          <ActionBannerOverlay events={view.events} animSpeed={animSpeed} />
          <PublicRevealOverlay
            reveals={view.publicRevealQueue ?? (view.lastPublicReveal ? [view.lastPublicReveal] : [])}
            myPid={myPid}
            playersById={{ p0: view.players.p0.name, p1: view.players.p1.name }}
            knownDefinitions={defs}
            animSpeed={animSpeed}
          />
          <CardFlightOverlay
            events={view.events}
            myPid={myPid}
            knownDefinitions={defs}
            animSpeed={animSpeed}
          />

          {/* Illegal Drop Snap-Back Reason Toast */}
          <AnimatePresence>
            {dropRejectMsg && (
              <motion.div
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                className="fixed top-28 right-6 z-50 px-4 py-2 rounded-xl bg-rose-950/95 border border-rose-400 text-rose-100 text-xs font-bold shadow-2xl flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 text-rose-400" /> {dropRejectMsg}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Top Arena HUD */}
          <header className="px-4 py-2 bg-slate-900/95 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="font-black text-sm tracking-wide text-cyan-300">
                VANGUARD ARENA • {view.format.toUpperCase()}
              </span>
              <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${wsConnected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                {wsConnected ? 'Synced' : 'Reconnecting...'}
              </span>
              {pendingArenaAction && (
                <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 text-[11px] font-bold inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {pendingActionLabel ?? 'Applying...'}
                </span>
              )}
              {inviteCode && roomMode === 'pvp' && (
                <span className="px-2 py-0.5 rounded bg-slate-800 text-xs font-mono text-amber-300">
                  Invite: {inviteCode}
                </span>
              )}
              <span className="text-xs text-slate-400">
                Turn {view.turnNumber} ({isSpectator ? `${view.players[view.turnPlayer].name}'s Turn` : view.turnPlayer === myPid ? 'Your Turn' : `${opp.name}'s Turn`})
              </span>
              {isSpectator && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[11px] font-black">
                  SPECTATOR • READ-ONLY
                </span>
              )}
            </div>

            {/* Phase Ribbon */}
            <div className="flex items-center gap-1 text-[10px] font-bold">
              {(['stand', 'draw', 'gAssist', 'ride', 'stride', 'main', 'battle', 'end'] as const).map((ph) => (
                <span
                  key={ph}
                  className={`px-2 py-0.5 rounded uppercase ${
                    view.phase === ph ? 'bg-cyan-500 text-slate-950 shadow' : 'bg-slate-800/80 text-slate-400'
                  }`}
                >
                  {ph === 'battle' && view.phase === 'battle' ? `battle:${view.battleStep}` : ph}
                </span>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCapabilitiesOpen(true)}
                className="px-2.5 py-1 rounded bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-500/40 text-xs font-bold text-cyan-200 inline-flex items-center gap-1"
              >
                <Radar className="w-3.5 h-3.5" /> Tracker & Skills
              </button>
              <button
                type="button"
                onClick={() => setAnimSpeed(animSpeed === 'normal' ? 'fast' : animSpeed === 'fast' ? 'instant' : 'normal')}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 inline-flex items-center gap-1"
                title="Animation Speed / Skip Animations"
              >
                <FastForward className="w-3.5 h-3.5 text-cyan-300" /> {animSpeed}
              </button>
              <button
                type="button"
                onClick={toggleMute}
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                title="Mute / Unmute FX"
              >
                {soundMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
              </button>
              {!isSpectator && (
                <>
                  {myPid === 'p0' && (
                    <button
                      type="button"
                      onClick={requestUndo}
                      disabled={(view.undoStepsAvailable ?? 0) === 0}
                      title={
                        (view.undoStepsAvailable ?? 0) > 0
                          ? `Go back by exactly 1 state (Room creator only — ${view.undoStepsAvailable} step${view.undoStepsAvailable === 1 ? '' : 's'} available)`
                          : 'Already at the starting state'
                      }
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs text-slate-200 inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Undo (-1)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setManualPanelOpen(!manualPanelOpen)}
                    className={`px-2.5 py-1 rounded text-xs font-bold inline-flex items-center gap-1 ${
                      manualPanelOpen ? 'bg-amber-500 text-slate-950' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" /> Manual
                  </button>
                  <button
                    type="button"
                    onClick={() => submitAction({ type: 'CONCEDE', player: myPid })}
                    className="px-2 py-1 rounded bg-rose-900/50 hover:bg-rose-800 text-xs text-rose-200 inline-flex items-center gap-1"
                  >
                    <Flag className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={disconnectRoom}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
              >
                Leave
              </button>
            </div>
          </header>

          {isSpectator && (
            <div className="bg-amber-950/75 border-b border-amber-500/40 px-4 py-1.5 text-xs text-amber-100 flex items-center justify-between">
              <span>
                <strong>Spectator Mode (Read-Only):</strong> Both players&apos; hands are hidden for fair play. To rejoin your seat, leave and click <strong>Rejoin Match</strong> with your seat name or saved session.
              </span>
            </div>
          )}

          {roomMode === 'tutorial' && !isSpectator && (
            <div className="bg-indigo-950/80 border-b border-indigo-500/40 px-4 py-1.5 text-xs text-indigo-100">
              <strong className="text-cyan-300 mr-2">GUIDED TUTORIAL:</strong>
              {TUTORIAL_HINTS[view.phase] ?? 'Follow glowing legal zones or drag cards directly onto circles!'}
            </div>
          )}

          {lastError && (
            <div className="bg-rose-950/80 border-b border-rose-500/40 px-4 py-1.5 text-xs text-rose-200 flex items-center justify-between">
              <span>{lastError}</span>
              <button type="button" onClick={clearError}><X className="w-4 h-4" /></button>
            </div>
          )}

          {/* Main Split: Playmat (Left) + Large Inspector / Log / Manual (Right) */}
          <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 overflow-hidden">
            <main className="xl:col-span-9 p-3 flex flex-col gap-2 overflow-y-auto">
              {/* Top & Board with LEFT-side Damage Rails */}
              <div className="flex gap-3 items-stretch">
                {/* LEFT VERTICAL RAIL: Both Players' Crest Zones ABOVE Damage Zones */}
                <div className="flex flex-col justify-between gap-2 shrink-0">
                  <div className="flex flex-col gap-1.5">
                    {renderCrestZone(opp, oppPid, 'Opp Crest', 'text-fuchsia-300', false)}
                    {renderDamageRail(opp, oppPid, 'Opp DMG', 'text-rose-300', false)}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {renderCrestZone(me, myPid, 'My Crest', 'text-fuchsia-300', true)}
                    {renderDamageRail(me, myPid, 'My DMG', 'text-amber-300', true)}
                  </div>
                </div>

                {/* CENTER PLAYMAT */}
                <div className="flex-1 flex flex-col justify-between gap-2 min-w-0">
                  {/* Opponent Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-xl px-3 py-1.5 text-xs">
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-rose-300">{opp.name}</span>
                      <span>Hand: <strong>{opp.zoneCounts.hand}</strong></span>
                      <span>Deck: <strong>{opp.zoneCounts.deck}</strong></span>
                      <button type="button" onClick={() => setZoneDrawer({ player: oppPid, zone: 'soul' })} className="underline text-indigo-300">
                        Soul ({opp.zoneCounts.soul})
                      </button>
                      <button type="button" onClick={() => setZoneDrawer({ player: oppPid, zone: 'drop' })} className="underline text-slate-300">
                        Drop ({opp.zoneCounts.drop})
                      </button>
                      <button type="button" onClick={() => setZoneDrawer({ player: oppPid, zone: 'gZone' })} className="underline text-amber-300">
                        G ({opp.zoneCounts.gZone})
                      </button>
                      <button type="button" onClick={() => setZoneDrawer({ player: oppPid, zone: 'bind' })} className="underline text-purple-300">
                        Bind ({opp.zoneCounts.bind})
                      </button>
                      <button type="button" onClick={() => setZoneDrawer({ player: oppPid, zone: 'crest' })} className="underline text-fuchsia-300">
                        Crest ({opp.zoneCounts.crest})
                      </button>
                      <button type="button" onClick={() => setZoneDrawer({ player: oppPid, zone: 'rideDeck' })} className="underline text-sky-300">
                        Ride ({opp.zoneCounts.rideDeck})
                      </button>
                      {opp.energyLimit > 0 && (
                        <span className="inline-flex items-center gap-1 text-emerald-300" title={`Energy Cards: ${opp.energy} face up / ${opp.energyLimit} max (Fighter's Rules p.6)`}>
                          <span>E:{opp.energy}/{opp.energyLimit}</span>
                          <span className="inline-flex gap-0.5">
                            {Array.from({ length: opp.energyLimit }).map((_, idx) => (
                              <span
                                key={idx}
                                className={`w-1.5 h-2.5 rounded-[1px] border ${idx < opp.energy ? 'bg-emerald-400 border-emerald-200' : 'bg-slate-800 border-slate-600'}`}
                              />
                            ))}
                          </span>
                        </span>
                      )}
                      {roomId && (
                        <button
                          type="button"
                          disabled={disclosureLoading}
                          onClick={() => void handleAskDisclosure()}
                          className="px-2 py-0.5 rounded bg-amber-900/50 hover:bg-amber-800/70 border border-amber-500/40 text-amber-200 text-[10px] font-bold disabled:opacity-50"
                          title="Fighter's Rules pp.5–6: Opponent must accurately disclose G-Deck usage/count and token/marker types"
                        >
                          {disclosureLoading ? 'Asking...' : 'Ask G/Tokens'}
                        </button>
                      )}
                    </div>
                  </div>
                  {disclosureBanner && (
                    <div className="px-3 py-1.5 rounded-lg bg-amber-950/70 border border-amber-500/40 text-[11px] text-amber-100 flex items-center justify-between gap-2">
                      <span>⚖️ {disclosureBanner}</span>
                      <button type="button" onClick={() => setDisclosureBanner(null)} className="underline text-amber-300 shrink-0">
                        dismiss
                      </button>
                    </div>
                  )}

                  {/* Opponent Circles + TOP-RIGHT Opponent Deck Stack */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 flex flex-col items-center gap-2.5">
                      <div className="flex gap-4 justify-center">{oppBackCircles.map((c) => renderCircle(c, false))}</div>
                      <div className="flex gap-4 justify-center">{oppFrontCircles.map((c) => renderCircle(c, false))}</div>
                    </div>
                    <div className="flex flex-col items-center gap-1 pt-1 shrink-0">
                      {renderDeckStack(opp, oppPid, false)}
                      <span className="text-[9px] font-bold text-slate-500 uppercase">Opp Deck</span>
                    </div>
                  </div>

                  {/* Non-blocking Floating Interactive Prompt Bar for Glowing Deck Click & Damage Zone CB/Heal */}
                  <AnimatePresence>
                    {(isMyClickDeck || isMyDamageSelect) && pending && (
                      <motion.div
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -8 }}
                        className="rounded-xl border-2 border-amber-400 bg-gradient-to-r from-cyan-950/95 via-slate-900/95 to-emerald-950/95 px-4 py-2.5 shadow-xl shadow-cyan-500/20 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[10px] font-black uppercase tracking-wide text-amber-300">
                            {isMyClickDeck
                              ? `Interactive Deck Action (${deckButtonLabel})`
                              : isMyChooseHeal
                                ? 'Heal Trigger — Click Damage Card'
                                : 'Interactive Counter-Blast Cost'}
                            {pending.ruleId ? ` • CR ${pending.ruleId}` : ''}
                          </div>
                          <div className="text-sm font-bold text-white">{pending.title}</div>
                          {renderAutoQueueBanner(pending.autoQueueInfo)}
                          {renderStepTracker(pending.stepInfo)}
                        </div>
                        {isMyClickDeck ? (
                          <button
                            type="button"
                            onClick={triggerClickDeck}
                            className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow animate-pulse shrink-0"
                          >
                            Click Deck ({deckButtonLabel})
                          </button>
                        ) : isMyChooseHeal ? (
                          <span className="px-3 py-1.5 rounded-lg bg-emerald-500/25 border border-emerald-400/60 text-emerald-200 font-bold text-xs shrink-0">
                            Click any glowing card on left Damage Zone!
                          </span>
                        ) : (
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-bold text-emerald-300">
                              Selected {multiSelectIds.length} / {pending.minChoices}
                            </span>
                            <button
                              type="button"
                              disabled={multiSelectIds.length < pending.minChoices}
                              onClick={() => {
                                submitAction({
                                  type: 'RESOLVE_DECISION',
                                  player: myPid,
                                  decisionId: pending.id,
                                  selectedOptionIds: multiSelectIds,
                                });
                                setMultiSelectIds([]);
                              }}
                              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-black text-xs shadow"
                            >
                              Confirm Counter-Blast
                            </button>
                          </div>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Center Battle Clash, Guardian Circle Defense Readout & Step Bar */}
                  <div
                    data-zone-anchor="shared:CENTER"
                    className="bg-slate-900/95 border border-slate-700/80 rounded-xl px-4 py-2 space-y-2 shadow-inner"
                  >
                    {renderBattleTotalsStrip()}

                    {/* Droppable Guardian Circle & Order Drop Zone */}
                    {(view.battleStep === 'guard' || gcCards.length > 0 || activeDrag) && (
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <DroppableZoneWrap
                          id="drop:GC"
                          className={`flex-1 min-w-60 min-h-20 rounded-xl border-2 border-dashed px-3 py-1.5 flex flex-wrap items-center justify-center gap-2 transition ${
                            gcDropLegal
                              ? 'border-sky-400 bg-sky-950/50 ring-2 ring-sky-400'
                              : activeDrag
                                ? 'border-slate-800 bg-slate-950/30 opacity-40'
                                : 'border-sky-500/40 bg-sky-950/20'
                          }`}
                        >
                          <span data-zone-anchor="shared:GC" className="text-[10px] font-black uppercase text-sky-300 flex items-center gap-1">
                            <Shield className="w-3.5 h-3.5" />
                            Guardian Circle
                            {battleTotals ? ` (Shield: +${battleTotals.totalGuardShield.toLocaleString()})` : ''}
                          </span>
                          {gcCards.map((gc) => {
                            const canReturn = !isSpectator && legal.some((a) => a.type === 'RETURN_GUARDIAN' && a.cardUid === gc.uid);
                            const gcTile = (
                              <div className="relative group/gc">
                                <CardTile
                                  instance={gc}
                                  def={gc.defId ? defs[gc.defId] : undefined}
                                  size="compact"
                                  highlighted={canReturn}
                                  animSpeed={animSpeed}
                                  onHover={() => inspectCard(gc)}
                                  badgeText={canReturn ? '↩ DRAG' : undefined}
                                  badgeTone="amber"
                                />
                                {canReturn && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      submitAction({ type: 'RETURN_GUARDIAN', player: myPid, cardUid: gc.uid });
                                    }}
                                    title={gc.guardOriginZone === 'rearGuardCircle' ? 'Return to Rear-Guard Circle' : 'Return Guardian to Hand'}
                                    className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 z-30 px-1.5 py-0.5 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 text-[8px] font-black shadow whitespace-nowrap"
                                  >
                                    {gc.guardOriginZone === 'rearGuardCircle' ? '↩ RC' : '↩ Hand'}
                                  </button>
                                )}
                              </div>
                            );
                            if (canReturn) {
                              return (
                                <DraggableCardWrap
                                  key={gc.uid}
                                  id={`gc:${gc.uid}`}
                                  data={{
                                    kind: 'gc',
                                    uid: gc.uid,
                                    def: gc.defId ? defs[gc.defId] : undefined,
                                    instance: gc,
                                  }}
                                >
                                  {gcTile}
                                </DraggableCardWrap>
                              );
                            }
                            return <React.Fragment key={gc.uid}>{gcTile}</React.Fragment>;
                          })}
                        </DroppableZoneWrap>
                        {orderDropLegal && (
                          <DroppableZoneWrap
                            id="drop:ORDER"
                            className="px-4 py-4 rounded-xl border-2 border-dashed border-purple-400 bg-purple-950/40 ring-2 ring-purple-400 text-xs font-bold text-purple-200"
                          >
                            Drop Order Here
                          </DroppableZoneWrap>
                        )}
                      </div>
                    )}

                    {/* Action Step Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-400">
                        Standby AUTO: <strong className="text-cyan-300">{view.standbyAutosCount}</strong>
                        {pending?.autoQueueInfo && (
                          <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-500/25 border border-amber-400/70 text-amber-200 text-[10px] font-black animate-pulse">
                            {pending.autoQueueInfo.isNextInStack ? 'NEXT AUTO' : 'AUTO'} #{pending.autoQueueInfo.current}/{pending.autoQueueInfo.total}
                          </span>
                        )}
                        {me.tracker?.normalRodeThisTurn && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                            Rode 1/1
                          </span>
                        )}
                        {me.tracker?.dominatedAttackedThisTurn && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-fuchsia-500/25 text-fuchsia-200 text-[10px] font-bold">
                            Dominated Attacked ✓
                          </span>
                        )}
                      </span>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {legal
                          .filter((a) => a.type === 'G_ASSIST')
                          .map((a, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => submitAction(a)}
                              className={`px-3 py-1 rounded-lg text-xs font-bold ${
                                a.type === 'G_ASSIST' && a.perform ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-200'
                              }`}
                            >
                              {a.type === 'G_ASSIST' && a.perform ? 'Perform G-Assist (Top 5)' : 'Skip G-Assist'}
                            </button>
                          ))}
                        {legal
                          .filter((a) => a.type === 'CHOOSE_TO_ATTACK')
                          .map((a, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => submitAction(a)}
                              className={`px-3 py-1 rounded-lg text-xs font-bold ${
                                a.type === 'CHOOSE_TO_ATTACK' && a.shouldAttack ? 'bg-rose-600 text-white' : 'bg-slate-800 text-slate-200'
                              }`}
                            >
                              {a.type === 'CHOOSE_TO_ATTACK' && a.shouldAttack ? 'Enter Attack Step' : 'End Battle Phase'}
                            </button>
                          ))}
                        {uniqueRideDeckOptions.map((a) => {
                          const rCard = me.zoneCards.rideDeck.find((c) => c.uid === a.cardUid);
                          const rName = rCard?.defId ? defs[rCard.defId]?.name : 'Ride Deck Unit';
                          return (
                            <button
                              key={a.cardUid}
                              type="button"
                              onClick={() => setRideDeckTargetUid(a.cardUid)}
                              className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black shadow animate-pulse"
                            >
                              Ride Deck: {rName} (Discard 1)
                            </button>
                          );
                        })}
                        {uniqueStrideGUnits.map((gCardUid) => {
                          const gCard = me.zoneCards.gZone.find((c) => c.uid === gCardUid);
                          const gName = gCard?.defId ? defs[gCard.defId]?.name : 'G-Unit';
                          return (
                            <button
                              key={gCardUid}
                              type="button"
                              onClick={() => {
                                setStrideDiscardIds([]);
                                setStrideTargetGCardUid(gCardUid);
                              }}
                              className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black shadow"
                            >
                              Stride: {gName}
                            </button>
                          );
                        })}
                        {view.phase === 'stride' &&
                          view.turnPlayer === myPid &&
                          (() => {
                            const legalDefIds = new Set(
                              uniqueStrideGUnits
                                .map((u) => me.zoneCards.gZone.find((c) => c.uid === u)?.defId)
                                .filter((id): id is string => Boolean(id)),
                            );
                            const seenBlocked = new Set<string>();
                            const blocked: Array<{ defId: string; name: string; reqText: string }> = [];
                            for (const c of me.zoneCards.gZone) {
                              if (c.facing !== 'faceDown' || !c.defId || legalDefIds.has(c.defId) || seenBlocked.has(c.defId)) {
                                continue;
                              }
                              const d = defs[c.defId];
                              if (!d || d.gGuardianCost) continue;
                              const f = d.strideSkill?.requiredDiscardFilter;
                              if (f?.nameContains) {
                                seenBlocked.add(c.defId);
                                blocked.push({
                                  defId: c.defId,
                                  name: d.name,
                                  reqText: `G${f.gradeExact ?? 3} "${f.nameContains}"`,
                                });
                              } else {
                                const m = d.verbatimText.match(
                                  /choose a grade (\d+) card with "([^"]+)" in its card name from your hand,\s*and discard it/i,
                                );
                                if (m) {
                                  seenBlocked.add(c.defId);
                                  blocked.push({
                                    defId: c.defId,
                                    name: d.name,
                                    reqText: `G${m[1]} "${m[2]}"`,
                                  });
                                }
                              }
                            }
                            return blocked.map((b) => (
                              <span
                                key={`blocked-stride-${b.defId}`}
                                title={`${b.name} requires discarding ${b.reqText} from your hand to Stride.`}
                                className="px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-400 text-[11px] font-medium cursor-help"
                              >
                                {b.name}: need {b.reqText} in hand
                              </span>
                            ));
                          })()}
                        {legal
                          .filter((a): a is Extract<GameAction, { type: 'G_GUARDIAN' }> => a.type === 'G_GUARDIAN')
                          .slice(0, 2)
                          .map((a, idx) => {
                            const gCard = me.zoneCards.gZone.find((c) => c.uid === a.gCardUid);
                            const gName = gCard?.defId ? defs[gCard.defId]?.name : 'G-Guardian';
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => submitAction(a)}
                                className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1"
                              >
                                <Shield className="w-3.5 h-3.5" /> G-Guard: {gName}
                              </button>
                            );
                          })}
                        {legal
                          .filter(
                            (a): a is Extract<GameAction, { type: 'PLAY_ORDER' | 'BLITZ_ORDER' }> => {
                              if (a.type !== 'PLAY_ORDER' && a.type !== 'BLITZ_ORDER') return false;
                              return Boolean(findMyCardByUid(a.cardUid));
                            },
                          )
                          .map((a, idx) => {
                            const card = findMyCardByUid(a.cardUid);
                            const name = card?.defId ? defs[card.defId]?.name : a.cardUid;
                            const zTag =
                              card?.zone === 'soul'
                                ? 'Soul'
                                : card?.zone === 'drop'
                                  ? 'Drop'
                                  : 'Hand';
                            return (
                              <button
                                key={`ord-${idx}`}
                                type="button"
                                onClick={() => submitAction(a)}
                                className="px-3 py-1 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-bold shadow inline-flex items-center gap-1"
                              >
                                {a.type === 'BLITZ_ORDER' ? <Shield className="w-3.5 h-3.5" /> : null}
                                {a.type === 'BLITZ_ORDER' ? 'Blitz' : 'Order'} ({zTag}): {name}
                              </button>
                            );
                          })}
                        {legal
                          .filter((a): a is Extract<GameAction, { type: 'ACTIVATE_ABILITY' }> => a.type === 'ACTIVATE_ABILITY')
                          .map((a, idx) => {
                            const card = findMyCardByUid(a.cardUid);
                            const name = card?.defId ? defs[card.defId]?.name : a.abilityId;
                            const zoneTag = card?.zone === 'hand' ? ' (Hand)' : card?.zone === 'drop' ? ' (Drop)' : card?.zone === 'crest' ? ' (Crest)' : '';
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => submitAction(a)}
                                className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
                              >
                                [ACT]{zoneTag} {name}
                              </button>
                            );
                          })}
                        {canPass && (
                          <button
                            type="button"
                            disabled={pendingArenaAction}
                            onClick={() => submitAction({ type: 'PASS_STEP', player: myPid })}
                            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-black shadow inline-flex items-center gap-1.5"
                          >
                            {pendingArenaAction && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            {view.phase === 'battle' && view.battleStep === 'guard'
                              ? 'No Guard / Pass Guard'
                              : view.phase === 'main'
                                ? 'Go to Battle Phase'
                                : 'Pass / Next Step'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* My Circles + TOP-RIGHT My Deck Stack (card-back.webp, glows on clickDeck!) */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 flex flex-col items-center gap-2.5">
                      <div className="flex gap-4 justify-center">{myFrontCircles.map((c) => renderCircle(c, true))}</div>
                      {view.phase === 'main' && view.turnPlayer === myPid && !isSpectator && (
                        <div className="flex gap-20 justify-center">
                          {[0, 2].map((col) => {
                            const canSwitch = legal.some((a) => a.type === 'SWITCH_COLUMN' && a.columnIndex === col);
                            return (
                              <button
                                key={col}
                                type="button"
                                disabled={!canSwitch}
                                onClick={() => submitAction({ type: 'SWITCH_COLUMN', player: myPid, columnIndex: col })}
                                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-[10px] text-slate-300 inline-flex items-center gap-1"
                              >
                                <ArrowLeftRight className="w-3 h-3" /> Swap Col
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="flex gap-4 justify-center">{myBackCircles.map((c) => renderCircle(c, true))}</div>
                    </div>
                    <div className="flex flex-col items-center gap-1 pt-1 shrink-0">
                      {renderDeckStack(me, myPid, true)}
                      <span className={`text-[9px] font-bold uppercase ${isMyClickDeck ? 'text-amber-300' : 'text-cyan-300/80'}`}>
                        {isMyClickDeck ? 'Click / Drag!' : 'Deck Stack'}
                      </span>
                    </div>
                  </div>

                  {/* My Bottom Row: BOTTOM-LEFT Drop Zone + CENTER Droppable Hand + BOTTOM-RIGHT Soul Zone */}
                  <div className="bg-slate-900/85 border border-slate-800 rounded-xl p-3 flex flex-wrap lg:flex-nowrap items-end justify-between gap-3">
                    {/* BOTTOM-LEFT CLICKABLE DROP ZONE */}
                    <button
                      type="button"
                      data-zone-anchor={`${myPid}:drop`}
                      onClick={() => setZoneDrawer({ player: myPid, zone: 'drop' })}
                      className={`w-28 h-32 shrink-0 rounded-xl border-2 bg-gradient-to-b from-slate-800/90 to-slate-950 p-2 flex flex-col items-center justify-center gap-1 shadow-lg transition relative overflow-hidden ${
                        isMyChooseDrop
                          ? 'border-amber-400 ring-4 ring-cyan-400 animate-pulse'
                          : 'border-slate-500/60 hover:border-cyan-300'
                      }`}
                      title="Click to view all cards in Drop Zone"
                    >
                      {me.zoneCards.drop.length > 0 && (() => {
                        const topDrop = me.zoneCards.drop[me.zoneCards.drop.length - 1]!;
                        const td = topDrop.defId ? defs[topDrop.defId] : undefined;
                        return td?.imagePath ? (
                          <img
                            src={getCardImageUrl(td)}
                            alt={td.name}
                            decoding="async"
                            className="absolute inset-0 w-full h-full object-cover opacity-25"
                          />
                        ) : null;
                      })()}
                      <RotateCcw className="relative z-10 w-5 h-5 text-slate-300" />
                      <div className="relative z-10 text-xs font-black text-white">DROP</div>
                      <div className="relative z-10 px-2 py-0.5 rounded-full bg-slate-700/80 border border-slate-500/60 text-slate-100 text-[11px] font-black">
                        {me.zoneCounts.drop} card(s)
                      </div>
                      <div className="relative z-10 text-[9px] text-slate-300/90">Click to inspect</div>
                    </button>

                    {/* CENTER HAND (Droppable from Deck during Draw/Look & from GC to undo Guardian!) */}
                    <DroppableZoneWrap
                      id="drop:my:HAND"
                      className={`flex-1 min-w-0 space-y-2 rounded-xl p-1 transition ${
                        (activeDrag?.kind === 'deck' || activeDrag?.kind === 'gc') && legalDropTargetIds.has('drop:my:HAND')
                          ? 'ring-4 ring-amber-400 bg-amber-950/30'
                          : isMyChooseDiscard
                            ? 'ring-2 ring-amber-400 bg-amber-950/20'
                            : ''
                      }`}
                    >
                      <div data-zone-anchor={`${myPid}:hand`} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-3">
                          <span className="font-bold text-cyan-300">{me.name}</span>
                          <span>Deck: <strong>{me.zoneCounts.deck}</strong></span>
                          <button
                            type="button"
                            onClick={() => setZoneDrawer({ player: myPid, zone: 'gZone' })}
                            className={`underline ${isMyChooseGFlip ? 'text-amber-300 font-black animate-pulse' : 'text-amber-300'}`}
                          >
                            G-Zone ({me.zoneCounts.gZone})
                          </button>
                          <button type="button" onClick={() => setZoneDrawer({ player: myPid, zone: 'bind' })} className="underline text-purple-300">
                            Bind ({me.zoneCounts.bind})
                          </button>
                          <button
                            type="button"
                            onClick={() => setZoneDrawer({ player: myPid, zone: 'rideDeck' })}
                            className={`underline ${uniqueRideDeckOptions.length > 0 ? 'text-sky-200 font-black animate-pulse' : 'text-sky-300'}`}
                          >
                            Ride Deck ({me.zoneCounts.rideDeck})
                          </button>
                          <button type="button" onClick={() => setZoneDrawer({ player: myPid, zone: 'crest' })} className="underline text-fuchsia-300">
                            Crest ({me.zoneCounts.crest})
                          </button>
                          <span className="inline-flex items-center gap-1 text-emerald-300" title={me.energyLimit > 0 ? `Energy Cards: ${me.energy} face up / ${me.energyLimit - me.energy} face down (Fighter's Rules p.6)` : 'Energy unavailable without Energy Generator Crest (Fighter\'s Rules p.2)'}>
                            <span>Energy: {me.energy}/{me.energyLimit}</span>
                            {me.energyLimit > 0 && (
                              <span className="inline-flex gap-0.5">
                                {Array.from({ length: me.energyLimit }).map((_, idx) => (
                                  <span
                                    key={idx}
                                    className={`w-1.5 h-2.5 rounded-[1px] border ${idx < me.energy ? 'bg-emerald-400 border-emerald-200' : 'bg-slate-800 border-slate-600'}`}
                                  />
                                ))}
                              </span>
                            )}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400">
                          {isSpectator ? 'Read-only spectator view (hands hidden).' : 'Tip: Drag cards onto glowing circles (or click Deck / Soul / Damage!).'}
                        </span>
                      </div>

                      {!isSpectator && selectedHandUid && activeHandActList.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 bg-slate-950/90 px-3 py-1.5 rounded-lg border border-cyan-500/40 text-xs">
                          <span className="text-cyan-300 font-bold">Quick Action:</span>
                          {handCardRideAction(selectedHandUid) && (
                            <button
                              type="button"
                              onClick={() => {
                                submitAction(handCardRideAction(selectedHandUid)!);
                                setSelectedHandUid(null);
                              }}
                              className="px-3 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-black"
                            >
                              Ride to VC
                            </button>
                          )}
                          {handCardOrderAction(selectedHandUid) && (
                            <button
                              type="button"
                              onClick={() => {
                                submitAction(handCardOrderAction(selectedHandUid)!);
                                setSelectedHandUid(null);
                              }}
                              className="px-3 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold"
                            >
                              Play Order
                            </button>
                          )}
                          {handCardActActions(selectedHandUid).map((act) => (
                            <button
                              key={`${act.cardUid}-${act.abilityId}`}
                              type="button"
                              onClick={() => {
                                submitAction(act);
                                setSelectedHandUid(null);
                              }}
                              className="px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
                            >
                              [ACT] Activate Ability
                            </button>
                          ))}
                          {handCardGuardAction(selectedHandUid) && (
                            <button
                              type="button"
                              onClick={() => {
                                submitAction(handCardGuardAction(selectedHandUid)!);
                                setSelectedHandUid(null);
                              }}
                              className="px-3 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-bold"
                            >
                              Call to GC
                            </button>
                          )}
                          {selectedCallCircles.length > 0 && (
                            <span className="text-emerald-300">Drop or click glowing RC ({selectedCallCircles.join(', ')})!</span>
                          )}
                        </div>
                      )}

                      <div className="flex gap-2.5 overflow-x-auto pb-1.5 min-h-[200px] items-center">
                        {me.zoneCards.hand.length === 0 ? (
                          <div className="w-full text-center text-xs text-slate-500 py-6 border border-dashed border-slate-800 rounded-lg">
                            {isSpectator ? 'Hands hidden in Spectator Mode.' : 'Hand is empty.'}
                          </div>
                        ) : (
                          me.zoneCards.hand.map((hc) => {
                            const isPlayable = !isSpectator && legal.some((a) => 'cardUid' in a && a.cardUid === hc.uid);
                            return (
                              <DraggableCardWrap
                                key={hc.uid}
                                id={`hand:${hc.uid}`}
                                disabled={isSpectator}
                                data={{
                                  kind: 'hand',
                                  uid: hc.uid,
                                  def: hc.defId ? defs[hc.defId] : undefined,
                                  instance: hc,
                                }}
                              >
                                <CardTile
                                  instance={hc}
                                  def={hc.defId ? defs[hc.defId] : undefined}
                                  size="hand"
                                  selected={selectedHandUid === hc.uid}
                                  highlighted={isPlayable}
                                  animSpeed={animSpeed}
                                  onHover={() => inspectCard(hc)}
                                  onClick={() => {
                                    inspectCard(hc);
                                    if (isPlayable) setSelectedHandUid(selectedHandUid === hc.uid ? null : hc.uid);
                                  }}
                                />
                              </DraggableCardWrap>
                            );
                          })
                        )}
                      </div>
                    </DroppableZoneWrap>

                    {/* BOTTOM-RIGHT CLICKABLE & DROPPABLE SOUL STACK */}
                    <DroppableZoneWrap
                      id="drop:my:SOUL"
                      className={`shrink-0 rounded-xl transition ${
                        activeDrag?.kind === 'deck' && legalDropTargetIds.has('drop:my:SOUL')
                          ? 'ring-4 ring-indigo-400 scale-105'
                          : ''
                      }`}
                    >
                      <button
                        type="button"
                        data-zone-anchor={`${myPid}:soul`}
                        onClick={() => {
                          if (isMyChooseSB) setSoulModalMinimized(false);
                          else setZoneDrawer({ player: myPid, zone: 'soul' });
                        }}
                        className={`relative w-28 h-32 shrink-0 rounded-xl border-2 bg-gradient-to-b from-indigo-950/90 to-slate-950 p-2 flex flex-col items-center justify-center gap-1 shadow-lg transition overflow-hidden ${
                          isMyChooseSB
                            ? 'border-amber-400 ring-4 ring-fuchsia-400/90 animate-pulse shadow-fuchsia-500/40'
                            : 'border-indigo-400/60 hover:border-indigo-300 shadow-indigo-950/50'
                        }`}
                        title="Click to view all cards in Soul in order (Bottom -> Top)"
                      >
                        {(me.zoneCounts.soul ?? 0) > 0 && (
                          <img
                            src="/card-back.webp"
                            alt="Soul stack"
                            className="absolute inset-0 w-full h-full object-cover opacity-20"
                          />
                        )}
                        <Layers className="relative z-10 w-6 h-6 text-indigo-300" />
                        <div className="relative z-10 text-xs font-black text-white">SOUL</div>
                        <div className="relative z-10 px-2 py-0.5 rounded-full bg-indigo-500/35 border border-indigo-400/50 text-indigo-100 text-[11px] font-black">
                          {me.zoneCounts.soul} card(s)
                        </div>
                        <div className="relative z-10 text-[9px] text-indigo-200 font-bold">
                          {isMyChooseSB ? 'SELECT SB!' : 'Click order'}
                        </div>
                      </button>
                    </DroppableZoneWrap>
                  </div>
                </div>
              </div>
            </main>

            {/* Right Column: Large Full-Card Hover Inspector + Readiness + Event Log + Chat */}
            <aside className="xl:col-span-3 border-l border-slate-800 bg-slate-900/70 p-3 flex flex-col gap-3 overflow-y-auto max-h-[calc(100vh-52px)]">
              <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-slate-400">Large Card Preview</span>
                  {liveHoveredCard?.def && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        liveHoveredCard.def.status === 'verified' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {liveHoveredCard.def.status === 'verified' ? <CheckCircle2 className="w-3 h-3" /> : <Wrench className="w-3 h-3" />}
                      {liveHoveredCard.def.status}
                    </span>
                  )}
                </div>
                {liveHoveredCard?.def ? (
                  <div className="space-y-2">
                    <div className="flex justify-center">
                      <CardTile instance={liveHoveredCard.instance} def={liveHoveredCard.def} size="full" disableHoverPopup animSpeed="instant" />
                    </div>
                    <PowerBreakdownList
                      totalPower={liveHoveredCard.instance?.computedPower ?? liveHoveredCard.def.power}
                      powerBreakdown={liveHoveredCard.instance?.powerBreakdown}
                      statNotes={liveHoveredCard.instance?.statNotes}
                    />
                    {hoveredReadiness.length > 0 && (
                      <div className="space-y-1">
                        {hoveredReadiness.map((hr) => (
                          <div
                            key={hr.abilityId}
                            className={`p-2 rounded-lg border text-[11px] ${
                              hr.ready
                                ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                                : 'bg-amber-950/25 border-amber-500/40 text-amber-100'
                            }`}
                          >
                            <div className="font-bold uppercase">{hr.type}: {hr.ready ? 'Ready ✅' : 'Blocked ⚠️'}</div>
                            {hr.blockers.map((b, i) => (
                              <div key={i} className="text-[10px] opacity-90">• {b}</div>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Hover or click any card to preview the full card, badge, and live skill requirements.</p>
                )}
              </div>

              {manualPanelOpen && (
                <div className="bg-amber-950/30 border border-amber-500/40 rounded-xl p-3 space-y-2 text-xs">
                  <div className="font-bold text-amber-300 flex items-center gap-1.5">
                    <Wrench className="w-4 h-4" /> Manual Override Panel (Logged)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button type="button" onClick={() => submitManualOverride({ kind: 'DRAW', player: myPid, amount: 1 })} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">+1 Draw</button>
                    <button type="button" onClick={() => submitManualOverride({ kind: 'SOUL_CHARGE', player: myPid, amount: 1 })} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">+1 Soul</button>
                    <button type="button" onClick={() => submitManualOverride({ kind: 'COUNTER_CHARGE', player: myPid, amount: 1 })} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">+1 CC</button>
                    <button type="button" onClick={() => submitManualOverride({ kind: 'HEAL', player: myPid, amount: 1 })} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">Heal 1</button>
                    <button type="button" onClick={() => submitManualOverride({ kind: 'DAMAGE_TOP', player: myPid, amount: 1 })} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">+1 DMG</button>
                    <button type="button" onClick={() => submitManualOverride({ kind: 'CREATE_TOKEN', player: myPid, tokenName: 'Plant', circleId: 'RC_LF' })} className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">+Plant</button>
                  </div>
                  {manualDeltaCardUid && (
                    <div className="pt-2 border-t border-amber-500/20 space-y-1.5">
                      <div className="text-[11px] text-amber-200 truncate">UID: {manualDeltaCardUid}</div>
                      <div className="flex gap-1">
                        <button type="button" onClick={() => submitManualOverride({ kind: 'POWER_DELTA', player: myPid, cardUid: manualDeltaCardUid, delta: 5000 })} className="flex-1 py-1 rounded bg-emerald-900/60">+5k PWR</button>
                        <button type="button" onClick={() => submitManualOverride({ kind: 'CRIT_DELTA', player: myPid, cardUid: manualDeltaCardUid, delta: 1 })} className="flex-1 py-1 rounded bg-rose-900/60">+1 Crit</button>
                      </div>
                      <div className="flex gap-1">
                        <select value={manualMoveZone} onChange={(e) => setManualMoveZone(e.target.value as ZoneName)} className="flex-1 bg-slate-950 border border-slate-700 rounded px-1.5 py-1">
                          <option value="drop">Drop</option>
                          <option value="hand">Hand</option>
                          <option value="soul">Soul</option>
                          <option value="bind">Bind</option>
                          <option value="damage">Damage</option>
                        </select>
                        <button type="button" onClick={() => submitManualOverride({ kind: 'MOVE_CARD', player: myPid, cardUid: manualDeltaCardUid, toZone: manualMoveZone })} className="px-2 py-1 rounded bg-amber-600 text-slate-950 font-bold">Move</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Event Log */}
              <div className="flex-1 bg-slate-950/80 border border-slate-800 rounded-xl p-3 flex flex-col gap-2 min-h-40">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5" /> Live Feed ({view.events.length})
                  </span>
                  <span className="text-[10px] text-slate-500">Manual: {view.manualEditsCount}</span>
                </div>
                <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 max-h-56">
                  {[...view.events].reverse().slice(0, 40).map((ev) => (
                    <div key={ev.seq} className="p-2 rounded bg-slate-900/90 border border-slate-800 text-[11px] space-y-1">
                      <div className="text-slate-200 leading-snug">
                        <span className="font-mono text-cyan-400 mr-1">#{ev.seq}</span>
                        {ev.summary}
                      </div>
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => setWhyEvent(ev)} className="text-[10px] text-cyan-300 hover:underline inline-flex items-center gap-0.5">
                          <HelpCircle className="w-3 h-3" /> Why?
                        </button>
                        <button type="button" onClick={() => { setBugModalEvent(ev); setBugNotes(''); setBugSentMsg(''); }} className="text-[10px] text-amber-400 hover:underline inline-flex items-center gap-0.5">
                          <AlertCircle className="w-3 h-3" /> Report
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Chat */}
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
                <div className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1">
                  <MessageSquare className="w-3.5 h-3.5" /> Table Chat
                </div>
                <div className="flex gap-1">
                  {['Stand Up!', 'No Guard!', 'Good Game!'].map((em) => (
                    <button key={em} type="button" onClick={() => sendChat(em, em)} className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-cyan-200">
                      {em}
                    </button>
                  ))}
                </div>
                <div className="max-h-20 overflow-y-auto space-y-1">
                  {chats.map((c, idx) => (
                    <div key={idx} className="text-[11px]">
                      <strong className="text-cyan-300">{c.sender}:</strong> {c.message}
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatText.trim()) return;
                    sendChat(chatText.trim());
                    setChatText('');
                  }}
                  className="flex gap-1"
                >
                  <input value={chatText} onChange={(e) => setChatText(e.target.value)} placeholder="Say something..." className="flex-1 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-xs" />
                  <button type="submit" className="px-2.5 py-1 rounded bg-cyan-600 text-white font-bold">Send</button>
                </form>
              </div>
            </aside>
          </div>

          {/* DragOverlay showing full card in hand or card-back when dragging from Deck */}
          <DragOverlay dropAnimation={animSpeed === 'instant' ? null : undefined}>
            {activeDrag ? (
              <div className="pointer-events-none rotate-3 scale-105 opacity-95">
                {activeDrag.kind === 'deck' ? (
                  <div className="w-24 h-34 rounded-xl border-2 border-amber-300 overflow-hidden shadow-2xl shadow-cyan-500/40 bg-slate-950">
                    <img src="/card-back.webp" alt="Deck card" className="w-full h-full object-cover" />
                  </div>
                ) : (
                  <CardTile instance={activeDrag.instance} def={activeDrag.def} size="hand" disableHoverPopup animSpeed="instant" />
                )}
              </div>
            ) : null}
          </DragOverlay>

          {/* Interactive Decision Modal (Full cards for lookTopDeck, Soul-Blast, Mulligan, Targets, Confirmations!) */}
          {pending &&
            pending.player === myPid &&
            !isSpectator &&
            view.winner === null &&
            !isMyClickDeck &&
            !isMyDamageSelect &&
            !(isMyChooseSB && soulModalMinimized) && (
            <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                className="max-w-4xl w-full bg-slate-900 border border-cyan-500/50 rounded-2xl p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
              >
                {renderBattleTotalsStrip()}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono text-cyan-300 uppercase">
                      {isMyChooseSB
                        ? 'Soul-Blast Selection (Bottom → Top)'
                        : pending.kind === 'chooseRideDeckReturn'
                          ? 'Return Ride Deck Cards (Face Up)'
                          : pending.kind === 'chooseCostOption'
                            ? 'Choose Cost Option'
                          : pending.kind === 'chooseEffectOption'
                            ? 'Choose Effect Option'
                            : pending.kind === 'chooseLookSplitPick'
                              ? 'Keep 1 Revealed Card in Hand'
                              : pending.kind === 'chooseCounterCharge'
                                ? 'Counter-Charge Selection'
                                : 'Decision Required'}{' '}
                      {pending.ruleId ? `• CR ${pending.ruleId}` : ''}
                    </div>
                    <h3 className="text-lg font-bold text-white mt-0.5">{pending.title}</h3>
                    {pending.sourceCardName && (
                      <p className="text-xs text-slate-400">Source Card: {pending.sourceCardName}</p>
                    )}
                    {renderAutoQueueBanner(pending.autoQueueInfo)}
                    {renderStepTracker(pending.stepInfo)}
                    {pending.kind === 'chooseStandbyAuto' && (
                      <div className="mt-2 px-3 py-1.5 rounded-lg bg-emerald-950/50 border border-emerald-500/40 text-xs text-emerald-200">
                        {pending.options.length === 1 ? (
                          <span>
                            <strong>CR 11.9.4.1 (Final Stacked AUTO):</strong> Waiting for your input before triggering this remaining ability. Click below to trigger and resolve it!
                          </span>
                        ) : (
                          <span>
                            <strong>CR 11.6.1.2 / 11.9.4.1:</strong> All listed abilities triggered and <strong>ALL of them will resolve</strong>! Pick which one resolves <strong>{pending.autoQueueInfo?.isNextInStack ? 'NEXT' : 'FIRST'}</strong> — the rest stay queued and wait for your input right after.
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {isMyChooseSB && (
                    <button
                      type="button"
                      onClick={() => setSoulModalMinimized(true)}
                      className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-bold shrink-0"
                    >
                      Peek Board
                    </button>
                  )}
                </div>

                {pending.kind === 'chooseSoulBlast' ? (
                  <>
                    <div className="flex flex-wrap justify-center gap-3 p-3 bg-slate-950/85 rounded-xl border border-indigo-500/40 max-h-[58vh] overflow-y-auto">
                      {pending.options.map((opt, idx) => {
                        const cv = opt.cardUid ? decisionCardViews[opt.cardUid] : undefined;
                        const def = cv?.defId ? defs[cv.defId] : undefined;
                        const checked = multiSelectIds.includes(opt.id);
                        return (
                          <div key={opt.id} className="flex flex-col items-center gap-1">
                            <span className="text-[10px] font-mono font-bold text-indigo-300">
                              #{idx + 1} {idx === 0 ? '(Bottom)' : idx === pending.options.length - 1 ? '(Top)' : ''}
                            </span>
                            <CardTile
                              instance={cv}
                              def={def}
                              size="full"
                              forceFaceUp
                              disableHoverPopup
                              selected={checked}
                              highlighted={!checked}
                              badgeText={checked ? 'SOUL-BLAST ✓' : 'SELECT'}
                              badgeTone={checked ? 'rose' : 'cyan'}
                              animSpeed={animSpeed}
                              onHover={() => cv && inspectCard(cv)}
                              onClick={() =>
                                setMultiSelectIds((prev) =>
                                  prev.includes(opt.id)
                                    ? prev.filter((x) => x !== opt.id)
                                    : prev.length < pending.maxChoices
                                      ? [...prev, opt.id]
                                      : [...prev.slice(1), opt.id],
                                )
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-indigo-200 font-semibold">
                        Selected {multiSelectIds.length} / {pending.minChoices} card(s) to send to Drop Zone
                      </span>
                      <button
                        type="button"
                        disabled={multiSelectIds.length < pending.minChoices}
                        onClick={() => {
                          submitAction({
                            type: 'RESOLVE_DECISION',
                            player: myPid,
                            decisionId: pending.id,
                            selectedOptionIds: multiSelectIds,
                          });
                          setMultiSelectIds([]);
                        }}
                        className="px-4 py-2 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-40 text-white text-xs font-black"
                      >
                        Confirm Soul-Blast ({multiSelectIds.length}/{pending.minChoices})
                      </button>
                    </div>
                  </>
                ) : pending.kind === 'lookTopDeck' && pending.revealedCards ? (
                  <>
                    <div className="flex flex-wrap justify-center gap-3 p-3 bg-slate-950/80 rounded-xl border border-slate-800">
                      {pending.revealedCards.map((rc) => {
                        const cv = decisionCardViews[rc.cardUid];
                        const def = cv?.defId ? defs[cv.defId] : undefined;
                        const checked = multiSelectIds.includes(rc.cardUid);
                        return (
                          <div key={rc.cardUid} className="flex flex-col items-center gap-1.5">
                            <CardTile
                              instance={cv}
                              def={def}
                              size="full"
                              forceFaceUp
                              disableHoverPopup
                              selected={checked}
                              highlighted={rc.matchesFilter && !checked}
                              dimmed={!rc.matchesFilter}
                              animSpeed={animSpeed}
                              badgeText={rc.matchesFilter ? (checked ? 'SELECTED' : 'MATCH') : 'NO MATCH'}
                              badgeTone={rc.matchesFilter ? 'emerald' : 'rose'}
                              onHover={() => cv && inspectCard(cv)}
                              onClick={() => {
                                if (!rc.matchesFilter || pending.maxChoices === 0) return;
                                setMultiSelectIds((prev) =>
                                  prev.includes(rc.cardUid)
                                    ? prev.filter((x) => x !== rc.cardUid)
                                    : prev.length < pending.maxChoices
                                      ? [...prev, rc.cardUid]
                                      : [rc.cardUid],
                                );
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-300">
                        {pending.maxChoices === 0
                          ? 'No matching cards found in the revealed top cards.'
                          : `Selected ${multiSelectIds.length} / up to ${pending.maxChoices} matching card(s).`}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            submitAction({ type: 'RESOLVE_DECISION', player: myPid, decisionId: pending.id, selectedOptionIds: [] });
                            setMultiSelectIds([]);
                          }}
                          className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold"
                        >
                          Skip / Return Cards to Deck
                        </button>
                        {pending.maxChoices > 0 && (
                          <button
                            type="button"
                            disabled={multiSelectIds.length === 0}
                            onClick={() => {
                              submitAction({ type: 'RESOLVE_DECISION', player: myPid, decisionId: pending.id, selectedOptionIds: multiSelectIds });
                              setMultiSelectIds([]);
                            }}
                            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black"
                          >
                            Take Selected Card(s)
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                ) : pending.kind === 'chooseStandbyAuto' ? (
                  <div className="space-y-3">
                    <div className="flex flex-col gap-2.5 max-h-[60vh] overflow-y-auto pr-1">
                      {pending.options.map((opt, idx) => {
                        const cv = opt.cardUid ? decisionCardViews[opt.cardUid] : undefined;
                        const def = cv?.defId ? defs[cv.defId] : undefined;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => cv && inspectCard(cv)}
                            onClick={() => submitAction({ type: 'RESOLVE_DECISION', player: myPid, decisionId: pending.id, selectedOptionIds: [opt.id] })}
                            className="p-3.5 text-left rounded-xl bg-slate-950 hover:bg-emerald-950/40 border border-slate-700 hover:border-emerald-400 transition flex items-start gap-3.5 group"
                          >
                            {def && (
                              <div className="shrink-0">
                                <CardTile instance={cv} def={def} size="compact" forceFaceUp disableHoverPopup animSpeed="instant" />
                              </div>
                            )}
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-black text-sm text-white">
                                  <span className="text-emerald-400 mr-1.5">#{idx + 1}</span>
                                  {opt.label}
                                </div>
                                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 group-hover:bg-emerald-500 text-emerald-200 group-hover:text-slate-950 border border-emerald-400/50 text-[10px] font-black transition shrink-0">
                                  {pending.options.length === 1
                                    ? 'Trigger & Resolve →'
                                    : pending.autoQueueInfo?.isNextInStack
                                      ? 'Resolve Next →'
                                      : 'Resolve First →'}
                                </span>
                              </div>
                              {opt.description && (
                                <div className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap bg-slate-900/90 border border-slate-800 rounded-lg px-2.5 py-2">
                                  {opt.description}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : pending.kind === 'confirmOptionalAbility' ? (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 p-3.5 rounded-xl bg-slate-950/90 border border-cyan-500/30">
                      {pending.sourceCardUid && decisionCardViews[pending.sourceCardUid]?.defId && (
                        <div className="shrink-0">
                          <CardTile
                            instance={decisionCardViews[pending.sourceCardUid]}
                            def={defs[decisionCardViews[pending.sourceCardUid]!.defId!]}
                            size="full"
                            forceFaceUp
                            disableHoverPopup
                            animSpeed="instant"
                          />
                        </div>
                      )}
                      <div className="flex-1 min-w-0 space-y-2.5">
                        <div className="text-[11px] font-black uppercase tracking-wide text-cyan-300">
                          Triggered Ability Details
                        </div>
                        {pending.options[0]?.description && (
                          <div className="text-xs sm:text-sm text-slate-100 leading-relaxed whitespace-pre-wrap bg-slate-900 border border-cyan-500/40 rounded-xl p-3">
                            {pending.options[0].description}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2.5 pt-1">
                          {pending.options.map((opt) => {
                            const isYes = opt.id === 'yes';
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => submitAction({ type: 'RESOLVE_DECISION', player: myPid, decisionId: pending.id, selectedOptionIds: [opt.id] })}
                                className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-black transition shadow ${
                                  isYes
                                    ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : pending.kind === 'chooseCircle' ? (
                  (() => {
                    const optById = new Map(pending.options.map((o) => [o.id, o]));
                    const targetPlayer = view.players[pending.player];
                    const standardGrid: Array<Array<{ id: string; label: string; isVc?: boolean }>> = [
                      [
                        { id: 'RC_LF', label: 'Front-Left (RC)' },
                        { id: 'VC', label: 'Vanguard (VC)', isVc: true },
                        { id: 'RC_RF', label: 'Front-Right (RC)' },
                      ],
                      [
                        { id: 'RC_LB', label: 'Back-Left (RC)' },
                        { id: 'RC_CB', label: 'Back-Center (RC)' },
                        { id: 'RC_RB', label: 'Back-Right (RC)' },
                      ],
                    ];
                    const extraCircles = pending.options.filter(
                      (o) => !['RC_LF', 'RC_RF', 'RC_LB', 'RC_CB', 'RC_RB'].includes(o.id),
                    );
                    const callingCv = pending.sourceCardUid ? decisionCardViews[pending.sourceCardUid] : undefined;
                    const callingDef = callingCv?.defId ? defs[callingCv.defId] : undefined;
                    return (
                      <div className="flex flex-col md:flex-row items-center md:items-start gap-5 p-3 rounded-xl bg-slate-950/85 border border-cyan-500/35">
                        {callingDef && (
                          <div className="flex flex-col items-center gap-1.5 shrink-0">
                            <span className="text-[10px] font-black uppercase text-cyan-300">Calling Unit</span>
                            <CardTile
                              instance={callingCv}
                              def={callingDef}
                              size="full"
                              forceFaceUp
                              disableHoverPopup
                              animSpeed="instant"
                            />
                          </div>
                        )}
                        <div className="flex-1 w-full space-y-3">
                          <div className="text-xs text-slate-300">
                            Click any glowing Rear-Guard Circle below to place this unit. Occupied circles will overwrite and retire the existing rear-guard (CR 7.9.4).
                          </div>
                          <div className="space-y-2.5">
                            {standardGrid.map((row, rIdx) => (
                              <div key={rIdx} className="grid grid-cols-3 gap-2.5">
                                {row.map((cell) => {
                                  if (cell.isVc) {
                                    const vcTop = targetPlayer.circles['VC']?.cards.find((c) => !c.isHeart);
                                    const vcDef = vcTop?.defId ? defs[vcTop.defId] : undefined;
                                    return (
                                      <div
                                        key={cell.id}
                                        className="rounded-xl border border-slate-700/80 bg-slate-900/60 p-2.5 flex flex-col items-center justify-center min-h-24 opacity-70"
                                      >
                                        <span className="text-[10px] font-black uppercase text-amber-300">VC (Locked)</span>
                                        <span className="text-[11px] text-slate-300 text-center truncate max-w-full mt-1">
                                          {vcDef?.name ?? 'Vanguard'}
                                        </span>
                                      </div>
                                    );
                                  }
                                  const opt = optById.get(cell.id);
                                  const circleData = targetPlayer.circles[cell.id];
                                  const existingCard = circleData?.cards.find((c) => !c.isOriginalDress);
                                  const existingDef = existingCard?.defId ? defs[existingCard.defId] : undefined;
                                  return (
                                    <button
                                      key={cell.id}
                                      type="button"
                                      disabled={!opt}
                                      onClick={() =>
                                        opt &&
                                        submitAction({
                                          type: 'RESOLVE_DECISION',
                                          player: myPid,
                                          decisionId: pending.id,
                                          selectedOptionIds: [opt.id],
                                        })
                                      }
                                      className={`rounded-xl border-2 p-2.5 flex flex-col items-center justify-center gap-1 min-h-24 transition text-center ${
                                        opt
                                          ? existingDef
                                            ? 'border-amber-400/80 bg-amber-950/35 hover:bg-amber-900/50 cursor-pointer ring-1 ring-amber-400/40'
                                            : 'border-cyan-400 bg-cyan-950/40 hover:bg-cyan-900/60 cursor-pointer ring-2 ring-cyan-400/40'
                                          : 'border-slate-800 bg-slate-950/40 opacity-35 cursor-not-allowed'
                                      }`}
                                    >
                                      <span className="text-[10px] font-black uppercase text-cyan-200">{cell.label}</span>
                                      {existingDef ? (
                                        <>
                                          <span className="text-[11px] font-bold text-white truncate max-w-full">{existingDef.name}</span>
                                          <span className="px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/60 text-amber-200 text-[9px] font-black">
                                            Overwrites unit
                                          </span>
                                        </>
                                      ) : (
                                        <span className="text-[11px] font-bold text-emerald-300">
                                          {opt ? 'Empty — Place Here' : 'Unavailable'}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            ))}
                            {extraCircles.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {extraCircles.map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() =>
                                      submitAction({
                                        type: 'RESOLVE_DECISION',
                                        player: myPid,
                                        decisionId: pending.id,
                                        selectedOptionIds: [opt.id],
                                      })
                                    }
                                    className="px-3 py-2 rounded-xl border-2 border-cyan-400 bg-cyan-950/40 hover:bg-cyan-900/60 text-xs font-bold text-white"
                                  >
                                    {opt.label}
                                    {opt.description ? ` — ${opt.description}` : ''}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()
                ) : pending.minChoices === 1 && pending.maxChoices === 1 ? (
                  <div className="space-y-3">
                    {pending.kind === 'chooseDominateTarget' && (
                      <div className="px-3 py-1.5 rounded-lg bg-fuchsia-950/55 border border-fuchsia-400/50 text-xs text-fuchsia-200">
                        <strong>Dominate Attack (CR 7.36.1.1):</strong> Choose ANY of your opponent&apos;s valid units to attack (including <strong>Front Row or Back Row</strong> rear-guards when attacking &quot;other unit&quot; / &quot;rear-guard&quot;!).
                      </div>
                    )}
                    {pending.kind === 'chooseCostOption' && (
                      <div className="px-3 py-1.5 rounded-lg bg-amber-950/55 border border-amber-400/50 text-xs text-amber-200">
                        <strong>Alternative Cost (CR 11.7):</strong> Choose which cost option you want to pay to activate this ability.
                      </div>
                    )}
                    {pending.kind === 'chooseEffectOption' && (
                      <div className="px-3 py-1.5 rounded-lg bg-indigo-950/55 border border-indigo-400/50 text-xs text-indigo-200">
                        <strong>Choose One Effect (CR 11.3):</strong> Select one of the branches below to perform.
                      </div>
                    )}
                    {pending.sourceCardUid && decisionCardViews[pending.sourceCardUid]?.defId && (
                      <div className="flex justify-center">
                        <CardTile
                          instance={decisionCardViews[pending.sourceCardUid]}
                          def={defs[decisionCardViews[pending.sourceCardUid]!.defId!]}
                          size="full"
                          forceFaceUp
                          disableHoverPopup
                          animSpeed="instant"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto">
                      {pending.options.map((opt) => {
                        const cv = opt.cardUid ? decisionCardViews[opt.cardUid] : undefined;
                        const def = cv?.defId ? defs[cv.defId] : undefined;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => cv && inspectCard(cv)}
                            onClick={() => submitAction({ type: 'RESOLVE_DECISION', player: myPid, decisionId: pending.id, selectedOptionIds: [opt.id] })}
                            className="p-3 text-left rounded-xl bg-slate-950 hover:bg-cyan-950/50 border border-slate-700 hover:border-cyan-400 transition flex items-center gap-3"
                          >
                            {def && <CardTile instance={cv} def={def} size="compact" forceFaceUp disableHoverPopup animSpeed="instant" />}
                            <div className="min-w-0 flex-1">
                              <div className="font-bold text-sm text-white">{opt.label}</div>
                              {opt.description && <div className="text-xs text-slate-300 mt-1 whitespace-pre-wrap">{opt.description}</div>}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap justify-center gap-3 max-h-[56vh] overflow-y-auto p-1">
                      {pending.options.map((opt) => {
                        const checked = multiSelectIds.includes(opt.id);
                        const cv = opt.cardUid ? decisionCardViews[opt.cardUid] : undefined;
                        const def = cv?.defId ? defs[cv.defId] : undefined;
                        const toggleOption = () =>
                          setMultiSelectIds((prev) =>
                            prev.includes(opt.id)
                              ? prev.filter((x) => x !== opt.id)
                              : pending.maxChoices === 1
                                ? [opt.id]
                                : prev.length < pending.maxChoices
                                  ? [...prev, opt.id]
                                  : prev,
                          );
                        if (def) {
                          return (
                            <div key={opt.id} className="flex flex-col items-center gap-1.5 max-w-44">
                              <CardTile
                                instance={cv}
                                def={def}
                                size="full"
                                forceFaceUp
                                disableHoverPopup
                                selected={checked}
                                highlighted={checked}
                                badgeText={checked ? 'SELECTED ✓' : undefined}
                                badgeTone="cyan"
                                animSpeed={animSpeed}
                                onHover={() => cv && inspectCard(cv)}
                                onClick={toggleOption}
                              />
                              <div className="w-full text-center px-1.5 py-1 rounded-lg bg-slate-950/90 border border-slate-800 text-[10px]">
                                <div className="font-bold text-cyan-200 truncate" title={opt.label}>
                                  {opt.label}
                                </div>
                                {opt.description && (
                                  <div className="text-slate-400 truncate" title={opt.description}>
                                    {opt.description}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        }
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={toggleOption}
                            className={`p-2.5 rounded-xl border text-xs text-left ${checked ? 'bg-cyan-950/60 border-cyan-400 text-white' : 'bg-slate-950 border-slate-800 text-slate-300'}`}
                          >
                            <div className="flex items-center gap-1.5 font-bold">
                              {opt.label} {checked && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                            </div>
                            {opt.description && <div className="text-[11px] text-slate-400 mt-1">{opt.description}</div>}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800">
                      <span className="text-xs text-slate-400">
                        Selected {multiSelectIds.length} (min {pending.minChoices}, max {pending.maxChoices})
                      </span>
                      <div className="flex items-center gap-2">
                        {pending.minChoices === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              submitAction({ type: 'RESOLVE_DECISION', player: myPid, decisionId: pending.id, selectedOptionIds: [] });
                              setMultiSelectIds([]);
                            }}
                            className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold"
                          >
                            Skip (Choose 0)
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={multiSelectIds.length < pending.minChoices || (pending.minChoices === 0 && multiSelectIds.length === 0)}
                          onClick={() => {
                            submitAction({ type: 'RESOLVE_DECISION', player: myPid, decisionId: pending.id, selectedOptionIds: multiSelectIds });
                            setMultiSelectIds([]);
                          }}
                          className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black"
                        >
                          Confirm Selection ({multiSelectIds.length})
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </motion.div>
            </div>
          )}

          {/* Capabilities & Live Tracker Modal */}
          {capabilitiesOpen && (
            <CapabilitiesModal
              playerName={me.name}
              tracker={me.tracker}
              readiness={readiness}
              onClose={() => setCapabilitiesOpen(false)}
            />
          )}

          {/* Boost Choice Modal (choose whether to boost with back-row unit or attack unboosted!) */}
          {boostPrompt && !isSpectator && (() => {
            const atkCard = findMyCardByUid(boostPrompt.plain.attackerUid);
            const atkDef = atkCard?.defId ? defs[atkCard.defId] : undefined;
            const bstUid = boostPrompt.boosted.boosterUid ?? '';
            const bstCard = findMyCardByUid(bstUid);
            const bstDef = bstCard?.defId ? defs[bstCard.defId] : undefined;
            const tgtCard = Object.values(opp.circles).flatMap((c) => c.cards).find((c) => c.uid === boostPrompt.plain.targetUid);
            const tgtDef = tgtCard?.defId ? defs[tgtCard.defId] : undefined;
            const atkPwr = atkCard?.computedPower ?? atkDef?.power ?? 0;
            const bstPwr = bstCard?.computedPower ?? bstDef?.power ?? 0;
            return (
              <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                <div className="max-w-lg w-full bg-slate-900 border border-emerald-500/60 rounded-2xl p-5 space-y-4 shadow-2xl">
                  <div className="flex items-center justify-between">
                    <h3 className="font-black text-white text-sm flex items-center gap-2">
                      <Sword className="w-4 h-4 text-rose-400" />
                      Boost Attack with {bstDef?.name ?? 'Back Row'}?
                    </h3>
                    <button type="button" onClick={() => setBoostPrompt(null)}>
                      <X className="w-5 h-5 text-slate-400 hover:text-white" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-300">
                    <strong>{atkDef?.name ?? 'Attacker'}</strong> ({atkPwr.toLocaleString()}) → <strong>{tgtDef?.name ?? 'Target'}</strong>.
                    Choose whether to rest <strong>{bstDef?.name ?? 'Booster'}</strong> (+{bstPwr.toLocaleString()}) to boost this attack:
                  </p>
                  <div className="flex items-center justify-center gap-4">
                    {atkDef && (
                      <CardTile instance={atkCard} def={atkDef} size="board" disableHoverPopup animSpeed="instant" badgeText="ATK" badgeTone="rose" />
                    )}
                    <span className="text-emerald-300 font-black text-lg">+</span>
                    {bstDef && (
                      <CardTile instance={bstCard} def={bstDef} size="board" disableHoverPopup animSpeed="instant" badgeText={`+${Math.round(bstPwr / 1000)}k`} badgeTone="emerald" />
                    )}
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setBoostPrompt(null)}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        submitAction(boostPrompt.plain);
                        setBoostPrompt(null);
                      }}
                      className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold border border-slate-500/60"
                    >
                      Attack without Boost ({atkPwr.toLocaleString()})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        submitAction(boostPrompt.boosted);
                        setBoostPrompt(null);
                      }}
                      className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black shadow"
                    >
                      Boost! ({(atkPwr + bstPwr).toLocaleString()})
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Ride Deck Discard Picker Modal */}
          {rideDeckTargetUid && !isSpectator && (() => {
            const rideCard = me.zoneCards.rideDeck.find((c) => c.uid === rideDeckTargetUid);
            const rideDef = rideCard?.defId ? defs[rideCard.defId] : undefined;
            const rideActs = legal.filter(
              (a): a is Extract<GameAction, { type: 'RIDE' }> =>
                a.type === 'RIDE' && a.fromZone === 'rideDeck' && a.cardUid === rideDeckTargetUid,
            );
            return (
              <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                <div className="max-w-4xl w-full bg-slate-900 border border-sky-400/70 rounded-2xl p-5 space-y-4 max-h-[88vh] flex flex-col">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-black text-sky-200 text-sm">
                        Ride from Ride Deck: {rideDef?.name ?? 'Unit'} — Choose 1 card from Hand to Discard (CR 6.3.3.2.2)
                      </h3>
                      <p className="text-[11px] text-slate-300">Click the card in your hand you want to discard to complete the ride.</p>
                    </div>
                    <button type="button" onClick={() => setRideDeckTargetUid(null)}>
                      <X className="w-5 h-5 text-slate-400 hover:text-white" />
                    </button>
                  </div>
                  <div className="flex flex-wrap justify-center gap-3 overflow-y-auto p-1">
                    {rideActs.map((act) => {
                      const hc = me.zoneCards.hand.find((c) => c.uid === act.discardUid);
                      const hd = hc?.defId ? defs[hc.defId] : undefined;
                      if (!hc || !hd) return null;
                      return (
                        <div key={act.discardUid} className="flex flex-col items-center gap-1.5">
                          <CardTile
                            instance={hc}
                            def={hd}
                            size="full"
                            forceFaceUp
                            disableHoverPopup
                            animSpeed={animSpeed}
                            onClick={() => {
                              submitAction(act);
                              setRideDeckTargetUid(null);
                              setZoneDrawer(null);
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              submitAction(act);
                              setRideDeckTargetUid(null);
                              setZoneDrawer(null);
                            }}
                            className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-black"
                          >
                            Discard & Ride
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Stride Cost Discard Picker Modal */}
          {strideTargetGCardUid && !isSpectator && (() => {
            const gCard = me.zoneCards.gZone.find((c) => c.uid === strideTargetGCardUid);
            const gDef = gCard?.defId ? defs[gCard.defId] : undefined;
            const legalForG = legal.filter(
              (a): a is Extract<GameAction, { type: 'STRIDE' }> =>
                a.type === 'STRIDE' && a.gCardUid === strideTargetGCardUid,
            );
            const discardActs = legalForG.filter((a) => !a.replaceWithCardUid);
            const replacementActs = legalForG.filter((a) => Boolean(a.replaceWithCardUid));
            const eligibleHandUids = new Set(discardActs.flatMap((a) => a.discardUids));
            const maxDiscardLen = discardActs.reduce((m, a) => Math.max(m, a.discardUids.length), 1);
            const reqFilter = gDef?.strideSkill?.requiredDiscardFilter;
            const reqCount = gDef?.strideSkill?.requiredDiscardCount ?? 1;
            const isSpecificCost = Boolean(reqFilter) || Boolean(gDef && /discard a grade \d+ card with/i.test(gDef.verbatimText));
            const selSet = new Set(strideDiscardIds);
            const matchingAct = discardActs.find(
              (a) => a.discardUids.length === selSet.size && a.discardUids.every((u) => selSet.has(u)),
            );
            return (
              <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                <div className="max-w-4xl w-full bg-slate-900 border border-amber-400/70 rounded-2xl p-5 space-y-4 max-h-[88vh] flex flex-col">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-black text-amber-300 text-sm">
                        {isSpecificCost && reqFilter
                          ? `Stride: ${gDef?.name ?? 'G-Unit'} — Discard ${reqCount} ${reqFilter.gradeExact !== undefined ? `Grade ${reqFilter.gradeExact} ` : ''}card${reqFilter.nameContains ? ` with "${reqFilter.nameContains}" in its card name` : ''} from Hand`
                          : `Stride: ${gDef?.name ?? 'G-Unit'} — Discard 1 or 2 cards from Hand totaling Grade 3+ (CR 10.1 / 18.6)`}
                      </h3>
                      <p className="text-[11px] text-slate-300">
                        {isSpecificCost
                          ? 'This G-Unit has a specific card-name/grade Stride cost — Stride fodder (e.g., Katarigitsune) cannot substitute unless it matches the required name & grade.'
                          : 'Cards with Stride fodder (e.g., Katarigitsune) count as Grade 3 on their own!'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStrideTargetGCardUid(null);
                        setStrideDiscardIds([]);
                      }}
                    >
                      <X className="w-5 h-5 text-slate-400 hover:text-white" />
                    </button>
                  </div>
                  {replacementActs.length > 0 && (
                    <div className="p-3 rounded-xl bg-fuchsia-950/50 border border-fuchsia-400/60 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-fuchsia-200">
                        <strong>Alternate Stride Cost Available:</strong> Remove this card from Hand/Drop and turn up to 1 damage card face up instead of discarding from hand!
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {replacementActs.map((ra) => {
                          const rc = findMyCardByUid(ra.replaceWithCardUid!);
                          const rName = rc?.defId ? defs[rc.defId]?.name : 'Replacement Card';
                          const zTag = rc?.zone === 'drop' ? 'Drop' : 'Hand';
                          return (
                            <button
                              key={ra.replaceWithCardUid}
                              type="button"
                              onClick={() => {
                                submitAction(ra);
                                setStrideTargetGCardUid(null);
                                setStrideDiscardIds([]);
                                setZoneDrawer(null);
                              }}
                              className="px-3.5 py-2 rounded-lg bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-xs font-black shadow"
                            >
                              Remove {rName} ({zTag}) &amp; CC up to 1
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap justify-center gap-3 overflow-y-auto p-1">
                    {me.zoneCards.hand.map((hc) => {
                      const hd = hc.defId ? defs[hc.defId] : undefined;
                      if (!hd) return null;
                      const isEligible = eligibleHandUids.has(hc.uid);
                      const isPicked = strideDiscardIds.includes(hc.uid);
                      const singleOk = legalForG.some((a) => a.discardUids.length === 1 && a.discardUids[0] === hc.uid);
                      const badge = isPicked
                        ? 'DISCARD ✓'
                        : !isEligible
                          ? 'NOT ELIGIBLE'
                          : singleOk && hd.grade < 3
                            ? 'STRIDE G3'
                            : isSpecificCost && singleOk
                              ? 'ELIGIBLE'
                              : undefined;
                      return (
                        <CardTile
                          key={hc.uid}
                          instance={hc}
                          def={hd}
                          size="full"
                          forceFaceUp
                          disableHoverPopup
                          selected={isPicked}
                          highlighted={isPicked || singleOk}
                          dimmed={!isEligible}
                          badgeText={badge}
                          badgeTone={isPicked ? 'amber' : !isEligible ? 'rose' : 'emerald'}
                          animSpeed={animSpeed}
                          onHover={() => inspectCard(hc)}
                          onClick={() => {
                            if (!isEligible) return;
                            setStrideDiscardIds((prev) =>
                              prev.includes(hc.uid)
                                ? prev.filter((x) => x !== hc.uid)
                                : maxDiscardLen === 1
                                  ? [hc.uid]
                                  : prev.length < maxDiscardLen
                                    ? [...prev, hc.uid]
                                    : [...prev.slice(1), hc.uid],
                            );
                          }}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-300">
                      Selected: {strideDiscardIds.length} card(s) — {matchingAct ? 'Valid Stride Cost!' : isSpecificCost ? 'Pick a highlighted card matching the required Stride cost.' : 'Pick 1 G3/Stride-fodder or 2 cards totaling G3+.'}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setStrideTargetGCardUid(null);
                          setStrideDiscardIds([]);
                        }}
                        className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!matchingAct}
                        onClick={() => {
                          if (!matchingAct) return;
                          submitAction(matchingAct);
                          setStrideTargetGCardUid(null);
                          setStrideDiscardIds([]);
                          setZoneDrawer(null);
                        }}
                        className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-black"
                      >
                        Confirm Stride
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Full-Card Ordered Zone Drawer Modal (Soul, Drop, G-Zone, Bind, Ride Deck!) */}
          {zoneDrawer && (
            <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="max-w-5xl w-full bg-slate-900 border border-indigo-500/50 rounded-2xl p-5 space-y-3 max-h-[88vh] flex flex-col">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-white uppercase text-sm flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-indigo-300" />
                      {view.players[zoneDrawer.player].name} — {zoneDrawer.zone} ({activeZoneCards.length} card(s))
                    </h3>
                    {zoneDrawer.zone === 'soul' && (
                      <p className="text-[11px] text-indigo-300">Shown in exact order: #1 (Bottom) → #{activeZoneCards.length} (Top / Most recent)</p>
                    )}
                    {zoneDrawer.zone === 'damage' && (
                      <p className="text-[11px] text-amber-300">Face-up cards are ready for Counter-Blast; face-down (CB Down) cards are spent.</p>
                    )}
                    {zoneDrawer.zone === 'drop' && (
                      <p className="text-[11px] text-slate-300">Shown in order: #1 (Oldest) → #{activeZoneCards.length} (Top of Drop).</p>
                    )}
                    {zoneDrawer.zone === 'rideDeck' && zoneDrawer.player === myPid && (
                      <p className="text-[11px] text-sky-300">Your face-down Ride Deck cards are visible to you here (CR 4.18.2). During Ride Step, click &quot;Ride (Discard 1)&quot; on the next grade!</p>
                    )}
                    {zoneDrawer.zone === 'gZone' && zoneDrawer.player === myPid && (
                      <p className="text-[11px] text-amber-300">Your face-down G-Units are visible to you here (CR 4.14.2). During Stride Step, click &quot;Stride&quot; on a G-Unit!</p>
                    )}
                  </div>
                  <button type="button" onClick={() => setZoneDrawer(null)}>
                    <X className="w-5 h-5 text-slate-400 hover:text-white" />
                  </button>
                </div>
                {activeZoneCards.length === 0 ? (
                  <div className="text-xs text-slate-500 text-center py-12 border border-dashed border-slate-800 rounded-xl">
                    This zone is currently empty.
                  </div>
                ) : (
                  <div className="flex flex-wrap justify-center gap-3 overflow-y-auto p-1">
                    {activeZoneCards.map((c, idx) => {
                      const canRideFromHere =
                        zoneDrawer.player === myPid &&
                        zoneDrawer.zone === 'rideDeck' &&
                        uniqueRideDeckOptions.some((a) => a.cardUid === c.uid);
                      const canStrideFromHere =
                        zoneDrawer.player === myPid &&
                        zoneDrawer.zone === 'gZone' &&
                        uniqueStrideGUnits.includes(c.uid);
                      const orderActionFromHere =
                        zoneDrawer.player === myPid && (zoneDrawer.zone === 'soul' || zoneDrawer.zone === 'drop')
                          ? legal.find(
                              (a): a is Extract<GameAction, { type: 'PLAY_ORDER' | 'BLITZ_ORDER' }> =>
                                (a.type === 'PLAY_ORDER' || a.type === 'BLITZ_ORDER') && a.cardUid === c.uid,
                            )
                          : undefined;
                      const ownPrivateZoneFaceUp =
                        zoneDrawer.player === myPid &&
                        !isSpectator &&
                        (zoneDrawer.zone === 'rideDeck' || zoneDrawer.zone === 'gZone');
                      return (
                        <div key={c.uid} className="flex flex-col items-center gap-1.5">
                          <span className="text-[10px] font-mono font-bold text-indigo-300">
                            #{idx + 1} {zoneDrawer.zone === 'soul' && idx === activeZoneCards.length - 1 ? '(Top)' : zoneDrawer.zone === 'soul' && idx === 0 ? '(Bottom)' : c.facing === 'faceDown' && ownPrivateZoneFaceUp ? '(Face Down)' : c.facing === 'faceUp' && zoneDrawer.zone === 'gZone' ? '(Face Up)' : ''}
                          </span>
                          <CardTile
                            instance={c}
                            def={c.defId ? defs[c.defId] : undefined}
                            size="full"
                            forceFaceUp={ownPrivateZoneFaceUp}
                            animSpeed={animSpeed}
                            highlighted={canRideFromHere || canStrideFromHere || Boolean(orderActionFromHere)}
                            onHover={() => inspectCard(c)}
                          />
                          {orderActionFromHere && (
                            <button
                              type="button"
                              onClick={() => {
                                setZoneDrawer(null);
                                submitAction(orderActionFromHere);
                              }}
                              className="px-3 py-1 rounded-lg bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-[11px] font-black shadow"
                            >
                              {orderActionFromHere.type === 'BLITZ_ORDER' ? 'Play Blitz Order' : 'Play Order'}
                            </button>
                          )}
                          {canRideFromHere && (
                            <button
                              type="button"
                              onClick={() => setRideDeckTargetUid(c.uid)}
                              className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-black shadow"
                            >
                              Ride (Discard 1)
                            </button>
                          )}
                          {canStrideFromHere && (
                            <button
                              type="button"
                              onClick={() => {
                                setStrideDiscardIds([]);
                                setStrideTargetGCardUid(c.uid);
                              }}
                              className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-black shadow"
                            >
                              Stride (Discard G3+)
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Winner Modal */}
          {view.winner && (
            <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
              <div className="max-w-md w-full bg-slate-900 border border-amber-500/60 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
                <h2 className="text-3xl font-black text-amber-300">
                  {view.winner === 'draw' ? 'Match Ended in Draw' : view.winner === myPid ? 'VICTORY!' : 'DEFEAT'}
                </h2>
                <p className="text-sm text-slate-300">{view.winReason}</p>
                <div className="flex gap-3 justify-center">
                  <button type="button" onClick={rematch} className="px-5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-sm">Rematch</button>
                  <button type="button" onClick={disconnectRoom} className="px-5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm">Back to Lobby</button>
                </div>
              </div>
            </div>
          )}

          {/* Why? Modal */}
          {whyEvent && (
            <div className="fixed inset-0 bg-slate-950/75 z-50 flex items-center justify-center p-4">
              <div className="max-w-lg w-full bg-slate-900 border border-cyan-500/50 rounded-2xl p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-cyan-300">Cause-Chain Explanation (#{whyEvent.seq})</h3>
                  <button type="button" onClick={() => setWhyEvent(null)}><X className="w-4 h-4" /></button>
                </div>
                <p className="text-sm text-white font-semibold">{whyEvent.summary}</p>
                <div className="bg-slate-950 p-3 rounded-lg border border-slate-800 space-y-1">
                  <div><strong>Event:</strong> {whyEvent.type}</div>
                  <div><strong>Actor:</strong> {whyEvent.actor ?? 'Game Rule'}</div>
                  <div><strong>CR 4.59 Rule:</strong> {whyEvent.ruleId ?? 'Core state'}</div>
                  <div><strong>Source Card:</strong> {whyEvent.causeCardName ?? 'Engine Rule Action'}</div>
                  <pre className="text-[11px] text-slate-400 overflow-x-auto pt-2">{JSON.stringify(whyEvent.payload, null, 2)}</pre>
                </div>
              </div>
            </div>
          )}

          {/* Report Modal */}
          {bugModalEvent && (
            <div className="fixed inset-0 bg-slate-950/75 z-50 flex items-center justify-center p-4">
              <div className="max-w-lg w-full bg-slate-900 border border-amber-500/50 rounded-2xl p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-amber-300">Report Rule or Card Issue (#{bugModalEvent.seq})</h3>
                  <button type="button" onClick={() => setBugModalEvent(null)}><X className="w-4 h-4" /></button>
                </div>
                <p className="text-slate-300">{bugModalEvent.summary}</p>
                <textarea value={bugNotes} onChange={(e) => setBugNotes(e.target.value)} rows={3} placeholder="Describe what should have happened under CR ver. 4.59..." className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-white" />
                {bugSentMsg && <div className="text-emerald-300 font-bold">{bugSentMsg}</div>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={bugSubmitting}
                    onClick={async () => {
                      setBugSubmitting(true);
                      try {
                        const res = await fetch('/api/reports/bug', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            matchId: view.matchId,
                            eventSeq: bugModalEvent.seq,
                            cardId: bugModalEvent.payload['defId'],
                            reporterName: me.name,
                            notes: bugNotes || 'Player flagged unexpected event.',
                          }),
                        });
                        const d = (await res.json()) as { reportId: string; cardStatusReset: boolean };
                        setBugSentMsg(`Saved report ${d.reportId}${d.cardStatusReset ? ' (card reverted for review)' : ''}.`);
                      } finally {
                        setBugSubmitting(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-bold inline-flex items-center gap-1.5"
                  >
                    {bugSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Submit Report
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </DndContext>
    </MotionConfig>
  );
};
