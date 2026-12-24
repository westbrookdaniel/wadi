import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { testDatabase } from './test-database.js';

test('schema upgrades existing playback settings and preserves saved overrides when reapplied', async t => {
  const db = new pg.Client({ connectionString: await testDatabase(t) });
  await db.connect();
  t.after(() => db.end());
  // Recreate the settings shape used before profile playback defaults existed.
  await db.query('ALTER TABLE user_settings DROP COLUMN auto_playback_json, DROP COLUMN subtitle_style_json, DROP COLUMN skip_segments_enabled');
  await db.query('ALTER TABLE addons DROP COLUMN last_failed_at, DROP COLUMN last_error');
  await db.query("INSERT INTO users (id, email, password_hash) VALUES ('viewer', 'viewer@example.test', 'unused')");
  await db.query("INSERT INTO profiles (id, user_id, name) VALUES ('profile', 'viewer', 'Viewer')");
  await db.query("INSERT INTO user_settings (user_id, profile_id, playback_prefs_json) VALUES ('viewer', 'profile', '{\"stream_action\":\"internal\"}')");
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
  const { rows: [settings] } = await db.query('SELECT auto_playback_json, playback_prefs_json FROM user_settings');
  assert.equal(settings.auto_playback_json, '{}');
  assert.deepEqual(JSON.parse(settings.playback_prefs_json), { stream_action: 'internal' });
  const { rows: [added] } = await db.query('SELECT subtitle_style_json, skip_segments_enabled FROM user_settings');
  assert.deepEqual(added, { subtitle_style_json: '{}', skip_segments_enabled: null });
  await db.query('SELECT last_failed_at, last_error FROM addons');
  await assert.rejects(db.query('UPDATE user_settings SET auto_playback_json = NULL'), { code: '23502' });
  const override = JSON.stringify({ preferredResolution: 720 });
  await db.query('UPDATE user_settings SET auto_playback_json = $1', [override]);
  await db.query("UPDATE user_settings SET skip_segments_enabled = FALSE, subtitle_style_json = '{\"subtitle_size\":2}'");
  await db.query(schema);
  assert.equal((await db.query('SELECT auto_playback_json FROM user_settings')).rows[0].auto_playback_json, override);
  const { rows: [kept] } = await db.query('SELECT subtitle_style_json, skip_segments_enabled FROM user_settings');
  assert.deepEqual(kept, { subtitle_style_json: '{"subtitle_size":2}', skip_segments_enabled: false });
});

test('invites are added beside a running previous release, and reapplying keeps them', async t => {
  const db = new pg.Client({ connectionString: await testDatabase(t) });
  await db.connect();
  t.after(() => db.end());
  // The shape the previous release left behind, with a sign-up under way.
  await db.query('DROP TABLE invites; ALTER TABLE email_verifications DROP COLUMN invite_id; ALTER TABLE users DROP COLUMN role');
  const previous = id => db.query("INSERT INTO email_verifications(id,email,password_hash,user_id,code_hash,expires_at,sent_at) VALUES($1,$1,'unused',NULL,'unused','2100','2026') ON CONFLICT(email) DO UPDATE SET id=excluded.id", [id]);
  await previous('before');
  await db.query("INSERT INTO users (id, email, password_hash) VALUES ('owner', 'owner@example.test', 'unused')");
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
  await previous('after');
  assert.deepEqual((await db.query('SELECT id,invite_id FROM email_verifications ORDER BY id')).rows, [{ id: 'after', invite_id: null }, { id: 'before', invite_id: null }]);
  assert.equal((await db.query('SELECT role FROM users')).rows[0].role, 'member', 'nobody becomes an admin by updating');
  await db.query("UPDATE users SET role='admin'");
  await db.query("INSERT INTO invites(id,code,user_id,joined,max_joins) VALUES('invite','CODE','owner',1,1)");
  await db.query(schema);
  assert.equal((await db.query('SELECT joined FROM invites')).rows[0].joined, 1);
  assert.equal((await db.query('SELECT role FROM users')).rows[0].role, 'admin');
  await assert.rejects(db.query('UPDATE invites SET joined=2'), { code: '23514' });
});

test('password resets are added beside a running previous release, and reapplying keeps them', async t => {
  const db = new pg.Client({ connectionString: await testDatabase(t) });
  await db.connect();
  t.after(() => db.end());
  await db.query('DROP TABLE password_resets');
  await db.query("INSERT INTO users (id, email, password_hash) VALUES ('owner', 'owner@example.test', 'unused')");
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
  await db.query("INSERT INTO password_resets(id,user_id,code_hash,expires_at) VALUES('code','owner','unused','2100')");
  await db.query(schema);
  assert.deepEqual((await db.query('SELECT user_id,attempts FROM password_resets')).rows, [{ user_id: 'owner', attempts: 0 }]);
  await db.query("DELETE FROM users WHERE id='owner'");
  assert.equal((await db.query('SELECT 1 FROM password_resets')).rows.length, 0);
});

test('the bell is added beside a running previous release, and reapplying keeps it', async t => {
  const db = new pg.Client({ connectionString: await testDatabase(t) });
  await db.connect();
  t.after(() => db.end());
  await db.query('DROP TABLE cleared_episodes; ALTER TABLE user_settings DROP COLUMN new_episodes_opened_at');
  await db.query("INSERT INTO users (id, email, password_hash) VALUES ('owner', 'owner@example.test', 'unused')");
  await db.query("INSERT INTO profiles (id, user_id, name) VALUES ('profile', 'owner', 'Owner')");
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
  await db.query("INSERT INTO user_settings (user_id, profile_id) VALUES ('owner', 'profile')");
  assert.equal((await db.query('SELECT new_episodes_opened_at AS at FROM user_settings')).rows[0].at, null);
  await db.query("UPDATE user_settings SET new_episodes_opened_at='2026'; INSERT INTO cleared_episodes VALUES('profile','show','video','2026')");
  await db.query(schema);
  assert.equal((await db.query('SELECT new_episodes_opened_at AS at FROM user_settings')).rows[0].at, '2026');
  assert.equal((await db.query('SELECT 1 FROM cleared_episodes')).rows.length, 1);
});
