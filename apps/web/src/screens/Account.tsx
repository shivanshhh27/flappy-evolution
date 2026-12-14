import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { MODE_INFO, type ModeId } from '@flappy/core';
import { useApp } from '../lib/store';
import { auth } from '../lib/auth';
import { api, errorMessage } from '../lib/api';
import type { Bundle, HistoryResponse } from '../lib/types';
import { BirdPreview, Button, Empty, ErrorState, Loading, Modal, NeedsPlayer, Pill, Screen, Tabs, formatDuration } from '../ui/kit';
import { Icon } from '../ui/Icon';

export function Auth() {
  const { user, bundle, mergeGuest, notify, ensureSession } = useApp();
  const nav = useNavigate();
  const [tab, setTab] = useState<'signin' | 'signup'>(user?.isAnonymous && (bundle?.stats.gamesTotal ?? 0) > 0 ? 'signup' : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setNotice(null);
    if (password.length < 8) return setErr('Use at least 8 characters for your password.');
    setBusy(true);
    const guestId = user?.isAnonymous ? user.id : undefined;
    try {
      const res = tab === 'signup' ? await auth.signUp(email.trim(), password) : await auth.signIn(email.trim(), password);
      if (res.notice) {
        setNotice(res.notice);
        return;
      }
      if (res.mergeFrom && res.user.id !== guestId) await mergeGuest(res.mergeFrom, guestId);
      notify({ kind: 'success', title: tab === 'signup' ? 'Account created' : 'Signed in', body: 'Your progress is saved to the cloud.' });
      nav('/');
    } catch (e2) {
      setErr(errorMessage(e2));
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    setErr(null);
    try {
      await auth.signInWithGoogle();
    } catch (e2) {
      setErr(errorMessage(e2));
    }
  };

  const signedInFull = user && !user.isAnonymous;
  return (
    <Screen title={signedInFull ? 'Account' : 'Sign in'} icon="user">
      <div className="narrow">
        {signedInFull ? (
          <Empty icon="check" title={`Signed in as ${user.email ?? 'player'}`}>
            <Button variant="primary" onClick={() => nav('/profile')}>
              Open profile
            </Button>
          </Empty>
        ) : (
          <div className="card">
            {user?.isAnonymous && (
              <div className="notice notice-info">
                <Icon name="shield" size={18} />
                <span>
                  You're playing as a guest. <strong>Create an account</strong> to keep this progress, or <strong>sign in</strong> to an existing account - your guest
                  progress will be merged into it.
                </span>
              </div>
            )}
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'signin', label: 'Sign in' },
                { id: 'signup', label: 'Create account' },
              ]}
            />
            <form className="form" onSubmit={submit}>
              <label>
                Email
                <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              <label>
                Password
                <input
                  type="password"
                  autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              {err && (
                <p className="form-error" role="alert">
                  {err}
                </p>
              )}
              {notice && <p className="notice notice-info">{notice}</p>}
              <Button variant="primary" type="submit" busy={busy}>
                {tab === 'signup' ? 'Create account' : 'Sign in'}
              </Button>
            </form>
            {auth.googleAvailable ? (
              <>
                <div className="divider">or</div>
                <Button className="btn-google" onClick={() => void google()}>
                  <GoogleMark /> Continue with Google
                </Button>
              </>
            ) : (
              <p className="muted small center">
                Local sandbox mode: accounts are stored in the development database. Google sign-in becomes available once Supabase is configured.
              </p>
            )}
            {!user && (
              <>
                <div className="divider">or</div>
                <Button
                  variant="ghost"
                  icon="play"
                  onClick={() =>
                    ensureSession()
                      .then(() => nav('/modes'))
                      .catch((e2: Error) => setErr(e2.message))
                  }
                >
                  Play as guest
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </Screen>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.6 12.3c0-.8-.1-1.6-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z" />
      <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.8 14.2a6.6 6.6 0 0 1 0-4.3V7.1H2.1a11 11 0 0 0 0 9.9z" />
      <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z" />
    </svg>
  );
}

export function Profile() {
  return (
    <Screen title="Profile" icon="user">
      <NeedsPlayer>
        <ProfileBody />
      </NeedsPlayer>
    </Screen>
  );
}

function ProfileBody() {
  const { bundle, setBundle, user, notify, signOut } = useApp();
  const nav = useNavigate();
  const p = bundle!.profile;
  const [name, setName] = useState(p.displayName);
  const [saving, setSaving] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pw, setPw] = useState('');

  const save = async (patch: { displayName?: string; avatarId?: string }) => {
    setSaving(true);
    try {
      const b = await api.patch<Bundle>('/api/me', patch);
      setBundle(b);
      notify({ kind: 'success', title: 'Profile updated' });
    } catch (e) {
      notify({ kind: 'error', title: 'Could not update profile', body: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  const exportData = async () => {
    setBusy('export');
    try {
      const data = await api.get<unknown>('/api/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'flappy-evolution-data.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) {
      notify({ kind: 'error', title: 'Export failed', body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const deleteAccount = async () => {
    setBusy('delete');
    try {
      await api.del('/api/account', { confirm: 'DELETE' });
      await signOut();
      notify({ kind: 'info', title: 'Account deleted', body: 'All of your data has been removed.' });
      nav('/');
    } catch (e) {
      notify({ kind: 'error', title: 'Could not delete account', body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const ownedBirds = bundle!.inventory.filter((i) => i.kind === 'bird');
  return (
    <div className="stack">
      <section className="card profile-card">
        <button className="avatar-btn" onClick={() => setAvatarOpen(true)} aria-label="Change avatar">
          <BirdPreview id={p.avatarId} size={88} />
          <span className="avatar-edit">
            <Icon name="edit" size={14} />
          </span>
        </button>
        <form
          className="form grow"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ displayName: name.trim() });
          }}
        >
          <label>
            Display name
            <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} aria-describedby="name-help" />
          </label>
          <span id="name-help" className="muted small">
            3-20 letters, numbers, spaces, dots, dashes. Shown on leaderboards.
          </span>
          <Button variant="primary" type="submit" busy={saving} disabled={name.trim() === p.displayName}>
            Save name
          </Button>
        </form>
      </section>

      <section className="card">
        <h2>Account</h2>
        {user?.isAnonymous ? (
          <div className="notice notice-info">
            <Icon name="shield" size={18} />
            <span>Guest account - progress lives on this device only until you create an account.</span>
            <Button variant="primary" size="sm" onClick={() => nav('/auth')}>
              Save progress
            </Button>
          </div>
        ) : (
          <p>
            Signed in as <strong>{user?.email}</strong> {bundle!.isAdmin && <Pill tone="violet">{bundle!.adminRole}</Pill>}
          </p>
        )}
        {auth.mode === 'supabase' && user && !user.isAnonymous && (
          <form
            className="form row-form"
            onSubmit={(e) => {
              e.preventDefault();
              auth
                .setPassword(pw)
                .then(() => {
                  setPw('');
                  notify({ kind: 'success', title: 'Password updated' });
                })
                .catch((e2: Error) => notify({ kind: 'error', title: 'Password not changed', body: e2.message }));
            }}
          >
            <label className="grow">
              New password
              <input type="password" autoComplete="new-password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} />
            </label>
            <Button type="submit" disabled={pw.length < 8}>
              Set password
            </Button>
          </form>
        )}
        <div className="row gap wrap">
          <Button icon="download" busy={busy === 'export'} onClick={() => void exportData()}>
            Export my data
          </Button>
          <Button icon="logout" onClick={() => void signOut().then(() => nav('/'))}>
            Sign out
          </Button>
          <Button variant="danger" icon="trash" onClick={() => setDeleteOpen(true)}>
            Delete account
          </Button>
        </div>
        {user?.isAnonymous && <p className="muted small">Signing out of a guest account loses its progress unless you create an account first.</p>}
      </section>

      <History />

      <Modal open={avatarOpen} onClose={() => setAvatarOpen(false)} title="Choose avatar">
        <div className="avatar-grid">
          {ownedBirds.map((b) => (
            <button
              key={b.id}
              className={`avatar-opt ${b.id === p.avatarId ? 'active' : ''}`}
              onClick={() => {
                setAvatarOpen(false);
                void save({ avatarId: b.id });
              }}
              aria-label={`Use ${b.id}`}
            >
              <BirdPreview id={b.id} size={64} />
            </button>
          ))}
        </div>
      </Modal>

      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Delete account?">
        <p>This permanently deletes your profile, stats, unlocks, run history and leaderboard entries. It cannot be undone.</p>
        <label className="form">
          Type DELETE to confirm
          <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
        </label>
        <div className="row gap end">
          <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={confirmText !== 'DELETE'} busy={busy === 'delete'} onClick={() => void deleteAccount()}>
            Delete forever
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function History() {
  const [items, setItems] = useState<HistoryResponse['items']>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const load = async (before?: string) => {
    setLoading(true);
    try {
      const r = await api.get<HistoryResponse>(`/api/runs/history?limit=15${before ? `&before=${encodeURIComponent(before)}` : ''}`);
      setItems((x) => (before ? [...x, ...r.items] : r.items));
      setCursor(r.nextCursor);
      setErr(null);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <section className="card">
      <h2>Run history</h2>
      {err && <ErrorState message={err} onRetry={() => void load()} />}
      {!err && !loading && items.length === 0 && <Empty icon="clock" title="No runs yet" />}
      {items.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>When</th>
              <th>Mode</th>
              <th className="num">Score</th>
              <th className="num">Time</th>
              <th className="num">Reward</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                <td>
                  {MODE_INFO[r.mode as ModeId]?.name ?? r.mode} {r.newBest && <Pill tone="gold">Best</Pill>} {r.status !== 'valid' && <Pill tone="rose">{r.status}</Pill>}
                </td>
                <td className="num">
                  <strong>{r.score}</strong>
                  {r.stars !== null && <span className="muted"> {'★'.repeat(r.stars)}</span>}
                </td>
                <td className="num">{formatDuration(r.durationMs)}</td>
                <td className="num">
                  {r.rewardCoins > 0 ? `+${r.rewardCoins}c` : '-'} {r.rewardXp > 0 ? `+${r.rewardXp}xp` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {loading && <Loading />}
      {cursor && !loading && (
        <Button size="sm" onClick={() => void load(cursor)}>
          Load more
        </Button>
      )}
    </section>
  );
}
