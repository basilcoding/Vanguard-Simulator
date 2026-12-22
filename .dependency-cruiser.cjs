/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'engine-must-not-import-server-client-db-pipeline-node',
      severity: 'error',
      comment:
        'Pure deterministic engine must import nothing from apps, pipeline, testkit, rulesets, database, network, model SDKs, or Node I/O.',
      from: { path: '^packages/engine/' },
      to: {
        path: '^(apps/|packages/(pipeline|testkit|rulesets|protocol)/)|better-sqlite3|drizzle-orm|@google/genai|fastify|ws|react|sharp|^node:',
      },
    },
    {
      name: 'schema-is-leaf-package',
      severity: 'error',
      comment: 'packages/schema is a pure validation leaf package.',
      from: { path: '^packages/schema/' },
      to: { path: '^(apps/|packages/(engine|rulesets|pipeline|testkit|protocol)/)' },
    },
    {
      name: 'protocol-must-not-import-apps-or-pipeline-or-db',
      severity: 'error',
      from: { path: '^packages/protocol/' },
      to: { path: '^(apps/|packages/(pipeline|testkit)/)|better-sqlite3|@google/genai' },
    },
    {
      name: 'rulesets-core-must-not-import-mechanics-or-formats',
      severity: 'error',
      comment: 'Core ruleset code cannot depend on mechanic packs or format profiles.',
      from: { path: '^packages/rulesets/src/core/' },
      to: { path: '^packages/rulesets/src/(mechanics|formats)/' },
    },
    {
      name: 'packages-must-not-import-apps',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'client-and-admin-must-not-import-server-or-pipeline-or-db',
      severity: 'error',
      from: { path: '^apps/(client|admin)/' },
      to: { path: '^apps/server/|packages/(engine|pipeline|testkit)/|better-sqlite3|drizzle-orm|@google/genai|sharp|^node:' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
};
