import { useEffect, useState } from 'react';
import { MODE_INFO, RANKED_MODES, type ModeId } from '@flappy/core';
import { api, errorMessage } from '../lib/api';
import type { LeaderboardResponse } from '../lib/types';
import { useApp } from '../lib/store';
import { BirdPreview, Button, Countdown, Empty, ErrorState, Loading, Screen, Tabs } from '../ui/kit';
import { Icon } from '../ui/Icon';

type Board = 'global' | 'weekly' | 'daily';

export function Leaderboard() {
  const { config, user } = useApp();
  const [mode, setMode] = useState<ModeId>('classic');
  const [board, setBoard] = useState<Board>('global');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (board === 'daily' && mode !== 'daily') setBoard('global');
  }, [mode, board]);

  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    api
      .get<LeaderboardResponse>(`/api/leaderboard?board=${board}&mode=${mode}&page=${page}&pageSize=20`, { signal: ctl.signal })
      .then((d) => {
        setData(d);
        setErr(null);
      })
      .catch((e) => !ctl.signal.aborted && setErr(errorMessage(e)))
      .finally(() => !ctl.signal.aborted && setLoading(false));
    return () => ctl.abort();
  }, [board, mode, page, nonce, user?.id]);

  const boards: Array<{ id: Board; label: string }> = [
    { id: 'global', label: 'All time' },
    { id: 'weekly', label: 'This week' },
  ];
  if (mode === 'daily') boards.push({ id: 'daily', label: 'Today' });

  return (
    <Screen title="Leaderboards" icon="trophy">
      <div className="mode-chips" role="radiogroup" aria-label="Mode">
        {RANKED_MODES.map((m) => (
          <button key={m} role="radio" aria-checked={mode === m} className={`chip ${mode === m ? 'on' : ''}`} onClick={() => { setMode(m); setPage(1); }}>
            {MODE_INFO[m].name}
          </button>
        ))}
      </div>
      <Tabs value={board} onChange={(b) => { setBoard(b); setPage(1); }} tabs={boards} />
      {board !== 'global' && config && (
        <p className="muted small">
          <Icon name="clock" size={14} /> Resets in <Countdown to={board === 'weekly' ? config.resets.weekly : config.resets.daily} /> (UTC{board === 'weekly' ? ', Mondays' : ''})
        </p>
      )}
      {data?.me && (
        <div className="my-rank">
          <span>Your rank</span>
          <strong>#{data.me.rank}</strong>
          <span>Best {data.me.score}</span>
        </div>
      )}
      {err ? (
        <ErrorState message={err} onRetry={() => setNonce((n) => n + 1)} />
      ) : loading && !data ? (
        <Loading />
      ) : data && data.entries.length === 0 ? (
        <Empty icon="trophy" title="No scores yet">
          Be the first on this board - only verified runs are ranked.
        </Empty>
      ) : (
        data && (
          <>
            <ol className={`lb-list ${loading ? 'loading' : ''}`}>
              {data.entries.map((e) => (
                <li key={`${e.rank}-${e.displayName}`} className={`lb-row ${e.isMe ? 'me' : ''} ${e.rank <= 3 ? `top top-${e.rank}` : ''}`}>
                  <span className="lb-rank">{e.rank}</span>
                  <BirdPreview id={e.avatarId} size={36} />
                  <span className="lb-name">
                    {e.displayName}
                    {e.isMe && <em> (you)</em>}
                    <small>Lv {e.level}</small>
                  </span>
                  <span className="lb-score">{e.score}</span>
                </li>
              ))}
            </ol>
            <div className="row between pager">
              <Button size="sm" icon="back" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Prev
              </Button>
              <span className="muted small">
                Page {data.page} of {data.totalPages} · {data.total} players
              </span>
              <Button size="sm" disabled={page >= data.totalPages} onClick={() => setPage((p) => p + 1)}>
                Next <Icon name="next" size={16} />
              </Button>
            </div>
          </>
        )
      )}
      <p className="muted small center">Ties go to whoever reached the score first. Runs under review are not ranked. Evolve mode is unranked.</p>
    </Screen>
  );
}
