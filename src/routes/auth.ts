import { Hono } from 'hono';
import { db, publicUser, type UserRow } from '../db.js';
import { deliverCode, emailDeliveryAvailable } from '../mail.js';
import { code, codeMatches, hashPassword, sessionHash, token, verifyPassword } from '../password.js';
import { appleConfigured, googleConfigured, verifyApple, verifyGoogle } from '../providers.js';
import { issueSession } from '../sessions.js';
import { isUser, requireUser, type AppEnv } from '../context.js';

export const auth = new Hono<AppEnv>();

const CODE_WINDOW_MS = 15 * 60 * 1000;
const CODE_ATTEMPTS = 5;

type CodeRow = {
  id: string;
  user_id: string;
  email: string;
  code: string;
  used: number;
  attempts: number;
  expires_at: string | null;
};

function issueCode(userId: string, email: string, kind: 'verify' | 'reset') {
  db.prepare(`UPDATE codes SET used = 1 WHERE email = ? AND kind = ? AND used = 0`).run(email, kind);
  const value = code();
  const expires = new Date(Date.now() + CODE_WINDOW_MS).toISOString();
  db.prepare(
    `INSERT INTO codes (id, user_id, email, kind, code, used, attempts, expires_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
  ).run(token(), userId, email, kind, sessionHash(value), expires);
  return value;
}

function activeCode(email: string, kind: 'verify' | 'reset') {
  return db
    .prepare(`SELECT * FROM codes WHERE email = ? AND kind = ? AND used = 0 ORDER BY rowid DESC LIMIT 1`)
    .get(email, kind) as CodeRow | undefined;
}

function fresh(row: CodeRow) {
  return Boolean(row.expires_at) && Date.parse(row.expires_at!) > Date.now() && row.attempts < CODE_ATTEMPTS;
}

function noteFailure(row: CodeRow) {
  const attempts = row.attempts + 1;
  if (attempts >= CODE_ATTEMPTS) {
    db.prepare('UPDATE codes SET attempts = ?, used = 1 WHERE id = ?').run(attempts, row.id);
    return;
  }
  db.prepare('UPDATE codes SET attempts = ? WHERE id = ?').run(attempts, row.id);
}

auth.post('/signup', async (c) => {
  const body = await c.req.json<{ name?: string; email?: string; password?: string }>();
  const name = body.name?.trim() ?? '';
  const email = body.email?.trim().toLowerCase() ?? '';
  const password = body.password ?? '';
  if (!name || !email || password.length < 8) {
    return c.json({ error: 'Name, email, and a password of at least 8 characters are required' }, 400);
  }
  if (!emailDeliveryAvailable()) return c.json({ error: 'Email delivery is not configured' }, 503);
  const taken = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (taken) return c.json({ error: 'An account with that email already exists' }, 409);
  const hashed = hashPassword(password);
  const id = token();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, salt, verified, bio, created_at)
     VALUES (?, ?, ?, ?, ?, 0, '', ?)`,
  ).run(id, name, email, hashed.hash, hashed.salt, new Date().toISOString());
  const verificationCode = issueCode(id, email, 'verify');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow;
  const delivered = await deliverCode(email, 'verify', verificationCode);
  if (delivered === 'unavailable') return c.json({ error: 'Email delivery is not configured' }, 503);
  return c.json({ user: publicUser(user) }, 201);
});

auth.post('/resend', async (c) => {
  if (!emailDeliveryAvailable()) return c.json({ error: 'Email delivery is not configured' }, 503);
  const body = await c.req.json<{ email?: string }>();
  const email = body.email?.trim().toLowerCase() ?? '';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!user || user.verified) return c.json({ ok: true });
  const verificationCode = issueCode(user.id, email, 'verify');
  const delivered = await deliverCode(email, 'verify', verificationCode);
  if (delivered === 'unavailable') return c.json({ error: 'Email delivery is not configured' }, 503);
  return c.json({ ok: true });
});

auth.post('/verify', async (c) => {
  const body = await c.req.json<{ email?: string; code?: string }>();
  const email = body.email?.trim().toLowerCase() ?? '';
  const entered = body.code?.trim() ?? '';
  const row = activeCode(email, 'verify');
  if (!row || !fresh(row) || !codeMatches(row.code, entered)) {
    if (row && fresh(row) && !codeMatches(row.code, entered)) noteFailure(row);
    return c.json({ error: 'That code is wrong or already used' }, 400);
  }
  db.prepare('UPDATE codes SET used = 1 WHERE id = ?').run(row.id);
  db.prepare('UPDATE users SET verified = 1 WHERE id = ?').run(row.user_id);
  const session = issueSession(row.user_id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id) as UserRow;
  return c.json({ token: session, user: publicUser(user) });
});

