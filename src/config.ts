import betSteps from './bet-steps.json';
import daily from './daily.json';
import hp from './hp.json';
import multipliers from './multipliers.json';

export const WIDTH = 720;
export const HEIGHT = 1280;

/** Swim animation frames per species. */
export const SWIM_FRAMES = 8;

export const FISH_POOL = 18;
/** Fish kept swimming at all times. */
export const TARGET_FISH = 15;
export const PROJECTILE_POOL = 200;

/** Whole numbers, ascending. Each step has its own cannon tier. The server reads the same file. */
export const BET_STEPS: readonly number[] = betSteps;
/** Daily coins: how many, for balances under what, and the hours between them. */
export const DAILY = daily;
export const MIN_SHOT_INTERVAL = 60; // ms, hard limit for taps

/** Target return per shot fired. */
export const RTP = 0.95;

export type SpeciesId = 'minnow' | 'clownfish' | 'puffer' | 'turtle' | 'shark' | 'dragon' | 'kraken';

export interface Species {
  id: SpeciesId;
  weight: number;
  /** Hits to wear the fish down. Every shot is one hit, whatever the bet; after that, each hit is a capture roll. Kept in hp.json, which the server reads too. */
  hp: number;
  /** A capture wins the bet times this; see `prize` in capture.ts for when the bet changed on the way. Kept in multipliers.json, which the server reads too. */
  multiplier: number;
  /** Tilts return between species; normalised so the total stays at RTP. */
  rtpBias: number;
  /** px/s, inside the 40-90 band; the kraken crawls instead, to leave time for its long fight. */
  speed: [min: number, max: number];
  /** Sprite size in px. */
  size: [w: number, h: number];
  /** Half-axes of the hit ellipse, in the fish's own rotated space. */
  hit: [a: number, b: number];
  /** How far the path may wander vertically between control points. */
  sway: number;
  /** Swim cycles per second. */
  swimRate: number;
  /** Capture burst colour. */
  color: number;
  /** Only one of these swims at a time. */
  alone?: boolean;
}

export const SPECIES: readonly Species[] = [
  { id: 'minnow', weight: 45, hp: hp.minnow, multiplier: multipliers.minnow, rtpBias: 1.12, speed: [65, 88], size: [76, 44], hit: [32, 13], sway: 150, swimRate: 2.4, color: 0x9be8ff },
  { id: 'clownfish', weight: 25, hp: hp.clownfish, multiplier: multipliers.clownfish, rtpBias: 1.06, speed: [55, 80], size: [108, 84], hit: [44, 25], sway: 140, swimRate: 1.8, color: 0xff9a3c },
  { id: 'puffer', weight: 15, hp: hp.puffer, multiplier: multipliers.puffer, rtpBias: 1.0, speed: [42, 60], size: [128, 120], hit: [48, 44], sway: 110, swimRate: 1.3, color: 0xffe066 },
  { id: 'turtle', weight: 9, hp: hp.turtle, multiplier: multipliers.turtle, rtpBias: 0.95, speed: [42, 55], size: [176, 160], hit: [68, 48], sway: 110, swimRate: 0.6, color: 0x7be08a },
  { id: 'shark', weight: 5, hp: hp.shark, multiplier: multipliers.shark, rtpBias: 0.80, speed: [60, 88], size: [300, 156], hit: [132, 36], sway: 100, swimRate: 0.9, color: 0xa9c8e8 },
  { id: 'dragon', weight: 1, hp: hp.dragon, multiplier: multipliers.dragon, rtpBias: 0.70, speed: [42, 52], size: [480, 240], hit: [220, 48], sway: 80, swimRate: 0.55, color: 0xffc83d },
  { id: 'kraken', weight: 0.05, hp: hp.kraken, multiplier: multipliers.kraken, rtpBias: 0.55, speed: [8, 9.2], size: [560, 300], hit: [225, 66], sway: 60, swimRate: 0.5, color: 0xb8f0ff, alone: true },
];

const TOTAL_WEIGHT = SPECIES.reduce((sum, s) => sum + s.weight, 0);

/** Weighted pick; `r` is a uniform random number in [0, 1). */
export function pickSpecies(r: number): Species {
  let roll = r * TOTAL_WEIGHT;
  for (const s of SPECIES) {
    roll -= s.weight;
    if (roll < 0) return s;
  }
  return SPECIES[0];
}

/** One per bet step. */
export interface Tier {
  /** Shots per second for hold-to-fire and auto-fire. */
  cadence: number;
  speed: number; // projectile px/s
  radius: number; // projectile hit radius
  /** Wall bounces before a shot is lost. */
  bounces: number;
  barrel: [w: number, h: number];
  /** Distance from the barrel's left edge to its rotation pivot. */
  pivot: number;
  shot: [w: number, h: number];
}

export const TIERS: readonly Tier[] = [
  { cadence: 8, speed: 950, radius: 10, bounces: 1, barrel: [140, 60], pivot: 32, shot: [60, 28] },
  { cadence: 9, speed: 975, radius: 11, bounces: 1, barrel: [144, 66], pivot: 32, shot: [66, 32] },
  { cadence: 10, speed: 1000, radius: 13, bounces: 2, barrel: [150, 78], pivot: 34, shot: [76, 36] },
  { cadence: 11, speed: 1025, radius: 15, bounces: 2, barrel: [156, 88], pivot: 36, shot: [86, 42] },
  { cadence: 12, speed: 1050, radius: 18, bounces: 3, barrel: [166, 96], pivot: 38, shot: [100, 48] },
];

export const CANNON_X = WIDTH / 2;
export const CANNON_Y = HEIGHT - 96;
