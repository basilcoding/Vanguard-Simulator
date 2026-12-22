import type { CardDefinition, EraIcon, GameFormat } from '@vanguard/schema';
import type { DeckList, DeckValidationIssue, DeckValidationSummary } from '@vanguard/protocol';
import { doesNationContainClan, resolveCanonicalNations } from '../mechanics/nations.js';
import { findErrataForCard, findMermaidTextCard } from './fighters-rules.js';

export interface FormatProfile {
  format: GameFormat;
  label: string;
  allowGDeck: boolean;
  allowRideDeck: boolean;
  requireRideDeck: boolean;
  requireGDeckStrideCrest: boolean;
  requireSingleClanInDeck: boolean;
  requireSingleNationInDeck: boolean;
  allowedEras: EraIcon[] | 'all';
  standardTriggerCaps: boolean;
}

export const FORMAT_PROFILES: Record<GameFormat, FormatProfile> = {
  premium: {
    format: 'premium',
    label: 'Premium – Clan Fight (All Eras, Single Clan, G-Deck 0–16)',
    allowGDeck: true,
    allowRideDeck: true,
    requireRideDeck: false,
    requireGDeckStrideCrest: false,
    requireSingleClanInDeck: true,
    requireSingleNationInDeck: false,
    allowedEras: 'all',
    standardTriggerCaps: false,
  },
  'premium-extreme': {
    format: 'premium-extreme',
    label: 'Premium – Extreme Fight (All Eras, Mixed Clans/Nations, No Ride Deck)',
    allowGDeck: true,
    allowRideDeck: false,
    requireRideDeck: false,
    requireGDeckStrideCrest: false,
    requireSingleClanInDeck: false,
    requireSingleNationInDeck: false,
    allowedEras: 'all',
    standardTriggerCaps: false,
  },
  'v-premium': {
    format: 'v-premium',
    label: 'V Premium – Clan Fight ([V] Icon, Single Clan, No Ride/G-Deck)',
    allowGDeck: false,
    allowRideDeck: false,
    requireRideDeck: false,
    requireGDeckStrideCrest: false,
    requireSingleClanInDeck: true,
    requireSingleNationInDeck: false,
    allowedEras: ['V'],
    standardTriggerCaps: false,
  },
  standard: {
    format: 'standard',
    label: 'Standard – Nation Fight ([D] Icon, Single Nation, 5-Card Ride Deck)',
    allowGDeck: false,
    allowRideDeck: true,
    requireRideDeck: true,
    requireGDeckStrideCrest: true,
    requireSingleClanInDeck: false,
    requireSingleNationInDeck: true,
    allowedEras: ['D'],
    standardTriggerCaps: true,
  },
};

