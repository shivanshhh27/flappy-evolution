import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BIRD_SKINS, MISSION_TEMPLATES, encodeFlaps } from '@flappy/core';
import { catalogSeedSql } from '../src/seed.js';
import { MIGRATIONS_DIR } from '../src/migrate.js';
import { SECRET, setup, type Harness } from './helpers.js';
import { signLocalToken } from '../src/auth.js';

let h: Harness;
beforeAll(async () => {
  h = await setup();
});
afterAll(async () => {
  await h.close();
});

const ledgerCount = async (playerId: string, type: string) =>
  Number((await h.db.query<{ n: number }>('select count(*)::int as n from public.reward_ledger where player_id = $1 and source_type = $2', [playerId, type])).rows[0]!.n);

describe('database & catalog', () => {
  it('seed migration matches the core catalog exactly', () => {
    const file = readFileSync(join(MIGRATIONS_DIR, '20261210000003_seed_catalog.sql'), 'utf8');
    expect(file).toBe(catalogSeedSql());
  });

  it('serves the public config with catalog, modes and the daily challenge', async () => {
    const r = await h.api('GET', '/api/config');
    expect(r.status).toBe(200);
    expect(r.body.catalog.birds).toHaveLength(BIRD_SKINS.length);
    expect(r.body.modes.map((m: { id: string }) => m.id)).toContain('hardcore');
    expect(r.body.daily.objectives).toHaveLength(3);
  });
});

describe('profiles', () => {
  it('creates a profile with defaults on first contact', async () => {
    const u = await h.createUser();
    const me = await h.api('GET', '/api/me', u.token);
    expect(me.status).toBe(200);
    expect(me.body.profile.coins).toBe(0);
    expect(me.body.profile.level).toBe(1);
    expect(me.body.inventory.map((i: { id: string }) => i.id).sort()).toEqual(['meadow', 'none', 'sunny']);
    expect(me.body.isAdmin).toBe(false);
  });

  it('rejects requests without a valid token', async () => {
    expect((await h.api('GET', '/api/me')).status).toBe(401);
    expect((await h.api('GET', '/api/me', 'garbage.token.here')).status).toBe(401);
  });

  it('validates profile edits and ignores unknown settings', async () => {
    const u = await h.createUser();
    expect((await h.api('PATCH', '/api/me', u.token, { displayName: 'x' })).status).toBe(400);
    expect((await h.api('PATCH', '/api/me', u.token, { displayName: 'Admin Bob' })).status).toBe(400);
    const ok = await h.api('PATCH', '/api/me', u.token, { displayName: 'Sky Pilot', settings: { sfxVolume: 3, aiCoach: false, coins: 999 } });
    expect(ok.status).toBe(200);
    expect(ok.body.profile.displayName).toBe('Sky Pilot');
    expect(ok.body.profile.settings.sfxVolume).toBe(1);
    expect(ok.body.profile.settings.aiCoach).toBe(false);
    expect(ok.body.profile.coins).toBe(0);
    expect((await h.api('PATCH', '/api/me', u.token, { avatarId: 'nebula' })).status).toBe(403);
  });
});

