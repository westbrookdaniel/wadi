import { attachDatabasePool } from '@vercel/functions';
import pg from 'pg';
import { databaseConfig } from './database-config.js';
import { logFault } from './log.js';

// Together they end a stuck request before Vercel does, after 30 seconds, so it is answered and logged. Postgres stops
// a statement first; query_timeout is for when the server has gone silent. The last one frees the locks of an instance
// that was suspended halfway. Only the app's pool has these: scripts open their own connections.
const LIMITS = { connectionTimeoutMillis: 10000, statement_timeout: 15000, query_timeout: 18000, idle_in_transaction_session_timeout: 30000 };

// Small pool per warm Vercel instance. Use a pooled Railway URL for larger deployments.
export function createDatabase(connectionString, limits) {
  if (!connectionString || !/^postgres(ql)?:/.test(connectionString)) throw new Error('DATABASE_URL must be a PostgreSQL connection URL');
  const pool = new pg.Pool({ ...databaseConfig(connectionString), max: 3, idleTimeoutMillis: 10000, allowExitOnIdle: true, ...LIMITS, ...limits });
  // A connection that drops while nobody uses it. The pool replaces it, but without a listener this ends the process.
  pool.on('error', error => logFault(error, { event: 'idle database connection lost', request: null }));
  // Keeps a Vercel instance awake until its idle connections are closed. Does nothing elsewhere.
  attachDatabasePool(pool);
  const adapter = client => {
    const query = (sql, args) => {
      let index = 0;
      return client.query(sql.replace(/\?/g, () => `$${++index}`), args);
    };
    return {
      get: async (sql, ...args) => (await query(sql, args)).rows[0],
      all: async (sql, ...args) => (await query(sql, args)).rows,
      run: async (sql, ...args) => { await query(sql, args); },
    };
  };
  return { ...adapter(pool), close: () => pool.end(), transaction: async callback => {
    const client = await pool.connect();
    let broken;
    // The pool only listens while a connection is idle. A query on a lost one fails by itself, so that reports it.
    const lost = error => { broken = error; };
    client.on('error', lost);
    try { await client.query('BEGIN'); const value = await callback(adapter(client)); await client.query('COMMIT'); return value; }
    // The first error says what went wrong. A connection that can't roll back soon is thrown away, which undoes it too:
    // one that has gone silent has already used up most of the request's time.
    catch (error) { await client.query({ text: 'ROLLBACK', query_timeout: 1000 }).catch(lost); throw error; }
    finally { client.off('error', lost); client.release(broken); }
  } };
}
