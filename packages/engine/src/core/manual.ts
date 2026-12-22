import type { GameState, ManualOverrideAction } from '@vanguard/schema';
import { emitEvent, nextUid } from './events.js';
import { assertInvariants, rollbackState, snapshotState } from './invariants.js';
import { moveCard } from './move-card.js';
import { executeEffectPrimitive } from './primitives.js';
import { settle } from './settle.js';

/**
 * Explicit Manual Panel override path for Lenient Mode & judge/player corrections.
 * Every manual edit is logged with a MANUAL_OVERRIDE event and verified against engine invariants.
 * @rule 1.3.1
 */
export function applyManualAction(
  currentState: GameState,
  override: ManualOverrideAction,
): { state: GameState; error?: string } {
  const snap = snapshotState(currentState);
  const state = snapshotState(currentState);

  try {
    const p = state.players[override.player];

    switch (override.kind) {
      case 'MOVE_CARD': {
        moveCard(state, override.cardUid, override.toZone, override.player, 'manual_override', {
          toCircleId: override.toCircleId,
        });
        break;
      }
      case 'TOGGLE_ORIENTATION': {
        const c = state.cards[override.cardUid];
        if (!c) throw new Error(`Unknown card ${override.cardUid}`);
        c.orientation = override.orientation;
        break;
      }
      case 'TOGGLE_FACING': {
        const c = state.cards[override.cardUid];
        if (!c) throw new Error(`Unknown card ${override.cardUid}`);
        c.facing = override.facing;
        break;
      }
      case 'POWER_DELTA': {
        state.modifiers.push({
          id: nextUid(state, 'man'),
          sourceCardUid: override.cardUid,
          sourceCardName: 'Manual Panel',
          sourceAbilityId: 'manual-power',
          kind: 'power',
          value: override.delta,
          duration: 'turn',
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
        break;
      }
      case 'CRIT_DELTA': {
        state.modifiers.push({
          id: nextUid(state, 'man'),
          sourceCardUid: override.cardUid,
          sourceCardName: 'Manual Panel',
          sourceAbilityId: 'manual-crit',
          kind: 'critical',
          value: override.delta,
          duration: 'turn',
          timestamp: state.nextSeq,
          appliesToAllInCircle: false,
        });
        break;
      }
      case 'DRAW': {
        for (let i = 0; i < override.amount; i++) {
          const top = p.zoneOrder.deck[0];
          if (top) moveCard(state, top, 'hand', override.player, 'manual_draw');
        }
        break;
      }
      case 'SOUL_CHARGE': {
        for (let i = 0; i < override.amount; i++) {
          const top = p.zoneOrder.deck[0];
          if (top) moveCard(state, top, 'soul', override.player, 'manual_soul_charge');
        }
        break;
      }
      case 'COUNTER_CHARGE': {
        let left = override.amount;
        for (const u of p.zoneOrder.damage) {
          if (left <= 0) break;
          const c = state.cards[u];
          if (c && c.facing === 'faceDown') {
            c.facing = 'faceUp';
            left -= 1;
          }
        }
        break;
      }
      case 'HEAL': {
        for (let i = 0; i < override.amount; i++) {
          const uid = p.zoneOrder.damage[p.zoneOrder.damage.length - 1];
          if (uid) moveCard(state, uid, 'drop', override.player, 'manual_heal');
        }
        break;
      }
      case 'DAMAGE_TOP': {
        p.vanguardDamage += override.amount;
        settle(state);
        break;
      }
      case 'CREATE_TOKEN': {
        const anchorUid = Object.keys(state.cards).find((u) => state.cards[u]?.owner === override.player);
        if (anchorUid && state.cards[anchorUid]) {
          executeEffectPrimitive(
            state,
            state.cards[anchorUid]!,
            { do: 'createToken', player: 'self', tokenName: override.tokenName, amount: 1 },
            { sourceCardUid: anchorUid, sourceCardName: 'Manual Panel', abilityId: 'manual-token' },
          );
        }
        break;
      }
    }

    emitEvent(
      state,
      'MANUAL_OVERRIDE',
      override.player,
      `Manual panel action executed: ${override.kind}`,
      { payload: { override } },
    );

    assertInvariants(state);
    return { state };
  } catch (err) {
    return {
      state: rollbackState(snap),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
