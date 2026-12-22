import type { GameEvent, GameState, PlayerId } from '@vanguard/schema';

export function nextUid(state: GameState, prefix: string): string {
  const id = `${prefix}-${state.nextUidCounter}`;
  state.nextUidCounter += 1;
  return id;
}

export interface EmitEventOptions {
  ruleId?: string;
  causeCardUid?: string;
  causeCardName?: string;
  causeAbilityId?: string;
  payload?: Record<string, unknown>;
}

export function emitEvent(
  state: GameState,
  type: string,
  actor: PlayerId | null,
  summary: string,
  opts?: EmitEventOptions,
): GameEvent {
  const event: GameEvent = {
    seq: state.nextSeq,
    type,
    actor,
    summary,
    ruleId: opts?.ruleId,
    causeCardUid: opts?.causeCardUid,
    causeCardName: opts?.causeCardName,
    causeAbilityId: opts?.causeAbilityId,
    payload: opts?.payload ?? {},
  };
  state.nextSeq += 1;
  state.events.push(event);
  return event;
}
