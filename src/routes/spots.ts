import { Hono } from 'hono';
import { db } from '../db.js';
import type { AppEnv } from '../context.js';

export const spots = new Hono<AppEnv>();

type Spot = {
  id: string;
  sport: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
};

function distance(lat: number, lng: number, spot: Spot) {
  const dLat = spot.latitude - lat;
  const dLng = spot.longitude - lng;
  return Math.hypot(dLat, dLng);
}

spots.get('/', (c) => {
  const sport = c.req.query('sport');
  const lat = Number(c.req.query('lat'));
  const lng = Number(c.req.query('lng'));
  const rows = db.prepare('SELECT * FROM spots').all() as Spot[];
  const filtered = sport ? rows.filter((spot) => spot.sport.toLowerCase() === sport.toLowerCase()) : rows;
  const radius = Number(c.req.query('radius'));
  const miles = (spot: Spot) => distance(lat, lng, spot) * 69;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    filtered.sort((a, b) => distance(lat, lng, a) - distance(lat, lng, b));
    if (Number.isFinite(radius) && radius > 0) {
      const nearby = filtered.filter((spot) => miles(spot) <= radius);
      return c.json({ spots: nearby });
    }
  }
  return c.json({ spots: filtered });
});

spots.get('/:id', (c) => {
  const spot = db.prepare('SELECT * FROM spots WHERE id = ?').get(c.req.param('id'));
  if (!spot) return c.json({ error: 'Spot not found' }, 404);
  return c.json({ spot });
});
