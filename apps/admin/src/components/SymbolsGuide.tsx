import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, Loader2, Search, ShieldAlert, ShieldCheck } from 'lucide-react';

interface SymbolRefItem {
  symbol: string;
  name: string;
  ruleId: string;
  badgeColor: string;
  summary: string;
  details: string;
}

interface SymbolRefSection {
  id: string;
  title: string;
  subtitle: string;
  items: SymbolRefItem[];
}

interface NationRow {
  primary: string;
  legacy: string | null;
  clans: string[];
}

interface FightersRulesPayload {
  sourceUrl: string;
  lastUpdated: string;
  formats: Array<{ format: string; title: string; page: string; bullets: string[] }>;
  manners: string[];
  rideDeckExceptions: string[];
  gZoneDisclosure: string;
  energyTracker: { allowed: string[]; prohibitedItems: string[] };
  tokensMarkersAid: string[];
  mainDeckSleeveRules: string[];
  validSleeveCombos: Array<{ layers: 2 | 3; firstLayer: string; secondLayer: string; thirdLayer?: string }>;
  prohibitedSleeves: string[];
  otherDeckSleeveRules: string[];
  playmatRules: string[];
  clanlessNationlessRule: string;
  errataPrints: Array<{ oldCollectionNumber: string; latestCollectionNumber: string; cardName: string; note: string }>;
  mermaidTextCards: Array<{ collectionNumber: string; name: string }>;
}

const BADGE_CLASSES: Record<string, string> = {
  cyan: 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40',
  blue: 'bg-blue-500/20 text-blue-200 border-blue-500/40',
  indigo: 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40',
  amber: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
  rose: 'bg-rose-500/20 text-rose-200 border-rose-500/40',
  sky: 'bg-sky-500/20 text-sky-200 border-sky-500/40',
  yellow: 'bg-yellow-500/20 text-yellow-200 border-yellow-500/40',
  orange: 'bg-orange-500/20 text-orange-200 border-orange-500/40',
  purple: 'bg-purple-500/20 text-purple-200 border-purple-500/40',
  emerald: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
  fuchsia: 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-500/40',
  teal: 'bg-teal-500/20 text-teal-200 border-teal-500/40',
  pink: 'bg-pink-500/20 text-pink-200 border-pink-500/40',
  violet: 'bg-violet-500/20 text-violet-200 border-violet-500/40',
  zinc: 'bg-zinc-500/20 text-zinc-200 border-zinc-500/40',
  slate: 'bg-slate-700/50 text-slate-200 border-slate-600',
};

