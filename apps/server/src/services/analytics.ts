/** Personal statistics dashboard data. All values are computed from verified results. */
import { many, toIso, type Ctx } from './common.js';
import { getAiProfile } from './brain.js';
import { getBundle } from './player.js';

export async function getDashboard(ctx: Ctx, userId: string) {
  const [bundle, ai, recent, perDay, byMode, deaths] = await Promise.all([
    getBundle(ctx, userId),
    getAiProfile(ctx, userId),
    many<Record<string, unknown>>(
      ctx.db,
      `select mode, score, duration_ms, coin_value, end_reason, created_at from public.game_results
       where player_id = $1 and status = 'valid' order by created_at desc limit 30`,
      [userId],
    ),
    many<Record<string, unknown>>(
      ctx.db,
      `select day_key, count(*)::int as runs, max(score)::int as best, round(avg(score)::numeric, 1)::float8 as avg, sum(score)::int as pipes
       from public.game_results where player_id = $1 and status = 'valid' and created_at > now() - interval '30 days'
       group by day_key order by day_key`,
      [userId],
    ),
    many<Record<string, unknown>>(
      ctx.db,
      `select mode, count(*)::int as runs, max(score)::int as best, round(avg(score)::numeric, 1)::float8 as avg,
              max(duration_ms)::int as longest
       from public.game_results where player_id = $1 and status = 'valid' group by mode order by runs desc`,
      [userId],
    ),
    many<Record<string, unknown>>(
      ctx.db,
      `select end_reason, count(*)::int as n from public.game_results where player_id = $1 and status = 'valid' group by end_reason`,
      [userId],
    ),
  ]);
  return {
    stats: bundle.stats,
    streak: bundle.streak,
    level: bundle.profile.levelProgress,
    ai,
    recent: recent
      .map((r) => ({ mode: r.mode, score: Number(r.score), durationMs: Number(r.duration_ms), coinValue: Number(r.coin_value), endReason: r.end_reason, at: toIso(r.created_at) }))
      .reverse(),
    perDay: perDay.map((d) => ({ day: d.day_key, runs: d.runs, best: d.best, avg: d.avg, pipes: d.pipes })),
    byMode,
    deaths: Object.fromEntries(deaths.map((d) => [d.end_reason as string, Number(d.n)])),
  };
}
