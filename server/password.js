import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const PARAMS = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password.normalize('NFKC'), salt, KEY_LENGTH, PARAMS);
  return `scrypt:${salt.toString('base64')}:${key.toString('base64')}`;
}

// Checked when the username does not exist, so both failures take the same time.
const DUMMY = hashPassword(randomBytes(16).toString('hex'));

export async function checkPassword(password, stored) {
  const [, salt, expected] = (stored ?? (await DUMMY)).split(':');
  const key = await derive(password.normalize('NFKC'), Buffer.from(salt, 'base64'), KEY_LENGTH, PARAMS);
  return timingSafeEqual(key, Buffer.from(expected, 'base64')) && stored !== undefined;
}
