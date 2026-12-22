import type { CardDefinition } from '@vanguard/schema';

export interface MermaidTextCardRef {
  collectionNumber: string;
  name: string;
}

export interface ErrataPrintRef {
  oldCollectionNumber: string;
  latestCollectionNumber: string;
  cardName: string;
  note: string;
}

export interface SleeveComboRow {
  layers: 2 | 3;
  firstLayer: string;
  secondLayer: string;
  thirdLayer?: string;
}

/**
 * Complete authoritative Cardfight!! Vanguard Fighter's Rules (Pages 1–12)
 * https://en.cf-vanguard.com/howto/fighters_rules/#ride_deck
 */
export const FIGHTERS_RULES_DATA = {
  sourceUrl: 'https://en.cf-vanguard.com/howto/fighters_rules/#ride_deck',
  lastUpdated: '2026-11-05',
  formats: [
    {
      format: 'standard',
      title: 'Standard – Nation Fight',
      page: '1–2',
      bullets: [
        'Only English edition cards with the [D] icon on the bottom left corner can be used.',
        'Choose one Nation and construct your deck with only cards from that Nation (nationless/clanless units & Energy Generator allowed for all nations).',
        '50-card Main Deck + 5-card Ride Deck (special exceptions on page 5). G Deck only allowed with Stride Deckset cards.',
        'Exactly 16 triggers total between Main Deck and Ride Deck: max 1 OverTrigger, max 4 Heal, max 8 Critical, max 8 Draw, max 8 Front, 0 Stand.',
        'Fighters with an "Energy Generator" in their Crest Zone may Energy-Charge (up to 10) and Energy-Blast (cannot pay more than current Energy).',
      ],
    },
    {
      format: 'v-premium',
      title: 'V Premium – Clan Fight',
      page: '2–3',
      bullets: [
        'Choose one Clan and construct your deck with only cards from that Clan (plus Cray Elemental / clanless units & orders).',
        'Only English edition cards with the [V] icon on the bottom left corner can be used (V-SD01/001EN~014EN and V-SD02/001EN~014EN count as [V]).',
        'Ride Decks and G Decks cannot be used.',
        'Pre-May 2021 Standard deck construction rules apply.',
      ],
    },
    {
      format: 'premium',
      title: 'Premium – Clan Fight',
      page: '2–3',
      bullets: [
        'All English edition cards sold or distributed can be used.',
        'Choose one Clan and construct your deck with only cards from that Clan.',
        'If Nation cards are used, they must correspond to the Nation that the chosen Clan belongs to (Supplement B).',
        'Optional Ride Deck (4+ cards) and optional G Deck (0–16 G units from the same clan).',
      ],
    },
    {
      format: 'premium-extreme',
      title: 'Premium – Extreme Fight',
      page: '3',
      bullets: [
        'You may mix cards from different Clans and Nations freely.',
        'All English edition cards sold or distributed can be used.',
        'Ride Decks cannot be used.',
        'Trigger effects activate even if no unit on VC or RC shares the trigger unit\'s clan.',
      ],
    },
  ],
  manners: [
    'Fight fairly by following the rules and paying respect to your opponent at all times.',
    'Communicate clearly by announcing actions and responding to acknowledge your opponent\'s moves.',
    'Do not touch your opponent\'s cards without their permission; handle borrowed cards with care.',
    'Keep cards in your hand visible above the table and avoid loud or excessive hand shuffling.',
  ],
  rideDeckExceptions: [
    'Griphosid (6 cards): G0 Griphosid + Calamity G1, G2, G3 + 1 OverTrigger + 1 Ride Deck Crest.',
    'Touken Ranbu Training Equipment (6 cards): G3 Training Equipment (starts face up) + 1 Ride Deck Crest + 4 units with different names (G0, G1, G2, and one non-"Kiwame" unit).',
    'Sephirosid (5 cards): G0 Sephirosid + Blessing G1, G2, G3 + 1 Ride Deck Crest.',
    'Buddyfight (6 cards): G0–G3 units + 1 Buddy Monster + 1 Ride Deck Crest.',
    'Kazuma Kiryu (5 cards): G0 "The Dragon of Dojima, Kazuma Kiryu" + G1, G2, G3 <<Yakuza>> units only + 1 Ride Deck Crest.',
  ],
  gZoneDisclosure:
    'While you do not need to declare G-Deck usage beforehand, if your opponent asks, you must accurately answer whether you use a G-Deck and how many cards it contains.',
  energyTracker: {
    allowed: [
      '10 officially distributed or sold Energy cards (face-up cards = current Energy; rest face down).',
      '1 officially distributed or sold Energy Counter + 1 Fighter\'s Coin (placed on the current Energy number).',
    ],
    prohibitedItems: [
      'Overly large markers (>2.5cm diameter or >4.0cm height) that obscure the value.',
      'Unstable / high-center-of-gravity objects liable to topple.',
      'Items with numbers or designs representing numbers (e.g. dice).',
      'Coins, bills, electronic devices, or items banned by Floor Rules.',
    ],
  },
  tokensMarkersAid: [
    'Use only officially released token cards, gift markers, Quick Shield tickets, and crests.',
    'Prepare enough tokens/markers beforehand and place them face down in an area separate from game zones.',
    'If your opponent asks, accurately disclose what types of token cards and marker cards you are using.',
    'Official Fighter\'s Counters and Coins may mark Power/Critical changes without obstructing cards; store aid items in a dedicated container only.',
  ],
  mainDeckSleeveRules: [
    'Sleeves are mandatory for the Main Deck (1 to 3 layers allowed).',
    'Sleeves must not distinguish particular cards, obscure necessary info, or contain anything other than cards/inner sleeves.',
    'Single layer: mini-sized opaque sleeves (illustrated or monochrome).',
    'For Regional tournaments or higher, the first layer MUST be opaque mini-sized sleeves (even over aluminum-backed inner sleeves).',
  ],
  validSleeveCombos: [
    {
      layers: 2,
      firstLayer: 'Clear or monochrome (aluminum film back), Mini sized Inner sleeve',
      secondLayer: 'Monochrome or illustrated, Mini sized Standard sleeve',
    },
    {
      layers: 2,
      firstLayer: 'Monochrome or illustrated, Mini sized Standard sleeve',
      secondLayer: 'Clear, Mini sized Over sleeve',
    },
    {
      layers: 2,
      firstLayer: 'Monochrome, Mini sized Standard sleeve',
      secondLayer: 'Monochrome or illustrated, Regular sized Standard sleeve',
    },
    {
      layers: 3,
      firstLayer: 'Clear or monochrome (aluminum film back), Mini sized Inner sleeve',
      secondLayer: 'Monochrome or illustrated, Mini sized Standard sleeve',
      thirdLayer: 'Clear, Mini sized Over sleeve',
    },
    {
      layers: 3,
      firstLayer: 'Clear or monochrome (aluminum film back), Mini sized Inner sleeve',
      secondLayer: 'Monochrome, Mini sized Standard sleeve',
      thirdLayer: 'Monochrome or illustrated, Regular sized Standard sleeve',
    },
    {
      layers: 3,
      firstLayer: 'Monochrome, Mini sized Standard sleeve',
      secondLayer: 'Monochrome or illustrated, Regular sized Standard sleeve',
      thirdLayer: 'Clear, Regular sized Over sleeve',
    },
  ] satisfies SleeveComboRow[],
  prohibitedSleeves: [
    'Card sleeves that are too large for the cards (wiggle lets cards be distinguished).',
    '4 or more layers of sleeves (maximum 3 layers; some events allow 2 layers max).',
    'Clear sleeves only (must pair clear sleeves with opaque sleeves).',
    'Soiled or damaged sleeves.',
    'Sleeves with partially opaque patterns or words that obscure text or mark cards.',
    'Opaque sleeves on top of opaque patterned sleeves (monochrome/patternless aluminum backing inner sleeves are OK).',
    'Card loaders / non-sleeve rigid holders for the Main Deck.',
  ],
  otherDeckSleeveRules: [
    'Sleeves are mandatory for the Ride Deck, G Deck, and Ride Deck Crest.',
    'Ride Deck / G Deck / Ride Deck Crest sleeves MUST be distinguishable (different design) from Main Deck sleeves.',
    'Ride Deck and G Deck may share the same sleeve design.',
    'Token cards, marker cards, and Energy cards may be unsleeved, regular-sized, clear-only, or in non-disruptive card loaders.',
  ],
  playmatRules: [
    'You may use a playmat you prepared beforehand.',
    'Do NOT use playmats with zones that differ from Cardfight!! Vanguard.',
    'Obtain your opponent\'s permission before using your playmat.',
    'Tournament staff may disallow playmats due to piracy and/or morality.',
  ],
  clanlessNationlessRule:
    'Unit cards that have no clan or nation can be included in any deck, regardless of the clan or nation chosen.',
  errataPrints: [
    {
      oldCollectionNumber: 'G-BT02/103EN',
      latestCollectionNumber: 'PR/0463EN',
      cardName: 'Rain Elemental, Tear',
      note: 'Use the latest released card text (PR/0463EN) when resolving G-BT02/103EN.',
    },
  ] satisfies ErrataPrintRef[],
  mermaidTextCards: [
    { collectionNumber: 'V-EB15/ASR01EN', name: 'Happiness Heart, Lupina' },
    { collectionNumber: 'D-PV01/SP24EN', name: 'Miracle Voice, Lauris' },
    { collectionNumber: 'D-LBT04/MSP01EN', name: 'Top Idol, Pacifica' },
    { collectionNumber: 'D-LBT04/MSP02EN', name: 'Planet Idol, Pacifica' },
    { collectionNumber: 'D-LBT04/MSP03EN', name: 'PR♥ISM-Promise, Labrador' },
    { collectionNumber: 'D-LBT04/MSP04EN', name: 'PR♥ISM-Promise, Celtic' },
    { collectionNumber: 'D-LBT04/MSP05EN', name: 'PR♥ISM-Promise, Leyte' },
    { collectionNumber: 'DZ-LBT01/MSP01EN', name: 'Aurora Star, Coral' },
    { collectionNumber: 'DZ-LBT01/MSP02EN', name: 'PR♥ISM-Image, Vert' },
    { collectionNumber: 'DZ-LBT01/MSP03EN', name: 'PR♥ISM-Image, Rosa' },
    { collectionNumber: 'DZ-LBT01/MSP04EN', name: 'PR♥ISM-Image, Clear' },
    { collectionNumber: 'DZ-LBT02/MSP01EN', name: 'Costume Idol, Alk' },
  ] satisfies MermaidTextCardRef[],
} as const;

export function findErrataForCard(def: CardDefinition): ErrataPrintRef | null {
  const col = def.collectionNumber?.trim().toUpperCase();
  if (col) {
    const byCol = FIGHTERS_RULES_DATA.errataPrints.find(
      (e) => e.oldCollectionNumber.toUpperCase() === col,
    );
    if (byCol) return byCol;
  }
  if (def.latestPrintRef) {
    return {
      oldCollectionNumber: def.collectionNumber ?? 'Legacy Print',
      latestCollectionNumber: def.latestPrintRef,
      cardName: def.name,
      note: `Use the latest released card text (${def.latestPrintRef}) when resolving abilities (Fighter's Rules p.4).`,
    };
  }
  return null;
}

export function findMermaidTextCard(def: CardDefinition): MermaidTextCardRef | null {
  const col = def.collectionNumber?.trim().toUpperCase();
  if (col) {
    const byCol = FIGHTERS_RULES_DATA.mermaidTextCards.find(
      (m) => m.collectionNumber.toUpperCase() === col,
    );
    if (byCol) return byCol;
  }
  if (def.isMermaidText) {
    return {
      collectionNumber: def.collectionNumber ?? 'Mermaid Text',
      name: def.name,
    };
  }
  return null;
}
