import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  LEVEL_COUNT,
  MAX_LIVES,
  MODE_IDS,
  MODE_INFO,
  VERSUS_DIFFICULTIES,
  buildModeConfig,
  dailyChallengeFor,
  dailyConfig,
  dayKey,
  duelPoints,
  encodeFlaps,
  levelConfig,
  levelDef,
  type ModeConfig,
  type ModeId,
  type VersusDifficulty,
} from '@flappy/core';
import { useApp } from '../lib/store';
import { api, ApiError, errorMessage } from '../lib/api';
import { runQueue, submitWithRetry, type SubmitBody } from '../lib/queue';
import type { DuelOutcome, StartRunResponse, SubmitResponse } from '../lib/types';
import { game, type RivalState, type RunEnd } from '../game/controller';
import { sound } from '../game/sound';
import { Button, CoinAmount, Spinner, formatDuration } from '../ui/kit';
import { Icon } from '../ui/Icon';

type Phase = 'starting' | 'start-error' | 'ready' | 'running' | 'paused' | 'countdown' | 'submitting' | 'results' | 'queued' | 'submit-error' | 'practice-results';

interface GhostData {
  frames: number[];
  score: number;
}

const ghostKey = (day: string) => `fe.ghost.daily.${day}`;
function loadGhost(day: string): GhostData | null {
  try {
    return JSON.parse(localStorage.getItem(ghostKey(day)) ?? 'null');
  } catch {
    return null;
  }
}

