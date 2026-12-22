import { describe, expect, it } from 'vitest';
import {
  AbilitySchema,
  CardDefinitionSchema,
  CompiledEffectResultSchema,
  toGeminiResponseSchema,
} from './index.js';

describe('@vanguard/schema closed-vocabulary gates', () => {
  it('accepts valid soul-stand AUTO ability from the Build Guide', () => {
    const parsed = AbilitySchema.safeParse({
      id: 'soul-stand',
      type: 'auto',
      activeZones: ['VC'],
      trigger: { event: 'CARD_MOVED', toZone: 'soul', controller: 'self' },
      limit: { perTurn: 1 },
      optional: true,
      conditions: [{ check: 'countInZone', owner: 'self', zone: 'soul', min: 3 }],
      costs: [{ do: 'counterBlast', amount: 1 }],
      effects: [{ do: 'stand', target: { kind: 'ref', ref: 'self' } }],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects invented primitives and unknown fields (strict closed vocabulary)', () => {
    const unknownPrimitive = AbilitySchema.safeParse({
      id: 'bad-1',
      type: 'auto',
      activeZones: ['VC'],
      effects: [{ do: 'inventedTeleport', target: { kind: 'ref', ref: 'self' } }],
    });
    expect(unknownPrimitive.success).toBe(false);

    const extraField = CardDefinitionSchema.safeParse({
      id: 'card-1',
      name: 'Test Card',
      grade: 3,
      power: 13000,
      inventedStat: 999,
    });
    expect(extraField.success).toBe(false);
  });

  it('exports OpenAPI JSON Schema for Gemini structured output', () => {
    const jsonSchema = toGeminiResponseSchema(CompiledEffectResultSchema);
    expect(jsonSchema['type']).toBe('object');
    expect(jsonSchema['$schema']).toBeUndefined();
  });
});