describe('runs: verification, rewards & idempotency', () => {
  it('start is idempotent per client key', async () => {
    const u = await h.createUser();
    const key = randomUUID();
    const a = await h.api('POST', '/api/runs/start', u.token, { mode: 'classic', idempotencyKey: key });
    const b = await h.api('POST', '/api/runs/start', u.token, { mode: 'classic', idempotencyKey: key });
    expect(a.body.sessionId).toBe(b.body.sessionId);
    expect(a.body.seed).toBe(b.body.seed);
  });

  it('awards server-computed rewards for an honest run', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'classic', { pipes: 12 });
    const r = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('valid');
    expect(r.body.score).toBe(12);
    expect(r.body.rewards.coins).toBeGreaterThanOrEqual(12);
    expect(r.body.achievements.map((a: { id: string }) => a.id)).toContain('first_flight');
    expect(r.body.achievements.map((a: { id: string }) => a.id)).toContain('score_10');
    expect(r.body.streak.current).toBe(1);
    const me = await h.api('GET', '/api/me', u.token);
    expect(me.body.stats.gamesTotal).toBe(1);
    expect(me.body.stats.bestScore).toBe(12);
    expect(me.body.profile.coins).toBe(r.body.balance.coins);
    // ledger total equals balance
    const sum = (await h.db.query<{ s: number }>('select coalesce(sum(coins),0)::int s from public.reward_ledger where player_id = $1', [u.id])).rows[0]!.s;
    expect(sum).toBe(me.body.profile.coins);
  });

  it('duplicate submissions return the stored result and never pay twice', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'classic', { pipes: 6 });
    const first = await h.api('POST', '/api/runs/submit', u.token, run.body);
    const again = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    expect(again.body.resultId).toBe(first.body.resultId);
    expect(await ledgerCount(u.id, 'run')).toBe(1);
    const me = await h.api('GET', '/api/me', u.token);
    expect(me.body.profile.coins).toBe(first.body.balance.coins);
    expect(me.body.stats.gamesTotal).toBe(1);
  });

  it('concurrent duplicate submissions are applied exactly once', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'classic', { pipes: 4 });
    const results = await Promise.all([1, 2, 3].map(() => h.api('POST', '/api/runs/submit', u.token, run.body)));
    for (const r of results) expect([200, 409]).toContain(r.status);
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(await ledgerCount(u.id, 'run')).toBe(1);
    const me = await h.api('GET', '/api/me', u.token);
    expect(me.body.stats.gamesTotal).toBe(1);
  });

  it('client cannot inflate score: replay decides, claim is flagged and rewards held', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'classic', { pipes: 3 });
    const r = await h.api('POST', '/api/runs/submit', u.token, { ...run.body, clientScore: 500, clientCoins: 999 });
    expect(r.status).toBe(200);
    expect(r.body.score).toBe(3);
    expect(r.body.status).toBe('suspicious');
    expect(r.body.rewards.coins).toBe(0);
    const me = await h.api('GET', '/api/me', u.token);
    expect(me.body.profile.coins).toBe(0);
    expect(me.body.stats.gamesTotal).toBe(0);
    const lb = await h.api('GET', '/api/leaderboard?board=global&mode=classic&pageSize=50');
    expect(lb.body.entries.some((e: { score: number; isMe: boolean }) => e.score === 3 && e.isMe)).toBe(false);
  });

  it('rejects malformed replays and refuses resubmission', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'classic', { pipes: 2 });
    const bad = await h.api('POST', '/api/runs/submit', u.token, { ...run.body, flaps: [1, 1, 1] });
    expect(bad.status).toBe(422);
    const retry = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(retry.status).toBe(422);
  });

  it('flags runs submitted faster than real time', async () => {
    const u = await h.createUser();
    const start = await h.api('POST', '/api/runs/start', u.token, { mode: 'classic', idempotencyKey: randomUUID() });
    const run = await h.playRun(u.token, 'classic', { pipes: 8 });
    // Re-use the replay of `run` would mismatch seeds; instead submit run immediately after rewinding the clock.
    h.advance(-(Math.ceil((run.body.endFrame * 1000) / 60) + 2000));
    const r = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(r.body.status).toBe('suspicious');
    expect(start.status).toBe(200);
    h.advance(60_000);
  });

  it('cannot submit someone else\'s session', async () => {
    const a = await h.createUser();
    const b = await h.createUser();
    const run = await h.playRun(a.token, 'classic', { pipes: 2 });
    const r = await h.api('POST', '/api/runs/submit', b.token, run.body);
    expect(r.status).toBe(404);
  });

  it('expired sessions cannot be submitted', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'classic', { pipes: 2 });
    h.advance(3 * 60 * 60 * 1000);
    const r = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(r.status).toBe(410);
  });

  it('enforces the per-player run start rate limit', async () => {
    const u = await h.createUser();
    let limited = 0;
    for (let i = 0; i < 22; i++) {
      const r = await h.api('POST', '/api/runs/start', u.token, { mode: 'classic', idempotencyKey: randomUUID() });
      if (r.status === 429) limited++;
    }
    expect(limited).toBe(2);
    h.advance(61_000);
  });

  it('very short runs earn nothing (anti-farming)', async () => {
    const u = await h.createUser();
    // Hardcore has a single life, so a crash straight away is a very short run.
    const run = await h.playRun(u.token, 'hardcore', { die: true, pipes: 0 });
    const r = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(r.body.status).toBe('valid');
    expect(r.body.rewards.granted.find((g: { type: string }) => g.type === 'run')).toBeUndefined();
  });

  it('history is paginated and only returns own runs', async () => {
    const u = await h.createUser();
    for (let i = 0; i < 3; i++) await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 2 })).body);
    const page1 = await h.api('GET', '/api/runs/history?limit=2', u.token);
    expect(page1.body.items).toHaveLength(2);
    const page2 = await h.api('GET', `/api/runs/history?limit=2&before=${encodeURIComponent(page1.body.nextCursor)}`, u.token);
    expect(page2.body.items).toHaveLength(1);
  });
});

