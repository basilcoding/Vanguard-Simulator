# Closed-Vocabulary Effect Language Reference

Every card ability is compiled once offline into strict JSON conforming to `packages/schema/src/effect.schema.ts`. The rules engine **never parses or interprets natural-language card text during a match**.

## Ability Categories (`type`)
- `auto`: Event-triggered (`AUTO`), queued onto the standby check-timing queue (CR 11.9).
- `act`: Player-activated (`ACT`) during Main Phase play timing when conditions and costs are met (CR 11.1.1.1).
- `cont`: Continuous (`CONT`) state/information modifier evaluated on demand via the 9-layer system (CR 11.11.1).
- `order`: Order card resolution (`Normal` or `Blitz` or `Set` order per CR 11.1.1.4 & 11.8.3).

## Structure of an Ability
```json
{
  "id": "ability-1",
  "type": "auto",
  "activeZones": ["VC"],
  "keyword": "LB4",
  "trigger": { "event": "CARD_MOVED", "toZone": "soul", "controller": "self" },
  "limit": { "perTurn": 1 },
  "optional": true,
  "conditions": [{ "check": "countInZone", "zone": "soul", "min": 3 }],
  "costs": [{ "do": "counterBlast", "amount": 1 }],
  "effects": [{ "do": "stand", "target": { "ref": "self" } }]
}
```

## Unknown Vocabulary (`needsPrimitive`)
If a card requires an effect primitive that is not registered in `packages/rulesets/src/core/primitives.ts`, the compiler emits:
```json
{
  "needsPrimitive": {
    "name": "examplePrimitive",
    "description": "Short explanation of missing rule primitive",
    "sourcePhrase": "exact card text phrase"
  }
}
```
The orchestrator rejects execution and marks the card `blocked` until the primitive (schema + executor + describer + tests) is implemented.
