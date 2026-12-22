import { describe, expect, it } from 'vitest';
import {
  CR_4_59_RULES,
  GOLDEN_CARDS,
  PRIMITIVE_REGISTRY,
  STARTER_DECKS,
  backTranslateAbilities,
  buildCompilerPromptPrimitives,
  buildStarterRegistry,
  resolveCanonicalNation,
  searchRuleRecords,
  validateDeck,
} from './index.js';
import type { Ability } from '@vanguard/schema';

describe('@vanguard/rulesets Premium & Registry', () => {
  it('loads CR 4.59 rules and supports FTS-style rule search', () => {
    expect(CR_4_59_RULES.length).toBeGreaterThan(60);
    const hits = searchRuleRecords(CR_4_59_RULES, 'Persona Ride');
    expect(hits.some((r) => r.id === '6.3.8' || r.id === '7.15.1.4')).toBe(true);
    expect(resolveCanonicalNation('Royal Paladin')).toBe('Keter Sanctuary');
    expect(resolveCanonicalNation('Narukami')).toBe('Dragon Empire');
  });

  it('validates all 6 starter decks (Premium, V-Premium, Standard) cleanly with zero errors', () => {
    const registry = buildStarterRegistry();
    expect(STARTER_DECKS.length).toBe(6);
    expect(new Set(STARTER_DECKS.map((d) => d.format))).toEqual(new Set(['premium', 'v-premium', 'standard']));
    for (const deck of STARTER_DECKS) {
      const result = validateDeck(deck, registry, true);
      expect(result.issues).toEqual([]);
      expect(result.valid).toBe(true);
    }
  });

  it('rejects illegal deck compositions with exact CR 4.59 rule citations', () => {
    const registry = buildStarterRegistry();
    const badDeck = structuredClone(STARTER_DECKS[0]!);
    badDeck.mainDeckIds.pop(); // 49 cards -> 8.1.4.1 & 8.1.6
    badDeck.mainDeckIds.push('de-g1-spark'); // wrong nation -> B
    const result = validateDeck(badDeck, registry, true);
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.ruleId === '8.1.6')).toBe(true);
    expect(result.issues.some((i) => i.ruleId === 'B')).toBe(true);
  });

  it('generates compiler prompts from registry and back-translates golden set deterministically', () => {
    const prompt = buildCompilerPromptPrimitives();
    expect(prompt).toContain('counterBlast');
    expect(prompt).toContain('powerBoost');
    expect(PRIMITIVE_REGISTRY.length).toBeGreaterThan(35);

    for (const gc of GOLDEN_CARDS) {
      const clauses = backTranslateAbilities(gc.expectedAbilities as Ability[]);
      expect(clauses.length).toBe(gc.expectedAbilities.length);
      expect(clauses[0]!.text.length).toBeGreaterThan(10);
    }
  });

  it('enforces CR 4.59 Section 8.1 and official Fighter\'s Rules across all 4 formats', () => {
    const reg = buildStarterRegistry();
    const mk = (id: string, overrides: Record<string, unknown>) => ({
      ...reg['ks-g1-scout']!,
      id,
      name: id,
      additionalNames: [],
      ...overrides,
    });

    // 1. Multi-name 4-copy limit (8.1.5 / 2.1.2)
    reg['alt-blade'] = mk('alt-blade', { name: 'Blaster Blade Spirit', additionalNames: ['Radiant Blade Knight'] });
    const multiDeck = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-sovereign')!);
    multiDeck.mainDeckIds[15] = 'ks-g2-blade'; // ensure 4 copies of Radiant Blade Knight
    multiDeck.mainDeckIds[1] = 'alt-blade'; // 5th copy via additionalNames!
    const multiRes = validateDeck(multiDeck, reg, true);
    expect(multiRes.valid).toBe(false);
    expect(multiRes.issues.some((i) => i.ruleId === '8.1.5' && i.message.includes('Radiant Blade Knight'))).toBe(true);

    // 2. Sentinels <= 4 (8.1.7), Regalis <= 1 (8.1.8), Ace <= 1 across ENTIRE deck incl. G (14.56.2), Flag <= 1 (17.16.3.1)
    reg['reg-a'] = mk('reg-a', { mainType: 'order', isRegalisPiece: true, grade: 1, power: 0, shield: null });
    reg['reg-b'] = mk('reg-b', { mainType: 'order', isRegalisPiece: true, grade: 2, power: 0, shield: null });
    reg['ace-main'] = mk('ace-main', { isAceUnit: true, specialIcon: 'aceUnit' });
    reg['ace-g'] = mk('ace-g', { subType: 'G', grade: 4, isAceUnit: true, specialIcon: 'aceUnit' });
    reg['flag-a'] = mk('flag-a', { isFlag: true });
    reg['flag-b'] = mk('flag-b', { isFlag: true });
    reg['tok-bad'] = mk('tok-bad', { isToken: true });

    const limDeck = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-sovereign')!);
    limDeck.mainDeckIds[0] = 'ks-g1-pg'; // 5th sentinel
    limDeck.mainDeckIds[5] = 'reg-a';
    limDeck.mainDeckIds[6] = 'reg-b';
    limDeck.mainDeckIds[7] = 'ace-main';
    limDeck.gDeckIds = [...limDeck.gDeckIds, 'ace-g'];
    limDeck.mainDeckIds[8] = 'flag-a';
    limDeck.mainDeckIds[9] = 'flag-b';
    limDeck.mainDeckIds[10] = 'tok-bad';
    const limRes = validateDeck(limDeck, reg, true);
    expect(limRes.issues.some((i) => i.ruleId === '8.1.7')).toBe(true);
    expect(limRes.issues.some((i) => i.ruleId === '8.1.8')).toBe(true);
    expect(limRes.issues.some((i) => i.ruleId === '14.56.2')).toBe(true);
    expect(limRes.issues.some((i) => i.ruleId === '17.16.3.1')).toBe(true);
    expect(limRes.issues.some((i) => i.ruleId === '8.1.4.1' && i.message.includes('token'))).toBe(true);

    // 3. Standard: Trigger caps (<=8 Crit/Draw/Front, 0 Stand), 5-card Ride Deck (incl. Crest), G-Deck needs Stride Crest, [D] era only
    reg['v-only-card'] = mk('v-only-card', { eraIcon: 'V' });
    reg['vsd-exempt'] = mk('vsd-exempt', { eraIcon: 'D', collectionNumber: 'V-SD01/005EN' });
    reg['ks-stand'] = mk('ks-stand', { grade: 0, power: 5000, shield: 10000, subType: 'trigger', triggerIcon: 'stand', triggerPower: 5000 });
    reg['stride-crest'] = mk('stride-crest', {
      name: 'Chronojet Dragon',
      mainType: 'rideDeckCrest',
      grade: 0,
      power: 0,
      shield: null,
      critical: 0,
      nation: undefined,
      nations: [],
      clan: undefined,
      clans: [],
      eraIcon: 'D',
      enablesStrideInStandard: true,
    });
    const stdBad = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    stdBad.rideDeckIds = stdBad.rideDeckIds.slice(0, 4); // missing Crest!
    stdBad.gDeckIds = ['ks-g4-stride']; // G-Deck without Stride Crest -> 18.6!
    stdBad.mainDeckIds[5] = 'v-only-card'; // V card in Standard -> FR-ERA!
    stdBad.mainDeckIds[34] = 'ks-stand'; // Stand trigger in Standard -> FR-TRIG!
    // Replace 6 triggers with ks-trig-crit (3 existing + 6 = 9 Critical triggers > 8!)
    stdBad.mainDeckIds[38] = 'ks-trig-crit';
    stdBad.mainDeckIds[39] = 'ks-trig-crit';
    stdBad.mainDeckIds[40] = 'ks-trig-crit';
    stdBad.mainDeckIds[41] = 'ks-trig-crit';
    stdBad.mainDeckIds[42] = 'ks-trig-crit';
    stdBad.mainDeckIds[43] = 'ks-trig-crit';
    const stdRes = validateDeck(stdBad, reg, true);
    expect(stdRes.issues.some((i) => i.ruleId === 'FR-RIDE')).toBe(true);
    expect(stdRes.issues.some((i) => i.ruleId === '18.6')).toBe(true);
    expect(stdRes.issues.some((i) => i.ruleId === 'FR-ERA')).toBe(true);
    expect(stdRes.issues.some((i) => i.ruleId === 'FR-TRIG' && i.message.includes('Stand'))).toBe(true);
    expect(stdRes.issues.some((i) => i.ruleId === 'FR-TRIG' && i.message.includes('Critical'))).toBe(true);

    // Standard with Stride Crest ALLOWS a [D]-era Stride G-Unit in G-Deck!
    reg['d-stride-g4'] = mk('d-stride-g4', {
      name: 'Chronodragon Nextage (D)',
      subType: 'G',
      grade: 4,
      power: 15000,
      shield: null,
      eraIcon: 'D',
    });
    const stdStrideOk = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    stdStrideOk.rideDeckIds[4] = 'stride-crest';
    stdStrideOk.gDeckIds = ['d-stride-g4'];
    expect(validateDeck(stdStrideOk, reg, true).valid).toBe(true);

    // 4. V-Premium: forbids Ride Deck & G Deck, accepts V-SD01/005EN exception, rejects [D] icon cards
    reg['d-only-card'] = mk('d-only-card', { eraIcon: 'D' });
    const vBad = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-v')!);
    vBad.rideDeckIds = ['ks-g0-squire', 'ks-g1-scout', 'ks-g2-blade', 'ks-g3-sovereign'];
    vBad.gDeckIds = ['ks-g4-stride'];
    vBad.mainDeckIds[5] = 'd-only-card';
    vBad.mainDeckIds[6] = 'vsd-exempt';
    const vRes = validateDeck(vBad, reg, true);
    expect(vRes.issues.some((i) => i.ruleId === 'FR-RIDE')).toBe(true);
    expect(vRes.issues.some((i) => i.ruleId === '8.1.4.3')).toBe(true);
    const vEraMsgs = vRes.issues.filter((i) => i.ruleId === 'FR-ERA').map((i) => i.message);
    expect(vEraMsgs.some((m) => m.includes('d-only-card'))).toBe(true);
    expect(vEraMsgs.some((m) => m.includes('vsd-exempt'))).toBe(false); // V-SD01/005EN exception passes!

    // 5. Premium Clan Fight: single clan + Supplement B nation-only card allowed; opposing nation/clan rejected
    reg['ks-nat-only'] = mk('ks-nat-only', { clan: undefined, clans: [], nation: 'United Sanctuary', nations: ['United Sanctuary'] });
    reg['de-nat-only'] = mk('de-nat-only', { clan: undefined, clans: [], nation: 'Dragon Empire', nations: ['Dragon Empire'] });
    reg['clanless-unit'] = mk('clanless-unit', { clan: undefined, clans: [], nation: undefined, nations: [] });
    const premOk = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-sovereign')!);
    premOk.mainDeckIds[5] = 'ks-nat-only';
    premOk.mainDeckIds[6] = 'clanless-unit';
    expect(validateDeck(premOk, reg, true).valid).toBe(true);
    premOk.mainDeckIds[7] = 'de-nat-only';
    expect(validateDeck(premOk, reg, true).issues.some((i) => i.ruleId === 'B')).toBe(true);

    // 6. Premium Extreme Fight: mixes clans/nations freely, forbids Ride Deck!
    const extOk = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-sovereign')!);
    extOk.format = 'premium-extreme';
    extOk.mainDeckIds[5] = 'de-g1-spark';
    extOk.mainDeckIds[6] = 'de-nat-only';
    expect(validateDeck(extOk, reg, true).valid).toBe(true);
    extOk.rideDeckIds = ['ks-g0-squire', 'ks-g1-scout', 'ks-g2-blade', 'ks-g3-sovereign'];
    expect(validateDeck(extOk, reg, true).issues.some((i) => i.ruleId === 'FR-RIDE')).toBe(true);

    // 7. CR 8.1.3 / 8.1.9 maxCopiesInDeck override allows >4 copies cleanly
    reg['swarm-card'] = mk('swarm-card', { name: 'Swarm Knight', maxCopiesInDeck: 16 });
    const swarmDeck = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-sovereign')!);
    for (let i = 5; i < 11; i++) swarmDeck.mainDeckIds[i] = 'swarm-card';
    expect(validateDeck(swarmDeck, reg, true).valid).toBe(true);

    // 8. Griphosid 6-card Ride Deck exception (Fighter's Rules p.5)
    reg['griph-g0'] = mk('griph-g0', { name: 'Griphosid', grade: 0, mainType: 'unit', eraIcon: 'D' });
    reg['cal-1'] = mk('cal-1', { name: 'Calamity G1', grade: 1, isCalamity: true, eraIcon: 'D' });
    reg['cal-2'] = mk('cal-2', { name: 'Calamity G2', grade: 2, isCalamity: true, eraIcon: 'D' });
    reg['cal-3'] = mk('cal-3', { name: 'Calamity G3', grade: 3, isCalamity: true, eraIcon: 'D' });
    const griphDeck = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    griphDeck.mainDeckIds = griphDeck.mainDeckIds.filter((id) => id !== 'ks-trig-over');
    griphDeck.mainDeckIds.push('ks-g1-scout');
    griphDeck.rideDeckIds = ['griph-g0', 'cal-1', 'cal-2', 'cal-3', 'ks-trig-over', 'std-crest-energy-generator'];
    const griphRes = validateDeck(griphDeck, reg, true);
    expect(griphRes.valid).toBe(true);
    expect(griphRes.summary.specialRideDeckType).toContain('Griphosid');

    // 9. Standard optional crestIds (skill/stride crest linked separately from Ride Deck Energy Generator)
    reg['oboro-skill-crest'] = mk('oboro-skill-crest', {
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      mainType: 'crest',
      grade: 0,
      power: 0,
      shield: null,
      clan: undefined,
      clans: [],
      nation: undefined,
      nations: [],
      enablesStrideInStandard: true,
      eraIcon: 'D',
    });
    const stdWithCrest = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    stdWithCrest.crestIds = ['oboro-skill-crest'];
    stdWithCrest.gDeckIds = ['d-stride-g4'];
    const stdCrestRes = validateDeck(stdWithCrest, reg, true);
    expect(stdCrestRes.valid).toBe(true);
    expect(stdCrestRes.summary.hasEnergyGenerator).toBe(true);
    expect(stdCrestRes.summary.hasStrideCrest).toBe(true);
    expect(stdCrestRes.summary.rideCrestCount).toBe(1);
    expect(stdCrestRes.summary.crestCount).toBe(1);

    // Non-crest in crestIds is rejected, duplicate crest is rejected
    stdWithCrest.crestIds = ['ks-g1-scout'];
    expect(validateDeck(stdWithCrest, reg, true).issues.some((i) => i.ruleId === '4.19')).toBe(true);
    stdWithCrest.crestIds = ['oboro-skill-crest', 'oboro-skill-crest'];
    expect(validateDeck(stdWithCrest, reg, true).issues.some((i) => i.ruleId === '4.19')).toBe(true);

    // 10. Fighter's Rules pp. 4–12 complete compliance checks:
    // - Clanless/nationless unit allowed in ALL formats (p.11)
    reg['neutral-unit'] = mk('neutral-unit', { mainType: 'unit', clan: undefined, clans: [], nation: undefined, nations: [], eraIcon: 'D' });
    const stdNeutral = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    stdNeutral.mainDeckIds[5] = 'neutral-unit';
    expect(validateDeck(stdNeutral, reg, true).valid).toBe(true);

    // - Mermaid Text PDF warning (p.11 — all 12 official set numbers recognized)
    reg['mermaid-lupina'] = mk('mermaid-lupina', { name: 'Happiness Heart, Lupina', collectionNumber: 'V-EB15/ASR01EN', eraIcon: 'V' });
    const premMermaid = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-sovereign')!);
    premMermaid.mainDeckIds[5] = 'mermaid-lupina';
    const mermaidRes = validateDeck(premMermaid, reg, true);
    expect(mermaidRes.issues.some((i) => i.ruleId === 'FR-MERMAID')).toBe(true);
    expect(mermaidRes.summary.mermaidTextCards?.length).toBe(1);

    // - Errata latest print warning (p.4 — G-BT02/103EN -> PR/0463EN Rain Elemental, Tear)
    reg['old-tear'] = mk('old-tear', { name: 'Rain Elemental, Tear', clan: 'Cray Elemental', clans: ['Cray Elemental'], collectionNumber: 'G-BT02/103EN' });
    const premErrata = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-sovereign')!);
    premErrata.mainDeckIds[5] = 'old-tear';
    const errataRes = validateDeck(premErrata, reg, true);
    expect(errataRes.issues.some((i) => i.ruleId === 'FR-ERRATA' && i.message.includes('PR/0463EN'))).toBe(true);
    expect(errataRes.summary.errataCards?.length).toBe(1);

    // - Griphosid rejects duplicate-grade Calamity cards (must be 1 each of G1, G2, G3!)
    const badGriph = structuredClone(griphDeck);
    badGriph.rideDeckIds = ['griph-g0', 'cal-1', 'cal-1', 'cal-3', 'ks-trig-over', 'std-crest-energy-generator'];
    expect(validateDeck(badGriph, reg, true).issues.some((i) => i.ruleId === 'FR-RIDE' && i.message.includes('G2'))).toBe(true);

    // - Touken Ranbu Training Equipment checks non-"Kiwame" & different names (p.5)
    reg['tr-equip'] = mk('tr-equip', { name: 'Training Equipment', grade: 3, isTrainingEquipment: true, eraIcon: 'D' });
    reg['tr-g0'] = mk('tr-g0', { name: 'Sword G0 Kiwame', grade: 0, eraIcon: 'D' });
    reg['tr-g1'] = mk('tr-g1', { name: 'Sword G1 Kiwame', grade: 1, eraIcon: 'D' });
    reg['tr-g2'] = mk('tr-g2', { name: 'Sword G2 Kiwame', grade: 2, eraIcon: 'D' });
    reg['tr-g3k'] = mk('tr-g3k', { name: 'Sword G3 Kiwame', grade: 3, eraIcon: 'D' });
    const badTouken = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    badTouken.rideDeckIds = ['tr-equip', 'tr-g0', 'tr-g1', 'tr-g2', 'tr-g3k', 'std-crest-energy-generator'];
    expect(validateDeck(badTouken, reg, true).issues.some((i) => i.ruleId === 'FR-RIDE' && i.message.includes('Kiwame'))).toBe(true);

    // - Sleeve regulations (pp. 7–10): 4 layers, clear-only, and matching Ride/Main sleeves rejected!
    const badSleeveDeck = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    badSleeveDeck.tournamentPrep = {
      mainSleeveLayers: 4,
      mainSleeveStyle: 'clear-only',
      mainSleeveColor: 'blue',
      rideGSleeveColor: 'blue',
      rideGSleeveDifferentFromMain: false,
    };
    const sleeveRes = validateDeck(badSleeveDeck, reg, true);
    expect(sleeveRes.issues.filter((i) => i.ruleId === 'FR-SLEEVE').length).toBeGreaterThanOrEqual(3);
    expect(sleeveRes.summary.sleeveCompliant).toBe(false);

    // - Skill crest (mainType: 'crest') must NOT be placed inside rideDeckIds (belongs in crestIds)
    reg['skill-crest-only'] = mk('skill-crest-only', {
      name: 'Skill Crest Test',
      mainType: 'crest',
      grade: 0,
      power: 0,
      shield: null,
      critical: 0,
      eraIcon: 'D',
    });
    const crestInRideDeck = structuredClone(STARTER_DECKS.find((d) => d.id === 'deck-keter-standard')!);
    crestInRideDeck.rideDeckIds = ['skill-crest-only', ...crestInRideDeck.rideDeckIds];
    const crestRideRes = validateDeck(crestInRideDeck, reg, false);
    expect(crestRideRes.valid).toBe(false);
    expect(crestRideRes.issues.some((i) => i.ruleId === '8.1.4.2' && i.message.includes('Crest slot'))).toBe(true);
  });
});