describe('streaks & daily challenge', () => {
  it('counts consecutive UTC days and pays the streak bonus once per day', async () => {
    const u = await h.createUser();
    const day = (d: string) => h.setClock(new Date(`${d}T10:00:00Z`));
    day('2027-01-04');
    let r = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 2 })).body);
    expect(r.body.streak.current).toBe(1);
    r = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 2 })).body);
    expect(r.body.streak.bonus).toBeNull();
    day('2027-01-05');
    r = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 2 })).body);
    expect(r.body.streak.current).toBe(2);
    day('2027-01-07');
    r = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 2 })).body);
    expect(r.body.streak.current).toBe(1);
    expect(await ledgerCount(u.id, 'streak')).toBe(3);
  });

  it('daily challenge completion bonus is paid once per day', async () => {
    const u = await h.createUser();
    h.setClock(new Date('2027-01-10T09:00:00Z'));
    const cfg = await h.api('GET', '/api/config');
    const len = cfg.body.daily.courseLength;
    const a = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'daily', { pipes: len })).body);
    expect(a.body.completed).toBe(true);
    expect(a.body.stars).toBeGreaterThanOrEqual(1);
    expect(a.body.rewards.granted.some((g: { type: string }) => g.type === 'daily_finish')).toBe(true);
    const b = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'daily', { pipes: len })).body);
    expect(b.body.rewards.granted.some((g: { label: string }) => g.label === 'Daily Challenge complete')).toBe(false);
    const me = await h.api('GET', '/api/me', u.token);
    expect(me.body.stats.dailyCompletedTotal).toBe(1);
    const lb = await h.api('GET', '/api/leaderboard?board=daily&mode=daily');
    expect(lb.body.entries[0].score).toBe(len);
  });
});

