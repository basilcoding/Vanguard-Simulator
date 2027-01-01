import type { GameState, StandbyAutoAbility } from '@vanguard/schema';
import { describeSpecificAbility } from './ability-text.js';
import {
  describeConditionFailure,
  evaluateCondition,
  isAbilityUsageAvailable,
} from './computed.js';
import { emitEvent, nextUid } from './events.js';
import {
  canPayAllCosts,
  describeCostBlockers,
  executeEffectPrimitive,
  markAbilityUsed,
  payCostsWithPrompts,
  resolveCandidateTargets,
} from './primitives.js';

export { queueAutoTriggers, type TriggerEventContext } from './trigger-matcher.js';

/**
 * Resolves a single StandbyAutoAbility or sets a PendingDecision if human input is required.
 * Returns `true` if a PendingDecision was created and execution paused.
 * @rule 11.9.4 @rule 11.9.5
 */
export function resolveStandbyAuto(
  state: GameState,
  standby: StandbyAutoAbility,
  decisionAnswer?: { confirmed?: boolean; chosenTargetUids?: string[] },
  autoQueueInfo?: { current: number; total: number; remainingAfter: number; isNextInStack: boolean },
): boolean {
  const card = state.cards[standby.sourceCardUid];
  if (!card) return false;
  const ab = standby.ability;

  if (!isAbilityUsageAvailable(state, card, ab)) return false;

  // @rule 14.2.3.2: Check conditions
  const failedCond = ab.conditions.find((c) => !evaluateCondition(state, card, c));
  if (failedCond) {
    emitEvent(
      state,
      'ABILITY_SKIPPED',
      standby.controller,
      `${standby.sourceCardName} skipped: ${describeConditionFailure(state, card, failedCond)}.`,
      {
        ruleId: '14.2.3.2',
        causeCardUid: standby.sourceCardUid,
        causeCardName: standby.sourceCardName,
        causeAbilityId: ab.id,
        payload: { reason: describeConditionFailure(state, card, failedCond) },
      },
    );
    return false;
  }

  // @rule 11.9.5: Check costs
  if (!canPayAllCosts(state, card, ab.costs)) {
    const costReason = describeCostBlockers(state, card, ab).join('; ') || 'Cost cannot be paid';
    emitEvent(
      state,
      'ABILITY_SKIPPED',
      standby.controller,
      `${standby.sourceCardName} skipped: ${costReason}.`,
      {
        ruleId: '11.9.5',
        causeCardUid: standby.sourceCardUid,
        causeCardName: standby.sourceCardName,
        causeAbilityId: ab.id,
        payload: { reason: costReason },
      },
    );
    return false;
  }

  // Prompt if optional and not yet answered
  const cardDef = state.registry[card.defId];
  const abDesc = describeSpecificAbility(cardDef, ab);
  const nextPrefix = autoQueueInfo?.isNextInStack
    ? `NEXT AUTO ABILITY (${autoQueueInfo.current}/${autoQueueInfo.total}): `
    : autoQueueInfo && autoQueueInfo.total >= 2
      ? `AUTO ${autoQueueInfo.current}/${autoQueueInfo.total}: `
      : '';
  if (ab.optional && decisionAnswer?.confirmed === undefined) {
    state.pendingDecision = {
      id: nextUid(state, 'dec'),
      player: standby.controller,
      kind: 'confirmOptionalAbility',
      title: `${nextPrefix}Activate ${standby.sourceCardName} ${abDesc.badge}?`,
      sourceCardUid: standby.sourceCardUid,
      sourceCardName: standby.sourceCardName,
      ruleId: '11.9.5.2',
      autoQueueInfo,
      minChoices: 1,
      maxChoices: 1,
      options: [
        { id: 'yes', label: `Activate ${abDesc.badge}`, description: abDesc.text },
        { id: 'no', label: 'Decline (Do Not Activate)' },
      ],
      continuation: {
        kind: 'standbyAutoConfirm',
        standby,
        autoQueueInfo,
      },
    };
    return true;
  }

  if (ab.optional && decisionAnswer?.confirmed === false) {
    emitEvent(state, 'ABILITY_DECLINED', standby.controller, `${standby.sourceCardName}'s optional ability declined.`, {
      ruleId: '11.9.5.2',
      causeCardUid: standby.sourceCardUid,
      causeCardName: standby.sourceCardName,
      causeAbilityId: ab.id,
    });
    return false;
  }

  const ctx = {
    sourceCardUid: standby.sourceCardUid,
    sourceCardName: standby.sourceCardName,
    abilityId: ab.id,
    chosenTargetUids: decisionAnswer?.chosenTargetUids,
    triggerCardUid:
      typeof standby.eventContext['triggerCardUid'] === 'string'
        ? standby.eventContext['triggerCardUid']
        : undefined,
  };

  if (!decisionAnswer?.chosenTargetUids) {
    const chooseEffect = ab.effects.find(
      (e) => 'target' in e && e.target.kind === 'choose',
    );
    if (chooseEffect && 'target' in chooseEffect && chooseEffect.target.kind === 'choose') {
      const sel = chooseEffect.target;
      const includeHearts =
        sel.zone === 'VC' && ab.effects.some((e) => e.do === 'reduceNextCBCost');
      const allSelector = { ...sel, kind: 'all' as const };
      const pool = resolveCandidateTargets(state, card, allSelector, ctx, { includeHearts });
      if (pool.length > sel.max || (sel.upTo && pool.length > 0)) {
        const attackedSet = new Set(state.battle.attackedUnitUids);
        state.pendingDecision = {
          id: nextUid(state, 'dec'),
          player: standby.controller,
          kind: 'chooseTargets',
          title: `${nextPrefix}${standby.sourceCardName} ${abDesc.badge}: Choose ${sel.upTo ? `up to ${Math.min(sel.max, pool.length)} target(s) (or Skip)` : `${Math.min(sel.max, pool.length)} target(s)`} — ${abDesc.shortSummary}`,
          sourceCardUid: standby.sourceCardUid,
          sourceCardName: standby.sourceCardName,
          ruleId: '11.8.4',
          autoQueueInfo,
          minChoices: sel.upTo ? 0 : Math.min(sel.min, pool.length),
          maxChoices: Math.min(sel.max, pool.length),
          options: pool.map((u) => {
            const c = state.cards[u];
            const d = c ? state.registry[c.defId] : undefined;
            const atkTag = attackedSet.has(u) ? ' ★ BEING ATTACKED' : '';
            const roleTag = c?.isHeart
              ? ' — Heart'
              : includeHearts && c?.circleId === 'VC'
                ? ' — Vanguard'
                : '';
            const description = includeHearts
              ? c?.isHeart
                ? 'Heart Card (VC)'
                : 'Vanguard (VC)'
              : undefined;
            return {
              id: u,
              label: d ? `${d.name} (${c?.circleId ?? c?.zone}${roleTag}${atkTag})` : u,
              description,
              cardUid: u,
              circleId: c?.circleId ?? undefined,
            };
          }),
          continuation: {
            kind: 'standbyAutoTargets',
            standby,
            autoQueueInfo,
          },
        };
        return true;
      }
    }
  }

  const beforeDecId = state.pendingDecision?.id ?? null;
  const costPaused = payCostsWithPrompts(state, card, ab.costs, ctx, {
    remainingEffects: ab.effects,
    abilityToMarkUsed: ab,
  });
  if (costPaused) {
    if (autoQueueInfo && state.pendingDecision && state.pendingDecision.id !== beforeDecId) {
      state.pendingDecision.autoQueueInfo = autoQueueInfo;
    }
    return true;
  }
  for (let i = 0; i < ab.effects.length; i++) {
    const eff = ab.effects[i]!;
    const prevId = state.pendingDecision?.id ?? null;
    const paused = executeEffectPrimitive(state, card, eff, ctx, {
      remainingEffects: ab.effects.slice(i + 1),
      abilityToMarkUsed: ab,
    });
    if (paused) {
      if (autoQueueInfo && state.pendingDecision && state.pendingDecision.id !== prevId) {
        state.pendingDecision.autoQueueInfo = autoQueueInfo;
      }
      return true;
    }
  }
  markAbilityUsed(state, card, ab);
  state.players[standby.controller].totalAbilitiesActivatedThisGame =
    (state.players[standby.controller].totalAbilitiesActivatedThisGame ?? 0) + 1;
  emitEvent(state, 'ABILITY_RESOLVED', standby.controller, `${standby.sourceCardName}'s ability resolved.`, {
    ruleId: '11.9.4',
    causeCardUid: standby.sourceCardUid,
    causeCardName: standby.sourceCardName,
    causeAbilityId: ab.id,
  });

  return false;
}
