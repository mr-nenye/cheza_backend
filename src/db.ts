import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import { hashPassword } from './password.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'data', 'cheza.sqlite');
mkdirSync(dirname(file), { recursive: true });

function databaseSecret() {
  const fromEnv = process.env.CHEZA_DB_KEY?.trim();
  if (fromEnv) return fromEnv;
  if (process.env.CHEZA_ENV === 'production') {
    throw new Error('CHEZA_DB_KEY is required when CHEZA_ENV=production');
  }
  const keyFile = join(homedir(), '.cheza', 'db.key');
  mkdirSync(dirname(keyFile), { recursive: true });
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  return readFileSync(keyFile, 'utf8').trim();
}

function passphrase() {
  return createHash('sha256').update(databaseSecret()).digest('hex');
}

function plaintextDatabase(path: string) {
  if (!existsSync(path)) return true;
  const header = readFileSync(path).subarray(0, 15);
  return header.length < 15 || header.toString('latin1') === 'SQLite format 3';
}

function openDatabase() {
  const key = passphrase();
  const plain = plaintextDatabase(file);
  const database = new Database(file);
  if (plain) database.pragma('wal_checkpoint(TRUNCATE)');
  database.pragma(`cipher='sqlcipher'`);
  database.pragma('legacy=4');
  database.pragma(plain ? `rekey='${key}'` : `key='${key}'`);
  return database;
}

