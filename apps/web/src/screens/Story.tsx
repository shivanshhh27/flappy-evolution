import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../lib/store';
import { api, errorMessage } from '../lib/api';
import type { LevelsResponse } from '../lib/types';
import { BirdPreview, Button, ErrorState, Loading, Pill, Screen, ThemePreview } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { hasSeenWelcome, markWelcomed } from '../lib/welcome';

/** Welcome / How to play: story, objective, controls, rules, scoring, win & lose, the AI. */
export function HowToPlay() {
  const nav = useNavigate();
  const first = !hasSeenWelcome();
  const go = (to: string) => {
    markWelcomed();
    nav(to);
  };
  return (
    <Screen title={first ? 'Welcome to the Sky Race' : 'How to play'} icon="help">
      <div className="howto">
        <section className="howto-hero">
          <div className="howto-birds" aria-hidden="true">
            <BirdPreview id="sunny" size={84} />
            <span className="vs-badge">VS</span>
            <BirdPreview id="robo" size={84} />
          </div>
          <div>
            <span className="eyebrow">The story</span>
            <p>
              Every winter the birds of the valley fly <strong>The Great Sky Race</strong>: six worlds, from the green meadow to the
              volcano's crown. For years one racer has won it every time: <strong>CIRRUS</strong>, a robot bird that teaches itself to fly
              better. You are Sunny, a small bird with a big flap. Can you take the Sky Crown?
            </p>
          </div>
        </section>

        <section className="howto-grid">
          <article className="howto-card">
            <h3>
              <Icon name="flag" size={18} /> Objective
            </h3>
            <p>Fly through the gaps between the pipes and reach the finish line of each level. Clear all 6 levels to win the Sky Crown.</p>
          </article>
          <article className="howto-card">
            <h3>
              <Icon name="feather" size={18} /> Controls
            </h3>
            <ul>
              <li>
                <strong>Phone:</strong> tap anywhere to flap
              </li>
              <li>
                <strong>Computer:</strong> click, Space or ↑ to flap
              </li>
              <li>
                <strong>Pause:</strong> the pause button or Esc
              </li>
            </ul>
          </article>
          <article className="howto-card">
            <h3>
              <Icon name="heart" size={18} /> Lives
            </h3>
            <p>
              You have <strong>3 lives</strong>. Hitting a pipe or the ground costs one; you come back in the next gap, blinking and safe for
              1.5 seconds. Grab a pink <strong>heart</strong> to win a life back.
            </p>
          </article>
          <article className="howto-card">
            <h3>
              <Icon name="star" size={18} /> Scoring
            </h3>
            <ul>
              <li>+10 points for every pipe you pass</li>
              <li>+5 points per coin (a blue gem counts as 5 coins)</li>
              <li>+25 points for each life left at the finish</li>
              <li>Stars: finish ★ · beat CIRRUS ★ · lose no lives ★</li>
            </ul>
          </article>
          <article className="howto-card win">
            <h3>
              <Icon name="trophy" size={18} /> You win when…
            </h3>
            <p>
              You cross the finish line. The next level unlocks. Beat CIRRUS on points for an extra star and bonus coins. In Versus mode you
              win by scoring more points than CIRRUS.
            </p>
          </article>
          <article className="howto-card lose">
            <h3>
              <Icon name="skull" size={18} /> You lose when…
            </h3>
            <p>You lose your last life before the finish line. Then it is Game Over, and you can try the level again straight away.</p>
          </article>
        </section>

        <section className="howto-card ai">
          <h3>
            <Icon name="brain" size={18} /> The AI in this game
          </h3>
          <ul>
            <li>
              <strong>CIRRUS, the AI rival</strong> races you on the same course. While it leads on points it flies ahead of you, and you have to overtake it. It
              looks ahead and plans its flaps by simulating the real game physics. It is a strong flier from level 1, and each level it thinks
              further ahead and makes fewer mistakes.
            </li>
            <li>
              <strong>It adapts to you.</strong> The AI Game Brain measures your skill from your runs (accuracy, survival, where you crash) and
              sharpens CIRRUS when you fly well. It only eases off a tiny bit when you struggle, so every race is a fight.
            </li>
            <li>
              <strong>Adaptive mode</strong> changes the gaps, speed and spacing to your skill, and the <strong>AI coach</strong> gives you a tip
              after each run based on how you actually crashed.
            </li>
            <li>The server re-flies every race to check it, so nobody can fake a win.</li>
          </ul>
        </section>

        <div className="howto-actions">
          <Button variant="primary" size="lg" icon="flag" onClick={() => go('/levels')}>
            Start the Sky Race
          </Button>
          <div className="row gap wrap center">
            <Button icon="robot" onClick={() => go('/play/versus')}>
              Quick duel vs CIRRUS
            </Button>
            <Button variant="ghost" icon="home" onClick={() => go('/')}>
              Home
            </Button>
          </div>
        </div>
      </div>
    </Screen>
  );
}

