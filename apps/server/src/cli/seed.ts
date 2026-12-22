import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase, seedDatabase } from '@vanguard/pipeline';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const dbPath = process.env['SQLITE_PATH'] ?? path.join(repoRoot, 'data', 'vanguard.db');
const db = createDatabase(dbPath);
seedDatabase(db);
console.log(`Seeded SQLite database at ${dbPath}`);
