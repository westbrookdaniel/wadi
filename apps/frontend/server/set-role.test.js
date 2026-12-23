import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { testDatabase } from './test-database.js';

const script = fileURLToPath(new URL('../../../scripts/set-role.mjs', import.meta.url));
const setRole = (DATABASE_URL, ...args) => new Promise(resolve => execFile(process.execPath, [script, ...args], { env: { PATH: process.env.PATH, ...(DATABASE_URL ? { DATABASE_URL } : {}) } },
  (error, stdout, stderr) => resolve({ code: error?.code ?? 0, output: (stdout + stderr).trim() })));

test('set-role changes exactly one existing, verified account', async t => {
  const url = await testDatabase(t), db = new pg.Client({ connectionString: url });
  await db.connect(); t.after(() => db.end());
  await db.query("INSERT INTO users(id,email,password_hash,email_verified_at) VALUES('a','sam@example.com','unused','2026'),('b','sam@example.co','unused','2026'),('c','new@example.com','unused',NULL)");
  const roles = async () => (await db.query('SELECT role FROM users ORDER BY id')).rows.map(row => row.role).join();
  assert.deepEqual(await setRole(url, ' Sam@Example.com ', 'admin'), { code: 0, output: 'sam@example.com changed from member to admin.' });
  assert.equal(await roles(), 'admin,member,member');
  assert.deepEqual(await setRole(url, 'sam@example.com', 'admin'), { code: 0, output: 'Nothing changed. sam@example.com is already an admin.' });
  assert.deepEqual(await setRole(url, 'sam@example', 'member'), { code: 1, output: 'Nothing changed. No account uses sam@example.' });
  assert.deepEqual(await setRole(url, '%', 'member'), { code: 1, output: 'Nothing changed. No account uses %.' });
  assert.deepEqual(await setRole(url, 'new@example.com', 'admin'), { code: 1, output: 'Nothing changed. new@example.com has not verified its email yet.' });
  for (const args of [[], ['sam@example.com'], ['sam@example.com', 'owner'], ['sam@example.com', 'member', 'more']]) {
    const { code, output } = await setRole(url, ...args); assert.equal(code, 1); assert.match(output, /^Nothing changed\. Usage: /);
  }
  assert.equal(await roles(), 'admin,member,member');
  assert.deepEqual(await setRole(url, 'sam@example.com', 'member'), { code: 0, output: 'sam@example.com changed from admin to member.' });
  assert.equal(await roles(), 'member,member,member');
});

test('set-role never prints connection details', async () => {
  for (const [url, reason] of [['postgres://wadi:synthetic-password@127.0.0.1:1/none', /\(ECONNREFUSED\)/], ['postgres://wadi:synthetic-password@127.0.0.1:notaport/none', /could not be updated/], [undefined, /Set DATABASE_URL/]]) {
    const { code, output } = await setRole(url, 'sam@example.com', 'admin');
    assert.equal(code, 1); assert.match(output, reason); assert.doesNotMatch(output, /synthetic-password|127\.0\.0\.1|notaport|none/);
  }
});
