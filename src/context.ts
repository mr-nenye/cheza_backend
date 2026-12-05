import type { Context, Next } from 'hono';
import { db, publicUser, type UserRow } from './db.js';
import { readSession } from './sessions.js';

export type AppEnv = { Variables: { user: UserRow | null } };

export function bearer(c: Context<AppEnv>) {
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const userId = readSession(token);
  if (!userId) return null;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined ?? null;
}

export async function optionalUser(c: Context<AppEnv>, next: Next) {
  c.set('user', bearer(c));
  await next();
}

export function requireUser(c: Context<AppEnv>) {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Sign in required' }, 401);
  return user;
}

export function isUser(value: UserRow | Response): value is UserRow {
  return !(value instanceof Response);
}

export { publicUser };
