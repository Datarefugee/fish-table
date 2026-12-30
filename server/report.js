// Per-session report: npm run report [-- username]
// A session is one log-in. Shows its newest 50 sessions, for one player or for everyone.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BET_STEPS, MULTIPLIERS } from './app.js';
import { createPool } from './db.js';

const TARGET = 0.95;
/** Too few shots say nothing: one lucky dragon swings the return a long way. */
const MIN_SHOTS = 500;
const LIMIT_SE = 4;
/** Only too high is odd: honest players who aim loosely hit far less than the calibrated player. */
const MAX_HIT_RATE_DIFF = 0.05;

const calibration = JSON.parse(readFileSync(new URL('../src/calibration.json', import.meta.url), 'utf8')).steps;
const prizes = Object.values(MULTIPLIERS);
/** Per shot, in bets: how widely honest results scatter around TARGET. */
const variance = calibration.map(({ returnShare }) => TARGET * returnShare.reduce((v, h, i) => v + h * prizes[i], 0) - TARGET ** 2);

export async function sessionReport(pool, username = null) {
  const perStep = BET_STEPS.map((_, i) => `count(*) FILTER (WHERE hit IS NOT NULL AND bet = $${i + 2}) AS n${i}`).join(', ');
  const { rows } = await pool.query(
    `SELECT s.session_id, p.username, min(s.created_at) AS started, count(*) AS shots,
            count(*) FILTER (WHERE hit IS NULL) AS unreported,
            count(*) FILTER (WHERE hit) AS hits,
            coalesce(sum(bet) FILTER (WHERE hit IS NOT NULL), 0)::bigint AS staked,
            coalesce(sum(bet * CASE species ${Object.entries(MULTIPLIERS).map(([s, m]) => `WHEN '${s}' THEN ${m}`).join(' ')} END)
              FILTER (WHERE captured), 0)::bigint AS won,
            ${perStep}
     FROM shots s JOIN players p ON p.id = s.player_id
     WHERE $1::text IS NULL OR lower(p.username) = lower($1)
     GROUP BY s.session_id, p.username ORDER BY s.session_id DESC LIMIT 50`,
    [username, ...BET_STEPS],
  );
  return rows.map((r) => {
    const n = BET_STEPS.map((_, i) => r[`n${i}`]);
    const reported = r.shots - r.unreported;
    const base = { session: r.session_id, player: r.username, started: r.started, shots: r.shots, unreported: r.unreported };
    if (!reported) return { ...base, hitRate: null, expectedHitRate: null, measuredReturn: null, difference: null, luck: null, check: '' };
    const hitRate = r.hits / reported;
    const expectedHitRate = n.reduce((v, k, i) => v + k * calibration[i].hitRate, 0) / reported;
    const measuredReturn = r.won / r.staked;
    const difference = measuredReturn - TARGET;
    // One standard error of the return, bigger bets weighing more.
    const luck = Math.sqrt(n.reduce((v, k, i) => v + k * BET_STEPS[i] ** 2 * variance[i], 0)) / r.staked;
    const odd = [
      difference > LIMIT_SE * luck && 'return too high',
      hitRate - expectedHitRate > MAX_HIT_RATE_DIFF && 'hit rate too high',
    ].filter(Boolean);
    return { ...base, hitRate, expectedHitRate, measuredReturn, difference, luck, check: reported < MIN_SHOTS ? 'too few shots' : odd.join(', ') || 'ok' };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = createPool();
  try {
    const pct = (v) => (v === null ? '-' : `${(v * 100).toFixed(1)}%`);
    const num = (v) => (v === null ? '-' : v.toFixed(3));
    const rows = await sessionReport(pool, process.argv[2]);
    if (!rows.length) console.log('No shots yet.');
    else console.table(rows.map((r) => ({
      session: r.session, player: r.player, started: r.started.toISOString().slice(0, 16).replace('T', ' '),
      shots: r.shots, unreported: r.unreported, 'hit rate': pct(r.hitRate), expected: pct(r.expectedHitRate),
      return: num(r.measuredReturn), [`vs ${TARGET}`]: num(r.difference), 'normal luck ±': num(r.luck), check: r.check,
    })));
  } finally {
    await pool.end();
  }
}
