// Looks bought with coins. They change nothing about aim, speed or odds.
import { addToLedger, getBalance } from './db.js';
import { COSMETICS } from './rules.js';

const KINDS = new Set(COSMETICS.map((c) => c.kind));
export const findItem = (id) => COSMETICS.find((c) => c.id === id);
export const isKind = (kind) => KINDS.has(kind);

/** What a player owns and wears: { owned: [id], worn: { kind: id } }. */
export async function cosmeticsOf(db, playerId) {
  const { rows } = await db.query('SELECT item, worn FROM cosmetics WHERE player_id = $1 ORDER BY created_at, item', [playerId]);
  // An item taken out of the catalogue is simply not shown any more.
  const known = rows.filter((r) => findItem(r.item));
  return {
    owned: known.map((r) => r.item),
    worn: Object.fromEntries(known.filter((r) => r.worn).map((r) => [findItem(r.item).kind, r.item])),
  };
}

/** Puts an owned item on, or with null takes that kind off. Returns false if the player does not own it. */
export async function wear(db, playerId, kind, id) {
  const { owned } = await cosmeticsOf(db, playerId);
  if (id !== null && !owned.includes(id)) return false;
  const ofKind = COSMETICS.filter((c) => c.kind === kind).map((c) => c.id);
  await db.query('UPDATE cosmetics SET worn = (item = $3) WHERE player_id = $1 AND item = ANY($2)', [playerId, ofKind, id ?? '']);
  return true;
}

/** Debits the price, hands the item over and puts it on. Call with the player locked. */
export async function buy(db, playerId, item) {
  const now = await getBalance(db, playerId);
  const has = await cosmeticsOf(db, playerId);
  if (has.owned.includes(item.id)) return { status: 409, response: { error: 'already_owned', ...now, cosmetics: has } };
  if (now.balance < item.price) return { status: 402, response: { error: 'insufficient_balance', ...now, cosmetics: has } };
  const after = await addToLedger(db, playerId, -item.price, 'cosmetic', item.id);
  await db.query('INSERT INTO cosmetics (player_id, item, ledger_id) VALUES ($1, $2, $3)', [playerId, item.id, after.ledger_id]);
  await wear(db, playerId, item.kind, item.id);
  return { status: 200, response: { ...after, cosmetics: await cosmeticsOf(db, playerId) } };
}
