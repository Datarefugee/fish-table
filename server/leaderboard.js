// Daily and weekly leaderboards, worked out from the stored shots. The game sends no scores.
import { createHash } from 'node:crypto';
import { BET_STEPS, HP, MULTIPLIERS, RTP, VARIANCE } from './rules.js';

/** A day's score is the most points caught in this many shots in a row. */
export const RUN = 50;
/** A week's score adds up this many of a player's best days. */
export const BEST_DAYS = 5;
export const SHOWN = 10;
/** Places only real players can take. While nobody has them, they show as open. */
const REAL_ONLY = 3;
const MAX_BOTS = 4;
/** With this many real players on a board, its bots are gone. */
export const ENOUGH_PLAYERS = 10;
/** Half of ordinary players beat the upper end within about 200 shots (measured in the simulator). */
const BOT_SCORES = [30, 80];
const BOT_NAMES = ['tidewalker', 'mr_barnacle', 'kelpie22', 'saltyfinn', 'coralee', 'deepdive_dan', 'old_anchor', 'bubbles44', 'reefrunner', 'captn_moss', 'sandy_jo', 'driftwood7', 'pearl_ivy', 'nettle', 'gullwing', 'hookline', 'marlo_b', 'seafoam', 'tuck_n_tide', 'wavey_gray', 'brine', 'lil_urchin', 'moonjelly', 'anchovy_al'];
/** Each bot plays only 3 days a week, so that a player who starts late can still pass its week. */
const BOT_ROUTINE = [0, 2, 4];
const BOTS = 8; // with that routine, 3 or 4 of them on any day
/**
 * Days luckier than this, in standard deviations, are kept off the boards, because
 * the server has only the browser's word for a catch. Honest play practically never
 * gets there. It counts whole days, so logging in again does not get around it.
 */
const TOO_LUCKY = 5;
/** Shorter days are judged as if they had this many shots. Otherwise two good catches early on would look like too much. */
const FEW_SHOTS = 60;
/**
 * The day's first catch of the biggest prize is left out of that test, so that the best day the game has
 * always counts. It must have taken the hits that the rules ask for. Any more that day are tested.
 */
const BIGGEST = 'kraken';
const BIGGEST_HITS = HP[BIGGEST] + 1;
/** The hits may have begun this long before midnight, in ms. */
const LONGEST_FIGHT = 10 * 60 * 1000;

/** Names starting like this are used to check the live site. */
const TEST_PLAYERS = 'claude_test';

/** Admins, demos and test players are on no board. That also keeps the names of admin accounts private. */
export const offBoards = (player) => player.is_admin || player.is_demo || player.username.toLowerCase().startsWith(TEST_PLAYERS);

const DAY = 24 * 60 * 60 * 1000;
const SETTLE = 60 * 1000;
const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The UTC day and the week, from Monday, that `now` is in. In ms. */
function period(now) {
  const day = Math.floor(now / DAY) * DAY;
  const weekday = (new Date(day).getUTCDay() + 6) % 7;
  return { day, weekday, week: day - weekday * DAY };
}

/** Same text, same number from 0 up to 1. */
const chance = (text) => createHash('sha256').update(text).digest().readUInt32BE() / 2 ** 32;

/** The week's bots and their score on each day played so far. Depends on nothing but the date. */
export function botDays(now) {
  const { week, weekday } = period(now);
  const names = [...BOT_NAMES].sort((a, b) => chance(`${week}:${a}`) - chance(`${week}:${b}`)).slice(0, BOTS);
  const [low, high] = BOT_SCORES;
  return names.map((name, i) => ({
    name,
    days: BOT_ROUTINE.map((d) => (i + d) % 7).filter((d) => d <= weekday)
      .map((d) => ({ day: dateOf(week + d * DAY), score: low + Math.floor(chance(`${week}:${d}:${name}`) * (high - low + 1)) })),
  }));
}

