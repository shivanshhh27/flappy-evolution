# Flappy Evolution

An original, browser-based arcade flyer with **AI at its core**. In *The Great Sky Race* you race
**CIRRUS**, an AI bird that plans its flight by simulating the real game physics and adapts to your
skill, across six levels. You have three lives per level. Plus a head-to-head **Versus AI** mode,
adaptive difficulty, server-verified rewards, missions, cosmetics, leaderboards and an admin dashboard.

Tap, click or press <kbd>Space</kbd> to flap. Thread the gaps. Reach the finish line before your lives
run out, and out-score CIRRUS.

**Hackathon checklist:** [docs/HACKATHON.md](docs/HACKATHON.md) maps every required component to
the game and the code. **Deploying:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (one Vercel project).

> All art, sound and music are generated procedurally in code (Canvas 2D + Web Audio). No assets,
> names or branding from any existing game are used.

- **Game:** Phaser 3 (fixed 60 Hz simulation, interpolated rendering), React + TypeScript UI
- **API:** Node.js (Fastify 5) - verifies every run by replaying it, owns all rewards
- **Data & auth:** Supabase (Postgres, Auth, Row Level Security)
- **Shared logic:** `packages/core` - the same deterministic simulation runs in the browser and on the server

---

## Quick start (no accounts or keys needed)

Requires Node.js 20+.

```powershell
npm install
```

```powershell
npm run dev
```

Open http://localhost:5173. The API runs on http://localhost:8787.

With no `.env`, the server runs a **local sandbox**: an embedded Postgres (PGlite) stored in
`apps/server/.data/` with the real migrations applied, plus local email/password and guest sign-in.
Everything works offline except Google sign-in. In production the server instead needs a Postgres
`DATABASE_URL` plus Supabase Auth or the built-in auth (`AUTH_MODE=standalone`); see the deployment guide.

To try the admin dashboard locally, sign up with an email listed in `LOCAL_ADMIN_EMAILS`
(the template uses `admin@flappy.test`) and open **Admin** on the home screen.

### Checks

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
npm run build
```

---

## Features

| Area | What's there |
| --- | --- |
| Story: The Great Sky Race | 6 levels (Meadow → Volcano), each longer, faster and tighter with a smarter CIRRUS, unlocked in order. 3 lives with shielded respawn, heart power-ups, 3 stars per level (finish, beat CIRRUS, no lives lost), best points saved, Next level / Replay. Welcome screen with story, rules and controls on first visit. |
| AI rival (CIRRUS) | Deterministic planner: searches flap sequences over the real physics, rejecting futures that lose a life. Skill sets look-ahead, search budget, aim precision and how often it misjudges a gap. It adapts to the player's measured skill (up to 12 points sharper, at most 4 easier). In the game it flies ahead of you while it leads on points and behind you while you lead. The server re-flies it to decide every duel. **Versus AI** mode: 40-pipe head-to-head on points (Easier / Matched / Harder). |
| Modes | **Classic** (fixed, never adjusted), **Evolve** (AI-tuned, unranked), **Hardcore** (moving gaps, speed-up, deadly ceiling), **Coin Rush** (coin arcs and gems), **Survival** (wind, gravity shifts, fog, speed surges), **Daily Challenge** (one seeded course per UTC day with 3 stars and a ghost of your best run). Admins can enable or disable modes and tune them within tested limits. |
| Screens | Home, how to play, Sky Race levels, modes, gameplay with pause/resume/restart, results, collection (birds, worlds, trails), daily and weekly missions, achievements, progress map, leaderboards, stats and AI dashboard, profile (history, export, delete), settings, sign in / create account, admin. |
| Progression | Coins, XP, levels, daily streaks, 20+ achievements, unlockable birds, worlds and trails. Cosmetic only: nothing affects flight, so there is no pay-to-win. |
| Missions | 3 daily and 3 weekly missions, targets tuned to the player, reset at 00:00 UTC (weekly on Monday). Claimed exactly once. |
| AI Game Brain | Rule-based player model (skill rating, accuracy, entry bias, consistency, survival, tilt detection) drives Evolve difficulty inside hard safety limits, with a plain-language explanation. Ranked modes are never adjusted. After a run, a coach tip grounded only in measured data; players can turn it off. Optionally polished by Claude (see below). |
| Leaderboards | Global and weekly boards per ranked mode, plus a daily board for the Daily Challenge. Paginated, ties go to whoever got there first, runs under review are excluded. |
| Accessibility | Reduce motion (no shake, flashes or bobbing; respects the OS setting), music and SFX volumes, optional vibration, keyboard play, focus states, screen-reader labels. Responsive for phones and desktop. |
| Accounts | Guest play from the first second, upgrade to email/password or Google without losing progress, or merge guest progress into an existing account. Data export and full account deletion. |
| Offline | Finished runs that couldn't be sent are queued locally and submitted later. Offline practice runs are clearly labelled and earn nothing. |

## How cheating is prevented

The client never tells the server what it scored. It sends the run's **flap timeline** (the frames
where the player flapped). The server:

1. issues each run a server-chosen seed and config (`/api/runs/start`, with idempotency keys);
2. **re-simulates** the timeline with the shared deterministic engine to get the real score, coins and death;
3. checks real elapsed time against simulated time (sped-up clients are flagged `too_fast`), session
   ownership and expiry, input sanity, and that the client's claimed score matches the replay;
4. computes rewards itself and writes them to an **idempotent reward ledger** (each grant has a unique
   key, so retries and duplicate submissions can never pay twice);
5. holds suspicious runs for admin review: they earn nothing and aren't ranked until approved.

Players can't write to coins, XP, scores or unlocks directly: Postgres RLS only lets them read
their own rows, and all writes go through the API. Starting runs is rate-limited per player.

## Optional: Claude-polished coach tips

The coach always works without an LLM. If you enable it, the server asks Claude to reword the
rule-based tip in a friendlier voice. It gets only the measured facts, must keep every number, and
any reply with a number that isn't in the facts is discarded. It runs at most once per finished run
(never during gameplay), is capped per player per day (`LLM_DAILY_LIMIT_PER_USER`) and falls back
to the rule-based tip on any error.

- Model: `claude-opus-5-5` (override with `ANTHROPIC_MODEL`).
- **Server-side fallbacks are enabled** (`server-side-fallback-2026-07-01`, `fallbacks: "default"`):
  if a request is declined by a safety classifier, the API retries on a fallback model automatically.
- Credentials: `ant auth login` on the server machine then `LLM_COACH=true`, or set `ANTHROPIC_API_KEY`.

## Project layout

```
packages/core/          Deterministic sim (lives, hearts), replay encoding, fairness solver, modes,
                        story levels, AI rival (CIRRUS), daily challenge, catalog, progression math,
                        AI brain, UTC time helpers (+ tests)
