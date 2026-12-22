import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookOpen,
  CheckCircle2,
  Download,
  FolderOpen,
  FolderPlus,
  ImagePlus,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import type { CardDefinition, GameFormat } from '@vanguard/schema';
import type { DeckList, DeckValidationIssue, DeckValidationSummary, TournamentPrepConfig } from '@vanguard/protocol';
import { useGameStore } from '../store/gameStore.js';

interface DeckEntryGroup {
  cardId: string;
  count: number;
}

function groupCardIds(ids: string[]): DeckEntryGroup[] {
  const counts = new Map<string, number>();
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts.entries()].map(([cardId, count]) => ({ cardId, count }));
}

interface BatchScanEntry {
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

export const DeckBuilder: React.FC = () => {
  const { cardsCatalog, decksCatalog, loadCatalog, setScreen } = useGameStore();

  const [selectedDeckId, setSelectedDeckId] = useState<string>(decksCatalog[0]?.id ?? 'custom-new');
  const [deckName, setDeckName] = useState<string>(decksCatalog[0]?.name ?? 'My New Deck Folder');
  const [format, setFormat] = useState<GameFormat>(decksCatalog[0]?.format ?? 'premium');
  const [mainIds, setMainIds] = useState<string[]>(decksCatalog[0]?.mainDeckIds ?? []);
  const [gIds, setGIds] = useState<string[]>(decksCatalog[0]?.gDeckIds ?? []);
  const [rideIds, setRideIds] = useState<string[]>(decksCatalog[0]?.rideDeckIds ?? []);
  const [crestIds, setCrestIds] = useState<string[]>(decksCatalog[0]?.crestIds ?? []);
  const [tournamentPrep, setTournamentPrep] = useState<TournamentPrepConfig>(
    decksCatalog[0]?.tournamentPrep ?? {
      mainSleeveLayers: 2,
      mainSleeveStyle: 'opaque-mini',
      mainSleeveColor: 'blue',
      rideGSleeveColor: 'red',
      rideGSleeveDifferentFromMain: true,
      energyTracker: 'energyCards10',
      playmatApproved: true,
      mermaidRefPrinted: false,
    },
  );
  const [prepOpen, setPrepOpen] = useState(false);
  const [folderTab, setFolderTab] = useState<'main' | 'ride' | 'crest' | 'g'>('main');

  // New Deck Folder prompt state
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderFormat, setNewFolderFormat] = useState<GameFormat>('standard');

  // Card Pool & Deck Folder filters
  const [query, setQuery] = useState('');
  const [deckSearch, setDeckSearch] = useState('');
  const [deckFormatFilter, setDeckFormatFilter] = useState<string>('all');
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Validation & feedback
  const [issues, setIssues] = useState<DeckValidationIssue[]>([]);
  const [summary, setSummary] = useState<DeckValidationSummary | null>(null);
  const [valid, setValid] = useState<boolean | null>(null);
  const [pendingBtn, setPendingBtn] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Quick Card Upload / Entry Modal inside DeckBuilder (supports multi-file parallel AI scan)
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [cardStep, setCardStep] = useState<'choose' | 'manual_form'>('choose');
  const [uploadedFiles, setUploadedFiles] = useState<Array<{ file: File; previewUrl: string }>>([]);
  const [batchScans, setBatchScans] = useState<BatchScanEntry[]>([]);
  const [uploadedDraftCardId, setUploadedDraftCardId] = useState<string | null>(null);
  const [attachedImagePath, setAttachedImagePath] = useState<string | undefined>(undefined);
  const [qcName, setQcName] = useState('');
  const [qcGrade, setQcGrade] = useState(2);
  const [qcPower, setQcPower] = useState(10000);
  const [qcShield, setQcShield] = useState<number | null>(5000);
  const [qcNation, setQcNation] = useState('Keter Sanctuary');
  const [qcClan, setQcClan] = useState('Royal Paladin');
  const [qcMainType, setQcMainType] = useState<CardDefinition['mainType']>('unit');
  const [qcEraIcon, setQcEraIcon] = useState<CardDefinition['eraIcon']>(null);
  const [qcAdditionalNames, setQcAdditionalNames] = useState('');
  const [qcIsSentinel, setQcIsSentinel] = useState(false);
  const [qcIsRegalisPiece, setQcIsRegalisPiece] = useState(false);
  const [qcIsAceUnit, setQcIsAceUnit] = useState(false);
  const [qcIsFlag, setQcIsFlag] = useState(false);
  const [qcGrantsEnergyGenerator, setQcGrantsEnergyGenerator] = useState(false);
  const [qcEnablesStrideInStandard, setQcEnablesStrideInStandard] = useState(false);
  const [qcTrigger, setQcTrigger] = useState<CardDefinition['triggerIcon']>(null);
  const [qcText, setQcText] = useState('');

  const busy = pendingBtn !== null;

  const cardMap = useMemo(() => {
    const m: Record<string, CardDefinition> = {};
    for (const c of cardsCatalog) m[c.id] = c;
    return m;
  }, [cardsCatalog]);

