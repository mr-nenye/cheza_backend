import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { optionalUser, type AppEnv } from './context.js';
import { purgeDeletedAccounts } from './db.js';
import { accountLimit, authLimit, generalLimit } from './limit.js';
import { logError } from './log.js';
import { auth } from './routes/auth.js';
import { clubs } from './routes/clubs.js';
import { discover } from './routes/discover.js';
import { events } from './routes/events.js';
import { me } from './routes/me.js';
import { spots } from './routes/spots.js';

const allowedOrigins = (process.env.CHEZA_CORS_ORIGIN ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = new Hono<AppEnv>();

app.use('*', cors({
  origin: (origin) => {
    if (!origin) return allowedOrigins[0] ?? '';
    return allowedOrigins.includes(origin) ? origin : null;
  },
}));
app.use('*', async (c, next) => {
  try {
    await next();
    if (c.res.status >= 500) logError(c.req.path, c.res.status, 'response');
  } catch (error) {
    logError(c.req.path, 500, error instanceof Error ? error.message : 'error');
    return c.json({ error: 'Something went wrong' }, 500);
  }
});
app.use('*', optionalUser);
app.use('*', async (c, next) => {
  if (c.req.path === '/health') return next();
  let address = 'unknown';
  try {
    address = getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    address = 'unknown';
  }
  const path = c.req.path;
  const writingAuth = c.req.method === 'POST' && ['/auth/login', '/auth/signup', '/auth/verify', '/auth/resend', '/auth/forgot', '/auth/reset'].includes(path);
  const writingAccount = c.req.method === 'POST' && (path === '/me/password' || path === '/me/delete');
  const allowed = writingAuth ? authLimit.allow(address) : writingAccount ? accountLimit.allow(address) : generalLimit.allow(address);
  if (!allowed) return c.json({ error: 'Too many requests. Try again shortly.' }, 429);
  await next();
});

app.get('/health', (c) => c.json({ ok: true }));
app.get('/media/:name', (c) => {
  const name = c.req.param('name').replace(/[^a-zA-Z0-9._-]/g, '');
  const path = join(process.cwd(), 'data', 'uploads', name);
  if (!existsSync(path)) return c.json({ error: 'Photo not found' }, 404);
  const type = name.endsWith('.png') ? 'image/png' : 'image/jpeg';
  return c.body(readFileSync(path), 200, { 'Content-Type': type });
});
setInterval(() => purgeDeletedAccounts(), 60 * 60 * 1000);
app.route('/auth', auth);
app.route('/me', me);
app.route('/spots', spots);
app.route('/clubs', clubs);
app.route('/events', events);
app.route('/discover', discover);
app.route('/', discover);

const port = 4000;
const hostname = process.env.CHEZA_ENV === 'production' ? '127.0.0.1' : '0.0.0.0';
serve({ fetch: app.fetch, hostname, port }, () => {
  console.log(`Cheza API listening on http://${hostname}:${port}`);
});
