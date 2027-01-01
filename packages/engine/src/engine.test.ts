import { describe, expect, it } from 'vitest';
import type { CardDefinition, FrozenRegistry, GameAction, GameState } from '@vanguard/schema';
import {
  applyAction,
  assertInvariants,
  computeStateHash,
  describeConditionFailure,
  getComputedCardInfo,
  getLegalActions,
  getPlayerAbilityReadiness,
  moveCard,
  setupMatch,
} from './index.js';
import { describeSpecificAbility } from './core/ability-text.js';
import { getEffectiveCBCost, startDominatedAttack } from './core/primitives.js';
import { resolveTriggerZoneCard } from './core/settle.js';

function makeVanilla(id: string, name: string, grade: number, power: number, opts?: Partial<CardDefinition>): CardDefinition {
  return {
    id,
    name,
    additionalNames: [],
    clans: ['Royal Paladin'],
    nations: ['Keter Sanctuary'],
    grade,
    power,
    shield: grade >= 3 ? null : grade === 0 ? 10000 : 5000,
    critical: 1,
    triggerIcon: null,
    triggerPower: 0,
    mainType: 'unit',
    subType: 'normal',
    specialType: null,
    skillIcon: grade === 1 || grade === 0 ? 'boost' : grade === 2 ? 'intercept' : 'twinDrive',
    specialIcon: null,
    fighterIcon: null,
    verbatimText: '',
    isToken: false,
    isSentinel: false,
    isRegalisPiece: false,
    isAceUnit: false,
    isFlag: false,
    abilities: [],
    needsPrimitive: [],
    status: 'verified',
    rulesVersion: '4.59',
    sourceHash: id,
    effectHash: id,
    ...opts,
  };
}

function buildTestRegistry(): FrozenRegistry {
  const g0 = makeVanilla('g0', 'Starter Wing', 0, 5000);
  const g1 = makeVanilla('g1', 'Knight of Dawn', 1, 8000);
  const g2 = makeVanilla('g2', 'Blade Paladin', 2, 10000);
  const g3SoulStand = makeVanilla('g3-soul', 'Soul Striker Vanguard', 3, 13000, {
    specialIcon: 'giftForce',
    abilities: [
      {
        id: 'soul-stand',
        type: 'auto',
        activeZones: ['VC'],
        trigger: { event: 'CARD_MOVED', toZone: 'soul', controller: 'self' },
        limit: { perTurn: 1 },
        optional: false,
        conditions: [{ check: 'countInZone', owner: 'self', zone: 'soul', min: 3 }],
        costs: [{ do: 'counterBlast', amount: 1 }],
        effects: [{ do: 'stand', target: { kind: 'ref', ref: 'self' } }],
      },
    ],
  });
  const g3Persona = makeVanilla('g3-persona', 'Chrono Dragon', 3, 13000, {
    specialIcon: 'personaRide',
  });
  const g4Stride = makeVanilla('g4-stride', 'Transcendent Dragon', 4, 15000, {
    subType: 'G',
    skillIcon: 'tripleDrive',
    shield: null,
    strideSkill: { timing: 'strideStep', minGradeSum: 3, isUltimateStride: false },
  });
  const critTrig = makeVanilla('trig-crit', 'Crit Herald', 0, 5000, {
    subType: 'trigger',
    triggerIcon: 'critical',
    triggerPower: 10000,
    shield: 15000,
  });
  const normalOrder = makeVanilla('ord-1', 'Tactical Charge', 1, 0, {
    mainType: 'order',
    subType: 'normal',
    skillIcon: null,
    shield: null,
    abilities: [
      {
        id: 'ord-draw',
        type: 'order',
        activeZones: ['ALL'],
        optional: false,
        conditions: [],
        costs: [],
        effects: [{ do: 'draw', player: 'self', amount: 1 }],
      },
    ],
  });

  return {
    [g0.id]: g0,
    [g1.id]: g1,
    [g2.id]: g2,
    [g3SoulStand.id]: g3SoulStand,
    [g3Persona.id]: g3Persona,
    [g4Stride.id]: g4Stride,
    [critTrig.id]: critTrig,
    [normalOrder.id]: normalOrder,
  };
}

function makeSimpleDeck(extras: string[] = []): string[] {
  const base = [
    'g0',
    ...Array(14).fill('g1'),
    ...Array(11).fill('g2'),
    ...Array(8).fill('g3-soul'),
    ...Array(16).fill('trig-crit'),
  ];
  for (let i = 0; i < extras.length; i++) {
    base[1 + i] = extras[i]!;
  }
  return base;
}

