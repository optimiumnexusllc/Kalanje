import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminDb, adminPool, appPool } from './index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const migrationsFolder = path.resolve(here, '../../drizzle');

/** Les migrations s'exécutent avec le rôle propriétaire. */
export async function runMigrations() {
  await migrate(adminDb, { migrationsFolder });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations()
    .then(() => { console.log('✔ Migrations appliquées'); return Promise.all([adminPool.end(), appPool.end()]); })
    .catch((e) => { console.error(e); process.exit(1); });
}
