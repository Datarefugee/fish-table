import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

/** A session expires after this long unused; shot_requests are kept this long. */
export const RETENTION = '30 days';

// Postgres bigint arrives as a string. Convert it, but never lose precision silently.
pg.types.setTypeParser(pg.types.builtins.INT8, (text) => {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new Error(`bigint out of safe range: ${text}`);
  return value;
});

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('Set DATABASE_URL, e.g. postgres://user:password@localhost:5432/fish_cannon');
  const pool = new pg.Pool({ connectionString });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (err) => console.error('Idle Postgres connection failed:', err.message));
  return pool;
}

/** Runs `fn` in one transaction: commits if it returns, rolls back if it throws. */
export async function transaction(pool, fn) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch((e) => { broken = e; });
    throw err;
  } finally {
    client.release(broken);
  }
}

export async function applySchema(pool) {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await transaction(pool, async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext('fish-cannon-schema'))");
    await db.query(sql);
  });
}

/** Current balance, and the ledger row it comes from (0 if the player has none). */
export async function getBalance(db, playerId) {
  const { rows } = await db.query(
    'SELECT id AS ledger_id, balance_after AS balance FROM ledger WHERE player_id = $1 ORDER BY id DESC LIMIT 1',
    [playerId],
  );
  return rows[0] ?? { ledger_id: 0, balance: 0 };
}

/** Adds one ledger row and returns the balance after it, which a trigger computes (see schema.sql). */
export async function addToLedger(db, playerId, delta, kind, note, adminId = null) {
  const { rows } = await db.query(
    `INSERT INTO ledger (player_id, delta, kind, note, admin_id) VALUES ($1, $2, $3, $4, $5)
     RETURNING id AS ledger_id, balance_after AS balance`,
    [playerId, delta, kind, note, adminId],
  );
  return rows[0];
}

// With SESSION_SECRET set, a copy of the database alone cannot be used to check or
// forge a token, and changing the secret logs everyone out. index.js insists on it in production.
const SECRET = process.env.SESSION_SECRET;
export const hashToken = (token) => (SECRET ? createHmac('sha256', SECRET) : createHash('sha256')).update(token).digest('hex');

/** Returns the raw token. Only its hash is stored, so it cannot be recovered later. */
export async function createSession(db, playerId) {
  const token = randomBytes(32).toString('base64url');
  await db.query('INSERT INTO sessions (token, player_id) VALUES ($1, $2)', [hashToken(token), playerId]);
  return token;
}