export const db = openDatabase();

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    bio TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    home_area TEXT NOT NULL DEFAULT '',
    sports_json TEXT NOT NULL DEFAULT '[]',
    deletion_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS codes (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    email TEXT NOT NULL,
    kind TEXT NOT NULL,
    code TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT
  );
  CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    hits INTEGER NOT NULL,
    reset_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS spots (
    id TEXT PRIMARY KEY,
    sport TEXT NOT NULL,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS saved_spots (
    user_id TEXT NOT NULL,
    spot_id TEXT NOT NULL,
    PRIMARY KEY (user_id, spot_id)
  );
  CREATE TABLE IF NOT EXISTS visited_spots (
    user_id TEXT NOT NULL,
    spot_id TEXT NOT NULL,
    PRIMARY KEY (user_id, spot_id)
  );
  CREATE TABLE IF NOT EXISTS lists (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS list_spots (
    list_id TEXT NOT NULL,
    spot_id TEXT NOT NULL,
    PRIMARY KEY (list_id, spot_id)
  );
  CREATE TABLE IF NOT EXISTS clubs (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    colour TEXT NOT NULL,
    home_name TEXT,
    home_address TEXT,
    latitude REAL,
    longitude REAL
  );
  CREATE TABLE IF NOT EXISTS club_sports (
    club_id TEXT NOT NULL,
    sport TEXT NOT NULL,
    PRIMARY KEY (club_id, sport)
  );
  CREATE TABLE IF NOT EXISTS club_invites (
    id TEXT PRIMARY KEY,
    club_id TEXT NOT NULL,
    email TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    sport TEXT NOT NULL,
    format TEXT NOT NULL,
    title TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '{}',
    day INTEGER,
    time_minutes INTEGER,
    duration INTEGER,
    place TEXT,
    latitude REAL,
    longitude REAL,
    status TEXT NOT NULL DEFAULT 'draft',
    paid INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS event_invites (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS event_joins (
    event_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (event_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mark TEXT NOT NULL,
    place TEXT NOT NULL,
    record TEXT NOT NULL,
    sport TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    letters TEXT NOT NULL,
    meta TEXT NOT NULL,
    team_id TEXT
  );
  CREATE TABLE IF NOT EXISTS competitions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sport TEXT NOT NULL,
    table_json TEXT NOT NULL,
    fixtures_json TEXT NOT NULL,
    bracket_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    competition_id TEXT,
    title TEXT NOT NULL,
    home TEXT NOT NULL,
    away TEXT NOT NULL,
    home_score TEXT,
    away_score TEXT,
    status TEXT NOT NULL,
    lineup_json TEXT NOT NULL,
    live_json TEXT NOT NULL
  );
`);

export type UserRow = {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  salt: string;
  verified: number;
  bio: string;
  username: string;
  home_area: string;
  sports_json: string;
  deletion_at: string | null;
  created_at: string;
  settings_json: string;
  blocked_json: string;
  cover_url: string;
  apple_sub: string | null;
  google_sub: string | null;
};

export type AccountSettings = {
  radiusMiles: number | null;
  invites: boolean;
  reminders: boolean;
  scores: boolean;
  messages: boolean;
  visibility: 'everyone' | 'only-me';
  going: boolean;
  availability: string;
  pushToken: string;
};

export function accountSettings(user: UserRow): AccountSettings {
  const fallback: AccountSettings = {
    radiusMiles: null,
    invites: false,
    reminders: false,
    scores: false,
    messages: false,
    visibility: 'everyone',
    going: false,
    availability: '',
    pushToken: '',
  };
  try {
    return { ...fallback, ...JSON.parse(user.settings_json || '{}') };
  } catch {
    return fallback;
  }
}

export function blockedIds(user: UserRow) {
  try {
    const parsed = JSON.parse(user.blocked_json || '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function publicUser(user: UserRow) {
  let sports: { sport: string; level: string }[] = [];
  try {
    const parsed = JSON.parse(user.sports_json || '[]') as { sport: string; level: string }[];
    if (Array.isArray(parsed)) sports = parsed;
  } catch {
    sports = [];
  }
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    bio: user.bio,
    username: user.username ?? '',
    homeArea: user.home_area ?? '',
    sports,
    verified: Boolean(user.verified),
    deletionAt: user.deletion_at,
    coverUrl: user.cover_url ?? '',
    settings: accountSettings(user),
    blocked: blockedIds(user),
  };
}

function ensureUserColumns() {
  const columns = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  const names = new Set(columns.map((column) => column.name));
  if (!names.has('username')) db.exec(`ALTER TABLE users ADD COLUMN username TEXT NOT NULL DEFAULT ''`);
  if (!names.has('home_area')) db.exec(`ALTER TABLE users ADD COLUMN home_area TEXT NOT NULL DEFAULT ''`);
  if (!names.has('sports_json')) db.exec(`ALTER TABLE users ADD COLUMN sports_json TEXT NOT NULL DEFAULT '[]'`);
  if (!names.has('deletion_at')) db.exec('ALTER TABLE users ADD COLUMN deletion_at TEXT');
  if (!names.has('settings_json')) db.exec(`ALTER TABLE users ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}'`);
  if (!names.has('blocked_json')) db.exec(`ALTER TABLE users ADD COLUMN blocked_json TEXT NOT NULL DEFAULT '[]'`);
  if (!names.has('cover_url')) db.exec(`ALTER TABLE users ADD COLUMN cover_url TEXT NOT NULL DEFAULT ''`);
  if (!names.has('apple_sub')) db.exec('ALTER TABLE users ADD COLUMN apple_sub TEXT');
  if (!names.has('google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
}

function ensureSessionColumns() {
  const columns = db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
  if (!columns.some((column) => column.name === 'expires_at')) {
    db.exec('ALTER TABLE sessions ADD COLUMN expires_at TEXT');
  }
}

ensureUserColumns();

function ensureCodeColumns() {
  const columns = db.prepare('PRAGMA table_info(codes)').all() as { name: string }[];
  const names = new Set(columns.map((column) => column.name));
  if (!names.has('attempts')) db.exec('ALTER TABLE codes ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0');
  if (!names.has('expires_at')) db.exec('ALTER TABLE codes ADD COLUMN expires_at TEXT');
}

ensureCodeColumns();
ensureSessionColumns();

function seed() {
  if (process.env.CHEZA_SEED === '0') return;
  const existing = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  if (existing.count > 0) return;

  const password = hashPassword('spotsnyc24');
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, salt, verified, bio, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(
    'user-maya',
    'Maya Chen',
    'maya@studio.co',
    password.hash,
    password.salt,
    '',
    new Date().toISOString(),
  );
}

function ensureEventCoordinates() {
  const columns = db.prepare('PRAGMA table_info(events)').all() as { name: string }[];
  if (!columns.some((column) => column.name === 'latitude')) {
    db.exec('ALTER TABLE events ADD COLUMN latitude REAL');
    db.exec('ALTER TABLE events ADD COLUMN longitude REAL');
  }
}

function clearPlaceholderData() {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
  const cleared = db.prepare(`SELECT value FROM meta WHERE key = 'placeholders-cleared'`).get();
  if (cleared) return;
  db.exec(`
    DELETE FROM event_joins;
    DELETE FROM event_invites;
    DELETE FROM events;
    DELETE FROM list_spots;
    DELETE FROM lists;
    DELETE FROM saved_spots;
    DELETE FROM visited_spots;
    DELETE FROM club_invites;
    DELETE FROM club_sports;
    DELETE FROM clubs;
    DELETE FROM people;
    DELETE FROM teams;
    DELETE FROM matches;
    DELETE FROM competitions;
    DELETE FROM spots;
  `);
  db.prepare(`UPDATE users SET bio = '' WHERE bio = 'Bars, cafés, and pickup games around downtown.'`).run();
  db.prepare(`INSERT INTO meta (key, value) VALUES ('placeholders-cleared', '1')`).run();
}

export function purgeDeletedAccounts() {
  const due = db
    .prepare(`SELECT id FROM users WHERE deletion_at IS NOT NULL AND deletion_at <= ?`)
    .all(new Date().toISOString()) as { id: string }[];
  for (const { id } of due) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM codes WHERE user_id = ?').run(id);
    const clubs = db.prepare('SELECT id FROM clubs WHERE owner_id = ?').all(id) as { id: string }[];
    for (const club of clubs) {
      db.prepare('DELETE FROM club_invites WHERE club_id = ?').run(club.id);
      db.prepare('DELETE FROM club_sports WHERE club_id = ?').run(club.id);
    }
    db.prepare('DELETE FROM clubs WHERE owner_id = ?').run(id);
    const events = db.prepare('SELECT id FROM events WHERE owner_id = ?').all(id) as { id: string }[];
    for (const event of events) {
      db.prepare('DELETE FROM event_invites WHERE event_id = ?').run(event.id);
      db.prepare('DELETE FROM event_joins WHERE event_id = ?').run(event.id);
    }
    db.prepare('DELETE FROM events WHERE owner_id = ?').run(id);
    db.prepare('DELETE FROM event_joins WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }
  return due.length;
}

function protectDatabase() {
  chmodSync(file, 0o600);
  db.pragma('wal_checkpoint(TRUNCATE)');
  const backups = join(root, 'data', 'backups');
  mkdirSync(backups, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  copyFileSync(file, join(backups, `cheza-${stamp}.sqlite`));
}

seed();
ensureEventCoordinates();
clearPlaceholderData();
purgeDeletedAccounts();
db.prepare(`DELETE FROM sessions WHERE expires_at IS NULL OR expires_at = '' OR expires_at <= ?`).run(new Date().toISOString());
protectDatabase();
