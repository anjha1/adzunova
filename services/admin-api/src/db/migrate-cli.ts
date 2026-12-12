import { Pool } from 'pg';
import { loadConfig } from '../config';
import { runMigrations } from './migrate';

async function main() {
  const config = loadConfig();
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is required to run staff schema migrations.');
  }

  const pool = new Pool({ connectionString: config.databaseUrl });
  try {
    const applied = await runMigrations(pool);
    console.log('[admin-api:migrate] Applied migrations:', applied.length ? applied : 'none (up to date)');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[admin-api:migrate] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
