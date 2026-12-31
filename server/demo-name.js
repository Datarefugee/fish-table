import { randomInt } from 'node:crypto';

const FIRST = ['Bold', 'Brave', 'Bright', 'Calm', 'Clever', 'Cosmic', 'Golden', 'Happy', 'Jolly', 'Lucky', 'Mighty', 'Misty', 'Quick', 'Salty', 'Silver', 'Sunny', 'Swift', 'Tidal', 'Wavy', 'Wild'];
const SECOND = ['Anchor', 'Clam', 'Crab', 'Diver', 'Dolphin', 'Gull', 'Lobster', 'Manta', 'Marlin', 'Narwhal', 'Octopus', 'Otter', 'Pelican', 'Puffin', 'Sailor', 'Seahorse', 'Squid', 'Starfish', 'Turtle', 'Walrus'];
const pick = (words) => words[randomInt(words.length)];

/** Such as SwiftMarlin48213: one of 36 million. */
export const demoName = () => `${pick(FIRST)}${pick(SECOND)}${randomInt(10_000, 100_000)}`;