  const attachedMainCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const id of mainIds) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [mainIds]);

  const filteredDecks = useMemo(() => {
    const q = deckSearch.trim().toLowerCase();
    return decksCatalog.filter((d) => {
      if (deckFormatFilter !== 'all' && d.format !== deckFormatFilter) return false;
      if (!q) return true;
      const cardHay = [...d.mainDeckIds, ...(d.rideDeckIds ?? []), ...(d.gDeckIds ?? []), ...(d.crestIds ?? [])]
        .map((id) => {
          const c = cardMap[id];
          return c ? `${c.name} ${c.clan ?? ''} ${c.nation ?? ''}` : id;
        })
        .join(' ');
      return `${d.name} ${d.id} ${d.format} ${cardHay}`.toLowerCase().includes(q);
    });
  }, [decksCatalog, deckSearch, deckFormatFilter, cardMap]);

  const filteredCards = useMemo(() => {
    return cardsCatalog.filter((c) => {
      if (gradeFilter === 'crest') {
        if (c.mainType !== 'crest' && c.mainType !== 'rideDeckCrest') return false;
      } else if (gradeFilter !== 'all' && String(c.grade) !== gradeFilter) {
        return false;
      }
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (
        query.trim() &&
        !`${c.name} ${c.clan ?? ''} ${c.nation ?? ''} ${c.verbatimText}`.toLowerCase().includes(query.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [cardsCatalog, gradeFilter, statusFilter, query]);

  const loadExistingDeck = (deck: DeckList) => {
    setSelectedDeckId(deck.id);
    setDeckName(deck.name);
    setFormat(deck.format);
    setMainIds([...deck.mainDeckIds]);
    setGIds([...deck.gDeckIds]);
    setRideIds([...deck.rideDeckIds]);
    setCrestIds([...(deck.crestIds ?? [])]);
    setTournamentPrep(
      deck.tournamentPrep ?? {
        mainSleeveLayers: 2,
        mainSleeveStyle: 'opaque-mini',
        mainSleeveColor: 'blue',
        rideGSleeveColor: 'red',
        rideGSleeveDifferentFromMain: true,
        energyTracker: 'energyCards10',
        playmatApproved: true,
        mermaidRefPrinted: false,
      },
    );
    setFolderTab('main');
    setValid(null);
    setIssues([]);
  };

  const handleCreateNewFolder = async () => {
    const name = newFolderName.trim() || `New ${newFolderFormat.toUpperCase()} Deck`;
    const newId = `deck-${Date.now().toString(36)}`;
    setPendingBtn('new_folder');
    try {
      const emptyDeck: DeckList = {
        id: newId,
        name,
        format: newFolderFormat,
        mainDeckIds: [],
        rideDeckIds: [],
        gDeckIds: [],
        crestIds: [],
      };
      const res = await fetch('/api/decks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(emptyDeck),
      });
      if (res.ok) {
        await loadCatalog();
        setSelectedDeckId(newId);
        setDeckName(name);
        setFormat(newFolderFormat);
        setMainIds([]);
        setRideIds([]);
        setGIds([]);
        setCrestIds([]);
        setFolderTab('main');
        setCreatingFolder(false);
        setNewFolderName('');
        setValid(null);
        setIssues([]);
        setStatusMsg({ kind: 'ok', text: `Created deck folder "${name}". Click cards on the left to attach them!` });
      }
    } finally {
      setPendingBtn(null);
    }
  };

  const handleDeleteFolder = async (deckId: string) => {
    setPendingBtn(`delete_${deckId}`);
    try {
      const res = await fetch(`/api/decks/${deckId}`, { method: 'DELETE' });
      if (res.ok) {
        await loadCatalog();
        const remaining = decksCatalog.filter((d) => d.id !== deckId);
        if (remaining[0]) {
          loadExistingDeck(remaining[0]);
        } else {
          setSelectedDeckId('custom-new');
          setDeckName('New Deck Folder');
          setMainIds([]);
          setRideIds([]);
          setGIds([]);
          setCrestIds([]);
        }
        setStatusMsg({ kind: 'ok', text: 'Deleted deck folder.' });
      }
    } finally {
      setPendingBtn(null);
    }
  };

  const attachToMain = (cardId: string, copies = 1) => {
    const next = [...mainIds];
    for (let i = 0; i < copies; i++) next.push(cardId);
    setMainIds(next);
  };

  const removeOneFromMain = (cardId: string) => {
    const idx = mainIds.lastIndexOf(cardId);
    if (idx >= 0) setMainIds(mainIds.filter((_, i) => i !== idx));
  };

  const attachToRide = (cardId: string) => {
    const card = cardMap[cardId];
    if (card && (card.mainType === 'crest' || card.mainType === 'rideDeckCrest')) {
      attachCrest(card);
      return;
    }
    if (format === 'v-premium' || format === 'premium-extreme') return;
    setRideIds([...rideIds, cardId]);
    setFolderTab('ride');
  };

  const attachToGDeck = (cardId: string) => {
    if (format === 'v-premium' || gIds.length >= 16) return;
    setGIds([...gIds, cardId]);
    setFolderTab('g');
  };

  const attachCrest = (card: CardDefinition) => {
    if (card.mainType === 'rideDeckCrest') {
      if (format === 'v-premium' || format === 'premium-extreme') return;
      if (!rideIds.includes(card.id)) setRideIds([...rideIds, card.id]);
    } else {
      if (!crestIds.includes(card.id)) setCrestIds([...crestIds, card.id]);
    }
    setFolderTab('crest');
  };

  const energyGenCard = useMemo(
    () =>
      cardsCatalog.find(
        (c) =>
          c.mainType === 'rideDeckCrest' &&
          (c.grantsEnergyGenerator || c.name.trim().toLowerCase() === 'energy generator'),
      ),
    [cardsCatalog],
  );
  const rideCrestIds = useMemo(
    () => rideIds.filter((id) => cardMap[id]?.mainType === 'rideDeckCrest'),
    [rideIds, cardMap],
  );

  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/decks/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deck: { id: selectedDeckId, name: deckName, format, mainDeckIds: mainIds, rideDeckIds: rideIds, gDeckIds: gIds, crestIds, tournamentPrep },
            strictMode: false,
          }),
        });
        if (!cancelled && res.ok) {
          const data = (await res.json()) as { valid: boolean; issues: DeckValidationIssue[]; summary?: DeckValidationSummary };
          setValid(data.valid);
          setIssues(data.issues);
          if (data.summary) setSummary(data.summary);
        }
      } catch {
        // ignore transient errors
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [selectedDeckId, deckName, format, mainIds, rideIds, gIds, crestIds, tournamentPrep, cardsCatalog.length]);

  const runValidation = async () => {
    setPendingBtn('validate');
    try {
      const deck: DeckList = {
        id: selectedDeckId,
        name: deckName,
        format,
        mainDeckIds: mainIds,
        rideDeckIds: rideIds,
        gDeckIds: gIds,
        crestIds,
        tournamentPrep,
      };
      const res = await fetch('/api/decks/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deck, strictMode: false }),
      });
      const data = (await res.json()) as { valid: boolean; issues: DeckValidationIssue[]; summary?: DeckValidationSummary };
      setValid(data.valid);
      setIssues(data.issues);
      if (data.summary) setSummary(data.summary);
    } finally {
      setPendingBtn(null);
    }
  };

  const saveDeck = async () => {
    setPendingBtn('save_deck');
    try {
      const deckId = selectedDeckId === 'custom-new' ? `deck-${Date.now().toString(36)}` : selectedDeckId;
      const deck: DeckList = {
        id: deckId,
        name: deckName.trim() || 'Untitled Deck',
        format,
        mainDeckIds: mainIds,
        rideDeckIds: rideIds,
        gDeckIds: gIds,
        crestIds,
        tournamentPrep,
      };
      const [valRes, saveRes] = await Promise.all([
        fetch('/api/decks/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deck, strictMode: false }),
        }),
        fetch('/api/decks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(deck),
        }),
      ]);
      if (valRes.ok) {
        const vd = (await valRes.json()) as { valid: boolean; issues: DeckValidationIssue[]; summary?: DeckValidationSummary };
        setValid(vd.valid);
        setIssues(vd.issues);
        if (vd.summary) setSummary(vd.summary);
      }
      if (saveRes.ok) {
        setSelectedDeckId(deckId);
        await loadCatalog();
        setStatusMsg({ kind: 'ok', text: `Saved deck folder "${deck.name}"!` });
      }
    } finally {
      setPendingBtn(null);
    }
  };

  const handleUnblockCard = async (cardId: string) => {
    setPendingBtn(`unblock_${cardId}`);
    try {
      const res = await fetch(`/api/admin/cards/${cardId}/unblock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'manual' }),
      });
      if (res.ok) {
        await loadCatalog();
        setStatusMsg({ kind: 'ok', text: 'Card unblocked (now Manual — ready to attach & play in Lenient Mode)!' });
      }
    } finally {
      setPendingBtn(null);
    }
  };

  const handleCardImagesPicked = (files: FileList | File[]) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imgs.length === 0) return;
    const items = imgs.map((file) => ({ file, previewUrl: URL.createObjectURL(file) }));
    setUploadedFiles(items);
    setUploadedDraftCardId(null);
    setQcName(imgs[0]!.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    setCardStep('choose');
    setCardModalOpen(true);
  };

  const runSingleParallelScan = async (entry: BatchScanEntry) => {
    try {
      const fd = new FormData();
      fd.append('file', entry.file);
      const res = await fetch('/api/admin/upload-image?mode=ai_scan', { method: 'POST', body: fd });
      const data = (await res.json()) as {
        cardId?: string;
        card?: CardDefinition;
        status?: string;
        needsRescan?: boolean;
        rescanReason?: string;
        errors?: string[];
        attempts?: number;
        aiProvider?: 'gemini' | 'mock-offline';
        error?: string;
      };
      if (!res.ok || !data.cardId) {
        setBatchScans((prev) =>
          prev.map((it) =>
            it.key === entry.key
              ? { ...it, status: 'error', errors: [data.error ?? 'Upload or AI scan failed.'] }
              : it,
          ),
        );
        return;
      }
      const isOk = data.status === 'verified' && !data.needsRescan;
      setBatchScans((prev) =>
        prev.map((it) =>
          it.key === entry.key
            ? {
                ...it,
                status: isOk ? 'verified' : 'needs_rescan',
                cardId: data.cardId,
                cardName: data.card?.name ?? entry.fileName,
                aiProvider: data.aiProvider,
                attempts: data.attempts,
                errors: data.errors ?? [],
                rescanReason: data.rescanReason,
              }
            : it,
        ),
      );
      await loadCatalog();
    } catch {
      setBatchScans((prev) =>
        prev.map((it) =>
          it.key === entry.key
            ? { ...it, status: 'error', errors: ['Network error while calling AI scan endpoint.'] }
            : it,
        ),
      );
    }
  };

  const handleQuickAiScanAll = async () => {
    if (uploadedFiles.length === 0) return;
    const entries: BatchScanEntry[] = uploadedFiles.map((item, idx) => ({
      key: `${Date.now().toString(36)}-${idx}-${item.file.name}`,
      file: item.file,
      fileName: item.file.name,
      previewUrl: item.previewUrl,
      status: 'scanning',
    }));
    setBatchScans((prev) => [...entries, ...prev]);
    setUploadedFiles([]);
    setCardModalOpen(false);
    setStatusMsg({
      kind: 'ok',
      text: `Spawned ${entries.length} parallel AI scan(s) — 1 AI per card, verified by software CR 4.59 rules!`,
    });
    // Fire 1 independent AI call per uploaded image in parallel
    await Promise.all(entries.map((entry) => runSingleParallelScan(entry)));
  };

  const handleRescanBatchEntry = async (entry: BatchScanEntry) => {
    setBatchScans((prev) =>
      prev.map((it) => (it.key === entry.key ? { ...it, status: 'scanning', errors: [], rescanReason: undefined } : it)),
    );
    if (!entry.cardId) {
      await runSingleParallelScan(entry);
      return;
    }
    try {
      const res = await fetch(`/api/admin/cards/${entry.cardId}/scan`, { method: 'POST' });
      const data = (await res.json()) as {
        card?: CardDefinition;
        status?: string;
        needsRescan?: boolean;
        rescanReason?: string;
        errors?: string[];
        attempts?: number;
        aiProvider?: 'gemini' | 'mock-offline';
      };
      const isOk = data.status === 'verified' && !data.needsRescan;
      setBatchScans((prev) =>
        prev.map((it) =>
          it.key === entry.key
            ? {
                ...it,
                status: isOk ? 'verified' : 'needs_rescan',
                cardName: data.card?.name ?? it.cardName,
                aiProvider: data.aiProvider,
                attempts: data.attempts,
                errors: data.errors ?? [],
                rescanReason: data.rescanReason,
              }
            : it,
        ),
      );
      await loadCatalog();
    } catch {
      setBatchScans((prev) =>
        prev.map((it) =>
          it.key === entry.key ? { ...it, status: 'error', errors: ['Rescan request failed.'] } : it,
        ),
      );
    }
  };

  const handleSwitchToManualAfterUpload = async () => {
    if (uploadedFiles.length > 0) {
      setPendingBtn('qc_upload_only');
      try {
        const [first, ...rest] = uploadedFiles;
        const fd = new FormData();
        fd.append('file', first!.file);
        const res = await fetch('/api/admin/upload-image?mode=manual', { method: 'POST', body: fd });
        const data = (await res.json()) as { imagePath?: string; cardId?: string };
        setAttachedImagePath(data.imagePath);
        if (data.cardId) setUploadedDraftCardId(data.cardId);

        if (rest.length > 0) {
          await Promise.all(
            rest.map(async (item) => {
              const rfd = new FormData();
              rfd.append('file', item.file);
              await fetch('/api/admin/upload-image?mode=manual', { method: 'POST', body: rfd });
            }),
          );
          await loadCatalog();
          setStatusMsg({
            kind: 'ok',
            text: `Attached ${rest.length} extra image(s) as drafts in the card pool. Finish editing "${first!.file.name}" below!`,
          });
        }
      } finally {
        setPendingBtn(null);
      }
    }
    setCardStep('manual_form');
  };

  const handleCreateQuickCard = async () => {
    if (!qcName.trim()) {
      setStatusMsg({ kind: 'err', text: 'Please enter a card name.' });
      return;
    }
    setPendingBtn('qc_save');
    try {
      const endpoint = uploadedDraftCardId
        ? `/api/admin/cards/${uploadedDraftCardId}`
        : '/api/admin/cards';
      const method = uploadedDraftCardId ? 'PUT' : 'POST';
      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: qcName,
          additionalNames: qcAdditionalNames
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          grade: qcGrade,
          power: qcPower,
          shield: qcShield,
          nation: qcNation,
          clan: qcClan,
          mainType: qcMainType,
          subType: qcTrigger ? 'trigger' : qcGrade >= 4 ? 'G' : 'normal',
          eraIcon: qcEraIcon,
          triggerIcon: qcTrigger,
          isSentinel: qcIsSentinel,
          isRegalisPiece: qcIsRegalisPiece,
          isAceUnit: qcIsAceUnit,
          isFlag: qcIsFlag,
          grantsEnergyGenerator: qcGrantsEnergyGenerator,
          enablesStrideInStandard: qcEnablesStrideInStandard,
          verbatimText: qcText,
          imagePath: attachedImagePath,
          mode: 'manual',
        }),
      });
      if (res.ok) {
        const d = (await res.json()) as { card: CardDefinition };
        await loadCatalog();
        setCardModalOpen(false);
        for (const item of uploadedFiles) URL.revokeObjectURL(item.previewUrl);
        setUploadedFiles([]);
        setUploadedDraftCardId(null);
        setAttachedImagePath(undefined);
        setQcName('');
        setQcAdditionalNames('');
        setQcMainType('unit');
        setQcEraIcon(null);
        setQcIsSentinel(false);
        setQcIsRegalisPiece(false);
        setQcIsAceUnit(false);
        setQcIsFlag(false);
        setQcGrantsEnergyGenerator(false);
        setQcEnablesStrideInStandard(false);
        setQcText('');
        setStatusMsg({ kind: 'ok', text: `Created card "${d.card.name}" and added to available card pool!` });
      }
    } finally {
      setPendingBtn(null);
    }
  };

  const exportJson = () => {
    const blob = new Blob(
      [JSON.stringify({ id: selectedDeckId, name: deckName, format, mainDeckIds: mainIds, rideDeckIds: rideIds, gDeckIds: gIds, crestIds, tournamentPrep }, null, 2)],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${deckName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
  };

  const importJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as DeckList;
        setDeckName(parsed.name || 'Imported Deck Folder');
        setFormat(parsed.format || 'premium');
        setMainIds(parsed.mainDeckIds || []);
        setRideIds(parsed.rideDeckIds || []);
        setGIds(parsed.gDeckIds || []);
        setCrestIds(parsed.crestIds || []);
        if (parsed.tournamentPrep) setTournamentPrep(parsed.tournamentPrep);
        setStatusMsg({ kind: 'ok', text: `Loaded "${parsed.name}" — click Save Folder to persist.` });
      } catch {
        setStatusMsg({ kind: 'err', text: 'Invalid JSON file.' });
      }
    };
    reader.readAsText(f);
  };

  const groupedMain = useMemo(() => groupCardIds(mainIds), [mainIds]);
  const groupedRide = useMemo(() => groupCardIds(rideIds), [rideIds]);
  const groupedG = useMemo(() => groupCardIds(gIds), [gIds]);

  return (
    <div className="max-w-7xl mx-auto p-6 space-y-5">
      {/* Top Deck Folders Bar */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">Deck Folders ({filteredDecks.length}/{decksCatalog.length})</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                value={deckSearch}
                onChange={(e) => setDeckSearch(e.target.value)}
                placeholder="Search all decks..."
                className="pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white w-44"
              />
            </div>
            <select
              value={deckFormatFilter}
              onChange={(e) => setDeckFormatFilter(e.target.value)}
              className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
            >
              <option value="all">All Formats</option>
              <option value="standard">Standard</option>
              <option value="v-premium">V-Premium</option>
              <option value="premium">Premium</option>
              <option value="premium-extreme">Extreme Fight</option>
            </select>
            <button
              type="button"
              onClick={() => setCreatingFolder(!creatingFolder)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow"
            >
              <FolderPlus className="w-4 h-4" /> + New Deck Folder
            </button>
            <label className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shadow">
              <ImagePlus className="w-4 h-4" /> Upload Card Image(s)
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    handleCardImagesPicked(e.target.files);
                  }
                  e.currentTarget.value = '';
                }}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setUploadedFiles([]);
                setAttachedImagePath(undefined);
                setCardStep('manual_form');
                setCardModalOpen(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-200 text-xs font-bold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Quick Add Card
            </button>
            <button
              type="button"
              onClick={() => setScreen('symbols')}
              className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-bold inline-flex items-center gap-1"
            >
              <BookOpen className="w-3.5 h-3.5" /> ? Symbols
            </button>
          </div>
        </div>

        {/* New Folder Inline Prompt */}
        {creatingFolder && (
          <div className="p-3 rounded-xl bg-slate-950/90 border border-emerald-500/40 flex flex-wrap items-center gap-2">
            <input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name (e.g. My Standard Keter)..."
              className="flex-1 min-w-52 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
            />
            <select
              value={newFolderFormat}
              onChange={(e) => setNewFolderFormat(e.target.value as GameFormat)}
              className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
            >
              <option value="standard">Standard – Nation Fight ([D])</option>
              <option value="v-premium">V Premium – Clan Fight ([V])</option>
              <option value="premium">Premium – Clan Fight (All)</option>
              <option value="premium-extreme">Premium – Extreme Fight (Mixed)</option>
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={handleCreateNewFolder}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              {pendingBtn === 'new_folder' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {pendingBtn === 'new_folder' ? 'Creating...' : 'Create Folder'}
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(false)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Folder Strip */}
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {filteredDecks.length === 0 ? (
            <div className="text-xs text-slate-400 py-4 px-3 border border-dashed border-slate-800 rounded-xl w-full text-center">
              No deck folders match "{deckSearch}".
            </div>
          ) : (
            filteredDecks.map((d) => {
            const active = selectedDeckId === d.id;
            return (
              <div
                key={d.id}
                onClick={() => loadExistingDeck(d)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') loadExistingDeck(d);
                }}
                className={`min-w-52 p-3 rounded-xl border text-left transition shrink-0 flex flex-col justify-between gap-1.5 ${
                  active
                    ? 'bg-cyan-950/60 border-cyan-400 shadow-lg shadow-cyan-500/10'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs text-white truncate">{d.name}</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-bold uppercase text-cyan-300 shrink-0">
                    {d.format}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    Main {d.mainDeckIds.length}/50
                    {d.rideDeckIds.length > 0 ? ` • Ride ${d.rideDeckIds.length}` : ''}
                    {d.gDeckIds.length > 0 ? ` • G ${d.gDeckIds.length}` : ''}
                    {(d.crestIds?.length ?? 0) > 0 ? ` • C ${d.crestIds!.length}` : ''}
                  </span>
                  {!d.id.startsWith('deck-keter-') && !d.id.startsWith('deck-dragon-') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteFolder(d.id);
                      }}
                      title="Delete custom folder"
                      className="text-slate-500 hover:text-rose-400"
                    >
                      {pendingBtn === `delete_${d.id}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })
          )}
        </div>
      </div>

      {statusMsg && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between ${
            statusMsg.kind === 'err'
              ? 'bg-rose-950/60 border-rose-500/40 text-rose-200'
              : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
          }`}
        >
          <span>{statusMsg.text}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="underline ml-3">
            dismiss
          </button>
        </div>
      )}

      {batchScans.length > 0 && (
        <div className="bg-slate-900/80 border border-indigo-500/40 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-indigo-200 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-300" />
              Parallel AI Scan Tray ({batchScans.filter((b) => b.status === 'scanning').length} scanning •{' '}
              {batchScans.filter((b) => b.status === 'verified').length} verified •{' '}
              {batchScans.filter((b) => b.status === 'needs_rescan' || b.status === 'error').length} needs rescan)
            </div>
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
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {batchScans.map((entry) => (
              <div
                key={entry.key}
                className={`p-2.5 rounded-xl border text-xs flex gap-2.5 items-start ${
                  entry.status === 'verified'
                    ? 'bg-emerald-950/30 border-emerald-500/40'
                    : entry.status === 'scanning'
                      ? 'bg-indigo-950/30 border-indigo-500/40'
                      : 'bg-rose-950/35 border-rose-500/50'
                }`}
              >
                <img
                  src={entry.previewUrl}
                  alt={entry.fileName}
                  className="w-11 h-16 object-contain rounded border border-slate-700 shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-bold text-white truncate">{entry.cardName ?? entry.fileName}</div>
                  {entry.status === 'scanning' && (
                    <div className="text-indigo-200 inline-flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" /> 1 AI scanning + software check...
                    </div>
                  )}
                  {entry.status === 'verified' && (
                    <div className="text-emerald-300 inline-flex items-center gap-1 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Verified by software ({entry.aiProvider})
                    </div>
                  )}
                  {(entry.status === 'needs_rescan' || entry.status === 'error') && (
                    <div className="space-y-1">
                      <div className="text-rose-200 font-semibold">
                        Needs rescan: {entry.errors?.[0] ?? entry.rescanReason ?? 'Validation failed.'}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRescanBatchEntry(entry)}
                        className="px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" /> Scan Again
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Available Cards Pool */}
        <div className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-xl p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-white">Available Cards ({filteredCards.length})</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-2" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search cards..."
                  className="pl-8 pr-3 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white w-44"
                />
              </div>
              <select
                value={gradeFilter}
                onChange={(e) => setGradeFilter(e.target.value)}
                className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white"
              >
                <option value="all">All Grades</option>
                <option value="0">Grade 0</option>
                <option value="1">Grade 1</option>
                <option value="2">Grade 2</option>
                <option value="3">Grade 3</option>
                <option value="4">Grade 4 (G)</option>
                <option value="crest">Crests</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white"
              >
                <option value="all">All Status</option>
                <option value="verified">Verified</option>
                <option value="manual">Manual</option>
                <option value="blocked">Blocked</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[62vh] overflow-y-auto pr-1">
            {filteredCards.map((card) => {
              const attachedQty = attachedMainCounts.get(card.id) ?? 0;
              const isBlocked = card.status === 'blocked';
              return (
                <div
                  key={card.id}
                  className={`p-3 rounded-xl border transition flex flex-col justify-between gap-2 ${
                    isBlocked
                      ? 'bg-rose-950/20 border-rose-500/40'
                      : 'bg-slate-950/80 border-slate-800 hover:border-cyan-500/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center flex-wrap gap-1">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 text-xs font-bold">
                          G{card.grade}
                        </span>
                        {card.eraIcon && (
                          <span className="px-1 py-0.5 rounded bg-teal-900/60 border border-teal-500/40 text-teal-200 text-[9px] font-black">
                            [{card.eraIcon}]
                          </span>
                        )}
                        {(card.mainType === 'rideDeckCrest' || card.mainType === 'crest') && (
                          <span className="px-1 py-0.5 rounded bg-indigo-900/60 border border-indigo-400/40 text-indigo-200 text-[9px] font-black">
                            {card.mainType === 'rideDeckCrest' ? 'RIDE CREST' : 'CREST'}
                          </span>
                        )}
                        {card.isSentinel && (
                          <span className="px-1 py-0.5 rounded bg-sky-900/60 border border-sky-400/40 text-sky-200 text-[9px] font-black">
                            PG
                          </span>
                        )}
                        {card.isRegalisPiece && (
                          <span className="px-1 py-0.5 rounded bg-amber-900/60 border border-amber-400/40 text-amber-200 text-[9px] font-black">
                            REGALIS
                          </span>
                        )}
                        {(card.isAceUnit || card.specialIcon === 'aceUnit') && (
                          <span className="px-1 py-0.5 rounded bg-rose-900/60 border border-rose-400/40 text-rose-200 text-[9px] font-black">
                            ACE
                          </span>
                        )}
                        {card.isFlag && (
                          <span className="px-1 py-0.5 rounded bg-purple-900/60 border border-purple-400/40 text-purple-200 text-[9px] font-black">
                            FLAG
                          </span>
                        )}
                        <span className="font-semibold text-sm text-white">{card.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {card.nation ?? 'Cray'} • {card.clan ?? 'Order'} • {card.power} PWR
                        {card.triggerIcon ? ` • [${card.triggerIcon.toUpperCase()}]` : ''}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          card.status === 'verified'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : isBlocked
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {card.status === 'verified' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : isBlocked ? (
                          <Ban className="w-3 h-3" />
                        ) : (
                          <Wrench className="w-3 h-3" />
                        )}
                        {card.status}
                      </span>
                      {attachedQty > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 text-[10px] font-bold">
                          In Folder: x{attachedQty}
                        </span>
                      )}
                    </div>
                  </div>

                  {card.verbatimText && (
                    <p className="text-[11px] text-slate-300 line-clamp-2 leading-relaxed">{card.verbatimText}</p>
                  )}

                  {isBlocked ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleUnblockCard(card.id)}
                      className="mt-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold"
                    >
                      {pendingBtn === `unblock_${card.id}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                      {pendingBtn === `unblock_${card.id}` ? 'Unblocking...' : 'Unblock Card'}
                    </button>
                  ) : card.mainType === 'rideDeckCrest' || card.mainType === 'crest' ? (
                    <button
                      type="button"
                      disabled={card.mainType === 'rideDeckCrest' && (format === 'v-premium' || format === 'premium-extreme')}
                      onClick={() => attachCrest(card)}
                      className="mt-1 inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded bg-indigo-600/30 hover:bg-indigo-600/50 disabled:opacity-35 text-indigo-200 text-xs font-semibold border border-indigo-500/30"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {card.mainType === 'rideDeckCrest'
                        ? format === 'v-premium' || format === 'premium-extreme'
                          ? 'Ride Deck disabled'
                          : 'Attach Ride Crest'
                        : 'Attach Crest'}
                    </button>
                  ) : card.subType === 'G' ? (
                    <button
                      type="button"
                      disabled={format === 'v-premium'}
                      onClick={() => attachToGDeck(card.id)}
                      className="mt-1 inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded bg-amber-600/20 hover:bg-amber-600/40 disabled:opacity-35 text-amber-200 text-xs font-semibold border border-amber-500/30"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {format === 'v-premium'
                        ? 'G-Deck forbidden in V-Premium'
                        : format === 'standard'
                          ? 'Attach G-Unit (needs Stride Crest)'
                          : 'Attach to G-Deck'}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 mt-1">
                      <button
                        type="button"
                        onClick={() => attachToMain(card.id, 1)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded bg-cyan-600/25 hover:bg-cyan-600/45 text-cyan-200 text-xs font-semibold border border-cyan-500/30"
                      >
                        <Plus className="w-3.5 h-3.5" /> Attach
                      </button>
                      <button
                        type="button"
                        onClick={() => attachToMain(card.id, 4)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold"
                      >
                        +4
                      </button>
                      {format !== 'v-premium' && format !== 'premium-extreme' && card.grade <= 3 && (
                        <button
                          type="button"
                          onClick={() => attachToRide(card.id)}
                          className="px-2 py-1 rounded bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 text-xs font-semibold border border-indigo-500/30"
                        >
                          +Ride
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Active Deck Folder Contents */}
        <div className="lg:col-span-5 bg-slate-900/70 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase text-cyan-300 inline-flex items-center gap-1.5">
              <FolderOpen className="w-4 h-4" /> Open Folder
            </span>
            <div className="flex items-center gap-1.5">
              <label className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-200 cursor-pointer inline-flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" /> Import JSON
                <input type="file" accept=".json" onChange={importJson} className="hidden" />
              </label>
              <button
                type="button"
                onClick={exportJson}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-200 inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Export
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={deckName}
              onChange={(e) => setDeckName(e.target.value)}
              className="px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-white font-semibold"
            />
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as GameFormat)}
              className="px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-white"
            >
              <option value="premium">Premium – Clan Fight (CR 4.59)</option>
              <option value="premium-extreme">Premium – Extreme Fight (Mixed)</option>
              <option value="v-premium">V Premium – Clan Fight ([V])</option>
              <option value="standard">Standard – Nation Fight ([D])</option>
            </select>
          </div>

          {/* Section Tabs inside Folder */}
          <div className="grid grid-cols-4 gap-1 text-[11px] bg-slate-950/70 p-1.5 rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setFolderTab('main')}
              className={`py-1.5 rounded font-bold ${folderTab === 'main' ? 'bg-cyan-600 text-white' : 'text-slate-300'}`}
            >
              Main ({mainIds.length}/50)
            </button>
            <button
              type="button"
              onClick={() => setFolderTab('ride')}
              className={`py-1.5 rounded font-bold ${folderTab === 'ride' ? 'bg-indigo-600 text-white' : 'text-slate-300'}`}
            >
              Ride ({rideIds.length})
            </button>
            <button
              type="button"
              onClick={() => setFolderTab('crest')}
              className={`py-1.5 rounded font-bold ${folderTab === 'crest' ? 'bg-purple-600 text-white' : 'text-slate-300'}`}
            >
              Crest ({rideCrestIds.length + crestIds.length})
            </button>
            <button
              type="button"
              onClick={() => setFolderTab('g')}
              className={`py-1.5 rounded font-bold ${folderTab === 'g' ? 'bg-amber-600 text-white' : 'text-slate-300'}`}
            >
              G ({gIds.length}/16)
            </button>
          </div>

          {/* Live Deck Construction Rules Checklist (CR 4.59 Section 8.1 & Fighter's Rules) */}
          {summary && (
            <div className="bg-slate-950/90 border border-slate-800 rounded-lg p-2.5 space-y-1.5 text-[10px]">
              <div className="flex items-center justify-between text-slate-300 font-bold uppercase tracking-wide">
                <span>Live Deck Rules Checklist</span>
                <span className={valid ? 'text-emerald-300' : 'text-rose-300'}>
                  {valid ? 'LEGAL' : 'INCOMPLETE / ERROR'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
                <span className={`px-1.5 py-0.5 rounded border ${summary.mainCount === summary.expectedMainCount ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Main {summary.mainCount}/{summary.expectedMainCount}
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.triggerCount === 16 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Triggers {summary.triggerCount}/16
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.healCount <= 4 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Heal {summary.healCount}/4
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.overCount <= 1 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Over {summary.overCount}/1
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.sentinelCount <= 4 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  PG/Sent {summary.sentinelCount}/4
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.regalisCount <= 1 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Regalis {summary.regalisCount}/1
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.aceCount <= 1 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Ace {summary.aceCount}/1
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.flagCount <= 1 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Flag {summary.flagCount}/1
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.eraMismatches === 0 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Era {summary.eraMismatches === 0 ? 'OK' : `${summary.eraMismatches} bad`}
                </span>
              </div>
              {format === 'standard' && (
                <div className="flex flex-wrap gap-1.5 text-slate-300">
                  <span className={summary.criticalCount > 8 ? 'text-rose-300 font-bold' : ''}>Crit {summary.criticalCount}/8</span>
                  <span className={summary.drawCount > 8 ? 'text-rose-300 font-bold' : ''}>Draw {summary.drawCount}/8</span>
                  <span className={summary.frontCount > 8 ? 'text-rose-300 font-bold' : ''}>Front {summary.frontCount}/8</span>
                  <span className={summary.standCount > 0 ? 'text-rose-300 font-bold' : ''}>Stand {summary.standCount}/0</span>
                  <span>• Energy Gen: <strong className={summary.hasEnergyGenerator ? 'text-emerald-300' : 'text-amber-300'}>{summary.hasEnergyGenerator ? 'Yes' : 'No'}</strong></span>
                </div>
              )}
              <div className="text-slate-400">
                Ride: <strong className="text-indigo-300">{summary.expectedRideLabel}</strong> • Crest: <strong className="text-purple-300">{summary.rideCrestCount ?? rideCrestIds.length} ride / {summary.crestCount ?? crestIds.length} skill</strong> • G: <strong className="text-amber-300">{summary.gCount}/{summary.maxGCount}</strong>
                {summary.specialRideDeckType && <span className="ml-1.5 text-cyan-300">[{summary.specialRideDeckType}]</span>}
              </div>
              {((summary.mermaidTextCards?.length ?? 0) > 0 || (summary.errataCards?.length ?? 0) > 0) && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {(summary.mermaidTextCards?.length ?? 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-fuchsia-950/60 border border-fuchsia-500/40 text-fuchsia-200">
                      Mermaid PDF Ref needed ({summary.mermaidTextCards!.length})
                    </span>
                  )}
                  {(summary.errataCards?.length ?? 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 text-amber-200">
                      Latest Print Text ({summary.errataCards!.length})
                    </span>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => setPrepOpen((o) => !o)}
                className="text-[10px] font-bold text-cyan-300 hover:text-cyan-200 underline pt-0.5"
              >
                {prepOpen ? 'Hide' : 'Configure'} Tournament Prep, Sleeves &amp; Playmat (Fighter&apos;s Rules pp.6–11)
              </button>
              {prepOpen && (
                <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-700 space-y-2 text-[10px]">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-slate-400">Main Sleeve Layers (1–3)</span>
                      <select
                        value={tournamentPrep.mainSleeveLayers}
                        onChange={(e) => setTournamentPrep({ ...tournamentPrep, mainSleeveLayers: Number(e.target.value) })}
                        className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white"
                      >
                        <option value={1}>1 Layer (Opaque Mini)</option>
                        <option value={2}>2 Layers (Valid Table p.8)</option>
                        <option value={3}>3 Layers (Max p.8)</option>
                        <option value={4}>4 Layers (Prohibited!)</option>
                      </select>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-400">Main Sleeve Style</span>
                      <select
                        value={tournamentPrep.mainSleeveStyle}
                        onChange={(e) =>
                          setTournamentPrep({
                            ...tournamentPrep,
                            mainSleeveStyle: e.target.value as TournamentPrepConfig['mainSleeveStyle'],
                          })
                        }
                        className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white"
                      >
                        <option value="opaque-mini">Opaque Mini (Legal)</option>
                        <option value="clear-only">Clear Only (Prohibited)</option>
                        <option value="regular-only">Regular Only (Prohibited)</option>
                        <option value="opaque-over-patterned">Opaque Over Patterned (Prohibited)</option>
                        <option value="card-loader">Card Loader (Prohibited)</option>
                      </select>
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-400">Main Sleeve Color</span>
                      <input
                        value={tournamentPrep.mainSleeveColor}
                        onChange={(e) => setTournamentPrep({ ...tournamentPrep, mainSleeveColor: e.target.value })}
                        className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-slate-400">Ride/G/Crest Sleeve Color</span>
                      <input
                        value={tournamentPrep.rideGSleeveColor}
                        onChange={(e) =>
                          setTournamentPrep({
                            ...tournamentPrep,
                            rideGSleeveColor: e.target.value,
                            rideGSleeveDifferentFromMain: e.target.value.trim().toLowerCase() !== tournamentPrep.mainSleeveColor.trim().toLowerCase(),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-slate-300">
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={tournamentPrep.rideGSleeveDifferentFromMain}
                        onChange={(e) => setTournamentPrep({ ...tournamentPrep, rideGSleeveDifferentFromMain: e.target.checked })}
                      />
                      Ride/G/Crest differs from Main
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(tournamentPrep.playmatApproved)}
                        onChange={(e) => setTournamentPrep({ ...tournamentPrep, playmatApproved: e.target.checked })}
                      />
                      Playmat approved (p.11)
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(tournamentPrep.mermaidRefPrinted)}
                        onChange={(e) => setTournamentPrep({ ...tournamentPrep, mermaidRefPrinted: e.target.checked })}
                      />
                      Mermaid PDF ready (p.11)
                    </label>
                    <select
                      value={tournamentPrep.energyTracker ?? 'energyCards10'}
                      onChange={(e) =>
                        setTournamentPrep({
                          ...tournamentPrep,
                          energyTracker: e.target.value as TournamentPrepConfig['energyTracker'],
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-white"
                    >
                      <option value="energyCards10">10 Energy Cards (p.6)</option>
                      <option value="energyCounterCoin">Energy Counter + Coin (p.6)</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={runValidation}
              className="flex-1 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              {pendingBtn === 'validate' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {pendingBtn === 'validate' ? 'Validating...' : 'Validate Format'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={saveDeck}
              className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              {pendingBtn === 'save_deck' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {pendingBtn === 'save_deck' ? 'Saving Folder...' : 'Save Folder'}
            </button>
          </div>

          {valid !== null && (
            <div
              className={`p-3 rounded-lg border text-xs space-y-1 ${
                valid ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                {valid ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                {valid ? `Deck is legal for ${format.toUpperCase()}!` : 'Format check findings:'}
              </div>
              {issues.map((iss, idx) => (
                <div key={idx}>
                  <span className="font-mono text-amber-300">[CR {iss.ruleId}]</span> {iss.message}
                </div>
              ))}
            </div>
          )}

          {/* Stacked Card Contents for Selected Folder Section */}
          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
            {folderTab === 'main' &&
              (groupedMain.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-lg">
                  This folder's Main Deck is empty. Click "+ Attach" or "+4" on cards to the left!
                </div>
              ) : (
                groupedMain.map(({ cardId, count }) => (
                  <div
                    key={cardId}
                    className="flex items-center justify-between text-xs bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800"
                  >
                    <span className="truncate font-medium text-slate-100">
                      <span className="text-amber-300 font-bold mr-1.5">G{cardMap[cardId]?.grade ?? '?'}</span>
                      {cardMap[cardId]?.name ?? cardId}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => removeOneFromMain(cardId)}
                        className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center font-mono font-bold text-cyan-300">x{count}</span>
                      <button
                        type="button"
                        onClick={() => attachToMain(cardId, 1)}
                        className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))
              ))}

            {folderTab === 'ride' &&
              (groupedRide.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-lg">
                  {format === 'v-premium' || format === 'premium-extreme'
                    ? `${format.toUpperCase()} does not use a Ride Deck (Fighter's Rules).`
                    : format === 'standard'
                      ? 'Click "+Ride" on a Grade 0, 1, 2, 3 unit + Energy Generator Crest (5 cards total).'
                      : 'Optional in Premium: click "+Ride" on 4+ units (and Crest if using one).'}
                </div>
              ) : (
                groupedRide.map(({ cardId, count }) => (
                  <div
                    key={cardId}
                    className="flex items-center justify-between text-xs bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-indigo-500/30"
                  >
                    <span>
                      <strong className="text-indigo-300 mr-1.5">G{cardMap[cardId]?.grade ?? '?'}</strong>
                      {cardMap[cardId]?.name ?? cardId} {count > 1 ? `(x${count})` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRideIds(rideIds.filter((id) => id !== cardId))}
                      className="text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              ))}

            {folderTab === 'crest' && (
              <div className="space-y-3 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-indigo-500/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-indigo-300">Ride Deck Crest (Standard 5th Slot)</div>
                      <div className="text-[10px] text-slate-400">
                        Starts face up in your Crest Zone at setup. Required in Standard (e.g. Energy Generator).
                      </div>
                    </div>
                    {format !== 'v-premium' &&
                      format !== 'premium-extreme' &&
                      energyGenCard &&
                      !rideIds.includes(energyGenCard.id) && (
                        <button
                          type="button"
                          onClick={() => attachCrest(energyGenCard)}
                          className="px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold shrink-0"
                        >
                          + Energy Generator
                        </button>
                      )}
                  </div>
                  {rideCrestIds.length === 0 ? (
                    <div className="text-[11px] text-slate-500 italic py-1">
                      {format === 'v-premium' || format === 'premium-extreme'
                        ? `Ride Deck Crests are not used in ${format.toUpperCase()}.`
                        : 'No Ride Deck Crest attached yet. Filter by "Crests" on the left or click "+ Energy Generator".'}
                    </div>
                  ) : (
                    rideCrestIds.map((cardId) => (
                      <div
                        key={cardId}
                        className="flex items-center justify-between bg-indigo-950/40 px-2.5 py-1.5 rounded border border-indigo-400/40"
                      >
                        <span>
                          <strong className="text-indigo-200 mr-1.5">RIDE CREST</strong>
                          {cardMap[cardId]?.name ?? cardId}
                        </span>
                        <button
                          type="button"
                          onClick={() => setRideIds(rideIds.filter((id) => id !== cardId))}
                          className="text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-purple-500/30 space-y-2">
                  <div>
                    <div className="font-bold text-purple-300">Linked / Stride Deckset Crests</div>
                    <div className="text-[10px] text-slate-400">
                      Attach Crests like Shiranui &quot;Oboro&quot; here. Ride-line Crests link automatically for{' '}
                      <code>getCrest</code>; standalone Crests start face up in your Crest Zone.
                    </div>
                  </div>
                  {crestIds.length === 0 ? (
                    <div className="text-[11px] text-slate-500 italic py-1">
                      No linked Crests yet. Click &quot;Attach Crest&quot; on any Crest card on the left.
                    </div>
                  ) : (
                    crestIds.map((cardId) => (
                      <div
                        key={cardId}
                        className="flex items-center justify-between bg-purple-950/40 px-2.5 py-1.5 rounded border border-purple-400/40"
                      >
                        <span>
                          <strong className="text-purple-200 mr-1.5">CREST</strong>
                          {cardMap[cardId]?.name ?? cardId}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCrestIds(crestIds.filter((id) => id !== cardId))}
                          className="text-slate-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {folderTab === 'g' &&
              (groupedG.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center border border-dashed border-slate-800 rounded-lg">
                  {format === 'v-premium'
                    ? 'V-Premium does not use a G-Deck.'
                    : format === 'standard'
                      ? 'In Standard, a G-Deck is only allowed with a Stride Deckset Ride Deck Crest.'
                      : 'Click "Attach to G-Deck" on Grade 4 G-Units / G-Guardians (max 16).'}
                </div>
              ) : (
                groupedG.map(({ cardId, count }) => (
                  <div
                    key={cardId}
                    className="flex items-center justify-between text-xs bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-amber-500/30"
                  >
                    <span>
                      <strong className="text-amber-300 mr-1.5">G4</strong>
                      {cardMap[cardId]?.name ?? cardId} (x{count})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const idx = gIds.lastIndexOf(cardId);
                        if (idx >= 0) setGIds(gIds.filter((_, i) => i !== idx));
                      }}
                      className="text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              ))}
          </div>
        </div>
      </div>

      {/* Quick Card Entry / AI Scan Modal inside Deck Builder */}
      {cardModalOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white">
                {cardStep === 'choose'
                  ? `${uploadedFiles.length} Card Image(s) Uploaded — Choose Method`
                  : 'Enter New Card Manually'}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setScreen('symbols')}
                  className="px-2 py-1 rounded bg-amber-500/15 border border-amber-500/30 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <BookOpen className="w-3 h-3" /> Symbols
                </button>
                <button type="button" onClick={() => setCardModalOpen(false)} className="text-slate-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {cardStep === 'choose' && uploadedFiles.length > 0 ? (
              <div className="space-y-4">
                <div className="flex gap-2 overflow-x-auto bg-slate-950/70 p-3 rounded-xl border border-slate-800">
                  {uploadedFiles.map((item, idx) => (
                    <div key={idx} className="shrink-0 w-24 space-y-1 text-center">
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="w-24 h-32 object-contain rounded border border-slate-700"
                      />
                      <div className="text-[10px] text-slate-300 truncate">{item.file.name}</div>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-slate-300">
                  Choose <strong>AI Scan</strong> to spawn <strong>{uploadedFiles.length} parallel AI agent(s) (1 AI per card)</strong> with automatic software CR 4.59 validation & rescan reporting, or <strong>Enter Manually</strong>.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSwitchToManualAfterUpload}
                    className="p-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-left space-y-1 border border-slate-600"
                  >
                    <div className="text-xs font-bold text-white flex items-center gap-1.5">
                      {pendingBtn === 'qc_upload_only' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5 text-emerald-400" />}
                      Enter Manually
                    </div>
                    <div className="text-[11px] text-slate-300">Type Name, Grade, Power & Skills</div>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleQuickAiScanAll}
                    className="p-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-left space-y-1 border border-indigo-400"
                  >
                    <div className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      {uploadedFiles.length > 1 ? `AI Scan All (${uploadedFiles.length})` : 'AI Scan Image (1 AI)'}
                    </div>
                    <div className="text-[11px] text-indigo-100">
                      1 AI per card • software CR 4.59 verifier
                    </div>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                {uploadedFiles[0] && (
                  <div className="flex items-center gap-3 bg-slate-950/70 p-2 rounded-lg border border-slate-800">
                    <img src={uploadedFiles[0].previewUrl} alt="preview" className="w-12 h-16 object-contain rounded" />
                    <span className="text-slate-300 truncate">{uploadedFiles[0].file.name}</span>
                  </div>
                )}
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-400">Card Name</label>
                  <input
                    value={qcName}
                    onChange={(e) => setQcName(e.target.value)}
                    placeholder="e.g. Blaster Blade"
                    className="mt-1 w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-400">Grade</label>
                    <select
                      value={qcGrade}
                      onChange={(e) => setQcGrade(Number(e.target.value))}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    >
                      {[0, 1, 2, 3, 4].map((g) => (
                        <option key={g} value={g}>G{g}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-400">Power</label>
                    <input
                      type="number"
                      step={1000}
                      value={qcPower}
                      onChange={(e) => setQcPower(Number(e.target.value) || 0)}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-400">Shield</label>
                    <select
                      value={qcShield === null ? 'none' : String(qcShield)}
                      onChange={(e) => setQcShield(e.target.value === 'none' ? null : Number(e.target.value))}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    >
                      <option value="none">None</option>
                      <option value="0">0 (PG)</option>
                      <option value="5000">5000</option>
                      <option value="10000">10000</option>
                      <option value="15000">15000</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-400">Nation (Blank = Nationless)</label>
                    <select
                      value={qcNation}
                      onChange={(e) => setQcNation(e.target.value)}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    >
                      <option value="">None (Any Deck / FR p.11)</option>
                      {['Keter Sanctuary', 'Dragon Empire', 'Dark States', 'Brandt Gate', 'Stoicheia', 'Lyrical Monasterio', 'Touken Ranbu', 'Buddyfight', 'CoroCoro', 'Cray Elemental'].map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-400">Clan (Blank = Clanless)</label>
                    <input
                      value={qcClan}
                      onChange={(e) => setQcClan(e.target.value)}
                      placeholder="Blank for Nation-only"
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-400">Card Main Type</label>
                    <select
                      value={qcMainType}
                      onChange={(e) => setQcMainType(e.target.value as CardDefinition['mainType'])}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    >
                      <option value="unit">Unit</option>
                      <option value="order">Order</option>
                      <option value="rideDeckCrest">Ride Deck Crest</option>
                      <option value="crest">Crest</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase text-slate-400">Format Era Icon</label>
                    <select
                      value={qcEraIcon ?? ''}
                      onChange={(e) => setQcEraIcon(e.target.value === '' ? null : (e.target.value as CardDefinition['eraIcon']))}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                    >
                      <option value="">Unset / All Formats</option>
                      <option value="D">[D] Standard</option>
                      <option value="V">[V] V-Premium</option>
                      <option value="G">[G] Legacy G</option>
                      <option value="OG">[OG] Original</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-400">Additional Names (comma-separated, CR 2.1.2)</label>
                  <input
                    value={qcAdditionalNames}
                    onChange={(e) => setQcAdditionalNames(e.target.value)}
                    placeholder="e.g. Blaster Blade"
                    className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                  />
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-slate-200">
                  <label className="inline-flex items-center gap-1"><input type="checkbox" checked={qcIsSentinel} onChange={(e) => setQcIsSentinel(e.target.checked)} className="accent-cyan-500" /> Sentinel</label>
                  <label className="inline-flex items-center gap-1"><input type="checkbox" checked={qcIsRegalisPiece} onChange={(e) => setQcIsRegalisPiece(e.target.checked)} className="accent-amber-500" /> Regalis (≤1)</label>
                  <label className="inline-flex items-center gap-1"><input type="checkbox" checked={qcIsAceUnit} onChange={(e) => setQcIsAceUnit(e.target.checked)} className="accent-rose-500" /> Ace Unit (≤1)</label>
                  <label className="inline-flex items-center gap-1"><input type="checkbox" checked={qcIsFlag} onChange={(e) => setQcIsFlag(e.target.checked)} className="accent-purple-500" /> Flag (≤1)</label>
                  <label className="inline-flex items-center gap-1"><input type="checkbox" checked={qcGrantsEnergyGenerator} onChange={(e) => setQcGrantsEnergyGenerator(e.target.checked)} className="accent-emerald-500" /> Energy Gen</label>
                  <label className="inline-flex items-center gap-1"><input type="checkbox" checked={qcEnablesStrideInStandard} onChange={(e) => setQcEnablesStrideInStandard(e.target.checked)} className="accent-indigo-500" /> Std Stride Crest</label>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-400">Trigger Type</label>
                  <select
                    value={qcTrigger ?? 'none'}
                    onChange={(e) => setQcTrigger(e.target.value === 'none' ? null : (e.target.value as CardDefinition['triggerIcon']))}
                    className="mt-1 w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white"
                  >
                    <option value="none">None (Normal Unit)</option>
                    <option value="critical">Critical</option>
                    <option value="draw">Draw</option>
                    <option value="front">Front</option>
                    <option value="heal">Heal</option>
                    <option value="over">OverTrigger</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase text-slate-400">Skill Text</label>
                  <textarea
                    value={qcText}
                    onChange={(e) => setQcText(e.target.value)}
                    rows={3}
                    placeholder="[AUTO](VC/RC): When placed, draw a card."
                    className="mt-1 w-full p-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCreateQuickCard}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5"
                >
                  {pendingBtn === 'qc_save' && <Loader2 className="w-4 h-4 animate-spin" />}
                  {pendingBtn === 'qc_save' ? 'Creating Card...' : 'Create Card & Add to Card Pool'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