describe('missions', () => {
  it('assigns 3 daily + 3 weekly achievable missions, tracks progress, claims exactly once', async () => {
    const u = await h.createUser();
    h.setClock(new Date('2027-02-01T08:00:00Z'));
    const m = await h.api('GET', '/api/missions', u.token);
    expect(m.body.daily).toHaveLength(3);
    expect(m.body.weekly).toHaveLength(3);
    for (const mission of [...m.body.daily, ...m.body.weekly]) {
      const t = MISSION_TEMPLATES.find((x) => x.id === mission.missionId)!;
      expect(mission.target).toBeGreaterThanOrEqual(t.minTarget);
      expect(mission.target).toBeLessThanOrEqual(t.maxTarget);
    }
    // Same missions on re-fetch (no reroll exploit)
    const again = await h.api('GET', '/api/missions', u.token);
    expect(again.body.daily.map((x: { id: string }) => x.id)).toEqual(m.body.daily.map((x: { id: string }) => x.id));

    // Force a simple mission to verify the claim flow deterministically.
    const mission = m.body.daily[0];
    const early = await h.api('POST', `/api/missions/${mission.id}/claim`, u.token);
    expect(early.status).toBe(409);
    await h.db.query('update public.player_missions set progress = target, completed_at = now() where id = $1', [mission.id]);
    const before = (await h.api('GET', '/api/me', u.token)).body.profile.coins;
    const claims = await Promise.all([1, 2].map(() => h.api('POST', `/api/missions/${mission.id}/claim`, u.token)));
    expect(claims.filter((c) => c.status === 200)).toHaveLength(1);
    expect(claims.filter((c) => c.status === 409)).toHaveLength(1);
    const after = (await h.api('GET', '/api/me', u.token)).body.profile.coins;
    expect(after - before).toBeGreaterThanOrEqual(mission.rewardCoins);
    expect(await ledgerCount(u.id, 'mission')).toBe(1);
  });

  it('run progress advances matching missions', async () => {
    const u = await h.createUser();
    h.setClock(new Date('2027-02-02T08:00:00Z'));
    await h.api('GET', '/api/missions', u.token);
    await h.db.query(
      `insert into public.player_missions (player_id, mission_id, period, period_key, title, target, reward_coins, reward_xp)
       values ($1, 'd_pipes', 'daily', '2027-02-02', 'Cross 5 pipes', 5, 10, 10)
       on conflict (player_id, mission_id, period_key) do update set title = excluded.title, target = 5, progress = 0, completed_at = null`,
      [u.id],
    );
    const r = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 6 })).body);
    expect(r.body.missions.some((x: { title: string; completed: boolean }) => x.title === 'Cross 5 pipes' && x.completed)).toBe(true);
  });

  it('cannot claim another player\'s mission', async () => {
    const a = await h.createUser();
    const b = await h.createUser();
    const m = await h.api('GET', '/api/missions', a.token);
    await h.db.query('update public.player_missions set progress = target, completed_at = now() where id = $1', [m.body.daily[0].id]);
    expect((await h.api('POST', `/api/missions/${m.body.daily[0].id}/claim`, b.token)).status).toBe(404);
  });
});

describe('cosmetics economy', () => {
  it('validates price, level and ownership server-side; never double charges', async () => {
    const u = await h.createUser();
    expect((await h.api('POST', '/api/cosmetics/unlock', u.token, { kind: 'bird', id: 'mint' })).status).toBe(402);
    expect((await h.api('POST', '/api/cosmetics/unlock', u.token, { kind: 'bird', id: 'nebula' })).status).toBe(403);
    expect((await h.api('POST', '/api/cosmetics/select', u.token, { kind: 'bird', id: 'mint' })).status).toBe(403);
    await h.db.query('update public.profiles set coins = 200 where id = $1', [u.id]);
    const buys = await Promise.all([1, 2, 3].map(() => h.api('POST', '/api/cosmetics/unlock', u.token, { kind: 'bird', id: 'mint' })));
    expect(buys.every((b) => b.status === 200)).toBe(true);
    const me = await h.api('GET', '/api/me', u.token);
    expect(me.body.profile.coins).toBe(50);
    expect((await h.api('POST', '/api/cosmetics/select', u.token, { kind: 'bird', id: 'mint' })).status).toBe(200);
    expect((await h.api('GET', '/api/me', u.token)).body.profile.selected.bird).toBe('mint');
  });
});