/** Story levels: locks, stars, best points and the AI rival for each world. */
export function Levels() {
  const { ensureSession, user, bundle } = useApp();
  const nav = useNavigate();
  const [data, setData] = useState<LevelsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void (async () => {
      try {
        await ensureSession();
        const r = await api.get<LevelsResponse>('/api/levels');
        if (!cancelled) setData(r);
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, user?.id, bundle?.stats.gamesTotal]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data)
    return <Screen title="Sky Race" icon="flag">{error ? <ErrorState message={error} onRetry={() => setAttempt((a) => a + 1)} /> : <Loading />}</Screen>;

  const allCleared = data.levels.every((l) => l.cleared);
  return (
    <Screen
      title="Sky Race"
      icon="flag"
      actions={
        <Button variant="ghost" size="sm" icon="help" className="rules-btn" aria-label="Rules and how to play" onClick={() => nav('/how-to-play')}>
          Rules
        </Button>
      }
    >
      <div className="levels-head">
        <div>
          <p className="muted">Clear each world to unlock the next. Each level is longer, faster and has a smarter CIRRUS.</p>
          <p className="small">
            {data.playerSkill === null ? (
              <>The AI Game Brain is still learning how you fly. Play a few runs and CIRRUS will adapt to you.</>
            ) : (
              <>
                <Icon name="brain" size={14} /> AI-measured skill: <strong>{data.playerSkill}/100</strong>. CIRRUS adapts to it on every level.
              </>
            )}
          </p>
        </div>
        <div className="levels-stars" aria-label={`${data.totalStars} of ${data.maxStars} stars`}>
          <Icon name="star" size={22} /> {data.totalStars}/{data.maxStars}
        </div>
      </div>
      {allCleared && (
        <div className="crown-banner">
          <Icon name="crown" size={26} /> You won the Sky Crown! Replay any level to collect every star and beat your best points.
        </div>
      )}
      <ol className="level-list">
        {data.levels.map((l) => (
          <li key={l.level} className={`level-card ${l.unlocked ? '' : 'locked'} ${l.cleared ? 'cleared' : ''}`}>
            <div className="level-art">
              <ThemePreview id={l.theme} />
              <span className="level-num">{l.level}</span>
              {!l.unlocked && (
                <span className="level-lock">
                  <Icon name="lock" size={28} />
                </span>
              )}
            </div>
            <div className="level-body">
              <div className="row gap-sm wrap">
                <h2>{l.name}</h2>
                {l.cleared && <Pill tone="mint">Cleared</Pill>}
                {l.beatRival && <Pill tone="violet">Beat CIRRUS</Pill>}
              </div>
              <p className="small">{l.story}</p>
              <p className="muted small">
                <Icon name="flag" size={13} /> {l.goal} pipes · <Icon name="info" size={13} /> {l.twist}
              </p>
              <p className="muted small">
                <Icon name="robot" size={13} /> CIRRUS strength {Math.round(l.rival.skill * 100)}%: {l.rival.brain}
              </p>
              <div className="level-foot">
                <span className="level-stars" aria-label={`${l.stars} of 3 stars`}>
                  {[0, 1, 2].map((i) => (
                    <Icon key={i} name="star" size={18} className={i < l.stars ? 'on' : ''} />
                  ))}
                </span>
                {l.bestPoints > 0 && <span className="muted small">Best {l.bestPoints} pts</span>}
                <Button
                  variant={l.unlocked && !l.cleared ? 'primary' : 'secondary'}
                  size="sm"
                  icon={l.unlocked ? 'play' : 'lock'}
                  disabled={!l.unlocked}
                  onClick={() => nav(`/play/story/${l.level}`)}
                >
                  {!l.unlocked ? `Clear ${l.level - 1}` : l.cleared ? 'Replay' : 'Fly'}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </Screen>
  );
}