apps/server/            Fastify API: auth, runs, rewards, missions, cosmetics, leaderboards,
                        AI brain, account (merge/export/delete), admin (+ integration tests)
apps/web/               React app + Phaser game (src/game), procedural art (src/art), screens, UI kit
supabase/migrations/    Schema, RLS/security, catalog seed - usable with the Supabase CLI
scripts/build-vercel.mjs  Vercel build: web app + API function (Build Output API)
docs/                   Hackathon checklist, Supabase setup and deployment guides
```

## Credentials you need

| For | What | Where it goes |
| --- | --- | --- |
| Local development | Nothing | - |
| Production database | Supabase Postgres connection string | `DATABASE_URL` (server) |
| Production auth | Supabase project URL | `SUPABASE_URL` (server), `VITE_SUPABASE_URL` (web) |
| Browser sign-in | Supabase anon/publishable key (public) | `VITE_SUPABASE_ANON_KEY` (web) |
| Account deletion | Supabase service-role key (secret) | `SUPABASE_SERVICE_ROLE_KEY` (**server only**) |
| Google sign-in | Google OAuth client ID and secret | Supabase dashboard (not in this repo) |
| Polished coach tips (optional) | `ant auth login`, or an Anthropic API key | `LLM_COACH=true` or `ANTHROPIC_API_KEY` (server) |

Copy `.env.example` to `.env` and fill in what you need. Secrets never go in `VITE_*` variables.

- [Supabase setup](docs/SUPABASE_SETUP.md)
- [Deployment guide](docs/DEPLOYMENT.md)

## Development notes

- `npm run dev` starts both servers. Or separately: `npm run dev -w @flappy/server` and `npm run dev -w @flappy/web`.
- Reset the sandbox by stopping the server and deleting `apps/server/.data/`.
- Catalog changes: edit `packages/core/src/catalog.ts`, run `npm run gen:seed` to regenerate the seed
  migration (a test fails if they drift apart).
- In development builds only, `window.__fe` exposes the scene, and `__fe.scene.devAutopilot = true`
  lets a bot fly (used for end-to-end testing). Both are compiled out of production builds.
