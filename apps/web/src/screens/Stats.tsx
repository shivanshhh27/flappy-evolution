import { useEffect, useState } from 'react';
import { DIFFICULTY_LIMITS, MODE_INFO, type ModeId } from '@flappy/core';
import { api, errorMessage } from '../lib/api';
import type { Dashboard } from '../lib/types';
import { ErrorState, Loading, NeedsPlayer, Pill, Progress, Screen, formatDuration, Empty } from '../ui/kit';
import { Icon } from '../ui/Icon';

export function Stats() {
  return (
    <Screen title="Stats & AI Brain" icon="chart" wide>
      <NeedsPlayer>
        <StatsBody />
      </NeedsPlayer>
    </Screen>
  );
}

const DEATH_LABEL: Record<string, string> = { pipe_top: 'Top pipe', pipe_bottom: 'Bottom pipe', ground: 'Ground', ceiling: 'Ceiling', quit: 'Quit', finish: 'Finished', timeout: 'Time limit' };

function StatsBody() {
  const [d, setD] = useState<Dashboard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () =>
    api
      .get<Dashboard>('/api/stats')
      .then((x) => {
        setD(x);
        setErr(null);
      })
      .catch((e) => setErr(errorMessage(e)));
  useEffect(() => {
    void load();
  }, []);
  if (err) return <ErrorState message={err} onRetry={() => void load()} />;
  if (!d) return <Loading label="Crunching your numbers…" />;
  const s = d.stats;
  const a = d.ai;
  const deathTotal = Object.entries(d.deaths).filter(([k]) => k !== 'finish').reduce((x, [, v]) => x + v, 0);
  const tiles = [
    { label: 'Runs', value: s.gamesTotal.toLocaleString() },
    { label: 'Best score', value: s.bestScore },
    { label: 'Average', value: s.averageScore },
    { label: 'Pipes crossed', value: s.pipesTotal.toLocaleString() },
    { label: 'Longest flight', value: formatDuration(s.longestRunMs) },
    { label: 'Time flown', value: formatDuration(s.totalDurationMs) },
    { label: 'Coins earned', value: s.coinsEarnedTotal.toLocaleString() },
    { label: 'Streak', value: `${d.streak.current} (best ${d.streak.best})` },
  ];
  return (
    <div className="stack">
      <div className="stat-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="stat-tile">
            <span>{t.label}</span>
            <strong>{t.value}</strong>
          </div>
        ))}
      </div>

      <section className="card brain">
        <div className="row between wrap">
          <h2>
            <Icon name="brain" /> AI Game Brain
          </h2>
          <Pill tone="violet">
            {a.tier} · skill {Math.round(a.skill * 100)}
          </Pill>
        </div>
        {a.analysis.attempts === 0 ? (
          <Empty icon="brain" title="Play a few runs and your brain profile will appear here." />
        ) : (
          <>
            <div className="brain-grid">
              <Metric label="Recent average" value={a.analysis.recentAverage} />
              <Metric label="Improvement" value={`${a.analysis.improvement >= 0 ? '+' : ''}${a.analysis.improvement}`} />
              <Metric label="Pipe accuracy" value={`${Math.round(a.analysis.pipeAccuracy * 100)}%`} />
              <Metric label="Avg survival" value={formatDuration(a.analysis.averageSurvivalMs)} />
              <Metric label="Entry bias" value={a.analysis.entryBias > 0 ? `${a.analysis.entryBias}px low` : a.analysis.entryBias < 0 ? `${-a.analysis.entryBias}px high` : 'centred'} />
              <Metric label="Retry gap" value={a.analysis.retryGapMinutes === null ? '-' : `${a.analysis.retryGapMinutes} min`} />
            </div>
            {a.insights.length > 0 && (
              <ul className="insights">
                {a.insights.map((i) => (
                  <li key={i}>
                    <Icon name="sparkle" size={14} /> {i}
                  </li>
                ))}
              </ul>
            )}
            <h3>Evolve mode difficulty</h3>
            <p className="muted small">Adjusted from your measured runs, always within tested safe limits. Classic and ranked modes are never adjusted.</p>
            <div className="diff-bars">
              {(Object.keys(DIFFICULTY_LIMITS) as Array<keyof typeof DIFFICULTY_LIMITS>).map((k) => {
                const lim = DIFFICULTY_LIMITS[k];
                const v = a.difficulty[k];
                // higher = harder, except gap size and spacing where smaller is harder
                const harderWhenLower = k === 'gapSize' || k === 'pipeSpacing';
                const ratio = (v - lim.min) / (lim.max - lim.min);
                return (
                  <div key={k} className="diff-row">
                    <span>{{ pipeSpeed: 'Pipe speed', gapSize: 'Gap size', pipeSpacing: 'Pipe spacing', maxGapDelta: 'Height changes' }[k]}</span>
                    <Progress value={harderWhenLower ? 1 - ratio : ratio} max={1} tone="mint" label={k} />
                    <small>{Math.round(v * 100) / 100}</small>
                  </div>
                );
              })}
            </div>
            {a.explanation.length > 0 && (
              <ul className="insights">
                {a.explanation.map((e) => (
                  <li key={e}>
                    <Icon name="info" size={14} /> {e}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section className="card">
        <h2>Recent scores</h2>
        {d.recent.length === 0 ? <Empty title="No verified runs yet" /> : <Bars values={d.recent.map((r) => ({ v: r.score, label: `${MODE_INFO[r.mode as ModeId]?.name ?? r.mode}: ${r.score}` }))} />}
      </section>

      <section className="card">
        <h2>Last 30 days</h2>
        {d.perDay.length === 0 ? (
          <Empty title="No activity yet" />
        ) : (
          <>
            <Bars values={d.perDay.map((p) => ({ v: p.best, v2: p.avg, label: `${p.day}: best ${p.best}, avg ${p.avg}, ${p.runs} runs` }))} legend={['Best', 'Average']} />
          </>
        )}
      </section>

      <div className="two-col">
        <section className="card">
          <h2>By mode</h2>
          {d.byMode.length === 0 ? (
            <Empty title="No runs yet" />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Mode</th>
                  <th className="num">Runs</th>
                  <th className="num">Best</th>
                  <th className="num">Avg</th>
                </tr>
              </thead>
              <tbody>
                {d.byMode.map((m) => (
                  <tr key={m.mode}>
                    <td>{MODE_INFO[m.mode as ModeId]?.name ?? m.mode}</td>
                    <td className="num">{m.runs}</td>
                    <td className="num">{m.best}</td>
                    <td className="num">{m.avg}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="card">
          <h2>How runs end</h2>
          {deathTotal === 0 ? (
            <Empty title="Nothing to show yet" />
          ) : (
            <div className="death-list">
              {Object.entries(d.deaths)
                .sort((x, y) => y[1] - x[1])
                .map(([k, v]) => (
                  <div key={k} className="diff-row">
                    <span>{DEATH_LABEL[k] ?? k}</span>
                    <Progress value={v} max={Math.max(...Object.values(d.deaths))} tone="gold" label={k} />
                    <small>{v}</small>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Bars({ values, legend }: { values: Array<{ v: number; v2?: number; label: string }>; legend?: [string, string] }) {
  const max = Math.max(1, ...values.map((x) => Math.max(x.v, x.v2 ?? 0)));
  const w = 100 / values.length;
  return (
    <figure className="bars">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Score chart">
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1="0" x2="100" y1={40 - g * 38} y2={40 - g * 38} className="grid" />
        ))}
        {values.map((x, i) => (
          <g key={i}>
            <rect x={i * w + w * 0.15} width={w * 0.7} y={40 - (x.v / max) * 38} height={(x.v / max) * 38} rx={Math.min(1.2, w * 0.2)} className="bar">
              <title>{x.label}</title>
            </rect>
            {x.v2 !== undefined && <rect x={i * w + w * 0.3} width={w * 0.4} y={40 - (x.v2 / max) * 38} height={(x.v2 / max) * 38} className="bar2" />}
          </g>
        ))}
      </svg>
      <figcaption className="muted small row between">
        <span>max {max}</span>
        {legend && (
          <span>
            <i className="lg lg1" /> {legend[0]} <i className="lg lg2" /> {legend[1]}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
