import { Hono } from 'hono';
import { db } from '../db.js';
import { token } from '../password.js';
import { isUser, requireUser, type AppEnv } from '../context.js';
import { notifyUser } from '../push.js';

export const clubs = new Hono<AppEnv>();

function clubView(id: string) {
  const club = db.prepare('SELECT * FROM clubs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!club) return null;
  const sports = db.prepare('SELECT sport FROM club_sports WHERE club_id = ?').all(id) as { sport: string }[];
  const invites = db.prepare('SELECT id, email FROM club_invites WHERE club_id = ?').all(id);
  return { ...club, sports: sports.map((row) => row.sport), invites };
}

clubs.post('/', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const body = await c.req.json<{ name?: string; colour?: string }>();
  const name = body.name?.trim() ?? '';
  const colour = body.colour?.trim() ?? '';
  if (!name || !colour) return c.json({ error: 'A club needs a name and a colour' }, 400);
  const id = token();
  db.prepare('INSERT INTO clubs (id, owner_id, name, colour) VALUES (?, ?, ?, ?)').run(id, user.id, name, colour);
  return c.json({ club: clubView(id) }, 201);
});

clubs.patch('/:id', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const id = c.req.param('id');
  const club = db.prepare('SELECT owner_id, name, colour FROM clubs WHERE id = ?').get(id) as
    | { owner_id: string; name: string; colour: string }
    | undefined;
  if (!club) return c.json({ error: 'Club not found' }, 404);
  if (club.owner_id !== user.id) return c.json({ error: 'Only the owner can edit this club' }, 403);
  const body = await c.req.json<{ name?: string; colour?: string }>();
  const name = body.name?.trim() || club.name;
  const colour = body.colour?.trim() || club.colour;
  db.prepare('UPDATE clubs SET name = ?, colour = ? WHERE id = ?').run(name, colour, id);
  return c.json({ club: clubView(id) });
});

clubs.put('/:id/sports', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const id = c.req.param('id');
  const club = db.prepare('SELECT owner_id FROM clubs WHERE id = ?').get(id) as { owner_id: string } | undefined;
  if (!club) return c.json({ error: 'Club not found' }, 404);
  if (club.owner_id !== user.id) return c.json({ error: 'Only the owner can edit this club' }, 403);
  const body = await c.req.json<{ sports?: string[] }>();
  const sports = (body.sports ?? []).map((sport) => sport.trim()).filter(Boolean);
  db.prepare('DELETE FROM club_sports WHERE club_id = ?').run(id);
  const insert = db.prepare('INSERT INTO club_sports (club_id, sport) VALUES (?, ?)');
  for (const sport of sports) insert.run(id, sport);
  return c.json({ club: clubView(id) });
});

clubs.put('/:id/home', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const id = c.req.param('id');
  const club = db.prepare('SELECT owner_id FROM clubs WHERE id = ?').get(id) as { owner_id: string } | undefined;
  if (!club) return c.json({ error: 'Club not found' }, 404);
  if (club.owner_id !== user.id) return c.json({ error: 'Only the owner can edit this club' }, 403);
  const body = await c.req.json<{ name?: string; address?: string; latitude?: number; longitude?: number }>();
  db.prepare('UPDATE clubs SET home_name = ?, home_address = ?, latitude = ?, longitude = ? WHERE id = ?').run(
    body.name?.trim() ?? '',
    body.address?.trim() ?? '',
    body.latitude ?? null,
    body.longitude ?? null,
    id,
  );
  return c.json({ club: clubView(id) });
});

clubs.post('/:id/invites', async (c) => {
  const user = requireUser(c);
  if (!isUser(user)) return user;
  const id = c.req.param('id');
  const club = db.prepare('SELECT owner_id FROM clubs WHERE id = ?').get(id) as { owner_id: string } | undefined;
  if (!club) return c.json({ error: 'Club not found' }, 404);
  if (club.owner_id !== user.id) return c.json({ error: 'Only the owner can invite people' }, 403);
  const body = await c.req.json<{ emails?: string[] }>();
  const insert = db.prepare('INSERT INTO club_invites (id, club_id, email) VALUES (?, ?, ?)');
  for (const email of body.emails ?? []) {
    const trimmed = email.trim().toLowerCase();
    if (trimmed) {
      insert.run(token(), id, trimmed);
      void notifyUser(trimmed, 'Club invite', 'A club invited you on Cheza');
    }
  }
  return c.json({ club: clubView(id) }, 201);
});

clubs.get('/:id', (c) => {
  const club = clubView(c.req.param('id'));
  if (!club) return c.json({ error: 'Club not found' }, 404);
  return c.json({ club });
});
