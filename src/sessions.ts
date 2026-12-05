import { db } from './db.js';
import { sessionHash, token } from './password.js';

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export function issueSession(userId: string) {
  const raw = token();
  const expires = new Date(Date.now() + SESSION_MS).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(sessionHash(raw), userId, expires);
  return raw;
}

export function readSession(raw: string) {
  if (!raw) return null;
  const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').get(sessionHash(raw)) as
    | { user_id: string; expires_at: string | null }
    | undefined;
  if (!row) return null;
  if (!row.expires_at || Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(sessionHash(raw));
    return null;
  }
  return row.user_id;
}

export function dropSession(raw: string) {
  if (!raw) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(sessionHash(raw));
}

export function dropOtherSessions(userId: string, raw: string) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(userId, sessionHash(raw));
  const count = db.prepare('SELECT changes() AS count').get() as { count: number };
  return count.count;
}
