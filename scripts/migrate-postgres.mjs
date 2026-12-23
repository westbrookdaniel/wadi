import pg from '../apps/frontend/node_modules/pg/lib/index.js';
import { databaseConfig } from '../apps/frontend/server/database-config.js';
import { readFile } from 'node:fs/promises';

// Vercel runs this after every build (apps/frontend/vercel.json). Only a production
// deploy may touch the live database; a failure here stops that deploy from going live.
if (process.argv.includes('--on-deploy') && process.env.VERCEL_ENV !== 'production') {
  console.log('Not a production deploy: database left alone');
} else {
  await migrate();
}

async function migrate() {
  if (!/^postgres(ql)?:/.test(process.env.DATABASE_URL ?? '')) throw new Error('Set DATABASE_URL to a Postgres connection URL');
  const client = new pg.Client(databaseConfig(process.env.DATABASE_URL));
  await client.connect();
  try {
    await client.query('BEGIN');
    // Two deploys at once take turns.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('wadi schema'))");
    // Give up rather than hold live requests behind a busy table.
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query(await readFile(new URL('../apps/frontend/server/schema.sql', import.meta.url), 'utf8'));
    await client.query('COMMIT');
    console.log('Postgres schema applied');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}
