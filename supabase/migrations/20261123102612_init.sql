-- Cheza schema translated from the SQLite database in src/db.ts.
-- Flag columns stay smallint so existing SQL that writes 0 and 1 still works.
-- No seed data: Maya is inserted only by the API when CHEZA_SEED is not 0.

create table public.users (
  id text primary key,
  name text not null,
  email text not null unique,
  password_hash text not null,
  salt text not null,
  verified smallint not null default 0,
  bio text not null default '',
  username text not null default '',
  home_area text not null default '',
  sports_json text not null default '[]',
  deletion_at text,
  created_at text not null,
  settings_json text not null default '{}',
  blocked_json text not null default '[]',
  cover_url text not null default '',
  apple_sub text,
  google_sub text
);

create unique index users_apple_sub_key on public.users (apple_sub) where apple_sub is not null;
create unique index users_google_sub_key on public.users (google_sub) where google_sub is not null;

create table public.codes (
  id text primary key,
  user_id text,
  email text not null,
  kind text not null,
  code text not null,
  used smallint not null default 0,
  attempts integer not null default 0,
  expires_at text,
  created_at timestamptz not null default now()
);

create index codes_email_kind_idx on public.codes (email, kind, created_at desc);

create table public.sessions (
  token text primary key,
  user_id text not null,
  expires_at text
);

create index sessions_user_id_idx on public.sessions (user_id);

create table public.rate_limits (
  key text primary key,
  hits integer not null,
  reset_at bigint not null
);

create table public.spots (
  id text primary key,
  sport text not null,
  name text not null,
  address text not null,
  latitude double precision not null,
  longitude double precision not null
);

create table public.saved_spots (
  user_id text not null,
  spot_id text not null,
  primary key (user_id, spot_id)
);

create table public.visited_spots (
  user_id text not null,
  spot_id text not null,
  primary key (user_id, spot_id)
);

create table public.lists (
  id text primary key,
  user_id text not null,
  name text not null
);

create index lists_user_id_idx on public.lists (user_id);

create table public.list_spots (
  list_id text not null,
  spot_id text not null,
  primary key (list_id, spot_id)
);

create table public.clubs (
  id text primary key,
  owner_id text not null,
  name text not null,
  colour text not null,
  home_name text,
  home_address text,
  latitude double precision,
  longitude double precision
);

create index clubs_owner_id_idx on public.clubs (owner_id);

create table public.club_sports (
  club_id text not null,
  sport text not null,
  primary key (club_id, sport)
);

create table public.club_invites (
  id text primary key,
  club_id text not null,
  email text not null
);

create index club_invites_club_id_idx on public.club_invites (club_id);

create table public.events (
  id text primary key,
  owner_id text not null,
  sport text not null,
  format text not null,
  title text not null,
  details text not null default '{}',
  day integer,
  time_minutes integer,
  duration integer,
  place text,
  latitude double precision,
  longitude double precision,
  status text not null default 'draft',
  paid smallint not null default 0
);

create index events_owner_id_idx on public.events (owner_id);
create index events_status_idx on public.events (status);

create table public.event_invites (
  id text primary key,
  event_id text not null,
  name text not null
);

create index event_invites_event_id_idx on public.event_invites (event_id);

create table public.event_joins (
  event_id text not null,
  user_id text not null,
  primary key (event_id, user_id)
);

create table public.teams (
  id text primary key,
  name text not null,
  mark text not null,
  place text not null,
  record text not null,
  sport text not null
);

create table public.people (
  id text primary key,
  name text not null,
  letters text not null,
  meta text not null,
  team_id text
);

create index people_team_id_idx on public.people (team_id);

create table public.competitions (
  id text primary key,
  name text not null,
  sport text not null,
  table_json text not null,
  fixtures_json text not null,
  bracket_json text not null
);

create table public.matches (
  id text primary key,
  competition_id text,
  title text not null,
  home text not null,
  away text not null,
  home_score text,
  away_score text,
  status text not null,
  lineup_json text not null,
  live_json text not null
);

create index matches_competition_id_idx on public.matches (competition_id);

create table public.meta (
  key text primary key,
  value text
);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'users', 'codes', 'sessions', 'rate_limits', 'spots', 'saved_spots', 'visited_spots',
    'lists', 'list_spots', 'clubs', 'club_sports', 'club_invites', 'events', 'event_invites',
    'event_joins', 'teams', 'people', 'competitions', 'matches', 'meta'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated', table_name);
  end loop;
end $$;

alter default privileges in schema public revoke all on tables from anon, authenticated;
