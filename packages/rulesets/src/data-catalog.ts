import type { CardDefinition } from '@vanguard/schema';
import type { DeckList } from '@vanguard/protocol';
import starterData from '../../../data/cards/starter-decks.json' with { type: 'json' };
import goldenData from '../../../data/golden/golden-cards.json' with { type: 'json' };

export const STARTER_CARDS: CardDefinition[] = starterData.cards as CardDefinition[];
export const STARTER_DECKS: DeckList[] = starterData.decks as DeckList[];
export const GOLDEN_CARDS = goldenData;

export function buildStarterRegistry(): Record<string, CardDefinition> {
  const reg: Record<string, CardDefinition> = {};
  for (const c of STARTER_CARDS) {
    reg[c.id] = c;
  }
  return reg;
}
