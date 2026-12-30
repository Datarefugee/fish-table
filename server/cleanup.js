import { RETENTION } from './db.js';

const DAY = 24 * 60 * 60 * 1000;

/** Deletes expired sessions and old idempotency records. */
export async function cleanup(pool) {
  const sessions = await pool.query('DELETE FROM sessions WHERE last_seen <= now() - $1::interval', [RETENTION]);
  const requests = await pool.query('DELETE FROM shot_requests WHERE created_at <= now() - $1::interval', [RETENTION]);
  return { sessions: sessions.rowCount, shotRequests: requests.rowCount };
}

/** Runs cleanup now and then once a day. Returns a function that stops it. */
export function startDailyCleanup(pool) {
  const run = () => cleanup(pool).then(
    (n) => console.log(`Cleanup: removed ${n.sessions} expired sessions, ${n.shotRequests} old shot requests`),
    (err) => console.error('Cleanup failed, will retry tomorrow:', err.message),
  );
  void run();
  const timer = setInterval(run, DAY);
  return () => clearInterval(timer);
}
