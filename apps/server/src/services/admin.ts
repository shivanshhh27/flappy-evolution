/**
 * Admin operations. Every mutation is validated, applied in a transaction and
 * written to admin_audit_log with before/after snapshots.
 */
import { MODE_IDS, buildModeConfig, dailyChallengeFor, dailyConfig, dayKey, sanitizeOverrides, solveRun, type ModeId } from '@flappy/core';
import type { Queryable } from '../db.js';
import { ApiError, isUuid, json, many, one, toIso, type Ctx } from './common.js';
import { applyVerifiedRun } from './runs.js';
import type { DuelOutcome } from './levels.js';
import { rebuildPlayerLeaderboards } from './leaderboard.js';

export async function requireAdmin(ctx: Ctx, userId: string): Promise<string> {
  const r = await one<{ role: string }>(ctx.db, 'select role from public.admin_users where user_id = $1', [userId]);
  if (!r) throw new ApiError(403, 'forbidden', 'Admin access required');
  return r.role;
}

async function audit(q: Queryable, adminId: string, action: string, targetType: string, targetId: string | null, before: unknown, after: unknown) {
  await q.query(
    'insert into public.admin_audit_log (admin_id, action, target_type, target_id, before, after) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb)',
    [adminId, action, targetType, targetId, json(before ?? null), json(after ?? null)],
  );
}

export async function overview(ctx: Ctx) {
  const today = dayKey(ctx.now());
  const r = await one<Record<string, number>>(
    ctx.db,
    `select (select count(*)::int from public.profiles) as players,
            (select count(*)::int from public.profiles where not is_guest) as registered,
            (select count(*)::int from public.game_results where day_key = $1) as runs_today,
            (select count(*)::int from public.game_results) as runs_total,
            (select count(*)::int from public.game_results where status = 'suspicious') as suspicious_pending,
            (select coalesce(sum(coins),0)::int from public.reward_ledger where day_key = $1 and coins > 0) as coins_granted_today`,
    [today],
  );
  return r;
}

// ---------------------------------------------------------------- missions
const MISSION_FIELDS = ['title', 'min_target', 'max_target', 'base_coins', 'coins_per_unit', 'base_xp', 'xp_per_unit', 'weight', 'active'] as const;

export async function listMissionTemplates(ctx: Ctx) {
  return many(ctx.db, 'select * from public.missions order by period, id');
}

export async function updateMissionTemplate(ctx: Ctx, adminId: string, id: string, patch: Record<string, unknown>) {
  return ctx.db.tx(async (q) => {
    const before = await one<Record<string, unknown>>(q, 'select * from public.missions where id = $1 for update', [id]);
    if (!before) throw new ApiError(404, 'not_found', 'Mission template not found');
    const next = { ...before };
    for (const f of MISSION_FIELDS) if (patch[f] !== undefined) next[f] = patch[f];
    if (typeof next.title !== 'string' || !next.title.includes('{n}') && Number(next.min_target) !== Number(next.max_target))
      throw new ApiError(400, 'invalid', 'Title must contain {n} when the target varies');
    const ints = ['min_target', 'max_target', 'base_coins', 'base_xp', 'weight'];
    for (const k of ints) if (!Number.isInteger(Number(next[k]))) throw new ApiError(400, 'invalid', `${k} must be an integer`);
    if (Number(next.min_target) < 1 || Number(next.max_target) < Number(next.min_target)) throw new ApiError(400, 'invalid', 'Target range is invalid');
    if (typeof next.active !== 'boolean') throw new ApiError(400, 'invalid', 'active must be boolean');
    try {
      await q.query(
        `update public.missions set title=$2, min_target=$3, max_target=$4, base_coins=$5, coins_per_unit=$6, base_xp=$7, xp_per_unit=$8, weight=$9, active=$10 where id=$1`,
        [id, next.title, next.min_target, next.max_target, next.base_coins, next.coins_per_unit, next.base_xp, next.xp_per_unit, next.weight, next.active],
      );
    } catch (e) {
      throw new ApiError(400, 'invalid', `Rejected by database constraints: ${(e as Error).message}`);
    }
    const after = await one(q, 'select * from public.missions where id = $1', [id]);
    await audit(q, adminId, 'mission.update', 'mission', id, before, after);
    return after;
  });
}