auth.post('/login', async (c) => {
  const body = await c.req.json<{ email?: string; password?: string }>();
  const email = body.email?.trim().toLowerCase() ?? '';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!user || !verifyPassword(body.password ?? '', user.salt, user.password_hash)) {
    return c.json({ error: 'Email or password is wrong' }, 401);
  }
  if (!user.verified) return c.json({ error: 'Verify your email before signing in' }, 403);
  if (user.deletion_at && new Date(user.deletion_at).getTime() <= Date.now()) {
    return c.json({ error: 'This account has been deleted' }, 403);
  }
  if (user.deletion_at) db.prepare('UPDATE users SET deletion_at = NULL WHERE id = ?').run(user.id);
  const session = issueSession(user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as UserRow;
  return c.json({ token: session, user: publicUser(fresh) });
});

auth.post('/forgot', async (c) => {
  if (!emailDeliveryAvailable()) return c.json({ error: 'Email delivery is not configured' }, 503);
  const body = await c.req.json<{ email?: string }>();
  const email = body.email?.trim().toLowerCase() ?? '';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!user) return c.json({ ok: true });
  const resetCode = issueCode(user.id, email, 'reset');
  const delivered = await deliverCode(email, 'reset', resetCode);
  if (delivered === 'unavailable') return c.json({ error: 'Email delivery is not configured' }, 503);
  return c.json({ ok: true });
});

auth.post('/reset', async (c) => {
  const body = await c.req.json<{ token?: string; code?: string; password?: string; email?: string }>();
  const entered = (body.token ?? body.code ?? '').trim();
  const password = body.password ?? '';
  if (password.length < 8) return c.json({ error: 'Password must be at least 8 characters' }, 400);
  const email = body.email?.trim().toLowerCase() ?? '';
  const row = email ? activeCode(email, 'reset') : undefined;
  if (!row || !fresh(row) || !codeMatches(row.code, entered)) {
    if (row && fresh(row) && !codeMatches(row.code, entered)) noteFailure(row);
    return c.json({ error: 'That code is wrong or already used' }, 400);
  }
  const hashed = hashPassword(password);
  db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(hashed.hash, hashed.salt, row.user_id);
  db.prepare('UPDATE codes SET used = 1 WHERE id = ?').run(row.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
  return c.json({ ok: true });
});

function signInWithProvider(column: 'apple_sub' | 'google_sub', sub: string, email: string, name: string) {
  const existing = (
    column === 'apple_sub'
      ? db.prepare('SELECT * FROM users WHERE apple_sub = ?').get(sub)
      : db.prepare('SELECT * FROM users WHERE google_sub = ?').get(sub)
  ) as UserRow | undefined;
  let user = existing;
  if (!user && email) {
    user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
    if (user && column === 'apple_sub') db.prepare('UPDATE users SET apple_sub = ?, verified = 1 WHERE id = ?').run(sub, user.id);
    if (user && column === 'google_sub') db.prepare('UPDATE users SET google_sub = ?, verified = 1 WHERE id = ?').run(sub, user.id);
  }
  if (!user) {
    const hashed = hashPassword(token());
    const id = token();
    const address = email || `${sub}@users.cheza`;
    if (column === 'apple_sub') {
      db.prepare(
        `INSERT INTO users (id, name, email, password_hash, salt, verified, bio, apple_sub, created_at) VALUES (?, ?, ?, ?, ?, 1, '', ?, ?)`,
      ).run(id, name || 'Player', address, hashed.hash, hashed.salt, sub, new Date().toISOString());
    } else {
      db.prepare(
        `INSERT INTO users (id, name, email, password_hash, salt, verified, bio, google_sub, created_at) VALUES (?, ?, ?, ?, ?, 1, '', ?, ?)`,
      ).run(id, name || 'Player', address, hashed.hash, hashed.salt, sub, new Date().toISOString());
    }
  }
  const fresh = (
    column === 'apple_sub'
      ? db.prepare('SELECT * FROM users WHERE apple_sub = ?').get(sub)
      : db.prepare('SELECT * FROM users WHERE google_sub = ?').get(sub)
  ) as UserRow;
  return { token: issueSession(fresh.id), user: publicUser(fresh) };
}

auth.post('/apple', async (c) => {
  if (!appleConfigured()) return c.json({ error: 'Apple sign-in is not configured' }, 503);
  const body = await c.req.json<{ identityToken?: string; name?: string }>();
  try {
    const identity = await verifyApple(body.identityToken ?? '');
    return c.json(signInWithProvider('apple_sub', identity.sub, identity.email, body.name?.trim() || 'Player'));
  } catch {
    return c.json({ error: 'Apple could not verify that sign-in' }, 401);
  }
});

auth.post('/google', async (c) => {
  if (!googleConfigured()) return c.json({ error: 'Google sign-in is not configured' }, 503);
  const body = await c.req.json<{ idToken?: string }>();
  try {
    const identity = await verifyGoogle(body.idToken ?? '');
    return c.json(signInWithProvider('google_sub', identity.sub, identity.email, identity.name));
  } catch {
    return c.json({ error: 'Google could not verify that sign-in' }, 401);
  }
});

auth.get('/session', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  return c.json({ user: publicUser(user) });
});
