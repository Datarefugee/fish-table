import { ensureAdmin } from './admin.js';
import { createApp } from './app.js';
import { backupConfig, startDailyBackup } from './backup.js';
import { startDailyCleanup } from './cleanup.js';
import { applySchema, createPool } from './db.js';

const port = Number(process.env.PORT ?? 3000);
// Local only unless told otherwise.
const host = process.env.HOST ?? '127.0.0.1';

// Fail the deploy, not the players: settings are checked before anything starts.
const { NODE_ENV, SESSION_SECRET = '', DATABASE_URL, ADMIN_USERNAME = 'admin', ADMIN_PASSWORD } = process.env;
if (NODE_ENV === 'production' && SESSION_SECRET.length < 32) {
  throw new Error('Set SESSION_SECRET to at least 32 random characters, e.g. from: openssl rand -hex 32');
}
const backups = backupConfig();

const pool = createPool();
await applySchema(pool);
if (ADMIN_PASSWORD) console.log(`Admin account "${ADMIN_USERNAME}": ${await ensureAdmin(pool, ADMIN_USERNAME, ADMIN_PASSWORD)}`);
const stopCleanup = startDailyCleanup(pool);
const stopBackup = backups ? startDailyBackup(backups, DATABASE_URL) : () => {};
if (!backups) console.warn('Backups are OFF: no BACKUP_* settings');

const server = createApp(pool).listen(port, host, (err) => {
  if (err) throw err;
  console.log(`API listening on http://${host}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopCleanup();
    stopBackup();
    server.close(() => pool.end());
  });
}
