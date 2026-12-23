import pg from '../apps/frontend/node_modules/pg/lib/index.js';
import { databaseConfig } from '../apps/frontend/server/database-config.js';
import { readFile } from 'node:fs/promises';

// Vercel runs this after every build (apps/frontend/vercel.json). Only a production
// deploy may touch the live database; a failure here stops that deploy from going live.
if (process.argv.includes('--on-deploy') && process.env.VERCEL_ENV !== 'production') {
  console.log('Not a production deploy: database left alone');
} else {
  await migrate().catch(error => {
    // The whole error can hold the connection URL or rows, and this ends up in build logs.
    console.error('Postgres schema not applied:', error.code ?? '', error.message);
    process.exitCode = 1;
  });
}

async function migrate() {
  if (!/^postgres(ql)?:/.test(process.env.DATABASE_URL ?? '')) throw new Error('Set DATABASE_URL to a Postgres connection URL');
  const schema = await readFile(new URL('../apps/frontend/server/schema.sql', import.meta.url), 'utf8');
  // The client limits stop a silent server from hanging the deploy.
  const client = new pg.Client({ ...databaseConfig(process.env.DATABASE_URL), connectionTimeoutMillis: 15_000, query_timeout: 60_000 });
  try {
    await client.connect();
    // Sent as one request, so a deploy killed halfway cannot leave live tables locked.
    // Two deploys at once take turns. A busy table makes the update give up before live
    // requests, queued behind it, reach their own 10 second limit (database.js).
    await client.query(`BEGIN;
      SET LOCAL statement_timeout = '30s';
      SELECT pg_advisory_xact_lock(hashtext('wadi schema'));
      SET LOCAL lock_timeout = '5s';
      ${schema}
      COMMIT;`);
    console.log('Postgres schema applied');
  } finally {
    await client.end();
  }
}
