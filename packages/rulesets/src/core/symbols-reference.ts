export interface SymbolRefItem {
  symbol: string;
  name: string;
  ruleId: string;
  badgeColor: string;
  summary: string;
  details: string;
}

export interface SymbolRefSection {
  id: string;
  title: string;
  subtitle: string;
  items: SymbolRefItem[];
}

/**
 * Exhaustive Cardfight!! Vanguard Comprehensive Rules ver. 4.59 (Aug 28, 2026)
 * card anatomy, symbols, icons, keywords, pseudo-cards, and marker reference.
 * Served via GET /api/symbols to both Player Client and Admin Card Studio.
 */
export const CARD_SYMBOLS_SECTIONS: SymbolRefSection[] = [
  {
    id: 'anatomy',
    title: '1. Card Anatomy (1–16 + Drive & Fighter Icon)',
    subtitle: 'Every printed field on a Cardfight!! Vanguard card (CR Section 2, pp. 3–5)',
    items: [
      { symbol: '①', name: 'Name', ruleId: '2.1', badgeColor: 'cyan', summary: 'Inherent card identity', details: 'Max 4 copies per name across Main+Ride deck (separate 4 in G-Deck). Additional names count toward each name.' },
      { symbol: '②', name: 'Clan', ruleId: '2.2', badgeColor: 'blue', summary: 'Faction (<<name>>)', details: 'Cray Elemental and clanless Orders belong to all clans and nations. Required single-clan in V-Premium.' },
      { symbol: '③', name: 'Race', ruleId: '2.3', badgeColor: 'indigo', summary: 'Creature/type (<race>)', details: 'Multiple races are separated by "/". Referred to by abilities and Astral Plane rules (<Astral Deity>).' },
      { symbol: '④', name: 'Grade', ruleId: '2.4', badgeColor: 'amber', summary: '0–20 (typically 0–4)', details: 'Determines normal ride (same or +1), normal call (<= VG grade), and Order play limits.' },
      { symbol: '⑤', name: 'Power', ruleId: '2.5', badgeColor: 'rose', summary: 'Combat strength (⚔)', details: 'Compared during Damage Step (10.7.1.2). A trailing "+" has no rules meaning.' },
      { symbol: '⑥', name: 'Shield', ruleId: '2.6', badgeColor: 'sky', summary: 'Guard strength (🛡)', details: 'Added to attacked unit power while on Guardian Circle (6.2.4.1). Some units/orders have no Shield.' },
      { symbol: '⑦', name: 'Critical', ruleId: '2.7', badgeColor: 'yellow', summary: 'Damage dealt (★)', details: 'Determines how much damage an attacking unit deals when hitting a Vanguard (base 1).' },
      { symbol: '⑧', name: 'Trigger Icon', ruleId: '2.8', badgeColor: 'orange', summary: 'Drive/Damage bonus', details: 'Triggers resolve when placed in Trigger Zone by a Drive Check or Damage Check.' },
      { symbol: '⑨', name: 'Type', ruleId: '2.9', badgeColor: 'purple', summary: 'Main / Sub / Special', details: 'Main: unit, order, heart, originalDress, crest, rideDeckCrest, growthFactor, impact. Sub: normal, trigger, G, blitz, set, music, prison, song, arms, product.' },
      { symbol: '⑩', name: 'Skill Icon', ruleId: '2.10', badgeColor: 'emerald', summary: 'Boost / Intercept / Drive', details: 'Top-left icon beneath Grade granting Boost, Intercept, Twin Drive!!, or Triple Drive!!!.' },
      { symbol: '⑪', name: 'Card Text', ruleId: '2.11', badgeColor: 'slate', summary: 'Inherent abilities', details: 'Text in parentheses () is reminder text and does not affect rules. Colors are emphasis only.' },
      { symbol: '⑫', name: 'Flavor Text', ruleId: '2.12', badgeColor: 'slate', summary: 'Lore text', details: 'Descriptive only; has no meaning in terms of rules.' },
      { symbol: '⑬', name: 'Special Icon', ruleId: '2.13', badgeColor: 'fuchsia', summary: 'Gifts / Persona Ride / Ace', details: 'Force, Accel, Protect, Persona Ride, or Ace Unit icon.' },
      { symbol: '⑭', name: 'Nation', ruleId: '2.14', badgeColor: 'teal', summary: 'Nation name & flag', details: 'See Supplement B table. Nation-only cards belong to all clans in that nation.' },
      { symbol: '⑮', name: 'Art', ruleId: '2.15', badgeColor: 'slate', summary: 'Card illustration', details: 'No rules meaning.' },
      { symbol: '⑯', name: 'Collection Data', ruleId: '2.16', badgeColor: 'slate', summary: 'Set number & artist', details: 'No rules meaning except rare deck-construction card-number references (8.1.9).' },
      { symbol: 'DRV', name: 'Drive (Hidden Stat)', ruleId: '2.17', badgeColor: 'cyan', summary: 'Base value = 1', details: 'Not printed directly; Twin Drive changes to 2 (+1), Triple Drive changes to 3 (+2).' },
      { symbol: 'FI', name: 'Fighter Icon', ruleId: '2.18', badgeColor: 'rose', summary: 'Aichi / Kai / Chrono / Shinemon / Ren', details: 'Printed bottom-left; referenced by effects checking "with a (icon name)".' },
    ],
  },
  {
    id: 'skill_icons',
    title: '2. Skill Icons',
    subtitle: 'Continuous abilities printed below the Grade badge (CR 2.10, 14.3–14.5)',
    items: [
      { symbol: '⬆', name: 'Boost', ruleId: '14.5', badgeColor: 'emerald', summary: 'Back-row power assist', details: 'Stand back-row unit in same column may rest when front-row attacks to add its Power to the attacker.' },
      { symbol: '🛡', name: 'Intercept', ruleId: '14.4', badgeColor: 'sky', summary: 'Front-row guard move', details: 'During opponent Guard Step, move from front RC (even if resting) to GC if not the unit being attacked.' },
      { symbol: '⚔⚔', name: 'Twin Drive!!', ruleId: '14.3.3', badgeColor: 'amber', summary: 'Drive +1 (2 checks)', details: 'Gives attacking Vanguard +1 drive (total 2 checks). Only highest drive ability applies (14.3.2).' },
      { symbol: '⚔⚔⚔', name: 'Triple Drive!!!', ruleId: '14.3.4', badgeColor: 'orange', summary: 'Drive +2 (3 checks)', details: 'Gives attacking G-Unit Vanguard +2 drive (total 3 checks).' },
    ],
  },
  {
    id: 'triggers',
    title: '3. Trigger Icons (Exact 16 per Deck)',
    subtitle: 'Resolved during Drive Check (10.6) & Damage Check (13.6) (CR 11.10.2, p. 32)',
    items: [
      { symbol: '★', name: 'Critical Trigger', ruleId: '11.10.2.2', badgeColor: 'yellow', summary: '+10000 Power, +1 Crit', details: 'Choose 1 unit for +1 Critical and choose 1 unit for +10000 Power (or +5000 on older cards) until end of turn.' },
      { symbol: 'DRAW', name: 'Draw Trigger', ruleId: '11.10.2.3', badgeColor: 'rose', summary: 'Draw 1, +10000 Power', details: 'Draw 1 card and choose 1 unit for Power until end of turn.' },
      { symbol: 'STAND', name: 'Stand Trigger', ruleId: '11.10.2.4', badgeColor: 'emerald', summary: 'Stand 1 RG, +5000 Power', details: 'Choose 1 unit; if RG, stand it (cannot perform drive checks for rest of turn). Give +5000 Power.' },
      { symbol: 'HEAL', name: 'Heal Trigger (Max 4)', ruleId: '11.10.2.5', badgeColor: 'teal', summary: 'Heal 1 if Dmg ≥ Opp, +10000', details: 'If your damage count >= opponent damage count, move 1 damage card to drop. Give +10000 Power.' },
      { symbol: 'FRONT', name: 'Front Trigger', ruleId: '11.10.2.6', badgeColor: 'purple', summary: 'All Front Row +10000', details: 'All units on your front-row circles gain +10000 Power until end of turn.' },
      { symbol: 'OVER', name: 'OverTrigger (Max 1)', ruleId: '11.10.2.7', badgeColor: 'amber', summary: 'Remove, Draw 1, +100M Power', details: 'Remove this card from game, draw 1 card, give 1 unit +100,000,000 Power, and resolve bonus text if Drive Check.' },
    ],
  },
  {
    id: 'special_icons',
    title: '4. Special Icons (Gifts, Persona Ride & Ace Unit)',
    subtitle: 'Marker & deck-construction icons (CR 2.13, 6.3.8, 14.56, 16.2–16.3)',
    items: [
      { symbol: 'FORCE', name: 'Imaginary Gift: Force (I / II)', ruleId: '16.3.1.4', badgeColor: 'blue', summary: 'Place on VC or RC', details: 'Force I: +10000 Power during your turn (stackable). Force II: Original Critical becomes 2.' },
      { symbol: 'ACCEL', name: 'Imaginary Gift: Accel (I / II)', ruleId: '16.3.1.5', badgeColor: 'emerald', summary: 'Gain new Front-Row RC', details: 'Accel I: +10000 during your turn. Accel II: Draw 1 immediately + +5000 during your turn.' },
      { symbol: 'PROTECT', name: 'Imaginary Gift: Protect (I / II)', ruleId: '16.3.1.6', badgeColor: 'sky', summary: 'Sentinel card or RC Shield', details: 'Protect I: Create Protect Sentinel pseudo-card in hand. Protect II: Put +10000 Intercept Shield marker on RC.' },
      { symbol: 'PERSONA', name: 'Persona Ride', ruleId: '6.3.8', badgeColor: 'purple', summary: 'Draw 1 & Front Row +10000', details: 'Triggers when normal riding from hand a unit with the exact same name as your VG and both have Persona Ride icon.' },
      { symbol: 'ACE', name: 'Ace Unit (Max 1)', ruleId: '14.56.2', badgeColor: 'rose', summary: '1 Ace Unit total per deck', details: 'Top-left Ace Unit badge; entire deck (Main+Ride+G) can include at most 1 Ace Unit card regardless of card name.' },
      { symbol: 'REGALIS', name: 'Regalis Piece (Max 1)', ruleId: '14.51.2.1', badgeColor: 'amber', summary: '1 per deck / 1 resolved per game', details: 'At most 1 Regalis Piece in Main+Ride deck. Player can resolve a Regalis Piece ability at most once per game (CR 14.51.2.2).' },
      { symbol: 'FLAG', name: 'Flag Card (Max 1)', ruleId: '17.16.3.1', badgeColor: 'cyan', summary: '1 Flag total per deck', details: 'At most 1 Flag card per deck. Deck-size overrides apply only during deck construction (CR 8.1.3).' },
      { symbol: '[D]/[V]', name: 'Format Era Icon', ruleId: 'FR-ERA', badgeColor: 'teal', summary: 'Standard [D] / V-Premium [V]', details: 'Standard requires [D] cards + 5-card Ride Deck (incl. Crest) & ≤8 Crit/Draw/Front. V-Premium requires [V] cards (V-SD01/02 exception). Premium accepts all eras.' },
    ],
  },
  {
    id: 'abilities_costs',
    title: '5. Ability, Cost, Orientation & Restriction Icons',
    subtitle: 'How skill headers, costs, and limits work (CR 4.3, 7.24–7.27, 7.48–7.49, 11.1, 12.3)',
    items: [
      { symbol: 'AUTO', name: '[AUTO] Automatic', ruleId: '11.1.1.2', badgeColor: 'rose', summary: 'Triggers on event', details: 'Enters standby when trigger condition is met and resolves during Check Timing (11.6.1).' },
      { symbol: 'ACT', name: '[ACT] Activated', ruleId: '11.1.1.1', badgeColor: 'blue', summary: 'Manual Main Phase skill', details: 'Played during your Main Phase play timing by paying its [COST].' },
      { symbol: 'CONT', name: '[CONT] Continuous', ruleId: '11.1.1.3', badgeColor: 'purple', summary: 'Always active in zone', details: 'Applies through CR 11.11.1 9-layer evaluation while active; never "played".' },
      { symbol: '1/TURN', name: '1/Turn Usage Limit', ruleId: '12.3.2.1', badgeColor: 'pink', summary: 'Once per turn', details: 'If the game state changes after resolving, cannot be used again this turn.' },
      { symbol: 'DIVINE', name: 'Divine Skill (1/Game)', ruleId: '12.3.3', badgeColor: 'amber', summary: 'Player-wide once per game', details: 'Once resolved, player cannot use ANY Divine Skill ability for the rest of the game.' },
      { symbol: 'UNIQUE', name: 'Unique Skill (1/Game)', ruleId: '12.3.4', badgeColor: 'orange', summary: 'Player-wide once per game', details: 'Once resolved, player cannot use ANY Unique Skill ability for the rest of the game.' },
      { symbol: 'STAND/REST', name: '[Stand] / [Rest]', ruleId: '4.3.2', badgeColor: 'emerald', summary: 'Vertical / Horizontal', details: 'Orientation states on circles/order zone. Cannot be both; locked cards have neither.' },
      { symbol: 'CB', name: 'Counter-Blast (CB)', ruleId: '7.24', badgeColor: 'cyan', summary: 'Flip face-up damage down', details: 'Turn N face-up cards in Damage Zone face down.' },
      { symbol: 'CC', name: 'Counter-Charge (CC)', ruleId: '7.26', badgeColor: 'sky', summary: 'Flip face-down damage up', details: 'Turn N face-down cards in Damage Zone face up.' },
      { symbol: 'SB', name: 'Soul-Blast (SB)', ruleId: '7.25', badgeColor: 'indigo', summary: 'Soul → Drop', details: 'Move N cards from Soul into Drop Zone.' },
      { symbol: 'SC', name: 'Soul-Charge (SC)', ruleId: '7.27', badgeColor: 'violet', summary: 'Deck top → Soul', details: 'Put top N cards of deck into Soul.' },
      { symbol: 'EC', name: 'Energy-Charge (EC)', ruleId: '7.48', badgeColor: 'teal', summary: '+Energy (capped by limit)', details: 'Increase player Energy counter up to energy upper limit (default 10).' },
      { symbol: 'EB', name: 'Energy-Blast (EB)', ruleId: '7.49', badgeColor: 'rose', summary: 'Spend Energy', details: 'Decrease player Energy counter by N (cannot pay if Energy < N).' },
      { symbol: 'LB4/LB5', name: 'Limit Break 4 / 5', ruleId: '14.7', badgeColor: 'orange', summary: 'Damage Zone ≥ 4 / 5', details: 'Activation condition keyword checking your Damage Zone count.' },
      { symbol: 'GB1/GB2', name: 'Generation Break 1 / 2', ruleId: '14.14', badgeColor: 'amber', summary: 'Face-up G units ≥ 1 / 2', details: 'Counts face-up G units across your VC and G Zone.' },
      { symbol: 'REGALIS', name: 'Regalis Piece (Max 1)', ruleId: '14.51', badgeColor: 'yellow', summary: '1 per deck / 1 per game', details: 'Deck limit 1; each player may resolve at most 1 Regalis Piece per game.' },
      { symbol: 'PG', name: 'Sentinel (Max 4)', ruleId: '14.10', badgeColor: 'sky', summary: 'Perfect Guard limit', details: 'At most 4 cards with Sentinel ability in Main + Ride deck.' },
    ],
  },
  {
    id: 'keywords',
    title: '6. Keywords & Set Mechanics (Sections 14 & 17)',
    subtitle: 'All era keywords recognized by the schema & engine',
    items: [
      { symbol: 'STRIDE', name: 'Stride / Ultimate Stride', ruleId: '14.12–13', badgeColor: 'amber', summary: 'Place G-Unit on G3 VG', details: 'Turn VG into Heart (inherit name & power); G-Unit returns face-up to G-Zone at End Phase.' },
      { symbol: 'G-GUARD', name: 'G Guardian', ruleId: '14.16', badgeColor: 'sky', summary: 'GC call from G-Zone', details: 'On Guard Step when both VGs G3+ and ≤3 face-up G-Guardians, discard Heal to call from G-Zone.' },
      { symbol: 'LEGION', name: 'Legion / D-Legion / Seek Mate', ruleId: '6.4, 14.11', badgeColor: 'purple', summary: 'Dual Vanguard state', details: 'Return 4 from drop to deck to pair Legion Leader + Mate on VC; combined attack power.' },
      { symbol: 'LOCK', name: 'Lock / Unlock', ruleId: '7.30–31', badgeColor: 'slate', summary: 'Face-down RG circle', details: 'Locked cards lose all info and cannot act; automatically unlock & stand at End Phase.' },
      { symbol: 'DELETE', name: 'Delete', ruleId: '7.32', badgeColor: 'zinc', summary: 'Face-down Vanguard', details: 'Reduces VG power by printed power and removes printed text; ends at End Phase.' },
      { symbol: 'DRESS', name: 'overDress / XoverDress', ruleId: '6.7–6.8', badgeColor: 'emerald', summary: 'Stack on originalDress', details: 'Non-call placement over RC(s); originalDress moves together with outerDress when leaving field.' },
      { symbol: 'DOMINATE', name: 'Dominate', ruleId: '7.39', badgeColor: 'rose', summary: 'Control opponent unit', details: 'Temporarily use opponent unit as your own; dominated VG drive checks use dominating player deck.' },
      { symbol: 'LEAP', name: 'Time Leap', ruleId: '7.33', badgeColor: 'cyan', summary: 'Bind → Call G+1', details: 'Bind RG, call Grade+1 from deck, return called card to bottom of deck at End Phase.' },
      { symbol: 'IMPRISON', name: 'Imprison (Prison Set Order)', ruleId: '17.5', badgeColor: 'blue', summary: 'Store opp cards in Order Zone', details: 'Cards stay in Prison Order Zone; owner may bail them out per Prison order text.' },
      { symbol: 'WINGS', name: 'White Wings / Black Wings', ruleId: '14.43', badgeColor: 'indigo', summary: 'Bind grades all odd / even', details: 'Checks all face-up cards in bind zone (empty bind fails both).' },
      { symbol: 'STATE', name: 'Brave / Oracle / Unite / Darkness / Powerful', ruleId: '14.17–45', badgeColor: 'teal', summary: 'Conditional keywords', details: 'Brave: Hand≤3. Oracle: Hand≥5. Unite: Called 2+. Darkness: Non-ride soul put. Powerful: Soul=0.' },
      { symbol: 'SET', name: 'Ritual / Thunderstrike / Shinken Hissatsu / Version Up', ruleId: '14.20–17.15', badgeColor: 'violet', summary: 'Count keywords', details: 'Ritual N: N+ G1 in drop. Thunderstrike N: N+ opp bind. Shinken Hissatsu: Dmg≥3. Version Up: Persona Ride or Dmg≥4.' },
      { symbol: 'FIGHT', name: 'Hollow / Charge / Engorge / Blaze / Harmony / Wave / Rescue / Retry', ruleId: '14.19–17.15', badgeColor: 'orange', summary: 'Auto / action keywords', details: 'Hollow retires at end of turn. Charge returns bottom after battle. Rescue heals N & deals N. Retry stands +5000.' },
      { symbol: 'ORDER', name: 'Music / Song / Arms / Product / Base / Garden', ruleId: '17.4–17.11', badgeColor: 'pink', summary: 'Special Order subtypes', details: 'Songs are "sung" (flip face down). Products are "operated". Arms equip to named VG. Music sits on back center.' },
      { symbol: 'BUDDY', name: 'Buddyfight / Flag / Call Cost / Soulguard / Gauge / ∞', ruleId: '17.16', badgeColor: 'amber', summary: 'Buddyfight mechanics', details: 'Flag max 1 per deck, Buddy Soul stack under RG, Soulguard prevents leaving, Link Attack shares power, ∞ compares higher.' },
      { symbol: 'EXTRA', name: 'World / Final Rush / Alchemix / Attach / Extra Turn', ruleId: '6.9–6.10, 7.42–43, 18.2', badgeColor: 'cyan', summary: 'Special game states', details: 'Worlds: Dark Night, Abyssal Dark Night, Stray Garden. Extra turns resolve LIFO (last added plays first).' },
    ],
  },
  {
    id: 'pseudo_markers',
    title: '7. Pseudo-Cards, Tokens, Tickets, Crests & Record Markers',
    subtitle: 'Supplements A1 & A2 (CR pp. 43–45, 55–65)',
    items: [
      { symbol: 'PROT', name: 'Protect Pseudo-card', ruleId: '15.3', badgeColor: 'sky', summary: 'Hand / GC only', details: 'Grade "protect", Sentinel + discard 1 to prevent hit. Erased outside hand/GC.' },
      { symbol: 'TKN', name: 'Token Units', ruleId: '15.4', badgeColor: 'emerald', summary: 'Field only', details: 'Plant (G0/5k), Vision (G3/13k Twin Drive), Evil Decoy (G0/0 Intercept), Shadow Army (G1/15k), Noblesserose, Momokke, Blast, Ahsha Fairy, Ubermensch, Zerith Fantôme.' },
      { symbol: 'TKT', name: 'Shield Tickets', ruleId: '15.5', badgeColor: 'amber', summary: 'Blitz Order tickets', details: 'Quick Shield (+5000), Guardian Shield (+20000), Persona Shield (+10000 / 2 Blitz Orders).' },
      { symbol: 'CREST', name: 'Crests', ruleId: '15.7', badgeColor: 'purple', summary: 'Crest Zone only', details: 'Chronojet, Messiah, Luard, Shiranui, Harri, Nightrose, Kiwame crests, Mushiking, Salome, Raging Form, Cecilia.' },
      { symbol: 'MRK', name: 'Dragontree Marker', ruleId: 'A2', badgeColor: 'emerald', summary: '+5000 on RC', details: 'During your turn, if VG has "Dragontree" or "Masques", units on that circle get +5000 Power.' },
      { symbol: 'MRK', name: 'Cradle Marker', ruleId: 'A2', badgeColor: 'rose', summary: 'Nullifies unit', details: 'Loses original abilities, Power reduced by original Power, cannot boost/intercept; searches same grade when retired.' },
      { symbol: 'MRK', name: 'Infinity Eyes Marker', ruleId: 'A2', badgeColor: 'cyan', summary: 'Record Marker', details: 'No inherent text; referenced by card abilities.' },
      { symbol: 'MRK', name: "Meer's Present", ruleId: '15.6', badgeColor: 'pink', summary: 'Hand marker', details: 'Effective zone: Hand only; erased anywhere else.' },
    ],
  },
];
