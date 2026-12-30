// Lets a player open /admin: npm run make-admin -- username   (add --remove to undo)
import { applySchema, createPool } from './db.js';

const [username, flag] = process.argv.slice(2);
const pool = createPool();
try {
  await applySchema(pool);
  const { rowCount } = await pool.query('UPDATE players SET is_admin = $2 WHERE lower(username) = lower($1)', [username ?? '', flag !== '--remove']);
  console.log(rowCount ? `${username} ${flag === '--remove' ? 'is no longer' : 'is now'} an admin` : 'No such player. Create the account in the game first.');
  if (!rowCount) process.exitCode = 1;
} finally {
  await pool.end();
}