describe('row level security (direct database access as a client)', () => {
  const asUser = async <T>(id: string | null, fn: () => Promise<T>) => {
    await h.db.exec(`set role ${id ? 'authenticated' : 'anon'}`);
    if (id) await h.db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: id, role: 'authenticated' })]);
    try {
      return await fn();
    } finally {
      await h.db.exec('reset role');
      await h.db.query(`select set_config('request.jwt.claims', '', false)`);
    }
  };

  it('players read only their own private rows', async () => {
    const a = await h.createUser();
    const b = await h.createUser();
    await h.api('POST', '/api/runs/submit', b.token, (await h.playRun(b.token, 'classic', { pipes: 2 })).body);
    const rows = await asUser(a.id, () => h.db.query('select id from public.profiles'));
    expect(rows.rows.map((r) => (r as { id: string }).id)).toEqual([a.id]);
    const results = await asUser(a.id, () => h.db.query('select * from public.game_results'));
    expect(results.rows).toHaveLength(0);
    const ledger = await asUser(b.id, () => h.db.query('select * from public.reward_ledger'));
    expect(ledger.rows.length).toBeGreaterThan(0);
  });

  it('players cannot change coins, xp, level or scores', async () => {
    const a = await h.createUser();
    await expect(asUser(a.id, () => h.db.query('update public.profiles set coins = 99999 where id = $1', [a.id]))).rejects.toThrow();
    await expect(asUser(a.id, () => h.db.query('update public.profiles set xp = 99999 where id = $1', [a.id]))).rejects.toThrow();
    await expect(asUser(a.id, () => h.db.query('update public.player_statistics set best_score = 999 where player_id = $1', [a.id]))).rejects.toThrow();
    await expect(
      asUser(a.id, () =>
        h.db.query(`insert into public.leaderboard_snapshots (board, mode, period_key, player_id, best_score, achieved_at, result_id)
                    values ('global','classic','all',$1,999,now(),gen_random_uuid())`, [a.id]),
      ),
    ).rejects.toThrow();
    await expect(asUser(a.id, () => h.db.query(`insert into public.reward_ledger (player_id, source_type, source_key, coins, day_key) values ($1,'admin','x',100,'d')`, [a.id]))).rejects.toThrow();
    // allowed: cosmetic profile fields
    await asUser(a.id, () => h.db.query(`update public.profiles set display_name = 'Renamed' where id = $1`, [a.id]));
    const p = await h.db.query<{ display_name: string; coins: number }>('select display_name, coins from public.profiles where id = $1', [a.id]);
    expect(p.rows[0]!.display_name).toBe('Renamed');
    expect(p.rows[0]!.coins).toBe(0);
  });

  it('a player cannot edit another player\'s profile', async () => {
    const a = await h.createUser();
    const b = await h.createUser();
    await asUser(a.id, () => h.db.query(`update public.profiles set display_name = 'Hacked' where id = $1`, [b.id]));
    const p = await h.db.query<{ display_name: string }>('select display_name from public.profiles where id = $1', [b.id]);
    expect(p.rows[0]!.display_name).not.toBe('Hacked');
  });

  it('anonymous clients see the public leaderboard view but no private tables', async () => {
    const rows = await asUser(null, () => h.db.query('select * from public.public_leaderboard limit 5'));
    for (const r of rows.rows) {
      expect(Object.keys(r as object).sort()).toEqual(['achieved_at', 'avatar_id', 'best_score', 'board', 'display_name', 'mode', 'period_key', 'rank'].sort());
    }
    await expect(asUser(null, () => h.db.query('select * from public.profiles'))).rejects.toThrow();
    await expect(asUser(null, () => h.db.query('select * from public.admin_audit_log'))).rejects.toThrow();
  });
});

describe('leaderboards', () => {
  it('ranks by score, breaks ties by who got there first, excludes Evolve mode', async () => {
    h.setClock(new Date('2027-03-01T10:00:00Z'));
    const users = await Promise.all([1, 2, 3].map(() => h.createUser()));
    const scores = [7, 9, 7];
    for (let i = 0; i < 3; i++) {
      await h.api('PATCH', '/api/me', users[i]!.token, { displayName: `Racer ${i}` });
      await h.api('POST', '/api/runs/submit', users[i]!.token, (await h.playRun(users[i]!.token, 'survival', { pipes: scores[i] })).body);
    }
    const lb = await h.api('GET', '/api/leaderboard?board=weekly&mode=survival', users[2]!.token);
    const names = lb.body.entries.map((e: { displayName: string }) => e.displayName);
    expect(names.slice(0, 3)).toEqual(['Racer 1', 'Racer 0', 'Racer 2']);
    // Equal scores are separated by who reached the score first.
    expect(lb.body.entries.map((e: { rank: number }) => e.rank).slice(0, 3)).toEqual([1, 2, 3]);
    expect(lb.body.me.rank).toBe(3);
    expect(lb.body.entries[0]).not.toHaveProperty('playerId');
    const adaptive = await h.api('GET', '/api/leaderboard?board=global&mode=adaptive');
    expect(adaptive.status).toBe(400);
  });

  it('paginates', async () => {
    const lb = await h.api('GET', '/api/leaderboard?board=global&mode=classic&page=1&pageSize=5');
    expect(lb.status).toBe(200);
    expect(lb.body.entries.length).toBeLessThanOrEqual(5);
    expect(lb.body.totalPages).toBeGreaterThanOrEqual(1);
  });
});

