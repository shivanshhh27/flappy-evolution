import { useCallback, useEffect, useState } from 'react';
import { OVERRIDE_LIMITS, MODE_INFO, type ModeId } from '@flappy/core';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../lib/store';
import { Button, Empty, ErrorState, Loading, Modal, NeedsPlayer, Pill, Screen, Tabs, formatDuration } from '../ui/kit';

type Tab = 'overview' | 'review' | 'missions' | 'cosmetics' | 'modes' | 'audit';
type Row = Record<string, unknown>;

export function Admin() {
  return (
    <Screen title="Admin" icon="shield" wide>
      <NeedsPlayer>
        <AdminGate />
      </NeedsPlayer>
    </Screen>
  );
}

function AdminGate() {
  const { bundle } = useApp();
  const [tab, setTab] = useState<Tab>('overview');
  if (!bundle?.isAdmin)
    return (
      <Empty icon="shield" title="Admins only">
        This area is restricted. Access is granted by an existing admin or with the SQL in the setup guide.
      </Empty>
    );
  return (
    <>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'review', label: 'Score review' },
          { id: 'missions', label: 'Missions' },
          { id: 'cosmetics', label: 'Rewards & skins' },
          { id: 'modes', label: 'Game config' },
          { id: 'audit', label: 'Audit log' },
        ]}
      />
      {tab === 'overview' && <Overview />}
      {tab === 'review' && <Review />}
      {tab === 'missions' && <MissionAdmin />}
      {tab === 'cosmetics' && <CosmeticAdmin />}
      {tab === 'modes' && <ModeAdmin />}
      {tab === 'audit' && <Audit />}
    </>
  );
}

function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await api.get<T>(path));
      setErr(null);
    } catch (e) {
      setErr(errorMessage(e));
    }
  }, [path]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, err, load };
}

function Overview() {
  const { data, err, load } = useLoad<Record<string, number>>('/api/admin/overview');
  if (err) return <ErrorState message={err} onRetry={() => void load()} />;
  if (!data) return <Loading />;
  const labels: Record<string, string> = {
    players: 'Players',
    registered: 'Registered accounts',
    runs_today: 'Runs today (UTC)',
    runs_total: 'Runs total',
    suspicious_pending: 'Scores awaiting review',
    coins_granted_today: 'Coins granted today',
  };
  return (
    <div className="stat-tiles">
      {Object.entries(labels).map(([k, l]) => (
        <div key={k} className={`stat-tile ${k === 'suspicious_pending' && data[k]! > 0 ? 'warn' : ''}`}>
          <span>{l}</span>
          <strong>{(data[k] ?? 0).toLocaleString()}</strong>
        </div>
      ))}
    </div>
  );
}

