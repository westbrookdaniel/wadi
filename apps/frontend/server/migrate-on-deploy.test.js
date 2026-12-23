import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { testDatabase } from './test-database.js';

const script = fileURLToPath(new URL('../../../scripts/migrate-postgres.mjs', import.meta.url));
const migrate = env => promisify(execFile)(process.execPath, [script, '--on-deploy'], { env: { PATH: process.env.PATH, ...env } });

test('Vercel updates the database after a successful build', async () => {
  const { buildCommand } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(buildCommand, 'pnpm build && node ../../scripts/migrate-postgres.mjs --on-deploy');
});

test('preview and local builds leave the database alone', async t => {
  const DATABASE_URL = await testDatabase(t);
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  await db.query('ALTER TABLE user_settings DROP COLUMN auto_playback_json');
  for (const env of [{ VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'development' }, {}])
    assert.match((await migrate({ DATABASE_URL, ...env })).stdout, /database left alone/);
  await assert.rejects(db.query('SELECT auto_playback_json FROM user_settings'), { code: '42703' });
});

test('simultaneous production deploys add what is missing and keep existing data', async t => {
  const DATABASE_URL = await testDatabase(t);
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  await db.query('ALTER TABLE user_settings DROP COLUMN auto_playback_json');
  await db.query("INSERT INTO users (id, email, password_hash) VALUES ('viewer', 'viewer@example.test', 'unused')");
  await db.query("INSERT INTO profiles (id, user_id, name) VALUES ('profile', 'viewer', 'Viewer')");
  await db.query("INSERT INTO user_settings (user_id, profile_id) VALUES ('viewer', 'profile')");
  await Promise.all([1, 2, 3].map(() => migrate({ DATABASE_URL, VERCEL_ENV: 'production' })));
  assert.deepEqual((await db.query('SELECT user_id, auto_playback_json FROM user_settings')).rows, [{ user_id: 'viewer', auto_playback_json: '{}' }]);
});

test('a production deploy stops when the database cannot be updated', async () => {
  await assert.rejects(migrate({ VERCEL_ENV: 'production' }), /Set DATABASE_URL/);
  await assert.rejects(migrate({ VERCEL_ENV: 'production', DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' }), /ECONNREFUSED/);
});

test('a busy table stops the deploy and leaves nothing half done', async t => {
  const DATABASE_URL = await testDatabase(t);
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  t.after(() => db.end());
  await db.query('ALTER TABLE watch_states DROP COLUMN last_stream_url');
  await db.query('BEGIN; SELECT id FROM users');
  await assert.rejects(migrate({ VERCEL_ENV: 'production', DATABASE_URL }), /lock timeout/);
  await db.query('COMMIT');
  await assert.rejects(db.query('SELECT last_stream_url FROM watch_states'), { code: '42703' });
});

test('a failed deploy does not print the connection URL', async () => {
  const DATABASE_URL = 'postgres://wadi:synthetic-password@127.0.0.1:notaport/none';
  await assert.rejects(migrate({ VERCEL_ENV: 'production', DATABASE_URL, DATABASE_SSL_CA: 'synthetic' }), ({ stdout, stderr }) => {
    assert.match(stderr, /Invalid URL/);
    assert.doesNotMatch(stdout + stderr, /synthetic-password/);
    return true;
  });
});