describe('@vanguard/engine core', () => {
  it('enforces seed determinism and exact replay hash equivalence', () => {
    const registry = buildTestRegistry();
    const setupInput = {
      matchId: 'm1',
      format: 'premium' as const,
      seed: 12345,
      registry,
      players: {
        p0: { name: 'Aichi', mainDeckIds: makeSimpleDeck(), gDeckIds: ['g4-stride'] },
        p1: { name: 'Kai', mainDeckIds: makeSimpleDeck(), gDeckIds: ['g4-stride'] },
      },
    };

    const s1 = setupMatch(setupInput);
    const s2 = setupMatch(setupInput);
    expect(computeStateHash(s1)).toBe(computeStateHash(s2));

    // Perform identical mulligans & passes
    for (let step = 0; step < 6; step++) {
      const dec1 = s1.pendingDecision;
      const dec2 = s2.pendingDecision;
      expect(dec1?.id).toBe(dec2?.id);
      const pid1 = dec1 ? dec1.player : s1.turnPlayer;
      const actions1 = getLegalActions(s1, pid1);
      const actions2 = getLegalActions(s2, pid1);
      expect(actions1.length).toBe(actions2.length);
      const chosen: GameAction = actions1[actions1.length - 1]!;
      const r1 = applyAction(s1, chosen);
      const r2 = applyAction(s2, chosen);
      expect(r1.error).toBeUndefined();
      expect(computeStateHash(r1.state)).toBe(computeStateHash(r2.state));
      Object.assign(s1, r1.state);
      Object.assign(s2, r2.state);
    }
  });

  it('handles CR 4.4.2 G-unit return, 4.4.3 order to circle -> drop, and 4.18.4 ride-deck return', () => {
    const registry = buildTestRegistry();
    const state = setupMatch({
      matchId: 'm-zones',
      format: 'premium',
      seed: 42,
      registry,
      players: {
        p0: {
          name: 'P0',
          mainDeckIds: makeSimpleDeck(['ord-1']),
          rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona'],
          gDeckIds: ['g4-stride'],
        },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(), gDeckIds: ['g4-stride'] },
      },
    });

    // Test 4.4.2: G unit moved to hand returns face up to G zone
    const gUid = state.players.p0.zoneOrder.gZone[0]!;
    moveCard(state, gUid, 'vanguardCircle', 'p0', 'test_stride', {
      toCircleId: 'VC',
      isStrideOrHeartTransition: true,
    });
    moveCard(state, gUid, 'hand', 'p0', 'test_bounce');
    expect(state.cards[gUid]!.zone).toBe('gZone');
    expect(state.cards[gUid]!.facing).toBe('faceUp');

    // Test 4.4.3: Order moving to RC redirects to Drop
    const ordUid = Object.values(state.cards).find((c) => c.defId === 'ord-1')!.uid;
    moveCard(state, ordUid, 'rearGuardCircle', 'p0', 'test_order_to_rc', { toCircleId: 'RC_LF' });
    expect(state.cards[ordUid]!.zone).toBe('drop');

    // Test 4.18.4: Ride deck card moving to deck goes face up to ride deck
    const rideCardUid = state.players.p0.zoneOrder.rideDeck[0]!;
    moveCard(state, rideCardUid, 'hand', 'p0', 'test_to_hand');
    moveCard(state, rideCardUid, 'deck', 'p0', 'test_to_deck');
    expect(state.cards[rideCardUid]!.zone).toBe('rideDeck');
    expect(state.cards[rideCardUid]!.facing).toBe('faceUp');
    assertInvariants(state);
  });

  it('rolls back cleanly if state invariants are deliberately corrupted during action', () => {
    const registry = buildTestRegistry();
    const state = setupMatch({
      matchId: 'm-rollback',
      format: 'premium',
      seed: 9,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck() },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck() },
      },
    });
    const beforeHash = computeStateHash(state);
    // Corrupt invariants by giving negative energy before calling assertInvariants directly
    const corrupt = structuredClone(state);
    corrupt.players.p0.energy = -5;
    expect(() => assertInvariants(corrupt)).toThrow(/NEGATIVE_ENERGY/);
    expect(computeStateHash(state)).toBe(beforeHash);
  });

  it('executes Soul-Stand AUTO example: passes when soul >= 3 & CB1, fails when soul < 3 or CB0', () => {
    const registry = buildTestRegistry();

    const runSoulStandCheck = (soulCount: number, faceUpDamageCount: number) => {
      const state = setupMatch({
        matchId: 'm-soul-stand',
        format: 'premium',
        seed: 7,
        registry,
        players: {
          p0: { name: 'P0', mainDeckIds: makeSimpleDeck() },
          p1: { name: 'P1', mainDeckIds: makeSimpleDeck() },
        },
      });
      // Finish both mulligans & skip G-Assist if offered
      let s = state;
      while (s.pendingDecision) {
        const d = s.pendingDecision;
        s = applyAction(s, {
          type: 'RESOLVE_DECISION',
          player: d.player,
          decisionId: d.id,
          selectedOptionIds: [],
        }).state;
      }
      if (s.phase === 'gAssist') {
        s = applyAction(s, { type: 'G_ASSIST', player: s.turnPlayer, perform: false }).state;
      }

      const active = s.turnPlayer;
      const p = s.players[active];

      // Put g3-soul on VC in REST state
      const g3Uid = Object.values(s.cards).find((c) => c.owner === active && c.defId === 'g3-soul')!.uid;
      const existingVg = p.circles['VC']!.unitUids[0]!;
      moveCard(s, existingVg, 'soul', active, 'prep');
      moveCard(s, g3Uid, 'vanguardCircle', active, 'prep', { toCircleId: 'VC', orientation: 'rest' });

      // Adjust soul to desired count - 1 (since we'll move 1 more card to soul to trigger CARD_MOVED)
      while (p.zoneOrder.soul.length > Math.max(0, soulCount - 1)) {
        moveCard(s, p.zoneOrder.soul[0]!, 'drop', active, 'prep_trim');
      }
      while (p.zoneOrder.soul.length < Math.max(0, soulCount - 1)) {
        moveCard(s, p.zoneOrder.deck[0]!, 'soul', active, 'prep_fill');
      }
      // Adjust face-up damage
      for (let i = 0; i < faceUpDamageCount; i++) {
        moveCard(s, p.zoneOrder.deck[0]!, 'damage', active, 'prep_dmg', { facing: 'faceUp' });
      }
      s.standbyAutos = [];

      // Now trigger: move 1 card from deck to soul and settle
      moveCard(s, p.zoneOrder.deck[0]!, 'soul', active, 'trigger_test');
      return { state: s, vgUid: g3Uid, active };
    };

    // Positive: 3 soul + 1 CB -> stands VG!
    const pos = runSoulStandCheck(3, 1);
    expect(pos.state.standbyAutos.length).toBe(1);
    const posRes = applyAction(pos.state, { type: 'PASS_STEP', player: pos.active });
    expect(posRes.error).toBeUndefined();
    expect(posRes.state.cards[pos.vgUid]!.orientation).toBe('stand');

    // Negative 1: only 2 soul + 1 CB -> stays rested!
    const negCond = runSoulStandCheck(2, 1);
    const negCondRes = applyAction(negCond.state, { type: 'PASS_STEP', player: negCond.active });
    expect(negCondRes.error).toBeUndefined();
    expect(negCondRes.state.cards[negCond.vgUid]!.orientation).toBe('rest');

    // Negative 2: 3 soul + 0 face-up damage -> stays rested!
    const negCost = runSoulStandCheck(3, 0);
    const negCostRes = applyAction(negCost.state, { type: 'PASS_STEP', player: negCost.active });
    expect(negCostRes.error).toBeUndefined();
    expect(negCostRes.state.cards[negCost.vgUid]!.orientation).toBe('rest');
  });

  it('computes Stride Heart inheritance, Force Gift I/II, and Persona Ride accurately', () => {
    const registry = buildTestRegistry();
    let s = setupMatch({
      matchId: 'm-layers',
      format: 'premium',
      seed: 100,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(), gDeckIds: ['g4-stride'] },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(), gDeckIds: ['g4-stride'] },
      },
    });
    while (s.pendingDecision) {
      const d = s.pendingDecision;
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: d.player,
        decisionId: d.id,
        selectedOptionIds: [],
      }).state;
    }

    const active = s.turnPlayer;
    const p = s.players[active];
    // Put g3-persona on VC & stride g4-stride
    const heartUid = Object.values(s.cards).find((c) => c.owner === active && c.defId === 'g3-soul')!.uid;
    moveCard(s, p.circles['VC']!.unitUids[0]!, 'soul', active, 'prep');
    moveCard(s, heartUid, 'vanguardCircle', active, 'prep', { toCircleId: 'VC' });

    const gUid = p.zoneOrder.gZone[0]!;
    s.cards[heartUid]!.isHeart = true;
    s.cards[heartUid]!.heartOfUid = gUid;
    moveCard(s, gUid, 'vanguardCircle', active, 'stride_test', {
      toCircleId: 'VC',
      isStrideOrHeartTransition: true,
      facing: 'faceUp',
    });

    // Computed power = 15000 + 13000 = 28000, Drive = 3, Names includes both
    const info = getComputedCardInfo(s, gUid);
    expect(info.power).toBe(28000);
    expect(info.drive).toBe(3);
    expect(info.names).toContain('Transcendent Dragon');
    expect(info.names).toContain('Soul Striker Vanguard');
  });

  it('executes CR 4.59 Layer 9 set* overrides, gradeMod in legality checks, Record Markers, loseAbilities, keywords, extraTurn LIFO, and extended primitives', () => {
    const g2MarkerHost = makeVanilla('g2-cradle', 'Dragontree Wretch', 2, 10000, {
      abilities: [
        {
          id: 'cradle-test',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_PLACED' },
          optional: false,
          conditions: [],
          costs: [],
          effects: [
            { do: 'setPower', target: { kind: 'ref', ref: 'self' }, value: 25000, duration: 'turn' },
            { do: 'setCritical', target: { kind: 'ref', ref: 'self' }, value: 3, duration: 'turn' },
            { do: 'setDrive', target: { kind: 'ref', ref: 'self' }, value: 2, duration: 'turn' },
            { do: 'setShield', target: { kind: 'ref', ref: 'self' }, value: 20000, duration: 'turn' },
            { do: 'gradeMod', target: { kind: 'ref', ref: 'self' }, amount: 0, setValue: 4, duration: 'turn' },
            { do: 'putRecordMarker', player: 'self', markerName: 'Dragontree' },
            { do: 'getCrest', player: 'self', crestName: 'Energy Generator' },
            { do: 'changeWorld', player: 'self', world: 'Dragon World' },
            { do: 'extraTurn', player: 'self' },
            { do: 'activatePersonaRide', player: 'self' },
          ],
        },
      ],
    });
    const g1LoseAb = makeVanilla('g1-vanish', 'Ability Target', 1, 8000, {
      abilities: [
        {
          id: 'vanish-cont',
          type: 'cont',
          activeZones: ['RC'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn' }],
        },
      ],
    });
    const baseReg = buildTestRegistry();
    const registry: FrozenRegistry = {
      ...baseReg,
      [g2MarkerHost.id]: g2MarkerHost,
      [g1LoseAb.id]: g1LoseAb,
    };

    let s = setupMatch({
      matchId: 'm-cr459-ext',
      format: 'premium',
      seed: 777,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['g2-cradle', 'g1-vanish']), gDeckIds: ['g4-stride'] },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['g2-cradle', 'g1-vanish']), gDeckIds: ['g4-stride'] },
      },
    });
    for (let i = 0; i < 10 && s.pendingDecision; i++) {
      const dec = s.pendingDecision;
      const pick = dec.minChoices > 0 && dec.options[0] ? [dec.options[0].id] : [];
      const r = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: dec.player,
        decisionId: dec.id,
        selectedOptionIds: pick,
      });
      if (r.error) throw new Error(r.error);
      s = r.state;
    }
    if (s.phase === 'gAssist') {
      s = applyAction(s, { type: 'G_ASSIST', player: s.turnPlayer, perform: false }).state;
    }

    const active = s.turnPlayer;
    const p = s.players[active];
    const opp = active === 'p0' ? 'p1' : 'p0';
    const hostUid = Object.values(s.cards).find((c) => c.owner === active && c.defId === 'g2-cradle')!.uid;
    moveCard(s, p.circles['VC']!.unitUids[0]!, 'soul', active, 'prep');
    moveCard(s, hostUid, 'vanguardCircle', active, 'prep', { toCircleId: 'VC' });

    // Apply Layer 9 set* overrides + gradeMod directly & check computed stats
    s.modifiers.push(
      { id: 'm-pow-add', sourceCardUid: hostUid, sourceCardName: 't', sourceAbilityId: 'a', ruleId: '11.11.4', kind: 'power', value: 5000, duration: 'turn', timestamp: 1, appliesToAllInCircle: false },
      { id: 'm-set-pow', sourceCardUid: hostUid, sourceCardName: 't', sourceAbilityId: 'a', ruleId: '11.11.1.9', kind: 'setPower', value: 25000, duration: 'turn', timestamp: 2, appliesToAllInCircle: false },
      { id: 'm-set-crit', sourceCardUid: hostUid, sourceCardName: 't', sourceAbilityId: 'a', ruleId: '11.11.1.9', kind: 'setCritical', value: 3, duration: 'turn', timestamp: 3, appliesToAllInCircle: false },
      { id: 'm-set-drv', sourceCardUid: hostUid, sourceCardName: 't', sourceAbilityId: 'a', ruleId: '11.11.1.9', kind: 'setDrive', value: 2, duration: 'turn', timestamp: 4, appliesToAllInCircle: false },
      { id: 'm-set-shd', sourceCardUid: hostUid, sourceCardName: 't', sourceAbilityId: 'a', ruleId: '11.11.1.9', kind: 'setShield', value: 20000, duration: 'turn', timestamp: 5, appliesToAllInCircle: false },
      { id: 'm-set-grd', sourceCardUid: hostUid, sourceCardName: 't', sourceAbilityId: 'a', ruleId: '11.11.1.9', kind: 'setGrade', value: 3, duration: 'turn', timestamp: 6, appliesToAllInCircle: false },
    );
    const info = getComputedCardInfo(s, hostUid);
    expect(info.power).toBe(25000);
    expect(info.critical).toBe(3);
    expect(info.drive).toBe(2);
    expect(info.shield).toBe(20000);
    expect(info.grade).toBe(3);

    // Dragontree & Cradle Record Markers on a rear-guard circle
    const rcUid = Object.values(s.cards).find((c) => c.owner === active && c.defId === 'g1-vanish')!.uid;
    moveCard(s, rcUid, 'rearGuardCircle', active, 'prep_rc', { toCircleId: 'RC_LF' });
    p.circles['RC_LF']!.markers.push({ id: 'mk-dt', name: 'Dragontree', owner: active, circleId: 'RC_LF', powerBonus: 5000, ownTurnOnly: true });
    expect(getComputedCardInfo(s, rcUid).power).toBe(8000 + 5000 + 5000); // base + CONT + Dragontree

    // loseAbilities suppresses CONT +5000!
    s.modifiers.push({ id: 'm-lose', sourceCardUid: rcUid, sourceCardName: 't', sourceAbilityId: 'a', ruleId: '7.14.2', kind: 'loseAbilities', duration: 'turn', timestamp: 7, appliesToAllInCircle: false });
    expect(getComputedCardInfo(s, rcUid).power).toBe(8000 + 5000); // base + Dragontree only

    // Cradle marker sets base power to 0 & disables abilities
    p.circles['RC_LF']!.markers.push({ id: 'mk-cradle', name: 'Cradle', owner: opp, circleId: 'RC_LF', ownTurnOnly: false });
    expect(getComputedCardInfo(s, rcUid).power).toBe(5000); // 0 base + Dragontree

    // Extra turn LIFO (CR 18.2.2): add active then opp -> opp takes next turn!
    s.extraTurnQueue = [active, opp];
    // Move to end phase through passes
    s.phase = 'battle';
    s.battleStep = 'attack';
    const nextRes = applyAction(s, { type: 'PASS_STEP', player: active });
    expect(nextRes.error).toBeUndefined();
    expect(nextRes.state.turnPlayer).toBe(opp);
    expect(nextRes.state.extraTurnQueue).toEqual([active]);
    assertInvariants(nextRes.state);
  });

  it('supports Sekiei dominate tracker, conditional mid-effect check, once-per-turn ride limit, and interactive lookTopDeck reveal', () => {
    const sekiei = makeVanilla('sekiei', 'Stealth Dragon, Sekiei', 2, 9000, {
      clan: 'Nubatama',
      nation: 'Dragon Empire',
      abilities: [
        {
          id: 'sekiei-auto',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_ATTACKS', controller: 'self', subjectZone: 'VC', onSelfOnly: false },
          optional: false,
          conditions: [{ check: 'dominatedAttackedThisTurn', owner: 'self' }],
          costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [
            { do: 'stand', target: { kind: 'ref', ref: 'self' } },
            {
              do: 'conditional',
              condition: { check: 'faceUpGUnitsCount', owner: 'self', min: 2 },
              thenEffects: [
                { do: 'draw', player: 'self', amount: 1 },
                { do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 10000, duration: 'turn' },
              ],
            },
          ],
        },
      ],
    });
    const herald = makeVanilla('dawn-herald', 'Dawnlight Herald', 1, 8000, {
      abilities: [
        {
          id: 'herald-look',
          type: 'auto',
          activeZones: ['VC', 'RC'],
          trigger: { event: 'WHEN_PLACED', fromZone: 'hand', onSelfOnly: true },
          optional: true,
          conditions: [],
          costs: [],
          effects: [
            {
              do: 'lookTopDeck',
              amount: 5,
              pickUpTo: 1,
              toZone: 'hand',
              restToZone: 'shuffle',
              filter: { gradeExact: 3 },
            },
          ],
        },
      ],
    });
    const registry: FrozenRegistry = {
      ...buildTestRegistry(),
      [sekiei.id]: sekiei,
      [herald.id]: herald,
    };

    let s = setupMatch({
      matchId: 'm-sekiei-ride-look',
      format: 'premium',
      seed: 12,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['sekiei', 'dawn-herald']), gDeckIds: ['g4-stride', 'g4-stride'] },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['sekiei', 'dawn-herald']), gDeckIds: ['g4-stride', 'g4-stride'] },
      },
    });
    for (let i = 0; i < 10 && s.pendingDecision; i++) {
      const dec = s.pendingDecision;
      const pick = dec.minChoices > 0 && dec.options[0] ? [dec.options[0].id] : [];
      const r = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: dec.player,
        decisionId: dec.id,
        selectedOptionIds: pick,
      });
      if (r.error) throw new Error(r.error);
      s = r.state;
    }
    if (s.phase === 'gAssist') {
      s = applyAction(s, { type: 'G_ASSIST', player: s.turnPlayer, perform: false }).state;
    }

    const active = s.turnPlayer;
    const p = s.players[active];
    // 1. Verify Sekiei readiness reports exact blocker BEFORE a dominated attack
    const sekieiUid = Object.values(s.cards).find((c) => c.owner === active && c.defId === 'sekiei')!.uid;
    moveCard(s, sekieiUid, 'rearGuardCircle', active, 'prep', { toCircleId: 'RC_LF', orientation: 'rest' });
    const readinessBefore = getPlayerAbilityReadiness(s, active).find((r) => r.abilityId === 'sekiei-auto')!;
    expect(readinessBefore.ready).toBe(false);
    expect(readinessBefore.blockers.some((b) => b.includes('dominated'))).toBe(true);

    // 2. Ride Dawnlight Herald (G1 with optional WHEN_PLACED lookTopDeck) -> confirm optional -> MUST show revealedCards!
    const heraldUid = Object.values(s.cards).find((c) => c.owner === active && c.defId === 'dawn-herald')!.uid;
    moveCard(s, heraldUid, 'hand', active, 'prep_herald');
    // Put a known G3 in top 5 so there is at least 1 match, plus G1s
    const g3InDeck = p.zoneOrder.deck.find((u) => s.registry[s.cards[u]!.defId]?.grade === 3)!;
    p.zoneOrder.deck = [g3InDeck, ...p.zoneOrder.deck.filter((u) => u !== g3InDeck)];

    const rideRes = applyAction(s, { type: 'RIDE', player: active, cardUid: heraldUid, fromZone: 'hand' });
    expect(rideRes.error).toBeUndefined();
    s = rideRes.state;
    expect(s.players[active].normalRodeThisTurn).toBe(true);
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');

    // Accept optional ability -> pauses on lookTopDeck with ALL 5 top cards revealed!
    const optRes = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: active,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['yes'],
    });
    expect(optRes.error).toBeUndefined();
    s = optRes.state;
    expect(s.pendingDecision?.kind).toBe('lookTopDeck');
    expect(s.pendingDecision?.revealedCards?.length).toBe(5);
    const nonMatching = s.pendingDecision!.revealedCards!.find((rc) => !rc.matchesFilter);
    if (nonMatching) {
      const badPick = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: active,
        decisionId: s.pendingDecision!.id,
        selectedOptionIds: [nonMatching.cardUid],
      });
      expect(badPick.error).toBeDefined();
    }

    // Take matching G3 -> Ride Phase MUST advance (NO infinite riding!)
    const matchOpt = s.pendingDecision!.options[0]!;
    const pickRes = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: active,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [matchOpt.id],
    });
    expect(pickRes.error).toBeUndefined();
    s = pickRes.state;
    expect(s.phase).not.toBe('ride');
    expect(getLegalActions(s, active).some((a) => a.type === 'RIDE')).toBe(false);

    // 3. Simulate dominated attack + 2 face-up G units -> Sekiei fires, stands, draws 1, gains +10000!
    const opp = active === 'p0' ? 'p1' : 'p0';
    const oppVg = s.players[opp].circles['VC']!.unitUids[0]!;
    s.players[active].dominatedAttackedThisTurn = true;
    for (const gUid of s.players[active].zoneOrder.gZone) {
      s.cards[gUid]!.facing = 'faceUp';
    }
    moveCard(s, s.players[active].zoneOrder.deck[0]!, 'soul', active, 'prep_sb');
    const handBefore = s.players[active].zoneOrder.hand.length;
    const vgUid = s.players[active].circles['VC']!.unitUids[0]!;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.standbyAutos = [];
    const atkRes = applyAction(s, {
      type: 'DECLARE_ATTACK',
      player: active,
      attackerUid: vgUid,
      targetUid: oppVg,
    });
    expect(atkRes.error).toBeUndefined();
    s = atkRes.state;
    expect(s.cards[sekieiUid]!.orientation).toBe('stand');
    expect(s.players[active].zoneOrder.hand.length).toBe(handBefore + 1);
    expect(getComputedCardInfo(s, sekieiUid).power).toBe(19000);
    assertInvariants(s);
  });

  it('deals 2 damage on a Critical Hit even when damage #1 triggers a choice or battle:damage pauses', () => {
    const dmgPhaseAuto = makeVanilla('dmg-phase-g3', 'Damage Step Herald', 3, 13000, {
      abilities: [
        {
          id: 'dmg-step-opt',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'PHASE_START', phase: 'battle', step: 'damage', whoseTurn: 'self' },
          optional: true,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'battle' }],
        },
      ],
    });
    const registry: FrozenRegistry = {
      ...buildTestRegistry(),
      [dmgPhaseAuto.id]: dmgPhaseAuto,
    };

    let s = setupMatch({
      matchId: 'm-crit-2dmg',
      format: 'premium',
      seed: 31,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['dmg-phase-g3']) },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['dmg-phase-g3']) },
      },
    });
    for (let i = 0; i < 10 && s.pendingDecision; i++) {
      const dec = s.pendingDecision;
      const pick = dec.minChoices > 0 && dec.options[0] ? [dec.options[0].id] : [];
      const r = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: dec.player,
        decisionId: dec.id,
        selectedOptionIds: pick,
      });
      if (r.error) throw new Error(r.error);
      s = r.state;
    }
    if (s.phase === 'gAssist') {
      s = applyAction(s, { type: 'G_ASSIST', player: s.turnPlayer, perform: false }).state;
    }

    const atk = s.turnPlayer;
    const def = atk === 'p0' ? 'p1' : 'p0';
    // Put dmg-phase-g3 on atk VC and a G2 RG so triggerTarget choice pops up (attacking VG must sort FIRST!)
    const atkVg = Object.values(s.cards).find((c) => c.owner === atk && c.defId === 'dmg-phase-g3')!.uid;
    moveCard(s, s.players[atk].circles['VC']!.unitUids[0]!, 'soul', atk, 'prep');
    moveCard(s, atkVg, 'vanguardCircle', atk, 'prep', { toCircleId: 'VC' });
    const atkRg = s.players[atk].zoneOrder.deck.find((u) => s.registry[s.cards[u]!.defId]?.grade === 2)!;
    moveCard(s, atkRg, 'rearGuardCircle', atk, 'prep', { toCircleId: 'RC_LF' });

    // Force top of attacker deck to be a Critical Trigger so drive check yields +1 Crit -> Crit 2
    const critUid = s.players[atk].zoneOrder.deck.find((u) => s.cards[u]!.defId === 'trig-crit')!;
    s.players[atk].zoneOrder.deck = [critUid, ...s.players[atk].zoneOrder.deck.filter((u) => u !== critUid)];

    // Force defender to have 2 field units & top 2 cards = [critTrigger, g1] so damage #1 pauses!
    const defRg = s.players[def].zoneOrder.deck.find((u) => s.registry[s.cards[u]!.defId]?.grade === 2)!;
    moveCard(s, defRg, 'rearGuardCircle', def, 'prep', { toCircleId: 'RC_LF' });
    const defTrig = s.players[def].zoneOrder.deck.find((u) => s.cards[u]!.defId === 'trig-crit')!;
    const defG1 = s.players[def].zoneOrder.deck.find((u) => s.cards[u]!.defId === 'g1')!;
    s.players[def].zoneOrder.deck = [
      defTrig,
      defG1,
      ...s.players[def].zoneOrder.deck.filter((u) => u !== defTrig && u !== defG1),
    ];

    s.turnNumber = 2; // Past Turn 1 attack restriction
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.standbyAutos = [];
    const defVg = s.players[def].circles['VC']!.unitUids[0]!;
    const dmgBefore = s.players[def].zoneOrder.damage.length;

    // Declare VG attack
    let r = applyAction(s, { type: 'DECLARE_ATTACK', player: atk, attackerUid: atkVg, targetUid: defVg });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.battleStep).toBe('guard');

    // Defender does No Guard -> Drive check reveals Critical Trigger & pauses with attacking unit FIRST
    r = applyAction(s, { type: 'PASS_STEP', player: def });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
    expect(s.pendingDecision?.options[0]?.cardUid).toBe(atkVg);
    expect(s.pendingDecision?.options[0]?.label).toContain('ATTACKING');

    // Apply Critical Trigger to attacking VG -> critical becomes 2
    r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [atkVg],
    });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(getComputedCardInfo(s, atkVg).critical).toBe(2);

    // Optional battle:damage PHASE_START triggers pause BEFORE power comparison -> confirm it!
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['yes'],
    });
    expect(r.error).toBeUndefined();
    s = r.state;

    // Damage #1 is a trigger -> defender chooses target
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
    expect(s.pendingDecision?.player).toBe(def);
    r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: def,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [defVg],
    });
    expect(r.error).toBeUndefined();
    s = r.state;

    // MUST have dealt EXACTLY 2 damage total!
    expect(s.players[def].zoneOrder.damage.length).toBe(dmgBefore + 2);
    assertInvariants(s);
  });

  it('prompts interactive Deck clicks and exact Counter-Blast / Soul-Blast card selection when interactivePrompts=true', () => {
    const interactiveCard = makeVanilla('int-act', 'Interactive Commander', 2, 10000, {
      abilities: [
        {
          id: 'int-cb-sb-sc-draw',
          type: 'act',
          activeZones: ['VC', 'RC'],
          optional: false,
          conditions: [],
          costs: [
            { do: 'counterBlast', amount: 1 },
            { do: 'soulBlast', amount: 1 },
          ],
          effects: [
            { do: 'soulCharge', player: 'self', amount: 1 },
            { do: 'draw', player: 'self', amount: 1 },
          ],
        },
      ],
    });
    const registry: FrozenRegistry = {
      ...buildTestRegistry(),
      [interactiveCard.id]: interactiveCard,
    };

    let s = setupMatch({
      matchId: 'm-interactive',
      format: 'premium',
      seed: 55,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['int-act']) },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['int-act']) },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: [],
      }).state;
    }

    // 1. Normal Draw Phase MUST pause for glowing Deck click!
    const active = s.turnPlayer;
    expect(s.phase).toBe('draw');
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    const handBeforeDraw = s.players[active].zoneOrder.hand.length;
    let r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: active,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.players[active].zoneOrder.hand.length).toBe(handBeforeDraw + 1);

    // Prepare main phase with 2 damage cards (pick card #2 explicitly), 2 soul cards (pick card #2 explicitly)
    const cmdUid = Object.values(s.cards).find((c) => c.owner === active && c.defId === 'int-act')!.uid;
    moveCard(s, cmdUid, 'rearGuardCircle', active, 'prep', { toCircleId: 'RC_LF' });
    const dmg1 = s.players[active].zoneOrder.deck[0]!;
    const dmg2 = s.players[active].zoneOrder.deck[1]!;
    moveCard(s, dmg1, 'damage', active, 'prep', { facing: 'faceUp' });
    moveCard(s, dmg2, 'damage', active, 'prep', { facing: 'faceUp' });
    const soul1 = s.players[active].zoneOrder.deck[0]!;
    const soul2 = s.players[active].zoneOrder.deck[1]!;
    moveCard(s, soul1, 'soul', active, 'prep');
    moveCard(s, soul2, 'soul', active, 'prep');
    s.phase = 'main';
    s.standbyAutos = [];
    const handBeforeAct = s.players[active].zoneOrder.hand.length;

    // 2. Activate ACT -> prompts chooseCounterBlast -> pick dmg2 specifically!
    r = applyAction(s, { type: 'ACTIVATE_ABILITY', player: active, cardUid: cmdUid, abilityId: 'int-cb-sb-sc-draw' });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.pendingDecision?.kind).toBe('chooseCounterBlast');
    r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: active,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [dmg2],
    });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.cards[dmg1]!.facing).toBe('faceUp');
    expect(s.cards[dmg2]!.facing).toBe('faceDown');

    // 3. Next prompts chooseSoulBlast -> pick soul2 specifically!
    expect(s.pendingDecision?.kind).toBe('chooseSoulBlast');
    r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: active,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [soul2],
    });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.cards[soul2]!.zone).toBe('drop');
    expect(s.cards[soul1]!.zone).toBe('soul');

    // 4. Next prompts clickDeck for Soul-Charge!
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('soulCharge');
    const soulBeforeSc = s.players[active].zoneOrder.soul.length;
    r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: active,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.players[active].zoneOrder.soul.length).toBe(soulBeforeSc + 1);

    // 5. Next prompts clickDeck for Draw!
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('draw');
    r = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: active,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    });
    expect(r.error).toBeUndefined();
    s = r.state;
    expect(s.players[active].zoneOrder.hand.length).toBe(handBeforeAct + 1);
    expect(s.pendingDecision).toBeNull();
    assertInvariants(s);
  });

  it('prompts interactive Drive Check, Damage Check, public reveals, Draw Trigger clickDeck, Heal Trigger CB-card pick, single-unit trigger target, stepInfo costs, and draws 0 cards at end of turn', () => {
    const drawTrig = makeVanilla('trig-draw', 'Draw Sprite', 0, 5000, {
      subType: 'trigger',
      triggerIcon: 'draw',
      triggerPower: 10000,
      shield: 5000,
    });
    const healTrig = makeVanilla('trig-heal', 'Heal Angel', 0, 5000, {
      subType: 'trigger',
      triggerIcon: 'heal',
      triggerPower: 10000,
      shield: 15000,
    });
    const multiStepCard = makeVanilla('step-act', 'Step Commander', 2, 10000, {
      abilities: [
        {
          id: 'step-cb-sb-disc-draw',
          type: 'act',
          activeZones: ['VC', 'RC'],
          optional: false,
          conditions: [],
          costs: [
            { do: 'counterBlast', amount: 1 },
            { do: 'soulBlast', amount: 1 },
            { do: 'discard', amount: 1 },
          ],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    });
    const registry: FrozenRegistry = {
      ...buildTestRegistry(),
      [drawTrig.id]: drawTrig,
      [healTrig.id]: healTrig,
      [multiStepCard.id]: multiStepCard,
    };

    let s = setupMatch({
      matchId: 'm-full-interactive',
      format: 'premium',
      seed: 88,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['trig-draw', 'trig-heal', 'step-act']) },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['trig-draw', 'trig-heal', 'step-act']) },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: [],
      }).state;
    }

    const atk = s.turnPlayer;
    const def = atk === 'p0' ? 'p1' : 'p0';
    // Resolve normal draw click
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    }).state;

    // 1. Verify stepInfo order across CB -> SB -> Discard -> Draw!
    const cmdUid = Object.values(s.cards).find((c) => c.owner === atk && c.defId === 'step-act')!.uid;
    moveCard(s, cmdUid, 'rearGuardCircle', atk, 'prep', { toCircleId: 'RC_LF' });
    const dmgFaceUp = s.players[atk].zoneOrder.deck[0]!;
    const dmgFaceDown = s.players[atk].zoneOrder.deck[1]!;
    moveCard(s, dmgFaceUp, 'damage', atk, 'prep', { facing: 'faceUp' });
    moveCard(s, dmgFaceDown, 'damage', atk, 'prep', { facing: 'faceDown' });
    moveCard(s, s.players[atk].zoneOrder.deck[0]!, 'soul', atk, 'prep');
    s.phase = 'main';
    s.standbyAutos = [];
    const handCardToDiscard = s.players[atk].zoneOrder.hand[0]!;

    s = applyAction(s, { type: 'ACTIVATE_ABILITY', player: atk, cardUid: cmdUid, abilityId: 'step-cb-sb-disc-draw' }).state;
    expect(s.pendingDecision?.kind).toBe('chooseCounterBlast');
    expect(s.pendingDecision?.stepInfo?.current).toBe(1);
    expect(s.pendingDecision?.stepInfo?.total).toBe(4);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: atk, decisionId: s.pendingDecision!.id, selectedOptionIds: [dmgFaceUp] }).state;

    expect(s.pendingDecision?.kind).toBe('chooseSoulBlast');
    expect(s.pendingDecision?.stepInfo?.current).toBe(2);
    const soulOpt = s.pendingDecision!.options[0]!.id;
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: atk, decisionId: s.pendingDecision!.id, selectedOptionIds: [soulOpt] }).state;

    expect(s.pendingDecision?.kind).toBe('chooseDiscard');
    expect(s.pendingDecision?.stepInfo?.current).toBe(3);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: atk, decisionId: s.pendingDecision!.id, selectedOptionIds: [handCardToDiscard] }).state;
    expect(s.cards[handCardToDiscard]!.zone).toBe('drop');

    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.stepInfo?.current).toBe(4);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: atk, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;

    // 2. Drive Check prompts clickDeck -> Draw Trigger reveals publicly -> target prompt even with 1 unit -> Draw Trigger clickDeck!
    const atkVg = s.players[atk].circles['VC']!.unitUids[0]!;
    const defVg = s.players[def].circles['VC']!.unitUids[0]!;
    // Keep only VG on defender field to prove single-unit trigger target prompt!
    const drawTrigUid = Object.values(s.cards).find((c) => c.owner === atk && c.defId === 'trig-draw')!.uid;
    moveCard(s, drawTrigUid, 'deck', atk, 'prep_top', { position: 'top' });
    const healTrigUid = Object.values(s.cards).find((c) => c.owner === def && c.defId === 'trig-heal')!.uid;
    moveCard(s, healTrigUid, 'deck', def, 'prep_def_heal', { position: 'top' });

    // Give defender 1 face-up and 1 face-down CB damage so Heal Trigger lets them pick the face-down CB card!
    const defDmgUp = s.players[def].zoneOrder.deck.find((u) => u !== healTrigUid)!;
    const defDmgDown = s.players[def].zoneOrder.deck.find((u) => u !== healTrigUid && u !== defDmgUp)!;
    moveCard(s, defDmgUp, 'damage', def, 'prep', { facing: 'faceUp' });
    moveCard(s, defDmgDown, 'damage', def, 'prep', { facing: 'faceDown' });

    s.turnNumber = 2;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: atk, attackerUid: atkVg, targetUid: defVg }).state;
    expect(s.battleStep).toBe('guard');
    s = applyAction(s, { type: 'PASS_STEP', player: def }).state;

    // Drive Check MUST prompt clickDeck!
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('driveCheck');
    const atkHandBeforeDrive = s.players[atk].zoneOrder.hand.length;
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: atk, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.lastPublicReveal?.kind).toBe('drive');
    expect(s.lastPublicReveal?.defId).toBe('trig-draw');

    // Choose Trigger Target -> Step 1 of 2
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: atk, decisionId: s.pendingDecision!.id, selectedOptionIds: [atkVg] }).state;

    // Draw Trigger MUST prompt clickDeck -> Step 2 of 2!
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('drawTrigger');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: atk, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    // +1 drawn from Draw Trigger, +1 drive check card added to hand = +2!
    expect(s.players[atk].zoneOrder.hand.length).toBe(atkHandBeforeDrive + 2);

    // 3. Damage Check MUST prompt defender clickDeck!
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.player).toBe(def);
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('damageCheck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: def, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.lastPublicReveal?.kind).toBe('damage');
    expect(s.lastPublicReveal?.defId).toBe('trig-heal');

    // Single-unit defender MUST still be prompted for trigger target!
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
    expect(s.pendingDecision?.player).toBe(def);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: def, decisionId: s.pendingDecision!.id, selectedOptionIds: [defVg] }).state;

    // Heal Trigger MUST prompt chooseHealCard including the face-down CB card!
    expect(s.pendingDecision?.kind).toBe('chooseHealCard');
    expect(s.pendingDecision?.options.some((o) => o.cardUid === defDmgDown && o.label.includes('CB Face-Down'))).toBe(true);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: def, decisionId: s.pendingDecision!.id, selectedOptionIds: [defDmgDown] }).state;
    expect(s.cards[defDmgDown]!.zone).toBe('drop');
    expect(s.cards[defDmgUp]!.zone).toBe('damage');

    // 4. Ending attacker's turn draws ZERO cards for attacker!
    const atkHandBeforeEnd = s.players[atk].zoneOrder.hand.length;
    s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: atk, shouldAttack: false }).state;
    expect(s.players[atk].zoneOrder.hand.length).toBe(atkHandBeforeEnd);
    expect(s.turnPlayer).toBe(def);
    expect(s.phase).toBe('draw');
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.player).toBe(def);
    assertInvariants(s);
  });

  it('advances to Guard Step and Drive Check after WHEN_ATTACKS pauses, handles Twin Drive Draw Trigger without auto-drawing, and keeps draw reveals private to owner', () => {
    const atkSkillVg = makeVanilla('vg-when-atk', 'Twin Drive Monarch', 3, 13000, {
      skillIcon: 'twinDrive',
      abilities: [
        {
          id: 'vg-atk-opt',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_ATTACKS', onSelfOnly: true },
          optional: true,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'battle' }],
        },
      ],
    });
    const drawTrig = makeVanilla('trig-draw-2', 'Draw Buddy', 0, 5000, {
      subType: 'trigger',
      triggerIcon: 'draw',
      triggerPower: 10000,
      shield: 5000,
    });
    const registry: FrozenRegistry = {
      ...buildTestRegistry(),
      [atkSkillVg.id]: atkSkillVg,
      [drawTrig.id]: drawTrig,
    };

    let s = setupMatch({
      matchId: 'm-when-atk-twin-drive',
      format: 'premium',
      seed: 91,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['vg-when-atk', 'trig-draw-2']) },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['vg-when-atk', 'trig-draw-2']) },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: [],
      }).state;
    }

    const atk = s.turnPlayer;
    const def = atk === 'p0' ? 'p1' : 'p0';
    // Normal draw click
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    }).state;

    // Check private draw reveal metadata (owner-only until sanitized)
    expect(s.lastPublicReveal?.kind).toBe('draw');
    expect(s.lastPublicReveal?.owner).toBe(atk);
    expect(s.lastPublicReveal?.privateToOwner).toBe(true);
    expect(s.lastPublicReveal?.defId).not.toBeNull();

    // Put G3 Twin Drive Monarch on VC, and stack deck top = [trig-draw-2, g1]
    const vgUid = Object.values(s.cards).find((c) => c.owner === atk && c.defId === 'vg-when-atk')!.uid;
    moveCard(s, s.players[atk].circles['VC']!.unitUids[0]!, 'soul', atk, 'prep');
    moveCard(s, vgUid, 'vanguardCircle', atk, 'prep', { toCircleId: 'VC' });
    const drawUid = Object.values(s.cards).find((c) => c.owner === atk && c.defId === 'trig-draw-2')!.uid;
    const g1Uid = s.players[atk].zoneOrder.deck.find((u) => u !== drawUid && s.cards[u]!.defId === 'g1')!;
    moveCard(s, g1Uid, 'deck', atk, 'prep_g1', { position: 'top' });
    moveCard(s, drawUid, 'deck', atk, 'prep_draw', { position: 'top' });

    s.turnNumber = 2;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.standbyAutos = [];
    const defVg = s.players[def].circles['VC']!.unitUids[0]!;

    // 1. Declare attack -> WHEN_ATTACKS pauses!
    const atkRes = applyAction(s, { type: 'DECLARE_ATTACK', player: atk, attackerUid: vgUid, targetUid: defVg });
    expect(atkRes.error).toBeUndefined();
    s = atkRes.state;
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    expect(s.battle.awaitingGuardStep).toBe(true);

    // 2. Confirm WHEN_ATTACKS -> MUST enter Guard Step (NOT stuck in attack step!)
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['yes'],
    }).state;
    expect(s.phase).toBe('battle');
    expect(s.battleStep).toBe('guard');
    expect(s.battle.awaitingGuardStep).toBe(false);

    // 3. Defender passes Guard -> Drive Check #1 clickDeck!
    s = applyAction(s, { type: 'PASS_STEP', player: def }).state;
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('driveCheck');
    const handBefore = s.players[atk].zoneOrder.hand.length;

    // 4. Drive Check #1 reveals Draw Trigger -> BOTH players see full card!
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    }).state;
    expect(s.lastPublicReveal?.kind).toBe('drive');
    expect(s.lastPublicReveal?.privateToOwner).toBeUndefined();
    expect(s.lastPublicReveal?.defId).toBe('trig-draw-2');
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');

    // 5. Pick trigger target -> MUST prompt clickDeck for Draw Trigger (no auto-draw!)
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [vgUid],
    }).state;
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('drawTrigger');
    expect(s.players[atk].zoneOrder.hand.length).toBe(handBefore);

    // 6. Click Deck for Draw Trigger -> draws 1 AND moves drive check card to hand, THEN prompts Drive Check #2!
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    }).state;
    expect(s.players[atk].zoneOrder.hand.length).toBe(handBefore + 2);
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('driveCheck');

    // 7. Click Deck for Drive Check #2 -> advances cleanly to Damage Check clickDeck for defender!
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: atk,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    }).state;
    expect(s.players[atk].zoneOrder.hand.length).toBe(handBefore + 3);
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.player).toBe(def);
    expect(s.pendingDecision?.continuation?.['deckAction']).toBe('damageCheck');
    assertInvariants(s);
  });

  it('reveals only criteria-matched lookTopDeck pick publicly, keeps Ride + Draw in publicRevealQueue, populates powerBreakdown, and allows RETURN_GUARDIAN during Guard Step', () => {
    const g3Persona = makeVanilla('g3-pr-test', 'Sovereign Persona', 3, 13000, {
      specialIcon: 'personaRide',
    });
    const g1Look = makeVanilla('g1-look-crit', 'Looker Criteria', 1, 8000, {
      abilities: [
        {
          id: 'look-g3',
          type: 'auto',
          activeZones: ['VC', 'RC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [
            {
              do: 'lookTopDeck',
              amount: 3,
              pickUpTo: 1,
              toZone: 'hand',
              restToZone: 'bottom',
              filter: { gradeExact: 3 },
            },
          ],
        },
      ],
    });
    const g1LookAny = makeVanilla('g1-look-any', 'Looker Unfiltered', 1, 8000, {
      abilities: [
        {
          id: 'look-any',
          type: 'auto',
          activeZones: ['VC', 'RC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [
            {
              do: 'lookTopDeck',
              amount: 3,
              pickUpTo: 1,
              toZone: 'hand',
              restToZone: 'bottom',
            },
          ],
        },
      ],
    });
    const registry: FrozenRegistry = {
      ...buildTestRegistry(),
      [g3Persona.id]: g3Persona,
      [g1Look.id]: g1Look,
      [g1LookAny.id]: g1LookAny,
    };

    let s = setupMatch({
      matchId: 'm-reveal-breakdown-guard-undo',
      format: 'premium',
      seed: 123,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['g3-pr-test', 'g3-pr-test', 'g1-look-crit', 'g1-look-any']) },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['g3-pr-test', 'g3-pr-test', 'g1-look-crit', 'g1-look-any']) },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: [],
      }).state;
    }
    const p0 = s.turnPlayer;
    const p1 = p0 === 'p0' ? 'p1' : 'p0';
    // Normal draw click
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p0,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    }).state;

    // 1. Put a G1 VG on VC so calling G1 units is legal, then lookTopDeck WITH criteria -> picking G3 pushes PUBLIC lookPick reveal
    const g1Vg = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g1')!;
    moveCard(s, s.players[p0].circles['VC']!.unitUids[0]!, 'soul', p0, 'prep_g0_soul');
    moveCard(s, g1Vg.uid, 'vanguardCircle', p0, 'prep_g1_vc', { toCircleId: 'VC' });
    const lookUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g1-look-crit')!.uid;
    const g3InDeck = s.players[p0].zoneOrder.deck.find((u) => s.registry[s.cards[u]!.defId]?.grade === 3)!;
    moveCard(s, g3InDeck, 'deck', p0, 'prep_g3', { position: 'top' });
    moveCard(s, lookUid, 'hand', p0, 'prep_hand');
    s.phase = 'main';
    s.standbyAutos = [];
    const call1 = applyAction(s, { type: 'CALL', player: p0, cardUid: lookUid, circleId: 'RC_LF' });
    expect(call1.error).toBeUndefined();
    s = call1.state;
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.pendingDecision?.kind).toBe('lookTopDeck');
    const pickedG3Opt = s.pendingDecision!.options.find((o) => o.cardUid === g3InDeck)!;
    expect(pickedG3Opt).toBeDefined();
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: [pickedG3Opt.id] }).state;
    const pubLookPick = (s.publicRevealQueue ?? []).find((r) => r.kind === 'lookPick' && r.defId === s.cards[g3InDeck]!.defId);
    expect(pubLookPick).toBeDefined();
    expect(pubLookPick?.privateToOwner).toBe(false);

    // 2. lookTopDeck WITHOUT criteria -> picking card to hand stays privateToOwner: true
    const lookAnyUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g1-look-any')!.uid;
    moveCard(s, lookAnyUid, 'hand', p0, 'prep_hand2');
    s = applyAction(s, { type: 'CALL', player: p0, cardUid: lookAnyUid, circleId: 'RC_RF' }).state;
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.pendingDecision?.kind).toBe('lookTopDeck');
    const anyOpt = s.pendingDecision!.options[0]!;
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: [anyOpt.id] }).state;
    const privLookPick = (s.publicRevealQueue ?? []).filter((r) => r.kind === 'lookPick').pop();
    expect(privLookPick?.privateToOwner).toBe(true);

    // 3. Ride Persona Ride -> BOTH 'ride' AND 'draw' exist in publicRevealQueue (Ride is NEVER overwritten!)
    const prCards = Object.values(s.cards).filter((c) => c.owner === p0 && c.defId === 'g3-pr-test');
    moveCard(s, s.players[p0].circles['VC']!.unitUids[0]!, 'soul', p0, 'prep_soul');
    moveCard(s, prCards[0]!.uid, 'vanguardCircle', p0, 'prep_vc', { toCircleId: 'VC' });
    moveCard(s, prCards[1]!.uid, 'hand', p0, 'prep_pr_hand');
    s.phase = 'ride';
    s.players[p0].normalRodeThisTurn = false;
    s.publicRevealQueue = [];
    s = applyAction(s, { type: 'RIDE', player: p0, cardUid: prCards[1]!.uid, fromZone: 'hand' }).state;
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    const qKinds = (s.publicRevealQueue ?? []).map((r) => r.kind);
    expect(qKinds).toContain('ride');
    expect(qKinds).toContain('draw');

    // 4. Power Breakdown reports Base + Persona Ride + Boost + Guardian Shield!
    const p0Vg = s.players[p0].circles['VC']!.unitUids[0]!;
    const prInfo = getComputedCardInfo(s, p0Vg);
    expect(prInfo.power).toBe(23000);
    expect(prInfo.powerBreakdown.some((b) => b.category === 'base' && b.delta === 13000)).toBe(true);
    expect(prInfo.powerBreakdown.some((b) => b.label.includes('Persona Ride') && b.delta === 10000)).toBe(true);

    // 5. Guard Call -> RETURN_GUARDIAN returns card from GC back to Hand cleanly before Pass!
    const p1Vg = s.players[p1].circles['VC']!.unitUids[0]!;
    const shieldCard = s.players[p1].zoneOrder.hand.find((u) => s.registry[s.cards[u]!.defId]?.shield !== null)!;
    s.turnNumber = 2;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.standbyAutos = [];
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: p0, attackerUid: p0Vg, targetUid: p1Vg }).state;
    expect(s.battleStep).toBe('guard');

    const p1HandBeforeGuard = s.players[p1].zoneOrder.hand.length;
    const p1CallsBefore = s.players[p1].calledToFieldOrGCThisTurn;
    const gcRes = applyAction(s, { type: 'GUARD_CALL', player: p1, cardUid: shieldCard, guardTargetUid: p1Vg });
    expect(gcRes.error).toBeUndefined();
    s = gcRes.state;
    expect(s.cards[shieldCard]!.zone).toBe('guardianCircle');
    expect(s.cards[shieldCard]!.guardOriginZone).toBe('hand');
    expect(getLegalActions(s, p1).some((a) => a.type === 'RETURN_GUARDIAN' && a.cardUid === shieldCard)).toBe(true);

    // Check Defender's Power Breakdown includes Guardian shield!
    const defWithGuardInfo = getComputedCardInfo(s, p1Vg);
    expect(defWithGuardInfo.powerBreakdown.some((b) => b.category === 'guard')).toBe(true);

    // Drag back to Hand!
    s = applyAction(s, { type: 'RETURN_GUARDIAN', player: p1, cardUid: shieldCard }).state;
    expect(s.cards[shieldCard]!.zone).toBe('hand');
    expect(s.players[p1].zoneOrder.hand.length).toBe(p1HandBeforeGuard);
    expect(s.players[p1].calledToFieldOrGCThisTurn).toBe(p1CallsBefore);

    // Re-guard with an Intercept G2 and pull it back to RC in REST orientation
    const g2Def = Object.values(s.cards).find((c) => c.owner === p1 && c.defId === 'g2')!;
    moveCard(s, g2Def.uid, 'rearGuardCircle', p1, 'prep_int', { toCircleId: 'RC_LF', orientation: 'rest' });
    const intRes = applyAction(s, { type: 'INTERCEPT', player: p1, unitUid: g2Def.uid, guardTargetUid: p1Vg });
    expect(intRes.error).toBeUndefined();
    s = intRes.state;
    expect(s.cards[g2Def.uid]!.zone).toBe('guardianCircle');
    expect(s.cards[g2Def.uid]!.guardOriginCircleId).toBe('RC_LF');
    s = applyAction(s, { type: 'RETURN_GUARDIAN', player: p1, cardUid: g2Def.uid }).state;
    expect(s.cards[g2Def.uid]!.zone).toBe('rearGuardCircle');
    expect(s.cards[g2Def.uid]!.circleId).toBe('RC_LF');
    expect(s.cards[g2Def.uid]!.orientation).toBe('rest');

    // If a guardian has resolved an ability this turn, RETURN_GUARDIAN is blocked!
    const gcRes2 = applyAction(s, { type: 'GUARD_CALL', player: p1, cardUid: shieldCard, guardTargetUid: p1Vg });
    expect(gcRes2.error).toBeUndefined();
    s = gcRes2.state;
    s.cards[shieldCard]!.abilityUsesThisTurn['used-pg'] = 1;
    expect(getLegalActions(s, p1).some((a) => a.type === 'RETURN_GUARDIAN' && a.cardUid === shieldCard)).toBe(false);
    assertInvariants(s);
  });

  it('enforces Fighter\'s Rules Ride Deck Crest placement, Energy Generator limit, Regalis 1/game, and CR 8.1.3 inactive deck-rule CONT', () => {
    const baseReg = buildTestRegistry();
    const egCrest = makeVanilla('eg-crest', 'Energy Generator', 0, 0, {
      mainType: 'rideDeckCrest',
      shield: null,
      critical: 0,
      clans: [],
      nations: [],
      eraIcon: 'D',
      grantsEnergyGenerator: true,
    });
    const trainEquip = makeVanilla('tr-equip', 'Training Equipment', 3, 0, {
      mainType: 'order',
      isTrainingEquipment: true,
      eraIcon: 'D',
    });
    const regalisOrder = makeVanilla('reg-ord', 'Divine Regalis', 1, 0, {
      mainType: 'order',
      shield: null,
      isRegalisPiece: true,
      abilities: [
        {
          id: 'reg-draw',
          type: 'order',
          activeZones: ['ALL'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    });
    const deckRuleCard = makeVanilla('deck-rule-only', 'Deck Rule Only Unit', 2, 10000, {
      isDeckRuleOnly: true,
      abilities: [
        {
          id: 'should-stay-off',
          type: 'cont',
          activeZones: ['RC'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 99000, duration: 'game' }],
        },
      ],
    });

    const registry: FrozenRegistry = {
      ...baseReg,
      'eg-crest': egCrest,
      'tr-equip': trainEquip,
      'reg-ord': regalisOrder,
      'deck-rule-only': deckRuleCard,
    };

    // 1. Standard setup puts Energy Generator face up in crest (energyLimit=10) & Training Equipment face up in rideDeck
    //    Player without Energy Generator has energyLimit=0!
    let s = setupMatch({
      matchId: 'm-deck-rules',
      format: 'standard',
      seed: 101,
      registry,
      players: {
        p0: {
          name: 'Std With Crest',
          mainDeckIds: makeSimpleDeck(['reg-ord', 'reg-ord', 'deck-rule-only']),
          rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona', 'eg-crest', 'tr-equip'],
          gDeckIds: ['g4-stride'],
        },
        p1: {
          name: 'Std No Crest',
          mainDeckIds: makeSimpleDeck(['g1', 'g2']),
          rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona'],
          gDeckIds: ['g4-stride'],
        },
      },
    });
    // Before Stand Up (during Mulligan), Energy Generator sits face-up in rideDeck (energyLimit=0) and crest zone is empty!
    expect(s.players.p0.zoneOrder.crest.length).toBe(0);
    expect(s.players.p0.energyLimit).toBe(0);
    expect(s.players.p1.energyLimit).toBe(0);
    const egInRide = s.players.p0.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === 'eg-crest')!;
    expect(s.cards[egInRide]!.facing).toBe('faceUp');
    // Training Equipment starts face up in rideDeck!
    const teUid = s.players.p0.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === 'tr-equip')!;
    expect(s.cards[teUid]!.facing).toBe('faceUp');
    // Standard G-Deck without Stride Crest is blocked at setup!
    expect(s.players.p0.zoneOrder.gZone.length).toBe(0);
    expect(s.players.p1.zoneOrder.gZone.length).toBe(0);

    // 2. V-Premium strips both rideDeck & gDeck even if passed
    const sv = setupMatch({
      matchId: 'm-v-rules',
      format: 'v-premium',
      seed: 102,
      registry,
      players: {
        p0: { name: 'V0', mainDeckIds: makeSimpleDeck(['g1', 'g2']), rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona', 'eg-crest'], gDeckIds: ['g4-stride'] },
        p1: { name: 'V1', mainDeckIds: makeSimpleDeck(['g1', 'g2']) },
      },
    });
    expect(sv.players.p0.hasRideDeck).toBe(false);
    expect(sv.players.p0.zoneOrder.rideDeck.length).toBe(0);
    expect(sv.players.p0.zoneOrder.crest.length).toBe(0);
    expect(sv.players.p0.zoneOrder.gZone.length).toBe(0);
    expect(sv.players.p0.energyLimit).toBe(0);

    // 3. Regalis Piece 1/game limit (CR 14.51.2.2) & CR 8.1.3 inactive deck-rule CONT
    // Completing Mulligan -> Stand Up moves Energy Generator from rideDeck into crest face-up (energyLimit=10)!
    for (let i = 0; i < 10 && s.pendingDecision; i++) {
      const dec = s.pendingDecision;
      const pick = dec.minChoices > 0 && dec.options[0] ? [dec.options[0].id] : [];
      const r = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: dec.player,
        decisionId: dec.id,
        selectedOptionIds: pick,
      });
      if (r.error) throw new Error(r.error);
      s = r.state;
    }
    expect(s.players.p0.zoneOrder.crest.length).toBe(1);
    expect(s.cards[s.players.p0.zoneOrder.crest[0]!]!.facing).toBe('faceUp');
    expect(s.players.p0.energyLimit).toBe(10);
    expect(s.players.p1.zoneOrder.crest.length).toBe(0);
    expect(s.players.p1.energyLimit).toBe(0);
    const actor = s.turnPlayer;
    const other = actor === 'p0' ? 'p1' : 'p0';
    // Put a G3 on actor's VC so G1 order is playable
    const g3Uid = Object.values(s.cards).find((c) => c.owner === actor && c.defId === 'g3-persona')!;
    moveCard(s, s.players[actor].circles['VC']!.unitUids[0]!, 'soul', actor, 'prep');
    moveCard(s, g3Uid.uid, 'vanguardCircle', actor, 'prep', { toCircleId: 'VC' });
    s.phase = 'main';
    s.players[actor].ordersPlayedThisTurn = 0;
    s.players[actor].orderLimit = 5;
    s.players[actor].regalisResolvedThisGame = 0;

    // Ensure actor holds 2 Regalis Piece cards (or p0)
    const regCards = Object.values(s.cards).filter((c) => c.owner === 'p0' && c.defId === 'reg-ord');
    const ruleCard = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'deck-rule-only')!;
    if (actor === 'p0' && regCards.length >= 2 && ruleCard) {
      moveCard(s, ruleCard.uid, 'rearGuardCircle', 'p0', 'prep_rc', { toCircleId: 'RC_LF' });
      expect(getComputedCardInfo(s, ruleCard.uid).power).toBe(10000); // NOT 109000!

      moveCard(s, regCards[0]!.uid, 'hand', 'p0', 'prep_reg1');
      moveCard(s, regCards[1]!.uid, 'hand', 'p0', 'prep_reg2');
      const handBefore1 = s.players.p0.zoneOrder.hand.length;
      s = applyAction(s, { type: 'PLAY_ORDER', player: 'p0', cardUid: regCards[0]!.uid }).state;
      expect(s.players.p0.regalisResolvedThisGame).toBe(1);
      expect(s.players.p0.zoneOrder.hand.length).toBe(handBefore1); // -1 played +1 drawn

      const handBefore2 = s.players.p0.zoneOrder.hand.length;
      s = applyAction(s, { type: 'PLAY_ORDER', player: 'p0', cardUid: regCards[1]!.uid }).state;
      expect(s.players.p0.zoneOrder.hand.length).toBe(handBefore2 - 1); // skipped draw!
      expect(s.events.some((e) => e.type === 'REGALIS_LIMIT_REACHED')).toBe(true);
    } else {
      // Force turn to p0 cleanly if p1 started
      s.turnPlayer = 'p0';
      const p0G3 = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g3-persona')!;
      moveCard(s, s.players.p0.circles['VC']!.unitUids[0]!, 'soul', 'p0', 'prep');
      moveCard(s, p0G3.uid, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC' });
      s.players.p0.ordersPlayedThisTurn = 0;
      s.players.p0.orderLimit = 5;
      s.players.p0.regalisResolvedThisGame = 0;
      moveCard(s, ruleCard.uid, 'rearGuardCircle', 'p0', 'prep_rc', { toCircleId: 'RC_LF' });
      expect(getComputedCardInfo(s, ruleCard.uid).power).toBe(10000);
      moveCard(s, regCards[0]!.uid, 'hand', 'p0', 'prep_reg1');
      moveCard(s, regCards[1]!.uid, 'hand', 'p0', 'prep_reg2');
      const hb1 = s.players.p0.zoneOrder.hand.length;
      s = applyAction(s, { type: 'PLAY_ORDER', player: 'p0', cardUid: regCards[0]!.uid }).state;
      expect(s.players.p0.regalisResolvedThisGame).toBe(1);
      expect(s.players.p0.zoneOrder.hand.length).toBe(hb1);
      const hb2 = s.players.p0.zoneOrder.hand.length;
      s = applyAction(s, { type: 'PLAY_ORDER', player: 'p0', cardUid: regCards[1]!.uid }).state;
      expect(s.players.p0.zoneOrder.hand.length).toBe(hb2 - 1);
      expect(s.events.some((e) => e.type === 'REGALIS_LIMIT_REACHED')).toBe(true);
    }
    expect(other).toBeTruthy();
    assertInvariants(s);
  });

  it('splits Critical Trigger +Power and +1 Critical targets on Drive & Damage Checks and resolves BOTH simultaneous WHEN_ATTACKS + WHEN_BOOSTS abilities', () => {
    const baseReg = buildTestRegistry();
    const atkUnit = makeVanilla('g2-atk-auto', 'Front Attacker Auto', 2, 10000, {
      abilities: [
        {
          id: 'atk-plus5k',
          type: 'auto',
          activeZones: ['RC', 'VC'],
          trigger: { event: 'WHEN_ATTACKS', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn' }],
        },
      ],
    });
    const boostUnit = makeVanilla('g1-boost-auto', 'Back Booster Auto', 1, 8000, {
      abilities: [
        {
          id: 'boost-draw1',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_BOOSTS', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    });
    const registry: FrozenRegistry = {
      ...baseReg,
      'g2-atk-auto': atkUnit,
      'g1-boost-auto': boostUnit,
    };

    let s = setupMatch({
      matchId: 'm-split-crit-both',
      format: 'premium',
      seed: 202,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['g2-atk-auto', 'g1-boost-auto']) },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['g2-atk-auto', 'g1-boost-auto']) },
      },
    });
    for (let i = 0; i < 10 && s.pendingDecision; i++) {
      const dec = s.pendingDecision;
      const pick = dec.minChoices > 0 && dec.options[0] ? [dec.options[0].id] : [];
      const r = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: dec.player,
        decisionId: dec.id,
        selectedOptionIds: pick,
      });
      if (r.error) throw new Error(r.error);
      s = r.state;
    }

    const p0 = s.turnPlayer;
    const p1 = p0 === 'p0' ? 'p1' : 'p0';
    const p0Vg = s.players[p0].circles['VC']!.unitUids[0]!;
    const p1Vg = s.players[p1].circles['VC']!.unitUids[0]!;
    const atkCard = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g2-atk-auto')!;
    const boostCard = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g1-boost-auto')!;
    const p1Rg = Object.values(s.cards).find((c) => c.owner === p1 && c.defId === 'g2')!;
    moveCard(s, atkCard.uid, 'rearGuardCircle', p0, 'prep_atk', { toCircleId: 'RC_LF', orientation: 'stand' });
    moveCard(s, boostCard.uid, 'rearGuardCircle', p0, 'prep_bst', { toCircleId: 'RC_LB', orientation: 'stand' });
    moveCard(s, p1Rg.uid, 'rearGuardCircle', p1, 'prep_p1rg', { toCircleId: 'RC_LF', orientation: 'stand' });
    s.turnNumber = 2;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.standbyAutos = [];

    // 1. Declare attack WITH boost -> BOTH WHEN_ATTACKS and WHEN_BOOSTS enter standby!
    s = applyAction(s, {
      type: 'DECLARE_ATTACK',
      player: p0,
      attackerUid: atkCard.uid,
      targetUid: p1Vg,
      boosterUid: boostCard.uid,
    }).state;
    expect(s.pendingDecision?.kind).toBe('chooseStandbyAuto');
    expect(s.pendingDecision?.title).toContain('will resolve');
    expect(s.pendingDecision?.options.length).toBe(2);

    // Pick attacker's WHEN_ATTACKS first -> booster's WHEN_BOOSTS stays queued and resolves next!
    const pickAtkFirst = s.pendingDecision!.options.find((o) => o.cardUid === atkCard.uid)!;
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p0,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [pickAtkFirst.id],
    }).state;
    // Attacker gained +5000!
    expect(getComputedCardInfo(s, atkCard.uid).power).toBe(15000 + 8000); // 10k base + 5k skill + 8k boost!
    // Booster's mandatory final stacked WHEN_BOOSTS pauses explicitly with "NEXT AUTO ABILITY" before triggering!
    expect(s.pendingDecision?.kind).toBe('chooseStandbyAuto');
    expect(s.pendingDecision?.autoQueueInfo).toEqual({
      current: 2,
      total: 2,
      remainingAfter: 0,
      isNextInStack: true,
    });
    expect(s.pendingDecision?.title).toContain('NEXT AUTO ABILITY');
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p0,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [s.pendingDecision!.options[0]!.id],
    }).state;
    // Now Booster's WHEN_BOOSTS prompts clickDeck for its Draw 1 (with NEXT AUTO ABILITY queue info!)
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.autoQueueInfo?.isNextInStack).toBe(true);
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p0,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: ['click_deck'],
    }).state;
    expect(s.battleStep).toBe('guard');

    // 2. Test Critical Trigger split targets during DRIVE CHECK (+10k to atkCard, +1 Crit to p0Vg)
    const p0Crit = Object.values(s.cards).find((c) => c.owner === p0 && s.registry[c.defId]?.triggerIcon === 'critical')!;
    moveCard(s, p0Crit.uid, 'deck', p0, 'stack_crit_drive', { position: 'top' });
    moveCard(s, p0Crit.uid, 'trigger', p0, 'sim_drive_crit', { position: 'top' });
    s.battleStep = 'drive';
    s.battle.driveUnitUid = p0Vg;
    const critDrivePaused = resolveTriggerZoneCard(s, p0, p0Crit.uid, undefined, undefined, { phaseContext: 'drive' });
    expect(critDrivePaused).toBe(true);
    expect(s.pendingDecision?.title).toContain('Step 1/2');
    // Put +10,000 Power on atkCard!
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p0,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [atkCard.uid],
    }).state;
    // Step 2/2 asks for +1 Critical target -> put +1 Critical on p0Vg (a DIFFERENT unit)!
    expect(s.pendingDecision?.title).toContain('Step 2/2');
    expect(s.pendingDecision?.continuation?.['kind']).toBe('triggerCritTarget');
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p0,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [p0Vg],
    }).state;
    expect(getComputedCardInfo(s, atkCard.uid).power).toBe(25000 + 8000); // +10k trigger stacked onto atkCard
    expect(getComputedCardInfo(s, atkCard.uid).critical).toBe(1); // atkCard did NOT get Crit!
    expect(getComputedCardInfo(s, p0Vg).critical).toBe(2); // p0Vg got +1 Crit!

    // 3. Test Critical Trigger split targets during DAMAGE CHECK (+10k to p1Vg, +1 Crit to p1Rg)
    const p1Crit = Object.values(s.cards).find((c) => c.owner === p1 && s.registry[c.defId]?.triggerIcon === 'critical')!;
    const p1VgBasePow = getComputedCardInfo(s, p1Vg).power;
    moveCard(s, p1Crit.uid, 'trigger', p1, 'sim_dmg_crit', { position: 'top' });
    s.battleStep = 'damage';
    const critDmgPaused = resolveTriggerZoneCard(s, p1, p1Crit.uid, undefined, undefined, { phaseContext: 'damage' });
    expect(critDmgPaused).toBe(true);
    expect(s.pendingDecision?.title).toContain('Step 1/2');
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p1,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [p1Vg],
    }).state;
    expect(s.pendingDecision?.title).toContain('Step 2/2');
    s = applyAction(s, {
      type: 'RESOLVE_DECISION',
      player: p1,
      decisionId: s.pendingDecision!.id,
      selectedOptionIds: [p1Rg.uid],
    }).state;
    expect(getComputedCardInfo(s, p1Vg).power).toBe(p1VgBasePow + 10000);
    expect(getComputedCardInfo(s, p1Vg).critical).toBe(1);
    expect(getComputedCardInfo(s, p1Rg.uid).critical).toBe(2);
    assertInvariants(s);
  });

  it('runs the full D-SS09 Shiranui deck mechanics accurately end-to-end', () => {
    const baseMeta = {
      additionalNames: [] as string[],
      clans: ['Nubatama'],
      clan: 'Nubatama',
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      race: 'Abyss Dragon',
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      specialIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      verbatimText: '',
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };

    const crestOboro: CardDefinition = {
      ...baseMeta,
      id: 'shi-crest',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      clans: [],
      clan: undefined,
      nations: [],
      nation: undefined,
      race: undefined,
      grade: 0,
      power: 0,
      shield: null,
      critical: 1,
      mainType: 'crest',
      skillIcon: null,
      enablesStrideInStandard: true,
      abilities: [
        { id: 'ab-1', type: 'cont', activeZones: ['crest'], optional: false, conditions: [], costs: [], effects: [] },
        { id: 'ab-2', type: 'cont', activeZones: ['crest'], optional: false, conditions: [], costs: [], effects: [] },
        {
          id: 'ab-3',
          type: 'cont',
          activeZones: ['crest'],
          optional: false,
          conditions: [
            { check: 'isOwnTurn' },
            { check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Demon Stealth Dragon, Shiranui' },
          ],
          costs: [],
          effects: [
            {
              do: 'powerBoost',
              target: { kind: 'all', owner: 'self', zone: 'field', filter: { row: 'front' } },
              amount: 5000,
              duration: 'turn',
              scaleByZone: 'faceUpGZone',
            },
          ],
        },
        {
          id: 'ab-4',
          type: 'cont',
          activeZones: ['crest'],
          optional: false,
          conditions: [{ check: 'isOwnTurn' }],
          costs: [],
          effects: [
            {
              do: 'powerBoost',
              target: { kind: 'all', owner: 'opponent', zone: 'RC', filter: { isDominatedOrPlacedByOpp: true } },
              amount: 5000,
              duration: 'turn',
            },
            {
              do: 'loseAbilities',
              target: { kind: 'all', owner: 'opponent', zone: 'RC', filter: { isDominatedOrPlacedByOpp: true } },
              duration: 'turn',
            },
          ],
        },
      ],
    };

    const madoi: CardDefinition = {
      ...baseMeta,
      id: 'shi-madoi',
      name: 'Stealth Dragon, Madoi',
      grade: 0,
      power: 6000,
      shield: 5000,
      skillIcon: 'boost',
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['VC', 'soul'],
          trigger: { event: 'WHEN_RODE_UPON' },
          optional: false,
          conditions: [{ check: 'isGoingSecond' }],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    };

    const seizui: CardDefinition = {
      ...baseMeta,
      id: 'shi-seizui',
      name: 'Stealth Dragon, Seizui',
      grade: 1,
      power: 8000,
      shield: 5000,
      skillIcon: 'boost',
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: false,
          conditions: [{ check: 'rodeFromName', nameContains: 'Stealth Dragon, Madoi' }],
          costs: [],
          effects: [
            { do: 'draw', player: 'self', amount: 1 },
            { do: 'getCrest', player: 'self', crestName: 'Demon Stealth Dragon, Shiranui "Oboro"' },
          ],
        },
      ],
    };

    const genkai: CardDefinition = {
      ...baseMeta,
      id: 'shi-genkai',
      name: 'Stealth Dragon, Genkai',
      grade: 2,
      power: 10000,
      shield: 5000,
      skillIcon: 'intercept',
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['VC', 'soul'],
          trigger: { event: 'WHEN_RODE_UPON' },
          optional: false,
          conditions: [{ check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Demon Stealth Dragon, Shiranui' }],
          costs: [],
          effects: [
            { do: 'superiorCall', fromZone: 'soul', owner: 'self', amount: 1, filter: { exactName: 'Stealth Dragon, Genkai' }, orientation: 'stand' },
            {
              do: 'conditional',
              condition: { check: 'calledCountThisTurn', min: 1 },
              thenEffects: [
                { do: 'soulCharge', player: 'self', amount: 1 },
                { do: 'superiorCall', fromZone: 'drop', owner: 'opponent', amount: 1, upTo: true, filter: { mainType: 'unit' }, orientation: 'stand' },
              ],
            },
          ],
        },
        {
          id: 'ab-2',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_ATTACKS', controller: 'self', onSelfOnly: false, subjectDominated: true, attackTargetKind: 'any' },
          optional: false,
          conditions: [],
          costs: [{ do: 'counterBlast', amount: 1 }],
          effects: [
            { do: 'powerBoost', target: { kind: 'ref', ref: 'attackingUnit' }, amount: 10000, duration: 'battle' },
            { do: 'grantSkill', target: { kind: 'ref', ref: 'self' }, skillIcon: 'boost', duration: 'turn' },
          ],
        },
      ],
    };

    const oboro: CardDefinition = {
      ...baseMeta,
      id: 'shi-oboro',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      grade: 3,
      power: 11000,
      shield: null,
      skillIcon: 'twinDrive',
      specialIcon: 'personaRide',
      abilities: [
        {
          id: 'ob-1',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'PHASE_START', phase: 'ride', whoseTurn: 'self' },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'superiorCall', fromZone: 'drop', owner: 'opponent', amount: 1, upTo: true, filter: { mainType: 'unit' }, orientation: 'stand', retireAtEndOfTurn: true }],
        },
        {
          id: 'ob-2',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_STRIDE', controller: 'self', onSelfOnly: false },
          optional: false,
          conditions: [],
          costs: [],
          effects: [
            {
              do: 'dominate',
              target: { kind: 'choose', owner: 'opponent', zone: 'RC', min: 1, max: 1, upTo: false },
              powerBonus: 4000,
              attackTarget: 'otherUnit',
              startAttack: true,
            },
          ],
        },
      ],
    };

    const shiranuiG3: CardDefinition = {
      ...baseMeta,
      id: 'shi-g3',
      name: 'Stealth Dragon, Shiranui',
      grade: 3,
      power: 13000,
      shield: null,
      skillIcon: 'twinDrive',
      specialIcon: 'personaRide',
      abilities: [
        {
          id: 'ab-2',
          type: 'auto',
          activeZones: ['hand', 'drop'],
          trigger: { event: 'CARD_MOVED', fromZone: 'hand', toZone: 'drop', controller: 'self', onSelfOnly: true, isStrideCost: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    };

    const nonShiranuiG3: CardDefinition = {
      ...baseMeta,
      id: 'other-g3',
      name: 'Random Other Dragon',
      grade: 3,
      power: 13000,
      shield: null,
      skillIcon: 'twinDrive',
      abilities: [],
    };

    const katarigitsune: CardDefinition = {
      ...baseMeta,
      id: 'shi-katari',
      name: 'Stealth Beast, Katarigitsune',
      grade: 1,
      power: 8000,
      shield: 5000,
      skillIcon: 'boost',
      verbatimText: 'CONT [Hand]:While you are paying the cost for Stride, this card may be discarded as a grade 3.',
      abilities: [
        {
          id: 'ab-2',
          type: 'act',
          activeZones: ['hand'],
          optional: false,
          conditions: [{ check: 'hasCrestName', owner: 'self', nameContains: 'Demon Stealth Dragon, Shiranui "Oboro"' }],
          costs: [{ do: 'discard', amount: 1, filter: { exactName: 'Stealth Beast, Katarigitsune' } }],
          effects: [
            { do: 'search', fromZone: 'deckOrDrop', toZone: 'hand', amount: 1, upTo: true, filter: { gradeExact: 3, nameContains: 'Demon Stealth Dragon, Shiranui' }, shuffleAfter: true, reveal: true },
          ],
        },
      ],
    };

    const fuurai: CardDefinition = {
      ...baseMeta,
      id: 'shi-fuurai',
      name: 'Stealth Dragon, Fuurai',
      grade: 2,
      power: 10000,
      shield: 5000,
      skillIcon: 'intercept',
      abilities: [
        {
          id: 'cont',
          type: 'cont',
          activeZones: ['RC'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn', scaleByZone: 'dominatedAttacksThisTurn' }],
        },
        {
          id: 'auto',
          type: 'auto',
          activeZones: ['RC'],
          keywords: ['GB1'],
          trigger: { event: 'WHEN_ATTACKS', controller: 'self', subjectZone: 'VC', onSelfOnly: false },
          optional: false,
          conditions: [{ check: 'dominatedAttackedThisTurn', owner: 'self' }],
          costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [{ do: 'stand', target: { kind: 'ref', ref: 'self' } }],
        },
      ],
    };

    const zankei: CardDefinition = {
      ...baseMeta,
      id: 'shi-zankei',
      name: 'Stealth Dragon, Zankei',
      grade: 1,
      power: 8000,
      shield: 5000,
      skillIcon: 'boost',
      abilities: [
        {
          id: 'ab-1',
          type: 'cont',
          activeZones: ['RC'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn', scaleByZone: 'dominatedHitsThisTurn' }],
        },
        {
          id: 'ab-2',
          type: 'auto',
          activeZones: ['RC'],
          keywords: ['GB1'],
          trigger: { event: 'WHEN_ATTACK_HITS', controller: 'self', onSelfOnly: false, attackTargetKind: 'any' },
          limit: { perTurn: 1 },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'soulCharge', player: 'self', amount: 1 }],
        },
      ],
    };

    const tenrei: CardDefinition = {
      ...baseMeta,
      id: 'shi-tenrei',
      name: 'Stealth Dragon, Tenrei',
      grade: 1,
      power: 8000,
      shield: 5000,
      skillIcon: 'boost',
      abilities: [
        {
          id: 'ab-2',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_ATTACK_HITS', controller: 'self', onSelfOnly: false, subjectDominated: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'hand' }],
        },
      ],
    };

    const utsuroi: CardDefinition = {
      ...baseMeta,
      id: 'shi-utsuroi',
      name: 'Stealth Dragon, Utsuroi',
      grade: 1,
      power: 6000,
      shield: 0,
      skillIcon: 'boost',
      isSentinel: true,
      abilities: [
        {
          id: 'pg',
          type: 'auto',
          activeZones: ['GC'],
          trigger: { event: 'WHEN_PLACED', fromZone: 'hand', toZone: 'guardianCircle', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [
            { do: 'cannotBeHit', target: { kind: 'choose', owner: 'self', zone: 'field', min: 1, max: 1 }, duration: 'battle' },
          ],
        },
      ],
    };

    const dragveda: CardDefinition = {
      ...baseMeta,
      id: 'shi-dragveda',
      name: 'Dragon Deity King of Resurgence, Dragveda',
      grade: 0,
      power: 5000,
      shield: 50000,
      triggerIcon: 'over',
      triggerPower: 100000000,
      subType: 'trigger',
      skillIcon: 'boost',
      abilities: [
        {
          id: 'dragveda-over-trigger',
          type: 'auto',
          activeZones: ['ALL'],
          trigger: { event: 'DRIVE_TRIGGER_REVEALED', triggerType: 'over' },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'stand', target: { kind: 'ref', ref: 'vanguard' } }],
        },
      ],
    };

    const maguntenbu: CardDefinition = {
      ...baseMeta,
      id: 'shi-maguntenbu',
      name: 'Enma Stealth Dragon, Maguntenbu',
      grade: 4,
      power: 15000,
      shield: null,
      subType: 'G',
      skillIcon: 'tripleDrive',
      enablesStrideInStandard: true,
      abilities: [
        {
          id: 'ab-1',
          type: 'act',
          activeZones: ['VC'],
          limit: { perTurn: 1 },
          optional: false,
          conditions: [],
          costs: [{ do: 'counterBlast', amount: 1 }, { do: 'gFlipFaceUp', amount: 1, sameNameOnly: false }],
          effects: [
            {
              do: 'dominate',
              target: { kind: 'choose', owner: 'opponent', zone: 'RC', min: 1, max: 1, upTo: false },
              attackTarget: 'otherUnit',
              retireAfterBattle: true,
              startAttack: true,
            },
          ],
        },
      ],
    };

    const mukuro: CardDefinition = {
      ...baseMeta,
      id: 'shi-mukuro',
      name: 'Evil-eye Hades Emperor, Shiranui "Mukuro"',
      grade: 4,
      power: 15000,
      shield: null,
      subType: 'G',
      skillIcon: 'tripleDrive',
      enablesStrideInStandard: true,
      abilities: [
        {
          id: 'ab-1',
          type: 'act',
          activeZones: ['VC'],
          keywords: ['GB2'],
          limit: { perTurn: 1 },
          optional: false,
          conditions: [{ check: 'faceUpGUnitsCount', owner: 'self', min: 2 }],
          costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [
            {
              do: 'dominate',
              target: { kind: 'choose', owner: 'opponent', zone: 'RC', min: 1, max: 1, upTo: false },
              attackTarget: 'vanguard',
              afterBattleDominateVanguard: true,
              startAttack: true,
            },
          ],
        },
      ],
    };

    const oppRgWithCont: CardDefinition = {
      ...baseMeta,
      id: 'opp-rg',
      name: 'Innocent Defender',
      grade: 2,
      power: 8000,
      shield: 5000,
      skillIcon: 'intercept',
      abilities: [
        {
          id: 'opp-cont',
          type: 'cont',
          activeZones: ['RC'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 2000, duration: 'turn' }],
        },
      ],
    };

    const registry: FrozenRegistry = {
      [crestOboro.id]: crestOboro,
      [madoi.id]: madoi,
      [seizui.id]: seizui,
      [genkai.id]: genkai,
      [oboro.id]: oboro,
      [shiranuiG3.id]: shiranuiG3,
      [nonShiranuiG3.id]: nonShiranuiG3,
      [katarigitsune.id]: katarigitsune,
      [fuurai.id]: fuurai,
      [zankei.id]: zankei,
      [tenrei.id]: tenrei,
      [utsuroi.id]: utsuroi,
      [dragveda.id]: dragveda,
      [maguntenbu.id]: maguntenbu,
      [mukuro.id]: mukuro,
      [oppRgWithCont.id]: oppRgWithCont,
    };

    const deck = [
      ...Array(4).fill(shiranuiG3.id),
      ...Array(4).fill(nonShiranuiG3.id),
      ...Array(4).fill(katarigitsune.id),
      ...Array(4).fill(fuurai.id),
      ...Array(4).fill(zankei.id),
      ...Array(4).fill(tenrei.id),
      ...Array(4).fill(utsuroi.id),
      ...Array(4).fill(oppRgWithCont.id),
      ...Array(4).fill(oboro.id),
      ...Array(1).fill(dragveda.id),
      ...Array(13).fill(madoi.id),
    ];

    let s = setupMatch({
      matchId: 'shiranui-e2e',
      format: 'standard',
      seed: 2, // p0 goes first, p1 goes second
      interactivePrompts: false,
      registry,
      players: {
        p0: {
          name: 'Shiranui',
          mainDeckIds: deck,
          rideDeckIds: [madoi.id, seizui.id, genkai.id, oboro.id],
          gDeckIds: [maguntenbu.id, maguntenbu.id, mukuro.id],
        },
        p1: {
          name: 'Opp',
          mainDeckIds: deck,
          rideDeckIds: [madoi.id, seizui.id, genkai.id, oboro.id],
          gDeckIds: [maguntenbu.id],
        },
      },
    });
    for (let i = 0; i < 4 && s.pendingDecision; i++) {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }

    const drainDecisions = (st: GameState, preferTargets: string[] = []): GameState => {
      let cur = st;
      for (let i = 0; i < 15 && cur.pendingDecision; i++) {
        const d = cur.pendingDecision;
        let pick: string[];
        if (d.kind === 'chooseStandbyAuto') {
          pick = [d.options[0]!.id];
        } else if (d.kind === 'chooseTargets') {
          const preferred = d.options.find((o) => preferTargets.includes(o.id));
          pick = preferred ? [preferred.id] : d.minChoices > 0 && d.options[0] ? [d.options[0].id] : [];
        } else if (d.kind === 'confirmOptionalAbility') {
          pick = ['yes'];
        } else {
          pick = d.minChoices > 0 && d.options[0] ? [d.options[0].id] : [];
        }
        cur = applyAction(cur, {
          type: 'RESOLVE_DECISION',
          player: d.player,
          decisionId: d.id,
          selectedOptionIds: pick,
        }).state;
      }
      return cur;
    };

    const first = s.goingFirstPlayer;
    const second: 'p0' | 'p1' = first === 'p0' ? 'p1' : 'p0';

    // 1. Madoi going-first does NOT draw; Seizui riding from Madoi draws 1 & gains REAL Oboro crest
    const firstHandBeforeRide = s.players[first].zoneOrder.hand.length;
    const firstSeizui = s.players[first].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === seizui.id)!;
    const discardNonShiranui = s.players[first].zoneOrder.hand[0]!;
    s = applyAction(s, { type: 'RIDE', player: first, cardUid: firstSeizui, fromZone: 'rideDeck', discardUid: discardNonShiranui }).state;
    s = drainDecisions(s);
    // -1 discard, +1 Seizui draw, +0 Madoi (went first!) -> net 0!
    expect(s.players[first].zoneOrder.hand.length).toBe(firstHandBeforeRide);
    const gainedCrest = s.players[first].zoneOrder.crest.find((u) => s.cards[u]!.defId === crestOboro.id);
    expect(gainedCrest).toBeDefined();
    expect(s.registry[s.cards[gainedCrest!]!.defId]!.abilities.length).toBe(4);

    // 2. Test Madoi going-second DOES draw 1!
    const secVg = s.players[second].circles['VC']!.unitUids[0]!;
    expect(s.cards[secVg]!.defId).toBe(madoi.id);
    const secHandBefore = s.players[second].zoneOrder.hand.length;
    const secSeizui = s.players[second].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === seizui.id)!;
    s.turnPlayer = second;
    s.phase = 'ride';
    s.players[second].normalRodeThisTurn = false;
    s = applyAction(s, { type: 'RIDE', player: second, cardUid: secSeizui, fromZone: 'rideDeck', discardUid: s.players[second].zoneOrder.hand[0]! }).state;
    s = drainDecisions(s);
    // -1 discard, +1 Madoi (went second!), +1 Seizui -> net +1!
    expect(s.players[second].zoneOrder.hand.length).toBe(secHandBefore + 1);

    // 3. Test Oboro Crest forbids riding non-Shiranui G3 AND boosts Oboro G3 base power 11k -> 13k
    s.turnPlayer = first;
    s.phase = 'ride';
    s.players[first].normalRodeThisTurn = false;
    const fGenkai = s.players[first].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === genkai.id)!;
    s = applyAction(s, { type: 'RIDE', player: first, cardUid: fGenkai, fromZone: 'rideDeck', discardUid: s.players[first].zoneOrder.hand[0]! }).state;
    s = drainDecisions(s);

    // Seed Shiranui G3 & non-Shiranui G3 in hand, place an opponent unit in opp drop for Genkai
    const fShiranuiDiscardTest = Object.values(s.cards).find((c) => c.owner === first && c.defId === shiranuiG3.id && c.zone === 'deck')!;
    const fOtherG3 = Object.values(s.cards).find((c) => c.owner === first && c.defId === nonShiranuiG3.id && c.zone === 'deck')!;
    const fKatari = Object.values(s.cards).find((c) => c.owner === first && c.defId === katarigitsune.id && c.zone === 'deck')!;
    const oppDropUnit = Object.values(s.cards).find((c) => c.owner === second && c.defId === oppRgWithCont.id && c.zone === 'deck')!;
    const oppInnocent = Object.values(s.cards).find((c) => c.owner === second && c.defId === oppRgWithCont.id && c.zone === 'deck' && c.uid !== oppDropUnit.uid)!;
    moveCard(s, fShiranuiDiscardTest.uid, 'hand', first, 'test');
    moveCard(s, fOtherG3.uid, 'hand', first, 'test');
    moveCard(s, fKatari.uid, 'hand', first, 'test');
    // Keep only oppDropUnit in opponent's drop so Genkai deterministically calls it
    for (const oldDropUid of [...s.players[second].zoneOrder.drop]) {
      moveCard(s, oldDropUid, 'deck', second, 'test', { position: 'bottom' });
    }
    moveCard(s, oppDropUnit.uid, 'drop', second, 'test');
    moveCard(s, oppInnocent.uid, 'rearGuardCircle', second, 'test', { toCircleId: 'RC_RF' });

    s.phase = 'ride';
    s.players[first].normalRodeThisTurn = false;
    const rideLegals = getLegalActions(s, first).filter((a) => a.type === 'RIDE');
    // Must forbid non-Shiranui G3 while holding Oboro Crest!
    expect(rideLegals.some((a) => a.type === 'RIDE' && a.cardUid === fOtherG3.uid)).toBe(false);

    // Ride Oboro G3 from rideDeck discarding Shiranui G3 (NOT Stride cost -> must NOT draw from Shiranui G3 ab-2!)
    const fOboro = s.players[first].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === oboro.id)!;
    const handCountBeforeOboroRide = s.players[first].zoneOrder.hand.length;
    const soulBeforeGenkai = s.players[first].zoneOrder.soul.length;
    const rideRes = applyAction(s, { type: 'RIDE', player: first, cardUid: fOboro, fromZone: 'rideDeck', discardUid: fShiranuiDiscardTest.uid });
    expect(rideRes.error).toBeUndefined();
    s = drainDecisions(rideRes.state);
    // Shiranui G3 discarded for ride deck (NOT stride) -> -1 card, no draw!
    expect(s.players[first].zoneOrder.hand.length).toBe(handCountBeforeOboroRide - 1);
    // Genkai called itself from soul, SC1 -> soul net stayed same (Genkai in then out + 1 SC)
    expect(s.cards[fGenkai]!.zone).toBe('rearGuardCircle');
    expect(s.players[first].zoneOrder.soul.length).toBe(soulBeforeGenkai + 1);
    // Genkai called oppDropUnit to opp RC with placedByAbilityOf = first -> negated & +5000 by Oboro Crest!
    expect(s.cards[oppDropUnit.uid]!.zone).toBe('rearGuardCircle');
    expect(s.cards[oppDropUnit.uid]!.placedByAbilityOf).toBe(first);
    expect(getComputedCardInfo(s, oppDropUnit.uid).power).toBe(8000 + 5000); // CONT +2k suppressed, Crest +5k applied!
    // Innocent opp RG is NOT negated & does NOT get +5000!
    expect(getComputedCardInfo(s, oppInnocent.uid).power).toBe(8000 + 2000);
    // Oboro G3 base power boosted 11k -> 13k by Oboro Crest!
    expect(getComputedCardInfo(s, fOboro).power).toBe(13000);

    // 4. Test Katarigitsune counts as G3 for Stride + Shiranui G3 draws on Stride discard + Oboro WHEN_STRIDE dominates!
    const fFuurai = Object.values(s.cards).find((c) => c.owner === first && c.defId === fuurai.id && c.zone === 'deck')!;
    const fZankei = Object.values(s.cards).find((c) => c.owner === first && c.defId === zankei.id && c.zone === 'deck')!;
    const fTenrei = Object.values(s.cards).find((c) => c.owner === first && c.defId === tenrei.id && c.zone === 'deck')!;
    moveCard(s, fFuurai.uid, 'rearGuardCircle', first, 'test', { toCircleId: 'RC_RF' });
    moveCard(s, fZankei.uid, 'rearGuardCircle', first, 'test', { toCircleId: 'RC_LB' });
    moveCard(s, fTenrei.uid, 'rearGuardCircle', first, 'test', { toCircleId: 'RC_RB' });
    // Put 1 face-up damage for Genkai CB1
    const dmg1 = s.players[first].zoneOrder.deck[0]!;
    moveCard(s, dmg1, 'damage', first, 'test', { facing: 'faceUp' });

    // Place a second Shiranui G3 in hand for Stride discard test & verify Katarigitsune is also legal single-card Stride cost
    const fShiranuiStride = Object.values(s.cards).find((c) => c.owner === first && c.defId === shiranuiG3.id && c.zone === 'deck')!;
    moveCard(s, fShiranuiStride.uid, 'hand', first, 'test');
    s.phase = 'stride';
    s.players[first].strodeThisTurn = false;
    const fMag1 = s.players[first].zoneOrder.gZone.find((u) => s.cards[u]!.defId === maguntenbu.id)!;
    const strideLegals = getLegalActions(s, first).filter((a) => a.type === 'STRIDE');
    expect(strideLegals.some((a) => a.type === 'STRIDE' && a.discardUids.length === 1 && a.discardUids[0] === fKatari.uid)).toBe(true);

    // Stride Maguntenbu discarding Shiranui G3 -> Shiranui G3 draws 1! Oboro WHEN_STRIDE dominates oppDropUnit (+4k) attacking opp VG!
    const handBeforeStride = s.players[first].zoneOrder.hand.length;
    s = applyAction(s, { type: 'STRIDE', player: first, gCardUid: fMag1, discardUids: [fShiranuiStride.uid] }).state;
    s = drainDecisions(s, [oppDropUnit.uid]);
    // Hand count: -1 discard + 1 draw (Shiranui G3 ab-2) = net 0!
    expect(s.players[first].zoneOrder.hand.length).toBe(handBeforeStride);
    // Heart Oboro power is 13k (raised by Crest) + 15k Maguntenbu = 28k!
    expect(getComputedCardInfo(s, fMag1).power).toBe(15000 + 13000);
    // Dominated battle started automatically in Guard Step; Genkai gave dominated attacker +10k AND gained "boost"!
    expect(s.phase).toBe('battle');
    expect(s.battleStep).toBe('guard');
    expect(getComputedCardInfo(s, fGenkai).grantedSkills).toContain('boost');
    // Fuurai scaled +5000 * 1 dominated attack = 15,000!
    expect(getComputedCardInfo(s, fFuurai.uid).power).toBe(15000);

    // Opponent passes guard -> dominated attack hits opp VG (27k vs 8k)! Zankei SC1s, Tenrei bounces to hand, returns cleanly to Main Phase!
    s = applyAction(s, { type: 'PASS_STEP', player: second }).state;
    s = drainDecisions(s);
    expect(s.players[first].dominatedHitsThisTurn).toBe(1);
    expect(getComputedCardInfo(s, fZankei.uid).power).toBe(8000 + 5000);
    expect(s.cards[fTenrei.uid]!.zone).toBe('hand');
    expect(s.phase).toBe('main');

    // 5. Katarigitsune ACT[Hand] searches deckOrDrop for G3 Shiranui!
    const katariAct = getLegalActions(s, first).find((a) => a.type === 'ACTIVATE_ABILITY' && a.cardUid === fKatari.uid);
    expect(katariAct).toBeDefined();
    s = applyAction(s, katariAct!).state;
    s = drainDecisions(s);
    expect(s.players[first].zoneOrder.hand.some((u) => s.cards[u]!.defId === shiranuiG3.id)).toBe(true);

    // 6. Maguntenbu ACT[VC] dominates oppInnocent -> retires it after battle! And Oboro Crest boosts front row by +5k (1 face-up G card)!
    const dmg2 = s.players[first].zoneOrder.deck[0]!;
    moveCard(s, dmg2, 'damage', first, 'test', { facing: 'faceUp' });
    const magAct = getLegalActions(s, first).find((a) => a.type === 'ACTIVATE_ABILITY' && a.cardUid === fMag1);
    expect(magAct).toBeDefined();
    s = applyAction(s, magAct!).state;
    s = drainDecisions(s, [oppInnocent.uid]);
    // 1 face-up G card in G zone now -> front row Fuurai gets +5k Crest AND +10k (2 dominated attacks)!
    expect(getComputedCardInfo(s, fFuurai.uid).power).toBe(10000 + 10000 + 5000);
    s = applyAction(s, { type: 'PASS_STEP', player: second }).state;
    s = drainDecisions(s);
    expect(s.cards[oppInnocent.uid]!.zone).toBe('drop');
    expect(s.phase).toBe('main');

    // 7. Dragveda OverTrigger stands VG exactly once (no double draw / no bind!)
    const fDrag = Object.values(s.cards).find((c) => c.owner === first && c.defId === dragveda.id)!;
    s.cards[fMag1]!.orientation = 'rest';
    moveCard(s, fDrag.uid, 'trigger', first, 'test_dragveda', { position: 'top' });
    const handBeforeDrag = s.players[first].zoneOrder.hand.length;
    resolveTriggerZoneCard(s, first, fDrag.uid, fFuurai.uid, undefined, { phaseContext: 'drive' });
    expect(s.cards[fDrag.uid]!.zone).toBe('removed');
    expect(s.players[first].zoneOrder.hand.length).toBe(handBeforeDrag + 1); // ONLY 1 draw!
    expect(s.cards[fMag1]!.orientation).toBe('stand');

    // 8. Mukuro dominates opp RG -> then opp VG attacking opp RG (0 drive checks!)
    // Clear oppDropUnit on second's RC_LF so we can test Mukuro cleanly with two fresh rear-guards
    if (s.cards[oppDropUnit.uid]!.zone === 'rearGuardCircle') {
      moveCard(s, oppDropUnit.uid, 'drop', second, 'test_clear');
    }
    const oppExtra1 = Object.values(s.cards).find((c) => c.owner === second && c.zone === 'deck' && c.defId === oppRgWithCont.id)!;
    const oppExtra2 = Object.values(s.cards).find((c) => c.owner === second && c.zone === 'deck' && c.defId === oppRgWithCont.id && c.uid !== oppExtra1.uid)!;
    moveCard(s, oppExtra1.uid, 'rearGuardCircle', second, 'test', { toCircleId: 'RC_LF' });
    moveCard(s, oppExtra2.uid, 'rearGuardCircle', second, 'test', { toCircleId: 'RC_RF' });
    const fMukuro = s.players[first].zoneOrder.gZone.find((u) => s.cards[u]!.defId === mukuro.id)!;
    // Swap Maguntenbu on VC -> faceUp in gZone, place Mukuro on VC (2 face-up G cards -> GB2!)
    s.cards[fMag1]!.isHeart = false;
    moveCard(s, fMag1, 'gZone', first, 'test', { facing: 'faceUp', isStrideOrHeartTransition: true });
    moveCard(s, fMukuro, 'vanguardCircle', first, 'test', { toCircleId: 'VC', facing: 'faceUp', isStrideOrHeartTransition: true });
    s.phase = 'main';
    const mukAct = getLegalActions(s, first).find((a) => a.type === 'ACTIVATE_ABILITY' && a.cardUid === fMukuro);
    expect(mukAct).toBeDefined();
    const mukRes = applyAction(s, mukAct!);
    expect(mukRes.error).toBeUndefined();
    s = drainDecisions(mukRes.state, [oppExtra1.uid]);
    expect(s.phase).toBe('battle');
    expect(s.battle.attackingUnitUid).toBe(oppExtra1.uid);
    // Pass guard on dominated RG -> triggers Mukuro follow-up dominating opp VG attacking opp RG!
    s = applyAction(s, { type: 'PASS_STEP', player: second }).state;
    s = drainDecisions(s);
    expect(s.phase).toBe('battle');
    expect(s.battleStep).toBe('guard');
    expect(s.battle.attackingUnitUid).toBe(secSeizui);
    expect(s.cards[secSeizui]!.isDominated).toBe(true);
    // Pass guard on dominated opp VG -> NO drive checks performed! Returns to Main Phase!
    const secHandBeforeMukVg = s.players[second].zoneOrder.hand.length;
    s = applyAction(s, { type: 'PASS_STEP', player: second }).state;
    s = drainDecisions(s);
    expect(s.players[second].zoneOrder.hand.length).toBe(secHandBeforeMukVg);
    expect(s.phase).toBe('main');

    assertInvariants(s);
  });

  it('places standalone crestIds face up at setup without duplicating Ride-Line getCrest crests', () => {
    const base = {
      additionalNames: [] as string[],
      clans: [] as string[],
      nations: [] as string[],
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      verbatimText: '',
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const eg: CardDefinition = {
      ...base,
      id: 'crest-eg',
      name: 'Energy Generator',
      grade: 0,
      power: 0,
      shield: null,
      mainType: 'rideDeckCrest',
      grantsEnergyGenerator: true,
      abilities: [],
    };
    const oboroCrest: CardDefinition = {
      ...base,
      id: 'crest-oboro',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      grade: 0,
      power: 0,
      shield: null,
      mainType: 'crest',
      enablesStrideInStandard: true,
      abilities: [],
    };
    const g0: CardDefinition = { ...base, id: 'g0', name: 'G0', grade: 0, power: 6000, shield: 5000, abilities: [] };
    const seizuiLike: CardDefinition = {
      ...base,
      id: 'seizui-like',
      name: 'Ride Crest Giver',
      grade: 1,
      power: 8000,
      shield: 5000,
      abilities: [
        {
          id: 'ab-crest',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'getCrest', player: 'self', crestName: 'Demon Stealth Dragon, Shiranui "Oboro"' }],
        },
      ],
    };
    const g4: CardDefinition = { ...base, id: 'g4', name: 'G4', grade: 4, power: 15000, shield: null, subType: 'G', abilities: [] };
    const registry: FrozenRegistry = { 'crest-eg': eg, 'crest-oboro': oboroCrest, g0, 'seizui-like': seizuiLike, g4 };

    const st = setupMatch({
      matchId: 'crest-ids-setup',
      format: 'standard',
      seed: 2,
      interactivePrompts: false,
      registry,
      players: {
        // p0 has NO Ride-Line getCrest -> oboroCrest starts face up in Crest Zone, G Deck allowed, Energy Gen enables energyLimit=10
        p0: {
          name: 'Standalone',
          mainDeckIds: Array(50).fill('g0'),
          rideDeckIds: ['g0'],
          gDeckIds: ['g4'],
          crestIds: ['crest-eg', 'crest-oboro'],
        },
        // p1 has Ride-Line seizui-like calling getCrest -> oboroCrest stays linked (NOT duplicated at Turn 0), EG still placed!
        p1: {
          name: 'RideLine',
          mainDeckIds: Array(50).fill('g0'),
          rideDeckIds: ['g0', 'seizui-like', 'crest-eg'],
          gDeckIds: ['g4'],
          crestIds: ['crest-oboro'],
        },
      },
    });
    // Before Stand Up (Mulligan): Crest Zone is empty for BOTH players; Skill Crests NEVER pre-place!
    expect(st.players.p0.energyLimit).toBe(0);
    expect(st.players.p0.zoneOrder.crest).toEqual([]);
    expect(st.players.p0.zoneOrder.gZone.length).toBe(1);
    expect(st.players.p1.energyLimit).toBe(0);
    expect(st.players.p1.zoneOrder.crest).toEqual([]);
    expect(st.players.p1.zoneOrder.gZone.length).toBe(1);

    // Complete Mulligans -> Stand Up: Energy Generator moves into Crest Zone (energyLimit=10), Skill Crest stays out until `getCrest`!
    let stAfter = st;
    while (stAfter.pendingDecision?.kind === 'mulligan') {
      stAfter = applyAction(stAfter, {
        type: 'RESOLVE_DECISION',
        player: stAfter.pendingDecision.player,
        decisionId: stAfter.pendingDecision.id,
        selectedOptionIds: [],
      }).state;
    }
    expect(stAfter.players.p0.energyLimit).toBe(10);
    expect(stAfter.players.p0.zoneOrder.crest.map((u) => stAfter.cards[u]!.defId)).toEqual(['crest-eg']);
    expect(stAfter.players.p1.energyLimit).toBe(10);
    expect(stAfter.players.p1.zoneOrder.crest.map((u) => stAfter.cards[u]!.defId)).toEqual(['crest-eg']);
    assertInvariants(stAfter);
  });

  it('enforces Fighter\'s Rules p.3 same-clan trigger check in Premium and bypasses it in Extreme Fight', () => {
    const base = {
      additionalNames: [] as string[],
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      critical: 1,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: 'boost' as const,
      specialIcon: null,
      fighterIcon: null,
      verbatimText: '',
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      abilities: [],
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const rpVg: CardDefinition = {
      ...base,
      id: 'rp-vg',
      name: 'Royal VG',
      clan: 'Royal Paladin',
      clans: ['Royal Paladin'],
      nation: 'Keter Sanctuary',
      nations: ['Keter Sanctuary'],
      grade: 0,
      power: 6000,
      shield: 5000,
      triggerIcon: null,
      triggerPower: 0,
    };
    const kagCrit: CardDefinition = {
      ...base,
      id: 'kag-crit',
      name: 'Kagero Crit',
      clan: 'Kagero',
      clans: ['Kagero'],
      grade: 0,
      power: 5000,
      shield: 10000,
      triggerIcon: 'critical',
      triggerPower: 10000,
      subType: 'trigger',
    };
    const reg: FrozenRegistry = { 'rp-vg': rpVg, 'kag-crit': kagCrit };

    const runCheck = (format: 'premium' | 'premium-extreme') => {
      const s = setupMatch({
        matchId: `clan-trig-${format}`,
        format,
        seed: 2,
        interactivePrompts: false,
        registry: reg,
        players: {
          p0: { name: 'P0', mainDeckIds: Array(50).fill('rp-vg'), firstVanguardId: 'rp-vg' },
          p1: { name: 'P1', mainDeckIds: Array(50).fill('rp-vg'), firstVanguardId: 'rp-vg' },
        },
      });
      const vg = s.players.p0.circles['VC']!.unitUids[0]!;
      const tUid = s.players.p0.zoneOrder.deck[0]!;
      s.cards[tUid]!.defId = 'kag-crit';
      moveCard(s, tUid, 'trigger', 'p0', 'test');
      resolveTriggerZoneCard(s, 'p0', tUid, vg, undefined, { phaseContext: 'drive' });
      return { crit: getComputedCardInfo(s, vg).critical, events: s.events.map((e) => e.type) };
    };

    const prem = runCheck('premium');
    expect(prem.crit).toBe(1); // Skipped: no Kagero unit on VC/RC!
    expect(prem.events).toContain('TRIGGER_SKIPPED_CLAN');

    const ext = runCheck('premium-extreme');
    expect(ext.crit).toBe(2); // Bypassed in Premium – Extreme Fight!
    expect(ext.events).toContain('TRIGGER_EXTREME_BYPASS');
  });

  it('never picks or erases a skill crest listed in rideDeckIds as the G0 first vanguard', () => {
    const base = {
      additionalNames: [] as string[],
      clans: [] as string[],
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      verbatimText: '',
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const oboroCrest: CardDefinition = {
      ...base,
      id: 'crest-oboro',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      grade: 0,
      power: 0,
      shield: null,
      critical: 0,
      mainType: 'crest',
      enablesStrideInStandard: true,
      abilities: [],
    };
    const eg: CardDefinition = {
      ...base,
      id: 'crest-eg',
      name: 'Energy Generator',
      grade: 0,
      power: 0,
      shield: null,
      critical: 0,
      mainType: 'rideDeckCrest',
      grantsEnergyGenerator: true,
      abilities: [],
    };
    const madoi: CardDefinition = { ...base, id: 'madoi-g0', name: 'Madoi', grade: 0, power: 6000, shield: 5000, abilities: [] };
    const seizui: CardDefinition = {
      ...base,
      id: 'seizui-g1',
      name: 'Seizui',
      grade: 1,
      power: 8000,
      shield: 5000,
      abilities: [
        {
          id: 'ab-crest',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'getCrest', player: 'self', crestName: 'Demon Stealth Dragon, Shiranui "Oboro"' }],
        },
      ],
    };
    const genkai: CardDefinition = { ...base, id: 'genkai-g2', name: 'Genkai', grade: 2, power: 10000, shield: 5000, abilities: [] };
    const oboroG3: CardDefinition = { ...base, id: 'oboro-g3', name: 'Demon Stealth Dragon, Shiranui "Oboro"', grade: 3, power: 13000, shield: null, abilities: [] };
    const g4: CardDefinition = { ...base, id: 'mukuro-g4', name: 'Mukuro', grade: 4, power: 15000, shield: null, subType: 'G', abilities: [] };
    const reg: FrozenRegistry = {
      'crest-oboro': oboroCrest,
      'crest-eg': eg,
      'madoi-g0': madoi,
      'seizui-g1': seizui,
      'genkai-g2': genkai,
      'oboro-g3': oboroG3,
      'mukuro-g4': g4,
    };

    let s = setupMatch({
      matchId: 'legacy-crest-in-ride-deck',
      format: 'standard',
      seed: 2,
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: {
          name: 'Shiranui',
          mainDeckIds: Array(50).fill('genkai-g2'),
          // Reproduces the exact bug order: skill crest at index 0 BEFORE G3, G0, G1, G2, Energy Generator
          rideDeckIds: ['crest-oboro', 'oboro-g3', 'madoi-g0', 'seizui-g1', 'genkai-g2', 'crest-eg'],
          gDeckIds: ['mukuro-g4'],
          crestIds: ['crest-oboro'],
        },
        p1: {
          name: 'Opponent',
          mainDeckIds: Array(50).fill('madoi-g0'),
          rideDeckIds: ['madoi-g0', 'seizui-g1', 'genkai-g2', 'oboro-g3', 'crest-eg'],
          gDeckIds: [],
          crestIds: [],
        },
      },
    });

    // p0 must have Madoi (G0 unit) on VC face-down, zero erased pseudo-cards, no Skill Crest in rideDeck or crest before Stand Up!
    expect(s.events.some((e) => e.type === 'PSEUDO_CARD_ERASED')).toBe(false);
    expect(s.players.p0.circles['VC']!.unitUids.length).toBe(1);
    expect(s.cards[s.players.p0.circles['VC']!.unitUids[0]!]!.defId).toBe('madoi-g0');
    expect(
      s.players.p0.zoneOrder.rideDeck.every((u) => {
        const mt = s.registry[s.cards[u]!.defId]!.mainType;
        return mt === 'unit' || mt === 'rideDeckCrest';
      }),
    ).toBe(true);
    expect(s.players.p0.zoneOrder.crest).toEqual([]);
    expect(s.players.p0.zoneOrder.gZone.length).toBe(1);

    // Completing both mulligans must start Turn 1 cleanly without triggering CR 13.2.4, moving Energy Generator into crest at Stand Up!
    while (s.pendingDecision?.kind === 'mulligan') {
      const res = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: [],
      });
      expect(res.error).toBeUndefined();
      s = res.state;
    }
    expect(s.winner).toBeNull();
    expect(s.phase).toBe('draw');
    expect(s.players.p0.circles['VC']!.unitUids.length).toBe(1);
    expect(s.players.p0.zoneOrder.crest.map((u) => s.cards[u]!.defId)).toEqual(['crest-eg']);
    expect(s.players.p0.energyLimit).toBe(10);
    assertInvariants(s);
  });

  it('exposes optional boost vs plain attack, readable hasCrestName blocker, and full boost breakdown', () => {
    const base = {
      additionalNames: [] as string[],
      clans: [] as string[],
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      verbatimText: '',
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const atkUnit: CardDefinition = { ...base, id: 'atk-g1', name: 'Attacker G1', grade: 1, power: 8000, shield: 5000, abilities: [
      {
        id: 'ab-crest-act',
        type: 'act',
        activeZones: ['hand'],
        optional: false,
        conditions: [{ check: 'hasCrestName', owner: 'self', nameContains: 'Shiranui "Oboro"' }],
        costs: [],
        effects: [],
      },
    ] };
    const bstUnit: CardDefinition = { ...base, id: 'bst-g0', name: 'Booster G0', grade: 0, power: 5000, shield: 5000, skillIcon: 'boost', abilities: [] };
    const vgUnit: CardDefinition = { ...base, id: 'vg-g2', name: 'VG G2', grade: 2, power: 10000, shield: 5000, abilities: [] };
    const reg: FrozenRegistry = { 'atk-g1': atkUnit, 'bst-g0': bstUnit, 'vg-g2': vgUnit };

    let s = setupMatch({
      matchId: 'boost-and-crest-readiness',
      format: 'standard',
      seed: 2,
      interactivePrompts: false,
      registry: reg,
      players: {
        p0: { name: 'P0', mainDeckIds: ['bst-g0', ...Array(49).fill('atk-g1')], firstVanguardId: 'bst-g0', rideDeckIds: ['bst-g0', 'atk-g1', 'vg-g2'] },
        p1: { name: 'P1', mainDeckIds: Array(50).fill('vg-g2'), firstVanguardId: 'bst-g0', rideDeckIds: ['bst-g0', 'atk-g1', 'vg-g2'] },
      },
    });
    while (s.pendingDecision) {
      const d = s.pendingDecision;
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: d.player,
        decisionId: d.id,
        selectedOptionIds: d.options.slice(0, d.minChoices).map((o) => o.id),
      }).state;
    }

    // Readable blocker message for missing crest
    const katInHand = s.players.p0.zoneOrder.hand.find((u) => s.cards[u]!.defId === 'atk-g1')!;
    const report = getPlayerAbilityReadiness(s, 'p0').find((r) => r.cardUid === katInHand && r.abilityId === 'ab-crest-act');
    expect(report?.ready).toBe(false);
    expect(report?.blockers.some((b) => b.includes('Requires Crest') && b.includes('Shiranui "Oboro"'))).toBe(true);

    // Place attacker on RC_RF and booster on RC_RB, verify both plain and boosted DECLARE_ATTACK are exposed
    const atkCard = s.players.p0.zoneOrder.hand.find((u) => s.cards[u]!.defId === 'atk-g1')!;
    const bstCard = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'bst-g0' && (c.zone === 'deck' || c.zone === 'hand'))!.uid;
    moveCard(s, atkCard, 'rearGuardCircle', 'p0', 'test', { toCircleId: 'RC_RF' });
    moveCard(s, bstCard, 'rearGuardCircle', 'p0', 'test', { toCircleId: 'RC_RB' });
    s.cards[atkCard]!.orientation = 'stand';
    s.cards[bstCard]!.orientation = 'stand';
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.turnPlayer = 'p0';
    const oppVg = s.players.p1.circles['VC']!.unitUids[0]!;

    const atkActs = getLegalActions(s, 'p0').filter(
      (a): a is Extract<GameAction, { type: 'DECLARE_ATTACK' }> =>
        a.type === 'DECLARE_ATTACK' && a.attackerUid === atkCard && a.targetUid === oppVg,
    );
    const plain = atkActs.find((a) => !a.boosterUid);
    const boosted = atkActs.find((a) => a.boosterUid === bstCard);
    expect(plain).toBeDefined();
    expect(boosted).toBeDefined();

    // Verify boosted attack adds 5k once (8k + 5k = 13k) with boost category in powerBreakdown
    s = applyAction(s, boosted!).state;
    const info = getComputedCardInfo(s, atkCard);
    expect(info.power).toBe(13000);
    expect(info.powerBreakdown.filter((e) => e.category === 'boost').reduce((a, e) => a + (e.delta ?? 0), 0)).toBe(5000);
    expect(s.cards[bstCard]!.orientation).toBe('rest');
    assertInvariants(s);
  });

  it('never offers G-Assist in Standard format even when player has no Ride Deck', () => {
    const reg = buildTestRegistry();
    let s = setupMatch({
      matchId: 'std-no-gassist',
      format: 'standard',
      seed: 17,
      interactivePrompts: false,
      registry: reg,
      players: {
        p0: { name: 'StdNoRide0', mainDeckIds: Array(50).fill('g0'), firstVanguardId: 'g0' },
        p1: { name: 'StdNoRide1', mainDeckIds: Array(50).fill('g0'), firstVanguardId: 'g0' },
      },
    });
    while (s.pendingDecision) {
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: [],
      }).state;
    }
    expect(s.players.p0.hasRideDeck).toBe(false);
    // In interactivePrompts=false mode, Stand Up + Draw auto-advances straight to Ride Phase — NEVER enters gAssist in Standard!
    if (s.phase === 'draw') {
      const passDraw = getLegalActions(s, s.turnPlayer).find((a) => a.type === 'PASS_STEP');
      if (passDraw) s = applyAction(s, passDraw).state;
    }
    expect(s.phase).toBe('ride');
    expect(getLegalActions(s, s.turnPlayer).some((a) => a.type === 'G_ASSIST')).toBe(false);
    assertInvariants(s);
  });

  it('runs interactive Genkai ride-upon, opp drop & circle choice, Oboro Crest WHEN_PLACED suppression, and exact ability text', () => {
    const base = {
      additionalNames: [] as string[],
      clans: ['Nubatama'],
      clan: 'Nubatama',
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const oboroCrest: CardDefinition = {
      ...base,
      id: 'sh-crest-oboro',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      grade: 0,
      power: 0,
      shield: null,
      critical: 0,
      mainType: 'crest',
      enablesStrideInStandard: true,
      verbatimText: 'CONT: During your turn, opponent units placed by your card ability or dominated lose CONT/AUTO and get +5000.',
      abilities: [
        {
          id: 'ab-4',
          type: 'cont',
          activeZones: ['crest'],
          optional: false,
          conditions: [{ check: 'isOwnTurn' }],
          costs: [],
          effects: [
            { do: 'powerBoost', target: { kind: 'all', owner: 'opponent', zone: 'field', filter: { isDominatedOrPlacedByOpp: true } }, amount: 5000, duration: 'turn' },
            { do: 'loseAbilities', target: { kind: 'all', owner: 'opponent', zone: 'field', filter: { isDominatedOrPlacedByOpp: true } }, duration: 'turn' },
          ],
        },
      ],
    };
    const genkai: CardDefinition = {
      ...base,
      id: 'sh-genkai',
      name: 'Stealth Dragon, Genkai',
      grade: 2,
      power: 10000,
      shield: 5000,
      verbatimText:
        '[AUTO]: When this unit is rode upon by a grade 3 with "Demon Stealth Dragon, Shiranui" in its card name, you may call this card to (RC). If you called a card, [Soul-Charge 1], choose up to one unit card from your opponent\'s drop, and your opponent calls that card to (RC).\n' +
        '[AUTO](RC): When a unit dominated by you attacks, [COST][Counter-Blast 1], and that attacking unit gets [Power]+10000 until end of that battle. This unit gets "Boost" until end of turn.',
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['VC', 'soul'],
          trigger: { event: 'WHEN_RODE_UPON', onSelfOnly: true },
          optional: true,
          conditions: [{ check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Demon Stealth Dragon, Shiranui' }],
          costs: [],
          effects: [
            { do: 'superiorCall', fromZone: 'soul', owner: 'self', amount: 1, callSelf: true, orientation: 'stand' },
            {
              do: 'conditional',
              condition: { check: 'selfInZone', zone: 'RC' },
              thenEffects: [
                { do: 'soulCharge', player: 'self', amount: 1 },
                { do: 'superiorCall', fromZone: 'drop', owner: 'opponent', amount: 1, upTo: true, filter: { mainType: 'unit' }, orientation: 'stand' },
              ],
            },
          ],
        },
        {
          id: 'ab-2',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_ATTACKS', controller: 'self', attackTargetKind: 'any', subjectDominated: true, onSelfOnly: false },
          optional: true,
          conditions: [],
          costs: [{ do: 'counterBlast', amount: 1 }],
          effects: [
            { do: 'powerBoost', target: { kind: 'ref', ref: 'attackingUnit' }, amount: 10000, duration: 'battle' },
            { do: 'grantSkill', target: { kind: 'ref', ref: 'self' }, skillIcon: 'boost', duration: 'turn' },
          ],
        },
      ],
    };
    const oboro: CardDefinition = {
      ...base,
      id: 'sh-oboro',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      grade: 3,
      power: 11000,
      shield: null,
      verbatimText: 'Dominate - [AUTO](VC): When your G unit Stride, choose up to one opponent rear-guard, stand and dominate it, +4000, and attack.',
      abilities: [],
    };
    const tenrei: CardDefinition = {
      ...base,
      id: 'sh-tenrei',
      name: 'Stealth Dragon, Tenrei',
      grade: 1,
      power: 8000,
      shield: 5000,
      verbatimText:
        '[AUTO]: When this unit is placed on (RC), if you have a "Demon Stealth Dragon, Shiranui "Oboro"" crest, [COST][Counter-Blast 1], and draw a card.\n' +
        '[AUTO](RC): When the attack by a unit dominated by you hits, you may return this unit to hand.',
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: true,
          conditions: [{ check: 'hasCrestName', owner: 'self', nameContains: 'Demon Stealth Dragon, Shiranui "Oboro"' }],
          costs: [{ do: 'counterBlast', amount: 1 }],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
        {
          id: 'ab-2',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_ATTACK_HITS', controller: 'self', subjectDominated: true, onSelfOnly: false },
          optional: true,
          conditions: [],
          costs: [],
          effects: [{ do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'hand' }],
        },
      ],
    };
    const oppOnPlace: CardDefinition = {
      ...base,
      id: 'opp-on-place',
      name: 'Opp On-Place Unit',
      grade: 1,
      power: 8000,
      shield: 5000,
      verbatimText: '[AUTO](RC): When placed, draw a card.',
      abilities: [
        {
          id: 'opp-draw',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    };
    const oppVanilla: CardDefinition = {
      ...base,
      id: 'opp-vanilla',
      name: 'Opp Vanilla Unit',
      grade: 2,
      power: 10000,
      shield: 5000,
      verbatimText: '',
      abilities: [],
    };
    const reg: FrozenRegistry = {
      'sh-crest-oboro': oboroCrest,
      'sh-genkai': genkai,
      'sh-oboro': oboro,
      'sh-tenrei': tenrei,
      'opp-on-place': oppOnPlace,
      'opp-vanilla': oppVanilla,
    };

    let s = setupMatch({
      matchId: 'shiranui-genkai-interactive',
      format: 'standard',
      seed: 9,
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: { name: 'Shiranui', mainDeckIds: Array(48).fill('sh-tenrei').concat(['sh-genkai', 'sh-oboro']), firstVanguardId: 'sh-genkai', crestIds: ['sh-crest-oboro'] },
        p1: { name: 'Opp', mainDeckIds: Array(48).fill('opp-vanilla').concat(['opp-on-place', 'opp-on-place']), firstVanguardId: 'opp-vanilla' },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }
    // Give p0 Oboro crest (as if Seizui rode Madoi), place Tenrei ALREADY on RC_LF, put Genkai on VC, Oboro in hand, and 2 distinct cards in p1 drop
    s.pendingDecision = null;
    s.turnPlayer = 'p0';
    s.phase = 'ride';
    const crestUid = 'crest-oboro-test';
    const tmpl = Object.values(s.cards)[0]!;
    s.cards[crestUid] = {
      ...tmpl,
      uid: crestUid, defId: 'sh-crest-oboro', owner: 'p0', controller: 'p0', zone: 'crest', circleId: null,
      facing: 'faceUp', orientation: 'stand', isLocked: false, isDeleted: false, isHeart: false, isOriginalDress: false,
      isDominated: false, dominatingPlayer: null, placedByAbilityOf: null, originatedInRideDeck: false,
      guardOriginZone: null, guardOriginCircleId: null, specialStates: [],
    };
    s.players.p0.zoneOrder.crest.push(crestUid);
    s.tokensCreatedCount += 1;
    // Ensure p0 has 1 face-up damage so Tenrei ab-1 WOULD trigger if misfired
    const dmgCard = s.players.p0.zoneOrder.deck[0]!;
    moveCard(s, dmgCard, 'damage', 'p0', 'test', { facing: 'faceUp' });
    const preTenrei = s.players.p0.zoneOrder.deck.find((u) => s.cards[u]!.defId === 'sh-tenrei')!;
    moveCard(s, preTenrei, 'rearGuardCircle', 'p0', 'test', { toCircleId: 'RC_LF' });

    const oboroHand = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'sh-oboro')!.uid;
    if (s.cards[oboroHand]!.zone !== 'hand') moveCard(s, oboroHand, 'hand', 'p0', 'test');
    const oppDropOnPlace = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === 'opp-on-place')!.uid;
    const oppDropVanilla = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === 'opp-vanilla' && c.zone === 'deck')!.uid;
    moveCard(s, oppDropOnPlace, 'drop', 'p1', 'test');
    moveCard(s, oppDropVanilla, 'drop', 'p1', 'test');
    const p1HandBefore = s.players.p1.zoneOrder.hand.length;

    // 1. Ride Oboro over Genkai -> confirmOptionalAbility shows ONLY Genkai ab-1 text (NOT ab-2!)
    const rideAct = getLegalActions(s, 'p0').find((a) => a.type === 'RIDE' && a.cardUid === oboroHand)!;
    s = applyAction(s, rideAct).state;
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    expect(s.pendingDecision?.options[0]?.description).toContain('rode upon');
    expect(s.pendingDecision?.options[0]?.description).not.toContain('Counter-Blast');
    // Accept Genkai ab-1
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['yes'] }).state;

    // 2. Interactive chooseCircle for Genkai self-call -> pick RC_RF specifically!
    expect(s.pendingDecision?.kind).toBe('chooseCircle');
    expect(s.pendingDecision?.player).toBe('p0');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['RC_RF'] }).state;
    expect(s.players.p0.circles['RC_RF']!.unitUids.some((u) => s.cards[u]!.defId === 'sh-genkai')).toBe(true);

    // 3. Interactive clickDeck for Soul-Charge 1
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;

    // 4. Interactive chooseSuperiorCallCard (for p0!) choosing oppDropOnPlace specifically (with minChoices=0 Skip!)
    expect(s.pendingDecision?.kind).toBe('chooseSuperiorCallCard');
    expect(s.pendingDecision?.player).toBe('p0');
    expect(s.pendingDecision?.minChoices).toBe(0);
    expect(s.pendingDecision?.options.some((o) => o.id === oppDropOnPlace)).toBe(true);
    expect(s.pendingDecision?.options.some((o) => o.id === oppDropVanilla)).toBe(true);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [oppDropOnPlace] }).state;

    // 5. Interactive chooseCircle (for OPPONENT p1!) choosing RC_LB specifically!
    expect(s.pendingDecision?.kind).toBe('chooseCircle');
    expect(s.pendingDecision?.player).toBe('p1');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p1', decisionId: s.pendingDecision!.id, selectedOptionIds: ['RC_LB'] }).state;
    expect(s.players.p1.circles['RC_LB']!.unitUids).toContain(oppDropOnPlace);
    expect(s.cards[oppDropOnPlace]!.placedByAbilityOf).toBe('p0');
    // Oboro Crest MUST suppress oppDropOnPlace's WHEN_PLACED draw AND boost its power by +5000!
    expect(s.players.p1.zoneOrder.hand.length).toBe(p1HandBefore);
    expect(getComputedCardInfo(s, oppDropOnPlace).power).toBe(13000);
    // Already-placed Tenrei MUST NOT have misfired its WHEN_PLACED ability!
    expect(s.pendingDecision).toBeNull();
    assertInvariants(s);
  });

  it('enforces Mukuro specific Stride cost, interactive Dominate back-row attack (CR 7.36.1.1), and CR 7.39.7 Dominated VG Drive Checks', () => {
    const base = {
      additionalNames: [] as string[],
      clans: ['Nubatama'],
      clan: 'Nubatama',
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const oboroCrest: CardDefinition = {
      ...base, id: 'c-oboro', name: 'Demon Stealth Dragon, Shiranui "Oboro"', grade: 0, power: 0, shield: null, critical: 0,
      mainType: 'crest', enablesStrideInStandard: true, verbatimText: 'CONT: You can perform Stride. Dominated units get +5000.',
      abilities: [
        {
          id: 'ab-4', type: 'cont', activeZones: ['crest'], optional: false, conditions: [{ check: 'isOwnTurn' }], costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'all', owner: 'opponent', zone: 'field', filter: { isDominatedOrPlacedByOpp: true } }, amount: 5000, duration: 'turn' }],
        },
      ],
    };
    const oboroG3: CardDefinition = { ...base, id: 'g3-oboro', name: 'Demon Stealth Dragon, Shiranui "Oboro"', grade: 3, power: 11000, shield: null, verbatimText: '', abilities: [] };
    const plainShiranui: CardDefinition = { ...base, id: 'g3-plain', name: 'Stealth Dragon, Shiranui', grade: 3, power: 13000, shield: null, verbatimText: '', abilities: [] };
    const katFodder: CardDefinition = {
      ...base, id: 'g1-kat', name: 'Stealth Beast, Katarigitsune', grade: 1, power: 8000, shield: 5000,
      verbatimText: 'CONT [Hand]: While you are paying the cost for Stride, this card may be discarded as a grade 3.', abilities: [],
    };
    const maguntenbu: CardDefinition = {
      ...base, id: 'g4-mag', name: 'Enma Stealth Dragon, Maguntenbu', grade: 4, power: 15000, shield: null, subType: 'G', skillIcon: 'tripleDrive',
      strideSkill: { timing: 'strideStep', minGradeSum: 3, isUltimateStride: false },
      verbatimText: 'Dominate - [ACT](VC)[1/Turn]: [COST][CB1 & flip G], dominate opp RG to attack other unit, retire after battle.',
      abilities: [],
    };
    const mukuro: CardDefinition = {
      ...base, id: 'g4-mukuro', name: 'Evil-eye Hades Emperor, Shiranui "Mukuro"', grade: 4, power: 15000, shield: null, subType: 'G', skillIcon: 'tripleDrive',
      strideSkill: { timing: 'strideStep', minGradeSum: 3, isUltimateStride: false, requiredDiscardFilter: { gradeExact: 3, nameContains: 'Demon Stealth Dragon, Shiranui' }, requiredDiscardCount: 1 },
      verbatimText: 'Dominate - [ACT](VC)[1/Turn]: [COST][Soul-Blast 1], dominate opp RG to attack VG, then dominate opp VG to attack opp RG.',
      abilities: [
        {
          id: 'ab-1', type: 'act', activeZones: ['VC'], limit: { perTurn: 1 }, optional: false, conditions: [],
          costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [{ do: 'dominate', target: { kind: 'choose', owner: 'opponent', zone: 'RC', min: 1, max: 1, upTo: false }, attackTarget: 'vanguard', afterBattleDominateVanguard: true, startAttack: true }],
        },
      ],
    };
    const critTrig: CardDefinition = {
      ...base, id: 'trig-crit', name: 'Madowazu', grade: 0, power: 5000, shield: 15000, subType: 'trigger', triggerIcon: 'critical', triggerPower: 10000, verbatimText: '', abilities: [],
    };
    const oppVgDef: CardDefinition = { ...base, id: 'opp-vg', name: 'Opp G3 VG', grade: 3, power: 13000, shield: null, skillIcon: 'twinDrive', verbatimText: '', abilities: [] };
    const oppRgDef: CardDefinition = { ...base, id: 'opp-rg', name: 'Opp Back RG', grade: 1, power: 8000, shield: 5000, verbatimText: '', abilities: [] };
    const reg: FrozenRegistry = {
      'c-oboro': oboroCrest, 'g3-oboro': oboroG3, 'g3-plain': plainShiranui, 'g1-kat': katFodder,
      'g4-mag': maguntenbu, 'g4-mukuro': mukuro, 'trig-crit': critTrig, 'opp-vg': oppVgDef, 'opp-rg': oppRgDef,
    };

    let s = setupMatch({
      matchId: 'mukuro-stride-drive',
      format: 'standard',
      seed: 33,
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: { name: 'Shiranui', mainDeckIds: Array(44).fill('trig-crit').concat(['g3-oboro', 'g3-oboro', 'g3-plain', 'g3-plain', 'g1-kat', 'g1-kat']), firstVanguardId: 'g3-oboro', gDeckIds: ['g4-mag', 'g4-mukuro'], crestIds: ['c-oboro'] },
        p1: { name: 'Opp', mainDeckIds: Array(48).fill('opp-rg').concat(['opp-vg', 'opp-vg']), firstVanguardId: 'opp-vg' },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }

    // Grant Oboro Crest to p0, put exact hand [g3-plain, g1-kat, g3-oboro], put 1 card in soul
    s.pendingDecision = null;
    s.turnPlayer = 'p0';
    s.phase = 'stride';
    const crestUid = 'crest-m-1';
    const tmpl = Object.values(s.cards)[0]!;
    s.cards[crestUid] = {
      ...tmpl,
      uid: crestUid, defId: 'c-oboro', owner: 'p0', controller: 'p0', zone: 'crest', circleId: null,
      facing: 'faceUp', orientation: 'stand', isLocked: false, isDeleted: false, isHeart: false, isOriginalDress: false,
      isDominated: false, dominatingPlayer: null, placedByAbilityOf: null, originatedInRideDeck: false,
      guardOriginZone: null, guardOriginCircleId: null, specialStates: [],
    };
    s.players.p0.zoneOrder.crest.push(crestUid);
    s.tokensCreatedCount += 1;
    for (const u of [...s.players.p0.zoneOrder.hand]) moveCard(s, u, 'deck', 'p0', 'prep', { position: 'bottom' });
    const hPlain = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g3-plain')!.uid;
    const hKat = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g1-kat')!.uid;
    const hOboro = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g3-oboro' && c.zone !== 'vanguardCircle')!.uid;
    moveCard(s, hPlain, 'hand', 'p0', 'prep');
    moveCard(s, hKat, 'hand', 'p0', 'prep');
    moveCard(s, hOboro, 'hand', 'p0', 'prep');
    const soulCard = s.players.p0.zoneOrder.deck[s.players.p0.zoneOrder.deck.length - 1]!;
    moveCard(s, soulCard, 'soul', 'p0', 'prep');

    // Verify Stride discard rules:
    // - Maguntenbu accepts g3-plain, g1-kat (Stride fodder!), and g3-oboro
    // - Mukuro accepts ONLY g3-oboro (rejects g3-plain AND g1-kat!)
    const strideActs = getLegalActions(s, 'p0').filter((a): a is Extract<GameAction, { type: 'STRIDE' }> => a.type === 'STRIDE');
    const magUid = s.players.p0.zoneOrder.gZone.find((u) => s.cards[u]!.defId === 'g4-mag')!;
    const mukUid = s.players.p0.zoneOrder.gZone.find((u) => s.cards[u]!.defId === 'g4-mukuro')!;
    const mukActs = strideActs.filter((a) => a.gCardUid === mukUid);
    expect(mukActs.length).toBe(1);
    expect(mukActs[0]!.discardUids).toEqual([hOboro]);
    const magSingleDiscards = strideActs.filter((a) => a.gCardUid === magUid && a.discardUids.length === 1).map((a) => a.discardUids[0]);
    expect(magSingleDiscards).toContain(hPlain);
    expect(magSingleDiscards).toContain(hKat);
    expect(magSingleDiscards).toContain(hOboro);

    // Stride Mukuro (0 face-up G units -> proves NO GB2 needed!)
    s = applyAction(s, mukActs[0]!).state;
    expect(s.phase).toBe('main');

    // Put 1 opp RG in BACK ROW (RC_LB) to prove CR 7.36.1.1 back-row targeting + Mukuro 2nd battle!
    const oppBackRg = s.players.p1.zoneOrder.deck.find((u) => s.cards[u]!.defId === 'opp-rg')!;
    moveCard(s, oppBackRg, 'rearGuardCircle', 'p1', 'prep', { toCircleId: 'RC_LB' });
    const oppVgUid = s.players.p1.circles['VC']!.unitUids[0]!;

    // Activate Mukuro ACT -> SB1 -> dominates oppBackRg to attack oppVg -> Pass guard -> Mukuro 2nd battle dominates oppVg!
    const mukAct = getLegalActions(s, 'p0').find((a) => a.type === 'ACTIVATE_ABILITY' && a.cardUid === mukUid)!;
    expect(mukAct).toBeDefined();
    s = applyAction(s, mukAct).state;
    // Pick oppBackRg as dominate target (if prompted)
    if (s.pendingDecision?.kind === 'chooseTargets') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision.id, selectedOptionIds: [oppBackRg] }).state;
    }
    // Pay SB1
    if (s.pendingDecision?.kind === 'chooseSoulBlast') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision.id, selectedOptionIds: [s.pendingDecision.options[0]!.id] }).state;
    }
    // Now in Guard Step of 1st battle (oppBackRg attacking oppVg); oppVg takes no guard -> PASS_STEP
    expect(s.battle.attackingUnitUid).toBe(oppBackRg);
    expect(s.battle.attackedUnitUids).toEqual([oppVgUid]);
    s = applyAction(s, { type: 'PASS_STEP', player: 'p1' }).state;

    // Resolve any damage check clickDeck if oppBackRg hit (8k+5k = 13k >= 13k oppVg!)
    while (s.pendingDecision && s.pendingDecision.kind !== 'chooseDominateTarget') {
      const dec = s.pendingDecision;
      const pick = dec.kind === 'clickDeck' ? ['click_deck'] : dec.minChoices > 0 ? [dec.options[0]!.id] : [];
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: dec.player, decisionId: dec.id, selectedOptionIds: pick }).state;
    }

    // 2nd Battle (Mukuro follow-up!): oppVg is dominated by p0 (+5000 from Oboro crest -> 18,000!) and p0 chooses BACK-ROW oppBackRg!
    expect(s.cards[oppVgUid]!.isDominated).toBe(true);
    expect(s.cards[oppVgUid]!.dominatingPlayer).toBe('p0');
    expect(getComputedCardInfo(s, oppVgUid).power).toBe(18000);
    expect(s.pendingDecision?.kind).toBe('chooseDominateTarget');
    expect(s.pendingDecision?.options.some((o) => o.id === oppBackRg)).toBe(true);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [oppBackRg] }).state;

    // Pass guard -> CR 7.39.7 Drive Check from p0's deck!
    const p0HandBeforeDrive = s.players.p0.zoneOrder.hand.length;
    const p0DeckBeforeDrive = s.players.p0.zoneOrder.deck.length;
    const p1DeckBeforeDrive = s.players.p1.zoneOrder.deck.length;
    s = applyAction(s, { type: 'PASS_STEP', player: 'p1' }).state;

    // Must be in Drive Step with clickDeck for DOMINATING player p0!
    expect(s.battleStep).toBe('drive');
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.player).toBe('p0');
    // Put a Critical Trigger on top of p0's deck to test CR 7.39.2 trigger targeting dominated unit!
    const topTrig = s.players.p0.zoneOrder.deck.find((u) => s.cards[u]!.defId === 'trig-crit')!;
    s.players.p0.zoneOrder.deck = [topTrig, ...s.players.p0.zoneOrder.deck.filter((u) => u !== topTrig)];
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    // Critical target prompt MUST include dominated oppVgUid!
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
    expect(s.pendingDecision?.player).toBe('p0');
    expect(s.pendingDecision?.options.some((o) => o.id === oppVgUid)).toBe(true);
    // Resolve rest of Twin Drive
    for (let i = 0; i < 12 && s.pendingDecision; i++) {
      const dec = s.pendingDecision;
      const pick = dec.kind === 'clickDeck' ? ['click_deck'] : [dec.options[0]!.id];
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: dec.player, decisionId: dec.id, selectedOptionIds: pick }).state;
    }
    // Dominating player p0 drew 2 drive-checked cards from p0's deck into p0's hand (p1 deck untouched)!
    expect(s.players.p0.zoneOrder.deck.length).toBe(p0DeckBeforeDrive - 2);
    expect(s.players.p0.zoneOrder.hand.length).toBe(p0HandBeforeDrive + 2);
    expect(s.players.p1.zoneOrder.deck.length).toBe(p1DeckBeforeDrive);
    assertInvariants(s);
  });

  it('defers Damage Checks strictly until ALL Drive Checks finish and applies Critical Trigger extra damage', () => {
    const reg = buildTestRegistry();
    let s = setupMatch({
      matchId: 'drive-before-damage-crit',
      format: 'standard',
      seed: 44,
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: { name: 'Attacker', mainDeckIds: makeSimpleDeck(['g3-persona', 'trig-crit', 'trig-crit']), firstVanguardId: 'g3-persona' },
        p1: { name: 'Defender', mainDeckIds: makeSimpleDeck(['g2']), firstVanguardId: 'g2' },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }
    s.pendingDecision = null;
    s.turnPlayer = 'p0';
    s.phase = 'battle';
    s.battleStep = 'attack';
    const vg0 = s.players.p0.circles['VC']!.unitUids[0]!;
    const vg1 = s.players.p1.circles['VC']!.unitUids[0]!;
    // Ensure top 2 of p0 deck are [trig-crit, g2 (non-trigger)]
    const crit1 = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'trig-crit' && c.zone === 'deck')!.uid;
    const nonTrig = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId !== 'trig-crit' && c.zone === 'deck')!.uid;
    s.players.p0.zoneOrder.deck = [crit1, nonTrig, ...s.players.p0.zoneOrder.deck.filter((u) => u !== crit1 && u !== nonTrig)];

    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p0', attackerUid: vg0, targetUid: vg1 }).state;
    s = applyAction(s, { type: 'PASS_STEP', player: 'p1' }).state;

    // Drive 1: clickDeck -> reveals Critical Trigger -> assign +1 Crit to attacking VG, Power to VG
    expect(s.battleStep).toBe('drive');
    expect(s.players.p1.zoneOrder.damage.length).toBe(0);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [vg0] }).state;
    if (s.pendingDecision?.kind === 'chooseTriggerTarget') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision.id, selectedOptionIds: [vg0] }).state;
    }

    // After Drive 1, STILL in Drive Step (Drive 2 pending) — opponent MUST STILL HAVE 0 DAMAGE!
    expect(s.battleStep).toBe('drive');
    expect(s.players.p1.zoneOrder.damage.length).toBe(0);
    expect(getComputedCardInfo(s, vg0).critical).toBe(2);

    // Drive 2: clickDeck -> non-trigger -> Battle advances to Damage Step -> 2 damage checks!
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.battleStep).toBe('damage');
    for (let i = 0; i < 10 && s.pendingDecision; i++) {
      const dec = s.pendingDecision;
      const pick = dec.kind === 'clickDeck' ? ['click_deck'] : [dec.options[0]!.id];
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: dec.player, decisionId: dec.id, selectedOptionIds: pick }).state;
    }
    expect(s.players.p1.zoneOrder.damage.length).toBe(2);
    assertInvariants(s);
  });

  it('supports Utsuroi PG interactive discard (hand>=2), Katarigitsune deck/drop search, and turn-based multi-AUTO standby resolution', () => {
    const base = {
      additionalNames: [] as string[],
      clans: ['Nubatama'],
      clan: 'Nubatama',
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: null,
      specialIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const oboroCrest: CardDefinition = { ...base, id: 'c-oboro', name: 'Demon Stealth Dragon, Shiranui "Oboro"', grade: 0, power: 0, shield: null, critical: 0, mainType: 'crest', verbatimText: '', abilities: [] };
    const oboroG3: CardDefinition = { ...base, id: 'g3-oboro', name: 'Demon Stealth Dragon, Shiranui "Oboro"', grade: 3, power: 13000, shield: null, verbatimText: '', abilities: [] };
    const kat: CardDefinition = {
      ...base, id: 'g1-kat', name: 'Stealth Beast, Katarigitsune', grade: 1, power: 8000, shield: 5000,
      verbatimText: 'ACT [Hand]: If you have Oboro crest, [discard this card], search deck or drop for up to one G3 Oboro.',
      abilities: [
        {
          id: 'ab-2', type: 'act', activeZones: ['hand'], optional: false,
          conditions: [{ check: 'hasCrestName', owner: 'self', nameContains: 'Demon Stealth Dragon, Shiranui "Oboro"' }],
          costs: [{ do: 'discard', amount: 1, filter: { exactName: 'Stealth Beast, Katarigitsune' } }],
          effects: [{ do: 'search', fromZone: 'deckOrDrop', toZone: 'hand', amount: 1, upTo: true, filter: { gradeExact: 3, nameContains: 'Demon Stealth Dragon, Shiranui' }, shuffleAfter: true, reveal: true }],
        },
      ],
    };
    const utsuroi: CardDefinition = {
      ...base, id: 'g1-utsuroi', name: 'Stealth Dragon, Utsuroi', grade: 1, power: 6000, shield: 0, isSentinel: true,
      verbatimText: '[AUTO]: When this unit is put on (GC), choose one of your units, and it cannot be hit until end of battle. If hand >= 2, discard 1.',
      abilities: [
        {
          id: 'pg-auto', type: 'auto', activeZones: ['GC'], trigger: { event: 'WHEN_PLACED', toZone: 'guardianCircle', onSelfOnly: true },
          optional: false, conditions: [], costs: [],
          effects: [
            { do: 'cannotBeHit', target: { kind: 'choose', owner: 'self', zone: 'field', min: 1, max: 1 }, duration: 'battle' },
            { do: 'conditional', condition: { check: 'handCount', owner: 'self', min: 2 }, thenEffects: [{ do: 'discard', player: 'self', amount: 1 }] },
          ],
        },
      ],
    };
    const fuurai: CardDefinition = {
      ...base, id: 'g2-fuurai', name: 'Stealth Dragon, Fuurai', grade: 2, power: 10000, shield: 5000,
      verbatimText: '[CONT](RC): +5000 per dominated attack.\n[AUTO](RC): When your vanguard attacks, [COST][Soul-Blast 1], Stand this unit.',
      abilities: [
        {
          id: 'fuurai-auto', type: 'auto', activeZones: ['RC'], trigger: { event: 'WHEN_ATTACKS', controller: 'self', subjectZone: 'VC', onSelfOnly: false },
          optional: true, conditions: [], costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [{ do: 'stand', target: { kind: 'ref', ref: 'self' } }],
        },
      ],
    };
    const sekiei: CardDefinition = {
      ...base, id: 'g2-sekiei', name: 'Stealth Dragon, Sekiei', grade: 2, power: 10000, shield: 5000,
      verbatimText: '[AUTO](RC): When your vanguard attacks, [COST][Soul-Blast 1], Stand this unit and draw 1 if G2+.',
      abilities: [
        {
          id: 'sekiei-auto', type: 'auto', activeZones: ['RC'], trigger: { event: 'WHEN_ATTACKS', controller: 'self', subjectZone: 'VC', onSelfOnly: false },
          optional: true, conditions: [], costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [{ do: 'stand', target: { kind: 'ref', ref: 'self' } }],
        },
      ],
    };
    const reg: FrozenRegistry = { 'c-oboro': oboroCrest, 'g3-oboro': oboroG3, 'g1-kat': kat, 'g1-utsuroi': utsuroi, 'g2-fuurai': fuurai, 'g2-sekiei': sekiei };

    let s = setupMatch({
      matchId: 'kat-utsuroi-standby',
      format: 'standard',
      seed: 55,
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: { name: 'P0', mainDeckIds: Array(44).fill('g3-oboro').concat(['g1-kat', 'g1-kat', 'g2-fuurai', 'g2-fuurai', 'g2-sekiei', 'g2-sekiei']), firstVanguardId: 'g3-oboro', crestIds: ['c-oboro'] },
        p1: { name: 'P1', mainDeckIds: Array(46).fill('g3-oboro').concat(['g1-utsuroi', 'g1-utsuroi', 'g1-utsuroi', 'g1-utsuroi']), firstVanguardId: 'g3-oboro' },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }

    // 1. Katarigitsune hand ACT -> self-discards without discard prompt -> interactive chooseSearchCard with [Deck]/[Drop] tags!
    s.pendingDecision = null;
    s.turnPlayer = 'p0';
    s.phase = 'main';
    const tmpl = Object.values(s.cards)[0]!;
    s.cards['c-ob-2'] = {
      ...tmpl,
      uid: 'c-ob-2', defId: 'c-oboro', owner: 'p0', controller: 'p0', zone: 'crest', circleId: null,
      facing: 'faceUp', orientation: 'stand', isLocked: false, isDeleted: false, isHeart: false, isOriginalDress: false,
      isDominated: false, dominatingPlayer: null, placedByAbilityOf: null, originatedInRideDeck: false,
      guardOriginZone: null, guardOriginCircleId: null, specialStates: [],
    };
    s.players.p0.zoneOrder.crest.push('c-ob-2');
    s.tokensCreatedCount += 1;
    const katUid = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g1-kat')!.uid;
    moveCard(s, katUid, 'hand', 'p0', 'prep');
    const dropOboro = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g3-oboro' && c.zone === 'deck')!.uid;
    moveCard(s, dropOboro, 'drop', 'p0', 'prep');
    const katAct = getLegalActions(s, 'p0').find((a) => a.type === 'ACTIVATE_ABILITY' && a.cardUid === katUid)!;
    s = applyAction(s, katAct).state;
    expect(s.cards[katUid]!.zone).toBe('drop');
    expect(s.pendingDecision?.kind).toBe('chooseSearchCard');
    expect(s.pendingDecision?.minChoices).toBe(0);
    expect(s.pendingDecision?.options.some((o) => o.id === dropOboro && o.label.includes('[Drop]'))).toBe(true);
    expect(s.pendingDecision?.options.some((o) => o.label.includes('[Deck]'))).toBe(true);
    // Pick the [Drop] card -> no shuffle needed, moved to hand + revealed publicly!
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [dropOboro] }).state;
    expect(s.cards[dropOboro]!.zone).toBe('hand');

    // 2. Multi-AUTO standby resolution: Fuurai & Sekiei both trigger on VG attack -> chooseStandbyAuto shows BOTH full specific clauses & resolves one-by-one!
    const fuuUid = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g2-fuurai')!.uid;
    const sekUid = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'g2-sekiei')!.uid;
    moveCard(s, fuuUid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, sekUid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_RF' });
    s.cards[fuuUid]!.orientation = 'rest';
    s.cards[sekUid]!.orientation = 'rest';
    moveCard(s, s.players.p0.zoneOrder.deck[0]!, 'soul', 'p0', 'prep');
    moveCard(s, s.players.p0.zoneOrder.deck[0]!, 'soul', 'p0', 'prep');

    s.phase = 'battle';
    s.battleStep = 'attack';
    const vg0 = s.players.p0.circles['VC']!.unitUids[0]!;
    const vg1 = s.players.p1.circles['VC']!.unitUids[0]!;
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p0', attackerUid: vg0, targetUid: vg1 }).state;
    expect(s.pendingDecision?.kind).toBe('chooseStandbyAuto');
    expect(s.pendingDecision?.options.length).toBe(2);
    expect(s.pendingDecision?.options.every((o) => Boolean(o.description && o.description.includes('Soul-Blast 1')))).toBe(true);
    // Pick Fuurai first -> confirm -> decline -> Sekiei remains queued and prompts next!
    const fuuOpt = s.pendingDecision!.options.find((o) => o.cardUid === fuuUid)!;
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [fuuOpt.id] }).state;
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    expect(s.pendingDecision?.sourceCardUid).toBe(fuuUid);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['no'] }).state;
    // Now Sekiei prompts right after Fuurai finished, clearly tagged as NEXT AUTO ABILITY (#2 of 2)!
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    expect(s.pendingDecision?.sourceCardUid).toBe(sekUid);
    expect(s.pendingDecision?.title).toContain('NEXT AUTO ABILITY (2/2)');
    expect(s.pendingDecision?.autoQueueInfo).toEqual({
      current: 2,
      total: 2,
      remainingAfter: 0,
      isNextInStack: true,
    });
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['no'] }).state;

    // 3. Guard Step: p1 calls Utsuroi PG with hand >= 2 -> triggers WHEN_PLACED(GC) -> choose protected unit -> interactive chooseDiscard!
    expect(s.battleStep).toBe('guard');
    const pgUid = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === 'g1-utsuroi')!.uid;
    moveCard(s, pgUid, 'hand', 'p1', 'prep');
    const guardAct = getLegalActions(s, 'p1').find((a) => a.type === 'GUARD_CALL' && a.cardUid === pgUid)!;
    s = applyAction(s, guardAct).state;
    // Choose vg1 as cannot-be-hit target
    if (s.pendingDecision?.kind === 'chooseTargets') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p1', decisionId: s.pendingDecision.id, selectedOptionIds: [vg1] }).state;
    }
    expect(s.modifiers.some((m) => m.kind === 'cannotBeHit' && m.sourceCardUid === vg1)).toBe(true);
    // Because p1 has >= 2 cards in hand, Utsuroi prompts interactive chooseDiscard!
    expect(s.pendingDecision?.kind).toBe('chooseDiscard');
    expect(s.pendingDecision?.player).toBe('p1');
    const discardChoice = s.pendingDecision!.options[0]!.id;
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p1', decisionId: s.pendingDecision!.id, selectedOptionIds: [discardChoice] }).state;
    expect(s.cards[discardChoice]!.zone).toBe('drop');
    assertInvariants(s);
  });

  it('scopes Persona Ride strictly to riding player front row (never leaking to opponent VC/RC), persists through calls, and clears at end of turn', () => {
    const base = {
      additionalNames: [] as string[],
      clans: ['Royal Paladin'],
      clan: 'Royal Paladin',
      nations: ['Keter Sanctuary'],
      nation: 'Keter Sanctuary',
      critical: 1,
      triggerIcon: null,
      triggerPower: 0,
      mainType: 'unit' as const,
      subType: 'normal' as const,
      specialType: null,
      skillIcon: null,
      fighterIcon: null,
      eraIcon: 'D' as const,
      isToken: false,
      isSentinel: false,
      isRegalisPiece: false,
      isAceUnit: false,
      isFlag: false,
      needsPrimitive: [],
      status: 'verified' as const,
      rulesVersion: '4.59',
      sourceHash: 's',
      effectHash: 'e',
    };
    const solarius: CardDefinition = {
      ...base,
      id: 'sol-g3',
      name: 'Sacred Dragon, Solarius',
      grade: 3,
      power: 13000,
      shield: null,
      specialIcon: 'personaRide',
      skillIcon: 'twinDrive',
      verbatimText: '[CONT](VC): During your turn, +2000 for each card in your soul.',
      abilities: [
        {
          id: 'sol-cont',
          type: 'cont',
          activeZones: ['VC'],
          optional: false,
          conditions: [{ check: 'isOwnTurn' }],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 2000, duration: 'game', scaleByZone: 'soul' }],
        },
      ],
    };
    const oboro: CardDefinition = {
      ...base,
      id: 'ob-g3',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      clans: ['Nubatama'],
      clan: 'Nubatama',
      nations: ['Dragon Empire'],
      nation: 'Dragon Empire',
      grade: 3,
      power: 11000,
      shield: null,
      specialIcon: null,
      verbatimText: '',
      abilities: [],
    };
    const oboroCrest: CardDefinition = {
      ...base,
      id: 'ob-crest',
      name: 'Demon Stealth Dragon, Shiranui "Oboro"',
      grade: 0,
      power: 0,
      shield: null,
      critical: 0,
      mainType: 'crest',
      specialIcon: null,
      verbatimText: '',
      abilities: [],
    };
    const rgUnit: CardDefinition = {
      ...base,
      id: 'rg-g2',
      name: 'Front Ally',
      grade: 2,
      power: 10000,
      shield: 5000,
      specialIcon: null,
      verbatimText: '',
      abilities: [],
    };
    const reg: FrozenRegistry = { 'sol-g3': solarius, 'ob-g3': oboro, 'ob-crest': oboroCrest, 'rg-g2': rgUnit };

    let s = setupMatch({
      matchId: 'persona-ride-isolation',
      format: 'standard',
      seed: 77,
      interactivePrompts: false,
      registry: reg,
      players: {
        p0: { name: 'Shiranui', mainDeckIds: Array(48).fill('rg-g2').concat(['ob-g3', 'ob-g3']), firstVanguardId: 'ob-g3', crestIds: ['ob-crest'] },
        p1: { name: 'Solarius', mainDeckIds: Array(46).fill('rg-g2').concat(['sol-g3', 'sol-g3', 'sol-g3', 'sol-g3']), firstVanguardId: 'sol-g3' },
      },
    });
    // Grant Oboro Crest to p0
    const tmpl = Object.values(s.cards)[0]!;
    s.cards['ob-c-1'] = {
      ...tmpl,
      uid: 'ob-c-1', defId: 'ob-crest', owner: 'p0', controller: 'p0', zone: 'crest', circleId: null,
      facing: 'faceUp', orientation: 'stand', isLocked: false, isDeleted: false, isHeart: false, isOriginalDress: false,
      isDominated: false, dominatingPlayer: null, placedByAbilityOf: null, originatedInRideDeck: false,
      guardOriginZone: null, guardOriginCircleId: null, specialStates: [],
    };
    s.players.p0.zoneOrder.crest.push('ob-c-1');
    s.tokensCreatedCount += 1;

    // Set up p1's turn with Solarius on VC and another Solarius in hand, p0's Oboro on VC and rg-g2 on p0.RC_RF
    s.pendingDecision = null;
    s.turnPlayer = 'p1';
    s.phase = 'ride';
    const p1HandSol = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === 'sol-g3' && c.zone !== 'vanguardCircle')!.uid;
    moveCard(s, p1HandSol, 'hand', 'p1', 'prep');
    const p0RgRf = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === 'rg-g2' && c.zone === 'deck')!.uid;
    moveCard(s, p0RgRf, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_RF' });
    const p1RgRf = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === 'rg-g2' && c.zone === 'deck')!.uid;
    moveCard(s, p1RgRf, 'rearGuardCircle', 'p1', 'prep', { toCircleId: 'RC_RF' });
    const p1NewRgRf = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === 'rg-g2' && c.zone === 'deck' && c.uid !== p1RgRf)!.uid;
    moveCard(s, p1NewRgRf, 'hand', 'p1', 'prep');

    // Verify Oboro Crest original power change note (11,000 -> 13,000)
    const p0Vg = s.players.p0.circles['VC']!.unitUids[0]!;
    expect(getComputedCardInfo(s, p0Vg).power).toBe(13000);
    expect(getComputedCardInfo(s, p0Vg).statNotes.some((n) => n.includes('Oboro Crest'))).toBe(true);

    // 1. p1 Persona Rides Solarius!
    const rideAct = getLegalActions(s, 'p1').find((a) => a.type === 'RIDE' && a.cardUid === p1HandSol)!;
    s = applyAction(s, rideAct).state;
    // p1.VC (13k base + 2k soul + 10k Persona Ride = 25k) & p1.RC_RF (10k + 10k = 20k)
    expect(getComputedCardInfo(s, p1HandSol).power).toBe(25000);
    expect(getComputedCardInfo(s, p1RgRf).power).toBe(20000);
    // p0.VC (Oboro) MUST stay at 13,000 and p0.RC_RF MUST stay at 10,000 (ZERO leak across players!)
    expect(getComputedCardInfo(s, p0Vg).power).toBe(13000);
    expect(getComputedCardInfo(s, p0RgRf).power).toBe(10000);

    // 2. Calling a new unit over p1.RC_RF MUST keep Persona Ride +10,000 on p1.RC_RF (CR 7.15.1.4.2) and leave p0.RC_RF untouched!
    s.phase = 'main';
    s = applyAction(s, { type: 'CALL', player: 'p1', cardUid: p1NewRgRf, circleId: 'RC_RF' }).state;
    expect(getComputedCardInfo(s, p1NewRgRf).power).toBe(20000);
    expect(getComputedCardInfo(s, p0RgRf).power).toBe(10000);

    // 3. Ending p1's turn -> p0's turn starts: p1.VC loses BOTH Persona Ride (+10k) AND own-turn Solarius CONT (+2k) -> back to 13,000!
    s = applyAction(s, { type: 'PASS_STEP', player: 'p1' }).state; // main -> battle/start
    if (s.phase === 'battle' && s.battleStep === 'start') {
      s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: 'p1', shouldAttack: false }).state;
    }
    expect(s.turnPlayer).toBe('p0');
    expect(getComputedCardInfo(s, p1HandSol).power).toBe(13000);
    expect(getComputedCardInfo(s, p1NewRgRf).power).toBe(10000);
    expect(s.modifiers.filter((m) => m.sourceAbilityId === 'persona-ride').length).toBe(0);
    assertInvariants(s);
  });

  it('supports Almethys returnRideDeckCards cost on RC (CC1) and GC (+15000 Shield)', () => {
    const almethys = makeVanilla('almethys', 'Purple Jeweled Beast, Almethys', 1, 8000, {
      shield: 5000,
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['RC', 'GC'],
          trigger: { event: 'WHEN_PLACED', onSelfOnly: true },
          optional: true,
          conditions: [],
          costs: [{ do: 'returnRideDeckCards', amount: 2, fromZones: ['soul', 'drop'], facing: 'faceUp' }],
          effects: [
            {
              do: 'conditional',
              condition: { check: 'selfInZone', zone: 'RC' },
              thenEffects: [{ do: 'counterCharge', player: 'self', amount: 1 }],
              elseEffects: [{ do: 'shieldMod', target: { kind: 'ref', ref: 'self' }, amount: 15000, duration: 'battle' }],
            },
          ],
        },
      ],
    });
    const registry: FrozenRegistry = { ...buildTestRegistry(), almethys };
    let s = setupMatch({
      matchId: 'm-almethys',
      format: 'standard',
      seed: 12,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: makeSimpleDeck(['almethys', 'almethys']), rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona'] },
        p1: { name: 'P1', mainDeckIds: makeSimpleDeck(['g1', 'g2']), rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona'] },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }
    const p0 = s.turnPlayer;
    const p1 = p0 === 'p0' ? 'p1' : 'p0';
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    // Put 2 originatedInRideDeck cards (1 in soul, 1 in drop) + 1 face-down CB damage
    const rdCards = Object.values(s.cards).filter((c) => c.owner === p0 && c.originatedInRideDeck && c.zone === 'rideDeck');
    moveCard(s, rdCards[0]!.uid, 'soul', p0, 'prep');
    moveCard(s, rdCards[1]!.uid, 'drop', p0, 'prep');
    const cbDmg = s.players[p0].zoneOrder.deck[0]!;
    moveCard(s, cbDmg, 'damage', p0, 'prep', { facing: 'faceDown' });
    // Put G1 vanguard so G1 Almethys can be called
    const g1Vg = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g1' && c.zone === 'deck')!;
    moveCard(s, s.players[p0].circles['VC']!.unitUids[0]!, 'soul', p0, 'prep');
    moveCard(s, g1Vg.uid, 'vanguardCircle', p0, 'prep', { toCircleId: 'VC' });
    const almCopies = Object.values(s.cards).filter((c) => c.owner === p0 && c.defId === 'almethys');
    moveCard(s, almCopies[0]!.uid, 'hand', p0, 'prep');
    s.phase = 'main';
    s = applyAction(s, { type: 'CALL', player: p0, cardUid: almCopies[0]!.uid, circleId: 'RC_LF' }).state;
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: ['yes'] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseRideDeckReturn');
    expect(s.pendingDecision?.options.length).toBeGreaterThanOrEqual(2);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: [rdCards[0]!.uid, rdCards[1]!.uid] }).state;
    expect(s.cards[rdCards[0]!.uid]!.zone).toBe('rideDeck');
    expect(s.cards[rdCards[0]!.uid]!.facing).toBe('faceUp');
    expect(s.cards[rdCards[1]!.uid]!.zone).toBe('rideDeck');
    expect(s.cards[rdCards[1]!.uid]!.facing).toBe('faceUp');
    expect(s.cards[cbDmg]!.facing).toBe('faceUp');

    // Now test GC +15000 Shield!
    moveCard(s, rdCards[0]!.uid, 'soul', p0, 'prep');
    moveCard(s, rdCards[1]!.uid, 'drop', p0, 'prep');
    moveCard(s, almCopies[1]!.uid, 'hand', p0, 'prep');
    s.turnPlayer = p1;
    s.turnNumber = 2;
    s.phase = 'battle';
    s.battleStep = 'attack';
    const p1Atk = s.players[p1].circles['VC']!.unitUids[0]!;
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: p1, attackerUid: p1Atk, targetUid: g1Vg.uid }).state;
    expect(s.battleStep).toBe('guard');
    s = applyAction(s, { type: 'GUARD_CALL', player: p0, cardUid: almCopies[1]!.uid, guardTargetUid: g1Vg.uid }).state;
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: ['yes'] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseRideDeckReturn');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision!.id, selectedOptionIds: [rdCards[0]!.uid, rdCards[1]!.uid] }).state;
    expect(getComputedCardInfo(s, almCopies[1]!.uid).shield).toBe(20000);
    assertInvariants(s);
  });

  it('supports Harri Crest, Magia end-phase return + draw, WHEN_END_OF_BATTLE, orders from soul/drop, CB discount, chooseOneOf, Elementaria Sanctitude, Timeless Pierce, Tizkar, Fairfield, and Showered Applause', () => {
    const baseReg = buildTestRegistry();
    const harriG3 = makeVanilla('harri-g3', 'Masked Magician, Harri', 3, 11000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      nations: ['Dark States'],
      nation: 'Dark States',
      specialIcon: null,
      abilities: [
        {
          id: 'mmh-2',
          type: 'auto',
          activeZones: ['VC'],
          keywords: ['magia'],
          trigger: { event: 'WHEN_STRIDE', controller: 'self', onSelfOnly: false },
          optional: true,
          conditions: [{ check: 'isOwnTurn' }],
          costs: [{ do: 'counterBlast', amount: 1 }],
          effects: [
            { do: 'soulCharge', player: 'self', amount: 1 },
            { do: 'superiorCall', fromZone: 'soul', owner: 'self', amount: 1, upTo: true, magiaReturnToSoul: true, orientation: 'stand' },
            { do: 'powerBoost', target: { kind: 'ref', ref: 'chosenTargets' }, amount: 5000, duration: 'turn' },
          ],
        },
      ],
    });
    const harriCrest = makeVanilla('harri-crest', 'Masked Magician, Harri', 0, 0, {
      mainType: 'crest',
      shield: null,
      critical: 0,
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      enablesStrideInStandard: true,
      abilities: [
        {
          id: 'harri-crest-3',
          type: 'cont',
          activeZones: ['crest'],
          optional: false,
          conditions: [
            { check: 'isOwnTurn' },
            { check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Harri' },
          ],
          costs: [],
          effects: [
            { do: 'powerBoost', target: { kind: 'all', owner: 'self', zone: 'field', filter: { row: 'front' } }, amount: 5000, duration: 'turn', scaleByZone: 'faceUpGZone' },
          ],
        },
        {
          id: 'harri-crest-4',
          type: 'auto',
          activeZones: ['crest'],
          keywords: ['GB2'],
          trigger: { event: 'PHASE_END', phase: 'end', whoseTurn: 'self' },
          optional: true,
          conditions: [{ check: 'putIntoSoulDuringEndPhase', owner: 'self', min: 2 }],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    });
    const dragonHarri = makeVanilla('dragon-harri', 'Dragon Masquerade, Harri', 4, 15000, {
      subType: 'G',
      skillIcon: 'tripleDrive',
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      strideSkill: {
        timing: 'strideStep',
        minGradeSum: 3,
        isUltimateStride: false,
        requiredDiscardFilter: { gradeExact: 3, nameContains: 'Harri' },
        requiredDiscardCount: 1,
      },
      abilities: [],
    });
    const fairfield = makeVanilla('fairfield', 'Parallel Megatrick, Fairfield', 4, 15000, {
      subType: 'G',
      skillIcon: 'tripleDrive',
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      strideSkill: { timing: 'strideStep', minGradeSum: 3, isUltimateStride: false },
      abilities: [
        {
          id: 'ff-act',
          type: 'act',
          activeZones: ['VC'],
          limit: { perTurn: 1 },
          optional: false,
          conditions: [],
          costs: [
            { do: 'soulBlast', amount: 2, upTo: true },
            { do: 'gFlipFaceUp', amount: 1, sameNameOnly: true },
          ],
          effects: [
            {
              do: 'superiorCall',
              fromZone: 'soul',
              owner: 'self',
              amount: 2,
              amountFromLastCost: true,
              upTo: true,
              differentNames: true,
              magiaReturnToSoul: true,
              orientation: 'stand',
              filter: { mainType: 'unit' },
            },
            { do: 'powerBoost', target: { kind: 'ref', ref: 'chosenTargets' }, amount: 5000, duration: 'turn' },
          ],
        },
      ],
    });
    const sparkling = makeVanilla('sparkling', 'Sparkling Megatrick of the Crescent Moon', 3, 0, {
      mainType: 'order',
      subType: 'normal',
      shield: null,
      abilities: [
        {
          id: 'sp-ord',
          type: 'order',
          activeZones: ['hand', 'drop'],
          optional: false,
          conditions: [{ check: 'hasCrestName', owner: 'self', nameContains: 'Masked Magician, Harri' }],
          costs: [],
          effects: [
            { do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'bind' },
            {
              do: 'chooseOneOf',
              options: [
                { label: 'VG +5000', effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'vanguard' }, amount: 5000, duration: 'turn' }] },
                { label: 'Draw 1', effects: [{ do: 'draw', player: 'self', amount: 1 }] },
              ],
            },
          ],
        },
        {
          id: 'sp-stride',
          type: 'auto',
          activeZones: ['drop', 'hand'],
          trigger: { event: 'CARD_MOVED', fromZone: 'hand', toZone: 'drop', controller: 'self', isStrideCost: true, onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'reduceNextCBCost', target: { kind: 'ref', ref: 'vanguard' }, amount: 1, duration: 'turn' }],
        },
      ],
    });
    const walkDark = makeVanilla('walk-dark', 'Walk the Dark!', 3, 0, {
      mainType: 'order',
      subType: 'blitz',
      shield: null,
      abilities: [
        {
          id: 'wtd',
          type: 'order',
          activeZones: ['hand', 'soul'],
          optional: false,
          conditions: [],
          costs: [{ do: 'energyBlast', amount: 3 }],
          effects: [
            { do: 'powerBoost', target: { kind: 'choose', owner: 'self', zone: 'field', min: 1, max: 1 }, amount: 15000, duration: 'battle' },
            { do: 'conditional', condition: { check: 'playedFromZone', zone: 'soul' }, thenEffects: [{ do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'deckBottom' }] },
          ],
        },
      ],
    });
    const elemSanc = makeVanilla('elem-sanc', 'Elementaria Sanctitude', 1, 0, {
      mainType: 'order',
      subType: 'blitz',
      shield: null,
      isSentinel: true,
      isRegalisPiece: true,
      abilities: [
        {
          id: 'es-ord',
          type: 'order',
          activeZones: ['hand'],
          optional: false,
          freeIfCondition: { check: 'vanguardCondition', owner: 'opponent', driveMin: 3 },
          conditions: [{ check: 'vanguardCondition', owner: 'self', gradeMax: 3 }],
          costs: [{ do: 'discard', amount: 1 }],
          effects: [
            { do: 'cannotBeHit', target: { kind: 'choose', owner: 'self', zone: 'field', min: 1, max: 1 }, duration: 'battle' },
            { do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'removed' },
          ],
        },
      ],
    });
    const manticore = makeVanilla('manticore', 'Flying Manticore', 3, 13000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      abilities: [
        {
          id: 'fm-2',
          type: 'auto',
          activeZones: ['RC'],
          keywords: ['GB1', 'magia'],
          trigger: { event: 'WHEN_END_OF_BATTLE', onSelfOnly: true },
          optional: true,
          conditions: [
            { check: 'isAttackingUnit' },
            { check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Harri' },
            { check: 'calledFromSoulThisTurn', owner: 'self', max: 0, duringBattlePhaseOnly: true },
          ],
          costs: [{ do: 'counterBlast', amount: 1 }, { do: 'putIntoSoul', zone: 'RC', amount: 1, selfOnly: true }],
          effects: [{ do: 'superiorCall', fromZone: 'soul', owner: 'self', amount: 1, upTo: true, magiaReturnToSoul: true, filter: { differentNameFromSelf: true }, orientation: 'stand' }],
        },
      ],
    });
    const timeless = makeVanilla('timeless', 'Timeless Pierce Dragon', 3, 13000, {
      abilities: [
        {
          id: 'tp-1',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_PLACED', fromZone: 'soul', toZone: 'rearGuardCircle', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [
            { do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 10000, duration: 'turn' },
            { do: 'grantRestriction', target: { kind: 'ref', ref: 'self' }, restriction: 'cannotCallSentinelToGC', duration: 'turn' },
          ],
        },
      ],
    });
    const tizkar = makeVanilla('tizkar', 'Steam Gunner, Tizkar', 2, 10000, {
      shield: 5000,
      abilities: [
        {
          id: 'tz-rd',
          type: 'auto',
          activeZones: ['drop', 'hand'],
          trigger: { event: 'CARD_MOVED', fromZone: 'hand', toZone: 'drop', controller: 'self', isRideDeckDiscard: true, onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [{ do: 'either', options: [{ do: 'counterBlast', amount: 1 }, { do: 'energyBlast', amount: 3 }] }],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    });
    const applause = makeVanilla('applause', 'Showered Applause Dragon', 3, 13000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      abilities: [
        {
          id: 'sad-3',
          type: 'cont',
          activeZones: ['RC'],
          optional: false,
          conditions: [{ check: 'isOwnTurn' }, { check: 'calledFromSoulThisTurn', owner: 'self', min: 1 }],
          costs: [],
          effects: [
            {
              do: 'conditional',
              condition: { check: 'vanguardCondition', owner: 'opponent', gradeMin: 3 },
              thenEffects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 10000, duration: 'turn' }],
              elseEffects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn' }],
            },
          ],
        },
      ],
    });
    const reg: FrozenRegistry = {
      ...baseReg,
      'harri-g3': harriG3,
      'harri-crest': harriCrest,
      'dragon-harri': dragonHarri,
      fairfield,
      sparkling,
      'walk-dark': walkDark,
      'elem-sanc': elemSanc,
      manticore,
      timeless,
      tizkar,
      applause,
    };

    let s = setupMatch({
      matchId: 'm-harri-suite',
      format: 'standard',
      seed: 21,
      interactivePrompts: false,
      registry: reg,
      players: {
        p0: {
          name: 'Harri',
          mainDeckIds: makeSimpleDeck(['harri-g3', 'sparkling', 'walk-dark', 'manticore', 'timeless', 'tizkar', 'applause']),
          rideDeckIds: ['g0', 'g1', 'g2', 'harri-g3'],
          gDeckIds: ['dragon-harri', 'fairfield', 'fairfield'],
          crestIds: ['harri-crest'],
        },
        p1: {
          name: 'Opp',
          mainDeckIds: makeSimpleDeck(['elem-sanc', 'g1', 'g2', 'g3-persona']),
          rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona'],
          gDeckIds: ['fairfield'],
        },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }
    const p0 = 'p0' as const;
    const p1 = 'p1' as const;
    s.turnPlayer = p0;
    // Grant Harri Crest to p0 manually for test setup
    const tmpl = Object.values(s.cards)[0]!;
    s.cards['hc-1'] = {
      ...tmpl, uid: 'hc-1', defId: 'harri-crest', owner: p0, controller: p0, zone: 'crest', circleId: null,
      facing: 'faceUp', orientation: 'stand', isLocked: false, isDeleted: false, isHeart: false, isOriginalDress: false,
      isDominated: false, dominatingPlayer: null, placedByAbilityOf: null, originatedInRideDeck: false,
      guardOriginZone: null, guardOriginCircleId: null, specialStates: [],
    };
    s.players[p0].zoneOrder.crest.push('hc-1');
    s.tokensCreatedCount += 1;

    // 1. Harri Crest sets G3 Harri base power 11k -> 13k & blocks riding non-Harri G3!
    const harriUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'harri-g3' && c.zone !== 'vanguardCircle')!.uid;
    moveCard(s, s.players[p0].circles['VC']!.unitUids[0]!, 'soul', p0, 'prep');
    moveCard(s, harriUid, 'vanguardCircle', p0, 'prep', { toCircleId: 'VC' });
    expect(getComputedCardInfo(s, harriUid).power).toBe(13000);
    const nonHarriG3 = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g3-persona') ?? null;
    if (nonHarriG3) {
      moveCard(s, nonHarriG3.uid, 'hand', p0, 'prep');
      s.phase = 'ride';
      expect(getLegalActions(s, p0).some((a) => a.type === 'RIDE' && a.cardUid === nonHarriG3.uid)).toBe(false);
    }

    // 2. Tizkar triggers on isRideDeckDiscard with either cost (EB3 -> draw 1)!
    const tizkarUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'tizkar')!.uid;
    const g2Ride = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g2' && c.originatedInRideDeck)!;
    const g1Vg = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'g1' && c.zone === 'deck')!;
    moveCard(s, harriUid, 'soul', p0, 'prep');
    moveCard(s, g1Vg.uid, 'vanguardCircle', p0, 'prep', { toCircleId: 'VC' });
    moveCard(s, g2Ride.uid, 'rideDeck', p0, 'prep', { facing: 'faceDown' });
    moveCard(s, tizkarUid, 'hand', p0, 'prep');
    s.players[p0].energyLimit = 10;
    s.players[p0].energy = 3;
    s.phase = 'ride';
    s.players[p0].normalRodeThisTurn = false;
    const handBeforeTz = s.players[p0].zoneOrder.hand.length;
    s = applyAction(s, { type: 'RIDE', player: p0, cardUid: g2Ride.uid, fromZone: 'rideDeck', discardUid: tizkarUid }).state;
    // Discard -1, Tizkar draws +1 -> net 0! Energy 3 -> 0!
    expect(s.players[p0].energy).toBe(0);
    expect(s.players[p0].zoneOrder.hand.length).toBe(handBeforeTz);

    // 3. Stride with Dragon Masquerade requires G3 Harri discard; Sparkling Stride discount reduces Harri CB1 -> CB0!
    moveCard(s, g2Ride.uid, 'soul', p0, 'prep');
    moveCard(s, harriUid, 'vanguardCircle', p0, 'prep', { toCircleId: 'VC' });
    const dmhUid = s.players[p0].zoneOrder.gZone.find((u) => s.cards[u]!.defId === 'dragon-harri')!;
    const ffUid = s.players[p0].zoneOrder.gZone.find((u) => s.cards[u]!.defId === 'fairfield')!;
    const spUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'sparkling')!.uid;
    moveCard(s, spUid, 'hand', p0, 'prep');
    s.phase = 'stride';
    for (const dUid of [...s.players[p0].zoneOrder.damage]) {
      moveCard(s, dUid, 'deck', p0, 'prep');
    }
    // Dragon Masquerade CANNOT discard non-Harri Sparkling!
    expect(getLegalActions(s, p0).some((a) => a.type === 'STRIDE' && a.gCardUid === dmhUid && a.discardUids.includes(spUid))).toBe(false);
    // Fairfield CAN discard Sparkling -> reduces next CB cost by 1 so Harri Stride skill fires with 0 face-up damage!
    const ffStride = getLegalActions(s, p0).find((a) => a.type === 'STRIDE' && a.gCardUid === ffUid && a.discardUids.includes(spUid))!;
    expect(ffStride).toBeDefined();
    s = applyAction(s, ffStride).state;
    expect(s.players[p0].zoneOrder.drop).toContain(spUid);
    // BOTH Sparkling Megatrick (CB discount) and Harri (Stride AUTO) stack in Standby!
    // Pick Sparkling Megatrick FIRST -> reduces CB1 to CB0 -> resolve Harri with 0 damage!
    while (s.pendingDecision) {
      if (s.pendingDecision.kind === 'chooseStandbyAuto') {
        const spOpt = s.pendingDecision.options.find((o) => o.cardUid === spUid) ?? s.pendingDecision.options[0]!;
        s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision.id, selectedOptionIds: [spOpt.id] }).state;
      } else if (s.pendingDecision.kind === 'confirmOptionalAbility') {
        s = applyAction(s, { type: 'RESOLVE_DECISION', player: p0, decisionId: s.pendingDecision.id, selectedOptionIds: ['yes'] }).state;
      } else {
        throw new Error('Unexpected pendingDecision: ' + s.pendingDecision.kind);
      }
    }
    expect(s.players[p0].zoneOrder.damage.length).toBe(0);
    // Sparkling Megatrick is now playable from DROP -> binds self!
    s.phase = 'main';
    expect(getLegalActions(s, p0).some((a) => a.type === 'PLAY_ORDER' && a.cardUid === spUid)).toBe(true);
    s = applyAction(s, { type: 'PLAY_ORDER', player: p0, cardUid: spUid }).state;
    expect(s.cards[spUid]!.zone).toBe('bind');

    // 4. Fairfield ACT flips same-name G face up, calls up to SB count with magiaToSoul; Showered Applause checks calledFromSoulThisTurn + opp VG grade!
    const appUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'applause')!.uid;
    moveCard(s, appUid, 'rearGuardCircle', p0, 'prep', { toCircleId: 'RC_RF' });
    s.players[p0].calledFromSoulThisTurn = 0;
    const p1VgG1 = s.players[p1].circles['VC']!.unitUids[0]!;
    s = applyAction(s, { type: 'ACTIVATE_ABILITY', player: p0, cardUid: ffUid, abilityId: 'ff-act' }).state;
    expect(s.players[p0].calledFromSoulThisTurn).toBeGreaterThanOrEqual(1);
    // Harri Crest gives front row +5000 per face-up card IN G ZONE (1 flipped copy in gZone = +5000; G-unit on VC is not in G zone per CR 4.14); opp VG G0 -> Applause +5000!
    expect(getComputedCardInfo(s, appUid).power).toBe(13000 + 5000 + 5000);
    // Raise opp VG to G3 -> Applause conditional [CONT] switches to +10000 instead of +5000!
    const p1G3 = Object.values(s.cards).find((c) => c.owner === p1 && c.defId === 'g3-persona')!;
    moveCard(s, p1VgG1, 'soul', p1, 'prep');
    moveCard(s, p1G3.uid, 'vanguardCircle', p1, 'prep', { toCircleId: 'VC' });
    expect(getComputedCardInfo(s, appUid).power).toBe(13000 + 5000 + 10000);

    // 5. Timeless Pierce Dragon called from soul prevents Elementaria Sanctitude on GC; Walk the Dark! played from soul goes to deckBottom!
    const tpUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'timeless')!.uid;
    moveCard(s, tpUid, 'rearGuardCircle', p0, 'prep', { toCircleId: 'RC_LF' });
    s.modifiers.push({
      id: 'mod-tp-test', sourceCardUid: tpUid, sourceCardName: 'Timeless Pierce Dragon', sourceAbilityId: 'tp-1',
      kind: 'restriction', textValue: 'cannotCallSentinelToGC', duration: 'turn', timestamp: 999, appliesToAllInCircle: false,
    });
    const esUid = Object.values(s.cards).find((c) => c.owner === p1 && c.defId === 'elem-sanc')!.uid;
    moveCard(s, esUid, 'hand', p1, 'prep');
    s.turnNumber = 2;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: p0, attackerUid: tpUid, targetUid: p1G3.uid }).state;
    expect(getLegalActions(s, p1).some((a) => a.type === 'BLITZ_ORDER' && a.cardUid === esUid)).toBe(false);

    // Remove restriction and attack with Triple Drive Fairfield -> Elementaria Sanctitude IS playable free (0 discard) and moves to 'removed'!
    s.modifiers = s.modifiers.filter((m) => m.id !== 'mod-tp-test');
    s.battleStep = 'guard';
    s.battle.attackingUnitUid = ffUid;
    s.battle.attackedUnitUids = [p1G3.uid];
    const p1HandBefore = s.players[p1].zoneOrder.hand.length;
    expect(getLegalActions(s, p1).some((a) => a.type === 'BLITZ_ORDER' && a.cardUid === esUid)).toBe(true);
    s = applyAction(s, { type: 'BLITZ_ORDER', player: p1, cardUid: esUid }).state;
    expect(s.cards[esUid]!.zone).toBe('removed');
    expect(s.players[p1].zoneOrder.hand.length).toBe(p1HandBefore - 1); // only ES played, 0 discarded!

    // Walk the Dark! playable from p1's soul with EB3 -> returns to bottom of p1's deck!
    const wtdUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'walk-dark')!.uid;
    moveCard(s, wtdUid, 'soul', p0, 'prep');
    s.players[p0].ordersPlayedThisTurn = 0;
    s.players[p0].energy = 3;
    s.turnPlayer = p1;
    s.battle.attackingUnitUid = p1G3.uid;
    s.battle.attackedUnitUids = [ffUid];
    s.battleStep = 'guard';
    expect(getLegalActions(s, p0).some((a) => a.type === 'BLITZ_ORDER' && a.cardUid === wtdUid)).toBe(true);
    s = applyAction(s, { type: 'BLITZ_ORDER', player: p0, cardUid: wtdUid }).state;
    expect(s.players[p0].zoneOrder.deck[s.players[p0].zoneOrder.deck.length - 1]).toBe(wtdUid);

    // 6. Flying Manticore WHEN_END_OF_BATTLE puts self into soul and calls another unit; End Phase returns 2+ magiaToSoul units BEFORE Harri Crest draws 1!
    s.turnPlayer = p0;
    s.battle.attackingUnitUid = null;
    s.battle.attackedUnitUids = [];
    const mantUid = Object.values(s.cards).find((c) => c.owner === p0 && c.defId === 'manticore')!.uid;
    moveCard(s, mantUid, 'rearGuardCircle', p0, 'prep', { toCircleId: 'RC_LF' });
    s.cards[mantUid]!.orientation = 'stand';
    s.players[p0].calledFromSoulDuringBattlePhase = 0;
    const dmgUp = s.players[p0].zoneOrder.deck[0]!;
    moveCard(s, dmgUp, 'damage', p0, 'prep', { facing: 'faceUp' });
    s.battleStep = 'attack';
    const mAtk = applyAction(s, { type: 'DECLARE_ATTACK', player: p0, attackerUid: mantUid, targetUid: p1G3.uid });
    expect(mAtk.error).toBeUndefined();
    s = mAtk.state;
    const mPass = applyAction(s, { type: 'PASS_STEP', player: p1 });
    expect(mPass.error).toBeUndefined();
    s = mPass.state;
    if (s.pendingDecision?.kind === 'confirmOptionalAbility') {
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: ['yes'],
      }).state;
    }
    expect(s.cards[mantUid]!.zone).toBe('soul');

    // Mark 2 RGs with magiaToSoul and end turn -> End Phase returns both BEFORE Harri Crest (GB2) triggers draw 1!
    const m1 = Object.values(s.cards).find((c) => c.owner === p0 && c.zone === 'deck' && c.defId === 'g1')!.uid;
    const m2 = Object.values(s.cards).find((c) => c.owner === p0 && c.zone === 'deck' && c.defId === 'g2')!.uid;
    moveCard(s, m1, 'rearGuardCircle', p0, 'prep', { toCircleId: 'RC_LB' });
    moveCard(s, m2, 'rearGuardCircle', p0, 'prep', { toCircleId: 'RC_RB' });
    s.cards[m1]!.specialStates.push('magiaToSoul');
    s.cards[m2]!.specialStates.push('magiaToSoul');
    const p0HandBeforeEnd = s.players[p0].zoneOrder.hand.length;
    s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: p0, shouldAttack: false }).state;
    if (s.pendingDecision?.kind === 'confirmOptionalAbility') {
      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: s.pendingDecision.player,
        decisionId: s.pendingDecision.id,
        selectedOptionIds: ['yes'],
      }).state;
    }
    expect(s.cards[m1]!.zone).toBe('soul');
    expect(s.cards[m2]!.zone).toBe('soul');
    expect(s.players[p0].zoneOrder.hand.length).toBe(p0HandBeforeEnd + 1);
    assertInvariants(s);
  });

  it('supports Happiness Collector, Betty (Harri Crest ride-line), Jacqueline (split lookTopDeck 7→2→hand+soul), and Primordial Heartblaze (drop play, persona lock, Stride replacement)', () => {
    const baseReg = buildTestRegistry();
    const hapCol = makeVanilla('hap-col', 'Happiness Collector', 0, 6000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      abilities: [
        {
          id: 'hap-col-1',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_RODE_UPON' },
          optional: false,
          conditions: [{ check: 'isGoingSecond' }],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    });
    const betty = makeVanilla('betty', 'Moonlight Melody Tamer, Betty', 1, 8000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      abilities: [
        {
          id: 'betty-1',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_PLACED', toZone: 'vanguardCircle', onSelfOnly: true },
          optional: false,
          conditions: [{ check: 'rodeFromName', nameContains: 'Happiness Collector' }],
          costs: [],
          effects: [
            { do: 'draw', player: 'self', amount: 1 },
            { do: 'getCrest', player: 'self', crestName: 'Masked Magician, Harri' },
          ],
        },
      ],
    });
    const jacq = makeVanilla('jacq', 'Card Dealer, Jacqueline', 2, 10000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      abilities: [
        {
          id: 'jacq-1',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_RODE_UPON' },
          optional: true,
          conditions: [{ check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Harri' }],
          costs: [{ do: 'soulBlast', amount: 1 }],
          effects: [
            {
              do: 'lookTopDeck',
              amount: 7,
              pickUpTo: 2,
              toZone: 'hand',
              splitPickedToZone: 'soul',
              restToZone: 'shuffle',
              filter: { mainType: 'unit', subType: 'normal', isSentinel: false },
            },
          ],
        },
        {
          id: 'jacq-2',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_PLACED', fromZone: 'soul', toZone: 'rearGuardCircle', onSelfOnly: true },
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn' }],
        },
      ],
    });
    const harriG3 = makeVanilla('harri-g3', 'Masked Magician, Harri', 3, 11000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      specialIcon: null,
      abilities: [],
    });
    const harriCrest = makeVanilla('harri-crest', 'Masked Magician, Harri', 0, 0, {
      mainType: 'crest',
      shield: null,
      critical: 0,
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      enablesStrideInStandard: true,
      abilities: [],
    });
    const fairfield = makeVanilla('fairfield', 'Parallel Megatrick, Fairfield', 4, 15000, {
      subType: 'G',
      skillIcon: 'tripleDrive',
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      strideSkill: { timing: 'strideStep', minGradeSum: 3, isUltimateStride: false },
      abilities: [],
    });
    const dragonHarri = makeVanilla('dragon-harri', 'Dragon Masquerade, Harri', 4, 15000, {
      subType: 'G',
      skillIcon: 'tripleDrive',
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      strideSkill: {
        timing: 'strideStep',
        minGradeSum: 3,
        isUltimateStride: false,
        requiredDiscardFilter: { gradeExact: 3, nameContains: 'Harri' },
        requiredDiscardCount: 1,
      },
      abilities: [],
    });
    const clanPersona = makeVanilla('clan-pr', 'Clan Monarch', 3, 13000, {
      clans: ['Pale Moon'],
      clan: 'Pale Moon',
      specialIcon: 'personaRide',
      abilities: [],
    });
    const heartblaze = makeVanilla('heartblaze', 'Primordial Heartblaze', 3, 0, {
      mainType: 'order',
      subType: 'normal',
      shield: null,
      isRegalisPiece: true,
      abilities: [
        {
          id: 'ph-1',
          type: 'order',
          activeZones: ['hand', 'drop'],
          optional: false,
          conditions: [{ check: 'vanguardCondition', owner: 'self', hasClanIcon: true }],
          costs: [],
          effects: [
            {
              do: 'conditional',
              condition: {
                check: 'allOf',
                conditions: [
                  { check: 'vanguardCondition', owner: 'self', hasPersonaRideIcon: true },
                  { check: 'didNotRideThisTurn', owner: 'self' },
                ],
              },
              thenEffects: [
                { do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'removed' },
                { do: 'activatePersonaRide', player: 'self' },
                { do: 'restrictRideAndPersonaRide', player: 'self' },
              ],
            },
          ],
        },
        {
          id: 'ph-2',
          type: 'cont',
          activeZones: ['hand', 'drop'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'replaceStrideCost', counterChargeUpTo: 1 }],
        },
      ],
    });
    const reg: FrozenRegistry = {
      ...baseReg,
      'hap-col': hapCol,
      betty,
      jacq,
      'harri-g3': harriG3,
      'harri-crest': harriCrest,
      fairfield,
      'dragon-harri': dragonHarri,
      'clan-pr': clanPersona,
      heartblaze,
    };
    let s = setupMatch({
      matchId: 'm-harri-rideline-heartblaze',
      format: 'standard',
      seed: 2, // 2 % 2 === 0 -> p0 goes first, p1 goes second!
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: { name: 'First', mainDeckIds: makeSimpleDeck(['g1', 'g2']), rideDeckIds: ['g0', 'g1', 'g2', 'g3-persona'] },
        p1: {
          name: 'Second',
          mainDeckIds: makeSimpleDeck(['heartblaze', 'heartblaze', 'clan-pr', 'g1', 'g2']),
          rideDeckIds: ['hap-col', 'betty', 'jacq', 'harri-g3'],
          gDeckIds: ['fairfield', 'dragon-harri'],
          crestIds: ['harri-crest'],
        },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }
    const p1 = 'p1' as const;
    expect(s.goingFirstPlayer).toBe('p0');

    // 1. Ride Betty onto Happiness Collector (going second!) -> BOTH Happiness Collector (VC scope, now in soul!) and Betty fire!
    s.pendingDecision = null;
    s.turnPlayer = p1;
    s.phase = 'ride';
    s.players[p1].normalRodeThisTurn = false;
    const bettyUid = s.players[p1].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === 'betty')!;
    const handBeforeRide = s.players[p1].zoneOrder.hand.length;
    const bettyRideRes = applyAction(s, { type: 'RIDE', player: p1, cardUid: bettyUid, fromZone: 'rideDeck', discardUid: s.players[p1].zoneOrder.hand[0]! });
    expect(bettyRideRes.error).toBeUndefined();
    s = bettyRideRes.state;
    // Drain stacked standby autos + clickDeck prompts for both draws!
    let guardSteps = 0;
    while (s.pendingDecision && guardSteps++ < 15) {
      const dec = s.pendingDecision;
      const pick = dec.kind === 'clickDeck' ? ['click_deck'] : [dec.options[0]!.id];
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: dec.player, decisionId: dec.id, selectedOptionIds: pick }).state;
    }
    // Discarded 1, drew 2 (Happiness Collector + Betty) = net +1! AND gained Harri Crest!
    expect(s.players[p1].zoneOrder.hand.length).toBe(handBeforeRide + 1);
    expect(s.players[p1].zoneOrder.crest.some((u) => s.registry[s.cards[u]!.defId]?.name === 'Masked Magician, Harri')).toBe(true);

    // 2. Ride Harri G3 onto Jacqueline -> SB1 -> lookTopDeck 7 -> pick 2 -> chooseLookSplitPick (1 to hand, 1 to soul)!
    const jacqUid = s.players[p1].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === 'jacq')!;
    const harriUid = s.players[p1].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === 'harri-g3')!;
    moveCard(s, s.players[p1].circles['VC']!.unitUids[0]!, 'soul', p1, 'prep');
    moveCard(s, jacqUid, 'vanguardCircle', p1, 'prep', { toCircleId: 'VC' });
    s.phase = 'ride';
    s.players[p1].normalRodeThisTurn = false;
    s = applyAction(s, { type: 'RIDE', player: p1, cardUid: harriUid, fromZone: 'rideDeck', discardUid: s.players[p1].zoneOrder.hand[0]! }).state;
    // Confirm Jacqueline optional WHEN_RODE_UPON
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    expect(s.pendingDecision?.sourceCardUid).toBe(jacqUid);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p1, decisionId: s.pendingDecision!.id, selectedOptionIds: ['yes'] }).state;
    // Pay Soul-Blast 1
    expect(s.pendingDecision?.kind).toBe('chooseSoulBlast');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p1, decisionId: s.pendingDecision!.id, selectedOptionIds: [s.pendingDecision!.options[0]!.id] }).state;
    // Click deck for lookTopDeck 7
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p1, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.pendingDecision?.kind).toBe('lookTopDeck');
    const twoNormalUids = s.pendingDecision!.options.slice(0, 2).map((o) => o.id);
    expect(twoNormalUids.length).toBe(2);
    const handBeforeSplit = s.players[p1].zoneOrder.hand.length;
    const soulBeforeSplit = s.players[p1].zoneOrder.soul.length;
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p1, decisionId: s.pendingDecision!.id, selectedOptionIds: twoNormalUids }).state;
    expect(s.pendingDecision?.kind).toBe('chooseLookSplitPick');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p1, decisionId: s.pendingDecision!.id, selectedOptionIds: [twoNormalUids[0]!] }).state;
    expect(s.cards[twoNormalUids[0]!]!.zone).toBe('hand');
    expect(s.cards[twoNormalUids[1]!]!.zone).toBe('soul');
    expect(s.players[p1].zoneOrder.hand.length).toBe(handBeforeSplit + 1);
    expect(s.players[p1].zoneOrder.soul.length).toBe(soulBeforeSplit + 1);

    // 3. Primordial Heartblaze Stride replacement from DROP (allowed for Fairfield, blocked for Dragon Masquerade Harri!)
    const phCards = Object.values(s.cards).filter((c) => c.owner === p1 && c.defId === 'heartblaze');
    moveCard(s, phCards[0]!.uid, 'drop', p1, 'prep');
    const fdDmg = s.players[p1].zoneOrder.deck[0]!;
    moveCard(s, fdDmg, 'damage', p1, 'prep', { facing: 'faceDown' });
    const ffUid = s.players[p1].zoneOrder.gZone.find((u) => s.cards[u]!.defId === 'fairfield')!;
    const dmhUid = s.players[p1].zoneOrder.gZone.find((u) => s.cards[u]!.defId === 'dragon-harri')!;
    s.phase = 'stride';
    s.pendingDecision = null;
    expect(getLegalActions(s, p1).some((a) => a.type === 'STRIDE' && a.gCardUid === dmhUid && a.replaceWithCardUid === phCards[0]!.uid)).toBe(false);
    const repStride = getLegalActions(s, p1).find((a) => a.type === 'STRIDE' && a.gCardUid === ffUid && a.replaceWithCardUid === phCards[0]!.uid)!;
    expect(repStride).toBeDefined();
    s = applyAction(s, repStride).state;
    expect(s.cards[phCards[0]!.uid]!.zone).toBe('removed');
    expect(s.pendingDecision?.kind).toBe('chooseCounterCharge');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: p1, decisionId: s.pendingDecision!.id, selectedOptionIds: [fdDmg] }).state;
    expect(s.cards[fdDmg]!.facing).toBe('faceUp');

    // 4. Primordial Heartblaze played as Normal Order from DROP on a clan-icon Persona Ride VG without riding -> removes self, activates Persona Ride, and locks Ride!
    const clanPr = Object.values(s.cards).find((c) => c.owner === p1 && c.defId === 'clan-pr')!;
    moveCard(s, ffUid, 'gZone', p1, 'prep', { facing: 'faceDown', isStrideOrHeartTransition: true });
    moveCard(s, s.players[p1].circles['VC']!.unitUids[0]!, 'soul', p1, 'prep');
    moveCard(s, clanPr.uid, 'vanguardCircle', p1, 'prep', { toCircleId: 'VC' });
    moveCard(s, phCards[1]!.uid, 'drop', p1, 'prep');
    s.players[p1].normalRodeThisTurn = false;
    s.players[p1].ordersPlayedThisTurn = 0;
    s.players[p1].regalisResolvedThisGame = 0;
    s.phase = 'main';
    s.pendingDecision = null;
    expect(getLegalActions(s, p1).some((a) => a.type === 'PLAY_ORDER' && a.cardUid === phCards[1]!.uid)).toBe(true);
    s = applyAction(s, { type: 'PLAY_ORDER', player: p1, cardUid: phCards[1]!.uid }).state;
    expect(s.cards[phCards[1]!.uid]!.zone).toBe('removed');
    expect(s.players[p1].personaRodeThisTurn).toBe(true);
    expect(s.players[p1].cannotRideThisTurn).toBe(true);
    expect(s.players[p1].cannotPersonaRideThisTurn).toBe(true);
    expect(getComputedCardInfo(s, clanPr.uid).power).toBe(23000);
    // Riding is blocked for the rest of the turn!
    s.phase = 'ride';
    expect(getLegalActions(s, p1).some((a) => a.type === 'RIDE')).toBe(false);
    assertInvariants(s);
  });

  it('filters isGoingSecond triggers, splits Philya boost/end-of-battle timing & text, and enforces CR 10.1.1 Normal Stride', () => {
    const hapCol = makeVanilla('hc', 'Happiness Collector', 0, 6000, {
      clans: [],
      nations: ['Dark States'],
      shield: 5000,
      skillIcon: 'boost',
      verbatimText: 'AUTO: When this unit is rode upon, if you went second, draw a card.',
      abilities: [
        {
          id: 'hap-col-1',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_RODE_UPON', onSelfOnly: true },
          optional: false,
          conditions: [{ check: 'isGoingSecond' }],
          costs: [],
          effects: [{ do: 'draw', player: 'self', amount: 1 }],
        },
      ],
    });
    const betty = makeVanilla('betty', 'Moonlight Melody Tamer, Betty', 1, 8000, {
      clans: [],
      nations: ['Dark States'],
      shield: 5000,
      skillIcon: 'boost',
      verbatimText: '[AUTO]:When this unit is placed by riding from "Happiness Collector", draw a card, and you get a "Masked Magician, Harri" crest.',
      abilities: [
        {
          id: 'betty-1',
          type: 'auto',
          activeZones: ['VC'],
          trigger: { event: 'WHEN_PLACED', toZone: 'vanguardCircle', onSelfOnly: true },
          optional: false,
          conditions: [{ check: 'rodeFromName', nameContains: 'Happiness Collector' }],
          costs: [],
          effects: [
            { do: 'draw', player: 'self', amount: 1 },
            { do: 'getCrest', player: 'self', crestName: 'Masked Magician, Harri' },
          ],
        },
      ],
    });
    const g2 = makeVanilla('ds-g2', 'Harri G2', 2, 10000, { clans: [], nations: ['Dark States'], shield: 5000, skillIcon: 'intercept' });
    const g3 = makeVanilla('ds-g3', 'Masked Magician, Harri', 3, 13000, { clans: [], nations: ['Dark States'], shield: null, skillIcon: 'twinDrive', specialIcon: 'personaRide' });
    const harriCrest: CardDefinition = {
      ...makeVanilla('harri-crest', 'Masked Magician, Harri', 0, 0, { clans: [], nations: [], shield: null, skillIcon: null }),
      mainType: 'crest',
      enablesStrideInStandard: true,
      verbatimText: 'You can perform Stride during your turn.',
      abilities: [],
    };
    const g4 = makeVanilla('ds-g4', 'Dragon Masquerade, Harri', 4, 15000, {
      clans: [],
      nations: ['Dark States'],
      shield: null,
      subType: 'G',
      skillIcon: 'tripleDrive',
      strideSkill: { timing: 'strideStep', minGradeSum: 3, isUltimateStride: false },
    });
    const philya = makeVanilla('philya', 'Opener of Heart, Philya', 1, 8000, {
      clans: [],
      nations: ['Dark States'],
      shield: 5000,
      skillIcon: 'boost',
      verbatimText: '[AUTO](RC):When this unit boosts, if your opponent has one or less rear-guards, or you played an order this turn, this unit gets Power+5000 until end of that battle, and at the end of that battle, [put this unit into soul], and draw a card.',
      abilities: [
        {
          id: 'ab-1',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_BOOSTS', onSelfOnly: true },
          optional: false,
          conditions: [
            {
              check: 'anyOf',
              conditions: [
                { check: 'countInZone', owner: 'opponent', zone: 'RC', max: 1 },
                { check: 'playedOrderThisTurn', owner: 'self', min: 1 },
              ],
            },
          ],
          costs: [],
          effects: [
            { do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'battle' },
            { do: 'setSpecialState', target: { kind: 'ref', ref: 'self' }, stateName: 'endBattleSoulDraw' },
          ],
        },
        {
          id: 'ab-2',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_END_OF_BATTLE', onSelfOnly: true },
          optional: false,
          conditions: [{ check: 'inSpecialState', stateName: 'endBattleSoulDraw' }],
          costs: [],
          effects: [
            { do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'soul' },
            { do: 'draw', player: 'self', amount: 1 },
          ],
        },
      ],
    });
    const filler = makeVanilla('ds-f', 'Filler Unit', 1, 8000, { clans: [], nations: ['Dark States'], shield: 5000, skillIcon: 'boost' });
    const registry: FrozenRegistry = {
      [hapCol.id]: hapCol,
      [betty.id]: betty,
      [g2.id]: g2,
      [g3.id]: g3,
      [harriCrest.id]: harriCrest,
      [g4.id]: g4,
      [philya.id]: philya,
      [filler.id]: filler,
    };
    const deck = [...Array(4).fill(g3.id), ...Array(4).fill(philya.id), ...Array(42).fill(filler.id)];

    let s = setupMatch({
      matchId: 'reg-going-second-philya-stride',
      format: 'standard',
      seed: 2,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'P0', mainDeckIds: deck, rideDeckIds: [hapCol.id, betty.id, g2.id, g3.id], gDeckIds: [g4.id] },
        p1: { name: 'P1', mainDeckIds: deck, rideDeckIds: [hapCol.id, betty.id, g2.id, g3.id], gDeckIds: [g4.id] },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }
    const first = s.goingFirstPlayer;
    const second: 'p0' | 'p1' = first === 'p0' ? 'p1' : 'p0';
    // Normal draw for first player
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: first, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;

    // 1. Going-first player rides Betty over Happiness Collector -> NO Happiness Collector prompt or skip or extra draw!
    const firstHandBefore = s.players[first].zoneOrder.hand.length;
    const firstBetty = s.players[first].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === betty.id)!;
    const firstEventsBefore = s.events.length;
    s = applyAction(s, { type: 'RIDE', player: first, cardUid: firstBetty, fromZone: 'rideDeck', discardUid: s.players[first].zoneOrder.hand[0]! }).state;
    // Only Betty triggers (goes straight to Betty's clickDeck draw — no chooseStandbyAuto with Happiness Collector!)
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    expect(s.pendingDecision?.sourceCardName).toBe('Moonlight Melody Tamer, Betty');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: first, decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.pendingDecision).toBeNull();
    expect(s.players[first].zoneOrder.hand.length).toBe(firstHandBefore); // -1 discard + 1 Betty draw + 0 Happiness Collector
    expect(s.events.slice(firstEventsBefore).some((e) => e.type === 'ABILITY_SKIPPED' && e.summary.includes('Happiness Collector'))).toBe(false);
    expect(s.players[first].zoneOrder.crest.some((u) => s.cards[u]!.defId === harriCrest.id)).toBe(true);

    // Human-readable describeConditionFailure messages for both conditions
    const firstVgCard = s.cards[s.players[first].circles['VC']!.unitUids[0]!]!;
    expect(describeConditionFailure(s, firstVgCard, { check: 'isGoingSecond' })).toBe('Only active if you went second');
    expect(describeConditionFailure(s, firstVgCard, { check: 'inSpecialState', stateName: 'endBattleSoulDraw' })).toContain('endBattleSoulDraw');

    // 2. Going-second player rides Betty over Happiness Collector -> BOTH trigger and draw 1 each (net +1)!
    s.turnPlayer = second;
    s.phase = 'ride';
    s.players[second].normalRodeThisTurn = false;
    const secHandBefore = s.players[second].zoneOrder.hand.length;
    const secBetty = s.players[second].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === betty.id)!;
    s = applyAction(s, { type: 'RIDE', player: second, cardUid: secBetty, fromZone: 'rideDeck', discardUid: s.players[second].zoneOrder.hand[0]! }).state;
    expect(s.pendingDecision?.kind).toBe('chooseStandbyAuto');
    expect(s.pendingDecision?.options.length).toBe(2);
    while (s.pendingDecision) {
      const d = s.pendingDecision;
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: d.player, decisionId: d.id, selectedOptionIds: [d.options[0]!.id] }).state;
    }
    expect(s.players[second].zoneOrder.hand.length).toBe(secHandBefore + 1); // -1 discard + 1 Betty + 1 Happiness Collector

    // 3. Normal Stride rule (CR 10.1.1 / 14.12.2.1): Stride crest alone MUST NOT bypass (myG >= 3 && oppG >= 3) || vgAtTurnStartGrade >= 3!
    const firstG3 = s.players[first].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === g3.id)!;
    const firstVgNow = s.players[first].circles['VC']!.unitUids[0]!;
    moveCard(s, firstVgNow, 'soul', first, 'prep');
    moveCard(s, firstG3, 'vanguardCircle', first, 'prep', { toCircleId: 'VC' });
    const g3InHand = Object.values(s.cards).find((c) => c.owner === first && c.defId === g3.id && c.zone === 'deck')!;
    moveCard(s, g3InHand.uid, 'hand', first, 'prep');
    s.turnPlayer = first;
    s.phase = 'ride';
    s.vgAtTurnStartGrade = 2; // started turn on G2, rode G3
    s.players[first].normalRodeThisTurn = true;
    // Opponent is still G1 (< 3) -> MUST skip stride step and go to main!
    s = applyAction(s, { type: 'PASS_STEP', player: first }).state;
    expect(s.phase).toBe('main');
    expect(getLegalActions(s, first).some((a) => a.type === 'STRIDE')).toBe(false);

    // Opponent is G3+ -> passing Ride Step MUST enter stride!
    const secG3 = s.players[second].zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === g3.id)!;
    const secVgNow = s.players[second].circles['VC']!.unitUids[0]!;
    moveCard(s, secVgNow, 'soul', second, 'prep');
    moveCard(s, secG3, 'vanguardCircle', second, 'prep', { toCircleId: 'VC' });
    s.phase = 'ride';
    s.vgAtTurnStartGrade = 2;
    s = applyAction(s, { type: 'PASS_STEP', player: first }).state;
    expect(s.phase).toBe('stride');
    expect(getLegalActions(s, first).some((a) => a.type === 'STRIDE')).toBe(true);

    // Opponent is back to G1, BUT turn player started their turn on G3 -> MUST enter stride!
    moveCard(s, secG3, 'rideDeck', second, 'prep');
    moveCard(s, secVgNow, 'vanguardCircle', second, 'prep', { toCircleId: 'VC' });
    s.phase = 'ride';
    s.vgAtTurnStartGrade = 3;
    s = applyAction(s, { type: 'PASS_STEP', player: first }).state;
    expect(s.phase).toBe('stride');

    // 4. Opener of Heart, Philya: boost grants +5000 BEFORE Guard/Damage, delayed ab-2 runs AFTER Damage, and descriptions are distinct!
    const boostDesc = describeSpecificAbility(philya, philya.abilities[0]!);
    const eobDesc = describeSpecificAbility(philya, philya.abilities[1]!);
    expect(boostDesc.badge).toBe('[AUTO](RC)[Boost]');
    expect(eobDesc.badge).toBe('[AUTO](RC)[End of Battle]');
    expect(eobDesc.text).toContain('after damage check');
    expect(eobDesc.text).not.toContain('Power+5000');

    const philyaCard = Object.values(s.cards).find((c) => c.owner === first && c.defId === philya.id && c.zone === 'deck')!;
    const attacker = Object.values(s.cards).find((c) => c.owner === first && c.defId === filler.id && c.zone === 'deck')!;
    moveCard(s, attacker.uid, 'rearGuardCircle', first, 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, philyaCard.uid, 'rearGuardCircle', first, 'prep', { toCircleId: 'RC_LB' });
    s.turnNumber = 2;
    s.interactivePrompts = false;
    s.phase = 'battle';
    s.battleStep = 'attack';
    // Opponent has 0 rear-guards -> ab-1 applies +5000 IMMEDIATELY upon boosting (before guard/damage)!
    const atkRes1 = applyAction(s, { type: 'DECLARE_ATTACK', player: first, attackerUid: attacker.uid, targetUid: secVgNow, boosterUid: philyaCard.uid });
    expect(atkRes1.error).toBeUndefined();
    s = atkRes1.state;
    expect(s.battleStep).toBe('guard');
    expect(getComputedCardInfo(s, philyaCard.uid).power).toBe(13000);
    expect(s.cards[philyaCard.uid]!.zone).toBe('rearGuardCircle');
    // Pass guard -> damage check runs -> Close Step runs ab-2 (moves Philya to soul & draws 1)!
    const handBeforeEob = s.players[first].zoneOrder.hand.length;
    s = applyAction(s, { type: 'PASS_STEP', player: second }).state;
    expect(s.cards[philyaCard.uid]!.zone).toBe('soul');
    expect(s.players[first].zoneOrder.hand.length).toBe(handBeforeEob + 1);

    // When opponent has 2 rear-guards & 0 orders played, ab-2 MUST NOT queue or emit inSpecialState skip!
    const oppRg1 = Object.values(s.cards).find((c) => c.owner === second && c.defId === filler.id && c.zone === 'deck')!;
    const oppRg2 = Object.values(s.cards).find((c) => c.owner === second && c.defId === filler.id && c.zone === 'deck' && c.uid !== oppRg1.uid)!;
    moveCard(s, oppRg1.uid, 'rearGuardCircle', second, 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, oppRg2.uid, 'rearGuardCircle', second, 'prep', { toCircleId: 'RC_RF' });
    moveCard(s, philyaCard.uid, 'rearGuardCircle', first, 'prep', { toCircleId: 'RC_LB' });
    s.cards[attacker.uid]!.orientation = 'stand';
    s.cards[philyaCard.uid]!.orientation = 'stand';
    s.players[first].ordersPlayedThisTurn = 0;
    s.phase = 'battle';
    s.battleStep = 'attack';
    const eventsBeforeFail = s.events.length;
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: first, attackerUid: attacker.uid, targetUid: secVgNow, boosterUid: philyaCard.uid }).state;
    expect(getComputedCardInfo(s, philyaCard.uid).power).toBe(8000);
    s = applyAction(s, { type: 'PASS_STEP', player: second }).state;
    expect(s.cards[philyaCard.uid]!.zone).toBe('rearGuardCircle');
    expect(s.events.slice(eventsBeforeFail).some((e) => e.type === 'ABILITY_SKIPPED' && e.summary.includes('inSpecialState'))).toBe(false);
    assertInvariants(s);
  });

  it('enforces Mukuro 2nd-stride cost (Stealth Dragon vs Demon Stealth Dragon) and returns Farnchit Magia calls only at End Phase', () => {
    const oboroCrest: CardDefinition = {
      ...makeVanilla('oboro-crest', 'Demon Stealth Dragon, Shiranui "Oboro"', 0, 0, { clans: [], nations: [], shield: null, skillIcon: null }),
      mainType: 'crest',
      enablesStrideInStandard: true,
      verbatimText: 'You can perform Stride.',
      abilities: [],
    };
    const oboroG3 = makeVanilla('oboro-g3', 'Demon Stealth Dragon, Shiranui "Oboro"', 3, 13000, {
      clans: ['Nubatama'],
      nations: ['Dragon Empire'],
      shield: null,
      skillIcon: 'twinDrive',
    });
    const stealthShiranui = makeVanilla('stealth-shi', 'Stealth Dragon, Shiranui', 3, 13000, {
      clans: ['Nubatama'],
      nations: ['Dragon Empire'],
      shield: null,
      skillIcon: 'twinDrive',
    });
    const mukuro = makeVanilla('mukuro', 'Evil-eye Hades Emperor, Shiranui "Mukuro"', 4, 15000, {
      clans: ['Nubatama'],
      nations: ['Dragon Empire'],
      shield: null,
      subType: 'G',
      skillIcon: 'tripleDrive',
      enablesStrideInStandard: true,
      strideSkill: {
        timing: 'strideStep',
        minGradeSum: 3,
        isUltimateStride: false,
        requiredDiscardFilter: { gradeExact: 3, nameContains: 'Demon Stealth Dragon, Shiranui' },
        requiredDiscardCount: 1,
      },
    });
    const maguntenbu = makeVanilla('maguntenbu', 'Enma Stealth Dragon, Maguntenbu', 4, 15000, {
      clans: ['Nubatama'],
      nations: ['Dragon Empire'],
      shield: null,
      subType: 'G',
      skillIcon: 'tripleDrive',
      strideSkill: { timing: 'strideStep', minGradeSum: 3, isUltimateStride: false },
    });
    const harriG3 = makeVanilla('harri-g3', 'Masked Magician, Harri', 3, 13000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: null,
      skillIcon: 'twinDrive',
    });
    const farnchit = makeVanilla('farnchit', 'Spike Wildmaster, Farnchit', 2, 10000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: 5000,
      skillIcon: 'intercept',
      abilities: [
        {
          id: 'ab-3',
          type: 'auto',
          activeZones: ['VC', 'RC'],
          keywords: ['magia'],
          trigger: { event: 'WHEN_END_OF_BATTLE', onSelfOnly: true },
          optional: true,
          conditions: [
            { check: 'isAttackingUnit' },
            { check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Harri' },
            { check: 'calledFromSoulThisTurn', owner: 'self', max: 0, duringBattlePhaseOnly: true },
          ],
          costs: [
            { do: 'energyBlast', amount: 3 },
            { do: 'putIntoSoul', zone: 'RC', selfOnly: true, amount: 1 },
          ],
          effects: [
            {
              do: 'superiorCall',
              fromZone: 'soul',
              owner: 'self',
              amount: 1,
              upTo: true,
              filter: { differentNameFromSelf: true },
              orientation: 'stand',
              magiaReturnToSoul: true,
            },
          ],
        },
      ],
    });
    const ally = makeVanilla('ally-ds', 'Timeless Pierce Dragon', 2, 10000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: 5000,
      skillIcon: 'intercept',
    });
    const filler = makeVanilla('f-nu', 'Filler Unit', 1, 8000, { clans: ['Nubatama'], nations: ['Dragon Empire'], shield: 5000, skillIcon: 'boost' });
    const g0Nu = makeVanilla('g0-nu', 'Starter NU', 0, 6000, { clans: ['Nubatama'], nations: ['Dragon Empire'], shield: 5000, skillIcon: 'boost' });
    const g0Ds = makeVanilla('g0-ds', 'Starter DS', 0, 6000, { clans: ['Pale Moon'], nations: ['Dark States'], shield: 5000, skillIcon: 'boost' });
    const registry: FrozenRegistry = {
      [oboroCrest.id]: oboroCrest,
      [oboroG3.id]: oboroG3,
      [stealthShiranui.id]: stealthShiranui,
      [mukuro.id]: mukuro,
      [maguntenbu.id]: maguntenbu,
      [harriG3.id]: harriG3,
      [farnchit.id]: farnchit,
      [ally.id]: ally,
      [filler.id]: filler,
      [g0Nu.id]: g0Nu,
      [g0Ds.id]: g0Ds,
    };

    const s0 = setupMatch({
      matchId: 'reg-mukuro-farnchit',
      format: 'standard',
      seed: 2,
      interactivePrompts: false,
      registry,
      players: {
        p0: {
          name: 'Shiranui',
          mainDeckIds: [...Array(4).fill(oboroG3.id), ...Array(4).fill(stealthShiranui.id), ...Array(42).fill(filler.id)],
          rideDeckIds: [g0Nu.id, oboroG3.id],
          gDeckIds: [mukuro.id, mukuro.id, maguntenbu.id],
          crestIds: [oboroCrest.id],
        },
        p1: {
          name: 'Harri',
          mainDeckIds: [...Array(4).fill(harriG3.id), ...Array(4).fill(farnchit.id), ...Array(42).fill(ally.id)],
          rideDeckIds: [g0Ds.id, harriG3.id],
          gDeckIds: [],
        },
      },
    });
    let s = s0;
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }
    expect(s.winner).toBeNull();
    // Place G3 VGs on VC for both players
    const p0OboroVg = s.players.p0.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === oboroG3.id)!;
    moveCard(s, s.players.p0.circles['VC']!.unitUids[0]!, 'soul', 'p0', 'prep');
    moveCard(s, p0OboroVg, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC' });
    const p1HarriVg = s.players.p1.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === harriG3.id)!;
    moveCard(s, s.players.p1.circles['VC']!.unitUids[0]!, 'soul', 'p1', 'prep');
    moveCard(s, p1HarriVg, 'vanguardCircle', 'p1', 'prep', { toCircleId: 'VC' });

    // 1. Mukuro 2nd Stride check (1 face-up Mukuro + 1 face-down Mukuro in G Zone)
    const p0G = s.players.p0.zoneOrder.gZone.filter((u) => s.cards[u]!.defId === mukuro.id);
    s.cards[p0G[0]!]!.facing = 'faceUp';
    // Clear hand and put ONLY Stealth Dragon, Shiranui (wrong name!) -> only Maguntenbu legal!
    for (const h of [...s.players.p0.zoneOrder.hand]) moveCard(s, h, 'deck', 'p0', 'prep', { position: 'bottom' });
    const stealthCard = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === stealthShiranui.id)!;
    moveCard(s, stealthCard.uid, 'hand', 'p0', 'prep');
    s.turnPlayer = 'p0';
    s.phase = 'stride';
    s.vgAtTurnStartGrade = 3;
    const stridesWrong = getLegalActions(s, 'p0').filter((a) => a.type === 'STRIDE');
    expect(stridesWrong.length).toBeGreaterThan(0);
    expect(stridesWrong.every((a) => a.type === 'STRIDE' && s.cards[a.gCardUid]!.defId === maguntenbu.id)).toBe(true);

    // Add G3 "Demon Stealth Dragon, Shiranui \"Oboro\"" to hand -> face-down Mukuro IS legal on 2nd stride!
    const oboroHandCard = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === oboroG3.id && c.zone === 'deck')!;
    moveCard(s, oboroHandCard.uid, 'hand', 'p0', 'prep');
    const stridesRight = getLegalActions(s, 'p0').filter((a) => a.type === 'STRIDE');
    expect(stridesRight.some((a) => a.type === 'STRIDE' && a.gCardUid === p0G[1] && a.discardUids[0] === oboroHandCard.uid)).toBe(true);

    // 2. Farnchit Magia: Farnchit goes to soul as COST at end of her battle, while the CALLED unit stays on RC
    // through ALL remaining battles and ONLY moves to soul in End Phase (magia_end_phase_return)!
    s.turnPlayer = 'p1';
    s.turnNumber = 4;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.players.p1.energy = 6;
    s.players.p1.energyLimit = 10;
    s.players.p1.calledFromSoulDuringBattlePhase = 0;
    const farnCard = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === farnchit.id)!;
    const allyToCall = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === ally.id && c.zone === 'deck')!;
    const secondAttacker = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === ally.id && c.zone === 'deck' && c.uid !== allyToCall.uid)!;
    for (const oldSoul of [...s.players.p1.zoneOrder.soul]) moveCard(s, oldSoul, 'deck', 'p1', 'prep', { position: 'bottom' });
    moveCard(s, farnCard.uid, 'rearGuardCircle', 'p1', 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, secondAttacker.uid, 'rearGuardCircle', 'p1', 'prep', { toCircleId: 'RC_RF' });
    moveCard(s, allyToCall.uid, 'soul', 'p1', 'prep');
    const p0Vg = s.players.p0.circles['VC']!.unitUids[0]!;

    // Farnchit attacks -> pays EB3 + self to soul -> calls allyToCall with magiaToSoul
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p1', attackerUid: farnCard.uid, targetUid: p0Vg }).state;
    s = applyAction(s, { type: 'PASS_STEP', player: 'p0' }).state;
    while (s.pendingDecision) {
      const d = s.pendingDecision;
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: d.player, decisionId: d.id, selectedOptionIds: d.kind === 'confirmOptionalAbility' ? ['yes'] : [d.options[0]!.id] }).state;
    }
    expect(s.cards[farnCard.uid]!.zone).toBe('soul');
    expect(s.cards[allyToCall.uid]!.zone).toBe('rearGuardCircle');
    expect(s.cards[allyToCall.uid]!.specialStates).toContain('magiaToSoul');

    // Second attacker attacks & resolves -> allyToCall MUST STILL be on RC (NOT sent to soul yet!)
    s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: 'p1', shouldAttack: true }).state;
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p1', attackerUid: secondAttacker.uid, targetUid: p0Vg }).state;
    s = applyAction(s, { type: 'PASS_STEP', player: 'p0' }).state;
    expect(s.cards[allyToCall.uid]!.zone).toBe('rearGuardCircle');

    // Even after allyToCall itself attacks and ends its battle, it MUST STILL stay on RC until End Phase!
    s.cards[allyToCall.uid]!.orientation = 'stand';
    s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: 'p1', shouldAttack: true }).state;
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p1', attackerUid: allyToCall.uid, targetUid: p0Vg }).state;
    s = applyAction(s, { type: 'PASS_STEP', player: 'p0' }).state;
    expect(s.cards[allyToCall.uid]!.zone).toBe('rearGuardCircle');

    // Only when p1 finishes all moves and enters End Phase does allyToCall move to soul!
    const eventsBeforeEnd = s.events.length;
    s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: 'p1', shouldAttack: false }).state;
    expect(s.cards[allyToCall.uid]!.zone).toBe('soul');
    expect(s.events.slice(eventsBeforeEnd).some((e) => e.payload?.['reason'] === 'magia_end_phase_return')).toBe(true);
    assertInvariants(s);
  });

  it('handles double Heal Triggers per CR 11.10.2.5, hides Farnchit when boosting, and moves Harri-chosen enemy RGs to soul', () => {
    const harriG3 = makeVanilla('dh-g3', 'Masked Magician, Harri', 3, 13000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: null,
      skillIcon: 'twinDrive',
    });
    const dragonHarri = makeVanilla('dm-harri', 'Dragon Masquerade, Harri', 4, 15000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: null,
      subType: 'G',
      skillIcon: 'tripleDrive',
      enablesStrideInStandard: true,
      abilities: [
        {
          id: 'dz-ss02-017-ab-1',
          type: 'auto',
          activeZones: ['VC'],
          keywords: ['GB2', 'magia'],
          trigger: { event: 'WHEN_ATTACKS', attackTargetKind: 'vanguard', onSelfOnly: true },
          optional: true,
          conditions: [],
          costs: [
            { do: 'counterBlast', amount: 1 },
            { do: 'putIntoSoul', zone: 'RC', amount: 2 },
          ],
          effects: [
            { do: 'superiorCall', fromZone: 'soul', owner: 'self', amount: 2, upTo: true, orientation: 'stand', magiaReturnToSoul: true, differentNames: true },
            { do: 'moveToZone', target: { kind: 'choose', owner: 'opponent', zone: 'RC', min: 0, max: 2, upTo: true }, toZone: 'soul' },
          ],
        },
      ],
    });
    const farnchit = makeVanilla('farn', 'Spike Wildmaster, Farnchit', 2, 10000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: 5000,
      skillIcon: 'boost',
      abilities: [
        {
          id: 'ab-3',
          type: 'auto',
          activeZones: ['VC', 'RC'],
          keywords: ['magia'],
          trigger: { event: 'WHEN_END_OF_BATTLE', onSelfOnly: true },
          optional: true,
          conditions: [
            { check: 'isAttackingUnit' },
            { check: 'vanguardCondition', owner: 'self', gradeMin: 3, nameContains: 'Harri' },
            { check: 'calledFromSoulThisTurn', owner: 'self', max: 0, duringBattlePhaseOnly: true },
          ],
          costs: [
            { do: 'energyBlast', amount: 3 },
            { do: 'putIntoSoul', zone: 'RC', selfOnly: true, amount: 1 },
          ],
          effects: [
            { do: 'superiorCall', fromZone: 'soul', owner: 'self', amount: 1, upTo: true, filter: { differentNameFromSelf: true }, orientation: 'stand', magiaReturnToSoul: true },
          ],
        },
      ],
    });
    const princess = makeVanilla('dp', 'Darkside Princess', 2, 10000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: 5000,
      skillIcon: 'intercept',
      abilities: [
        {
          id: 'dp-1',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_END_OF_BATTLE', onSelfOnly: true },
          optional: true,
          conditions: [{ check: 'isAttackingUnit' }],
          costs: [],
          effects: [{ do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'soul' }],
        },
      ],
    });
    const healCard = makeVanilla('heal-ds', 'Gambling Juggler', 0, 5000, {
      clans: ['Pale Moon'],
      nations: ['Dark States'],
      shield: 15000,
      subType: 'trigger',
      triggerIcon: 'heal',
      triggerPower: 10000,
      skillIcon: 'boost',
    });
    const allyA = makeVanilla('ally-a', 'Cutie Paratrooper', 1, 8000, { clans: ['Pale Moon'], nations: ['Dark States'], shield: 5000, skillIcon: 'boost' });
    const allyB = makeVanilla('ally-b', 'Opener of Heart, Philya', 1, 8000, { clans: ['Pale Moon'], nations: ['Dark States'], shield: 5000, skillIcon: 'boost' });
    const oppUnit = makeVanilla('opp-u', 'Stealth Dragon, Sekiei', 2, 10000, { clans: ['Nubatama'], nations: ['Dragon Empire'], shield: 5000, skillIcon: 'intercept' });
    const g0 = makeVanilla('st-0', 'Starter', 0, 6000, { clans: ['Pale Moon'], nations: ['Dark States'], shield: 5000, skillIcon: 'boost' });
    const registry: FrozenRegistry = {
      [harriG3.id]: harriG3,
      [dragonHarri.id]: dragonHarri,
      [farnchit.id]: farnchit,
      [princess.id]: princess,
      [healCard.id]: healCard,
      [allyA.id]: allyA,
      [allyB.id]: allyB,
      [oppUnit.id]: oppUnit,
      [g0.id]: g0,
    };

    let s = setupMatch({
      matchId: 'reg-heal-farnchit-dmharri',
      format: 'standard',
      seed: 2,
      interactivePrompts: true,
      registry,
      players: {
        p0: { name: 'Harri', mainDeckIds: [...Array(4).fill(healCard.id), ...Array(4).fill(farnchit.id), ...Array(4).fill(princess.id), ...Array(4).fill(allyA.id), ...Array(34).fill(allyB.id)], rideDeckIds: [g0.id, harriG3.id], gDeckIds: [dragonHarri.id, dragonHarri.id, dragonHarri.id] },
        p1: { name: 'Opp', mainDeckIds: Array(50).fill(oppUnit.id), rideDeckIds: [g0.id, harriG3.id], gDeckIds: [] },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }

    // Prep Harri G3 on VC, 2 face-up G cards for GB2, 2 opp RGs, 2 ally RGs, 2 different soul cards
    const p0Harri = s.players.p0.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === harriG3.id)!;
    const p0Dm = s.players.p0.zoneOrder.gZone.filter((u) => s.cards[u]!.defId === dragonHarri.id);
    s.cards[p0Dm[1]!]!.facing = 'faceUp';
    s.cards[p0Dm[2]!]!.facing = 'faceUp';
    moveCard(s, s.players.p0.circles['VC']!.unitUids[0]!, 'soul', 'p0', 'prep');
    moveCard(s, p0Harri, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC' });
    moveCard(s, p0Dm[0]!, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC', isStrideOrHeartTransition: true, facing: 'faceUp' });
    const p1Vg = s.players.p1.circles['VC']!.unitUids[0]!;
    const p0Farn = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === farnchit.id && c.zone === 'deck')!;
    const p0Prin = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === princess.id && c.zone === 'deck')!;
    const p0AllyA = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === allyA.id && c.zone === 'deck')!;
    const p0AllyB = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === allyB.id && c.zone === 'deck')!;
    const p1Rg1 = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === oppUnit.id && c.zone === 'deck')!;
    const p1Rg2 = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === oppUnit.id && c.zone === 'deck' && c.uid !== p1Rg1.uid)!;
    moveCard(s, p0Prin.uid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, p0Farn.uid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_LB' });
    for (const u of [...s.players.p0.zoneOrder.soul]) moveCard(s, u, 'deck', 'p0', 'prep', { position: 'bottom' });
    moveCard(s, p0AllyA.uid, 'soul', 'p0', 'prep');
    moveCard(s, p0AllyB.uid, 'soul', 'p0', 'prep');
    moveCard(s, p1Rg1.uid, 'rearGuardCircle', 'p1', 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, p1Rg2.uid, 'rearGuardCircle', 'p1', 'prep', { toCircleId: 'RC_RF' });
    const p0Dmg = s.players.p0.zoneOrder.deck.slice(0, 4);
    const p1Dmg = s.players.p1.zoneOrder.deck.slice(0, 2); // +1 from Darkside Princess hit => 3 dmg (so 4 vs 3!)
    for (const u of p0Dmg) moveCard(s, u, 'damage', 'p0', 'prep', { facing: 'faceUp' });
    for (const u of p1Dmg) moveCard(s, u, 'damage', 'p1', 'prep', { facing: 'faceUp' });
    // Put 2 Heal Triggers on top of p0 deck for Triple Drive!
    const heals = Object.values(s.cards).filter((c) => c.owner === 'p0' && c.defId === healCard.id && c.zone === 'deck').slice(0, 2);
    for (const h of heals) moveCard(s, h.uid, 'deck', 'p0', 'prep', { position: 'top' });

    // 1. Boosting with Farnchit behind Darkside Princess -> Farnchit MUST NOT appear in chooseStandbyAuto!
    s.turnPlayer = 'p0';
    s.turnNumber = 4;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.players.p0.energy = 6;
    s.players.p0.energyLimit = 10;
    s.pendingDecision = null;
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p0', attackerUid: p0Prin.uid, targetUid: p1Vg, boosterUid: p0Farn.uid }).state;
    s = applyAction(s, { type: 'PASS_STEP', player: 'p1' }).state;
    // Skip p1 damage check prompt, then verify ONLY Darkside Princess optional prompt appears (NO chooseStandbyAuto with Farnchit!)
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p1', decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    expect(s.pendingDecision?.sourceCardUid).toBe(p0Prin.uid);
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['no'] }).state;
    expect(s.pendingDecision).toBeNull();

    // 2. Dragon Masquerade, Harri attacks VG -> choose 2 enemy RGs -> pay CB1 + 2 RC to soul -> call 2 ally units ->
    //    BOTH enemy RGs MUST move into p1's soul (NOT stay on RC!) AND both called ally units stay on p0 RC with magiaToSoul!
    s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: 'p0', shouldAttack: true }).state;
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p0', attackerUid: p0Dm[0]!, targetUid: p1Vg }).state;
    expect(s.pendingDecision?.kind).toBe('confirmOptionalAbility');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['yes'] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseTargets');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [p1Rg1.uid, p1Rg2.uid] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseCounterBlast');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [s.pendingDecision!.options[0]!.id] }).state;
    expect(s.pendingDecision?.kind).toBe('choosePutIntoSoul');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [p0Prin.uid, p0Farn.uid] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseSuperiorCallCard');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [p0AllyA.uid, p0AllyB.uid] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseCircle');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['RC_LF'] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseCircle');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['RC_RF'] }).state;

    // Enemy RGs moved to opponent's soul; own called units stayed on RC with magiaToSoul!
    expect(s.cards[p1Rg1.uid]!.zone).toBe('soul');
    expect(s.cards[p1Rg2.uid]!.zone).toBe('soul');
    expect(s.cards[p0AllyA.uid]!.zone).toBe('rearGuardCircle');
    expect(s.cards[p0AllyB.uid]!.zone).toBe('rearGuardCircle');
    expect(s.cards[p0AllyA.uid]!.specialStates).toContain('magiaToSoul');
    expect(s.cards[p0AllyB.uid]!.specialStates).toContain('magiaToSoul');

    // 3. Double Heal Trigger in Triple Drive starting at 4 vs 3 -> BOTH heals MUST heal (4 -> 3 -> 2)!
    s = applyAction(s, { type: 'PASS_STEP', player: 'p1' }).state;
    for (let i = 0; i < 2; i++) {
      expect(s.pendingDecision?.kind).toBe('clickDeck');
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
      expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [p0Dm[0]!] }).state;
      expect(s.pendingDecision?.kind).toBe('chooseHealCard');
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [s.pendingDecision!.options[0]!.id] }).state;
    }
    expect(s.players.p0.zoneOrder.damage.length).toBe(2);
    // And verify CR 11.10.2.5 non-heal message when damage < opponent's damage (2 < 3)
    const thirdHeal = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === healCard.id && c.zone === 'deck')!;
    moveCard(s, thirdHeal.uid, 'deck', 'p0', 'prep', { position: 'top' });
    const evsBeforeThird = s.events.length;
    expect(s.pendingDecision?.kind).toBe('clickDeck');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: ['click_deck'] }).state;
    expect(s.pendingDecision?.kind).toBe('chooseTriggerTarget');
    s = applyAction(s, { type: 'RESOLVE_DECISION', player: 'p0', decisionId: s.pendingDecision!.id, selectedOptionIds: [p0Dm[0]!] }).state;
    expect(s.players.p0.zoneOrder.damage.length).toBe(2);
    expect(s.events.slice(evsBeforeThird).some((e) => e.type === 'TRIGGER_RESOLVED' && e.summary.includes('no heal'))).toBe(true);
    assertInvariants(s);
  });

  it('Sparkling Megatrick lets player choose between Stride VG and Heart for CB discount without cross-spill', () => {
    const g0 = makeVanilla('sm-g0', 'Starter', 0, 6000);
    const harriHeart = makeVanilla('sm-heart', 'Masked Magician, Harri', 3, 13000, {
      abilities: [
        {
          id: 'mmh-cb',
          type: 'auto',
          activeZones: ['VC'],
          optional: true,
          conditions: [],
          costs: [{ do: 'counterBlast', amount: 1 }],
          effects: [],
        },
      ],
    });
    const dragonHarri = makeVanilla('sm-stride', 'Dragon Masquerade, Harri', 4, 15000, {
      subType: 'G',
      abilities: [
        {
          id: 'dmh-cb',
          type: 'auto',
          activeZones: ['VC'],
          optional: true,
          conditions: [],
          costs: [{ do: 'counterBlast', amount: 1 }],
          effects: [],
        },
      ],
    });
    const sparkling = makeVanilla('sm-sparkling', 'Sparkling Megatrick of the Crescent Moon', 3, 0, {
      mainType: 'order',
      subType: 'normal',
      shield: null,
      critical: 0,
      abilities: [
        {
          id: 'mxxsmedv-2',
          type: 'auto',
          activeZones: ['drop', 'hand'],
          trigger: {
            event: 'CARD_MOVED',
            fromZone: 'hand',
            toZone: 'drop',
            controller: 'self',
            isStrideCost: true,
            onSelfOnly: true,
          },
          optional: false,
          conditions: [],
          costs: [],
          effects: [
            {
              do: 'reduceNextCBCost',
              target: { kind: 'choose', owner: 'self', zone: 'VC', min: 1, max: 1 },
              amount: 1,
              duration: 'turn',
            },
          ],
        },
      ],
    });
    const reg: FrozenRegistry = {
      [g0.id]: g0,
      [harriHeart.id]: harriHeart,
      [dragonHarri.id]: dragonHarri,
      [sparkling.id]: sparkling,
    };

    const runScenario = (pick: 'heart' | 'stride') => {
      let s = setupMatch({
        matchId: `sparkling-${pick}`,
        format: 'premium',
        seed: 21,
        interactivePrompts: true,
        registry: reg,
        players: {
          p0: { name: 'Harri', mainDeckIds: [...Array(4).fill(sparkling.id), ...Array(46).fill(g0.id)], rideDeckIds: [g0.id, harriHeart.id], gDeckIds: [dragonHarri.id] },
          p1: { name: 'Opp', mainDeckIds: Array(50).fill(g0.id), rideDeckIds: [g0.id, harriHeart.id], gDeckIds: [] },
        },
      });
      while (s.pendingDecision?.kind === 'mulligan') {
        s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
      }
      const p0Heart = s.players.p0.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === harriHeart.id)!;
      const p1Heart = s.players.p1.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === harriHeart.id)!;
      const p0Stride = s.players.p0.zoneOrder.gZone[0]!;
      const p0Spark = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === sparkling.id && c.zone === 'deck')!;
      moveCard(s, s.players.p0.circles['VC']!.unitUids[0]!, 'soul', 'p0', 'prep');
      moveCard(s, p0Heart, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC' });
      moveCard(s, s.players.p1.circles['VC']!.unitUids[0]!, 'soul', 'p1', 'prep');
      moveCard(s, p1Heart, 'vanguardCircle', 'p1', 'prep', { toCircleId: 'VC' });
      moveCard(s, p0Spark.uid, 'hand', 'p0', 'prep');
      s.turnPlayer = 'p0';
      s.turnNumber = 4;
      s.phase = 'stride';
      s.vgAtTurnStartGrade = 3;
      s.pendingDecision = null;

      s = applyAction(s, { type: 'STRIDE', player: 'p0', gCardUid: p0Stride, discardUids: [p0Spark.uid] }).state;
      expect(s.pendingDecision?.kind).toBe('chooseTargets');
      expect(s.pendingDecision?.options.map((o) => o.id).sort()).toEqual([p0Heart, p0Stride].sort());
      const heartOpt = s.pendingDecision!.options.find((o) => o.id === p0Heart)!;
      const strideOpt = s.pendingDecision!.options.find((o) => o.id === p0Stride)!;
      expect(heartOpt.label).toContain('Heart');
      expect(strideOpt.label).toContain('Vanguard');

      s = applyAction(s, {
        type: 'RESOLVE_DECISION',
        player: 'p0',
        decisionId: s.pendingDecision!.id,
        selectedOptionIds: [pick === 'heart' ? p0Heart : p0Stride],
      }).state;

      if (pick === 'heart') {
        expect(getEffectiveCBCost(s, s.cards[p0Heart]!, 1)).toBe(0);
        expect(getEffectiveCBCost(s, s.cards[p0Stride]!, 1)).toBe(1);
      } else {
        expect(getEffectiveCBCost(s, s.cards[p0Stride]!, 1)).toBe(0);
        expect(getEffectiveCBCost(s, s.cards[p0Heart]!, 1)).toBe(1);
      }
      assertInvariants(s);
    };

    runScenario('heart');
    runScenario('stride');
  });

  it('resets ordersPlayedThisTurn for both players so Blitz Orders work after playing a Normal Order on own turn', () => {
    const g0 = makeVanilla('wtd-g0', 'Starter', 0, 6000);
    const g3 = makeVanilla('wtd-g3', 'Grade 3 VG', 3, 13000);
    const normalOrd = makeVanilla('wtd-norm', 'Normal Order', 1, 0, {
      mainType: 'order',
      subType: 'normal',
      shield: null,
      critical: 0,
      abilities: [
        {
          id: 'norm-ord',
          type: 'order',
          activeZones: ['hand'],
          optional: false,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'vanguard' }, amount: 5000, duration: 'turn' }],
        },
      ],
    });
    const walkTheDark = makeVanilla('wtd-blitz', 'Walk the Dark!', 3, 0, {
      mainType: 'order',
      subType: 'blitz',
      shield: null,
      critical: 0,
      abilities: [
        {
          id: 'walk-the-dark-order',
          type: 'order',
          activeZones: ['hand', 'soul'],
          optional: false,
          conditions: [],
          costs: [{ do: 'energyBlast', amount: 3 }],
          effects: [
            { do: 'powerBoost', target: { kind: 'ref', ref: 'attackedUnit' }, amount: 15000, duration: 'battle' },
            {
              do: 'conditional',
              condition: { check: 'playedFromZone', zone: 'soul' },
              thenEffects: [{ do: 'moveToZone', target: { kind: 'ref', ref: 'self' }, toZone: 'deckBottom' }],
            },
          ],
        },
      ],
    });
    const reg: FrozenRegistry = {
      [g0.id]: g0,
      [g3.id]: g3,
      [normalOrd.id]: normalOrd,
      [walkTheDark.id]: walkTheDark,
    };

    let s = setupMatch({
      matchId: 'wtd-blitz-reset',
      format: 'standard',
      seed: 31,
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: { name: 'Def', mainDeckIds: [...Array(4).fill(normalOrd.id), ...Array(4).fill(walkTheDark.id), ...Array(42).fill(g0.id)], rideDeckIds: [g0.id, g3.id] },
        p1: { name: 'Atk', mainDeckIds: Array(50).fill(g0.id), rideDeckIds: [g0.id, g3.id] },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }

    const p0G3 = s.players.p0.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === g3.id)!;
    const p1G3 = s.players.p1.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === g3.id)!;
    const p0Norm = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === normalOrd.id && c.zone === 'deck')!;
    const [p0BlitzHand, p0BlitzSoul] = Object.values(s.cards)
      .filter((c) => c.owner === 'p0' && c.defId === walkTheDark.id && c.zone === 'deck')
      .slice(0, 2);
    const p0Rg = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === g0.id && c.zone === 'deck')!;
    moveCard(s, s.players.p0.circles['VC']!.unitUids[0]!, 'soul', 'p0', 'prep');
    moveCard(s, p0G3, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC' });
    moveCard(s, s.players.p1.circles['VC']!.unitUids[0]!, 'soul', 'p1', 'prep');
    moveCard(s, p1G3, 'vanguardCircle', 'p1', 'prep', { toCircleId: 'VC' });
    moveCard(s, p0Rg.uid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, p0Norm.uid, 'hand', 'p0', 'prep');
    moveCard(s, p0BlitzHand!.uid, 'hand', 'p0', 'prep');
    moveCard(s, p0BlitzSoul!.uid, 'soul', 'p0', 'prep');
    s.turnPlayer = 'p0';
    s.turnNumber = 6;
    s.phase = 'main';
    s.players.p0.energy = 6;
    s.players.p0.energyLimit = 10;
    s.pendingDecision = null;

    // p0 plays a Normal Order on Turn 6 (ordersPlayedThisTurn = 1)
    s = applyAction(s, { type: 'PLAY_ORDER', player: 'p0', cardUid: p0Norm.uid }).state;
    expect(s.players.p0.ordersPlayedThisTurn).toBe(1);

    // End p0's turn -> Turn 7 (p1's turn): p0.ordersPlayedThisTurn MUST reset to 0!
    s = applyAction(s, { type: 'PASS_STEP', player: 'p0' }).state; // main -> battle
    s = applyAction(s, { type: 'CHOOSE_TO_ATTACK', player: 'p0', shouldAttack: false }).state; // end battle -> p1 turn
    if (s.pendingDecision?.kind === 'clickDeck') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: ['click_deck'] }).state;
    }
    expect(s.turnPlayer).toBe('p1');
    expect(s.players.p0.ordersPlayedThisTurn).toBe(0);

    // Jump to p1 battle declaring attack on p0's VG (NOT RC_LF!)
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.cards[p1G3]!.orientation = 'stand';
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p1', attackerUid: p1G3, targetUid: p0G3 }).state;
    expect(s.battleStep).toBe('guard');

    const blitzActs = getLegalActions(s, 'p0').filter((a) => a.type === 'BLITZ_ORDER');
    expect(blitzActs.map((a) => a.cardUid)).toContain(p0BlitzHand!.uid);
    expect(blitzActs.map((a) => a.cardUid)).toContain(p0BlitzSoul!.uid);

    // Playing Walk the Dark! from hand buffs attacked VG (+15000), NOT RC_LF, and sends it to drop
    const sHand = applyAction(s, { type: 'BLITZ_ORDER', player: 'p0', cardUid: p0BlitzHand!.uid }).state;
    expect(getComputedCardInfo(sHand, p0G3).power).toBe(28000);
    expect(getComputedCardInfo(sHand, p0Rg.uid).power).toBe(6000);
    expect(sHand.cards[p0BlitzHand!.uid]!.zone).toBe('drop');
    assertInvariants(sHand);

    // Playing Walk the Dark! from soul buffs attacked VG (+15000) and puts it on deck bottom
    const sSoul = applyAction(s, { type: 'BLITZ_ORDER', player: 'p0', cardUid: p0BlitzSoul!.uid }).state;
    expect(getComputedCardInfo(sSoul, p0G3).power).toBe(28000);
    expect(getComputedCardInfo(sSoul, p0Rg.uid).power).toBe(6000);
    const p0Deck = sSoul.players.p0.zoneOrder.deck;
    expect(p0Deck[p0Deck.length - 1]).toBe(p0BlitzSoul!.uid);
    assertInvariants(sSoul);
  });

  it('does not trigger Fuurai or Sekiei when attacking with a dominated opponent vanguard, while Genkai triggers and own VG triggers normally', () => {
    const g0 = makeVanilla('dom-g0', 'Starter', 0, 6000);
    const g3 = makeVanilla('dom-g3', 'Shiranui', 3, 13000);
    const oppG3 = makeVanilla('dom-opp-g3', 'Opp VG', 3, 13000);
    const g4 = makeVanilla('dom-g4', 'Mukuro', 4, 15000, { subType: 'G' });
    const fuurai = makeVanilla('dom-fuurai', 'Stealth Dragon, Fuurai', 2, 10000, {
      abilities: [
        {
          id: 'fuurai-auto',
          type: 'auto',
          activeZones: ['RC'],
          keywords: ['GB1'],
          trigger: { event: 'WHEN_ATTACKS', controller: 'self', subjectZone: 'VC', onSelfOnly: false },
          optional: true,
          conditions: [],
          costs: [],
          effects: [{ do: 'stand', target: { kind: 'ref', ref: 'self' } }],
        },
      ],
    });
    const sekiei = makeVanilla('dom-sekiei', 'Stealth Dragon, Sekiei', 2, 10000, {
      abilities: [
        {
          id: 'sekiei-auto',
          type: 'auto',
          activeZones: ['RC'],
          trigger: { event: 'WHEN_ATTACKS', controller: 'self', subjectZone: 'VC', onSelfOnly: false },
          optional: true,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn' }],
        },
      ],
    });
    const genkai = makeVanilla('dom-genkai', 'Stealth Dragon, Genkai', 2, 10000, {
      abilities: [
        {
          id: 'genkai-auto',
          type: 'auto',
          activeZones: ['RC'],
          trigger: {
            event: 'WHEN_ATTACKS',
            controller: 'self',
            attackTargetKind: 'any',
            subjectDominated: true,
            onSelfOnly: false,
          },
          optional: true,
          conditions: [],
          costs: [],
          effects: [{ do: 'powerBoost', target: { kind: 'ref', ref: 'self' }, amount: 5000, duration: 'turn' }],
        },
      ],
    });
    const reg: FrozenRegistry = {
      [g0.id]: g0,
      [g3.id]: g3,
      [oppG3.id]: oppG3,
      [g4.id]: g4,
      [fuurai.id]: fuurai,
      [sekiei.id]: sekiei,
      [genkai.id]: genkai,
    };

    let s = setupMatch({
      matchId: 'dominated-vg-no-fuurai',
      format: 'premium',
      seed: 41,
      interactivePrompts: true,
      registry: reg,
      players: {
        p0: { name: 'Shiranui', mainDeckIds: [...Array(4).fill(fuurai.id), ...Array(4).fill(sekiei.id), ...Array(4).fill(genkai.id), ...Array(38).fill(g0.id)], rideDeckIds: [g0.id, g3.id], gDeckIds: [g4.id, g4.id] },
        p1: { name: 'Opp', mainDeckIds: Array(50).fill(g0.id), rideDeckIds: [g0.id, oppG3.id], gDeckIds: [] },
      },
    });
    while (s.pendingDecision?.kind === 'mulligan') {
      s = applyAction(s, { type: 'RESOLVE_DECISION', player: s.pendingDecision.player, decisionId: s.pendingDecision.id, selectedOptionIds: [] }).state;
    }

    const p0G3 = s.players.p0.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === g3.id)!;
    const p1G3 = s.players.p1.zoneOrder.rideDeck.find((u) => s.cards[u]!.defId === oppG3.id)!;
    const p0G4 = s.players.p0.zoneOrder.gZone[0]!;
    s.cards[s.players.p0.zoneOrder.gZone[1]!]!.facing = 'faceUp'; // GB1 active
    const p0Fuurai = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === fuurai.id && c.zone === 'deck')!;
    const p0Sekiei = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === sekiei.id && c.zone === 'deck')!;
    const p0Genkai = Object.values(s.cards).find((c) => c.owner === 'p0' && c.defId === genkai.id && c.zone === 'deck')!;
    const p1Rg = Object.values(s.cards).find((c) => c.owner === 'p1' && c.defId === g0.id && c.zone === 'deck')!;
    moveCard(s, s.players.p0.circles['VC']!.unitUids[0]!, 'soul', 'p0', 'prep');
    moveCard(s, p0G3, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC' });
    moveCard(s, p0G4, 'vanguardCircle', 'p0', 'prep', { toCircleId: 'VC', isStrideOrHeartTransition: true, facing: 'faceUp' });
    moveCard(s, s.players.p1.circles['VC']!.unitUids[0]!, 'soul', 'p1', 'prep');
    moveCard(s, p1G3, 'vanguardCircle', 'p1', 'prep', { toCircleId: 'VC' });
    moveCard(s, p0Fuurai.uid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_LF' });
    moveCard(s, p0Sekiei.uid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_RF' });
    moveCard(s, p0Genkai.uid, 'rearGuardCircle', 'p0', 'prep', { toCircleId: 'RC_LB' });
    moveCard(s, p1Rg.uid, 'rearGuardCircle', 'p1', 'prep', { toCircleId: 'RC_LF' });
    s.turnPlayer = 'p0';
    s.turnNumber = 4;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.pendingDecision = null;

    // Dominate opponent's vanguard to attack opponent's rear-guard -> ONLY Genkai triggers!
    expect(startDominatedAttack(s, 'p0', p1G3, 'rearGuard', { explicitTargetUid: p1Rg.uid })).toBe(true);
    expect(s.standbyAutos.map((a) => a.sourceCardUid)).toEqual([p0Genkai.uid]);
    s.standbyAutos = [];
    s.cards[p1G3]!.isDominated = false;
    s.cards[p1G3]!.dominatingPlayer = null;
    s.battle.attackingUnitUid = null;
    s.battle.attackedUnitUids = [];
    s.battle.awaitingGuardStep = false;
    s.phase = 'battle';
    s.battleStep = 'attack';
    s.cards[p0G4]!.orientation = 'stand';

    // Now p0's OWN vanguard attacks p1's VG -> Fuurai and Sekiei DO trigger (and Genkai does NOT)!
    s = applyAction(s, { type: 'DECLARE_ATTACK', player: 'p0', attackerUid: p0G4, targetUid: p1G3 }).state;
    const promptedUids =
      s.pendingDecision?.kind === 'chooseStandbyAuto'
        ? s.pendingDecision.options.map((o) => s.standbyAutos.find((a) => a.id === o.id)?.sourceCardUid)
        : [s.pendingDecision?.sourceCardUid];
    expect(promptedUids.sort()).toEqual([p0Fuurai.uid, p0Sekiei.uid].sort());
    assertInvariants(s);
  });
});
