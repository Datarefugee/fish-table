import { createPlayer, validCredentials } from './app.js';
import { transaction } from './db.js';
import { checkPassword, hashPassword } from './password.js';

/**
 * Makes `username` an admin with this password, creating the account if needed.
 * Runs on every boot. If anything had to change, the account's old sessions end,
 * so whoever held the name or the old password is logged out.
 */
export async function ensureAdmin(pool, username, password) {
  if (!validCredentials(username, password)) {
    throw new Error('ADMIN_USERNAME needs 3 to 32 letters, numbers, - or _, and ADMIN_PASSWORD 8 to 200 characters');
  }
  const hash = await hashPassword(password);
  return transaction(pool, async (db) => {
    const created = await createPlayer(db, username, hash);
    const { rows: [player] } = await db.query(
      'SELECT id, password_hash, is_admin FROM players WHERE lower(username) = lower($1) FOR UPDATE',
      [username],
    );
    if (player.is_admin && await checkPassword(password, player.password_hash)) return 'unchanged';
    await db.query('UPDATE players SET password_hash = $2, is_admin = true WHERE id = $1', [player.id, hash]);
    await db.query('DELETE FROM sessions WHERE player_id = $1', [player.id]);
    return created ? 'created' : 'updated, old sessions ended';
  });
}