const V_SD_EXCEPTION_RE = /^V-SD0[12]\/0(?:0[1-9]|1[0-4])EN$/i;
const STRIDE_DECKSET_CREST_RE =
  /chronojet dragon|alter ego messiah|dragheart,\s*luard|shiranui\s*["']?oboro["']?|masked magician,\s*harri|night fog,\s*nightrose/i;

export function isEnergyGeneratorCard(def: CardDefinition): boolean {
  return Boolean(def.grantsEnergyGenerator) || def.name.trim().toLowerCase() === 'energy generator';
}

export function isStrideEnablingCrest(def: CardDefinition): boolean {
  if (def.enablesStrideInStandard) return true;
  if (def.mainType !== 'crest' && def.mainType !== 'rideDeckCrest') return false;
  if (/perform\s*\[?stride\]?/i.test(def.verbatimText)) return true;
  return STRIDE_DECKSET_CREST_RE.test(def.name);
}

function isSentinelCard(def: CardDefinition): boolean {
  return def.isSentinel || def.abilities.some((a) => a.keywords?.includes('sentinel'));
}

function isAceUnitCard(def: CardDefinition): boolean {
  return def.isAceUnit || def.specialIcon === 'aceUnit';
}

function isExemptFromFactionRule(def: CardDefinition): boolean {
  if (def.clan === 'Cray Elemental' || def.clans.includes('Cray Elemental')) return true;
  if (isEnergyGeneratorCard(def)) return true;
  const hasAnyClan = Boolean(def.clan) || def.clans.length > 0;
  const hasAnyNation = Boolean(def.nation) || def.nations.length > 0;
  // CR 2.2.5: clanless/nationless orders. Fighter's Rules p.11: clanless/nationless units.
  if (!hasAnyClan && !hasAnyNation) {
    if (def.mainType === 'order' || def.mainType === 'unit' || def.mainType === 'rideDeckCrest' || def.mainType === 'crest') {
      return true;
    }
  }
  return false;
}

function getCardClans(def: CardDefinition): string[] {
  const s = new Set<string>();
  if (def.clan) s.add(def.clan);
  for (const c of def.clans) s.add(c);
  s.delete('Cray Elemental');
  return [...s];
}

function getCardCanonicalNations(def: CardDefinition): string[] {
  const s = new Set<string>();
  const raw = [...(def.nation ? [def.nation] : []), ...def.nations];
  for (const n of raw) {
    for (const resolved of resolveCanonicalNations(n)) s.add(resolved);
  }
  for (const c of getCardClans(def)) {
    for (const resolved of resolveCanonicalNations(c)) s.add(resolved);
  }
  return [...s];
}

function isCardEraAllowed(def: CardDefinition, profile: FormatProfile): boolean {
  if (profile.allowedEras === 'all') return true;
  // V-SD01/001EN~014EN and V-SD02/001EN~014EN count as [V] cards per Fighter's Rules p.2
  if (
    profile.allowedEras.includes('V') &&
    def.collectionNumber &&
    V_SD_EXCEPTION_RE.test(def.collectionNumber.trim())
  ) {
    return true;
  }
  // If eraIcon is unspecified (null/undefined), treat as dual/universal catalog card
  if (!def.eraIcon) return true;
  return profile.allowedEras.includes(def.eraIcon);
}

/**
 * Validates a DeckList against Comprehensive Rules ver. 4.59 (Section 8.1, 2.x, 14.x, 17.16.3, 18.6, Supplement B)
 * and official Cardfight!! Vanguard Fighter's Rules (Standard, V Premium, Premium Clan Fight, Premium Extreme Fight).
 * @rule 8.1.3 @rule 8.1.4.1 @rule 8.1.4.2 @rule 8.1.4.3 @rule 8.1.5 @rule 8.1.5.2 @rule 8.1.6 @rule 8.1.6.1 @rule 8.1.6.2 @rule 8.1.7 @rule 8.1.8 @rule 8.1.9 @rule 14.10.2 @rule 14.51.2.1 @rule 14.56.2 @rule 17.16.3.1 @rule 18.6 @rule 2.2.4 @rule 2.2.5 @rule B
 */
export function validateDeck(
  deck: DeckList,
  registry: Record<string, CardDefinition>,
  strictMode = false,
): { valid: boolean; issues: DeckValidationIssue[]; summary: DeckValidationSummary } {
  const issues: DeckValidationIssue[] = [];
  const profile = FORMAT_PROFILES[deck.format] ?? FORMAT_PROFILES.premium;

  const mainDefs = deck.mainDeckIds.map((id) => ({ id, def: registry[id] }));
  const rideDefs = (deck.rideDeckIds ?? []).map((id) => ({ id, def: registry[id] }));
  const gDefs = (deck.gDeckIds ?? []).map((id) => ({ id, def: registry[id] }));
  const crestDefs = (deck.crestIds ?? []).map((id) => ({ id, def: registry[id] }));
  const allEntries = [...mainDefs, ...rideDefs, ...gDefs];
  const mainRideEntries = [...mainDefs, ...rideDefs];

  // 8.1.1 Unknown cards & verification status
  for (const item of allEntries) {
    if (!item.def) {
      issues.push({
        ruleId: '8.1.1',
        severity: 'error',
        message: `Unknown card definition '${item.id}' not found in registry.`,
      });
    } else if (item.def.status !== 'verified') {
      issues.push({
        ruleId: item.def.status === 'blocked' ? 'blocked-card' : 'strict-verification',
        severity: strictMode || item.def.status === 'blocked' ? 'error' : 'warning',
        message:
          item.def.status === 'blocked'
            ? `${item.def.name} is currently blocked — unblock or mark Manual in Admin before playing.`
            : `${item.def.name} has status '${item.def.status}' (only verified cards auto-resolve in matches).`,
      });
    }
  }

  // Detect CR 8.1.3 / 17.16.3 Flag deck-size override
  let expectedMainCount = 50;
  for (const { def } of allEntries) {
    if (def?.deckSizeOverride !== undefined) {
      expectedMainCount = def.deckSizeOverride;
    }
  }

  // 8.1.4.1 Main deck size & forbidden card types (G units, tokens, pseudo-cards, crests)
  if (deck.mainDeckIds.length !== expectedMainCount) {
    issues.push({
      ruleId: '8.1.4.1',
      severity: 'error',
      message: `Main deck must contain exactly ${expectedMainCount} cards (currently ${deck.mainDeckIds.length}).`,
    });
  }
  for (const { def } of mainDefs) {
    if (!def) continue;
    if (def.subType === 'G') {
      issues.push({
        ruleId: '8.1.4.1',
        severity: 'error',
        message: `Main deck cannot include G unit '${def.name}'.`,
      });
    }
    if (def.isToken || def.specialType === 'protect' || def.specialType === 'ticket' || def.specialType === 'marker') {
      issues.push({
        ruleId: '8.1.4.1',
        severity: 'error',
        message: `Main deck cannot include token or pseudo-card '${def.name}'.`,
      });
    }
    if (def.mainType === 'crest' || def.mainType === 'rideDeckCrest') {
      issues.push({
        ruleId: '8.1.4.1',
        severity: 'error',
        message: `Crest card '${def.name}' cannot be placed in the main deck (place Ride Deck Crests in the Ride Deck).`,
      });
    }
  }

  // Validate optional deck-linked Crest cards (e.g. Stride Deckset skill crests)
  const crestNameCounts = new Map<string, number>();
  for (const item of crestDefs) {
    if (!item.def) {
      issues.push({
        ruleId: '8.1.1',
        severity: 'error',
        message: `Unknown crest definition '${item.id}' not found in registry.`,
      });
      continue;
    }
    if (item.def.mainType !== 'crest' && item.def.mainType !== 'rideDeckCrest') {
      issues.push({
        ruleId: '4.19',
        severity: 'error',
        message: `Crest slot may only hold Crest cards ('${item.def.name}' is '${item.def.mainType}').`,
      });
      continue;
    }
    if (item.def.mainType === 'rideDeckCrest' && deck.format === 'standard') {
      issues.push({
        ruleId: 'FR-RIDE',
        severity: 'warning',
        message: `Ride Deck Crest '${item.def.name}' should be attached to the Ride Deck Crest slot (5th card in Ride Deck).`,
      });
    }
    crestNameCounts.set(item.def.name, (crestNameCounts.get(item.def.name) ?? 0) + 1);
  }
  for (const [nm, cnt] of crestNameCounts) {
    if (cnt > 1) {
      issues.push({
        ruleId: '4.19',
        severity: 'error',
        message: `Crest slot should contain at most 1 copy of '${nm}' (found ${cnt}).`,
      });
    }
  }

  // 8.1.4.2 Ride deck composition & Fighter's Rules exceptions
  const crestCards = crestDefs.map((x) => x.def).filter((d): d is CardDefinition => Boolean(d));
  const rideCards = rideDefs.map((x) => x.def).filter((d): d is CardDefinition => Boolean(d));
  const rideCrests = rideCards.filter((d) => d.mainType === 'rideDeckCrest');
  const hasEnergyGenerator = rideCrests.some(isEnergyGeneratorCard) || crestCards.some(isEnergyGeneratorCard);
  const hasStrideCrest =
    rideCards.some(isStrideEnablingCrest) ||
    crestCards.some(isStrideEnablingCrest) ||
    rideCards.some((d) =>
      d.abilities.some((ab) =>
        ab.effects.some(
          (e) =>
            e.do === 'getCrest' &&
            /chronojet dragon|alter ego messiah|dragheart,\s*luard|shiranui\s*["']?oboro["']?|masked magician,\s*harri|night fog,\s*nightrose/i.test(e.crestName),
        ),
      ),
    );
  let specialRideDeckType: string | null = null;
  let expectedRideLabel = profile.allowRideDeck ? (profile.requireRideDeck ? '5 cards (G0-G3 + Crest)' : '0 or 4+') : '0 (Forbidden)';

  if (rideDefs.length > 0 && !profile.allowRideDeck) {
    issues.push({
      ruleId: 'FR-RIDE',
      severity: 'error',
      message: `Format '${deck.format}' does not permit a Ride Deck (Fighter's Rules).`,
    });
  } else if (profile.allowRideDeck) {
    for (const def of rideCards) {
      if (def.subType === 'G') {
        issues.push({
          ruleId: '8.1.4.2',
          severity: 'error',
          message: `Ride deck cannot include G unit '${def.name}'.`,
        });
      }
      if (def.mainType === 'crest') {
        issues.push({
          ruleId: '8.1.4.2',
          severity: 'error',
          message: `Skill crest '${def.name}' belongs in the Crest slot, not the Ride Deck (only Ride Deck Crests such as Energy Generator go in the Ride Deck).`,
        });
      }
      if (def.isToken || def.specialType === 'protect' || def.specialType === 'ticket' || def.specialType === 'marker') {
        issues.push({
          ruleId: '8.1.4.2',
          severity: 'error',
          message: `Ride deck cannot include token or pseudo-card '${def.name}'.`,
        });
      }
    }

    if (deck.format === 'standard') {
      if (rideDefs.length === 0) {
        issues.push({
          ruleId: 'FR-RIDE',
          severity: 'error',
          message: 'Standard format requires a Ride Deck (normally 5 cards: G0, G1, G2, G3 units + 1 Ride Deck Crest).',
        });
      } else {
        const isGriphosid = rideCards.some((d) => d.grade === 0 && /griphosid/i.test(d.name));
        const isToukenTraining = rideCards.some(
          (d) => d.isTrainingEquipment || /training equipment/i.test(d.name),
        );
        const isSephirosid = rideCards.some((d) => d.grade === 0 && /sephirosid/i.test(d.name));
        const isBuddyfightRide = rideCards.some(
          (d) => d.isBuddyMonster || (d.clan === 'Buddyfight' && rideDefs.length === 6),
        );
        const isKiryu = rideCards.some((d) => d.grade === 0 && /kazuma kiryu/i.test(d.name));

        if (isGriphosid) {
          specialRideDeckType = 'Griphosid (6 cards)';
          expectedRideLabel = '6 cards (G0 + Calamity G1-G3 + OverTrigger + Crest)';
          if (rideDefs.length !== 6) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Griphosid Ride Deck must contain exactly 6 cards (currently ${rideDefs.length}).`,
            });
          }
          const hasOverInRide = rideCards.some((d) => d.triggerIcon === 'over');
          const calamityUnits = rideCards.filter(
            (d) => (d.isCalamity || /calamity/i.test(`${d.name} ${d.verbatimText}`)) && d.grade >= 1 && d.grade <= 3,
          );
          const missingCalGrades = [1, 2, 3].filter(
            (g) => calamityUnits.filter((d) => d.grade === g).length !== 1,
          );
          if (!hasOverInRide) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: 'Griphosid Ride Deck must include 1 OverTrigger card.',
            });
          }
          if (missingCalGrades.length > 0) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Griphosid Ride Deck must include exactly 1 Calamity card for each of grades 1, 2, and 3 (mismatch at G${missingCalGrades.join(', G')}).`,
            });
          }
          if (rideCrests.length !== 1) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Griphosid Ride Deck must include exactly 1 Ride Deck Crest (found ${rideCrests.length}).`,
            });
          }
        } else if (isToukenTraining) {
          specialRideDeckType = 'Touken Ranbu Training Equipment (6 cards)';
          expectedRideLabel = '6 cards (Training Equip + 4 Units + Crest)';
          if (rideDefs.length !== 6) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Touken Ranbu Training Equipment Ride Deck must contain 6 cards (currently ${rideDefs.length}).`,
            });
          }
          if (rideCrests.length !== 1) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Ride Deck must include 1 Ride Deck Crest (found ${rideCrests.length}).`,
            });
          }
          const units = rideCards.filter((d) => d.mainType === 'unit');
          const unitNames = new Set(units.map((u) => u.name));
          const hasG0 = units.some((u) => u.grade === 0);
          const hasG1 = units.some((u) => u.grade === 1);
          const hasG2 = units.some((u) => u.grade === 2);
          const hasNonKiwame = units.some((u) => !/kiwame/i.test(u.name));
          if (units.length !== 4 || unitNames.size !== 4 || !hasG0 || !hasG1 || !hasG2 || !hasNonKiwame) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: 'Training Equipment Ride Deck requires 4 unit cards with different names (G0, G1, G2, and one without "Kiwame" in its name).',
            });
          }
        } else if (isSephirosid) {
          specialRideDeckType = 'Sephirosid (5 cards)';
          expectedRideLabel = '5 cards (G0 + Blessing G1-G3 + Crest)';
          if (rideDefs.length !== 5) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Sephirosid Ride Deck must contain 5 cards (currently ${rideDefs.length}).`,
            });
          }
          const blessingUnits = rideCards.filter(
            (d) => (d.isBlessing || /blessing/i.test(`${d.name} ${d.verbatimText}`)) && d.grade >= 1 && d.grade <= 3,
          );
          const missingBlessGrades = [1, 2, 3].filter(
            (g) => blessingUnits.filter((d) => d.grade === g).length !== 1,
          );
          if (missingBlessGrades.length > 0) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Sephirosid Ride Deck must include exactly 1 Blessing card for each of grades 1, 2, and 3 (mismatch at G${missingBlessGrades.join(', G')}).`,
            });
          }
          if (rideCrests.length !== 1) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Sephirosid Ride Deck must include 1 Ride Deck Crest (found ${rideCrests.length}).`,
            });
          }
        } else if (isBuddyfightRide) {
          specialRideDeckType = 'Buddyfight (6 cards)';
          expectedRideLabel = '6 cards (G0-G3 + Buddy Monster + Crest)';
          if (rideDefs.length !== 6) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Buddyfight Ride Deck with a Buddy Monster must contain 6 cards (currently ${rideDefs.length}).`,
            });
          }
          if (rideCrests.length !== 1) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Buddyfight Ride Deck must include 1 Ride Deck Crest (found ${rideCrests.length}).`,
            });
          }
        } else {
          if (isKiryu) {
            specialRideDeckType = 'Kazuma Kiryu (Yakuza G1-G3)';
            const nonYakuza = rideCards.filter(
              (d) =>
                d.mainType === 'unit' &&
                d.grade >= 1 &&
                d.grade <= 3 &&
                !/yakuza/i.test(`${d.race ?? ''} ${d.clan ?? ''} ${d.clans.join(' ')}`),
            );
            if (nonYakuza.length > 0) {
              issues.push({
                ruleId: 'FR-RIDE',
                severity: 'error',
                message: `Kazuma Kiryu Ride Deck requires grade 1-3 units with <<Yakuza>> (invalid: ${nonYakuza.map((d) => d.name).join(', ')}).`,
              });
            }
          }

          // Standard normal Ride Deck: 1 G0, 1 G1, 1 G2, 1 G3 unit + 1 Ride Deck Crest
          if (rideDefs.length !== 5) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Standard Ride Deck must contain 5 cards: 1× G0, 1× G1, 1× G2, 1× G3 unit + 1× Ride Deck Crest (currently ${rideDefs.length}).`,
            });
          }
          const units = rideCards.filter((d) => d.mainType === 'unit');
          for (const g of [0, 1, 2, 3]) {
            const countG = units.filter((d) => d.grade === g).length;
            if (countG !== 1) {
              issues.push({
                ruleId: 'FR-RIDE',
                severity: 'error',
                message: `Standard Ride Deck must contain exactly 1 grade ${g} unit (found ${countG}).`,
              });
            }
          }
          if (rideCrests.length !== 1) {
            issues.push({
              ruleId: 'FR-RIDE',
              severity: 'error',
              message: `Standard Ride Deck must contain exactly 1 Ride Deck Crest such as Energy Generator (found ${rideCrests.length}).`,
            });
          }
        }
      }
    } else if (rideDefs.length > 0 && rideDefs.length < 4) {
      issues.push({
        ruleId: '8.1.4.2',
        severity: 'error',
        message: `Ride deck must contain 4 or more cards when used (currently ${rideDefs.length}).`,
      });
    }
  }

  // 8.1.4.3 & 18.6 G deck rules
  const maxGCount = profile.allowGDeck || (profile.requireGDeckStrideCrest && hasStrideCrest) ? 16 : 0;
  if (gDefs.length > 0) {
    if (!profile.allowGDeck) {
      if (profile.requireGDeckStrideCrest && hasStrideCrest) {
        // Allowed via Stride Deckset crest per Fighter's Rules ※2 / CR 18.6
      } else {
        issues.push({
          ruleId: deck.format === 'standard' ? '18.6' : '8.1.4.3',
          severity: 'error',
          message:
            deck.format === 'standard'
              ? 'Standard format only allows a G Deck when your Ride Deck includes a Stride Deckset Ride Deck Crest (Fighter\'s Rules ※2 / CR 18.6).'
              : `Format '${deck.format}' does not permit a G Deck.`,
        });
      }
    }
    if (gDefs.length > 16) {
      issues.push({
        ruleId: '8.1.4.3',
        severity: 'error',
        message: `G deck must have 16 or fewer cards (currently ${gDefs.length}).`,
      });
    }
    for (const { def } of gDefs) {
      if (def && def.subType !== 'G') {
        issues.push({
          ruleId: '8.1.4.3',
          severity: 'error',
          message: `G deck card '${def.name}' must have subtype 'G'.`,
        });
      }
    }
  }

  // 8.1.5 / 8.1.5.2 / 2.1.2 / 8.1.9 Name copy limits (honors CR 8.1.3 maxCopiesInDeck override)
  const mainRideCounts = new Map<string, number>();
  const mainRideLimitByName = new Map<string, number>();
  for (const { def } of mainRideEntries) {
    if (!def) continue;
    const names = [...new Set([def.name, ...def.additionalNames])];
    for (const nm of names) {
      mainRideCounts.set(nm, (mainRideCounts.get(nm) ?? 0) + 1);
      if (def.maxCopiesInDeck !== undefined) {
        mainRideLimitByName.set(nm, Math.max(mainRideLimitByName.get(nm) ?? 4, def.maxCopiesInDeck));
      }
    }
  }
  const duplicateNameViolations: string[] = [];
  for (const [name, count] of mainRideCounts) {
    const limit = mainRideLimitByName.get(name) ?? 4;
    if (count > limit) {
      duplicateNameViolations.push(`${name} (${count}/${limit})`);
      issues.push({
        ruleId: '8.1.5',
        severity: 'error',
        message: `Main + Ride deck exceeds ${limit} copies of '${name}' (${count}).`,
      });
    }
  }

  const gCounts = new Map<string, number>();
  const gLimitByName = new Map<string, number>();
  for (const { def } of gDefs) {
    if (!def) continue;
    const names = [...new Set([def.name, ...def.additionalNames])];
    for (const nm of names) {
      gCounts.set(nm, (gCounts.get(nm) ?? 0) + 1);
      if (def.maxCopiesInDeck !== undefined) {
        gLimitByName.set(nm, Math.max(gLimitByName.get(nm) ?? 4, def.maxCopiesInDeck));
      }
    }
  }
  for (const [name, count] of gCounts) {
    const limit = gLimitByName.get(name) ?? 4;
    if (count > limit) {
      duplicateNameViolations.push(`${name} [G] (${count}/${limit})`);
      issues.push({
        ruleId: '8.1.5.2',
        severity: 'error',
        message: `G deck exceeds ${limit} copies of '${name}' (${count}).`,
      });
    }
  }

  // 8.1.6 Triggers, 8.1.7 Sentinels, 8.1.8 Regalis Piece, 14.56.2 Ace Unit, 17.16.3.1 Flag
  let triggerCount = 0;
  let criticalCount = 0;
  let drawCount = 0;
  let frontCount = 0;
  let standCount = 0;
  let healCount = 0;
  let overCount = 0;
  let sentinelCount = 0;
  let regalisCount = 0;
  let aceCount = 0;
  let flagCount = 0;
  let eraMismatches = 0;

  for (const { def } of mainRideEntries) {
    if (!def) continue;
    if (def.triggerIcon !== null) {
      triggerCount += 1;
      if (def.triggerIcon === 'critical') criticalCount += 1;
      else if (def.triggerIcon === 'draw') drawCount += 1;
      else if (def.triggerIcon === 'front') frontCount += 1;
      else if (def.triggerIcon === 'stand') standCount += 1;
      else if (def.triggerIcon === 'heal') healCount += 1;
      else if (def.triggerIcon === 'over') overCount += 1;
    }
    if (isSentinelCard(def)) sentinelCount += 1;
    if (def.isRegalisPiece) regalisCount += 1;
  }

  // Ace Unit (14.56.2) & Flag (17.16.3.1) apply across the ENTIRE deck (Main + Ride + G)
  for (const { def } of allEntries) {
    if (!def) continue;
    if (isAceUnitCard(def)) aceCount += 1;
    if (def.isFlag) flagCount += 1;

    if (!isCardEraAllowed(def, profile)) {
      eraMismatches += 1;
      issues.push({
        ruleId: 'FR-ERA',
        severity: 'error',
        message: `Card '${def.name}' has format icon [${def.eraIcon}] which is not legal in '${deck.format}' (Fighter's Rules).`,
      });
    }
  }

  if (triggerCount !== 16) {
    issues.push({
      ruleId: '8.1.6',
      severity: 'error',
      message: `Main + Ride deck must contain exactly 16 triggers (currently ${triggerCount}).`,
    });
  }
  if (healCount > 4) {
    issues.push({
      ruleId: '8.1.6.1',
      severity: 'error',
      message: `Deck may contain at most 4 Heal triggers (currently ${healCount}).`,
    });
  }
  if (overCount > 1) {
    issues.push({
      ruleId: '8.1.6.2',
      severity: 'error',
      message: `Deck may contain at most 1 OverTrigger (currently ${overCount}).`,
    });
  }
  if (profile.standardTriggerCaps) {
    if (criticalCount > 8) {
      issues.push({
        ruleId: 'FR-TRIG',
        severity: 'error',
        message: `Standard deck may contain at most 8 Critical triggers (currently ${criticalCount}).`,
      });
    }
    if (drawCount > 8) {
      issues.push({
        ruleId: 'FR-TRIG',
        severity: 'error',
        message: `Standard deck may contain at most 8 Draw triggers (currently ${drawCount}).`,
      });
    }
    if (frontCount > 8) {
      issues.push({
        ruleId: 'FR-TRIG',
        severity: 'error',
        message: `Standard deck may contain at most 8 Front triggers (currently ${frontCount}).`,
      });
    }
    if (standCount > 0) {
      issues.push({
        ruleId: 'FR-TRIG',
        severity: 'error',
        message: `Standard format does not permit Stand triggers (currently ${standCount}).`,
      });
    }
  }
  if (sentinelCount > 4) {
    issues.push({
      ruleId: '8.1.7',
      severity: 'error',
      message: `Deck may contain at most 4 Sentinels (currently ${sentinelCount}).`,
    });
  }
  if (regalisCount > 1) {
    issues.push({
      ruleId: '8.1.8',
      severity: 'error',
      message: `Deck may contain at most 1 Regalis Piece (currently ${regalisCount}).`,
    });
  }
  if (aceCount > 1) {
    issues.push({
      ruleId: '14.56.2',
      severity: 'error',
      message: `Deck may contain at most 1 Ace Unit across Main, Ride, and G decks (currently ${aceCount}).`,
    });
  }
  if (flagCount > 1) {
    issues.push({
      ruleId: '17.16.3.1',
      severity: 'error',
      message: `Deck may contain at most 1 Flag card across the deck (currently ${flagCount}).`,
    });
  }

  // Nation & Clan checks across Main + Ride + G (Supplement B, 2.2.4, 2.2.5, Fighter's Rules)
  const nationsSeen = new Set<string>();
  const clansSeen = new Set<string>();
  const commonNationsRef: { value: Set<string> | null } = { value: null };
  const nationOnlyCards: CardDefinition[] = [];

  for (const { def } of allEntries) {
    if (!def || isExemptFromFactionRule(def)) continue;
    const cardClans = getCardClans(def);
    const cardNations = getCardCanonicalNations(def);
    for (const n of cardNations) nationsSeen.add(n);
    for (const c of cardClans) clansSeen.add(c);

    if (cardNations.length > 0) {
      if (commonNationsRef.value === null) {
        commonNationsRef.value = new Set(cardNations);
      } else {
        commonNationsRef.value = new Set([...commonNationsRef.value].filter((n) => cardNations.includes(n)));
      }
    }
    if (cardClans.length === 0 && cardNations.length > 0) {
      nationOnlyCards.push(def);
    }
  }

  const commonNations = commonNationsRef.value;

  if (profile.requireSingleNationInDeck && commonNations !== null && commonNations.size === 0 && nationsSeen.size > 1) {
    issues.push({
      ruleId: 'B',
      severity: 'error',
      message: `Deck cards belong to incompatible nations: ${[...nationsSeen].join(', ')} (Fighter's Rules / Supplement B).`,
    });
  }

  if (profile.requireSingleClanInDeck) {
    if (clansSeen.size > 1) {
      issues.push({
        ruleId: 'B',
        severity: 'error',
        message: `${deck.format === 'v-premium' ? 'V-Premium' : 'Premium Clan Fight'} deck cards must belong to a single clan (found: ${[...clansSeen].join(', ')}).`,
      });
    } else if (clansSeen.size === 1) {
      const deckClan = [...clansSeen][0]!;
      for (const noc of nationOnlyCards) {
        const rawNations = [...(noc.nation ? [noc.nation] : []), ...noc.nations];
        const ok = rawNations.some((n) => doesNationContainClan(n, deckClan));
        if (!ok) {
          issues.push({
            ruleId: 'B',
            severity: 'error',
            message: `Nation card '${noc.name}' (${rawNations.join('/')}) does not match clan '${deckClan}' (Supplement B).`,
          });
        }
      }
    } else if (commonNations !== null && commonNations.size === 0 && nationsSeen.size > 1) {
      issues.push({
        ruleId: 'B',
        severity: 'error',
        message: `Nation cards belong to incompatible nations: ${[...nationsSeen].join(', ')} (Supplement B).`,
      });
    }
  }

  // Fighter's Rules p.4 (Latest Print Errata) & p.11 (Mermaid Text PDF Reference)
  const mermaidTextCards: string[] = [];
  const errataCards: string[] = [];
  const seenMermaid = new Set<string>();
  const seenErrata = new Set<string>();
  for (const { def } of allEntries) {
    if (!def) continue;
    const mRef = findMermaidTextCard(def);
    if (mRef && !seenMermaid.has(mRef.collectionNumber)) {
      seenMermaid.add(mRef.collectionNumber);
      mermaidTextCards.push(`${mRef.name} (${mRef.collectionNumber})`);
      issues.push({
        ruleId: 'FR-MERMAID',
        severity: 'warning',
        message: `'${mRef.name}' (${mRef.collectionNumber}) uses Mermaid Text — print and bring the official English text PDF reference (Fighter's Rules p.11).`,
      });
    }
    const eRef = findErrataForCard(def);
    if (eRef && !seenErrata.has(eRef.oldCollectionNumber)) {
      seenErrata.add(eRef.oldCollectionNumber);
      errataCards.push(`${eRef.cardName} (${eRef.oldCollectionNumber} → ${eRef.latestCollectionNumber})`);
      issues.push({
        ruleId: 'FR-ERRATA',
        severity: 'warning',
        message: `'${eRef.cardName}' (${eRef.oldCollectionNumber}) has updated official text — resolve using '${eRef.latestCollectionNumber}' (Fighter's Rules p.4).`,
      });
    }
  }

  // Fighter's Rules pp. 7–10 Sleeve & Equipment Compliance checks (when tournamentPrep metadata is present)
  let sleeveCompliant = true;
  if (deck.tournamentPrep) {
    const tp = deck.tournamentPrep;
    if (tp.mainSleeveLayers < 1 || tp.mainSleeveLayers > 3) {
      sleeveCompliant = false;
      issues.push({
        ruleId: 'FR-SLEEVE',
        severity: 'error',
        message: `Main Deck must use 1 to 3 layers of sleeves (configured: ${tp.mainSleeveLayers}; Fighter's Rules pp.7–9).`,
      });
    }
    if (tp.mainSleeveStyle !== 'opaque-mini') {
      sleeveCompliant = false;
      issues.push({
        ruleId: 'FR-SLEEVE',
        severity: 'error',
        message: `Invalid Main Deck sleeve setup '${tp.mainSleeveStyle}': use opaque mini-sized sleeves as first layer (no clear-only, regular-only, opaque-over-patterned, or card loaders; Fighter's Rules pp.7–10).`,
      });
    }
    if (
      (rideDefs.length > 0 || gDefs.length > 0 || rideCrests.length > 0) &&
      (!tp.rideGSleeveDifferentFromMain || tp.rideGSleeveColor === tp.mainSleeveColor)
    ) {
      sleeveCompliant = false;
      issues.push({
        ruleId: 'FR-SLEEVE',
        severity: 'error',
        message: 'Ride Deck, G Deck, and Ride Deck Crest must use different sleeves from your Main Deck (Fighter\'s Rules p.10).',
      });
    }
    if (hasEnergyGenerator && !tp.energyTracker) {
      issues.push({
        ruleId: 'FR-ENERGY',
        severity: 'warning',
        message: 'Prepare 10 official Energy cards or 1 Energy Counter + Fighter\'s Coin (no dice/items >2.5×4cm; Fighter\'s Rules p.6).',
      });
    }
    if (mermaidTextCards.length > 0 && !tp.mermaidRefPrinted) {
      issues.push({
        ruleId: 'FR-MERMAID',
        severity: 'warning',
        message: 'Confirm printed official English text PDF is ready for your Mermaid Text card(s) (Fighter\'s Rules p.11).',
      });
    }
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
    summary: {
      format: deck.format,
      mainCount: deck.mainDeckIds.length,
      expectedMainCount,
      rideCount: deck.rideDeckIds?.length ?? 0,
      expectedRideLabel,
      gCount: deck.gDeckIds?.length ?? 0,
      maxGCount,
      triggerCount,
      criticalCount,
      drawCount,
      frontCount,
      standCount,
      healCount,
      overCount,
      sentinelCount,
      regalisCount,
      aceCount,
      flagCount,
      detectedNations: [...nationsSeen],
      detectedClans: [...clansSeen],
      hasEnergyGenerator,
      hasStrideCrest,
      rideCrestCount: rideCrests.length,
      crestCount: crestCards.length,
      mermaidTextCards,
      errataCards,
      sleeveCompliant,
      specialRideDeckType,
      eraMismatches,
      duplicateNameViolations,
    },
  };
}
