// Per-session reconciliation, shown on /admin and by: npm run report [-- username]
// A session is one log-in. Covers the newest 200, for one player or for everyone.
import { pathToFileURL } from 'node:url';
import { applySchema, createPool } from './db.js';
import { BET_STEPS, CALIBRATION, MULTIPLIERS, RTP } from './rules.js';

const MAX_SIGMA = 3;
/** Shorter sessions are never flagged. */
const MIN_SHOTS = 50;
/** Below this, one lucky dragon can pass MAX_SIGMA, so a flag means little. */
const FEW_SHOTS = 500;

const prizes = Object.values(MULTIPLIERS);
/** Per shot, in bets: how widely honest results scatter around RTP. */
const variance = CALIBRATION.map(({ returnShare }) => RTP * returnShare.reduce((v, h, i) => v + h * prizes[i], 0) - RTP ** 2);

export async function sessionReport(pool, username = null) {
  const perStep = BET_STEPS.map((_, i) => `count(*) FILTER (WHERE bet = $${i + 2}) AS n${i}`).join(', ');
  const { rows } = await pool.query(
    `SELECT s.session_id, p.username, min(s.created_at) AS started, max(s.created_at) AS last_shot, count(*) AS shots,
            count(*) FILTER (WHERE hit) AS hits, sum(bet)::bigint AS staked, sum(win)::bigint AS won, ${perStep}
     FROM shots s JOIN players p ON p.id = s.player_id
     WHERE $1::text IS NULL OR lower(p.username) = lower($1)
     GROUP BY s.session_id, p.username ORDER BY s.session_id DESC LIMIT 200`,
    [username, ...BET_STEPS],
  );
  return rows.map((r) => {
    const n = BET_STEPS.map((_, i) => r[`n${i}`]);
    const measuredReturn = r.won / r.staked;
    const difference = measuredReturn - RTP;
    // One standard deviation of the session's return, bigger bets weighing more.
    const sigma = Math.sqrt(n.reduce((v, k, i) => v + k * BET_STEPS[i] ** 2 * variance[i], 0)) / r.staked;
    const sigmas = difference / sigma;
    return {
      session: r.session_id, player: r.username, started: r.started, lastShot: r.last_shot, shots: r.shots,
      hitRate: r.hits / r.shots,
      expectedHitRate: n.reduce((v, k, i) => v + k * CALIBRATION[i].hitRate, 0) / r.shots,
      measuredReturn, difference, sigmas,
      flag: r.shots < MIN_SHOTS || Math.abs(sigmas) <= MAX_SIGMA ? null : sigmas > 0 ? 'high' : 'low',
      fewShots: r.shots < FEW_SHOTS,
    };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = createPool();
  try {
    await applySchema(pool);
    const pct = (v) => `${(v * 100).toFixed(1)}%`;
    const rows = await sessionReport(pool, process.argv[2]);
    if (!rows.length) console.log('No shots yet.');
    else console.table(rows.map((r) => ({
      session: r.session, player: r.player, started: r.started.toISOString().slice(0, 16).replace('T', ' '), shots: r.shots,
      'hit rate': pct(r.hitRate), expected: pct(r.expectedHitRate), return: r.measuredReturn.toFixed(3),
      [`vs ${RTP}`]: r.difference.toFixed(3), sigmas: r.sigmas.toFixed(1),
      flag: r.flag ? `${r.flag}${r.fewShots ? ' (few shots)' : ''}` : '',
    })));
  } finally {
    await pool.end();
  }
}
