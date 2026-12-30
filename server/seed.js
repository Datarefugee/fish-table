// Creates the test player with a 100000-cent balance and prints a token.
// Running it again resets the balance (through the ledger) and prints a new token.
import { applySchema, createPool, createSession, getBalance, transaction } from './db.js';

const USERNAME = 'test_player';
const BALANCE = 100_000;

const pool = createPool();
try {
  await applySchema(pool);
  const token = await transaction(pool, async (db) => {
    await db.query('INSERT INTO players (username) VALUES ($1) ON CONFLICT DO NOTHING', [USERNAME]);
    const { rows: [player] } = await db.query(
      'SELECT id FROM players WHERE lower(username) = $1 FOR UPDATE',
      [USERNAME],
    );
    const delta = BALANCE - (await getBalance(db, player.id));
    if (delta !== 0) {
      await db.query(
        "INSERT INTO ledger (player_id, delta_cents, kind, note) VALUES ($1, $2, 'adjust', 'seed: test balance')",
        [player.id, delta],
      );
    }
    return createSession(db, player.id);
  });
  console.log(`${USERNAME}: ${BALANCE} cents\ntoken: ${token}`);
} finally {
  await pool.end();
}