describe('guest accounts', () => {
  it('merges guest progress into an account exactly once', async () => {
    const guest = await h.createUser({ anonymous: true });
    await h.api('POST', '/api/runs/submit', guest.token, (await h.playRun(guest.token, 'classic', { pipes: 11 })).body);
    const gme = (await h.api('GET', '/api/me', guest.token)).body;
    expect(gme.profile.isGuest).toBe(true);
    const acct = await h.createUser();
    const r = await h.api('POST', '/api/account/merge-guest', acct.token, { guestToken: guest.token });
    expect(r.status).toBe(200);
    const me = (await h.api('GET', '/api/me', acct.token)).body;
    expect(me.stats.gamesTotal).toBe(1);
    expect(me.stats.bestScore).toBe(11);
    expect(me.profile.coins).toBe(gme.profile.coins);
    const again = await h.api('POST', '/api/account/merge-guest', acct.token, { guestToken: guest.token });
    expect([401, 409]).toContain(again.status);
    const guestRow = await h.db.query('select 1 from public.profiles where id = $1', [guest.id]);
    expect(guestRow.rows).toHaveLength(0);
  });

  it('a guest who links an email in place is a registered account immediately', async () => {
    const guest = await h.createUser({ anonymous: true });
    expect((await h.api('GET', '/api/me', guest.token)).body.profile.isGuest).toBe(true);
    // Same user id, now with an email (what Supabase updateUser / local sign-up do).
    await h.db.query(`update auth.users set email = 'linked@example.test', is_anonymous = false where id = $1`, [guest.id]);
    const token = await signLocalToken(SECRET, { id: guest.id, email: 'linked@example.test', isAnonymous: false });
    const me = (await h.api('GET', '/api/me', token)).body;
    expect(me.profile.isGuest).toBe(false);
  });

  it('rejects merging a non-guest token or into a guest', async () => {
    const a = await h.createUser();
    const b = await h.createUser();
    expect((await h.api('POST', '/api/account/merge-guest', a.token, { guestToken: b.token })).status).toBe(400);
    const g1 = await h.createUser({ anonymous: true });
    const g2 = await h.createUser({ anonymous: true });
    expect((await h.api('POST', '/api/account/merge-guest', g1.token, { guestToken: g2.token })).status).toBe(400);
  });
});

