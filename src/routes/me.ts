import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { accountSettings, blockedIds, db, publicUser, type AccountSettings, type UserRow } from '../db.js';
import { deliverCode, emailDeliveryAvailable } from '../mail.js';
import { code, hashPassword, sessionHash, token, verifyPassword } from '../password.js';
import { dropOtherSessions, dropSession, issueSession } from '../sessions.js';
import { isUser, requireUser, type AppEnv } from '../context.js';

export const me = new Hono<AppEnv>();

function spotsFor(table: 'saved_spots' | 'visited_spots', userId: string) {
  return db
    .prepare(
      `SELECT spots.* FROM spots JOIN ${table} ON ${table}.spot_id = spots.id WHERE ${table}.user_id = ?`,
    )
    .all(userId);
}

me.get('/', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  return c.json({ user: publicUser(user) });
});

me.patch('/', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ name?: string; bio?: string; username?: string; homeArea?: string; sports?: { sport: string; level: string }[] }>();
  const name = body.name?.trim() || user.name;
  const bio = body.bio ?? user.bio;
  const username = (body.username ?? user.username).trim().replace(/^@/, '');
  const homeArea = body.homeArea ?? user.home_area;
  const sports = JSON.stringify(body.sports ?? JSON.parse(user.sports_json || '[]'));
  db.prepare('UPDATE users SET name = ?, bio = ?, username = ?, home_area = ?, sports_json = ? WHERE id = ?').run(
    name,
    bio,
    username,
    homeArea,
    sports,
    user.id,
  );
  const next = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as UserRow;
  return c.json({ user: publicUser(next) });
});

function currentToken(c: { req: { header: (name: string) => string | undefined } }) {
  const header = c.req.header('authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

me.post('/password', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ current?: string; next?: string }>();
  const current = body.current ?? '';
  const nextPassword = body.next ?? '';
  if (!verifyPassword(current, user.salt, user.password_hash)) {
    return c.json({ error: 'Current password is wrong' }, 401);
  }
  if (nextPassword.length < 8 || !/\d/.test(nextPassword)) {
    return c.json({ error: 'Use at least 8 characters and a number' }, 400);
  }
  if (nextPassword === current) return c.json({ error: 'Choose a different password' }, 400);
  const hashed = hashPassword(nextPassword);
  const raw = currentToken(c);
  db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(hashed.hash, hashed.salt, user.id);
  const signedOut = dropOtherSessions(user.id, raw);
  const replacement = issueSession(user.id);
  dropSession(raw);
  return c.json({ signedOut, token: replacement });
});

me.post('/logout', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  dropSession(currentToken(c));
  return c.json({ ok: true });
});

me.post('/delete', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const deletionAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('UPDATE users SET deletion_at = ? WHERE id = ?').run(deletionAt, user.id);
  return c.json({ deletionAt });
});

me.post('/restore', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  db.prepare('UPDATE users SET deletion_at = NULL WHERE id = ?').run(user.id);
  return c.json({ ok: true });
});

me.get('/saved', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  return c.json({ spots: spotsFor('saved_spots', user.id) });
});

me.get('/visited', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  return c.json({ spots: spotsFor('visited_spots', user.id) });
});

me.get('/lists', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const lists = db.prepare('SELECT * FROM lists WHERE user_id = ?').all(user.id) as { id: string; name: string }[];
  return c.json({
    lists: lists.map((list) => ({
      ...list,
      spots: db
        .prepare('SELECT spots.* FROM spots JOIN list_spots ON list_spots.spot_id = spots.id WHERE list_spots.list_id = ?')
        .all(list.id),
    })),
  });
});

me.get('/clubs', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const clubs = db.prepare('SELECT * FROM clubs WHERE owner_id = ? ORDER BY name').all(user.id) as { id: string }[];
  return c.json({
    clubs: clubs.map((club) => {
      const sports = db.prepare('SELECT sport FROM club_sports WHERE club_id = ?').all(club.id) as { sport: string }[];
      return { ...club, sports: sports.map((row) => row.sport) };
    }),
  });
});

me.get('/events', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const events = db.prepare('SELECT * FROM events WHERE owner_id = ? ORDER BY status, title').all(user.id);
  return c.json({ events });
});

me.patch('/settings', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<Partial<AccountSettings>>();
  const next = { ...accountSettings(user), ...body, pushToken: body.pushToken ?? accountSettings(user).pushToken };
  db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify(next), user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as UserRow;
  return c.json({ user: publicUser(fresh) });
});

me.post('/email', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ password?: string; email?: string }>();
  if (!verifyPassword(body.password ?? '', user.salt, user.password_hash)) {
    return c.json({ error: 'Current password is wrong' }, 401);
  }
  const email = body.email?.trim().toLowerCase() ?? '';
  if (!email.includes('@')) return c.json({ error: 'Enter an email address' }, 400);
  if (email === user.email) return c.json({ user: publicUser(user) });
  if (!emailDeliveryAvailable()) return c.json({ error: 'Email delivery is not configured' }, 503);
  const taken = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, user.id);
  if (taken) return c.json({ error: 'An account with that email already exists' }, 409);
  const value = code();
  const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  db.prepare(`UPDATE codes SET used = 1 WHERE email = ? AND kind = 'verify' AND used = 0`).run(email);
  db.prepare(
    `INSERT INTO codes (id, user_id, email, kind, code, used, attempts, expires_at) VALUES (?, ?, ?, 'verify', ?, 0, 0, ?)`,
  ).run(token(), user.id, email, sessionHash(value), expires);
  db.prepare('UPDATE users SET email = ?, verified = 0 WHERE id = ?').run(email, user.id);
  const delivered = await deliverCode(email, 'verify', value);
  if (delivered === 'unavailable') return c.json({ error: 'Email delivery is not configured' }, 503);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as UserRow;
  return c.json({ user: publicUser(fresh) });
});

me.post('/cover', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ data?: string; contentType?: string }>();
  const data = body.data ?? '';
  if (!data) return c.json({ error: 'Choose a photo first' }, 400);
  const extension = body.contentType?.includes('png') ? 'png' : 'jpg';
  const name = `${user.id}-${token()}.${extension}`;
  const dir = join(process.cwd(), 'data', 'uploads');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), Buffer.from(data, 'base64'));
  const coverUrl = `/media/${name}`;
  db.prepare('UPDATE users SET cover_url = ? WHERE id = ?').run(coverUrl, user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as UserRow;
  return c.json({ user: publicUser(fresh) });
});

me.post('/push', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ token?: string }>();
  const next = { ...accountSettings(user), pushToken: body.token ?? '' };
  db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify(next), user.id);
  return c.json({ ok: true });
});

me.put('/blocked', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ ids?: string[] }>();
  const ids = (body.ids ?? []).map((id) => id.trim()).filter((id) => id && id !== user.id);
  db.prepare('UPDATE users SET blocked_json = ? WHERE id = ?').run(JSON.stringify(ids), user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as UserRow;
  return c.json({ user: publicUser(fresh) });
});

me.get('/export', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const clubs = db.prepare('SELECT id, name, colour, home_name, home_address FROM clubs WHERE owner_id = ?').all(user.id);
  const events = db.prepare('SELECT id, sport, format, title, place, status, day, time_minutes FROM events WHERE owner_id = ?').all(user.id);
  return c.json({
    profile: publicUser(user),
    settings: accountSettings(user),
    blocked: blockedIds(user),
    clubs,
    events,
  });
});
