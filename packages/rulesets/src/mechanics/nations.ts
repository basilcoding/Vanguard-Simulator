import type { RuleRecord } from '@vanguard/schema';

export const SUPPLEMENT_B_NATIONS: Array<{
  primary: string;
  legacy: string | null;
  clans: string[];
}> = [
  {
    primary: 'Keter Sanctuary',
    legacy: 'United Sanctuary',
    clans: [
      'Royal Paladin',
      'Oracle Think Tank',
      'Angel Feather',
      'Shadow Paladin',
      'Gold Paladin',
      'Genesis',
    ],
  },
  {
    primary: 'Dragon Empire',
    legacy: 'Dragon Empire',
    clans: ['Kagero', 'Nubatama', 'Tachikaze', 'Murakumo', 'Narukami'],
  },
  {
    primary: 'Brandt Gate',
    legacy: 'Star Gate',
    clans: ['Nova Grappler', 'Dimension Police', 'Link Joker', 'Etranger'],
  },
  {
    primary: 'Dark States',
    legacy: 'Dark Zone',
    clans: ['Spike Brothers', 'Dark Irregulars', 'Pale Moon', 'Gear Chronicle'],
  },
  {
    primary: 'Stoicheia',
    legacy: 'Zoo / Magallanica',
    clans: ['Megacolony', 'Great Nature', 'Neo Nectar', 'Granblue', 'Aqua Force'],
  },
  {
    primary: 'Lyrical Monasterio',
    legacy: 'Magallanica',
    clans: ['Bermuda Triangle'],
  },
  { primary: 'Touken Ranbu', legacy: 'Touken Ranbu', clans: ['Touken Ranbu'] },
  { primary: 'BanG Dream!', legacy: 'BanG Dream!', clans: ['BanG Dream!'] },
  { primary: 'SHAMAN KING', legacy: 'SHAMAN KING', clans: ['SHAMAN KING'] },
  { primary: 'Record of Ragnarok', legacy: 'Record of Ragnarok', clans: ['Record of Ragnarok'] },
  { primary: 'CoroCoro', legacy: 'CoroCoro', clans: ['CoroCoro'] },
  { primary: 'Buddyfight', legacy: 'Buddyfight', clans: ['Buddyfight'] },
];

/**
 * @rule 2.2.4 @rule 2.14.4 @rule B
 */
export function resolveCanonicalNation(nationOrClan: string): string | null {
  for (const row of SUPPLEMENT_B_NATIONS) {
    if (
      row.primary === nationOrClan ||
      row.legacy === nationOrClan ||
      row.clans.includes(nationOrClan)
    ) {
      return row.primary;
    }
  }
  return null;
}

export function getClansForNation(nation: string): string[] {
  const row = SUPPLEMENT_B_NATIONS.find(
    (r) => r.primary === nation || r.legacy === nation,
  );
  return row ? row.clans : [];
}

/**
 * Returns every canonical nation (Supplement B primary) that a nation/legacy/clan label belongs to.
 * Handles Magallanica spanning both Stoicheia and Lyrical Monasterio.
 * @rule 2.2.4 @rule 2.14.4 @rule B
 */
export function resolveCanonicalNations(nationOrClan: string): string[] {
  const out = new Set<string>();
  for (const row of SUPPLEMENT_B_NATIONS) {
    if (
      row.primary === nationOrClan ||
      row.legacy === nationOrClan ||
      row.legacy?.split('/').map((s) => s.trim()).includes(nationOrClan) ||
      row.clans.includes(nationOrClan)
    ) {
      out.add(row.primary);
    }
  }
  return [...out];
}

/**
 * Returns true if a given clan belongs to a given nation (or legacy nation name) under Supplement B.
 * @rule 2.14.4 @rule B
 */
export function doesNationContainClan(nation: string, clan: string): boolean {
  if (clan === 'Cray Elemental') return true;
  const clanNations = resolveCanonicalNations(clan);
  const nationSet = resolveCanonicalNations(nation);
  return clanNations.some((n) => nationSet.includes(n));
}

export function searchRuleRecords(rules: RuleRecord[], query: string, limit = 10): RuleRecord[] {
  const q = query.trim().toLowerCase();
  if (!q) return rules.slice(0, limit);
  const terms = q.split(/\s+/).filter(Boolean);
  return rules
    .map((rule) => {
      const hay = `${rule.id} ${rule.title} ${rule.section} ${rule.text}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (rule.id.toLowerCase() === term) score += 100;
        else if (rule.title.toLowerCase().includes(term)) score += 10;
        else if (hay.includes(term)) score += 3;
      }
      return { rule, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.rule);
}
