import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import type { MissionsResponse } from '../lib/types';
import { BirdPreview, Button, CoinAmount, Countdown, Progress } from '../ui/kit';
import { Icon, type IconName } from '../ui/Icon';
import { hasSeenWelcome } from '../lib/welcome';

export function Home() {
  const { user, bundle, config, configError, reloadConfig, ensureSession, notify } = useApp();
  const nav = useNavigate();
  const [claimable, setClaimable] = useState(0);
  const [starting, setStarting] = useState(false);

  // First visit: show the welcome screen with the story, rules and controls.
  useEffect(() => {
    if (!hasSeenWelcome()) nav('/how-to-play', { replace: true });
  }, [nav]);

  useEffect(() => {
    if (!user) return;
    api
      .get<MissionsResponse>('/api/missions')
      .then((m) => setClaimable([...m.daily, ...m.weekly].filter((x) => x.completedAt && !x.claimedAt).length))
      .catch(() => undefined);
  }, [user, bundle?.stats.gamesTotal]);

  const play = async (to: string) => {
    setStarting(true);
    try {
      await ensureSession();
      nav(to);
    } catch (e) {
      notify({ kind: 'error', title: 'Could not start', body: (e as Error).message });
    } finally {
      setStarting(false);
    }
  };

  const p = bundle?.profile;
  const tiles: Array<{ to: string; icon: IconName; label: string; badge?: number }> = [
    { to: '/how-to-play', icon: 'help', label: 'How to play' },
    { to: '/collection', icon: 'bird', label: 'Birds & Themes' },
    { to: '/missions', icon: 'target', label: 'Missions', badge: claimable },
    { to: '/achievements', icon: 'medal', label: 'Achievements' },
    { to: '/leaderboard', icon: 'trophy', label: 'Leaderboards' },
    { to: '/stats', icon: 'chart', label: 'Stats & AI' },
    { to: '/progress', icon: 'map', label: 'Progress Map' },
    { to: '/settings', icon: 'gear', label: 'Settings' },
    { to: user && !user.isAnonymous ? '/profile' : '/auth', icon: 'user', label: user && !user.isAnonymous ? 'Profile' : 'Sign in' },
  ];
  if (bundle?.isAdmin) tiles.push({ to: '/admin', icon: 'shield', label: 'Admin' });

  return (
    <div className="home">
      <div className="home-top">
        {p ? (
          <button className="player-chip" onClick={() => nav(user?.isAnonymous ? '/auth' : '/profile')} aria-label="Open profile">
            <BirdPreview id={p.avatarId} size={44} />
            <div className="player-chip-text">
              <strong>{p.displayName}</strong>
              <span>
                Lv {p.level} {p.isGuest && <em className="guest-tag">Guest</em>}
              </span>
              <Progress value={p.levelProgress.current} max={p.levelProgress.needed} label="Level progress" tone="sky" />
            </div>
          </button>
        ) : (
          <div />
        )}
        <div className="home-top-right">
          {bundle && bundle.streak.current > 0 && (
            <span className="streak-chip" title={`Best streak ${bundle.streak.best} days`}>
              <Icon name="flame" size={18} /> {bundle.streak.current}
            </span>
          )}
          {p && <CoinAmount value={p.coins} className="wallet" />}
        </div>
      </div>

      <div className="home-hero">
        <h1 className="logo">
          <span>Flappy</span>
          <span className="logo-evo">Evolution</span>
        </h1>
        <p className="tagline">Race CIRRUS, the AI bird that learns. Six worlds. Three lives.</p>
      </div>

      <div className="home-actions">
        <Button variant="primary" size="lg" icon="flag" busy={starting} onClick={() => void play('/levels')}>
          Play the Sky Race
        </Button>
        <div className="home-duo">
          <Button icon="robot" disabled={starting} onClick={() => void play('/play/versus')}>
            Versus AI
          </Button>
          <Button icon="play" disabled={starting} onClick={() => nav('/modes')}>
            All modes
          </Button>
        </div>
        {config && (
          <button className="daily-card" onClick={() => void play('/play/daily')} disabled={starting}>
            <div className="daily-card-icon">
              <Icon name="calendar" size={26} />
            </div>
            <div className="daily-card-body">
              <span className="eyebrow">Daily Challenge · resets in <Countdown to={config.resets.daily} /></span>
              <strong>{config.daily.name}</strong>
              <span className="muted">
                {config.daily.courseLength} pipes · {config.daily.objectives.length} stars to earn
              </span>
            </div>
            <Icon name="next" />
          </button>
        )}
        {configError && !config && (
          <div className="notice notice-error" role="alert">
            <Icon name="wifiOff" size={18} /> Can't reach the game server. <button className="link" onClick={() => void reloadConfig()}>Retry</button>
          </div>
        )}
        {user?.isAnonymous && bundle && bundle.stats.gamesTotal > 0 && (
          <button className="notice notice-info" onClick={() => nav('/auth')}>
            <Icon name="shield" size={18} /> Playing as a guest - create an account to keep your progress on every device.
          </button>
        )}
      </div>

      <nav className="home-grid" aria-label="Main menu">
        {tiles.map((t) => (
          <button key={t.to + t.label} className="home-tile" onClick={() => nav(t.to)}>
            <Icon name={t.icon} size={26} />
            <span>{t.label}</span>
            {!!t.badge && <em className="badge">{t.badge}</em>}
          </button>
        ))}
      </nav>
      <p className="home-foot muted">Original game & art · Space / tap to flap · Esc to pause</p>
    </div>
  );
}