// ---------------------------------------------------------------- cosmetics
const COSMETIC_TABLE: Record<string, string> = { bird: 'bird_skins', theme: 'themes', trail: 'trails' };

export async function listCosmetics(ctx: Ctx) {
  const [birds, themes, trails] = await Promise.all(
    ['bird_skins', 'themes', 'trails'].map((t) => many(ctx.db, `select id, name, description, required_level, price, required_achievement, active, sort_order from public.${t} order by sort_order`)),
  );
  return { birds, themes, trails };
}

export async function updateCosmetic(ctx: Ctx, adminId: string, kind: string, id: string, patch: Record<string, unknown>) {
  const table = COSMETIC_TABLE[kind];
  if (!table) throw new ApiError(400, 'invalid_kind', 'Unknown cosmetic kind');
  return ctx.db.tx(async (q) => {
    const before = await one<Record<string, unknown>>(q, `select * from public.${table} where id = $1 for update`, [id]);
    if (!before) throw new ApiError(404, 'not_found', 'Item not found');
    const next = { ...before };
    for (const f of ['name', 'description', 'required_level', 'price', 'active', 'required_achievement']) if (patch[f] !== undefined) next[f] = patch[f];
    if (['sunny', 'meadow', 'none'].includes(id) && (next.active === false || Number(next.price) > 0 || Number(next.required_level) > 1))
      throw new ApiError(400, 'invalid', 'Default starter items must stay free and active');
    try {
      await q.query(
        `update public.${table} set name=$2, description=$3, required_level=$4, price=$5, active=$6, required_achievement=$7 where id=$1`,
        [id, next.name, next.description, next.required_level, next.price, next.active, next.required_achievement ?? null],
      );
    } catch (e) {
      throw new ApiError(400, 'invalid', `Rejected by database constraints: ${(e as Error).message}`);
    }
    const after = await one(q, `select * from public.${table} where id = $1`, [id]);
    await audit(q, adminId, 'cosmetic.update', kind, id, before, after);
    return after;
  });
}

// ---------------------------------------------------------------- game config
export async function listConfig(ctx: Ctx) {
  const rows = await many<{ mode: string; overrides: Record<string, unknown>; enabled: boolean; updated_at: Date }>(ctx.db, 'select * from public.game_config order by mode');
  return rows.map((r) => ({ ...r, effective: buildModeConfig(r.mode as ModeId, r.overrides), updated_at: toIso(r.updated_at) }));
}

/**
 * Update a mode's overrides. Values are clamped to tested limits, then the fairness
 * solver must clear 30 pipes on several seeds before the change is accepted.
 */
export async function updateConfig(ctx: Ctx, adminId: string, mode: string, body: { overrides?: unknown; enabled?: unknown }) {
  if (!MODE_IDS.includes(mode as ModeId)) throw new ApiError(400, 'invalid_mode', 'Unknown mode');
  const overrides = sanitizeOverrides(body.overrides ?? {});
  const enabled = typeof body.enabled === 'boolean' ? body.enabled : true;
  const cfg = mode === 'daily' ? dailyConfig(dailyChallengeFor(dayKey(ctx.now())), overrides) : buildModeConfig(mode as ModeId, overrides);
  const target = mode === 'daily' ? (cfg.courseLength ?? 30) : 30;
  const failures: string[] = [];
  for (const seed of [11, 2027, 90001]) {
    const r = solveRun(cfg, seed, target, { nodeBudget: 40_000 });
    if (!r.success) failures.push(`seed ${seed}: solver stopped at ${r.score}/${target} (${r.endReason})`);
  }
  if (failures.length) throw new ApiError(422, 'unfair_config', 'Configuration failed the fairness check', failures);
  return ctx.db.tx(async (q) => {
    const before = await one(q, 'select * from public.game_config where mode = $1 for update', [mode]);
    await q.query(
      `insert into public.game_config (mode, overrides, enabled, updated_by, updated_at) values ($1,$2::jsonb,$3,$4, now())
       on conflict (mode) do update set overrides = excluded.overrides, enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`,
      [mode, json(overrides), enabled, adminId],
    );
    const after = await one<Record<string, unknown>>(q, 'select * from public.game_config where mode = $1', [mode]);
    await audit(q, adminId, 'config.update', 'game_config', mode, before, after);
    return { ...after, effective: cfg };
  });
}

