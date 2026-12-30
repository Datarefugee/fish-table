// Creates the test player with 100000 coins and prints a password and a token.
// Running it again resets the balance (through the ledger) and prints new ones.
import { randomBytes } from 'node:crypto';
import { addToLedger, applySchema, createPool, createSession, getBalance, transaction } from './db.js';
import { hashPassword } from './password.js';

const USERNAME = 'test_player';
const COINS = 100_000;

const pool = createPool();
try {
  await applySchema(pool);
  const password = randomBytes(9).toString('base64url');
  const hash = await hashPassword(password);
  const token = await transaction(pool, async (db) => {
    const { rows: [player] } = await db.query(
      `INSERT INTO players (username, password_hash) VALUES ($1, $2)
       ON CONFLICT (lower(username)) DO UPDATE SET password_hash = excluded.password_hash RETURNING id`,
      [USERNAME, hash],
    );
    const delta = COINS - (await getBalance(db, player.id)).balance;
    if (delta !== 0) await addToLedger(db, player.id, delta, 'adjust', 'seed: test balance');
    return createSession(db, player.id);
  });
  console.log(`username: ${USERNAME} (${COINS} coins)\npassword: ${password}\ntoken: ${token}`);
} finally {
  await pool.end();
}
