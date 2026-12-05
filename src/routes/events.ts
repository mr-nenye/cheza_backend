import { Hono } from 'hono';
import { createPaymentIntent, paymentSucceeded, productionMode } from '../billing.js';
import { db } from '../db.js';
import { token } from '../password.js';
import { isUser, requireUser, type AppEnv } from '../context.js';

export const events = new Hono<AppEnv>();

const formats = new Set(['pickup', 'versus', 'recurring', 'tournament']);

type EventRow = {
  id: string;
  owner_id: string;
  sport: string;
  format: string;
  title: string;
  details: string;
  day: number | null;
  time_minutes: number | null;
  duration: number | null;
  place: string | null;
  status: string;
  paid: number;
  latitude: number | null;
  longitude: number | null;
};

function eventView(row: EventRow, userId: string | null) {
  const invites = db.prepare('SELECT id, name FROM event_invites WHERE event_id = ?').all(row.id);
  const joined = userId
    ? Boolean(db.prepare('SELECT 1 AS ok FROM event_joins WHERE event_id = ? AND user_id = ?').get(row.id, userId))
    : false;
  const count = db.prepare('SELECT COUNT(*) AS count FROM event_joins WHERE event_id = ?').get(row.id) as { count: number };
  return {
    id: row.id,
    ownerId: row.owner_id,
    sport: row.sport,
    format: row.format,
    title: row.title,
    details: JSON.parse(row.details) as unknown,
    day: row.day,
    timeMinutes: row.time_minutes,
    duration: row.duration,
    place: row.place,
    latitude: row.latitude,
    longitude: row.longitude,
    status: row.status,
    paid: Boolean(row.paid),
    invites,
    joined,
    players: count.count,
  };
}

function load(id: string) {
  return db.prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined;
}

events.get('/', (c) => {
  const sport = c.req.query('sport');
  const time = c.req.query('time');
  const place = c.req.query('place');
  const rows = db.prepare(`SELECT * FROM events WHERE status = 'published'`).all() as EventRow[];
  const userId = c.get('user')?.id ?? null;
  const filtered = rows.filter((row) => {
    if (sport && row.sport.toLowerCase() !== sport.toLowerCase()) return false;
    if (place && !(row.place ?? '').toLowerCase().includes(place.toLowerCase())) return false;
    if (time === 'weekend' && row.day !== 0 && row.day !== 6) return false;
    if (time === 'tonight' && (row.time_minutes ?? 0) < 17 * 60) return false;
    return true;
  });
  return c.json({ events: filtered.map((row) => eventView(row, userId)) });
});

events.post('/', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ sport?: string; format?: string; title?: string }>();
  const sport = body.sport?.trim() ?? '';
  const format = body.format?.trim().toLowerCase() ?? '';
  if (!sport || !formats.has(format)) {
    return c.json({ error: 'Sport and a format of pickup, versus, recurring, or tournament are required' }, 400);
  }
  const id = token();
  const title = body.title?.trim() || `${sport} ${format}`;
  db.prepare(
    `INSERT INTO events (id, owner_id, sport, format, title, details, status, paid) VALUES (?, ?, ?, ?, ?, '{}', 'draft', 0)`,
  ).run(id, user.id, sport, format, title);
  return c.json({ event: eventView(load(id)!, user.id) }, 201);
});

events.get('/:id', (c) => {
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  return c.json({ event: eventView(row, c.get('user')?.id ?? null) });
});

events.patch('/:id', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  if (row.owner_id !== user.id) return c.json({ error: 'Only the host can edit this event' }, 403);
  const body = await c.req.json<{ format?: string; title?: string; details?: Record<string, unknown> }>();
  const details = { ...(JSON.parse(row.details) as Record<string, unknown>), ...(body.details ?? {}) };
  if (body.format) details.format = body.format;
  db.prepare('UPDATE events SET title = ?, details = ? WHERE id = ?').run(body.title?.trim() || row.title, JSON.stringify(details), row.id);
  return c.json({ event: eventView(load(row.id)!, user.id) });
});

