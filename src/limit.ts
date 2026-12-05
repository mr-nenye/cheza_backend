import { db } from './db.js';

type Bucket = { hits: number; resetAt: number };

export function createLimiter(limit: number, windowMs: number) {
  const buckets = new Map<string, Bucket>();
  return {
    allow(key: string, now = Date.now()) {
      const current = buckets.get(key);
      if (!current || now >= current.resetAt) {
        buckets.set(key, { hits: 1, resetAt: now + windowMs });
        return true;
      }
      if (current.hits >= limit) return false;
      current.hits += 1;
      return true;
    },
  };
}

function persistentLimiter(limit: number, windowMs: number) {
  return {
    allow(key: string, now = Date.now()) {
      const bucket = `${limit}:${windowMs}:${key}`;
      const row = db.prepare('SELECT hits, reset_at FROM rate_limits WHERE key = ?').get(bucket) as
        | { hits: number; reset_at: number }
        | undefined;
      if (!row || now >= row.reset_at) {
        db.prepare(
          `INSERT INTO rate_limits (key, hits, reset_at) VALUES (?, 1, ?)
           ON CONFLICT(key) DO UPDATE SET hits = 1, reset_at = excluded.reset_at`,
        ).run(bucket, now + windowMs);
        return true;
      }
      if (row.hits >= limit) return false;
      db.prepare('UPDATE rate_limits SET hits = hits + 1 WHERE key = ?').run(bucket);
      return true;
    },
  };
}

export const authLimit = persistentLimiter(10, 15 * 60 * 1000);
export const accountLimit = persistentLimiter(5, 15 * 60 * 1000);
export const generalLimit = persistentLimiter(120, 60 * 1000);
