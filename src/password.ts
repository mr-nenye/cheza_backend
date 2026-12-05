import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, hash: string) {
  const next = scryptSync(password, salt, 32);
  const stored = Buffer.from(hash, 'hex');
  if (next.length !== stored.length) return false;
  return timingSafeEqual(next, stored);
}

export function code() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function token() {
  return randomBytes(24).toString('hex');
}

export function sessionHash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function codeMatches(stored: string, entered: string) {
  const hashed = Buffer.from(sessionHash(entered));
  const current = Buffer.from(stored);
  if (hashed.length !== current.length) return false;
  return timingSafeEqual(hashed, current);
}
