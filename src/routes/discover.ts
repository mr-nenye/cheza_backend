import { Hono } from 'hono';
import { blockedIds, db } from '../db.js';
import type { AppEnv } from '../context.js';

export const discover = new Hono<AppEnv>();

type EventRow = {
  id: string;
  sport: string;
  format: string;
  title: string;
  day: number | null;
  time_minutes: number | null;
  duration: number | null;
  place: string | null;
};

function competition(id: string) {
  const row = db.prepare('SELECT * FROM competitions WHERE id = ?').get(id) as
    | { id: string; name: string; sport: string; table_json: string; fixtures_json: string; bracket_json: string }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    sport: row.sport,
    table: JSON.parse(row.table_json),
    fixtures: JSON.parse(row.fixtures_json),
    bracket: JSON.parse(row.bracket_json),
  };
}

function match(id: string) {
  const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as
    | {
        id: string;
        competition_id: string | null;
        title: string;
        home: string;
        away: string;
        home_score: string | null;
        away_score: string | null;
        status: string;
        lineup_json: string;
        live_json: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    competitionId: row.competition_id,
    title: row.title,
    home: row.home,
    away: row.away,
    homeScore: row.home_score,
    awayScore: row.away_score,
    status: row.status,
    lineup: JSON.parse(row.lineup_json),
    live: JSON.parse(row.live_json),
  };
}

function listedEvent(row: EventRow & { details?: string }) {
  const full = db.prepare('SELECT details FROM events WHERE id = ?').get(row.id) as { details: string };
  const count = db.prepare('SELECT COUNT(*) AS count FROM event_joins WHERE event_id = ?').get(row.id) as { count: number };
  return {
    id: row.id,
    sport: row.sport,
    format: row.format,
    title: row.title,
    place: row.place,
    day: row.day,
    timeMinutes: row.time_minutes,
    duration: row.duration,
    players: count.count,
    details: JSON.parse(full?.details || '{}') as Record<string, unknown>,
  };
}

discover.get('/', (c) => {
  const events = db.prepare(`SELECT id, sport, format, title, day, time_minutes, duration, place FROM events WHERE status = 'published' ORDER BY day, time_minutes`).all() as EventRow[];
  const week = events.map((row) => listedEvent(row));
  const live = match('match-live');
  return c.json({
    next: week[0] ?? null,
    live,
    week,
    competitions: db.prepare('SELECT id, name, sport FROM competitions').all(),
    teams: db.prepare('SELECT * FROM teams').all(),
    people: db.prepare('SELECT * FROM people').all(),
    spots: db.prepare('SELECT * FROM spots LIMIT 6').all(),
  });
});

discover.get('/accounts', (c) => {
  const viewer = c.get('user');
  if (!viewer) return c.json({ error: 'Sign in before continuing' }, 401);
  const q = (c.req.query('q') ?? '').trim().toLowerCase();
  if (q.length < 2) return c.json({ people: [] });
  const people = db
    .prepare(`SELECT id, name FROM users WHERE verified = 1 AND id != ? AND lower(name) LIKE ? LIMIT 12`)
    .all(viewer.id, `%${q}%`) as { id: string; name: string }[];
  return c.json({ people });
});

discover.get('/search', (c) => {
  const q = (c.req.query('q') ?? '').trim().toLowerCase();
  if (!q) return c.json({ events: [], spots: [], teams: [], people: [], competitions: [] });
  const like = `%${q}%`;
  const viewer = c.get('user');
  const hidden = new Set(viewer ? blockedIds(viewer) : []);
  const events = db.prepare(`SELECT id, title, sport, place, owner_id FROM events WHERE status = 'published' AND lower(title) LIKE ?`).all(like) as {
    owner_id: string;
  }[];
  const people = db.prepare('SELECT id, name, meta FROM people WHERE lower(name) LIKE ?').all(like) as { id: string }[];
  return c.json({
    events: events.filter((event) => !hidden.has(event.owner_id)),
    spots: db.prepare('SELECT id, name, sport, address FROM spots WHERE lower(name) LIKE ? OR lower(sport) LIKE ?').all(like, like),
    teams: db.prepare('SELECT id, name, sport, place FROM teams WHERE lower(name) LIKE ?').all(like),
    people: people.filter((person) => !hidden.has(person.id)),
    competitions: db.prepare('SELECT id, name, sport FROM competitions WHERE lower(name) LIKE ?').all(like),
  });
});

discover.get('/competitions/:id', (c) => {
  const row = competition(c.req.param('id'));
  if (!row) return c.json({ error: 'Competition not found' }, 404);
  return c.json({ competition: row });
});

discover.get('/matches/:id', (c) => {
  const row = match(c.req.param('id'));
  if (!row) return c.json({ error: 'Match not found' }, 404);
  return c.json({ match: row });
});

discover.get('/teams/:id', (c) => {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(c.req.param('id'));
  if (!team) return c.json({ error: 'Team not found' }, 404);
  const roster = db.prepare('SELECT id, name, letters, meta FROM people WHERE team_id = ?').all(c.req.param('id'));
  return c.json({ team, roster });
});

discover.get('/people/:id', (c) => {
  const person = db.prepare('SELECT * FROM people WHERE id = ?').get(c.req.param('id')) as { team_id: string | null } | undefined;
  if (!person) return c.json({ error: 'Person not found' }, 404);
  const team = person.team_id ? db.prepare('SELECT id, name, mark, sport FROM teams WHERE id = ?').get(person.team_id) : null;
  return c.json({ person, team });
});
