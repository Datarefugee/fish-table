import cosmetics from './cosmetics.json';

export type Kind = 'skin' | 'trail' | 'name';
/** Looks sold for coins. Kept in cosmetics.json, which the server reads too. */
export interface Cosmetic { id: string; kind: Kind; label: string; price: number; colour: string; finish?: 'holo' }
export const COSMETICS = cosmetics as readonly Cosmetic[];

/** What a player owns and wears, by item id. */
export interface Wardrobe { owned: string[]; worn: Partial<Record<Kind, string>> }

/** Whether what is worn has the kraken's hologram (holo.ts) instead of a colour. */
export const wornHolo = ({ worn }: Wardrobe, kind: Kind) => COSMETICS.find((c) => c.id === worn[kind])?.finish === 'holo';

/** The colour worn, as 0xrrggbb. Null for the standard look. */
export function wornColour({ worn }: Wardrobe, kind: Kind): number | null {
  const item = COSMETICS.find((c) => c.id === worn[kind]);
  return item ? parseInt(item.colour.slice(1), 16) : null;
}
