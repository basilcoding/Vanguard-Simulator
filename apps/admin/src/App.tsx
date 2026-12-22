import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { diffWords } from 'diff';
import { AdminDeckBuilder } from './components/AdminDeckBuilder.js';
import { SymbolsGuide } from './components/SymbolsGuide.js';
import {
  AlertTriangle,
  Ban,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  FolderSearch,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import type { CardDefinition } from '@vanguard/schema';

interface QueueItem {
  cardId: string;
  name: string;
  grade: number;
  power: number;
  clan: string | null;
  nation: string | null;
  status: string;
  confidenceTier: 'green' | 'amber' | 'red';
  stage: string;
  repairRounds: number;
  updatedAt: string;
}

interface CardDetailPayload {
  card: CardDefinition;
  confidenceTier: 'green' | 'amber' | 'red';
  job?: { stage: string; repairRounds: number; lastError?: string | null };
  sources: Array<{
    id: string;
    verbatimText: string;
    imagePath: string | null;
    extractedAJson: string | null;
    extractedBJson: string | null;
    adjudicationJson: string | null;
    confirmedBy: string | null;
  }>;
  effects: Array<{
    id: string;
    effectHash: string;
    effectJson: string;
    backTranslationJson: string;
    compilerName: string;
  }>;
  compileRuns: Array<{
    id: string;
    round: number;
    compileAJson: string;
    compileBJson: string;
    agreed: boolean;
    diffsJson: string;
    schemaErrorsJson: string;
  }>;
  findings: Array<{
    id: string;
    verifierRole: string;
    clauseIndex: number;
    quotedSourcePhrase: string;
    severity: string;
    detailsJson: string;
  }>;
  tests: Array<{
    id: string;
    effectHash: string;
    testName: string;
    kind: string;
    passed: boolean;
    details: string;
  }>;
  agentRuns: Array<{
    id: string;
    role: string;
    provider: string;
    modelName: string;
    promptVersion: string;
    outcome: string;
    latencyMs: number;
    costUsd: number;
  }>;
  verifications: Array<{
    id: string;
    verifierName: string;
    verifiedAt: string;
    rulesVersion: string;
  }>;
}

interface CardFormState {
  name: string;
  additionalNames: string;
  grade: number;
  power: number;
  shield: number | null;
  critical: number;
  nation: string;
  clan: string;
  mainType: CardDefinition['mainType'];
  subType: CardDefinition['subType'];
  triggerIcon: CardDefinition['triggerIcon'];
  specialIcon: CardDefinition['specialIcon'];
  eraIcon: CardDefinition['eraIcon'];
  collectionNumber: string;
  maxCopiesInDeck: string;
  deckSizeOverride: string;
  isSentinel: boolean;
  isRegalisPiece: boolean;
  isAceUnit: boolean;
  isFlag: boolean;
  isDeckRuleOnly: boolean;
  isCalamity: boolean;
  isBlessing: boolean;
  isTrainingEquipment: boolean;
  isBuddyMonster: boolean;
  enablesStrideInStandard: boolean;
  grantsEnergyGenerator: boolean;
  verbatimText: string;
}

const NATIONS = [
  'Keter Sanctuary',
  'Dragon Empire',
  'Dark States',
  'Brandt Gate',
  'Stoicheia',
  'Lyrical Monasterio',
  'Touken Ranbu',
  'BanG Dream!',
  'SHAMAN KING',
  'Record of Ragnarok',
  'CoroCoro',
  'Buddyfight',
  'Cray Elemental',
];

const CLANS_LIST = [
  'Royal Paladin',
  'Shadow Paladin',
  'Gold Paladin',
  'Oracle Think Tank',
  'Genesis',
  'Angel Feather',
  'Kagero',
  'Narukami',
  'Murakumo',
  'Nubatama',
  'Tachikaze',
  'Gear Chronicle',
  'Pale Moon',
  'Dark Irregulars',
  'Spike Brothers',
  'Link Joker',
  'Nova Grappler',
  'Dimension Police',
  'Aqua Force',
  'Granblue',
  'Great Nature',
  'Megacolony',
  'Neo Nectar',
  'Bermuda Triangle',
  'Cray Elemental',
];

const SKILL_SNIPPETS = [
  { label: '+ When Placed', text: '[AUTO](VC/RC): When placed, draw a card.' },
  { label: '+ CB1 +5000', text: '[AUTO](VC/RC): When this unit attacks, [COST][Counter-Blast 1], and this unit gets [Power]+5000 until end of that battle.' },
  { label: '+ Boost Draw', text: '[AUTO](RC): When this unit boosts, [COST][Soul-Blast 1], draw a card.' },
  { label: '+ Sentinel PG', text: '[CONT]: Sentinel [AUTO](GC): When placed, [COST][discard a card from hand], choose one of your units being attacked, and it cannot be hit until end of that battle.' },
];

const DEFAULT_FORM: CardFormState = {
  name: '',
  additionalNames: '',
  grade: 2,
  power: 10000,
  shield: 5000,
  critical: 1,
  nation: 'Keter Sanctuary',
  clan: 'Royal Paladin',
  mainType: 'unit',
  subType: 'normal',
  triggerIcon: null,
  specialIcon: null,
  eraIcon: null,
  collectionNumber: '',
  maxCopiesInDeck: '',
  deckSizeOverride: '',
  isSentinel: false,
  isRegalisPiece: false,
  isAceUnit: false,
  isFlag: false,
  isDeckRuleOnly: false,
  isCalamity: false,
  isBlessing: false,
  isTrainingEquipment: false,
  isBuddyMonster: false,
  enablesStrideInStandard: false,
  grantsEnergyGenerator: false,
  verbatimText: '',
};

function defToForm(d: CardDefinition): CardFormState {
  return {
    name: d.name,
    additionalNames: d.additionalNames.join(', '),
    grade: d.grade,
    power: d.power,
    shield: d.shield,
    critical: d.critical,
    nation: d.nation ?? '',
    clan: d.clan ?? '',
    mainType: d.mainType,
    subType: d.subType,
    triggerIcon: d.triggerIcon,
    specialIcon: d.specialIcon,
    eraIcon: d.eraIcon ?? null,
    collectionNumber: d.collectionNumber ?? '',
    maxCopiesInDeck: d.maxCopiesInDeck !== undefined ? String(d.maxCopiesInDeck) : '',
    deckSizeOverride: d.deckSizeOverride !== undefined ? String(d.deckSizeOverride) : '',
    isSentinel: d.isSentinel,
    isRegalisPiece: d.isRegalisPiece,
    isAceUnit: d.isAceUnit,
    isFlag: d.isFlag,
    isDeckRuleOnly: Boolean(d.isDeckRuleOnly),
    isCalamity: Boolean(d.isCalamity),
    isBlessing: Boolean(d.isBlessing),
    isTrainingEquipment: Boolean(d.isTrainingEquipment),
    isBuddyMonster: Boolean(d.isBuddyMonster),
    enablesStrideInStandard: Boolean(d.enablesStrideInStandard),
    grantsEnergyGenerator: Boolean(d.grantsEnergyGenerator),
    verbatimText: d.verbatimText,
  };
}

function formToPayload(f: CardFormState) {
  const maxCopiesNum = f.maxCopiesInDeck.trim() ? Number(f.maxCopiesInDeck) : undefined;
  const deckSizeNum = f.deckSizeOverride.trim() ? Number(f.deckSizeOverride) : undefined;
  return {
    name: f.name,
    additionalNames: f.additionalNames
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    grade: f.grade,
    power: f.power,
    shield: f.shield,
    critical: f.critical,
    nation: f.nation,
    clan: f.clan,
    mainType: f.mainType,
    subType: f.subType,
    triggerIcon: f.triggerIcon,
    specialIcon: f.specialIcon,
    eraIcon: f.eraIcon,
    collectionNumber: f.collectionNumber,
    maxCopiesInDeck: Number.isFinite(maxCopiesNum) && (maxCopiesNum ?? 0) >= 1 ? maxCopiesNum : undefined,
    deckSizeOverride: Number.isFinite(deckSizeNum) && (deckSizeNum ?? 0) >= 1 ? deckSizeNum : undefined,
    isSentinel: f.isSentinel,
    isRegalisPiece: f.isRegalisPiece,
    isAceUnit: f.isAceUnit,
    isFlag: f.isFlag,
    isDeckRuleOnly: f.isDeckRuleOnly,
    isCalamity: f.isCalamity,
    isBlessing: f.isBlessing,
    isTrainingEquipment: f.isTrainingEquipment,
    isBuddyMonster: f.isBuddyMonster,
    enablesStrideInStandard: f.enablesStrideInStandard,
    grantsEnergyGenerator: f.grantsEnergyGenerator,
    verbatimText: f.verbatimText,
  };
}

interface BatchScanItem {
  key: string;
  file: File;
  fileName: string;
  previewUrl: string;
  status: 'scanning' | 'verified' | 'needs_rescan' | 'error';
  cardId?: string;
  cardName?: string;
  aiProvider?: 'gemini' | 'mock-offline';
  attempts?: number;
  errors?: string[];
  rescanReason?: string;
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<'review' | 'decks' | 'symbols' | 'rules'>('review');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CardDetailPayload | null>(null);
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Simple Form state for selected card
  const [form, setForm] = useState<CardFormState>(DEFAULT_FORM);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'info' | 'warn' | 'error'; text: string } | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Drag-drop & Multi-Upload choice prompt modal state (1 AI per card in parallel)
  const [dragActive, setDragActive] = useState(false);
  const [pendingUploads, setPendingUploads] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [batchScans, setBatchScans] = useState<BatchScanItem[]>([]);

  // New Manual Card Modal
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newForm, setNewForm] = useState<CardFormState>(DEFAULT_FORM);

  // Rules search tab state
  const [rulesQuery, setRulesQuery] = useState('');
  const [rulesList, setRulesList] = useState<Array<{ id: string; section: string; title: string; text: string; page: number }>>([]);
  const [ruleCoverage, setRuleCoverage] = useState<{ totalRules: number; taggedInCode: number; taggedInTests: number } | null>(null);
  const [metrics, setMetrics] = useState<{ totalAgentRuns: number; totalCostUsd: number; compilerAgreeRate: number } | null>(null);

  const busy = pendingAction !== null;

  const loadHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        const d = (await res.json()) as { geminiConfigured?: boolean };
        setGeminiConfigured(Boolean(d.geminiConfigured));
      }
    } catch {
      // ignore offline
    }
  }, []);

  const loadQueue = useCallback(async () => {
    const [qRes, mRes] = await Promise.all([fetch('/api/admin/queue'), fetch('/api/admin/metrics')]);
    if (qRes.ok) {
      const qData = (await qRes.json()) as { items: QueueItem[] };
      setQueue(qData.items);
      if (!selectedId && qData.items.length > 0) {
        setSelectedId(qData.items[0]!.cardId);
      }
    }
    if (mRes.ok) {
      setMetrics((await mRes.json()) as { totalAgentRuns: number; totalCostUsd: number; compilerAgreeRate: number });
    }
  }, [selectedId]);

  const loadDetail = useCallback(async (cardId: string) => {
    const res = await fetch(`/api/admin/cards/${cardId}`);
    if (!res.ok) return;
    const d = (await res.json()) as CardDetailPayload;
    setDetail(d);
    setForm(defToForm(d.card));
  }, []);

  const loadRules = useCallback(async (q: string) => {
    const res = await fetch(`/api/admin/rules?q=${encodeURIComponent(q)}`);
    if (!res.ok) return;
    const d = (await res.json()) as {
      rules: Array<{ id: string; section: string; title: string; text: string; page: number }>;
      coverage: { totalRules: number; taggedInCode: number; taggedInTests: number };
    };
    setRulesList(d.rules);
    setRuleCoverage(d.coverage);
  }, []);

  useEffect(() => {
    void loadHealth();
    void loadQueue();
    void loadRules('');
  }, [loadHealth, loadQueue, loadRules]);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    }
  }, [selectedId, loadDetail]);

  const filteredQueue = useMemo(() => {
    return queue.filter((item) => {
      if (tierFilter !== 'all' && item.confidenceTier !== tierFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (search.trim() && !item.name.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [queue, tierFilter, statusFilter, search]);

  const currentTestsForEffect = useMemo(() => {
    if (!detail) return [];
    const curHash = detail.card.effectHash;
    return detail.tests.filter((t) => !curHash || t.effectHash === curHash);
  }, [detail]);

  const canVerify = useMemo(() => {
    if (!detail) return false;
    if (detail.card.needsPrimitive.length > 0) return false;
    if (currentTestsForEffect.length === 0) return false;
    return currentTestsForEffect.every((t) => t.passed);
  }, [detail, currentTestsForEffect]);

  const openUploadPrompt = (files: FileList | File[]) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imgs.length === 0) return;
    setPendingUploads(imgs.map((file) => ({ file, previewUrl: URL.createObjectURL(file) })));
  };

  const closeUploadPrompt = () => {
    for (const u of pendingUploads) URL.revokeObjectURL(u.previewUrl);
    setPendingUploads([]);
  };

  const runParallelAiScanItem = async (item: BatchScanItem) => {
    try {
      const fd = new FormData();
      fd.append('file', item.file);
      const res = await fetch('/api/admin/upload-image?mode=ai_scan', { method: 'POST', body: fd });
      const data = (await res.json()) as {
        cardId?: string;
        aiProvider?: 'gemini' | 'mock-offline';
        card?: CardDefinition;
        status?: string;
        needsRescan?: boolean;
        rescanReason?: string;
        errors?: string[];
        attempts?: number;
        error?: string;
      };
      if (!res.ok || !data.cardId) {
        setBatchScans((prev) =>
          prev.map((b) =>
            b.key === item.key
              ? { ...b, status: 'error', errors: [data.error ?? 'Upload failed'] }
              : b,
          ),
        );
        return;
      }
      const ok = data.status === 'verified' && !data.needsRescan;
      setBatchScans((prev) =>
        prev.map((b) =>
          b.key === item.key
            ? {
                ...b,
                status: ok ? 'verified' : 'needs_rescan',
                cardId: data.cardId,
                cardName: data.card?.name ?? item.fileName,
                aiProvider: data.aiProvider,
                attempts: data.attempts,
                errors: data.errors ?? [],
                rescanReason: data.rescanReason,
              }
            : b,
        ),
      );
      await loadQueue();
      setSelectedId((cur) => cur ?? data.cardId ?? null);
    } catch {
      setBatchScans((prev) =>
        prev.map((b) =>
          b.key === item.key
            ? { ...b, status: 'error', errors: ['Network error during AI scan'] }
            : b,
        ),
      );
    }
  };

  const executeUploadChoice = async (mode: 'ai_scan' | 'manual') => {
    if (pendingUploads.length === 0) return;
    if (mode === 'manual') {
      setPendingAction('upload_manual');
      try {
        const uploaded = await Promise.all(
          pendingUploads.map(async (u) => {
            const fd = new FormData();
            fd.append('file', u.file);
            const res = await fetch('/api/admin/upload-image?mode=manual', { method: 'POST', body: fd });
            return (await res.json()) as { cardId?: string; card?: CardDefinition; error?: string };
          }),
        );
        const okCards = uploaded.filter((u) => Boolean(u.cardId));
        closeUploadPrompt();
        await loadQueue();
        if (okCards[0]?.cardId) {
          setSelectedId(okCards[0].cardId);
          await loadDetail(okCards[0].cardId);
          setBanner({
            kind: 'info',
            text: `Attached ${okCards.length} card image(s) for manual entry. Fill the form below and save!`,
          });
        } else {
          setBanner({ kind: 'error', text: uploaded[0]?.error ?? 'Upload failed' });
        }
      } finally {
        setPendingAction(null);
      }
      return;
    }

    // AI Scan: close modal immediately and spawn 1 independent AI call per card in parallel
    const entries: BatchScanItem[] = pendingUploads.map((u, idx) => ({
      key: `${Date.now().toString(36)}-${idx}-${u.file.name}`,
      file: u.file,
      fileName: u.file.name,
      previewUrl: u.previewUrl,
      status: 'scanning',
    }));
    setBatchScans((prev) => [...entries, ...prev]);
    setPendingUploads([]);
    setBanner({
      kind: 'info',
      text: `Spawned ${entries.length} parallel AI scan(s) — 1 AI per card, verified purely by software CR 4.59 rules!`,
    });
    const results = await Promise.all(entries.map((entry) => runParallelAiScanItem(entry)));
    void results;
  };

  const rescanBatchItem = async (item: BatchScanItem) => {
    setBatchScans((prev) =>
      prev.map((b) => (b.key === item.key ? { ...b, status: 'scanning', errors: [], rescanReason: undefined } : b)),
    );
    if (!item.cardId) {
      await runParallelAiScanItem(item);
      return;
    }
    try {
      const res = await fetch(`/api/admin/cards/${item.cardId}/scan`, { method: 'POST' });
      const data = (await res.json()) as {
        card?: CardDefinition;
        status?: string;
        needsRescan?: boolean;
        rescanReason?: string;
        errors?: string[];
        attempts?: number;
        aiProvider?: 'gemini' | 'mock-offline';
      };
      const ok = data.status === 'verified' && !data.needsRescan;
      setBatchScans((prev) =>
        prev.map((b) =>
          b.key === item.key
            ? {
                ...b,
                status: ok ? 'verified' : 'needs_rescan',
                cardName: data.card?.name ?? b.cardName,
                aiProvider: data.aiProvider,
                attempts: data.attempts,
                errors: data.errors ?? [],
                rescanReason: data.rescanReason,
              }
            : b,
        ),
      );
      await loadQueue();
      if (selectedId === item.cardId) {
        await loadDetail(item.cardId);
      }
    } catch {
      setBatchScans((prev) =>
        prev.map((b) => (b.key === item.key ? { ...b, status: 'error', errors: ['Rescan request failed.'] } : b)),
      );
    }
  };

  const runAiScanOnExisting = async () => {
    if (!selectedId) return;
    setPendingAction('scan_existing');
    try {
      const res = await fetch(`/api/admin/cards/${selectedId}/scan`, { method: 'POST' });
      const d = (await res.json()) as {
        aiProvider?: 'gemini' | 'mock-offline';
        status?: string;
        needsRescan?: boolean;
        rescanReason?: string;
        errors?: string[];
        attempts?: number;
        card?: CardDefinition;
        error?: string;
      };
      await Promise.all([loadQueue(), loadDetail(selectedId)]);
      if (d.needsRescan) {
        setBanner({
          kind: 'error',
          text: d.rescanReason ?? `Software CR 4.59 checks failed after ${d.attempts ?? 0} attempt(s): ${d.errors?.[0] ?? 'Please scan again.'}`,
        });
      } else {
        setBanner({
          kind: d.aiProvider === 'gemini' ? 'info' : 'warn',
          text:
            d.aiProvider === 'gemini'
              ? `1-AI Gemini Vision scanned & software-verified "${d.card?.name}" in ${d.attempts ?? 1} attempt(s)!`
              : `Scanned offline (no GEMINI_API_KEY). Software checks passed for "${d.card?.name}".`,
        });
      }
    } finally {
      setPendingAction(null);
    }
  };

  const handleVerify = useCallback(async () => {
    if (!selectedId || !canVerify) return;
    setPendingAction('verify');
    try {
      const res = await fetch(`/api/admin/cards/${selectedId}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verifierName: 'human-reviewer' }),
      });
      const data = (await res.json()) as { verified?: boolean; error?: string };
      setBanner({
        kind: data.verified ? 'info' : 'error',
        text: data.verified ? `Verified ${detail?.card.name ?? selectedId}! Ready for all formats.` : `Blocked: ${data.error}`,
      });
      await Promise.all([loadQueue(), loadDetail(selectedId)]);
    } finally {
      setPendingAction(null);
    }
  }, [selectedId, canVerify, detail, loadQueue, loadDetail]);

  const handleSetStatus = useCallback(
    async (status: 'manual' | 'blocked') => {
      if (!selectedId) return;
      setPendingAction(`status_${status}`);
      try {
        await fetch(`/api/admin/cards/${selectedId}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        });
        setBanner({
          kind: status === 'blocked' ? 'warn' : 'info',
          text:
            status === 'manual'
              ? `Marked as Manual — ready for play in Lenient Mode!`
              : `Card blocked. Click "Unblock Card" anytime to unlock.`,
        });
        await Promise.all([loadQueue(), loadDetail(selectedId)]);
      } finally {
        setPendingAction(null);
      }
    },
    [selectedId, loadQueue, loadDetail],
  );

  const handleUnblock = useCallback(
    async (target: 'manual' | 'rerun') => {
      if (!selectedId) return;
      setPendingAction(`unblock_${target}`);
      try {
        const res = await fetch(`/api/admin/cards/${selectedId}/unblock`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target }),
        });
        const d = (await res.json()) as { ok?: boolean; status?: string };
        setBanner({
          kind: 'info',
          text:
            target === 'manual'
              ? `Card unblocked! Status is now '${d.status}' (playable in decks & matches).`
              : `Card unblocked & re-compiled: status is '${d.status}'.`,
        });
        await Promise.all([loadQueue(), loadDetail(selectedId)]);
      } finally {
        setPendingAction(null);
      }
    },
    [selectedId, loadQueue, loadDetail],
  );

  const handleDeleteCard = useCallback(
    async (cardId: string, cardName: string) => {
      if (!window.confirm(`Permanently delete card "${cardName}" from the database?`)) return;
      setPendingAction(`delete_${cardId}`);
      try {
        const res = await fetch(`/api/admin/cards/${cardId}`, { method: 'DELETE' });
        const d = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          referencedDecks?: string[];
        };
        if (!res.ok) {
          setBanner({ kind: 'error', text: d.error ?? `Failed to delete "${cardName}".` });
          return;
        }
        if (selectedId === cardId) {
          setSelectedId(null);
          setDetail(null);
        }
        await loadQueue();
        const refNote =
          d.referencedDecks && d.referencedDecks.length > 0
            ? ` (Warning: still referenced by deck(s): ${d.referencedDecks.join(', ')})`
            : '';
        setBanner({ kind: d.referencedDecks?.length ? 'warn' : 'info', text: `Deleted card "${cardName}".${refNote}` });
      } finally {
        setPendingAction(null);
      }
    },
    [selectedId, loadQueue],
  );

  // Keyboard shortcuts (A=Verify, M=Manual, B=Blocked, U=Unblock)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 'a' && canVerify) void handleVerify();
      if (k === 'm') void handleSetStatus('manual');
      if (k === 'b') void handleSetStatus('blocked');
      if (k === 'u' && detail?.card.status === 'blocked') void handleUnblock('manual');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canVerify, detail, handleVerify, handleSetStatus, handleUnblock]);

  const scanImages = async () => {
    setPendingAction('scan_folder');
    try {
      const res = await fetch('/api/admin/scan-images', { method: 'POST' });
      const d = (await res.json()) as { scanned: number };
      setBanner({ kind: 'info', text: `Scanned data/images/: queued ${d.scanned} new card image(s).` });
      await loadQueue();
    } finally {
      setPendingAction(null);
    }
  };

  const saveCardForm = async (mode: 'manual' | 'compile') => {
    if (!selectedId) return;
    setPendingAction(mode === 'compile' ? 'save_compile' : 'save_manual');
    try {
      const res = await fetch(`/api/admin/cards/${selectedId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formToPayload(form),
          mode,
        }),
      });
      const d = (await res.json()) as { status: string; tier: string };
      setBanner({
        kind: d.status === 'blocked' ? 'warn' : 'info',
        text:
          mode === 'manual'
            ? `Saved "${form.name}" as Manual (ready for Lenient play).`
            : `Saved & Auto-Compiled "${form.name}": status=${d.status}, confidence=${d.tier}.`,
      });
      await Promise.all([loadQueue(), loadDetail(selectedId)]);
    } finally {
      setPendingAction(null);
    }
  };

  const createManualCard = async (mode: 'manual' | 'compile') => {
    if (!newForm.name.trim()) {
      setBanner({ kind: 'error', text: 'Please enter a Card Name before saving.' });
      return;
    }
    setPendingAction(mode === 'compile' ? 'create_compile' : 'create_manual');
    try {
      const res = await fetch('/api/admin/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formToPayload(newForm), mode }),
      });
      const d = (await res.json()) as { card: CardDefinition; status: string };
      setNewModalOpen(false);
      setNewForm(DEFAULT_FORM);
      await loadQueue();
      setSelectedId(d.card.id);
      await loadDetail(d.card.id);
      setBanner({ kind: 'info', text: `Created card "${d.card.name}" (${d.status}).` });
    } finally {
      setPendingAction(null);
    }
  };

  const rerunPipeline = async () => {
    if (!selectedId) return;
    setPendingAction('rerun');
    try {
      await fetch(`/api/admin/cards/${selectedId}/rerun`, { method: 'POST' });
      setBanner({ kind: 'info', text: `Re-ran AI compile, verification & engine tests for ${form.name}.` });
      await Promise.all([loadQueue(), loadDetail(selectedId)]);
    } finally {
      setPendingAction(null);
    }
  };

  const applyCardCategoryPreset = (
    preset: 'normal' | 'trigger' | 'g_unit' | 'g_guardian' | 'order' | 'crest',
    target: CardFormState,
    setter: React.Dispatch<React.SetStateAction<CardFormState>>,
  ) => {
    if (preset === 'normal') {
      setter({
        ...target,
        mainType: 'unit',
        subType: 'normal',
        triggerIcon: null,
        grade: target.grade === 4 ? 2 : target.grade,
        shield: target.grade >= 3 ? null : 5000,
      });
    } else if (preset === 'trigger') {
      setter({
        ...target,
        mainType: 'unit',
        subType: 'trigger',
        grade: 0,
        power: 5000,
        shield: 15000,
        triggerIcon: target.triggerIcon ?? 'critical',
      });
    } else if (preset === 'g_unit') {
      setter({
        ...target,
        mainType: 'unit',
        subType: 'G',
        triggerIcon: null,
        grade: 4,
        power: 15000,
        shield: null,
        eraIcon: target.eraIcon ?? 'G',
      });
    } else if (preset === 'g_guardian') {
      setter({
        ...target,
        mainType: 'unit',
        subType: 'G',
        triggerIcon: null,
        grade: 4,
        power: 0,
        shield: 15000,
        eraIcon: target.eraIcon ?? 'G',
      });
    } else if (preset === 'crest') {
      setter({
        ...target,
        mainType: 'rideDeckCrest',
        subType: 'normal',
        triggerIcon: null,
        grade: 0,
        power: 0,
        shield: null,
        critical: 0,
        nation: '',
        clan: '',
        eraIcon: 'D',
      });
    } else {
      setter({
        ...target,
        mainType: 'order',
        subType: 'normal',
        triggerIcon: null,
        power: 0,
        shield: null,
      });
    }
  };

  const latestSource = detail?.sources[0];
  const latestEffect = detail?.effects[0];
  const backClauses = latestEffect
    ? (JSON.parse(latestEffect.backTranslationJson) as Array<{ clauseIndex: number; abilityId: string; text: string }>)
    : [];
  const extA = latestSource?.extractedAJson ? (JSON.parse(latestSource.extractedAJson) as { verbatimText: string }) : null;
  const extB = latestSource?.extractedBJson ? (JSON.parse(latestSource.extractedBJson) as { verbatimText: string }) : null;
  const extractDiff = extA && extB ? diffWords(extA.verbatimText, extB.verbatimText) : null;

  return (
    <div
      className="min-h-screen flex flex-col bg-slate-950 text-slate-100"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          openUploadPrompt(e.dataTransfer.files);
        }
      }}
    >
      {/* Header */}
      <header className="px-6 py-3 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-black text-xs">
            CARD STUDIO & ADMIN
          </div>
          <div>
            <h1 className="font-bold text-base text-white">
              Simple Card Entry & Single-AI Vision Workbench
            </h1>
            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
              <span className={geminiConfigured ? 'text-emerald-300 font-semibold' : 'text-amber-300 font-semibold'}>
                {geminiConfigured ? '● Gemini Vision Live (.env)' : '● Offline Fallback (add GEMINI_API_KEY in .env for live AI Vision)'}
              </span>
              <span>• 1 AI per Card • Software-Only CR 4.59 Verification</span>
              {metrics && (
                <span>
                  • AI Runs: {metrics.totalAgentRuns} • Pass Rate: {Math.round(metrics.compilerAgreeRate * 100)}%
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('review')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${tab === 'review' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
          >
            Cards ({queue.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('decks')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${tab === 'decks' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-emerald-200 hover:bg-slate-700'}`}
          >
            <FolderOpen className="w-3.5 h-3.5" /> Deck Folders
          </button>
          <button
            type="button"
            onClick={() => setTab('symbols')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${tab === 'symbols' ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-amber-200 hover:bg-slate-700'}`}
          >
            <BookOpen className="w-3.5 h-3.5" /> Symbols Guide
          </button>
          <button
            type="button"
            onClick={() => setTab('rules')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${tab === 'rules' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
          >
            <BookOpen className="w-3.5 h-3.5" /> CR 4.59 Registry
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setNewModalOpen(true)}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 shadow"
          >
            <Plus className="w-3.5 h-3.5" /> Add Card Manually
          </button>
          <label className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1 shadow">
            <ImagePlus className="w-3.5 h-3.5" /> Upload Card Image(s)
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  openUploadPrompt(e.target.files);
                }
                e.currentTarget.value = '';
              }}
              className="hidden"
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={scanImages}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-xs font-bold text-cyan-200 inline-flex items-center gap-1"
          >
            {pendingAction === 'scan_folder' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderSearch className="w-3.5 h-3.5" />
            )}
            {pendingAction === 'scan_folder' ? 'Scanning Folder...' : 'Scan data/images/'}
          </button>
        </div>
      </header>

      {/* Drag & Drop Quick Upload Zone */}
      <label
        className={`px-6 py-2.5 border-b text-xs flex flex-wrap items-center justify-between gap-3 cursor-pointer transition ${
          dragActive
            ? 'bg-indigo-600/30 border-indigo-400 text-white'
            : 'bg-slate-900/50 border-slate-800 hover:bg-slate-900 text-slate-300'
        }`}
      >
        <div className="flex items-center gap-2">
          <Upload className="w-4 h-4 text-indigo-400" />
          <span>
            <strong>Easy Multi-Upload:</strong> Drag & drop one or multiple card images anywhere on this page — choose <strong>AI Scan All (1 AI per card)</strong> in parallel or <strong>Enter Manually</strong>.
          </span>
        </div>
        <span className="text-[11px] font-semibold text-indigo-300">Multiple PNG / JPG / WEBP supported</span>
        <input
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              openUploadPrompt(e.target.files);
            }
            e.currentTarget.value = '';
          }}
          className="hidden"
        />
      </label>

      {banner && (
        <div
          className={`px-6 py-2 border-b text-xs flex justify-between items-center ${
            banner.kind === 'error'
              ? 'bg-rose-950/70 border-rose-500/40 text-rose-200'
              : banner.kind === 'warn'
                ? 'bg-amber-950/70 border-amber-500/40 text-amber-200'
                : 'bg-cyan-950/60 border-cyan-500/40 text-cyan-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline ml-4">
            dismiss
          </button>
        </div>
      )}

      {batchScans.length > 0 && (
        <div className="px-6 py-3 bg-slate-900/90 border-b border-indigo-500/40 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-indigo-200 inline-flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-300" />
              Parallel Batch AI Scan ({batchScans.filter((b) => b.status === 'scanning').length} scanning •{' '}
              {batchScans.filter((b) => b.status === 'verified').length} verified •{' '}
              {batchScans.filter((b) => b.status === 'needs_rescan' || b.status === 'error').length} needs rescan)
            </span>
            <button
              type="button"
              onClick={() => {
                for (const b of batchScans) URL.revokeObjectURL(b.previewUrl);
                setBatchScans([]);
              }}
              className="text-[11px] text-slate-400 hover:text-white underline"
            >
              Clear tray
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {batchScans.map((item) => (
              <div
                key={item.key}
                className={`p-2 rounded-xl border text-xs flex gap-2.5 items-start ${
                  item.status === 'verified'
                    ? 'bg-emerald-950/30 border-emerald-500/40'
                    : item.status === 'scanning'
                      ? 'bg-indigo-950/30 border-indigo-500/40'
                      : 'bg-rose-950/35 border-rose-500/50'
                }`}
              >
                <img
                  src={item.previewUrl}
                  alt={item.fileName}
                  className="w-10 h-14 object-contain rounded border border-slate-700 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-bold text-white truncate">{item.cardName ?? item.fileName}</div>
                  {item.status === 'scanning' && (
                    <div className="text-indigo-200 inline-flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" /> 1 AI scanning + software check...
                    </div>
                  )}
                  {item.status === 'verified' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-emerald-300 font-semibold inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Verified ({item.aiProvider})
                      </span>
                      {item.cardId && (
                        <button
                          type="button"
                          onClick={() => {
                            setTab('review');
                            setSelectedId(item.cardId!);
                          }}
                          className="underline text-cyan-300 text-[11px]"
                        >
                          Open
                        </button>
                      )}
                    </div>
                  )}
                  {(item.status === 'needs_rescan' || item.status === 'error') && (
                    <div className="space-y-1">
                      <div className="text-rose-200 text-[11px]">
                        {item.errors?.[0] ?? item.rescanReason ?? 'Software check failed.'}
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void rescanBatchItem(item)}
                          className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3 h-3" /> Scan Again
                        </button>
                        {item.cardId && (
                          <button
                            type="button"
                            onClick={() => {
                              setTab('review');
                              setSelectedId(item.cardId!);
                            }}
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold"
                          >
                            Edit Manually
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'decks' ? (
        <AdminDeckBuilder />
      ) : tab === 'symbols' ? (
        <SymbolsGuide />
      ) : tab === 'rules' ? (
        <div className="max-w-6xl mx-auto w-full p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={rulesQuery}
                onChange={(e) => {
                  setRulesQuery(e.target.value);
                  void loadRules(e.target.value);
                }}
                placeholder="Search CR ver. 4.59 via SQLite FTS5..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white"
              />
            </div>
            {ruleCoverage && (
              <div className="text-xs text-slate-300 bg-slate-900 px-3 py-2 rounded-lg border border-slate-800">
                Registry: <strong>{ruleCoverage.totalRules}</strong> rules • Tagged in code:{' '}
                <strong className="text-cyan-300">{ruleCoverage.taggedInCode}</strong> • Tagged in tests:{' '}
                <strong className="text-emerald-300">{ruleCoverage.taggedInTests}</strong>
              </div>
            )}
          </div>
          <div className="space-y-2 max-h-[75vh] overflow-y-auto">
            {rulesList.map((r) => (
              <div key={r.id} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-cyan-300">
                    [{r.id}] {r.title}
                  </span>
                  <span className="text-slate-400">
                    {r.section} • p.{r.page}
                  </span>
                </div>
                <p className="text-slate-200 leading-relaxed">{r.text}</p>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12">
          {/* Card Queue Sidebar */}
          <aside className="lg:col-span-3 border-r border-slate-800 bg-slate-900/60 p-3 space-y-3">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter cards..."
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs"
            />
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <select
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1"
              >
                <option value="all">All Confidence</option>
                <option value="red">Red</option>
                <option value="amber">Amber</option>
                <option value="green">Green</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1"
              >
                <option value="all">All Status</option>
                <option value="blocked">Blocked (Needs Unblock)</option>
                <option value="draft">Draft</option>
                <option value="compiled">Compiled</option>
                <option value="manual">Manual</option>
                <option value="verified">Verified</option>
              </select>
            </div>

            <div className="space-y-1.5 max-h-[70vh] overflow-y-auto pr-1">
              {filteredQueue.map((item) => (
                <div
                  key={item.cardId}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedId(item.cardId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedId(item.cardId);
                  }}
                  className={`w-full text-left p-2.5 rounded-xl border text-xs transition cursor-pointer ${
                    selectedId === item.cardId
                      ? 'bg-cyan-950/50 border-cyan-500/60'
                      : item.status === 'blocked'
                        ? 'bg-rose-950/20 border-rose-500/30 hover:border-rose-400'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white truncate">{item.name}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          item.status === 'blocked'
                            ? 'bg-rose-500'
                            : item.confidenceTier === 'green'
                              ? 'bg-emerald-400'
                              : item.confidenceTier === 'amber'
                                ? 'bg-amber-400'
                                : 'bg-rose-500'
                        }`}
                      />
                      <button
                        type="button"
                        disabled={busy}
                        title={`Delete ${item.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteCard(item.cardId, item.name);
                        }}
                        className="p-0.5 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 disabled:opacity-40"
                      >
                        {pendingAction === `delete_${item.cardId}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1">
                    <span>
                      G{item.grade} • <strong className={item.status === 'blocked' ? 'text-rose-300' : ''}>{item.status}</strong>
                    </span>
                    <span>{item.nation ?? ''}</span>
                  </div>
                </div>
              ))}
            </div>
          </aside>

          {/* Main Workbench */}
          <main className="lg:col-span-9 p-5 space-y-5 overflow-y-auto max-h-[calc(100vh-105px)]">
            {!detail ? (
              <div className="text-slate-400 text-sm p-8 text-center border border-dashed border-slate-800 rounded-2xl">
                Select a card from the queue, click <strong>Add Card Manually</strong>, or drag/upload a card image above.
              </div>
            ) : (
              <>
                {/* Blocked Warning & Rescan / Unblock Bar */}
                {detail.card.status === 'blocked' && (
                  <div className="bg-rose-950/50 border border-rose-500/50 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1.5 flex-1 min-w-64">
                      <div className="font-bold text-sm text-rose-200 flex items-center gap-2">
                        <Ban className="w-4 h-4 text-rose-400" />
                        This card needs rescan or manual fix (BLOCKED by Software CR 4.59 Check)
                      </div>
                      <p className="text-xs text-rose-200/90">
                        {detail.card.needsPrimitive.length > 0
                          ? `Unsupported primitive(s): ${detail.card.needsPrimitive.map((n) => n.name).join(', ')} — Unblock for manual play or edit card text.`
                          : detail.job?.lastError || 'Blocked by reviewer or failed software CR 4.59 validation.'}
                      </p>
                      {detail.findings.filter((f) => f.verifierRole === 'software_validator').length > 0 && (
                        <ul className="list-disc pl-5 text-[11px] text-rose-100/90 space-y-0.5 max-h-24 overflow-y-auto">
                          {detail.findings
                            .filter((f) => f.verifierRole === 'software_validator')
                            .slice(0, 6)
                            .map((f) => (
                              <li key={f.id}>{f.quotedSourcePhrase}</li>
                            ))}
                        </ul>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {detail.card.imagePath && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={runAiScanOnExisting}
                          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 shadow"
                        >
                          {pendingAction === 'scan_existing' ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Sparkles className="w-4 h-4" />
                          )}
                          {pendingAction === 'scan_existing' ? 'Rescanning (1 AI)...' : 'Scan Image Again (1 AI)'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleUnblock('manual')}
                        className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black inline-flex items-center gap-1.5 shadow"
                      >
                        {pendingAction === 'unblock_manual' ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Unlock className="w-4 h-4" />
                        )}
                        {pendingAction === 'unblock_manual' ? 'Unblocking...' : 'Unblock Card -> Allow Manual (U)'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleUnblock('rerun')}
                        className="px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        {pendingAction === 'unblock_rerun' ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        {pendingAction === 'unblock_rerun' ? 'Re-compiling...' : 'Unblock & Re-compile'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Top Card Status & Action Bar */}
                <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-black uppercase ${
                          detail.confidenceTier === 'green'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : detail.confidenceTier === 'amber'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {detail.confidenceTier} tier
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-bold uppercase ${
                          detail.card.status === 'verified'
                            ? 'bg-emerald-600/30 text-emerald-200'
                            : detail.card.status === 'blocked'
                              ? 'bg-rose-600/30 text-rose-200'
                              : 'bg-slate-800 text-cyan-300'
                        }`}
                      >
                        {detail.card.status}
                      </span>
                      <span className="text-xs text-slate-400">Repairs: {detail.job?.repairRounds ?? 0}/3</span>
                    </div>
                    <h2 className="text-xl font-bold text-white mt-1">
                      G{detail.card.grade} {detail.card.name}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={rerunPipeline}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-bold text-white inline-flex items-center gap-1"
                    >
                      {pendingAction === 'rerun' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      {pendingAction === 'rerun' ? 'Running AI...' : 'Rerun AI Compile'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSetStatus('manual')}
                      className="px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-50 border border-amber-500/40 text-amber-200 text-xs font-bold inline-flex items-center gap-1"
                    >
                      {pendingAction === 'status_manual' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wrench className="w-3.5 h-3.5" />
                      )}
                      {pendingAction === 'status_manual' ? 'Saving...' : 'Mark Manual (M)'}
                    </button>
                    {detail.card.status === 'blocked' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleUnblock('manual')}
                        className="px-3 py-2 rounded-lg bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/50 text-emerald-200 text-xs font-bold inline-flex items-center gap-1"
                      >
                        {pendingAction === 'unblock_manual' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5" />
                        )}
                        Unblock (U)
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSetStatus('blocked')}
                        className="px-3 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-50 border border-rose-500/40 text-rose-200 text-xs font-bold inline-flex items-center gap-1"
                      >
                        {pendingAction === 'status_blocked' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Ban className="w-3.5 h-3.5" />
                        )}
                        {pendingAction === 'status_blocked' ? 'Blocking...' : 'Block (B)'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteCard(detail.card.id, detail.card.name)}
                      className="px-3 py-2 rounded-lg bg-rose-700/80 hover:bg-rose-600 disabled:opacity-50 border border-rose-500/60 text-white text-xs font-bold inline-flex items-center gap-1"
                    >
                      {pendingAction === `delete_${detail.card.id}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      {pendingAction === `delete_${detail.card.id}` ? 'Deleting...' : 'Delete Card'}
                    </button>
                    <button
                      type="button"
                      disabled={!canVerify || busy}
                      onClick={handleVerify}
                      title={
                        canVerify
                          ? 'Approve & mark verified (A)'
                          : 'Disabled until generated tests pass (or mark Manual for Lenient Mode)'
                      }
                      className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black inline-flex items-center gap-1.5 shadow"
                    >
                      {pendingAction === 'verify' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      {pendingAction === 'verify' ? 'Verifying...' : 'Verify Card (A)'}
                    </button>
                  </div>
                </div>

                {/* Simple Intuitive Card Editor */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                  {/* Image Panel */}
                  <div className="xl:col-span-4 bg-slate-900/70 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-between gap-3">
                    {detail.card.imagePath ? (
                      <img
                        src={`/api/admin/images/${detail.card.id}`}
                        alt={detail.card.name}
                        className="max-h-80 rounded-lg object-contain border border-slate-700"
                      />
                    ) : (
                      <div className="text-xs text-slate-500 py-20 text-center space-y-2">
                        <ImagePlus className="w-8 h-8 mx-auto text-slate-600" />
                        <div>No artwork uploaded for this card.</div>
                      </div>
                    )}
                    {detail.card.imagePath && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={runAiScanOnExisting}
                        className="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                      >
                        {pendingAction === 'scan_existing' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        {pendingAction === 'scan_existing' ? 'Scanning with 1 AI...' : 'AI Scan / Rescan Image (1 AI)'}
                      </button>
                    )}
                  </div>

                  {/* Structured Card Entry Fields */}
                  <div className="xl:col-span-8 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">Simple Card Details</h3>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setTab('symbols')}
                          className="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <BookOpen className="w-3 h-3" /> ? Symbols Guide
                        </button>
                        <span className="text-[11px] font-mono text-slate-400">{detail.card.id}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className="text-[11px] font-bold uppercase text-slate-400">Card Name</label>
                        <input
                          value={form.name}
                          onChange={(e) => setForm({ ...form, name: e.target.value })}
                          className="mt-1 w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white font-semibold"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Grade</label>
                        <div className="mt-1 flex gap-1.5">
                          {[0, 1, 2, 3, 4].map((g) => (
                            <button
                              key={g}
                              type="button"
                              onClick={() => setForm({ ...form, grade: g })}
                              className={`flex-1 py-1.5 rounded-lg text-xs font-bold border ${
                                form.grade === g
                                  ? 'bg-cyan-600 border-cyan-400 text-white'
                                  : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-slate-500'
                              }`}
                            >
                              G{g}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Card Category Preset</label>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {(
                            [
                              ['normal', 'Normal'],
                              ['trigger', 'Trigger'],
                              ['g_unit', 'G-Unit'],
                              ['g_guardian', 'G-Guard'],
                              ['order', 'Order'],
                              ['crest', 'Ride Crest'],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => applyCardCategoryPreset(key, form, setForm)}
                              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200"
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Power</label>
                        <input
                          type="number"
                          step={1000}
                          value={form.power}
                          onChange={(e) => setForm({ ...form, power: Number(e.target.value) || 0 })}
                          className="mt-1 w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] font-bold uppercase text-slate-400">Shield</label>
                          <select
                            value={form.shield === null ? 'none' : String(form.shield)}
                            onChange={(e) =>
                              setForm({ ...form, shield: e.target.value === 'none' ? null : Number(e.target.value) })
                            }
                            className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                          >
                            <option value="none">None</option>
                            <option value="0">0 (PG)</option>
                            <option value="5000">5000</option>
                            <option value="10000">10000</option>
                            <option value="15000">15000</option>
                            <option value="20000">20000</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] font-bold uppercase text-slate-400">Critical</label>
                          <input
                            type="number"
                            min={0}
                            max={5}
                            value={form.critical}
                            onChange={(e) => setForm({ ...form, critical: Number(e.target.value) || 1 })}
                            className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Nation (Blank = Any Deck)</label>
                        <select
                          value={form.nation}
                          onChange={(e) => setForm({ ...form, nation: e.target.value })}
                          className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        >
                          <option value="">None (Nationless / FR p.11)</option>
                          {NATIONS.map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Clan (for V-Premium)</label>
                        <input
                          list="vg-clans-list"
                          value={form.clan}
                          onChange={(e) => setForm({ ...form, clan: e.target.value })}
                          placeholder="e.g. Royal Paladin"
                          className="mt-1 w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        />
                        <datalist id="vg-clans-list">
                          {CLANS_LIST.map((c) => (
                            <option key={c} value={c} />
                          ))}
                        </datalist>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Trigger Type</label>
                        <select
                          value={form.triggerIcon ?? 'none'}
                          onChange={(e) => {
                            const val = e.target.value === 'none' ? null : (e.target.value as CardDefinition['triggerIcon']);
                            setForm({ ...form, triggerIcon: val, subType: val ? 'trigger' : form.subType === 'trigger' ? 'normal' : form.subType });
                          }}
                          className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        >
                          <option value="none">Not a Trigger</option>
                          <option value="critical">Critical (+10000 / Crit+1)</option>
                          <option value="draw">Draw (+10000 / Draw 1)</option>
                          <option value="front">Front (+10000 Front Row)</option>
                          <option value="heal">Heal (+10000 / Recover 1)</option>
                          <option value="over">OverTrigger (+100M / Draw)</option>
                          <option value="stand">Stand (+5000 / Stand RG)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Gift / Special Icon</label>
                        <select
                          value={form.specialIcon ?? 'none'}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              specialIcon: e.target.value === 'none' ? null : (e.target.value as CardDefinition['specialIcon']),
                            })
                          }
                          className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        >
                          <option value="none">None</option>
                          <option value="personaRide">Persona Ride (Standard)</option>
                          <option value="giftForce">Imaginary Gift: Force</option>
                          <option value="giftAccel">Imaginary Gift: Accel</option>
                          <option value="giftProtect">Imaginary Gift: Protect</option>
                          <option value="aceUnit">Ace Unit (Max 1, CR 14.56.2)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Format Era Icon (Fighter's Rules)</label>
                        <select
                          value={form.eraIcon ?? ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              eraIcon: e.target.value === '' ? null : (e.target.value as CardDefinition['eraIcon']),
                            })
                          }
                          className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        >
                          <option value="">Unset / All Formats</option>
                          <option value="D">[D] Standard</option>
                          <option value="V">[V] V-Premium</option>
                          <option value="G">[G] Legacy G</option>
                          <option value="OG">[OG] Original</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Collection # (e.g. V-SD01/001EN)</label>
                        <input
                          value={form.collectionNumber}
                          onChange={(e) => setForm({ ...form, collectionNumber: e.target.value })}
                          placeholder="Optional set number"
                          className="mt-1 w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-400">Additional Names (CR 2.1.2 / 8.1.5)</label>
                        <input
                          value={form.additionalNames}
                          onChange={(e) => setForm({ ...form, additionalNames: e.target.value })}
                          placeholder="Comma-separated alt names"
                          className="mt-1 w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[11px] font-bold uppercase text-slate-400">Max Copies Override</label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={form.maxCopiesInDeck}
                            onChange={(e) => setForm({ ...form, maxCopiesInDeck: e.target.value })}
                            placeholder="4"
                            className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold uppercase text-slate-400">Deck Size Override</label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={form.deckSizeOverride}
                            onChange={(e) => setForm({ ...form, deckSizeOverride: e.target.value })}
                            placeholder="50"
                            className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-200">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isSentinel} onChange={(e) => setForm({ ...form, isSentinel: e.target.checked })} className="accent-cyan-500" />
                        Sentinel (≤4, CR 8.1.7)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isRegalisPiece} onChange={(e) => setForm({ ...form, isRegalisPiece: e.target.checked })} className="accent-amber-500" />
                        Regalis Piece (≤1, CR 8.1.8)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isAceUnit} onChange={(e) => setForm({ ...form, isAceUnit: e.target.checked })} className="accent-rose-500" />
                        Ace Unit (≤1, CR 14.56.2)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isFlag} onChange={(e) => setForm({ ...form, isFlag: e.target.checked })} className="accent-purple-500" />
                        Flag (≤1, CR 17.16.3.1)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.grantsEnergyGenerator} onChange={(e) => setForm({ ...form, grantsEnergyGenerator: e.target.checked })} className="accent-emerald-500" />
                        Energy Generator Crest
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.enablesStrideInStandard} onChange={(e) => setForm({ ...form, enablesStrideInStandard: e.target.checked })} className="accent-indigo-500" />
                        Enables Stride (Std)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isDeckRuleOnly} onChange={(e) => setForm({ ...form, isDeckRuleOnly: e.target.checked })} className="accent-slate-400" />
                        Deck-Rule-Only CONT (CR 8.1.3)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isCalamity} onChange={(e) => setForm({ ...form, isCalamity: e.target.checked })} className="accent-orange-500" />
                        Calamity
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isBlessing} onChange={(e) => setForm({ ...form, isBlessing: e.target.checked })} className="accent-sky-400" />
                        Blessing
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isTrainingEquipment} onChange={(e) => setForm({ ...form, isTrainingEquipment: e.target.checked })} className="accent-teal-400" />
                        Training Equipment
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={form.isBuddyMonster} onChange={(e) => setForm({ ...form, isBuddyMonster: e.target.checked })} className="accent-yellow-400" />
                        Buddy Monster
                      </label>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-[11px] font-bold uppercase text-slate-400">Skill Text (Optional)</label>
                        <div className="flex flex-wrap gap-1">
                          {SKILL_SNIPPETS.map((sn) => (
                            <button
                              key={sn.label}
                              type="button"
                              onClick={() =>
                                setForm({
                                  ...form,
                                  verbatimText: form.verbatimText ? `${form.verbatimText}\n${sn.text}` : sn.text,
                                })
                              }
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-cyan-300"
                            >
                              {sn.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <textarea
                        value={form.verbatimText}
                        onChange={(e) => setForm({ ...form, verbatimText: e.target.value })}
                        rows={4}
                        placeholder="Paste or edit card skill text..."
                        className="w-full p-3 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100 font-mono"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => saveCardForm('manual')}
                        className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        {pendingAction === 'save_manual' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wrench className="w-3.5 h-3.5" />
                        )}
                        {pendingAction === 'save_manual' ? 'Saving...' : 'Save as Manual (Play Immediately)'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => saveCardForm('compile')}
                        className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        {pendingAction === 'save_compile' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        {pendingAction === 'save_compile' ? 'Saving & Auto-Compiling...' : 'Save & Auto-Compile Skills'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Collapsible Advanced AI Inspector */}
                <div className="bg-slate-900/60 border border-slate-800 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setAdvancedOpen(!advancedOpen)}
                    className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-300 hover:bg-slate-900"
                  >
                    <span className="inline-flex items-center gap-2">
                      {advancedOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      Advanced Pipeline Inspector (Software CR 4.59 Validator, Back-Translation, Findings, Tests & Effect JSON)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Tests: {currentTestsForEffect.filter((t) => t.passed).length}/{currentTestsForEffect.length}
                    </span>
                  </button>

                  {advancedOpen && (
                    <div className="p-4 border-t border-slate-800 space-y-4">
                      {extractDiff && (
                        <div className="text-xs bg-slate-950/70 p-3 rounded border border-slate-800">
                          <span className="font-bold text-slate-400 mr-2">Extractor A vs B diff:</span>
                          {extractDiff.map((part, idx) => (
                            <span
                              key={idx}
                              className={
                                part.added
                                  ? 'bg-emerald-500/30 text-emerald-200'
                                  : part.removed
                                    ? 'bg-rose-500/30 text-rose-200 line-through'
                                    : 'text-slate-300'
                              }
                            >
                              {part.value}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                        <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
                          <div className="text-[11px] font-bold uppercase text-slate-400">Confirmed Original</div>
                          <p className="text-slate-200 leading-relaxed">{detail.card.verbatimText || '(No text)'}</p>
                        </div>
                        <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
                          <div className="text-[11px] font-bold uppercase text-cyan-400">Deterministic Back-Translation</div>
                          {backClauses.length === 0 ? (
                            <p className="text-slate-500">(No compiled abilities)</p>
                          ) : (
                            backClauses.map((cl) => (
                              <div key={cl.clauseIndex} className="p-2 rounded bg-slate-900 border border-slate-800 text-slate-200">
                                <span className="font-mono text-cyan-300 mr-1.5">#{cl.clauseIndex + 1}</span>
                                {cl.text}
                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
                          <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                            <ShieldAlert className="w-4 h-4 text-amber-400" /> Verifier Findings
                          </h4>
                          {detail.findings.length === 0 ? (
                            <p className="text-xs text-emerald-300">No discrepancy findings raised.</p>
                          ) : (
                            <div className="space-y-1.5 max-h-48 overflow-y-auto">
                              {detail.findings.map((f) => (
                                <div key={f.id} className="p-2 rounded bg-slate-900 border border-slate-800 text-xs">
                                  <div className="flex justify-between">
                                    <span className="font-bold uppercase text-cyan-300">{f.verifierRole}</span>
                                    <span className="uppercase text-amber-300">{f.severity}</span>
                                  </div>
                                  <div className="text-slate-400 italic">"{f.quotedSourcePhrase}"</div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3 space-y-2">
                          <h4 className="text-xs font-bold text-white">Generated Engine Tests ({currentTestsForEffect.length})</h4>
                          <div className="space-y-1.5 max-h-48 overflow-y-auto">
                            {currentTestsForEffect.map((t) => (
                              <div
                                key={t.id}
                                className={`p-2 rounded border text-xs ${
                                  t.passed
                                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                                    : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                                }`}
                              >
                                <div className="flex justify-between font-bold">
                                  <span>{t.testName}</span>
                                  <span>{t.passed ? 'PASS' : 'FAIL'}</span>
                                </div>
                                <div className="text-[11px] opacity-80">{t.details}</div>
                              </div>
                            ))}
                            {currentTestsForEffect.length === 0 && (
                              <div className="text-xs text-amber-300 flex items-center gap-1.5">
                                <AlertTriangle className="w-4 h-4" /> Click "Save & Auto-Compile Skills" to run tests.
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-cyan-200 overflow-x-auto max-h-48">
                        {JSON.stringify(detail.card.abilities, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </>
            )}
          </main>
        </div>
      )}

      {/* Multi-Upload Image Choice Modal (Manual vs Parallel 1-AI-per-Card Scan) */}
      {pendingUploads.length > 0 && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">
                {pendingUploads.length} Image(s) Selected — How should we create {pendingUploads.length > 1 ? 'these cards' : 'this card'}?
              </h2>
              <button type="button" onClick={closeUploadPrompt} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 bg-slate-950/70 p-4 rounded-xl border border-slate-800">
              <div className="flex gap-3 overflow-x-auto pb-1">
                {pendingUploads.map((u, idx) => (
                  <div key={idx} className="w-28 shrink-0 space-y-1 text-center">
                    <img
                      src={u.previewUrl}
                      alt={u.file.name}
                      className="w-28 h-36 object-contain rounded-lg border border-slate-700"
                    />
                    <div className="text-[11px] text-slate-300 truncate">{u.file.name}</div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-slate-300">
                Choose <strong>AI Scan</strong> to spawn <strong>{pendingUploads.length} independent AI agent(s) in parallel (1 AI per card — zero verifying AI agents)</strong>. Software checks every output against CR 4.59 rules and flags any error so you can scan again!
              </p>
              {!geminiConfigured && (
                <div className="p-2 rounded bg-amber-950/50 border border-amber-500/40 text-amber-200 text-[11px]">
                  Server notice: <code>GEMINI_API_KEY</code> is not set in <code>.env</code>. AI Scan will fall back to filename/text heuristics unless you add a Gemini key.
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => executeUploadChoice('manual')}
                className="p-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-600 text-left space-y-1"
              >
                <div className="font-bold text-sm text-white flex items-center gap-2">
                  {pendingAction === 'upload_manual' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  ) : (
                    <Wrench className="w-4 h-4 text-emerald-400" />
                  )}
                  {pendingAction === 'upload_manual' ? 'Attaching Images...' : 'Enter Manually'}
                </div>
                <div className="text-xs text-slate-300">Attach image(s) as drafts and edit stats right beside the artwork.</div>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => executeUploadChoice('ai_scan')}
                className="p-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 border border-indigo-400 text-left space-y-1 shadow-lg shadow-indigo-500/20"
              >
                <div className="font-bold text-sm text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  {pendingUploads.length > 1
                    ? `AI Scan All (${pendingUploads.length} Parallel AI)`
                    : 'AI Scan (1 AI + Software Check)'}
                </div>
                <div className="text-xs text-indigo-100">
                  Spawns 1 AI per card in parallel, verified deterministically by software.
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Create Card Modal (Manual) */}
      {newModalOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Create New Card Manually</h2>
              <button type="button" onClick={() => setNewModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="text-[11px] font-bold uppercase text-slate-400">Card Name</label>
                <input
                  value={newForm.name}
                  onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
                  placeholder="e.g. Blaster Blade"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Grade</label>
                <div className="mt-1 flex gap-1">
                  {[0, 1, 2, 3, 4].map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setNewForm({ ...newForm, grade: g })}
                      className={`flex-1 py-1.5 rounded-lg font-bold border ${
                        newForm.grade === g
                          ? 'bg-cyan-600 border-cyan-400 text-white'
                          : 'bg-slate-950 border-slate-700 text-slate-300'
                      }`}
                    >
                      G{g}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Type Preset</label>
                <div className="mt-1 flex flex-wrap gap-1">
                  {(
                    [
                      ['normal', 'Normal'],
                      ['trigger', 'Trigger'],
                      ['g_unit', 'G-Unit'],
                      ['g_guardian', 'G-Guard'],
                      ['order', 'Order'],
                      ['crest', 'Ride Crest'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => applyCardCategoryPreset(key, newForm, setNewForm)}
                      className="px-2 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Power</label>
                <input
                  type="number"
                  step={1000}
                  value={newForm.power}
                  onChange={(e) => setNewForm({ ...newForm, power: Number(e.target.value) || 0 })}
                  className="mt-1 w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Shield</label>
                <select
                  value={newForm.shield === null ? 'none' : String(newForm.shield)}
                  onChange={(e) =>
                    setNewForm({ ...newForm, shield: e.target.value === 'none' ? null : Number(e.target.value) })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                >
                  <option value="none">None</option>
                  <option value="0">0 (PG)</option>
                  <option value="5000">5000</option>
                  <option value="10000">10000</option>
                  <option value="15000">15000</option>
                  <option value="20000">20000</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Nation (Blank = Any Deck)</label>
                <select
                  value={newForm.nation}
                  onChange={(e) => setNewForm({ ...newForm, nation: e.target.value })}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                >
                  <option value="">None (Nationless / FR p.11)</option>
                  {NATIONS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Clan</label>
                <input
                  list="vg-clans-list"
                  value={newForm.clan}
                  onChange={(e) => setNewForm({ ...newForm, clan: e.target.value })}
                  className="mt-1 w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-[11px] font-bold uppercase text-slate-400">Trigger Type (Optional)</label>
                <select
                  value={newForm.triggerIcon ?? 'none'}
                  onChange={(e) => {
                    const val = e.target.value === 'none' ? null : (e.target.value as CardDefinition['triggerIcon']);
                    setNewForm({ ...newForm, triggerIcon: val, subType: val ? 'trigger' : 'normal' });
                  }}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                >
                  <option value="none">Not a Trigger</option>
                  <option value="critical">Critical</option>
                  <option value="draw">Draw</option>
                  <option value="front">Front</option>
                  <option value="heal">Heal</option>
                  <option value="over">OverTrigger</option>
                  <option value="stand">Stand</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Format Era Icon</label>
                <select
                  value={newForm.eraIcon ?? ''}
                  onChange={(e) =>
                    setNewForm({
                      ...newForm,
                      eraIcon: e.target.value === '' ? null : (e.target.value as CardDefinition['eraIcon']),
                    })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                >
                  <option value="">Unset / All Formats</option>
                  <option value="D">[D] Standard</option>
                  <option value="V">[V] V-Premium</option>
                  <option value="G">[G] Legacy G</option>
                  <option value="OG">[OG] Original</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase text-slate-400">Additional Names (CR 2.1.2)</label>
                <input
                  value={newForm.additionalNames}
                  onChange={(e) => setNewForm({ ...newForm, additionalNames: e.target.value })}
                  placeholder="Comma-separated"
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap gap-3 text-[11px] text-slate-200">
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newForm.isSentinel} onChange={(e) => setNewForm({ ...newForm, isSentinel: e.target.checked })} className="accent-cyan-500" /> Sentinel</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newForm.isRegalisPiece} onChange={(e) => setNewForm({ ...newForm, isRegalisPiece: e.target.checked })} className="accent-amber-500" /> Regalis (≤1)</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newForm.isAceUnit} onChange={(e) => setNewForm({ ...newForm, isAceUnit: e.target.checked })} className="accent-rose-500" /> Ace Unit (≤1)</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newForm.isFlag} onChange={(e) => setNewForm({ ...newForm, isFlag: e.target.checked })} className="accent-purple-500" /> Flag (≤1)</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newForm.grantsEnergyGenerator} onChange={(e) => setNewForm({ ...newForm, grantsEnergyGenerator: e.target.checked })} className="accent-emerald-500" /> Energy Gen</label>
                <label className="inline-flex items-center gap-1"><input type="checkbox" checked={newForm.enablesStrideInStandard} onChange={(e) => setNewForm({ ...newForm, enablesStrideInStandard: e.target.checked })} className="accent-indigo-500" /> Std Stride Crest</label>
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] font-bold uppercase text-slate-400">Skill Text (Optional)</label>
                <textarea
                  value={newForm.verbatimText}
                  onChange={(e) => setNewForm({ ...newForm, verbatimText: e.target.value })}
                  rows={3}
                  placeholder="[AUTO](VC/RC): When placed, draw a card."
                  className="mt-1 w-full p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => createManualCard('manual')}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                {pendingAction === 'create_manual' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                {pendingAction === 'create_manual' ? 'Creating Card...' : 'Create as Manual (Ready Now)'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => createManualCard('compile')}
                className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                {pendingAction === 'create_compile' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {pendingAction === 'create_compile' ? 'Creating & Compiling...' : 'Create & Auto-Compile Skills'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
