import type { GameAction, GameState, PlayerId } from '@vanguard/schema';
import { getComputedCardInfo, getLegalActions, mulberry32Next } from '@vanguard/engine';

export interface BotAgent {
  name: string;
  chooseAction(state: GameState, player: PlayerId, rngSeed: number): { action: GameAction; nextSeed: number } | null;
}

export const RandomBot: BotAgent = {
  name: 'RandomBot',
  chooseAction(state, player, rngSeed) {
    const rawLegal = getLegalActions(state, player);
    const legal = rawLegal.filter((a) => a.type !== 'RETURN_GUARDIAN');
    if (legal.length === 0) return null;
    const { nextState: nextSeed, value } = mulberry32Next(rngSeed);
    const idx = Math.floor(value * legal.length);
    return { action: legal[idx]!, nextSeed };
  },
};

export const HeuristicBot: BotAgent = {
  name: 'HeuristicBot',
  chooseAction(state, player, rngSeed) {
    const rawLegal = getLegalActions(state, player);
    const legal = rawLegal.filter((a) => a.type !== 'RETURN_GUARDIAN');
    if (legal.length === 0) return null;
    const { nextState: nextSeed, value } = mulberry32Next(rngSeed);
    const p = state.players[player];
    const oppPid: PlayerId = player === 'p0' ? 'p1' : 'p0';
    const opp = state.players[oppPid];

    // 1. Pending Decision
    if (state.pendingDecision && state.pendingDecision.player === player) {
      const dec = state.pendingDecision;
      if (dec.kind === 'mulligan') {
        // Keep one G1, one G2, one G3; return triggers & extras
        let keptG1 = false;
        let keptG2 = false;
        let keptG3 = false;
        const returnIds: string[] = [];
        for (const opt of dec.options) {
          const c = opt.cardUid ? state.cards[opt.cardUid] : undefined;
          const d = c ? state.registry[c.defId] : undefined;
          if (!d || d.triggerIcon !== null || d.mainType === 'order') {
            returnIds.push(opt.id);
          } else if (d.grade === 1 && !keptG1) {
            keptG1 = true;
          } else if (d.grade === 2 && !keptG2) {
            keptG2 = true;
          } else if (d.grade === 3 && !keptG3) {
            keptG3 = true;
          } else {
            returnIds.push(opt.id);
          }
        }
        return {
          action: {
            type: 'RESOLVE_DECISION',
            player,
            decisionId: dec.id,
            selectedOptionIds: returnIds,
          },
          nextSeed,
        };
      }
      if (dec.kind === 'confirmOptionalAbility') {
        const yes = dec.options.find((o) => o.id === 'yes') ?? dec.options[0]!;
        return {
          action: { type: 'RESOLVE_DECISION', player, decisionId: dec.id, selectedOptionIds: [yes.id] },
          nextSeed,
        };
      }
      if (dec.kind === 'chooseGiftVariant') {
        // Prefer Force I / Accel II / Protect I
        const pref =
          dec.options.find((o) => o.label.includes('Accel II')) ??
          dec.options.find((o) => o.id === 'I') ??
          dec.options[0]!;
        return {
          action: { type: 'RESOLVE_DECISION', player, decisionId: dec.id, selectedOptionIds: [pref.id] },
          nextSeed,
        };
      }
      if (dec.kind === 'chooseGiftCircle' || dec.kind === 'chooseTriggerTarget') {
        const vc = dec.options.find((o) => o.circleId === 'VC' || o.label.includes('(VC)')) ?? dec.options[0]!;
        return {
          action: { type: 'RESOLVE_DECISION', player, decisionId: dec.id, selectedOptionIds: [vc.id] },
          nextSeed,
        };
      }
      const pick = dec.options.slice(0, Math.max(dec.minChoices, Math.min(1, dec.maxChoices))).map((o) => o.id);
      return {
        action: { type: 'RESOLVE_DECISION', player, decisionId: dec.id, selectedOptionIds: pick },
        nextSeed,
      };
    }

    // 2. G-Assist
    const gAssistYes = legal.find((a) => a.type === 'G_ASSIST' && a.perform);
    if (gAssistYes) return { action: gAssistYes, nextSeed };

    // 3. Ride: prefer grade + 1, else Persona Ride
    const rides = legal.filter((a): a is Extract<GameAction, { type: 'RIDE' }> => a.type === 'RIDE');
    if (rides.length > 0) {
      const vgUid = p.circles['VC']?.unitUids.find((u) => !state.cards[u]?.isHeart);
      const vgGrade = vgUid ? (state.registry[state.cards[vgUid]!.defId]?.grade ?? 0) : 0;
      const gradeUp = rides.find(
        (r) => (state.registry[state.cards[r.cardUid]!.defId]?.grade ?? 0) === vgGrade + 1,
      );
      if (gradeUp) return { action: gradeUp, nextSeed };
      const persona = rides.find((r) => state.registry[state.cards[r.cardUid]!.defId]?.specialIcon === 'personaRide');
      if (persona) return { action: persona, nextSeed };
    }

    // 4. Stride whenever available
    const stride = legal.find((a) => a.type === 'STRIDE');
    if (stride) return { action: stride, nextSeed };

    // 5. Main phase: ACT -> Order -> Call to empty RC -> Pass
    if (state.phase === 'main') {
      const act = legal.find((a) => a.type === 'ACTIVATE_ABILITY');
      if (act) return { action: act, nextSeed };

      const order = legal.find((a) => a.type === 'PLAY_ORDER');
      if (order) return { action: order, nextSeed };

      const calls = legal.filter((a): a is Extract<GameAction, { type: 'CALL' }> => a.type === 'CALL');
      // Only call to empty RCs and skip calling triggers/sentinels unless empty front row needs attackers
      const smartCall = calls.find((c) => {
        const circle = p.circles[c.circleId];
        const card = state.cards[c.cardUid];
        const def = card ? state.registry[card.defId] : undefined;
        if (!circle || circle.unitUids.length > 0 || !def) return false;
        if (def.triggerIcon !== null || def.isSentinel) return false;
        if (def.grade === 1 && circle.row === 'back') return true;
        if (def.grade >= 2 && circle.row === 'front') return true;
        return circle.row === 'front' && def.power >= 8000;
      });
      if (smartCall) return { action: smartCall, nextSeed };
    }

    // 6. Battle Start
    const attackStart = legal.find((a) => a.type === 'CHOOSE_TO_ATTACK' && a.shouldAttack);
    if (attackStart) return { action: attackStart, nextSeed };

    // 7. Declare Attack: prefer boosted attacks, VG targeting VG, or strong RGs
    const attacks = legal.filter(
      (a): a is Extract<GameAction, { type: 'DECLARE_ATTACK' }> => a.type === 'DECLARE_ATTACK',
    );
    if (attacks.length > 0) {
      const oppVgUid = opp.circles['VC']?.unitUids.find((u) => !state.cards[u]?.isHeart);
      const boostedVgAttack = attacks.find(
        (a) => a.boosterUid && a.targetUid === oppVgUid && state.cards[a.attackerUid]?.zone === 'vanguardCircle',
      );
      if (boostedVgAttack) return { action: boostedVgAttack, nextSeed };
      const boosted = attacks.find((a) => a.boosterUid);
      if (boosted) return { action: boosted, nextSeed };
      const vsVg = attacks.find((a) => a.targetUid === oppVgUid);
      if (vsVg) return { action: vsVg, nextSeed };
      return { action: attacks[0]!, nextSeed };
    }

    // 8. Guard Step: guard if attacking VG or lethal threat
    if (state.phase === 'battle' && state.battleStep === 'guard') {
      const atkUid = state.battle.attackingUnitUid;
      const targetUid = state.battle.attackedUnitUids[0];
      if (atkUid && targetUid) {
        const atkInfo = getComputedCardInfo(state, atkUid);
        const defInfo = getComputedCardInfo(state, targetUid);
        const targetIsVg = state.cards[targetUid]?.zone === 'vanguardCircle';
        const diff = atkInfo.power - defInfo.power;

        if (diff >= 0 && (targetIsVg && (p.zoneOrder.damage.length + atkInfo.critical >= 5 || p.zoneOrder.damage.length >= 3))) {
          const gGuard = legal.find((a) => a.type === 'G_GUARDIAN');
          if (gGuard) return { action: gGuard, nextSeed };

          const blitz = legal.find((a) => a.type === 'BLITZ_ORDER');
          if (blitz) return { action: blitz, nextSeed };

          const intercept = legal.find((a) => a.type === 'INTERCEPT');
          if (intercept) return { action: intercept, nextSeed };

          // Guard with trigger or high shield card first, save Sentinel for big attacks
          const guards = legal.filter(
            (a): a is Extract<GameAction, { type: 'GUARD_CALL' }> => a.type === 'GUARD_CALL',
          );
          if (diff >= 25000 || p.zoneOrder.damage.length + atkInfo.critical >= 6) {
            const pg = guards.find((g) => state.registry[state.cards[g.cardUid]!.defId]?.isSentinel);
            if (pg) return { action: pg, nextSeed };
          }
          const nonPg = guards.find((g) => !state.registry[state.cards[g.cardUid]!.defId]?.isSentinel);
          if (nonPg) return { action: nonPg, nextSeed };
        }
      }
    }

    const pass = legal.find((a) => a.type === 'PASS_STEP');
    if (pass) return { action: pass, nextSeed };

    const idx = Math.floor(value * legal.length);
    return { action: legal[idx]!, nextSeed };
  },
};
