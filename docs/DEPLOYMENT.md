# Deployment

## Quickest: one Vercel project (web + API together)

The repository is set up to deploy to Vercel as a single project: the web app is served as static
files and the API runs as one serverless function under `/api`. [vercel.json](../vercel.json) runs
[scripts/build-vercel.mjs](../scripts/build-vercel.mjs), which applies database migrations, builds the
web app and bundles the API using Vercel's Build Output API. The site and the API share one domain, so
no CORS setup is needed, and the game works on phones out of the box.

You need a Postgres database. Pick one of two ways to sign players in:

| | **A. Built-in auth (fastest)** | **B. Supabase Auth** |
| --- | --- | --- |
| Database | Any Postgres: add **Neon** or **Supabase** from Vercel → Storage (Marketplace) | Your Supabase project ([SUPABASE_SETUP.md](SUPABASE_SETUP.md)) |
| Sign-in | Guest + email/password, handled by the API | Guest (anonymous), email, Google via Supabase |
| Extra setup | One secret | Supabase dashboard settings |

### Steps

1. Push this repository to GitHub (or GitLab/Bitbucket).
2. In Vercel: **Add New → Project**, import the repository. Leave **Root Directory** as the repository
   root and **Framework Preset** as *Other*. `vercel.json` already sets the install and build commands.
3. Add the database:
   - **A:** open the project's **Storage** tab, add a Postgres database (Neon or Supabase) and connect it to
     the project. That adds `DATABASE_URL` (and related variables) to the project.
   - **B:** add `DATABASE_URL` yourself: your Supabase **Transaction pooler** URI (port 6543), which suits
     serverless functions.
4. Add environment variables (**Settings → Environment Variables**, all environments):

   | Variable | A. Built-in auth | B. Supabase Auth |
   | --- | --- | --- |
   | `AUTH_MODE` | `standalone` | (leave unset) |
   | `AUTH_JWT_SECRET` | a random 64-character hex string (command below) | (leave unset) |
   | `SUPABASE_URL` | (leave unset) | `https://<ref>.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | (leave unset) | service-role key (server only) |
   | `VITE_SUPABASE_URL` | (leave unset) | `https://<ref>.supabase.co` |
   | `VITE_SUPABASE_ANON_KEY` | (leave unset) | anon / publishable key |
   | `TRUST_PROXY` | `true` | `true` |
   | `ANTHROPIC_API_KEY` | optional: Claude-polished coach tips | optional |

   Generate the secret with:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Do **not** set `NODE_ENV` on Vercel. Setting it to `production` makes the install skip the
   devDependencies the build needs. The API already treats Vercel as production.
5. **Deploy.** The build log shows "Applying database migrations", then the web build and the API bundle.
   If `DATABASE_URL` wasn't available during the build, run the migrations once from your machine
   (`npm run db:migrate` with that `DATABASE_URL`; add `AUTH_MODE=standalone` for option A), or set
   `AUTO_MIGRATE=true`.
6. Open `https://<your-project>.vercel.app/api/health`. It should return `"ok":true,"db":"pg"` and
   `"auth":"standalone"` (A) or `"auth":"supabase"` (B). Then open the site on your phone and play a level.
7. **B only:** in Supabase **Authentication → URL Configuration**, set the Site URL to your Vercel
   domain and enable **Anonymous sign-ins**.

**Admin access.** With built-in auth, emails are not verified, so nobody becomes admin by signing up.
Sign up in the game, then grant yourself admin in your database's SQL editor:

```sql
insert into public.admin_users (user_id, role)
select id, 'admin' from auth.users where email = 'you@example.com';
```

**Limits to know.** Per-player run limits are enforced in the database. The HTTP rate limiter is
in-memory, so on serverless it applies per warm instance. The API function's first request after a
quiet period takes about a second longer (cold start).

To check the build locally before deploying:

```powershell
node scripts/build-vercel.mjs
```