export const SymbolsGuide: React.FC = () => {
  const [sections, setSections] = useState<SymbolRefSection[]>([]);
  const [nations, setNations] = useState<NationRow[]>([]);
  const [fightersRules, setFightersRules] = useState<FightersRulesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [activeSection, setActiveSection] = useState<string>('all');

  useEffect(() => {
    setLoading(true);
    fetch('/api/symbols')
      .then((r) => r.json())
      .then((d: { sections?: SymbolRefSection[]; nations?: NationRow[]; fightersRules?: FightersRulesPayload }) => {
        setSections(d.sections ?? []);
        setNations(d.nations ?? []);
        setFightersRules(d.fightersRules ?? null);
      })
      .finally(() => setLoading(false));
  }, []);

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sections
      .filter((s) => activeSection === 'all' || s.id === activeSection)
      .map((s) => ({
        ...s,
        items: q
          ? s.items.filter((i) =>
              `${i.symbol} ${i.name} ${i.ruleId} ${i.summary} ${i.details}`.toLowerCase().includes(q),
            )
          : s.items,
      }))
      .filter((s) => s.items.length > 0);
  }, [sections, activeSection, query]);

  if (loading) {
    return (
      <div className="p-12 flex items-center justify-center gap-2 text-slate-300 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
        Loading CR ver. 4.59 Card Symbols &amp; Fighter&apos;s Rules Reference...
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto w-full p-6 space-y-6">
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-cyan-400" />
            Card Symbols, Mechanics &amp; Fighter&apos;s Rules (CR 4.59 + pp. 1–12)
          </h2>
          <p className="text-xs text-slate-400">
            Complete reference of every printed symbol, trigger, gift, keyword, Supplement B mapping, and all 12 official Fighter&apos;s Rules pages.
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Stride, Sleeves, Mermaid, Tear..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveSection('all')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
            activeSection === 'all' ? 'bg-cyan-600 border-cyan-400 text-white' : 'bg-slate-900 border-slate-700 text-slate-300'
          }`}
        >
          All Sections
        </button>
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setActiveSection(s.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
              activeSection === s.id ? 'bg-cyan-600 border-cyan-400 text-white' : 'bg-slate-900 border-slate-700 text-slate-300'
            }`}
          >
            {s.title}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setActiveSection('nations')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
            activeSection === 'nations' ? 'bg-cyan-600 border-cyan-400 text-white' : 'bg-slate-900 border-slate-700 text-slate-300'
          }`}
        >
          8. Nations &amp; Clans (Supplement B)
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('fighters')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
            activeSection === 'fighters' ? 'bg-amber-600 border-amber-400 text-white' : 'bg-slate-900 border-amber-500/40 text-amber-200'
          }`}
        >
          9. Fighter&apos;s Rules (Pages 1–12)
        </button>
      </div>

      {activeSection !== 'nations' &&
        activeSection !== 'fighters' &&
        filteredSections.map((section) => (
          <section key={section.id} className="space-y-3">
            <div>
              <h3 className="text-lg font-bold text-white">{section.title}</h3>
              <p className="text-xs text-slate-400">{section.subtitle}</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {section.items.map((item) => (
                <div
                  key={`${section.id}-${item.name}`}
                  className="bg-slate-900/75 border border-slate-800 hover:border-slate-600 rounded-xl p-4 space-y-2 transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-1 rounded-lg border font-black text-[11px] shrink-0 ${
                          BADGE_CLASSES[item.badgeColor] ?? BADGE_CLASSES['slate']
                        }`}
                      >
                        {item.symbol}
                      </span>
                      <div>
                        <div className="font-bold text-sm text-white leading-tight">{item.name}</div>
                        <div className="text-[11px] text-cyan-300 font-semibold">{item.summary}</div>
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800 shrink-0">
                      CR {item.ruleId}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{item.details}</p>
                </div>
              ))}
            </div>
          </section>
        ))}

      {(activeSection === 'all' || activeSection === 'nations') && (
        <section className="space-y-3">
          <div>
            <h3 className="text-lg font-bold text-white">8. Nations &amp; Corresponding Clans (Supplement B)</h3>
            <p className="text-xs text-slate-400">
              Legacy nations map to their D-Series primary nations; nation-only cards belong to all clans in that nation (CR 2.14.4, p. 66).
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/70">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-950/80 text-slate-400 uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-2.5">Primary Nation (A)</th>
                  <th className="px-4 py-2.5">Legacy Nation (B)</th>
                  <th className="px-4 py-2.5">Corresponding Clans (C)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {nations.map((n) => (
                  <tr key={n.primary} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-bold text-cyan-300">{n.primary}</td>
                    <td className="px-4 py-2.5 text-slate-300">{n.legacy ?? '—'}</td>
                    <td className="px-4 py-2.5 text-slate-200">{n.clans.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-200">
            <strong>Buddyfight Worlds (CR 17.16.2):</strong> Dragon World, Danger World, Magic World, Katana World, Ancient World, Legend World, Darkness Dragon World, Hero World, Dragon Ein, Parade of Hundred Demons, Generic.
          </div>
        </section>
      )}

      {(activeSection === 'all' || activeSection === 'fighters') && fightersRules && (
        <section className="space-y-4">
          <div className="bg-amber-950/25 border border-amber-500/30 rounded-2xl p-4">
            <h3 className="text-lg font-black text-amber-200 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5" />
              9. Official Fighter&apos;s Rules — Complete Checklist (Pages 1–12)
            </h3>
            <p className="text-xs text-slate-300 mt-1">
              Last updated: {fightersRules.lastUpdated} • Covers Standard, V Premium, Premium, Extreme Fight, Energy, Ride Deck exceptions, G-Zone &amp; Token Disclosure, Sleeves, Playmats, Errata, and all 12 Mermaid Text cards.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {fightersRules.formats.map((f) => (
              <div key={f.format} className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-bold text-sm text-white">{f.title}</h4>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-amber-300">pp. {f.page}</span>
                </div>
                <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                  {f.bullets.map((b, i) => <li key={i}>{b}</li>)}
                </ul>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-cyan-300">Manners During Fights (p. 4)</h4>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {fightersRules.manners.map((m, i) => <li key={i}>{m}</li>)}
              </ul>
            </div>
            <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-indigo-300">Special Ride Deck Exceptions (p. 5)</h4>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {fightersRules.rideDeckExceptions.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
              <p className="text-[11px] text-rose-200 bg-rose-950/30 border border-rose-500/30 rounded p-2">
                <strong>G-Deck Disclosure (p. 5):</strong> {fightersRules.gZoneDisclosure}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-emerald-300">Energy Tracking &amp; Aid Items (p. 6)</h4>
              <div className="text-xs font-semibold text-emerald-200">Allowed:</div>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {fightersRules.energyTracker.allowed.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
              <div className="text-xs font-semibold text-rose-300 pt-1">Not Allowed:</div>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {fightersRules.energyTracker.prohibitedItems.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
            <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-purple-300">Tokens, Gift Markers, Crests &amp; Playmats (pp. 6, 11)</h4>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {fightersRules.tokensMarkersAid.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
              <div className="text-xs font-semibold text-cyan-200 pt-1">Playmats (p. 11):</div>
              <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                {fightersRules.playmatRules.map((p, i) => <li key={i}>{p}</li>)}
              </ul>
              <p className="text-[11px] text-teal-200 bg-teal-950/30 border border-teal-500/30 rounded p-2">
                <strong>Clanless / Nationless Units (p. 11):</strong> {fightersRules.clanlessNationlessRule}
              </p>
            </div>
          </div>

          <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-3">
            <h4 className="font-bold text-sm text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Sleeve Regulations — Main Deck, Ride Deck, G-Deck &amp; Tokens (pp. 7–10)
            </h4>
            <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
              {fightersRules.mainDeckSleeveRules.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950/80 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2">Layers</th>
                    <th className="px-3 py-2">First Layer</th>
                    <th className="px-3 py-2">Second Layer</th>
                    <th className="px-3 py-2">Third Layer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {fightersRules.validSleeveCombos.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-800/40">
                      <td className="px-3 py-2 font-bold text-emerald-300">{row.layers}-Layer</td>
                      <td className="px-3 py-2 text-slate-200">{row.firstLayer}</td>
                      <td className="px-3 py-2 text-slate-200">{row.secondLayer}</td>
                      <td className="px-3 py-2 text-slate-300">{row.thirdLayer ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-lg bg-rose-950/25 border border-rose-500/30 space-y-1">
                <div className="text-xs font-bold text-rose-300 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" /> Prohibited Combinations (pp. 9–10)
                </div>
                <ul className="space-y-1 text-[11px] text-rose-100/90 list-disc pl-4">
                  {fightersRules.prohibitedSleeves.map((p, i) => <li key={i}>{p}</li>)}
                </ul>
              </div>
              <div className="p-3 rounded-lg bg-indigo-950/25 border border-indigo-500/30 space-y-1">
                <div className="text-xs font-bold text-indigo-300">Ride Deck, G-Deck, Crests &amp; Tokens (p. 10)</div>
                <ul className="space-y-1 text-[11px] text-indigo-100/90 list-disc pl-4">
                  {fightersRules.otherDeckSleeveRules.map((p, i) => <li key={i}>{p}</li>)}
                </ul>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-amber-300">Updated Card Text / Errata (p. 4)</h4>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-950/80 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="px-2 py-1.5">Old Print</th>
                    <th className="px-2 py-1.5">Use Latest Text</th>
                    <th className="px-2 py-1.5">Card Name</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {fightersRules.errataPrints.map((e) => (
                    <tr key={e.oldCollectionNumber}>
                      <td className="px-2 py-1.5 font-mono text-rose-300">{e.oldCollectionNumber}</td>
                      <td className="px-2 py-1.5 font-mono text-emerald-300">{e.latestCollectionNumber}</td>
                      <td className="px-2 py-1.5 text-slate-200">{e.cardName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-slate-900/75 border border-slate-800 rounded-xl p-4 space-y-2">
              <h4 className="font-bold text-sm text-fuchsia-300">Mermaid Text Cards — Bring PDF Reference (pp. 11–12)</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                {fightersRules.mermaidTextCards.map((m) => (
                  <div key={m.collectionNumber} className="px-2 py-1 rounded bg-slate-950/80 border border-fuchsia-500/25 flex flex-col">
                    <span className="font-mono text-fuchsia-300">{m.collectionNumber}</span>
                    <span className="text-slate-200">{m.name}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