function useCountUp(target: number, run: boolean, instant: boolean, duration = 900) {
  const [v, setV] = useState(instant ? target : 0);
  useEffect(() => {
    if (!run) return;
    if (instant) {
      setV(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / duration);
      setV(Math.round(target * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, run, instant, duration]);
  return v;
}

/** Remount per mode so switching /play/a -> /play/b never carries over a run's state. */
export function Play() {
  const { mode, level } = useParams();
  const [search] = useSearchParams();
  const rival = search.get('rival');
  const lvl = mode === 'story' ? Math.max(1, Math.min(LEVEL_COUNT, Number(level) || 1)) : null;
  const difficulty = (rival && rival in VERSUS_DIFFICULTIES ? rival : 'matched') as VersusDifficulty;
  return <PlayMode key={`${mode}-${lvl}-${difficulty}`} modeParam={mode} level={lvl} difficulty={difficulty} />;
}

function HudHearts({ lives, max }: { lives: number; max: number }) {
  return (
    <span className="hud-hearts" aria-label={`${lives} of ${max} lives left`}>
      {Array.from({ length: max }, (_, i) => (
        <Icon key={i} name="heart" size={20} className={i < lives ? 'on' : ''} />
      ))}
    </span>
  );
}

function PlayMode({ modeParam, level, difficulty }: { modeParam: string | undefined; level: number | null; difficulty: VersusDifficulty }) {
  const mode = (MODE_IDS.includes(modeParam as ModeId) ? modeParam : 'classic') as ModeId;
  const levelInfo = level ? levelDef(level) : null;
  const nav = useNavigate();
  const { ensureSession, bundle, config, refreshBundle, notify, updateSettings, user } = useApp();
  const [phase, setPhase] = useState<Phase>('starting');
  const [attempt, setAttempt] = useState(0);
  const [run, setRun] = useState<StartRunResponse | null>(null);
  const [practice, setPractice] = useState(false);
  const [score, setScore] = useState(0);
  const [coins, setCoins] = useState(0);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startErr, setStartErr] = useState<{ message: string; offline: boolean } | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);
  const [localEnd, setLocalEnd] = useState<RunEnd | null>(null);
  const [count, setCount] = useState(0);
  const [lives, setLives] = useState({ left: 0, max: 0 });
  const [rival, setRival] = useState<RivalState | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [cfgUsed, setCfgUsed] = useState<ModeConfig | null>(null);
  const pendingBody = useRef<SubmitBody | null>(null);
  const mounted = useRef(true);
  const phaseRef = useRef<Phase>('starting');
  phaseRef.current = phase;
  const reduced = bundle?.profile.settings.reducedMotion ?? false;
  const modeCfg = config?.modes.find((m) => m.id === mode);

  const finishSubmit = useCallback(
    async (body: SubmitBody, end: RunEnd, startInfo: StartRunResponse) => {
      pendingBody.current = body;
      const shownAt = Date.now();
      const show = async (p: Phase) => {
        const wait = Math.max(0, (end.clientEnd === 'death' ? 950 : 400) - (Date.now() - shownAt));
        if (wait) await new Promise((r) => setTimeout(r, wait));
        if (mounted.current) setPhase(p);
      };
      if (mounted.current) setPhase('submitting');
      try {
        const res = await submitWithRetry(body);
        pendingBody.current = null;
        if (startInfo.daily && res.status === 'valid') {
          const prev = loadGhost(startInfo.daily.day);
          if (!prev || res.score > prev.score) localStorage.setItem(ghostKey(startInfo.daily.day), JSON.stringify({ frames: end.flapFrames, score: res.score }));
        }
        if (!mounted.current) {
          void refreshBundle();
          return;
        }
        setResult(res);
        await show('results');
        if (res.level.after > res.level.before) sound.play('levelup');
        else if (res.unlocks.length || res.achievements.length) sound.play('unlock');
        void refreshBundle();
      } catch (e) {
        if (e instanceof ApiError && e.retryable) {
          runQueue.add({ userId: user?.id ?? '', body, savedAt: Date.now(), mode, score: end.summary.score });
          pendingBody.current = null;
          await show('queued');
        } else {
          setError(errorMessage(e));
          await show('submit-error');
        }
      }
    },
    [mode, refreshBundle, user?.id],
  );

  const callbacks = useCallback(
    (startInfo: StartRunResponse | null) => ({
      onStart: () => setPhase('running'),
      onLives: (left: number) => setLives((l) => ({ ...l, left })),
      onRival: (r: RivalState) => setRival(r),
      onScore: (s: number) => setScore(s),
      onCoin: (v: number) => setCoins(v),
      onPhase: (_p: string, label: string) => {
        setBanner(label);
        setTimeout(() => setBanner((b) => (b === label ? null : b)), 2200);
      },
      onEnd: (end: RunEnd) => {
        game.disableInput();
        setScore(end.summary.score);
        setCoins(end.summary.coinValue);
        setLives((l) => ({ ...l, left: end.summary.livesLeft ?? 0 }));
        if (!startInfo) {
          setLocalEnd(end);
          setTimeout(() => mounted.current && setPhase('practice-results'), end.clientEnd === 'death' ? 950 : 300);
          return;
        }
        const body: SubmitBody = {
          sessionId: startInfo.sessionId,
          flaps: encodeFlaps(end.flapFrames),
          endFrame: end.endFrame,
          clientEnd: end.clientEnd,
          clientScore: end.summary.score,
          clientCoins: end.summary.coinValue,
        };
        void finishSubmit(body, end, startInfo);
      },
    }),
    [finishSubmit],
  );

  // start a run (online), or fall back to an offline practice run if asked
  useEffect(() => {
    let cancelled = false;
    setPhase('starting');
    setScore(0);
    setCoins(0);
    setResult(null);
    setError(null);
    setStartErr(null);
    setLocalEnd(null);
    setBanner(null);
    setRival(null);
    setElapsed(0);
    const begin = async (cfg: ModeConfig, seed: number, start: StartRunResponse | null, ghost: number[] | null) => {
      setCfgUsed(cfg);
      setLives({ left: cfg.lives ?? 1, max: Math.max(cfg.lives ?? 1, cfg.hearts ? MAX_LIVES : 0) });
      await game.prepare(cfg, seed, callbacks(start), ghost, { theme: levelInfo?.theme });
    };
    void (async () => {
      try {
        if (practice) {
          let cfg: ModeConfig;
          let seed = (Math.random() * 2 ** 31) >>> 0;
          if (mode === 'daily') {
            const ch = dailyChallengeFor(dayKey(new Date()));
            cfg = dailyConfig(ch);
            seed = ch.seed;
          } else if (mode === 'story') cfg = levelConfig(level ?? 1);
          else cfg = modeCfg?.config ?? buildModeConfig(mode === 'adaptive' ? 'classic' : mode);
          setRun(null);
          await begin(cfg, seed, null, null);
          if (!cancelled) setPhase('ready');
          return;
        }
        await ensureSession();
        const key = crypto.randomUUID();
        const startBody: Record<string, unknown> = { mode, idempotencyKey: key };
        if (mode === 'story') startBody.level = level;
        if (mode === 'versus') startBody.rival = difficulty;
        const start = await api.post<StartRunResponse>('/api/runs/start', startBody, { retries: 2 });
        if (cancelled) return;
        setRun(start);
        const ghost = start.daily && (bundle?.profile.settings.showGhost ?? true) ? loadGhost(start.daily.day) : null;
        await begin(start.config, start.seed, start, ghost?.frames ?? null);
        if (!cancelled) setPhase('ready');
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ApiError && e.code === 'level_locked') {
          notify({ kind: 'info', title: 'Level locked', body: e.message });
          nav('/levels', { replace: true });
          return;
        }
        const offline = e instanceof ApiError && e.status === 0;
        setStartErr({ message: errorMessage(e), offline });
        setPhase('start-error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, attempt, practice]); // eslint-disable-line react-hooks/exhaustive-deps

  // leaving mid-run ends it as a quit (it is still submitted & verified)
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      game.onPauseRequest = null;
      if (game.mode === 'running') game.quit();
      game.disableInput();
    };
  }, []);

  // run timer (game time: it stops while paused)
  useEffect(() => {
    if (phase !== 'running') return;
    const t = setInterval(() => setElapsed(game.frame / 60), 250);
    return () => clearInterval(t);
  }, [phase]);

  const pause = useCallback(() => {
    if (phaseRef.current !== 'running') return;
    game.setPaused(true);
    sound.play('pause');
    setPhase('paused');
  }, []);

  useEffect(() => {
    game.onPauseRequest = () => {
      if (phaseRef.current === 'running') pause();
      else if (phaseRef.current === 'paused') resume();
    };
  });

  const resume = () => {
    if (reduced) {
      game.setPaused(false);
      setPhase('running');
      return;
    }
    setPhase('countdown');
    setCount(3);
    let n = 3;
    const t = setInterval(() => {
      n--;
      if (n <= 0) {
        clearInterval(t);
        game.setPaused(false);
        if (mounted.current) setPhase('running');
      } else setCount(n);
    }, 450);
  };

  const retry = () => {
    setAttempt((a) => a + 1);
  };

  const quitRun = () => {
    game.setPaused(false);
    game.quit();
  };

  // keyboard on result screens: Space / Enter = play again
  useEffect(() => {
    if (phase !== 'results' && phase !== 'practice-results' && phase !== 'queued') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.code === 'Space' || e.code === 'Enter') && !(e.target instanceof Element && e.target.closest('button'))) {
        e.preventDefault();
        retry();
      }
    };
    const t = setTimeout(() => window.addEventListener('keydown', onKey), 400);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [phase]);

  const info = MODE_INFO[mode];
  const activeCfg = run?.config ?? cfgUsed ?? modeCfg?.config;
  const showCoins = !!activeCfg?.coins;
  const course = run?.daily?.courseLength ?? (mode === 'story' || mode === 'versus' ? (activeCfg?.courseLength ?? null) : null);
  const myPoints = duelPoints({ score, coinValue: coins, completed: false, livesLeft: lives.left });
  const title = levelInfo ? `Level ${levelInfo.level} · ${levelInfo.name}` : info.name;
  const goNextLevel = (n: number) => nav(`/play/story/${n}`);

  return (
    <div className="play">
      {/* HUD */}
      {(phase === 'ready' || phase === 'running' || phase === 'paused' || phase === 'countdown') && (
        <div className="hud" aria-live="off">
          <div className="hud-left">
            {lives.max > 1 && <HudHearts lives={lives.left} max={lives.max} />}
            {showCoins && (
              <span className="hud-coins">
                <span className="coin-dot" aria-hidden="true" /> {coins}
              </span>
            )}
            {practice && <span className="pill pill-rose">Practice · not saved</span>}
          </div>
          <div className="hud-score" key={score} aria-label={`Score ${score}`}>
            {score}
            {course && <small>/{course}</small>}
          </div>
          <div className="hud-right">
            <span className="hud-timer" aria-label="Time">
              <Icon name="timer" size={16} /> {formatClock(elapsed)}
            </span>
            {rival && (
              <span className={`hud-rival ${rival.points > myPoints ? 'ahead' : ''}`} aria-label={`${rival.name} has ${rival.points} points, you have ${myPoints}`}>
                <span>You {myPoints}</span>
                <span className="vs">vs</span>
                <span>
                  <Icon name="robot" size={14} /> {rival.points}
                </span>
              </span>
            )}
            {phase === 'running' && (
              <button className="icon-btn hud-pause" onClick={pause} aria-label="Pause (Esc)">
                <Icon name="pause" />
              </button>
            )}
          </div>
        </div>
      )}
      {banner && phase === 'running' && <div className="phase-banner">{banner}</div>}

      {phase === 'starting' && (
        <div className="play-center">
          <Spinner />
          <p>Preparing your flight…</p>
        </div>
      )}

      {phase === 'start-error' && startErr && (
        <div className="overlay" data-no-flap>
          <div className="panel">
            <Icon name="wifiOff" size={36} />
            <h2>Can't start a saved run</h2>
            <p className="muted">{startErr.message}</p>
            <div className="col gap">
              <Button variant="primary" icon="refresh" onClick={retry}>
                Try again
              </Button>
              {startErr.offline && (
                <Button icon="play" onClick={() => setPractice(true)}>
                  Practice offline (not saved)
                </Button>
              )}
              <Button variant="ghost" icon="home" onClick={() => nav('/')}>
                Home
              </Button>
            </div>
          </div>
        </div>
      )}

      {phase === 'ready' && (
        <div className="ready-hint" aria-live="polite">
          <h2>{title}</h2>
          {run?.daily && <p className="muted">{run.daily.name}</p>}
          {levelInfo && <p className="level-story">{levelInfo.story}</p>}
          {(mode === 'story' || mode === 'versus') && (
            <ul className="obj-list rules-mini">
              <li>
                <Icon name="flag" size={14} /> {mode === 'story' ? `Reach the finish line: ${course} pipes` : `Score more points than CIRRUS over ${course} pipes`}
              </li>
              <li>
                <Icon name="heart" size={14} /> {activeCfg?.lives ?? 3} lives · a crash costs one, you respawn shielded
              </li>
              <li>
                <Icon name="robot" size={14} /> CIRRUS, the robot bird tagged AI, races the same course
              </li>
              {levelInfo && (
                <li>
                  <Icon name="info" size={14} /> {levelInfo.twist}
                </li>
              )}
            </ul>
          )}
          {run?.explanation && run.explanation.length > 0 && (
            <div className="ai-note">
              <Icon name="brain" size={16} />
              <ul>
                {run.explanation.slice(0, 2).map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}
          {run?.daily && (
            <ul className="obj-list">
              {run.daily.objectives.map((o) => (
                <li key={o.label}>
                  <Icon name="star" size={14} /> {o.label}
                </li>
              ))}
            </ul>
          )}
          <p className="tap-hint">
            <span className="tap-dot" /> Tap, click or press Space to flap
          </p>
        </div>
      )}

      {(phase === 'paused' || phase === 'countdown') && (
        <div className="overlay" data-no-flap>
          {phase === 'countdown' ? (
            <div className="countdown" aria-live="assertive">
              {count}
            </div>
          ) : (
            <div className="panel">
              <h2>Paused</h2>
              <p className="muted">Score {score}</p>
              <div className="col gap">
                <Button variant="primary" icon="play" onClick={resume} autoFocus>
                  Resume
                </Button>
                <Button icon="refresh" onClick={() => { quitRun(); setTimeout(retry, 50); }}>
                  Restart
                </Button>
                <Button variant="ghost" icon="logout" onClick={quitRun}>
                  End run
                </Button>
              </div>
              <QuickAudio />
            </div>
          )}
        </div>
      )}

      {phase === 'submitting' && (
        <div className="play-center submit-note">
          <Spinner small /> Verifying run…
        </div>
      )}

      {phase === 'results' && result && (
        <Results
          r={result}
          reduced={reduced}
          onRetry={retry}
          onModes={() => nav('/modes')}
          onHome={() => nav('/')}
          title={title}
          onNextLevel={goNextLevel}
          onLevels={() => nav('/levels')}
          onDisableCoach={() => void updateSettings({ aiCoach: false }).then(() => notify({ kind: 'info', title: 'AI coach tips turned off', body: 'Turn them back on in Settings.' }))}
          aiExplanation={mode === 'adaptive' ? bundle?.ai?.explanation ?? null : null}
          objectives={run?.daily?.objectives.map((o) => o.label) ?? null}
        />
      )}

      {phase === 'queued' && (
        <div className="overlay" data-no-flap>
          <div className="panel">
            <Icon name="wifiOff" size={36} />
            <h2>Score {score}</h2>
            <p>You're offline. This run is saved on this device and will be verified and rewarded as soon as you reconnect (within 2 hours).</p>
            <div className="col gap">
              <Button variant="primary" icon="refresh" onClick={retry}>
                Play again
              </Button>
              <Button variant="ghost" icon="home" onClick={() => nav('/')}>
                Home
              </Button>
            </div>
          </div>
        </div>
      )}

      {phase === 'submit-error' && (
        <div className="overlay" data-no-flap>
          <div className="panel">
            <Icon name="info" size={36} />
            <h2>Run not saved</h2>
            <p className="muted">{error}</p>
            <div className="col gap">
              <Button variant="primary" icon="refresh" onClick={retry}>
                Play again
              </Button>
              <Button variant="ghost" icon="home" onClick={() => nav('/')}>
                Home
              </Button>
            </div>
          </div>
        </div>
      )}

      {phase === 'practice-results' && localEnd && (
        <div className="overlay" data-no-flap>
          <div className="panel results">
            <span className="eyebrow">Practice run · not saved</span>
            <div className="big-score">{localEnd.summary.score}</div>
            <p className="muted">
              {formatDuration(localEnd.summary.durationMs)} · {localEnd.summary.flaps} flaps
            </p>
            <div className="col gap">
              <Button variant="primary" icon="refresh" onClick={retry} autoFocus>
                Practice again
              </Button>
              <Button icon="play" onClick={() => { setPractice(false); }}>
                Try a saved run
              </Button>
              <Button variant="ghost" icon="home" onClick={() => nav('/')}>
                Home
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function QuickAudio() {
  const { bundle, updateSettings } = useApp();
  const s = bundle?.profile.settings;
  if (!s) return null;
  return (
    <div className="quick-audio">
      <button className={`chip ${s.musicVolume > 0 ? 'on' : ''}`} onClick={() => void updateSettings({ musicVolume: s.musicVolume > 0 ? 0 : 0.5 })}>
        <Icon name="note" size={16} /> Music {s.musicVolume > 0 ? 'on' : 'off'}
      </button>
      <button className={`chip ${s.sfxVolume > 0 ? 'on' : ''}`} onClick={() => void updateSettings({ sfxVolume: s.sfxVolume > 0 ? 0 : 0.8 })}>
        <Icon name="volume" size={16} /> Sounds {s.sfxVolume > 0 ? 'on' : 'off'}
      </button>
    </div>
  );
}

function Results({
  r,
  reduced,
  onRetry,
  onModes,
  onHome,
  onDisableCoach,
  aiExplanation,
  objectives,
  title: runTitle,
  onNextLevel,
  onLevels,
}: {
  title: string;
  onNextLevel: (level: number) => void;
  onLevels: () => void;
  r: SubmitResponse;
  reduced: boolean;
  onRetry: () => void;
  onModes: () => void;
  onHome: () => void;
  onDisableCoach: () => void;
  aiExplanation: string[] | null;
  objectives: string[] | null;
}) {
  const nav = useNavigate();
  const shownScore = useCountUp(r.score, true, reduced, 700);
  const shownCoins = useCountUp(r.rewards.coins, true, reduced, 1100);
  const shownXp = useCountUp(r.rewards.xp, true, reduced, 1100);
  const o = r.outcome ?? null;
  const title = r.completed ? 'Course complete!' : r.newBest ? 'New best!' : r.endReason === 'quit' ? 'Run ended' : 'Game over';
  const completedMissions = r.missions.filter((m) => m.completed);
  const story = r.mode === 'story' && !!r.storyLevel;
  const next = story && r.status === 'valid' && o?.cleared && r.storyLevel! < LEVEL_COUNT ? r.storyLevel! + 1 : null;
  return (
    <div className="overlay results-overlay" data-no-flap>
      <div className="panel results" role="dialog" aria-label="Run results">
        {o ? <DuelBanner o={o} story={story} final={story && r.storyLevel === LEVEL_COUNT} /> : <span className={`eyebrow ${r.newBest ? 'gold' : ''}`}>{title}</span>}
        <div className={`big-score ${r.newBest ? 'pop' : ''}`}>{o ? o.points : shownScore}</div>
        <p className="muted small">
          {o ? <>points · {r.score} pipes · </> : null}
          {o ? runTitle : MODE_INFO[r.mode]?.name} · {o ? '' : <>best {Math.max(r.previousBest, r.score)} · </>}
          {formatDuration(r.durationMs)}
          {r.coinValue > 0 && <> · {r.coinValue} picked up</>}
        </p>
        {o && <DuelTable o={o} />}
        {story && o && o.stars !== null && (
          <div className="stars" aria-label={`${o.stars} of 3 stars`}>
            {[
              [o.cleared, 'Finish'],
              [o.cleared && o.beatRival, 'Beat CIRRUS'],
              [o.flawless, 'No lives lost'],
            ].map(([ok, label], i) => (
              <div key={i} className={`star-slot ${ok ? 'on' : ''}`} style={{ animationDelay: `${i * 180}ms` }}>
                <Icon name="star" size={30} />
                <span>{label as string}</span>
              </div>
            ))}
          </div>
        )}
        {r.nextLevelUnlocked && (
          <div className="levelup">
            <Icon name="lock" size={20} /> Level {r.nextLevelUnlocked} unlocked!
          </div>
        )}
        {r.stars !== null && r.starObjectives && (
          <div className="stars" aria-label={`${r.stars} of 3 stars`}>
            {r.starObjectives.map((ok, i) => (
              <div key={i} className={`star-slot ${ok ? 'on' : ''}`} style={{ animationDelay: `${i * 180}ms` }}>
                <Icon name="star" size={30} />
                <span>{objectives?.[i]}</span>
              </div>
            ))}
          </div>
        )}
        {r.status === 'suspicious' ? (
          <div className="notice notice-info">
            <Icon name="shield" size={18} /> {r.reviewMessage}
          </div>
        ) : (
          <div className="reward-row">
            <div className="reward-box">
              <CoinAmount value={shownCoins} />
              <small>coins</small>
            </div>
            <div className="reward-box xp">
              <strong>+{shownXp}</strong>
              <small>XP</small>
            </div>
          </div>
        )}
        {r.rewards.granted.length > 0 && (
          <details className="grant-details">
            <summary>Reward breakdown</summary>
          <ul className="grant-list">
            {r.rewards.granted.map((g, i) => (
              <li key={i}>
                <span>{g.label}</span>
                <span>
                  {g.coins > 0 && <>+{g.coins}c </>}
                  {g.xp > 0 && <>+{g.xp}xp</>}
                </span>
              </li>
            ))}
          </ul>
          </details>
        )}
        {r.rewards.notes.map((n) => (
          <p key={n} className="muted small">
            {n}
          </p>
        ))}
        {r.level.after > r.level.before && (
          <div className="levelup">
            <Icon name="up" size={22} /> Level up! You reached level {r.level.after}
          </div>
        )}
        {r.achievements.map((a) => (
          <div key={a.id} className="unlock-line">
            <Icon name="medal" size={18} /> Achievement: <strong>{a.name}</strong>
          </div>
        ))}
        {r.unlocks.map((u) => (
          <button key={u.kind + u.id} className="unlock-line link-like" onClick={() => nav('/collection')}>
            <Icon name="sparkle" size={18} /> New {u.kind}: <strong>{u.name}</strong> - equip it
          </button>
        ))}
        {completedMissions.length > 0 && (
          <button className="unlock-line link-like" onClick={() => nav('/missions')}>
            <Icon name="target" size={18} /> {completedMissions.length} mission{completedMissions.length > 1 ? 's' : ''} complete - claim rewards
          </button>
        )}
        {r.streak?.bonus && (
          <div className="unlock-line">
            <Icon name="flame" size={18} /> Day {r.streak.current} streak!
          </div>
        )}
        {r.coachTip && (
          <div className="coach">
            <div className="coach-head">
              <Icon name="brain" size={18} /> <strong>Coach</strong>
            </div>
            <p>{r.coachTip.tip}</p>
            <div className="coach-foot">
              <span className="muted small">Based on your measured run data</span>
              <button className="link small" onClick={onDisableCoach}>
                Turn off tips
              </button>
            </div>
          </div>
        )}
        {aiExplanation && aiExplanation.length > 0 && (
          <div className="ai-note">
            <Icon name="brain" size={16} />
            <div>
              <strong>Next Evolve run</strong>
              <ul>
                {aiExplanation.slice(0, 3).map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <div className="col gap results-actions">
          {next ? (
            <>
              <Button variant="primary" size="lg" icon="next" onClick={() => onNextLevel(next)} autoFocus>
                Next level
              </Button>
              <Button icon="refresh" onClick={onRetry}>
                Replay level {r.storyLevel} (beat your best)
              </Button>
            </>
          ) : (
            <Button variant="primary" size="lg" icon="refresh" onClick={onRetry} autoFocus>
              {story ? (o?.cleared ? 'Replay level' : 'Try again') : r.mode === 'versus' ? 'Rematch' : 'Play again'}
            </Button>
          )}
          <div className="row gap">
            {story ? (
              <Button icon="flag" onClick={onLevels}>
                Levels
              </Button>
            ) : (
              <Button icon="play" onClick={onModes}>
                Modes
              </Button>
            )}
            <Button variant="ghost" icon="home" onClick={onHome}>
              Home
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatClock(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function DuelBanner({ o, story, final }: { o: DuelOutcome; story: boolean; final: boolean }) {
  let text: string;
  let tone: 'win' | 'lose' | 'draw';
  if (story) {
    tone = o.cleared ? 'win' : 'lose';
    text = o.cleared ? (final ? 'SKY CROWN WON!' : 'LEVEL COMPLETE!') : 'GAME OVER';
  } else {
    tone = o.result;
    text = o.result === 'win' ? 'YOU WIN!' : o.result === 'draw' ? 'DRAW!' : `${o.rival.name} WINS`;
  }
  const sub = story
    ? o.cleared
      ? o.beatRival
        ? `You crossed the finish line and beat ${o.rival.name}.`
        : `You crossed the finish line, but ${o.rival.name} scored more points.`
      : 'You ran out of lives before the finish line.'
    : o.result === 'win'
      ? `You out-scored ${o.rival.name}, the AI rival.`
      : o.result === 'draw'
        ? 'Dead level on points.'
        : `${o.rival.name} scored more points this time.`;
  return (
    <div className={`duel-banner ${tone}`} role="status">
      <strong>{text}</strong>
      <span>{sub}</span>
    </div>
  );
}

function DuelTable({ o }: { o: DuelOutcome }) {
  const rows: Array<[string, number, number]> = [
    ['Pipes (10 each)', o.breakdown.pipes, o.rival.breakdown.pipes],
    ['Coins (5 each)', o.breakdown.coins, o.rival.breakdown.coins],
    ['Lives left at finish (25 each)', o.breakdown.lives, o.rival.breakdown.lives],
  ];
  return (
    <table className="duel-table">
      <thead>
        <tr>
          <th />
          <th>You</th>
          <th>
            <Icon name="robot" size={14} /> {o.rival.name}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, a, b]) => (
          <tr key={label}>
            <td>{label}</td>
            <td>{a}</td>
            <td>{b}</td>
          </tr>
        ))}
        <tr className="total">
          <td>Total points</td>
          <td className={o.points >= o.rival.points ? 'lead' : ''}>{o.points}</td>
          <td className={o.rival.points > o.points ? 'lead' : ''}>{o.rival.points}</td>
        </tr>
      </tbody>
      <caption>
        {o.livesLost} {o.livesLost === 1 ? 'life' : 'lives'} lost · {o.rival.name} lost {o.rival.livesLost} · AI strength {Math.round(o.rival.skill * 100)}%
      </caption>
    </table>
  );
}