---

## Alternative: separate web host and API server

Two pieces get deployed:

| Piece | What it is | Hosting options |
| --- | --- | --- |
| **Web** (`apps/web`) | Static files (HTML/JS/CSS), a single-page app | Vercel, Netlify, Cloudflare Pages, any static host or CDN |
| **API** (`apps/server`) | Long-running Node.js 20+ server | Fly.io, Render, Railway, a container platform, or a VM |

Plus the Supabase project from [SUPABASE_SETUP.md](SUPABASE_SETUP.md).

## 1. Database

Apply migrations against production once (and after every update that adds a migration):

```powershell
npm run db:migrate
```

Or set `AUTO_MIGRATE=true` on the API so it applies them at startup.

## 2. API server

### Environment

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Supabase session-pooler URI |
| `SUPABASE_URL` | `https://<ref>.supabase.co` |
| `SUPABASE_JWT_SECRET` | only for legacy HS256 projects |
| `SUPABASE_SERVICE_ROLE_KEY` | service-role key (secret; for account deletion) |
| `CORS_ORIGINS` | your web origin(s), e.g. `https://play.example.com` |
| `TRUST_PROXY` | `true` behind a load balancer / proxy |
| `PORT` | usually set by the platform (default 8787) |
| `LLM_COACH` / `ANTHROPIC_API_KEY` | optional, see README |

In production the server refuses to start without `DATABASE_URL` and `SUPABASE_URL`, so the
development sandbox can never be used by accident.

### Option A: container (Dockerfile included)

From the repository root:

```powershell
docker build -f apps/server/Dockerfile -t flappy-api .
```

```powershell
docker run -p 8787:8787 --env-file .env flappy-api
```

The image runs as a non-root user and has a health check on `GET /api/health`.

### Option B: plain Node.js

```powershell
npm ci
```

```powershell
npm run build -w @flappy/server
```

```powershell
npm start -w @flappy/server
```

Run it under a process manager (systemd, pm2) or your platform's Node runtime. Keep the repository
layout: the server looks for migrations in `supabase/migrations` (override with `MIGRATIONS_DIR`).

## 3. Web app

Build with the public variables set:

| Variable | Value |
| --- | --- |
| `VITE_API_URL` | API origin, e.g. `https://api.example.com` (empty if `/api` is served from the same origin) |
| `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | anon / publishable key |

```powershell
npm run build -w @flappy/web
```

Upload `apps/web/dist/`. The app uses client-side routing, so every path must serve `index.html`:

- **Vercel**: `apps/web/vercel.json` already rewrites all paths. Set the project root to `apps/web`,
  build command `npm run build`, output `dist`.
- **Netlify / Cloudflare Pages**: `apps/web/public/_redirects` is copied into the build.
- **Anything else**: configure a fallback to `/index.html` for unknown paths.

Then add the web origin to `CORS_ORIGINS` on the API, and to Supabase's Site URL and Redirect URLs.

### Same-origin alternative

If you put a reverse proxy (nginx, Caddy, a CDN) in front that serves `dist/` and forwards `/api/*`
to the API, leave `VITE_API_URL` empty. You don't need CORS then.

## 4. After deploying

1. `GET https://<api>/api/health` should return `{"ok":true,"db":"pg","auth":"supabase",...}`.
2. Open the site, play a run as a guest, check the result screen shows rewards.
3. Create an account and confirm the guest progress is kept.
4. Grant yourself admin (see the Supabase guide) and open **Admin → Overview**.

## Operations

- **Logs**: the API logs structured JSON (one line per request) to stdout.
- **Scaling**: the API is stateless apart from small in-memory caches and per-player rate limits, so
  you can run several instances. Rate limits are then per instance; put a shared limiter in front if
  you need strict global limits.
- **Backups**: see the Supabase guide. Players can export their own data from their profile.
- **Updating**: deploy the API first (migrations are backward compatible), then the web app.
