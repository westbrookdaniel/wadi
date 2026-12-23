import pg from '../apps/frontend/node_modules/pg/lib/index.js';
import { databaseConfig } from '../apps/frontend/server/database-config.js';

// node scripts/set-role.mjs <email> admin|member
// Changes one existing, verified account in the database named by DATABASE_URL.
class Refusal extends Error {}
let saving = false;
const [email, role, ...extra] = process.argv.slice(2);
try {
  if (!email || !['admin', 'member'].includes(role) || extra.length) throw new Refusal('Usage: node scripts/set-role.mjs <email> admin|member');
  if (!/^postgres(ql)?:/.test(process.env.DATABASE_URL ?? '')) throw new Refusal('Set DATABASE_URL to a Postgres connection URL.');
  console.log(await setRole(email.trim().toLowerCase(), role));
} catch (error) {
  // Any other message can name the server, so only its code is shown.
  console.error(saving ? 'The connection was lost while saving. Run this again to see whether it changed.'
    : `Nothing changed. ${error instanceof Refusal ? error.message
      : error.code === '42703' ? 'This database has no roles yet. Deploy this version first.'
      : `The database could not be updated (${error.code ?? 'no reason given'}).`}`);
  process.exitCode = 1;
}

async function setRole(address, next) {
  const client = new pg.Client({ ...databaseConfig(process.env.DATABASE_URL), connectionTimeoutMillis: 15_000, query_timeout: 30_000 });
  // A lost connection also rejects the query under way, which reports it. Unhandled, this event would end the script with a stack trace.
  client.on('error', () => {});
  try {
    await client.connect();
    await client.query('BEGIN');
    const { rows: [account] } = await client.query('SELECT id,role,email_verified_at FROM users WHERE email=$1 FOR UPDATE', [address]);
    if (!account) throw new Refusal(`No account uses ${address}.`);
    if (!account.email_verified_at) throw new Refusal(`${address} has not verified its email yet.`);
    if (account.role === next) return `Nothing changed. ${address} is already ${next === 'admin' ? 'an admin' : 'a member'}.`;
    await client.query('UPDATE users SET role=$1 WHERE id=$2', [next, account.id]);
    saving = true;
    await client.query('COMMIT');
    return `${address} changed from ${account.role} to ${next}.`;
  } finally {
    // Closing without a commit undoes everything.
    await client.end().catch(() => {});
  }
}
