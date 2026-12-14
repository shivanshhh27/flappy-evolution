import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { levelUpCoins, xpForLevel } from '@flappy/core';
import { useApp } from '../lib/store';
import { api, errorMessage } from '../lib/api';
import type { Bundle, Mission, MissionsResponse } from '../lib/types';
import { BirdPreview, Button, CoinAmount, Countdown, Empty, ErrorState, Loading, NeedsPlayer, Pill, Progress, Screen, ThemePreview } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { sound } from '../game/sound';

// ------------------------------------------------------------------ missions

export function Missions() {
  return (
    <Screen title="Missions" icon="target">
      <NeedsPlayer>
        <MissionsBody />
      </NeedsPlayer>
    </Screen>
  );
}

function MissionsBody() {
  const { refreshBundle, notify } = useApp();
  const nav = useNavigate();
  const [data, setData] = useState<MissionsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await api.get<MissionsResponse>('/api/missions'));
      setErr(null);
    } catch (e) {
      setErr(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const claim = async (m: Mission) => {
    setClaiming(m.id);
    try {
      const r = await api.post<{ coins: number; xp: number; levelBefore: number; levelAfter: number }>(`/api/missions/${m.id}/claim`);
      sound.play(r.levelAfter > r.levelBefore ? 'levelup' : 'claim');
      notify({ kind: 'reward', title: 'Reward claimed!', body: `+${r.coins} coins, +${r.xp} XP${r.levelAfter > r.levelBefore ? ` · Level ${r.levelAfter}!` : ''}` });
      await Promise.all([load(), refreshBundle()]);
    } catch (e) {
      notify({ kind: 'error', title: 'Could not claim', body: errorMessage(e) });
      await load();
    } finally {
      setClaiming(null);
    }
  };

  if (err) return <ErrorState message={err} onRetry={() => void load()} />;
  if (!data) return <Loading />;
  const section = (title: string, list: Mission[], reset: string) => (
    <section className="card">
      <div className="row between wrap">
        <h2>{title}</h2>
        <span className="muted small">
          <Icon name="clock" size={14} /> New missions in <Countdown to={reset} /> · resets {title === 'Weekly' ? 'Mondays' : 'daily'} at 00:00 UTC
        </span>
      </div>
      {list.length === 0 && <Empty title="No missions right now" />}
      <ul className="mission-list">
        {list.map((m) => {
          const done = !!m.completedAt;
          const claimed = !!m.claimedAt;
          return (
            <li key={m.id} className={`mission ${done ? 'done' : ''} ${claimed ? 'claimed' : ''}`}>
              <div className="mission-main">
                <strong>{m.title}</strong>
                <Progress value={Math.min(m.progress, m.target)} max={m.target} tone={done ? 'mint' : 'gold'} label={m.title} />
                <span className="muted small">
                  {Math.min(m.progress, m.target)} / {m.target}
                  {m.mode && <> · {m.mode.replace('_', ' ')}</>}
                </span>
              </div>
              <div className="mission-reward">
                <CoinAmount value={m.rewardCoins} />
                <small>+{m.rewardXp} XP</small>
              </div>
              {claimed ? (
                <Pill tone="mint">
                  <Icon name="check" size={14} /> Claimed
                </Pill>
              ) : done ? (
                <Button size="sm" variant="gold" busy={claiming === m.id} onClick={() => void claim(m)}>
                  Claim
                </Button>
              ) : (
                <Button size="sm" variant="ghost" icon="play" onClick={() => nav(m.mode ? `/play/${m.mode}` : '/modes')} aria-label={`Play for ${m.title}`} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
  return (
    <div className="stack">
      <p className="muted small">Targets are tuned by the AI Game Brain to your recent play, within fixed limits per mission.</p>
      {section('Daily', data.daily, data.resets.daily)}
      {section('Weekly', data.weekly, data.resets.weekly)}
    </div>
  );
}

// ------------------------------------------------------------------ achievements

export function metricValue(b: Bundle, metric: string): number {
  const s = b.stats;
  switch (metric) {
    case 'games_total':
      return s.gamesTotal;
    case 'pipes_total':
      return s.pipesTotal;
    case 'coins_collected_total':
      return s.coinsCollectedTotal;
    case 'best_score':
      return s.bestScore;
    case 'best_score_hardcore':
      return s.bestByMode.hardcore ?? 0;
    case 'longest_run_ms':
      return s.longestRunMs;
    case 'streak_best':
      return b.streak.best;
    case 'daily_completed_total':
      return s.dailyCompletedTotal;
    case 'daily_perfect_total':
      return s.dailyPerfectTotal;
    case 'level':
      return b.profile.level;
    default:
      return 0;
  }
}

export function Achievements() {
  return (
    <Screen title="Achievements" icon="medal" wide>
      <NeedsPlayer>
        <AchievementsBody />
      </NeedsPlayer>
    </Screen>
  );
}

function AchievementsBody() {
  const { config, bundle, configError, reloadConfig } = useApp();
  if (!config) return configError ? <ErrorState message={configError} onRetry={() => void reloadConfig()} /> : <Loading />;
  const b = bundle!;
  const unlocked = new Map(b.achievements.map((a) => [a.id, a.unlockedAt]));
  const list = config.catalog.achievements;
  return (
    <>
      <p className="muted">
        {unlocked.size} of {list.length} unlocked
      </p>
      <div className="grid-cards ach-grid">
        {list.map((a) => {
          const at = unlocked.get(a.id);
          const v = metricValue(b, a.metric);
          const fmt = (n: number) => (a.metric === 'longest_run_ms' ? `${Math.floor(n / 1000)}s` : n.toLocaleString());
          return (
            <article key={a.id} className={`ach ${at ? 'unlocked' : ''}`}>
              <div className="ach-icon">
                <Icon name={a.icon} size={28} />
              </div>
              <div className="ach-body">
                <h3>{a.name}</h3>
                <p className="muted small">{a.description}</p>
                {at ? (
                  <span className="small ok-text">
                    <Icon name="check" size={14} /> Unlocked {new Date(at).toLocaleDateString()}
                  </span>
                ) : (
                  <>
                    <Progress value={Math.min(v, a.threshold)} max={a.threshold} tone="sky" label={a.name} />
                    <span className="muted small">
                      {fmt(Math.min(v, a.threshold))} / {fmt(a.threshold)}
                    </span>
                  </>
                )}
              </div>
              <div className="ach-reward">
                {a.reward_coins > 0 && <CoinAmount value={a.reward_coins} />}
                {a.reward_xp > 0 && <small>+{a.reward_xp} XP</small>}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ progression map

export function ProgressMap() {
  return (
    <Screen title="Progress map" icon="map">
      <NeedsPlayer>
        <MapBody />
      </NeedsPlayer>
    </Screen>
  );
}

function MapBody() {
  const { config, bundle, configError, reloadConfig } = useApp();
  const cur = useRef<HTMLLIElement>(null);
  useEffect(() => {
    cur.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [config]);
  if (!config) return configError ? <ErrorState message={configError} onRetry={() => void reloadConfig()} /> : <Loading />;
  const b = bundle!;
  const level = b.profile.level;
  const maxShown = Math.max(30, level + 5);
  const rewardsAt = (l: number) => {
    const out: Array<{ kind: 'bird' | 'theme' | 'trail' | 'ach' | 'coins'; id: string; label: string; price?: number }> = [];
    for (const [kind, list] of [
      ['bird', config.catalog.birds],
      ['theme', config.catalog.themes],
      ['trail', config.catalog.trails],
    ] as const) {
      for (const it of list) if (it.required_level === l && l > 1 && !it.required_achievement) out.push({ kind, id: it.id, label: it.name, price: it.price });
    }
    for (const a of config.catalog.achievements) if (a.metric === 'level' && a.threshold === l) out.push({ kind: 'ach', id: a.id, label: a.name });
    return out;
  };
  return (
    <div className="map">
      <p className="muted small">Level up by playing - every run, mission and achievement earns XP. Each level pays a coin bonus.</p>
      <ol className="map-path">
        {Array.from({ length: maxShown }, (_, i) => i + 1).map((l) => {
          const rw = rewardsAt(l);
          const state = l < level ? 'past' : l === level ? 'current' : 'future';
          return (
            <li key={l} ref={l === level ? cur : undefined} className={`map-node ${state} ${l % 2 ? 'left' : 'right'}`}>
              <div className="map-dot">
                {state === 'past' ? <Icon name="check" size={18} /> : l}
              </div>
              <div className="map-info">
                <strong>Level {l}</strong>
                <span className="muted small">
                  {xpForLevel(l).toLocaleString()} XP {l > 1 && <>· +{levelUpCoins(l)} coins</>}
                </span>
                {state === 'current' && (
                  <div className="map-progress">
                    <Progress value={b.profile.levelProgress.current} max={b.profile.levelProgress.needed} tone="sky" label="To next level" />
                    <span className="small">{(b.profile.levelProgress.needed - b.profile.levelProgress.current).toLocaleString()} XP to go</span>
                  </div>
                )}
                {rw.length > 0 && (
                  <div className="map-rewards">
                    {rw.map((r) => (
                      <div key={r.kind + r.id} className="map-reward">
                        {r.kind === 'bird' && <BirdPreview id={r.id} size={40} />}
                        {r.kind === 'theme' && <ThemePreview id={r.id} className="mini" />}
                        {(r.kind === 'trail' || r.kind === 'ach') && <Icon name={r.kind === 'ach' ? 'medal' : 'sparkle'} size={22} />}
                        <span>
                          {r.label}
                          {r.price ? <em> · buy for {r.price}c</em> : r.kind !== 'ach' ? <em> · free</em> : null}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="center">
        <Pill>Level cap 100</Pill>
      </p>
    </div>
  );
}
