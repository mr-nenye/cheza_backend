# Supabase dev and prod

## Where this stands

The Cursor Supabase connection is pinned to one project, ref `bemptdizmblbsjmsfedq` (`https://bemptdizmblbsjmsfedq.supabase.co`). Confirm in the dashboard whether that project is `cheza-dev` or `cheza-prod`.

Applied there, with no seed rows:

- `20261123102612_init` creates the Cheza tables, enables row level security, and revokes `anon` and `authenticated`.
- `20261123102902_revoke_rls_auto_enable` stops the public Data API from calling Supabase's `rls_auto_enable` helper.

The same SQL is in `backend/supabase/migrations/`. The other project does not have it yet. Point the Supabase connection at that project's ref and apply the same two files. Do not paste dev rows into prod.

The API still reads the local SQLite file. Switching `backend/src/db.ts` to Postgres is the next change, after `DATABASE_URL` and `SUPABASE_SECRET_KEY` are in `.env.development` (see `.env.example`).

## CI/CD

Schema deploys belong to [cheza_backend](https://github.com/mr-nenye/cheza_backend). That is the only repo with a `supabase/` directory. [cheza_mobile](https://github.com/mr-nenye/cheza_mobile) keeps talking to the Hono API and is not linked to either database.

| Workflow | When it runs | Target |
| --- | --- | --- |
| `Supabase CI` | every pull request | a local database on the runner |
| `Deploy migrations to cheza-dev` | push to `develop`, or a manual run | cheza-dev |
| `Deploy migrations to cheza-prod` | push to `main`, or a manual run | cheza-prod |

GitHub repository secrets on `mr-nenye/cheza_backend`:

| Secret | Value |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Account access token. When creating it, grant Read on Project Settings, API Keys, and API Key Secrets. |
| `CHEZA_DEV_PROJECT_ID` | Reference ID of cheza-dev |
| `CHEZA_DEV_DB_PASSWORD` | Database password of cheza-dev |
| `CHEZA_PROD_PROJECT_ID` | Reference ID of cheza-prod |
| `CHEZA_PROD_DB_PASSWORD` | Database password of cheza-prod |

Create `develop` from `main` once those secrets exist. A push to `develop` applies the migrations to cheza-dev. Merging `develop` into `main` applies the same files to cheza-prod. Do not also turn on the dashboard GitHub integration. That deploys the same migrations a second time.

Supabase replaces the encrypted SQLite file the API uses today. The phone keeps talking to the Hono API. You want two Supabase projects, `cheza-dev` and `cheza-prod`, and the same SQL migrations applied to both.

The mobile app never gets a Supabase key. `src/api/client.ts` already calls `EXPO_PUBLIC_API_URL` (or `http://<your machine>:4000`). Auth, sessions, and password hashes stay in `backend/src`. Only the database moves.

## 1. Create the two projects

1. In the [Supabase dashboard](https://supabase.com/dashboard), create a project named `cheza-dev`. Pick a region close to you. Save the database password in a password manager.
2. Create a second project named `cheza-prod`, same region, different password.
3. From each project's URL, copy the project ref (the id in `https://supabase.com/dashboard/project/<project-ref>`). The same id is listed as **Reference ID** under **Settings → General**.
4. In each project, copy the project URL and the secret key. See the next section for where those live in the current dashboard.
5. Use the free tier for dev. A free project pauses after inactivity, so put production on a paid plan once real users depend on it.

### Where the values are

The dashboard no longer has a **Project Settings → API** page.

| What you need | Where it is | Env name |
| --- | --- | --- |
| Project URL, `https://<reference-id>.supabase.co` | **Connect** at the top of the project, or build it from **Settings → General → Reference ID** | `SUPABASE_URL` |
| Secret key, starts with `sb_secret_` | **Settings → API Keys** | `SUPABASE_SECRET_KEY` |
| Legacy `service_role` key, starts with `eyJ` | **Settings → API Keys → Legacy** | same variable, only if you have no `sb_secret_` key yet |

**API Keys** lists keys only. The project URL is not on that page.

Do not copy the address in the browser bar (`supabase.com/dashboard/project/...`). That is the dashboard, not the API.

Leave the publishable key (`sb_publishable_` or the old `anon` key) out of the app. The phone talks to your API, not to Supabase.

If you only see a long key starting with `eyJ` labeled `service_role`, that is the legacy key. It still works. You can use it, or click **Create new API keys** and use the new `sb_secret_` key instead.

## 2. Install the CLI in the backend

Docker Desktop has to be running. Supabase's local database runs in Docker.

```bash
cd "/Users/rnwke/Desktop/My app/backend"
brew install supabase/tap/supabase
supabase login
supabase init
```

`supabase init` creates `backend/supabase/`. Commit that folder. Do not commit `supabase/.temp`.

Add this to `backend/.gitignore` if it is not already there:

```
.env
.env.*
supabase/.temp
```

## 3. Write the schema once

Your tables live in `backend/src/db.ts`: `users`, `codes`, `sessions`, `rate_limits`, `spots`, `saved_spots`, `visited_spots`, `lists`, `list_spots`, `clubs`, `club_sports`, `club_invites`, `events`, `event_invites`, `event_joins`, `teams`, `people`, `competitions`, `matches`, plus the later columns added with `ALTER TABLE` (`username`, `home_area`, `settings_json`, `apple_sub`, `google_sub`, event coordinates, and so on).

```bash
supabase migration new init
```

Put the full Postgres schema in `supabase/migrations/<timestamp>_init.sql`. Translate the SQLite definitions as you go:

- `INTEGER` flags (`verified`, `used`, `paid`) become `boolean` or `smallint`.
- Keep ids as `text primary key`. The API generates them.
- There is no `rowid`. The "latest code" query in `backend/src/routes/auth.ts` should order by `created_at` once you add that column.
- `PRAGMA` and SQLCipher go away. Supabase encrypts the disk.

Turn on Row Level Security for every table in that migration and grant nothing to `anon` or `authenticated`. The API will connect with the secret key, which bypasses RLS. That keeps the current security model: the phone cannot query the database.

Check it locally:

```bash
supabase start
supabase db reset
```

Studio is at `http://127.0.0.1:54323`.

## 4. Push that schema to dev, then prod

Link only points at one hosted project at a time. Dev first.

```bash
supabase link --project-ref <cheza-dev-ref>
supabase db push
```

Confirm the tables in the `cheza-dev` dashboard. Then:

```bash
supabase link --project-ref <cheza-prod-ref>
supabase db push
supabase link --project-ref <cheza-dev-ref>
```

Link back to dev when you are done so the next command cannot hit production by habit. After this, every schema change is a new file from `supabase migration new <name>`, applied with `supabase db push`. Same files, both projects. Do not edit tables by hand in the prod dashboard.

## 5. Point the API at one project

In each hosted project, open **Project Settings → Database → Connection string** and copy the **Session pooler** URI (port `5432`). This API is a long-running Node process, so session mode is the right pool. Leave migrations to `supabase db push`.

`backend/.env.development`:

```
CHEZA_ENV=development
CHEZA_SEED=1
DATABASE_URL=postgresql://...session pooler uri for cheza-dev...
SUPABASE_URL=https://<cheza-dev-ref>.supabase.co
SUPABASE_SECRET_KEY=<dev sb_secret_ key>
```

`backend/.env.production` (on the server only, never in git):

```
CHEZA_ENV=production
CHEZA_SEED=0
DATABASE_URL=postgresql://...session pooler uri for cheza-prod...
SUPABASE_URL=https://<cheza-prod-ref>.supabase.co
SUPABASE_SECRET_KEY=<prod sb_secret_ key>
```

`CHEZA_SEED=0` matters. `backend/src/db.ts` inserts Maya (`maya@studio.co` / `spotsnyc24`) whenever the users table is empty. That seed is for dev only.

Load the file that matches the process. Prod stays `CHEZA_ENV=production`, which you already use for CORS, mail, Stripe, and the database key.

The code change that follows this setup is replacing `better-sqlite3` in `backend/src/db.ts` with a Postgres client (`postgres` or `pg`) that reads `DATABASE_URL`. The route files keep their SQL. That is a separate change from creating the projects.

## 6. Point the phone at the API, not at Supabase

Local simulator, nothing to set: the app already uses port `4000` on the Expo host.

A physical device against the dev API:

```
EXPO_PUBLIC_API_URL=http://<your-lan-ip>:4000
```

Store builds, in `mobile/eas.json`:

```json
"development": {
  "env": { "EXPO_PUBLIC_API_URL": "https://api-dev.yourdomain.com" }
},
"production": {
  "env": { "EXPO_PUBLIC_API_URL": "https://api.yourdomain.com" }
}
```

`EXPO_PUBLIC_*` is bundled into the app. A Supabase URL or secret key there would expose the database.

## 7. Daily workflow

1. Change schema in a new migration.
2. `supabase db reset` locally.
3. `supabase db push` while linked to `cheza-dev`.
4. Run the API with `.env.development` and exercise the app.
5. When that is good, link to `cheza-prod`, `supabase db push`, link back to dev.

Prod gets schema only. Copying dev rows into prod is a separate, deliberate export. Do not share the prod database password or secret key with the dev project.

## 8. Photos

`/media/:name` still reads `backend/data/uploads` off local disk. Postgres does not move those files. When you are ready, create a private `media` bucket in each project and upload through the API with the secret key. Dev and prod buckets stay separate, same as the databases.

Skipping the CLI and editing both dashboards by hand will drift. One migration history in `backend/supabase/migrations` is the source of truth.
