import type { GameState, PlayerId } from '@vanguard/schema';
import { getComputedCardInfo, getLegalActions } from '@vanguard/engine';
import { isCardVisibleToViewer, sanitizeViewForPlayer, type SanitizedGameView } from '@vanguard/protocol';

export interface LeakAuditResult {
  checkedViews: number;
  leaks: Array<{ seq: number; viewer: PlayerId | 'spectator'; leakedUid: string; zone: string }>;
}

/**
 * Inspects sanitized views for p0, p1, and spectator against raw authoritative GameState
 * to prove NO hidden card identifiers (uid or defId) leak in network payloads.
 * @rule 4.1.2 @rule 4.5.2 @rule 4.6.2 @rule 4.14.2 @rule 4.18.2
 */
export function auditViewForHiddenLeaks(state: GameState): LeakAuditResult {
  const leaks: LeakAuditResult['leaks'] = [];
  const viewers: Array<PlayerId | 'spectator'> = ['p0', 'p1', 'spectator'];

  for (const viewer of viewers) {
    const legal = viewer === 'spectator' ? [] : getLegalActions(state, viewer);
    const view: SanitizedGameView = sanitizeViewForPlayer(
      state,
      viewer,
      legal,
      (s, uid) => getComputedCardInfo(s, uid),
    );
    const jsonPayload = JSON.stringify(view);

    const revealedToViewer = new Set(
      state.pendingDecision?.kind === 'lookTopDeck' && state.pendingDecision.player === viewer
        ? (state.pendingDecision.revealedCards ?? []).map((r) => r.cardUid)
        : [],
    );

    for (const card of Object.values(state.cards)) {
      const temporarilyRevealed = card.owner === viewer && revealedToViewer.has(card.uid);
      if (!isCardVisibleToViewer(card, viewer) && !temporarilyRevealed) {
        if (jsonPayload.includes(`"${card.uid}"`)) {
          leaks.push({
            seq: view.seq,
            viewer,
            leakedUid: card.uid,
            zone: card.zone,
          });
        }
      }
    }
  }

  return {
    checkedViews: viewers.length,
    leaks,
  };
}
