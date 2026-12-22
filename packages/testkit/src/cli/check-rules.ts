import fs from 'node:fs';
import path from 'node:path';
import { CR_4_59_RULES } from '@vanguard/rulesets';

const RULE_TAG_RE = /@rule\s+(\d+(?:\.\d+)*|A1|A2|B|C)\b/g;

function walkTsFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, out);
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

export function computeRuleCoverageReport(repoRoot: string): {
  totalRules: number;
  implementedInRegistry: number;
  taggedInCode: number;
  taggedInTests: number;
  unknownTags: string[];
  untaggedImplementedRules: string[];
} {
  const validIds = new Set(CR_4_59_RULES.map((r) => r.id));
  const codeHits = new Map<string, string[]>();
  const testHits = new Map<string, string[]>();
  const unknownTags = new Set<string>();

  const files = [
    ...walkTsFiles(path.join(repoRoot, 'packages')),
    ...walkTsFiles(path.join(repoRoot, 'apps')),
  ];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(repoRoot, file).replace(/\\/g, '/');
    const isTest = file.endsWith('.test.ts') || rel.includes('packages/testkit/');
    let m: RegExpExecArray | null;
    RULE_TAG_RE.lastIndex = 0;
    while ((m = RULE_TAG_RE.exec(content)) !== null) {
      const ruleId = m[1]!;
      if (!validIds.has(ruleId)) {
        unknownTags.add(`${ruleId} (${rel})`);
      }
      const map = isTest ? testHits : codeHits;
      const arr = map.get(ruleId) ?? [];
      if (!arr.includes(rel)) arr.push(rel);
      map.set(ruleId, arr);
    }
  }

  const implemented = CR_4_59_RULES.filter((r) => r.status === 'implemented');
  const untaggedImplementedRules = implemented
    .filter((r) => !codeHits.has(r.id) && !testHits.has(r.id))
    .map((r) => r.id);

  return {
    totalRules: CR_4_59_RULES.length,
    implementedInRegistry: implemented.length,
    taggedInCode: codeHits.size,
    taggedInTests: testHits.size,
    unknownTags: [...unknownTags],
    untaggedImplementedRules,
  };
}

// Run if invoked directly
if (process.argv[1]?.includes('check-rules')) {
  const root = process.cwd();
  const report = computeRuleCoverageReport(root);
  console.log('=== Comprehensive Rules ver. 4.59 Traceability Matrix ===');
  console.log(`Total rule rows in registry:  ${report.totalRules}`);
  console.log(`Marked implemented in CR reg: ${report.implementedInRegistry}`);
  console.log(`Tagged with @rule in code:    ${report.taggedInCode}`);
  console.log(`Tagged with @rule in tests:   ${report.taggedInTests}`);
  console.log(`Unknown @rule tags:           ${report.unknownTags.length}`);
  if (report.unknownTags.length > 0) {
    console.error('Unknown tags:', report.unknownTags);
    process.exitCode = 1;
  }
  if (report.untaggedImplementedRules.length > 0) {
    console.log(`Rules pending @rule tags:     ${report.untaggedImplementedRules.join(', ')}`);
  }
}
