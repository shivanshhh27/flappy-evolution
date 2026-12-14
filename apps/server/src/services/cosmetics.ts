import { dayKey } from '@flappy/core';
import { ApiError, many, one, type Ctx } from './common.js';

const TABLE: Record<string, string> = { bird: 'bird_skins', theme: 'themes', trail: 'trails' };
const COLUMN: Record<string, string> = { bird: 'selected_bird', theme: 'selected_theme', trail: 'selected_trail' };

export function assertKind(kind: string): asserts kind is 'bird' | 'theme' | 'trail' {
  if (!TABLE[kind]) throw new ApiError(400, 'invalid_kind', 'kind must be bird, theme or trail');
}

export async function getCatalog(ctx: Ctx) {
  const [birds, themes, trails, achievements, missions] = await Promise.all([
    many(ctx.db, 'select id, name, description, rarity, required_level, price, required_achievement, look, sort_order from public.bird_skins where active order by sort_order'),
    many(ctx.db, 'select id, name, description, required_level, price, required_achievement, look, sort_order from public.themes where active order by sort_order'),
    many(ctx.db, 'select id, name, description, required_level, price, required_achievement, look, sort_order from public.trails where active order by sort_order'),
    many(ctx.db, 'select id, name, description, icon, metric, threshold, reward_coins, reward_xp, sort_order from public.achievements where active order by sort_order'),
    many(ctx.db, 'select id, period, metric, mode, title, min_target, max_target from public.missions where active order by period, id'),
  ]);
  return { birds, themes, trails, achievements, missions };
}

/**
 * Buy a cosmetic with coins. Server checks level/achievement requirements and balance,
 * and a unique ledger key makes a double-click / retry charge only once.
 */
export async function unlockCosmetic(ctx: Ctx, userId: string, kind: string, id: string) {
  assertKind(kind);
  return ctx.db.tx(async (q) => {
    const item = await one<{ id: string; name: string; required_level: number; price: number; required_achievement: string | null; active: boolean }>(
      q,
      `select id, name, required_level, price, required_achievement, active from public.${TABLE[kind]} where id = $1`,
      [id],
    );
    if (!item || !item.active) throw new ApiError(404, 'not_found', 'Item not found');
    const profile = await one<{ coins: number; level: number }>(q, 'select coins, level from public.profiles where id = $1 for update', [userId]);
    if (!profile) throw new ApiError(404, 'not_found', 'Profile not found');
    const owned = await one(q, 'select 1 from public.player_inventory where player_id = $1 and item_type = $2 and item_id = $3', [userId, kind, id]);
    if (owned) return { ok: true, alreadyOwned: true, coins: Number(profile.coins) };
    if (profile.level < item.required_level) throw new ApiError(403, 'level_required', `Reach level ${item.required_level} to unlock ${item.name}`);
    if (item.required_achievement) {
      const has = await one(q, 'select 1 from public.player_achievements where player_id = $1 and achievement_id = $2', [userId, item.required_achievement]);
      if (!has) throw new ApiError(403, 'achievement_required', `Earn the required achievement to unlock ${item.name}`);
    }
    if (item.price <= 0) {
      // Free item with requirements met (e.g. granted lazily)
      await q.query(`insert into public.player_inventory (player_id, item_type, item_id, source) values ($1,$2,$3,'level') on conflict do nothing`, [userId, kind, id]);
      return { ok: true, alreadyOwned: false, coins: Number(profile.coins) };
    }
    if (Number(profile.coins) < item.price) throw new ApiError(402, 'insufficient_coins', `You need ${item.price - Number(profile.coins)} more coins`);
    const ledger = await q.query(
      `insert into public.reward_ledger (player_id, source_type, source_key, coins, xp, day_key)
       values ($1, 'purchase', $2, $3, 0, $4) on conflict do nothing returning id`,
      [userId, `${kind}:${id}`, -item.price, dayKey(ctx.now())],
    );
    if (!ledger.rows.length) return { ok: true, alreadyOwned: true, coins: Number(profile.coins) };
    const upd = await one<{ coins: number }>(
      q,
      'update public.profiles set coins = coins - $2 where id = $1 and coins >= $2 returning coins',
      [userId, item.price],
    );
    if (!upd) throw new ApiError(402, 'insufficient_coins', 'Not enough coins');
    await q.query(`insert into public.player_inventory (player_id, item_type, item_id, source) values ($1,$2,$3,'purchase')`, [userId, kind, id]);
    return { ok: true, alreadyOwned: false, coins: Number(upd.coins), spent: item.price };
  });
}

export async function selectCosmetic(ctx: Ctx, userId: string, kind: string, id: string) {
  assertKind(kind);
  const owned = await one(ctx.db, 'select 1 from public.player_inventory where player_id = $1 and item_type = $2 and item_id = $3', [userId, kind, id]);
  if (!owned) throw new ApiError(403, 'not_owned', 'Unlock this item first');
  await ctx.db.query(`update public.profiles set ${COLUMN[kind]} = $2 where id = $1`, [userId, id]);
  return { ok: true };
}
