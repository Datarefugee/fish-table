/** How big a fuss a capture gets, by the fish's prize multiplier. Shared by the effects and the sounds. */
export type Tier = 'small' | 'medium' | 'large' | 'dragon' | 'kraken';

export function tierOf(multiplier: number): Tier {
  return multiplier >= 200 ? 'kraken' : multiplier >= 75 ? 'dragon' : multiplier >= 50 ? 'large' : multiplier >= 10 ? 'medium' : 'small';
}
