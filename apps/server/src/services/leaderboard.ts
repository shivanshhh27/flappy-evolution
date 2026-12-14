/**
 * Leaderboards: materialised best score per player per (board, mode, period).
 * Ranking: higher score first, then whoever reached it first, then player id (stable).
 * Only verified, non-suspicious runs in ranked modes are ever inserted.
 */
import { RANKED_MODES, dayKey, weekKey, type ModeId } from '@flappy/core';
import type { Queryable } from '../db.js';
import { ApiError, many, one, toIso, type Ctx } from './common.js';

export type Board = 'global' | 'weekly' | 'daily';

export function boardsFor(mode: string, now: Date): Array<{ board: Board; period: string }> {
  if (!RANKED_MODES.includes(mode as ModeId)) return [];
  const out: Array<{ board: Board; period: string }> = [
    { board: 'global', period: 'all' },
    { board: 'weekly', period: weekKey(now) },
  ];
  if (mode === 'daily') out.push({ board: 'daily', period: dayKey(now) });
  return out;
}

export async function upsertLeaderboards(q: Queryable, userId: string, mode: string, score: number, resultId: string, achievedAt: Date) {
  if (score <= 0) return;
  for (const { board, period } of boardsFor(mode, achievedAt)) {
    await q.query(
      `insert into public.leaderboard_snapshots (board, mode, period_key, player_id, best_score, achieved_at, result_id)
       values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (board, mode, period_key, player_id) do update
         set best_score = excluded.best_score, achieved_at = excluded.achieved_at, result_id = excluded.result_id, updated_at = now()
         where excluded.best_score > public.leaderboard_snapshots.best_score`,
      [board, mode, period, userId, score, achievedAt.toISOString(), resultId],
    );
  }
}

/** Rebuild a player's leaderboard rows from their valid results (after moderation or a guest merge). */
export async function rebuildPlayerLeaderboards(q: Queryable, userId: string) {
  await q.query('delete from public.leaderboard_snapshots where player_id = $1', [userId]);
  const rows = await many<{ id: string; mode: string; score: number; created_at: Date | string }>(
    q,
    `select id, mode, score, created_at from public.game_results
     where player_id = $1 and status = 'valid' and mode = any($2::text[]) and score > 0 order by created_at asc`,
    [userId, RANKED_MODES as unknown as string[]],
  );
  for (const r of rows) await upsertLeaderboards(q, userId, r.mode, r.score, r.id, new Date(toIso(r.created_at)!));
}

export async function getLeaderboard(
  ctx: Ctx,
  userId: string | null,
  opts: { board: string; mode: string; page: number; pageSize: number; period?: string },
) {
  const board = opts.board as Board;
  if (!['global', 'weekly', 'daily'].includes(board)) throw new ApiError(400, 'invalid_board', 'board must be global, weekly or daily');
  if (!RANKED_MODES.includes(opts.mode as ModeId)) throw new ApiError(400, 'invalid_mode', 'This mode has no leaderboard');
  if (board === 'daily' && opts.mode !== 'daily') throw new ApiError(400, 'invalid_mode', 'The daily board is for the Daily Challenge');
  const now = ctx.now();
  const period = board === 'global' ? 'all' : board === 'weekly' ? (opts.period && /^\d{4}-W\d{2}$/.test(opts.period) ? opts.period : weekKey(now)) : opts.period && /^\d{4}-\d{2}-\d{2}$/.test(opts.period) ? opts.period : dayKey(now);
  const pageSize = Math.min(50, Math.max(5, opts.pageSize));
  const page = Math.max(1, Math.min(1000, opts.page));
  const offset = (page - 1) * pageSize;
  const rows = await many<Record<string, unknown>>(
    ctx.db,
    `select row_number() over (order by l.best_score desc, l.achieved_at asc, l.player_id) as rank,
            p.display_name, p.avatar_id, p.level, l.best_score, l.achieved_at, (l.player_id = $4) as is_me
     from public.leaderboard_snapshots l join public.profiles p on p.id = l.player_id
     where l.board = $1 and l.mode = $2 and l.period_key = $3
     order by l.best_score desc, l.achieved_at asc, l.player_id
     limit $5 offset $6`,
    [board, opts.mode, period, userId, pageSize, offset],
  );
  const total = await one<{ n: number }>(
    ctx.db,
    'select count(*)::int as n from public.leaderboard_snapshots where board = $1 and mode = $2 and period_key = $3',
    [board, opts.mode, period],
  );
  let me: Record<string, unknown> | null = null;
  if (userId) {
    me = await one<Record<string, unknown>>(
      ctx.db,
      `select l.best_score, l.achieved_at,
         1 + (select count(*) from public.leaderboard_snapshots o where o.board = l.board and o.mode = l.mode and o.period_key = l.period_key
              and (o.best_score > l.best_score or (o.best_score = l.best_score and (o.achieved_at, o.player_id) < (l.achieved_at, l.player_id)))) as rank
       from public.leaderboard_snapshots l where l.board = $1 and l.mode = $2 and l.period_key = $3 and l.player_id = $4`,
      [board, opts.mode, period, userId],
    );
  }
  return {
    board,
    mode: opts.mode,
    period,
    page,
    pageSize,
    total: total?.n ?? 0,
    totalPages: Math.max(1, Math.ceil((total?.n ?? 0) / pageSize)),
    entries: rows.map((r) => ({
      rank: Number(r.rank),
      displayName: r.display_name,
      avatarId: r.avatar_id,
      level: Number(r.level),
      score: Number(r.best_score),
      achievedAt: toIso(r.achieved_at),
      isMe: !!r.is_me,
    })),
    me: me ? { rank: Number(me.rank), score: Number(me.best_score), achievedAt: toIso(me.achieved_at) } : null,
  };
}