function Review() {
  const { notify } = useApp();
  const [status, setStatus] = useState<'suspicious' | 'valid' | 'rejected'>('suspicious');
  const { data, err, load } = useLoad<Row[]>(`/api/admin/results?status=${status}&limit=100`);
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (id: string, action: 'approve' | 'reject') => {
    const note = action === 'reject' ? window.prompt('Reason for rejecting (optional)') ?? undefined : undefined;
    setBusy(id);
    try {
      await api.post(`/api/admin/results/${id}/review`, { action, note });
      notify({ kind: 'success', title: action === 'approve' ? 'Run approved - rewards applied' : 'Run rejected' });
      await load();
    } catch (e) {
      notify({ kind: 'error', title: 'Review failed', body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="card">
      <div className="row gap wrap">
        {(['suspicious', 'valid', 'rejected'] as const).map((s) => (
          <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {s}
          </button>
        ))}
      </div>
      {err ? (
        <ErrorState message={err} onRetry={() => void load()} />
      ) : !data ? (
        <Loading />
      ) : data.length === 0 ? (
        <Empty icon="check" title="Nothing here" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Mode</th>
                <th className="num">Score</th>
                <th className="num">Run time</th>
                <th className="num">Wall time</th>
                <th>Flags</th>
                <th>When</th>
                {status === 'suspicious' && <th />}
              </tr>
            </thead>
            <tbody>
              {data.map((r) => {
                const wall = r.completed_at && r.started_at ? new Date(r.completed_at as string).getTime() - new Date(r.started_at as string).getTime() : null;
                return (
                  <tr key={r.id as string}>
                    <td>{r.display_name as string}</td>
                    <td>{MODE_INFO[r.mode as ModeId]?.name ?? (r.mode as string)}</td>
                    <td className="num">
                      <strong>{r.score as number}</strong>
                    </td>
                    <td className="num">{formatDuration(r.duration_ms as number)}</td>
                    <td className="num">{wall === null ? '-' : formatDuration(wall)}</td>
                    <td>
                      {((r.flags as string[]) ?? []).map((f) => (
                        <Pill key={f} tone="rose">
                          {f}
                        </Pill>
                      ))}
                      {r.review_note ? <div className="muted small">{r.review_note as string}</div> : null}
                    </td>
                    <td className="small">{new Date(r.created_at as string).toLocaleString()}</td>
                    {status === 'suspicious' && (
                      <td className="row gap-sm">
                        <Button size="sm" variant="primary" busy={busy === r.id} onClick={() => void act(r.id as string, 'approve')}>
                          Approve
                        </Button>
                        <Button size="sm" variant="danger" disabled={busy === r.id} onClick={() => void act(r.id as string, 'reject')}>
                          Reject
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EditModal({ title, row, fields, onClose, onSave }: { title: string; row: Row; fields: Array<{ k: string; label: string; type: 'text' | 'number' | 'bool' | 'nullable' }>; onClose: () => void; onSave: (patch: Row) => Promise<void> }) {
  const [draft, setDraft] = useState<Row>({ ...row });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={title}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          const patch: Row = {};
          for (const f of fields) {
            const v = draft[f.k];
            if (v === row[f.k]) continue;
            patch[f.k] = f.type === 'number' ? Number(v) : f.type === 'nullable' ? (v === '' ? null : v) : v;
          }
          try {
            await onSave(patch);
            onClose();
          } catch (e2) {
            setErr(errorMessage(e2));
          } finally {
            setBusy(false);
          }
        }}
      >
        {fields.map((f) =>
          f.type === 'bool' ? (
            <label key={f.k} className="setting">
              <strong>{f.label}</strong>
              <input type="checkbox" className="switch" checked={!!draft[f.k]} onChange={(e) => setDraft({ ...draft, [f.k]: e.target.checked })} />
            </label>
          ) : (
            <label key={f.k}>
              {f.label}
              <input
                type={f.type === 'number' ? 'number' : 'text'}
                step="any"
                value={(draft[f.k] as string | number | null) ?? ''}
                onChange={(e) => setDraft({ ...draft, [f.k]: e.target.value })}
              />
            </label>
          ),
        )}
        {err && (
          <p className="form-error" role="alert">
            {err}
          </p>
        )}
        <div className="row gap end">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" busy={busy}>
            Save (audited)
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function MissionAdmin() {
  const { notify } = useApp();
  const { data, err, load } = useLoad<Row[]>('/api/admin/missions');
  const [edit, setEdit] = useState<Row | null>(null);
  if (err) return <ErrorState message={err} onRetry={() => void load()} />;
  if (!data) return <Loading />;
  return (
    <section className="card">
      <p className="muted small">Templates are validated server-side (ranges, rewards, active). Changes apply to newly assigned missions; existing ones keep their target.</p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Template</th>
              <th>Period</th>
              <th className="num">Target range</th>
              <th className="num">Reward</th>
              <th className="num">Weight</th>
              <th>Active</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.map((m) => (
              <tr key={m.id as string}>
                <td>
                  <strong>{m.title as string}</strong>
                  <div className="muted small">{m.id as string}</div>
                </td>
                <td>{m.period as string}</td>
                <td className="num">
                  {m.min_target as number}-{m.max_target as number}
                </td>
                <td className="num small">
                  {m.base_coins as number}c + {m.coins_per_unit as number}/u · {m.base_xp as number}xp + {m.xp_per_unit as number}/u
                </td>
                <td className="num">{m.weight as number}</td>
                <td>{m.active ? <Pill tone="mint">on</Pill> : <Pill>off</Pill>}</td>
                <td>
                  <Button size="sm" onClick={() => setEdit(m)}>
                    Edit
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <EditModal
          title={`Mission ${edit.id as string}`}
          row={edit}
          fields={[
            { k: 'title', label: 'Title ({n} = target)', type: 'text' },
            { k: 'min_target', label: 'Min target', type: 'number' },
            { k: 'max_target', label: 'Max target', type: 'number' },
            { k: 'base_coins', label: 'Base coins', type: 'number' },
            { k: 'coins_per_unit', label: 'Coins per unit', type: 'number' },
            { k: 'base_xp', label: 'Base XP', type: 'number' },
            { k: 'xp_per_unit', label: 'XP per unit', type: 'number' },
            { k: 'weight', label: 'Selection weight', type: 'number' },
            { k: 'active', label: 'Active', type: 'bool' },
          ]}
          onClose={() => setEdit(null)}
          onSave={async (patch) => {
            await api.put(`/api/admin/missions/${edit.id as string}`, patch);
            notify({ kind: 'success', title: 'Mission template saved' });
            await load();
          }}
        />
      )}
    </section>
  );
}

function CosmeticAdmin() {
  const { notify, reloadConfig } = useApp();
  const { data, err, load } = useLoad<{ birds: Row[]; themes: Row[]; trails: Row[] }>('/api/admin/cosmetics');
  const [edit, setEdit] = useState<{ kind: string; row: Row } | null>(null);
  if (err) return <ErrorState message={err} onRetry={() => void load()} />;
  if (!data) return <Loading />;
  const groups: Array<[string, Row[]]> = [
    ['bird', data.birds],
    ['theme', data.themes],
    ['trail', data.trails],
  ];
  return (
    <div className="stack">
      {groups.map(([kind, rows]) => (
        <section className="card" key={kind}>
          <h2>{kind === 'bird' ? 'Bird skins' : kind === 'theme' ? 'Themes' : 'Trails'}</h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th className="num">Level</th>
                  <th className="num">Price</th>
                  <th>Achievement</th>
                  <th>Active</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id as string}>
                    <td>
                      <strong>{r.name as string}</strong>
                      <div className="muted small">{r.id as string}</div>
                    </td>
                    <td className="num">{r.required_level as number}</td>
                    <td className="num">{r.price as number}</td>
                    <td className="small">{(r.required_achievement as string) ?? '-'}</td>
                    <td>{r.active ? <Pill tone="mint">on</Pill> : <Pill>off</Pill>}</td>
                    <td>
                      <Button size="sm" onClick={() => setEdit({ kind, row: r })}>
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {edit && (
        <EditModal
          title={`Edit ${edit.row.name as string}`}
          row={edit.row}
          fields={[
            { k: 'name', label: 'Name', type: 'text' },
            { k: 'description', label: 'Description', type: 'text' },
            { k: 'required_level', label: 'Required level', type: 'number' },
            { k: 'price', label: 'Price (coins)', type: 'number' },
            { k: 'required_achievement', label: 'Required achievement id (blank = none)', type: 'nullable' },
            { k: 'active', label: 'Active', type: 'bool' },
          ]}
          onClose={() => setEdit(null)}
          onSave={async (patch) => {
            await api.put(`/api/admin/cosmetics/${edit.kind}/${edit.row.id as string}`, patch);
            notify({ kind: 'success', title: 'Item saved' });
            await Promise.all([load(), reloadConfig()]);
          }}
        />
      )}
    </div>
  );
}

const OVERRIDE_FIELDS: Array<{ k: string; label: string; min: number; max: number; step: number }> = [
  { k: 'pipeSpeed', label: 'Pipe speed', min: 2.4, max: 3.6, step: 0.05 },
  { k: 'gapSize', label: 'Gap size', min: 150, max: 210, step: 1 },
  { k: 'pipeSpacing', label: 'Pipe spacing', min: 240, max: 320, step: 1 },
  { k: 'maxGapDelta', label: 'Max height change', min: 100, max: 260, step: 1 },
  ...(Object.entries(OVERRIDE_LIMITS) as Array<[string, { min: number; max: number }]>).map(([k, l]) => ({
    k,
    label: k.replace(/([A-Z])/g, ' $1').toLowerCase(),
    min: l.min,
    max: l.max,
    step: l.max <= 1 ? 0.005 : 1,
  })),
];

function ModeAdmin() {
  const { notify, reloadConfig } = useApp();
  const { data, err, load } = useLoad<Array<Row & { overrides: Record<string, unknown>; effective: Record<string, unknown> }>>('/api/admin/config');
  const [edit, setEdit] = useState<(Row & { overrides: Record<string, unknown> }) | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  if (err) return <ErrorState message={err} onRetry={() => void load()} />;
  if (!data) return <Loading />;
  const open = (r: Row & { overrides: Record<string, unknown> }) => {
    setEdit(r);
    setEnabled(r.enabled !== false);
    setSaveErr(null);
    setDraft(Object.fromEntries(Object.entries(r.overrides ?? {}).map(([k, v]) => [k, String(v)])));
  };
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setSaveErr(null);
    const overrides: Record<string, number | boolean> = {};
    for (const [k, v] of Object.entries(draft)) {
      if (v === '') continue;
      if (k === 'ceilingKills') overrides[k] = v === 'true';
      else overrides[k] = Number(v);
    }
    try {
      await api.put(`/api/admin/config/${edit.mode as string}`, { overrides, enabled });
      notify({ kind: 'success', title: 'Mode config saved', body: 'Validated by the fairness solver.' });
      setEdit(null);
      await Promise.all([load(), reloadConfig()]);
    } catch (e) {
      setSaveErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card">
      <p className="muted small">Overrides are clamped to safe limits and every change is proven beatable by the server's path solver before it is accepted. New runs use the new config; ranked runs already in progress are unaffected.</p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Mode</th>
              <th>Enabled</th>
              <th>Overrides</th>
              <th>Effective speed / gap / spacing</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.mode as string}>
                <td>
                  <strong>{MODE_INFO[r.mode as ModeId]?.name ?? (r.mode as string)}</strong>
                </td>
                <td>{r.enabled !== false ? <Pill tone="mint">on</Pill> : <Pill tone="rose">off</Pill>}</td>
                <td className="small mono">{Object.keys(r.overrides ?? {}).length ? JSON.stringify(r.overrides) : '-'}</td>
                <td className="small">
                  {String(r.effective.pipeSpeed)} / {String(r.effective.gapSize)} / {String(r.effective.pipeSpacing)}
                </td>
                <td>
                  <Button size="sm" onClick={() => open(r)}>
                    Edit
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Configure ${edit ? MODE_INFO[edit.mode as ModeId]?.name : ''}`}>
        <div className="form">
          <label className="setting">
            <strong>Mode enabled</strong>
            <input type="checkbox" className="switch" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          </label>
          {OVERRIDE_FIELDS.map((f) => (
            <label key={f.k}>
              {f.label}{' '}
              <span className="muted small">
                ({f.min}-{f.max}, blank = default)
              </span>
              <input type="number" min={f.min} max={f.max} step={f.step} value={draft[f.k] ?? ''} onChange={(e) => setDraft({ ...draft, [f.k]: e.target.value })} />
            </label>
          ))}
          <label>
            Ceiling kills
            <select value={draft.ceilingKills ?? ''} onChange={(e) => setDraft({ ...draft, ceilingKills: e.target.value })}>
              <option value="">default</option>
              <option value="true">yes</option>
              <option value="false">no</option>
            </select>
          </label>
          {saveErr && (
            <p className="form-error" role="alert">
              {saveErr}
            </p>
          )}
          <div className="row gap end">
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button variant="primary" busy={busy} onClick={() => void save()}>
              Validate & save
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

function Audit() {
  const { data, err, load } = useLoad<Row[]>('/api/admin/audit');
  if (err) return <ErrorState message={err} onRetry={() => void load()} />;
  if (!data) return <Loading />;
  if (!data.length) return <Empty icon="clock" title="No admin actions yet" />;
  return (
    <section className="card">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Admin</th>
              <th>Action</th>
              <th>Target</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {data.map((a) => (
              <tr key={a.id as string}>
                <td className="small">{new Date(a.created_at as string).toLocaleString()}</td>
                <td>{(a.admin_name as string) ?? 'deleted'}</td>
                <td>
                  <Pill tone="violet">{a.action as string}</Pill>
                </td>
                <td className="small">
                  {a.target_type as string}:{a.target_id as string}
                </td>
                <td className="small mono diff-cell">{diff(a.before as Row | null, a.after as Row | null)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function diff(before: Row | null, after: Row | null): string {
  if (!before || !after) return JSON.stringify(after ?? before ?? {}).slice(0, 160);
  const out: string[] = [];
  for (const k of Object.keys(after)) {
    if (k === 'updated_at') continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) out.push(`${k}: ${JSON.stringify(before[k])} → ${JSON.stringify(after[k])}`);
  }
  return out.join('; ') || 'no field changes';
}