describe('cors', () => {
  it('accepts the page\'s own origin (web + API on one domain) and rejects foreign origins', async () => {
    const same = await h.app.inject({ method: 'POST', url: '/api/local-auth/guest', headers: { origin: 'https://flappy.example.app', host: 'flappy.example.app' } });
    expect(same.statusCode).toBe(200);
    expect(same.headers['access-control-allow-origin']).toBe('https://flappy.example.app');
    const foreign = await h.app.inject({ method: 'POST', url: '/api/local-auth/guest', headers: { origin: 'https://evil.example', host: 'flappy.example.app' } });
    expect(foreign.statusCode).toBeGreaterThanOrEqual(400);
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('story levels & versus AI', () => {
  it('lists six levels with only level 1 unlocked for a new player', async () => {
    const u = await h.createUser();
    const r = await h.api('GET', '/api/levels', u.token);
    expect(r.status).toBe(200);
    expect(r.body.levels).toHaveLength(6);
    expect(r.body.levels.map((l: { unlocked: boolean }) => l.unlocked)).toEqual([true, false, false, false, false, false]);
    expect(r.body.levels[0].rival.brain).toMatch(/Plans/);
    const locked = await h.api('POST', '/api/runs/start', u.token, { mode: 'story', level: 2, idempotencyKey: randomUUID() });
    expect(locked.status).toBe(403);
  });

  it('crossing the finish line clears the level, unlocks the next and pays the clear bonus once', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'story', { pipes: 10, start: { level: 1 } });
    expect(run.config.lives).toBe(3);
    expect(run.config.rival?.name).toBe('CIRRUS');
    h.advance(60_000);
    const r = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('valid');
    expect(r.body.storyLevel).toBe(1);
    expect(r.body.outcome.result).toBe('win');
    expect(r.body.outcome.cleared).toBe(true);
    expect(r.body.outcome.flawless).toBe(true);
    expect(r.body.outcome.stars).toBeGreaterThanOrEqual(2);
    expect(r.body.outcome.rival.points).toBeGreaterThanOrEqual(0);
    expect(r.body.nextLevelUnlocked).toBe(2);
    expect(r.body.rewards.granted.some((g: { label: string }) => g.label === 'Level 1 cleared!')).toBe(true);

    const levels = (await h.api('GET', '/api/levels', u.token)).body;
    expect(levels.levels[0].cleared).toBe(true);
    expect(levels.levels[1].unlocked).toBe(true);

    // Clearing it again never pays the clear bonus twice.
    const again = await h.playRun(u.token, 'story', { pipes: 10, start: { level: 1 } });
    h.advance(60_000);
    const r2 = await h.api('POST', '/api/runs/submit', u.token, again.body);
    expect(r2.body.rewards.granted.some((g: { label: string }) => g.label === 'Level 1 cleared!')).toBe(false);
    expect(r2.body.nextLevelUnlocked).toBeNull();
    expect(await ledgerCount(u.id, 'level_clear')).toBeGreaterThanOrEqual(1);
  });

  it('running out of lives before the finish is a loss and unlocks nothing', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'story', { die: true, pipes: 3, start: { level: 1 } });
    h.advance(60_000);
    const r = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(r.body.outcome.result).toBe('lose');
    expect(r.body.outcome.cleared).toBe(false);
    expect(r.body.outcome.stars).toBe(0);
    expect(r.body.livesLeft).toBe(0);
    expect(r.body.livesLost).toBe(3);
    expect(r.body.nextLevelUnlocked).toBeNull();
    const levels = (await h.api('GET', '/api/levels', u.token)).body;
    expect(levels.levels[1].unlocked).toBe(false);
    expect(levels.levels[0].attempts).toBe(1);
  });

  it('versus: the server re-flies the AI rival and decides the winner on points', async () => {
    const u = await h.createUser();
    const run = await h.playRun(u.token, 'versus', { pipes: 40, start: { rival: 'easy' } });
    expect(run.config.courseLength).toBe(40);
    h.advance(10 * 60_000);
    const r = await h.api('POST', '/api/runs/submit', u.token, run.body);
    expect(r.status).toBe(200);
    const o = r.body.outcome;
    expect(['win', 'lose', 'draw']).toContain(o.result);
    expect(o.result === 'win').toBe(o.points > o.rival.points);
    expect(o.points).toBe(o.breakdown.total);
  });
});

describe('privacy: export & deletion', () => {
  it('exports all player data and deletes the account completely', async () => {
    const u = await h.createUser();
    await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 2 })).body);
    const ex = await h.api('GET', '/api/account/export', u.token);
    expect(ex.status).toBe(200);
    expect(ex.body.game_results).toHaveLength(1);
    expect(ex.body.profiles[0].id).toBe(u.id);
    expect((await h.api('DELETE', '/api/account', u.token, { confirm: 'nope' })).status).toBe(400);
    const del = await h.api('DELETE', '/api/account', u.token, { confirm: 'DELETE' });
    expect(del.status).toBe(200);
    for (const t of ['profiles', 'game_results', 'reward_ledger']) {
      const col = t === 'profiles' ? 'id' : 'player_id';
      expect((await h.db.query(`select 1 from public.${t} where ${col} = $1`, [u.id])).rows).toHaveLength(0);
    }
  });
});

