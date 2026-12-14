# Supabase setup

You need a Supabase project (the free tier is enough to start). These steps take about 15 minutes.

## 1. Create the project

1. Create a project at https://supabase.com/dashboard. Save the database password.
2. **Project Settings → API**: copy the **Project URL** and the **anon / publishable** key.
3. **Project Settings → API → service_role** key: copy it for the server only. Never put it in the
   frontend or in any `VITE_*` variable.
4. **Project Settings → Database → Connection string**: copy the **Session pooler** URI and put your
   database password in it. This is `DATABASE_URL`.

## 2. Apply the database migrations

The migrations in `supabase/migrations/` create every table, index, function, RLS policy, the public
leaderboard view and the cosmetic/achievement/mission catalog. Use **one** of these:

**A. From this repo (no Supabase CLI needed)** - put `DATABASE_URL` in `.env`, then:

```powershell
npm run db:migrate
```

**B. Supabase CLI**:

```powershell
supabase link --project-ref <your-project-ref>
```

```powershell
supabase db push
```

Both record applied versions in `supabase_migrations.schema_migrations`, so you can switch between them.
You can also set `AUTO_MIGRATE=true` so the API applies pending migrations at startup.

## 3. Authentication

In **Authentication → Sign In / Providers**:

- **Email**: enabled. Choose whether to require email confirmation. If it is on, a player who
  creates an account sees "check your inbox" and keeps playing as before until they confirm.
- **Allow anonymous sign-ins**: **enable this**. Guests start as anonymous users and are upgraded in
  place when they add an email or Google, so nothing is lost. Consider enabling CAPTCHA protection
  for anonymous sign-ins in production (Authentication → Attack Protection).
- **Google** (optional):
  1. In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID** (Web application).
  2. Add the authorized redirect URI `https://<your-project-ref>.supabase.co/auth/v1/callback`.
  3. Paste the client ID and secret into Supabase's Google provider and enable it.
  4. A guest who chooses Google is signed in to their Google account, and the game then merges their
     guest progress into it automatically (once, server-verified).

In **Authentication → URL Configuration**:

- **Site URL**: your production frontend URL, e.g. `https://play.example.com`.
- **Redirect URLs**: add the production URL and `http://localhost:5173` for development.

### JWT verification

The API verifies Supabase access tokens itself:

- Projects using **JWT signing keys** (asymmetric, the default for new projects) are verified via the
  project's JWKS endpoint. Leave `SUPABASE_JWT_SECRET` empty.
- Projects on the **legacy JWT secret** (HS256): set `SUPABASE_JWT_SECRET` to that secret.

## 4. Configure the app

In `.env` (see `.env.example`):

```
DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service role key - server only>
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon / publishable key>
```

Restart `npm run dev`. The API logs no `[sandbox]` lines when it is using Supabase, and
`GET /api/health` reports `"auth":"supabase"`. The sign-in screen now shows **Continue with Google**
if that provider is enabled.

## 5. Make yourself an admin

Sign in once in the game so your profile exists, find your user id under **Authentication → Users**,
then run in the **SQL editor**:

```sql
insert into public.admin_users (user_id, role) values ('<your-user-uuid>', 'admin');
```

The **Admin** tile appears on the home screen after a refresh. Every admin change is written to the
audit log (`public.admin_audit_log`), which is visible in the dashboard.

## Security model

- The browser uses only the anon key. Row Level Security lets a player **read** their own rows, and
  `public.public_leaderboard` exposes display names and scores only. There are no client write policies
  for coins, XP, scores, unlocks or missions.
- All writes go through the API, which connects as the database owner over `DATABASE_URL`, verifies
  each run by replaying it and pays rewards through an idempotent ledger.
- The service-role key is used for one thing: deleting the auth user when a player deletes their account.
  Without it, account deletion still removes all game data, but the auth user remains.

## Backups

- Supabase takes daily backups on paid plans (Database → Backups); enable Point-in-Time Recovery for
  production if you need finer-grained restores.
- For your own copies: `supabase db dump --data-only -f backup.sql` (or `pg_dump "$DATABASE_URL"`) on a schedule.
- Players can download their own data any time from **Profile → Export my data**.
