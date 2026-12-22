import type { RuleRecord } from '@vanguard/schema';
import crRulesRaw from '../../../../data/rules/cr-4.59.json' with { type: 'json' };

export const CR_4_59_RULES: RuleRecord[] = crRulesRaw as RuleRecord[];

export function getRuleById(id: string): RuleRecord | undefined {
  return CR_4_59_RULES.find((r) => r.id === id);
}

export function getRulesByModule(moduleName: string): RuleRecord[] {
  return CR_4_59_RULES.filter((r) => r.module === moduleName);
}
