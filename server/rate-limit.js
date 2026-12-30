/**
 * Express middleware allowing `limit` requests per `windowMs` for each key.
 * Exact sliding window, kept in this process's memory: each server instance
 * counts separately, and a restart starts from zero.
 */
export function rateLimit({ limit, windowMs, key }) {
  const seen = new Map(); // key -> times of its accepted requests, oldest first

  setInterval(() => {
    const cutoff = performance.now() - windowMs;
    for (const [k, times] of seen) if (times.at(-1) <= cutoff) seen.delete(k);
  }, Math.max(windowMs, 10_000)).unref();

  return (req, res, next) => {
    const k = key(req);
    const now = performance.now();
    const times = (seen.get(k) ?? []).filter((t) => t > now - windowMs);
    seen.set(k, times);
    if (times.length >= limit) {
      res.set('Retry-After', String(Math.ceil((times[0] + windowMs - now) / 1000)));
      return res.status(429).json({ error: 'rate_limited' });
    }
    times.push(now);
    next();
  };
}

/** One IPv6 customer usually controls a whole /64, so those addresses share a key. */
export function ipKey(ip = '') {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4 || !ip.includes(':')) return v4 ?? ip;
  const [head, tail] = ip.split('::').map((part) => (part ? part.split(':') : []));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':');
}