// ---------------------------------------------------------------- moderation
export async function listResults(ctx: Ctx, status: string, limit = 50) {
  const s = ['suspicious', 'valid', 'rejected'].includes(status) ? status : 'suspicious';
  const rows = await many<Record<string, unknown>>(
    ctx.db,
    `select r.id, r.player_id, p.display_name, r.mode, r.score, r.coin_value, r.duration_ms, r.flaps, r.end_reason, r.flags, r.status,
            r.created_at, r.review_note, r.reviewed_at, s.started_at, s.completed_at
     from public.game_results r join public.profiles p on p.id = r.player_id join public.game_sessions s on s.id = r.session_id
     where r.status = $1 order by r.score desc, r.created_at desc limit $2`,
    [s, Math.min(200, limit)],
  );
  return rows.map((r) => ({ ...r, created_at: toIso(r.created_at), started_at: toIso(r.started_at), completed_at: toIso(r.completed_at), reviewed_at: toIso(r.reviewed_at) }));
}

export async function reviewResult(ctx: Ctx, adminId: string, resultId: string, action: string, note: string | undefined) {
  if (!isUuid(resultId)) throw new ApiError(400, 'invalid_id', 'Invalid result id');
  if (action !== 'approve' && action !== 'reject') throw new ApiError(400, 'invalid_action', 'action must be approve or reject');
  return ctx.db.tx(async (q) => {
    const r = await one<Record<string, unknown>>(
      q,
      `select r.*, s.config, s.daily_key from public.game_results r join public.game_sessions s on s.id = r.session_id where r.id = $1 for update of r`,
      [resultId],
    );
    if (!r) throw new ApiError(404, 'not_found', 'Result not found');
    const before = { status: r.status, flags: r.flags };
    const userId = r.player_id as string;
    if (action === 'approve') {
      if (r.status === 'valid') throw new ApiError(409, 'already_valid', 'Result is already valid');
      await q.query(`update public.game_results set status = 'valid', reviewed_by = $2, reviewed_at = now(), review_note = $3 where id = $1`, [resultId, adminId, note ?? null]);
      // Apply the withheld effects now (ledger keys make this exactly-once even if approved twice).
      const createdAt = new Date(toIso(r.created_at)!);
      await applyVerifiedRun(
        q,
        userId,
        createdAt,
        resultId,
        r.session_id as string,
        { mode: r.mode as string, score: Number(r.score), coinValue: Number(r.coin_value), durationMs: Number(r.duration_ms), flaps: Number(r.flaps), completed: !!r.completed, livesLost: Number(r.lives_lost ?? 0) },
        { pipeCoinMultiplier: Number((r.config as Record<string, unknown>).pipeCoinMultiplier ?? 1) },
        (r.daily_key as string | null) ?? null,
        { level: r.level === null || r.level === undefined ? null : Number(r.level), outcome: (r.outcome as DuelOutcome | null) ?? null },
      );
    } else {
      await q.query(`update public.game_results set status = 'rejected', reviewed_by = $2, reviewed_at = now(), review_note = $3 where id = $1`, [resultId, adminId, note ?? null]);
      await rebuildPlayerLeaderboards(q, userId);
    }
    await audit(q, adminId, `result.${action}`, 'game_result', resultId, before, { status: action === 'approve' ? 'valid' : 'rejected', note: note ?? null });
    return { ok: true, status: action === 'approve' ? 'valid' : 'rejected' };
  });
}

export async function auditLog(ctx: Ctx, limit = 100) {
  const rows = await many<Record<string, unknown>>(
    ctx.db,
    `select a.id, a.admin_id, p.display_name as admin_name, a.action, a.target_type, a.target_id, a.before, a.after, a.created_at
     from public.admin_audit_log a left join public.profiles p on p.id = a.admin_id order by a.created_at desc limit $1`,
    [Math.min(500, limit)],
  );
  return rows.map((r) => ({ ...r, created_at: toIso(r.created_at) }));
}

export async function grantAdmin(ctx: Ctx, adminId: string, targetUserId: string, role: 'admin' | 'moderator') {
  return ctx.db.tx(async (q) => {
    await q.query('insert into public.admin_users (user_id, role, granted_by) values ($1,$2,$3) on conflict (user_id) do update set role = excluded.role', [
      targetUserId,
      role,
      adminId,
    ]);
    await audit(q, adminId, 'admin.grant', 'admin_user', targetUserId, null, { role });
  });
}