/** Best run and luck of every player who caught something on one day, up to `now`. */
async function playersOn(db, day, now) {
  const perStep = BET_STEPS.map((bet, i) => `count(*) FILTER (WHERE bet = ${Number(bet)}) AS n${i}`).join(', ');
  const { rows } = await db.query(
    `WITH points AS (
       SELECT id, player_id, bet, captured AND species = $4 AS biggest,
              CASE WHEN captured THEN ($3::jsonb ->> species)::int ELSE 0 END AS points
       FROM shots WHERE created_at >= $1 AND created_at < $2
     ), runs AS (
       SELECT *, sum(points) OVER (PARTITION BY player_id ORDER BY id ROWS ${RUN - 1} PRECEDING) AS run FROM points
     )
     SELECT r.player_id AS id, p.username AS name, max(run)::int AS score,
            sum(points)::int AS points, count(*)::int AS shots, p.is_admin, p.is_demo,
            CASE WHEN bool_or(biggest) THEN (SELECT count(*) FROM shots h
              WHERE h.player_id = r.player_id AND h.species = $4 AND h.created_at >= $5 AND h.created_at < $2) ELSE 0 END::int AS "biggestHits",
            ${perStep}
     FROM runs r JOIN players p ON p.id = r.player_id
     GROUP BY r.player_id, p.username, p.is_admin, p.is_demo HAVING max(run) > 0`,
    [new Date(day), new Date(Math.min(now + 1, day + DAY)), JSON.stringify(MULTIPLIERS), BIGGEST, new Date(day - LONGEST_FIGHT)],
  );
  return rows.filter((r) => !offBoards({ ...r, username: r.name })).map(({ id, name, score, points, shots, biggestHits, ...n }) => {
    // Points are the multiplier whatever the bet, so every shot weighs the same.
    const variance = VARIANCE.reduce((sum, v, i) => sum + v * Number(n[`n${i}`]), 0) / shots;
    const tested = points - (biggestHits >= BIGGEST_HITS ? MULTIPLIERS[BIGGEST] : 0);
    const held = tested - RTP * shots > TOO_LUCKY * Math.sqrt(variance * Math.max(shots, FEW_SHOTS));
    return { id, name, day: dateOf(day), score, held };
  });
}

/**
 * Puts entries in order. Equal players share a place, and a player goes ahead of an
 * equal bot. Bots never take the first places: those stay open until players do.
 */
export function rank(players, bots) {
  const field = players.length >= ENOUGH_PLAYERS ? players : [...players, ...bots];
  const sorted = field.toSorted((a, b) => b.score - a.score || !!a.bot - !!b.bot || (a.name < b.name ? -1 : 1));
  const rows = [];
  for (const entry of sorted) {
    while (entry.bot && rows.length < REAL_ONLY) rows.push({ place: rows.length + 1, open: true });
    const above = rows.at(-1);
    const level = above && !above.open && !above.bot && !entry.bot && above.score === entry.score;
    rows.push({ ...entry, place: level ? above.place : rows.length + 1 });
  }
  return rows;
}

const best = (scores, days) => scores.toSorted((a, b) => b - a).slice(0, days).reduce((a, b) => a + b, 0);

/**
 * Both boards in full. `boardsFor` cuts them down to what one player sees.
 * `finished` keeps the days that are over between calls, as they no longer change.
 */
export async function leaderboards(db, now = Date.now(), finished = new Map()) {
  const when = period(now);
  const today = dateOf(when.day);
  for (const day of finished.keys()) if (day < when.week) finished.delete(day);
  const all = [];
  for (let day = when.week; day <= when.day; day += DAY) {
    const players = finished.get(day) ?? await playersOn(db, day, now);
    // A shot sent just before midnight may be stored just after.
    if (now >= day + DAY + SETTLE) finished.set(day, players);
    all.push(...players);
  }
  const bots = botDays(now);

  const board = (days, ends, count) => {
    const players = new Map();
    for (const d of all) {
      if (!days(d.day) || d.held) continue;
      const player = players.get(d.id) ?? { id: d.id, name: d.name, scores: [] };
      player.scores.push(d.score);
      players.set(d.id, player);
    }
    const playing = bots.map((b) => ({ name: b.name, bot: true, scores: b.days.filter((d) => days(d.day)).map((d) => d.score) })).filter((b) => b.scores.length);
    const add = ({ scores, ...entry }) => ({ ...entry, score: best(scores, count) });
    return {
      ends,
      rows: rank([...players.values()].map(add), playing.map(add).toSorted((a, b) => b.score - a.score).slice(0, MAX_BOTS)),
      held: new Set(all.filter((d) => d.held && days(d.day)).map((d) => d.id)),
    };
  };
  return {
    daily: board((d) => d === today, when.day + DAY, 1),
    weekly: board(() => true, when.week + 7 * DAY, BEST_DAYS),
  };
}

/** What one player is sent: the first places, their own, and how far the next one is. */
export function boardsFor(boards, playerId, now = Date.now()) {
  const view = ({ ends, rows, held }) => {
    const at = rows.findIndex((r) => r.id === playerId);
    const mine = rows[at];
    const next = mine && rows.slice(0, at).findLast((r) => !r.open && (r.bot || r.score > mine.score));
    return {
      ends_in_ms: Math.max(0, ends - now),
      rows: rows.slice(0, SHOWN).map(({ id, ...r }) => ({ ...r, ...(id === playerId && id !== undefined && { you: true }) })),
      // Drawing level is enough to pass a bot, but not a player.
      you: mine ? { place: mine.place, score: mine.score, to_next: next ? next.score - mine.score + (next.bot ? 0 : 1) : 0 } : null,
      held: held.has(playerId),
    };
  };
  return { daily: view(boards.daily), weekly: view(boards.weekly) };
}