describe('admin', () => {
  it('requires an admin account', async () => {
    const u = await h.createUser();
    expect((await h.api('GET', '/api/admin/overview', u.token)).status).toBe(403);
  });

  it('reviews suspicious runs (approve pays exactly once) and audits every change', async () => {
    const adminUser = await h.createUser();
    await h.db.query(`insert into public.admin_users (user_id, role) values ($1, 'admin')`, [adminUser.id]);
    const cheater = await h.createUser();
    const run = await h.playRun(cheater.token, 'classic', { pipes: 9 });
    const sub = await h.api('POST', '/api/runs/submit', cheater.token, { ...run.body, clientScore: 99 });
    expect(sub.body.status).toBe('suspicious');
    const list = await h.api('GET', '/api/admin/results?status=suspicious', adminUser.token);
    expect(list.body.some((r: { id: string }) => r.id === sub.body.resultId)).toBe(true);
    const ok = await h.api('POST', `/api/admin/results/${sub.body.resultId}/review`, adminUser.token, { action: 'approve', note: 'desync' });
    expect(ok.status).toBe(200);
    const twice = await h.api('POST', `/api/admin/results/${sub.body.resultId}/review`, adminUser.token, { action: 'approve' });
    expect(twice.status).toBe(409);
    expect(await ledgerCount(cheater.id, 'run')).toBe(1);
    const me = (await h.api('GET', '/api/me', cheater.token)).body;
    expect(me.stats.bestScore).toBe(9);

    const cfg = await h.api('PUT', '/api/admin/config/hardcore', adminUser.token, { overrides: { gapSize: 1, pipeSpeed: 99 } });
    expect(cfg.status).toBe(200);
    expect(cfg.body.effective.gapSize).toBe(150);
    expect(cfg.body.effective.pipeSpeed).toBe(3.6);

    const mission = await h.api('PUT', '/api/admin/missions/d_runs', adminUser.token, { max_target: 2, min_target: 5 });
    expect(mission.status).toBe(400);
    const mission2 = await h.api('PUT', '/api/admin/missions/d_runs', adminUser.token, { weight: 5 });
    expect(mission2.status).toBe(200);

    const cos = await h.api('PUT', '/api/admin/cosmetics/bird/sunny', adminUser.token, { price: 10 });
    expect(cos.status).toBe(400);
    const cos2 = await h.api('PUT', '/api/admin/cosmetics/bird/mint', adminUser.token, { price: 175 });
    expect(cos2.status).toBe(200);

    const auditRows = await h.api('GET', '/api/admin/audit', adminUser.token);
    const actions = auditRows.body.map((a: { action: string }) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['result.approve', 'config.update', 'mission.update', 'cosmetic.update']));
  });
});

describe('AI brain', () => {
  it('builds a profile with explained adaptive difficulty and a grounded coach tip', async () => {
    const u = await h.createUser();
    let last: { body: Record<string, unknown> } | null = null;
    for (const pipes of [3, 5, 8, 4]) last = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes, die: true })).body);
    expect(last!.body.coachTip).toBeTruthy();
    const ai = await h.api('GET', '/api/ai/profile', u.token);
    expect(ai.body.explanation.length).toBeGreaterThan(0);
    expect(ai.body.difficulty.pipeSpeed).toBeGreaterThanOrEqual(2.4);
    const start = await h.api('POST', '/api/runs/start', u.token, { mode: 'adaptive', idempotencyKey: randomUUID() });
    expect(start.body.config.pipeSpeed).toBe(ai.body.difficulty.pipeSpeed);
    expect(start.body.explanation.length).toBeGreaterThan(0);
    const stats = await h.api('GET', '/api/stats', u.token);
    expect(stats.body.recent.length).toBe(4);
  });

  it('respects the coaching opt-out', async () => {
    const u = await h.createUser();
    await h.api('PATCH', '/api/me', u.token, { settings: { aiCoach: false } });
    const r = await h.api('POST', '/api/runs/submit', u.token, (await h.playRun(u.token, 'classic', { pipes: 2, die: true })).body);
    expect(r.body.coachTip).toBeNull();
  });
});

void encodeFlaps;
