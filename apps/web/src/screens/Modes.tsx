import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ModeId } from '@flappy/core';
import { useApp } from '../lib/store';
import { Button, Countdown, ErrorState, Loading, Pill, Screen } from '../ui/kit';
import { Icon, type IconName } from '../ui/Icon';

const MODE_ICON: Record<ModeId, IconName> = {
  classic: 'feather',
  adaptive: 'brain',
  hardcore: 'skull',
  coin_rush: 'coin',
  survival: 'flame',
  daily: 'calendar',
  story: 'flag',
  versus: 'robot',
};

const MODE_ORDER: ModeId[] = ['story', 'versus', 'adaptive', 'classic', 'daily', 'survival', 'coin_rush', 'hardcore'];

export function Modes() {
  const { config, configError, reloadConfig, bundle } = useApp();
  const nav = useNavigate();
  const [vsLevel, setVsLevel] = useState<'easy' | 'matched' | 'hard'>('matched');
  if (!config) return <Screen title="Choose a mode">{configError ? <ErrorState message={configError} onRetry={() => void reloadConfig()} /> : <Loading />}</Screen>;
  const best = bundle?.stats.bestByMode ?? {};
  return (
    <Screen title="Choose a mode" icon="play">
      <div className="mode-list">
        {[...config.modes].sort((a, b) => MODE_ORDER.indexOf(a.id) - MODE_ORDER.indexOf(b.id)).map((m) => (
          <article key={m.id} className={`mode-card mode-${m.id} ${m.enabled ? '' : 'disabled'}`}>
            <div className="mode-icon">
              <Icon name={MODE_ICON[m.id]} size={30} />
            </div>
            <div className="mode-body">
              <div className="row gap-sm wrap">
                <h2>{m.name}</h2>
                {m.ranked ? <Pill tone="gold">Ranked</Pill> : <Pill tone="violet">Unranked</Pill>}
                {(best[m.id] ?? 0) > 0 && <Pill>Best {best[m.id]}</Pill>}
              </div>
              <p className="mode-tag">{m.tagline}</p>
              <p className="muted small">{m.description}</p>
              {m.id === 'adaptive' && bundle?.ai?.explanation && bundle.ai.explanation.length > 0 && (
                <div className="ai-note">
                  <Icon name="brain" size={16} />
                  <div>
                    <strong>AI tuning for you ({bundle.ai.tier})</strong>
                    <ul>
                      {bundle.ai.explanation.slice(0, 3).map((e) => (
                        <li key={e}>{e}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              {m.id === 'versus' && (
                <div className="vs-picker" role="radiogroup" aria-label="CIRRUS difficulty">
                  {(['easy', 'matched', 'hard'] as const).map((d) => (
                    <button key={d} role="radio" aria-checked={vsLevel === d} className={`chip ${vsLevel === d ? 'on' : ''}`} onClick={() => setVsLevel(d)}>
                      {d === 'easy' ? 'Easier' : d === 'matched' ? 'Matched to me' : 'Harder'}
                    </button>
                  ))}
                </div>
              )}
              {m.id === 'daily' && (
                <div className="daily-objs">
                  <span className="eyebrow">
                    {config.daily.name} · new course in <Countdown to={config.resets.daily} /> (UTC)
                  </span>
                  <ul>
                    {config.daily.objectives.map((o) => (
                      <li key={o.label}>
                        <Icon name="star" size={14} /> {o.label}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <Button variant={m.id === 'daily' ? 'gold' : 'primary'} icon="play" disabled={!m.enabled} onClick={() => nav(m.id === 'story' ? '/levels' : m.id === 'versus' ? `/play/versus?rival=${vsLevel}` : `/play/${m.id}`)}>
              {m.enabled ? 'Fly' : 'Closed'}
            </Button>
          </article>
        ))}
      </div>
    </Screen>
  );
}
