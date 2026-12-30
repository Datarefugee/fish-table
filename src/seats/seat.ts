/** One place at the table. Shots carry its id; everything on screen looks the seat up by that id. */
export interface Seat {
  readonly id: number;
  readonly name: string;
  /** 0xrrggbb */
  readonly colour: number;
  readonly kind: 'human' | 'bot';
  balance: number;
}

/** The colour as CSS text. */
export const css = (colour: number) => `#${colour.toString(16).padStart(6, '0')}`;

export const SEATS = 5;
/** The capture odds are calibrated with exactly this many bots, so a table always has them. */
export const BOTS = SEATS - 1;
export const PLAYER_COLOUR = 0xffd45e;

/** Where a bot's cannon stands: on a side wall, clear of the player's cannon and controls. */
export interface Mount { x: number; y: number; facing: number }
/** The game uses the first four. The simulator also tries six bots. */
export const mounts = (width: number): readonly Mount[] => [380, 760, 570].flatMap((y) => [
  { x: 10, y, facing: 0 },
  { x: width - 10, y, facing: Math.PI },
]);
