import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  FolderPlus,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { CardDefinition, GameFormat } from '@vanguard/schema';
import type { DeckValidationSummary, TournamentPrepConfig } from '@vanguard/protocol';

interface AdminDeckList {
  id: string;
  name: string;
  format: GameFormat;
  mainDeckIds: string[];
  rideDeckIds: string[];
  gDeckIds: string[];
  crestIds?: string[];
  tournamentPrep?: TournamentPrepConfig;
}

interface ValidationIssue {
  ruleId: string;
  severity: 'error' | 'warning';
  message: string;
}

function groupIds(ids: string[]): Array<{ cardId: string; count: number }> {
  const m = new Map<string, number>();
  for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
  return [...m.entries()].map(([cardId, count]) => ({ cardId, count }));
}

export const AdminDeckBuilder: React.FC = () => {
  const [cards, setCards] = useState<CardDefinition[]>([]);
  const [decks, setDecks] = useState<AdminDeckList[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [selectedDeckId, setSelectedDeckId] = useState<string>('custom-new');
  const [deckName, setDeckName] = useState<string>('My Admin Deck Folder');
  const [format, setFormat] = useState<GameFormat>('premium');
  const [mainIds, setMainIds] = useState<string[]>([]);
  const [rideIds, setRideIds] = useState<string[]>([]);
  const [gIds, setGIds] = useState<string[]>([]);
  const [crestIds, setCrestIds] = useState<string[]>([]);
  const [tournamentPrep, setTournamentPrep] = useState<TournamentPrepConfig>({
    mainSleeveLayers: 2,
    mainSleeveStyle: 'opaque-mini',
    mainSleeveColor: 'blue',
    rideGSleeveColor: 'red',
    rideGSleeveDifferentFromMain: true,
    energyTracker: 'energyCards10',
    playmatApproved: true,
    mermaidRefPrinted: false,
  });
  const [prepOpen, setPrepOpen] = useState(false);
  const [folderTab, setFolderTab] = useState<'main' | 'ride' | 'crest' | 'g'>('main');

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderFormat, setNewFolderFormat] = useState<GameFormat>('standard');

  const [query, setQuery] = useState('');
  const [deckSearch, setDeckSearch] = useState('');
  const [deckFormatFilter, setDeckFormatFilter] = useState<string>('all');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [valid, setValid] = useState<boolean | null>(null);
  const [summary, setSummary] = useState<DeckValidationSummary | null>(null);
  const [issues, setIssues] = useState<ValidationIssue[]>([]);

  const loadCatalog = useCallback(async (selectId?: string) => {
    setLoading(true);
    try {
      const res = await fetch('/api/catalog');
      const data = (await res.json()) as { cards: CardDefinition[]; decks: AdminDeckList[] };
      setCards(data.cards ?? []);
      setDecks(data.decks ?? []);
      const target =
        (selectId ? data.decks.find((d) => d.id === selectId) : undefined) ??
        data.decks.find((d) => d.id === selectedDeckId) ??
        data.decks[0];
      if (target && (selectId || selectedDeckId === 'custom-new')) {
        setSelectedDeckId(target.id);
        setDeckName(target.name);
        setFormat(target.format);
        setMainIds([...target.mainDeckIds]);
        setRideIds([...(target.rideDeckIds ?? [])]);
        setGIds([...(target.gDeckIds ?? [])]);
        setCrestIds([...(target.crestIds ?? [])]);
        if (target.tournamentPrep) setTournamentPrep(target.tournamentPrep);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedDeckId]);

  useEffect(() => {
    void loadCatalog();
  }, []);

  const cardMap = useMemo(() => {
    const m: Record<string, CardDefinition> = {};
    for (const c of cards) m[c.id] = c;
    return m;
  }, [cards]);

  const attachedMainCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const id of mainIds) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [mainIds]);

  const filteredDecks = useMemo(() => {
    const q = deckSearch.trim().toLowerCase();
    return decks.filter((d) => {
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
  }, [decks, deckSearch, deckFormatFilter, cardMap]);

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((c) => {
      if (gradeFilter === 'crest') {
        if (c.mainType !== 'crest' && c.mainType !== 'rideDeckCrest') return false;
      } else if (gradeFilter !== 'all' && String(c.grade) !== gradeFilter) {
        return false;
      }
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q && !`${c.name} ${c.clan ?? ''} ${c.nation ?? ''} ${c.verbatimText}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [cards, query, gradeFilter, statusFilter]);

  const selectFolder = (d: AdminDeckList) => {
    setSelectedDeckId(d.id);
    setDeckName(d.name);
    setFormat(d.format);
    setMainIds([...d.mainDeckIds]);
    setRideIds([...(d.rideDeckIds ?? [])]);
    setGIds([...(d.gDeckIds ?? [])]);
    setCrestIds([...(d.crestIds ?? [])]);
    if (d.tournamentPrep) setTournamentPrep(d.tournamentPrep);
    setFolderTab('main');
    setValid(null);
    setIssues([]);
  };

  const handleCreateFolder = async () => {
    const name = newFolderName.trim() || `New ${newFolderFormat.toUpperCase()} Deck`;
    const newId = `deck-${Date.now().toString(36)}`;
    setBusyKey('create');
    try {
      const deck: AdminDeckList = {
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
        body: JSON.stringify(deck),
      });
      if (res.ok) {
        setCreatingFolder(false);
        setNewFolderName('');
        setSelectedDeckId(newId);
        setDeckName(name);
        setFormat(newFolderFormat);
        setMainIds([]);
        setRideIds([]);
        setGIds([]);
        setCrestIds([]);
        setFolderTab('main');
        setValid(null);
        setIssues([]);
        await loadCatalog(newId);
        setStatusMsg({ kind: 'ok', text: `Created deck folder "${name}"! Select cards on the left to add them.` });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteFolder = async (deckId: string) => {
    setBusyKey(`del_${deckId}`);
    try {
      const res = await fetch(`/api/decks/${deckId}`, { method: 'DELETE' });
      if (res.ok) {
        setStatusMsg({ kind: 'ok', text: 'Deleted deck folder.' });
        const nextList = decks.filter((d) => d.id !== deckId);
        if (nextList[0]) selectFolder(nextList[0]);
        else {
          setSelectedDeckId('custom-new');
          setMainIds([]);
          setRideIds([]);
          setGIds([]);
          setCrestIds([]);
        }
        await loadCatalog();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveFolder = async () => {
    setBusyKey('save');
    try {
      const id = selectedDeckId === 'custom-new' ? `deck-${Date.now().toString(36)}` : selectedDeckId;
      const deck: AdminDeckList = {
        id,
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
        const vd = (await valRes.json()) as { valid: boolean; issues: ValidationIssue[]; summary?: DeckValidationSummary };
        setValid(vd.valid);
        setIssues(vd.issues);
        if (vd.summary) setSummary(vd.summary);
      }
      if (saveRes.ok) {
        setSelectedDeckId(id);
        await loadCatalog(id);
        setStatusMsg({ kind: 'ok', text: `Saved deck folder "${deck.name}" — now ready to play in the Game Client!` });
      }
    } finally {
      setBusyKey(null);
    }
  };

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
          const vd = (await res.json()) as { valid: boolean; issues: ValidationIssue[]; summary?: DeckValidationSummary };
          setValid(vd.valid);
          setIssues(vd.issues);
          if (vd.summary) setSummary(vd.summary);
        }
      } catch {
        // ignore transient network errors
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [selectedDeckId, deckName, format, mainIds, rideIds, gIds, crestIds, tournamentPrep, cards.length]);

  const handleValidate = async () => {
    setBusyKey('validate');
    try {
      const res = await fetch('/api/decks/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deck: { id: selectedDeckId, name: deckName, format, mainDeckIds: mainIds, rideDeckIds: rideIds, gDeckIds: gIds, crestIds, tournamentPrep },
          strictMode: false,
        }),
      });
      if (res.ok) {
        const vd = (await res.json()) as { valid: boolean; issues: ValidationIssue[]; summary?: DeckValidationSummary };
        setValid(vd.valid);
        setIssues(vd.issues);
        if (vd.summary) setSummary(vd.summary);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const attachMain = (cardId: string, copies = 1) => {
    const next = [...mainIds];
    for (let i = 0; i < copies; i++) next.push(cardId);
    setMainIds(next);
  };

  const removeMain = (cardId: string) => {
    const idx = mainIds.lastIndexOf(cardId);
    if (idx >= 0) setMainIds(mainIds.filter((_, i) => i !== idx));
  };

  const groupedMain = useMemo(() => groupIds(mainIds), [mainIds]);
  const groupedRide = useMemo(() => groupIds(rideIds), [rideIds]);
  const groupedG = useMemo(() => groupIds(gIds), [gIds]);
  const rideCrestIds = useMemo(
    () => rideIds.filter((id) => cardMap[id]?.mainType === 'rideDeckCrest'),
    [rideIds, cardMap],
  );
  const energyGenCard = useMemo(
    () =>
      cards.find(
        (c) =>
          c.mainType === 'rideDeckCrest' &&
          (c.grantsEnergyGenerator || c.name.trim().toLowerCase() === 'energy generator'),
      ),
    [cards],
  );
  const attachCrest = (c: CardDefinition) => {
    if (c.mainType === 'rideDeckCrest') {
      if (format === 'v-premium' || format === 'premium-extreme') return;
      if (!rideIds.includes(c.id)) setRideIds([...rideIds, c.id]);
    } else {
      if (!crestIds.includes(c.id)) setCrestIds([...crestIds, c.id]);
    }
    setFolderTab('crest');
  };

  return (
    <div className="max-w-7xl mx-auto w-full p-6 space-y-5">
      {/* Deck Folders Strip */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">Deck Folders ({filteredDecks.length}/{decks.length})</h2>
            <span className="text-xs text-slate-400">— create folders here & pick cards from your Admin list</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                value={deckSearch}
                onChange={(e) => setDeckSearch(e.target.value)}
                placeholder="Search all decks..."
                className="pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white w-48"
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
              onClick={() => void loadCatalog()}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(!creatingFolder)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow"
            >
              <FolderPlus className="w-4 h-4" /> + New Deck Folder
            </button>
          </div>
        </div>

        {creatingFolder && (
          <div className="p-3 rounded-xl bg-slate-950 border border-emerald-500/40 flex flex-wrap items-center gap-2">
            <input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name (e.g. Shiranui Dominate Deck)..."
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
              disabled={busyKey !== null}
              onClick={() => void handleCreateFolder()}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1"
            >
              {busyKey === 'create' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Create Folder
            </button>
          </div>
        )}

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
                role="button"
                tabIndex={0}
                onClick={() => selectFolder(d)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') selectFolder(d);
                }}
                className={`min-w-52 p-3 rounded-xl border text-left transition shrink-0 flex flex-col justify-between gap-1.5 cursor-pointer ${
                  active ? 'bg-cyan-950/60 border-cyan-400 shadow-lg' : 'bg-slate-950/70 border-slate-800 hover:border-slate-600'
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
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteFolder(d.id);
                      }}
                      className="text-slate-500 hover:text-rose-400"
                      title="Delete custom folder"
                    >
                      {busyKey === `del_${d.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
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
          className={`px-4 py-2 rounded-xl border text-xs flex items-center justify-between ${
            statusMsg.kind === 'err'
              ? 'bg-rose-950/60 border-rose-500/40 text-rose-200'
              : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
          }`}
        >
          <span>{statusMsg.text}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="underline ml-3">dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: All Cards in Admin Card List */}
        <div className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">All Cards ({filteredCards.length})</h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, clan, text..."
                  className="pl-8 pr-2.5 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white w-48"
                />
              </div>
              <select
                value={gradeFilter}
                onChange={(e) => setGradeFilter(e.target.value)}
                className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white"
              >
                <option value="all">All Grades</option>
                {[0, 1, 2, 3, 4].map((g) => (
                  <option key={g} value={String(g)}>G{g}</option>
                ))}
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[60vh] overflow-y-auto pr-1">
            {filteredCards.map((c) => {
              const qty = attachedMainCounts.get(c.id) ?? 0;
              return (
                <div key={c.id} className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-xs text-white truncate flex items-center gap-1">
                        {c.status === 'verified' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <Wrench className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        )}
                        <span className="truncate">{c.name}</span>
                        {c.eraIcon && (
                          <span className="px-1 rounded bg-teal-900/60 text-teal-200 text-[9px] font-black shrink-0">[{c.eraIcon}]</span>
                        )}
                        {(c.mainType === 'rideDeckCrest' || c.mainType === 'crest') && (
                          <span className="px-1 rounded bg-indigo-900/60 text-indigo-200 text-[9px] font-black shrink-0">
                            {c.mainType === 'rideDeckCrest' ? 'RIDE CREST' : 'CREST'}
                          </span>
                        )}
                        {c.isRegalisPiece && (
                          <span className="px-1 rounded bg-amber-900/60 text-amber-200 text-[9px] font-black shrink-0">REG</span>
                        )}
                        {(c.isAceUnit || c.specialIcon === 'aceUnit') && (
                          <span className="px-1 rounded bg-rose-900/60 text-rose-200 text-[9px] font-black shrink-0">ACE</span>
                        )}
                        {c.isFlag && (
                          <span className="px-1 rounded bg-purple-900/60 text-purple-200 text-[9px] font-black shrink-0">FLAG</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        G{c.grade} • {c.power.toLocaleString()} PWR • {c.nation ?? c.clan ?? 'Unit'}
                        {c.triggerIcon ? ` • [${c.triggerIcon.toUpperCase()}]` : ''}
                      </div>
                    </div>
                    {qty > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200 text-[10px] font-black shrink-0">
                        ×{qty}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {c.mainType === 'rideDeckCrest' || c.mainType === 'crest' ? (
                      <button
                        type="button"
                        disabled={c.mainType === 'rideDeckCrest' && (format === 'v-premium' || format === 'premium-extreme')}
                        onClick={() => attachCrest(c)}
                        className="px-2.5 py-1 rounded bg-purple-700 hover:bg-purple-600 disabled:opacity-40 text-white text-[11px] font-bold inline-flex items-center gap-0.5"
                      >
                        <Plus className="w-3 h-3" /> {c.mainType === 'rideDeckCrest' ? 'Attach Ride Crest' : 'Attach Crest'}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => attachMain(c.id, 1)}
                          className="px-2 py-1 rounded bg-cyan-700 hover:bg-cyan-600 text-white text-[11px] font-bold inline-flex items-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" /> Main
                        </button>
                        <button
                          type="button"
                          onClick={() => attachMain(c.id, 4)}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-200 text-[11px] font-bold"
                        >
                          +4
                        </button>
                        {format !== 'v-premium' && format !== 'premium-extreme' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRideIds([...rideIds, c.id]);
                              setFolderTab('ride');
                            }}
                            className="px-2 py-1 rounded bg-sky-900/70 hover:bg-sky-800 text-sky-100 text-[11px] font-bold"
                          >
                            +Ride
                          </button>
                        )}
                        {format !== 'v-premium' && c.subType === 'G' && (
                          <button
                            type="button"
                            disabled={gIds.length >= 16}
                            onClick={() => {
                              setGIds([...gIds, c.id]);
                              setFolderTab('g');
                            }}
                            className="px-2 py-1 rounded bg-amber-900/70 hover:bg-amber-800 disabled:opacity-40 text-amber-100 text-[11px] font-bold"
                          >
                            +G-Zone
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Active Folder Editor */}
        <div className="lg:col-span-5 bg-slate-900/70 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
          <div className="space-y-2">
            <input
              value={deckName}
              onChange={(e) => setDeckName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm font-bold text-white"
              placeholder="Deck Folder Name"
            />
            <div className="flex items-center gap-2">
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as GameFormat)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
              >
                <option value="standard">Standard – Nation Fight ([D])</option>
                <option value="v-premium">V Premium – Clan Fight ([V])</option>
                <option value="premium">Premium – Clan Fight (All)</option>
                <option value="premium-extreme">Premium – Extreme Fight (Mixed)</option>
              </select>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleValidate()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-bold"
              >
                Validate
              </button>
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleSaveFolder()}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1"
              >
                {busyKey === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save Folder
              </button>
            </div>
          </div>

          <div className="flex gap-1.5 border-b border-slate-800 pb-2">
            <button
              type="button"
              onClick={() => setFolderTab('main')}
              className={`px-3 py-1 rounded-lg text-xs font-bold ${folderTab === 'main' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300'}`}
            >
              Main ({mainIds.length}/50)
            </button>
            {format !== 'v-premium' && format !== 'premium-extreme' && (
              <button
                type="button"
                onClick={() => setFolderTab('ride')}
                className={`px-3 py-1 rounded-lg text-xs font-bold ${folderTab === 'ride' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
              >
                Ride ({rideIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setFolderTab('crest')}
              className={`px-3 py-1 rounded-lg text-xs font-bold ${folderTab === 'crest' ? 'bg-purple-600 text-white' : 'bg-slate-800 text-slate-300'}`}
            >
              Crest ({rideCrestIds.length + crestIds.length})
            </button>
            {format !== 'v-premium' && (
              <button
                type="button"
                onClick={() => setFolderTab('g')}
                className={`px-3 py-1 rounded-lg text-xs font-bold ${folderTab === 'g' ? 'bg-amber-600 text-slate-950' : 'bg-slate-800 text-slate-300'}`}
              >
                G-Zone ({gIds.length}/{summary?.maxGCount ?? 16})
              </button>
            )}
          </div>

          {summary && (
            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-2.5 space-y-1 text-[10px]">
              <div className="grid grid-cols-3 gap-1">
                <span className={`px-1.5 py-0.5 rounded border ${summary.mainCount === summary.expectedMainCount ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Main {summary.mainCount}/{summary.expectedMainCount}
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.triggerCount === 16 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Trig {summary.triggerCount}/16
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.sentinelCount <= 4 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  PG {summary.sentinelCount}/4
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.healCount <= 4 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Heal {summary.healCount}/4
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.overCount <= 1 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  Over {summary.overCount}/1
                </span>
                <span className={`px-1.5 py-0.5 rounded border ${summary.regalisCount <= 1 && summary.aceCount <= 1 && summary.flagCount <= 1 ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200' : 'bg-rose-950/40 border-rose-500/40 text-rose-200'}`}>
                  R{summary.regalisCount}/A{summary.aceCount}/F{summary.flagCount}
                </span>
              </div>
              {format === 'standard' && (
                <div className="text-slate-300 flex flex-wrap gap-2">
                  <span>Crit {summary.criticalCount}/8</span>
                  <span>Draw {summary.drawCount}/8</span>
                  <span>Front {summary.frontCount}/8</span>
                  <span>Energy Gen: <strong className={summary.hasEnergyGenerator ? 'text-emerald-300' : 'text-amber-300'}>{summary.hasEnergyGenerator ? 'Yes' : 'No'}</strong></span>
                </div>
              )}
              <div className="text-slate-400">
                Ride: {summary.expectedRideLabel} • Crest: {summary.rideCrestCount ?? rideCrestIds.length} ride / {summary.crestCount ?? crestIds.length} skill • Era: {summary.eraMismatches === 0 ? 'OK' : `${summary.eraMismatches} bad`}
              </div>
              {((summary.mermaidTextCards?.length ?? 0) > 0 || (summary.errataCards?.length ?? 0) > 0) && (
                <div className="flex flex-wrap gap-1.5">
                  {(summary.mermaidTextCards?.length ?? 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-fuchsia-950/60 border border-fuchsia-500/40 text-fuchsia-200">
                      Mermaid PDF Ref ({summary.mermaidTextCards!.length})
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
                className="text-[10px] font-bold text-cyan-300 underline"
              >
                {prepOpen ? 'Hide' : 'Configure'} Sleeves &amp; Tournament Prep (pp.6–11)
              </button>
              {prepOpen && (
                <div className="p-2 rounded-lg bg-slate-900 border border-slate-700 grid grid-cols-2 gap-1.5 text-[10px]">
                  <select
                    value={tournamentPrep.mainSleeveLayers}
                    onChange={(e) => setTournamentPrep({ ...tournamentPrep, mainSleeveLayers: Number(e.target.value) })}
                    className="px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white"
                  >
                    <option value={1}>1 Layer</option>
                    <option value={2}>2 Layers</option>
                    <option value={3}>3 Layers (Max)</option>
                    <option value={4}>4 Layers (Bad)</option>
                  </select>
                  <select
                    value={tournamentPrep.mainSleeveStyle}
                    onChange={(e) =>
                      setTournamentPrep({
                        ...tournamentPrep,
                        mainSleeveStyle: e.target.value as TournamentPrepConfig['mainSleeveStyle'],
                      })
                    }
                    className="px-1.5 py-1 rounded bg-slate-950 border border-slate-700 text-white"
                  >
                    <option value="opaque-mini">Opaque Mini (OK)</option>
                    <option value="clear-only">Clear Only (Bad)</option>
                    <option value="regular-only">Regular Only (Bad)</option>
                    <option value="opaque-over-patterned">Opaque/Pattern (Bad)</option>
                    <option value="card-loader">Card Loader (Bad)</option>
                  </select>
                  <label className="inline-flex items-center gap-1 text-slate-300 col-span-2">
                    <input
                      type="checkbox"
                      checked={tournamentPrep.rideGSleeveDifferentFromMain}
                      onChange={(e) => setTournamentPrep({ ...tournamentPrep, rideGSleeveDifferentFromMain: e.target.checked })}
                    />
                    Ride/G/Crest sleeves differ from Main Deck (p.10)
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5 max-h-[45vh] overflow-y-auto pr-1">
            {folderTab === 'crest' ? (
              <div className="space-y-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-indigo-500/30 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-indigo-300">Ride Deck Crest (Standard 5th Slot)</div>
                      <div className="text-[10px] text-slate-400">Starts face up in Crest Zone (e.g. Energy Generator).</div>
                    </div>
                    {format !== 'v-premium' && format !== 'premium-extreme' && energyGenCard && !rideIds.includes(energyGenCard.id) && (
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
                    <div className="text-[11px] text-slate-500 italic">None attached yet.</div>
                  ) : (
                    rideCrestIds.map((cardId) => (
                      <div key={cardId} className="flex items-center justify-between bg-indigo-950/40 px-2.5 py-1.5 rounded border border-indigo-400/40">
                        <span className="truncate"><strong className="text-indigo-200 mr-1.5">RIDE CREST</strong>{cardMap[cardId]?.name ?? cardId}</span>
                        <button type="button" onClick={() => setRideIds(rideIds.filter((id) => id !== cardId))} className="text-slate-400 hover:text-rose-400">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
                <div className="p-2.5 rounded-lg bg-slate-950/70 border border-purple-500/30 space-y-2">
                  <div>
                    <div className="font-bold text-purple-300">Linked / Stride Deckset Crests</div>
                    <div className="text-[10px] text-slate-400">Ride-line crests link for <code>getCrest</code>; standalone crests start face up in Crest Zone.</div>
                  </div>
                  {crestIds.length === 0 ? (
                    <div className="text-[11px] text-slate-500 italic">None attached yet.</div>
                  ) : (
                    crestIds.map((cardId) => (
                      <div key={cardId} className="flex items-center justify-between bg-purple-950/40 px-2.5 py-1.5 rounded border border-purple-400/40">
                        <span className="truncate"><strong className="text-purple-200 mr-1.5">CREST</strong>{cardMap[cardId]?.name ?? cardId}</span>
                        <button type="button" onClick={() => setCrestIds(crestIds.filter((id) => id !== cardId))} className="text-slate-400 hover:text-rose-400">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (folderTab === 'main' ? groupedMain : folderTab === 'ride' ? groupedRide : groupedG).length === 0 ? (
              <div className="text-xs text-slate-500 text-center py-8 border border-dashed border-slate-800 rounded-xl">
                No cards in this folder tab yet. Click <strong>+ Main / +Ride / +G-Zone</strong> on the left!
              </div>
            ) : (
              (folderTab === 'main' ? groupedMain : folderTab === 'ride' ? groupedRide : groupedG).map((grp) => {
                const card = cardMap[grp.cardId];
                return (
                  <div
                    key={grp.cardId}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-amber-300 mr-1.5">G{card?.grade ?? '?'}</span>
                      <span className="text-white truncate">{card?.name ?? grp.cardId}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (folderTab === 'main') removeMain(grp.cardId);
                          else if (folderTab === 'ride') {
                            const idx = rideIds.lastIndexOf(grp.cardId);
                            if (idx >= 0) setRideIds(rideIds.filter((_, i) => i !== idx));
                          } else {
                            const idx = gIds.lastIndexOf(grp.cardId);
                            if (idx >= 0) setGIds(gIds.filter((_, i) => i !== idx));
                          }
                        }}
                        className="p-1 rounded bg-slate-800 hover:bg-rose-900/70 text-slate-200"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-5 text-center font-black text-cyan-300">{grp.count}</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (folderTab === 'main') attachMain(grp.cardId, 1);
                          else if (folderTab === 'ride') setRideIds([...rideIds, grp.cardId]);
                          else if (gIds.length < 16) setGIds([...gIds, grp.cardId]);
                        }}
                        className="p-1 rounded bg-slate-800 hover:bg-emerald-900/70 text-slate-200"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {valid !== null && (
            <div
              className={`p-3 rounded-xl border text-xs space-y-1 ${
                valid
                  ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                  : 'bg-amber-950/35 border-amber-500/40 text-amber-100'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                {valid ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <AlertTriangle className="w-4 h-4 text-amber-400" />}
                {valid ? 'Deck passes validation!' : `${issues.length} validation note(s)`}
              </div>
              {issues.slice(0, 6).map((iss, idx) => (
                <div key={idx} className="text-[11px] opacity-90">• [{iss.ruleId}] {iss.message}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