events.put('/:id/schedule', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  if (row.owner_id !== user.id) return c.json({ error: 'Only the host can edit this event' }, 403);
  const body = await c.req.json<{ day?: number; timeMinutes?: number; duration?: number; place?: string }>();
  if (body.day == null || body.timeMinutes == null || body.duration == null) {
    return c.json({ error: 'Day, time, and duration are required' }, 400);
  }
  db.prepare('UPDATE events SET day = ?, time_minutes = ?, duration = ?, place = ? WHERE id = ?').run(
    body.day,
    body.timeMinutes,
    body.duration,
    body.place?.trim() ?? row.place,
    row.id,
  );
  return c.json({ event: eventView(load(row.id)!, user.id) });
});

events.post('/:id/invites', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  if (row.owner_id !== user.id) return c.json({ error: 'Only the host can invite people' }, 403);
  const body = await c.req.json<{ names?: string[] }>();
  const insert = db.prepare('INSERT INTO event_invites (id, event_id, name) VALUES (?, ?, ?)');
  for (const name of body.names ?? []) {
    const trimmed = name.trim();
    if (trimmed) insert.run(token(), row.id, trimmed);
  }
  return c.json({ event: eventView(load(row.id)!, user.id) }, 201);
});

events.post('/:id/pay', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  if (row.owner_id !== user.id) return c.json({ error: 'Only the host can pay for this event' }, 403);
  if (row.format !== 'versus' && row.format !== 'tournament') {
    return c.json({ error: 'Pickup and recurring games do not have a hosting fee' }, 400);
  }
  const body = await c.req.json<{ paymentIntentId?: string }>().catch(() => ({ paymentIntentId: undefined }));
  if (process.env.STRIPE_SECRET_KEY) {
    if (!body.paymentIntentId) {
      const intent = await createPaymentIntent(row.id, row.format);
      return c.json({ paymentIntentId: intent?.paymentIntentId, clientSecret: intent?.clientSecret, event: eventView(row, user.id) });
    }
    const succeeded = await paymentSucceeded(body.paymentIntentId, row.id);
    if (!succeeded) return c.json({ error: 'The payment has not been confirmed' }, 402);
    db.prepare('UPDATE events SET paid = 1 WHERE id = ?').run(row.id);
    return c.json({ event: eventView(load(row.id)!, user.id) });
  }
  if (productionMode()) return c.json({ error: 'Card payments are not configured' }, 503);
  db.prepare('UPDATE events SET paid = 1 WHERE id = ?').run(row.id);
  return c.json({ event: eventView(load(row.id)!, user.id) });
});

events.post('/:id/publish', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  if (row.owner_id !== user.id) return c.json({ error: 'Only the host can publish this event' }, 403);
  if (row.day == null || row.time_minutes == null || row.duration == null) {
    return c.json({ error: 'Add a schedule before publishing' }, 400);
  }
  if ((row.format === 'versus' || row.format === 'tournament') && !row.paid) {
    return c.json({ error: 'Pay the hosting fee before publishing' }, 400);
  }
  db.prepare(`UPDATE events SET status = 'published' WHERE id = ?`).run(row.id);
  return c.json({ event: eventView(load(row.id)!, user.id) });
});

events.post('/:id/join', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  if (row.status !== 'published') return c.json({ error: 'This event is not open yet' }, 400);
  db.prepare('INSERT OR IGNORE INTO event_joins (event_id, user_id) VALUES (?, ?)').run(row.id, user.id);
  return c.json({ event: eventView(load(row.id)!, user.id) });
});

events.delete('/:id/join', (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const row = load(c.req.param('id'));
  if (!row) return c.json({ error: 'Event not found' }, 404);
  db.prepare('DELETE FROM event_joins WHERE event_id = ? AND user_id = ?').run(row.id, user.id);
  return c.json({ event: eventView(load(row.id)!, user.id) });
});
