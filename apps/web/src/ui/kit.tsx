/** Shared UI building blocks. */
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './Icon';
import { useApp } from '../lib/store';
import { drawBird, drawThemePreview, BIRD_TEX_W, BIRD_TEX_H } from '../art/draw';
import { birdById, themeById } from '../game/textures';
import { sound } from '../game/sound';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';

export function Button({
  variant = 'secondary',
  icon,
  busy,
  children,
  className = '',
  size,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: IconName; busy?: boolean; size?: 'sm' | 'lg' }) {
  return (
    <button
      className={`btn btn-${variant} ${size ? `btn-${size}` : ''} ${className}`}
      disabled={busy || rest.disabled}
      aria-busy={busy || undefined}
      onClick={(e) => {
        sound.unlock();
        sound.play('click');
        onClick?.(e);
      }}
      {...rest}
    >
      {busy ? <Spinner small /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 20} /> : null}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className={`spinner ${small ? 'spinner-sm' : ''}`} role="status" aria-label="Loading" />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="state-box">
      <Spinner />
      <p>{label}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state-box state-error" role="alert">
      <Icon name="wifiOff" size={34} />
      <p>{message}</p>
      {onRetry && (
        <Button icon="refresh" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Empty({ icon = 'sparkle', title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="state-box">
      <Icon name={icon} size={34} />
      <p className="state-title">{title}</p>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function Progress({ value, max, label, tone = 'gold' }: { value: number; max: number; label?: string; tone?: 'gold' | 'sky' | 'mint' }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`progress progress-${tone}`} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
      <div className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function CoinAmount({ value, className = '' }: { value: number; className?: string }) {
  return (
    <span className={`coin-amount ${className}`}>
      <span className="coin-dot" aria-hidden="true" />
      {value.toLocaleString()}
      <span className="sr-only"> coins</span>
    </span>
  );
}

export function Pill({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'gold' | 'mint' | 'rose' | 'sky' | 'violet' }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

/** Screen chrome: back button, title, wallet. */
export function Screen({ title, icon, children, actions, wide }: { title: string; icon?: IconName; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  const nav = useNavigate();
  const { bundle } = useApp();
  return (
    <div className="screen">
      <header className="screen-head">
        <button className="icon-btn" onClick={() => (window.history.length > 1 ? nav(-1) : nav('/'))} aria-label="Back">
          <Icon name="back" />
        </button>
        <h1>
          {icon && <Icon name={icon} size={24} />}
          {title}
        </h1>
        <div className="screen-head-right">
          {actions}
          {bundle && <CoinAmount value={bundle.profile.coins} className="wallet" />}
        </div>
      </header>
      <main className={`screen-body ${wide ? 'screen-wide' : ''}`}>{children}</main>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: Array<{ id: T; label: string; icon?: IconName }> }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={`tab ${value === t.id ? 'active' : ''}`} onClick={() => onChange(t.id)}>
          {t.icon && <Icon name={t.icon} size={18} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, dismissable = true }: { open: boolean; onClose: () => void; title: string; children: ReactNode; dismissable?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button, input, [tabindex]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open, onClose, dismissable]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" data-no-flap onClick={() => dismissable && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          {dismissable && (
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon name="close" />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

const birdCache = new Map<string, string>();
export function BirdPreview({ id, size = 72, frame = 1, className = '' }: { id: string; size?: number; frame?: number; className?: string }) {
  const key = `${id}:${frame}`;
  let url = birdCache.get(key);
  if (!url) {
    const c = document.createElement('canvas');
    c.width = BIRD_TEX_W * 3;
    c.height = BIRD_TEX_H * 3;
    const ctx = c.getContext('2d')!;
    ctx.scale(3, 3);
    drawBird(ctx, birdById(id).look, frame);
    url = c.toDataURL();
    birdCache.set(key, url);
  }
  return <img src={url} width={size} height={(size * BIRD_TEX_H) / BIRD_TEX_W} alt="" className={`bird-img ${className}`} draggable={false} />;
}

const themeCache = new Map<string, string>();
export function ThemePreview({ id, className = '' }: { id: string; className?: string }) {
  let url = themeCache.get(id);
  if (!url) {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 220;
    drawThemePreview(c.getContext('2d')!, themeById(id).look, 320, 220);
    url = c.toDataURL('image/jpeg', 0.85);
    themeCache.set(id, url);
  }
  return <img src={url} alt="" className={`theme-img ${className}`} draggable={false} />;
}

export function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="toasts" aria-live="polite" data-no-flap>
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          <Icon name={t.kind === 'error' ? 'info' : t.kind === 'reward' ? 'star' : 'check'} />
          <div>
            <strong>{t.title}</strong>
            {t.body && <p>{t.body}</p>}
          </div>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Ask for a guest session or sign-in before showing account-bound screens. */
export function NeedsPlayer({ children }: { children: ReactNode }) {
  const { user, authReady, bundle, bundleError, refreshBundle, ensureSession, notify } = useApp();
  const nav = useNavigate();
  if (!authReady) return <Loading />;
  if (!user)
    return (
      <Empty icon="user" title="Start playing to unlock this">
        <p>Play instantly as a guest, or sign in to keep your progress on every device.</p>
        <div className="row center gap">
          <Button
            variant="primary"
            icon="play"
            onClick={() =>
              ensureSession().catch((e: Error) => notify({ kind: 'error', title: 'Could not start a guest session', body: e.message }))
            }
          >
            Play as guest
          </Button>
          <Button icon="user" onClick={() => nav('/auth')}>
            Sign in
          </Button>
        </div>
      </Empty>
    );
  if (!bundle) return bundleError ? <ErrorState message={bundleError} onRetry={() => void refreshBundle()} /> : <Loading label="Loading your profile…" />;
  return <>{children}</>;
}

export function formatDuration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function useCountdown(iso: string | undefined) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!iso) return;
    const tick = () => {
      const ms = new Date(iso).getTime() - Date.now();
      if (!ref.current) return;
      if (ms <= 0) ref.current.textContent = 'now';
      else {
        const h = Math.floor(ms / 3_600_000);
        const m = Math.floor((ms % 3_600_000) / 60_000);
        const d = Math.floor(h / 24);
        ref.current.textContent = d > 0 ? `${d}d ${h % 24}h` : `${h}h ${m}m`;
      }
    };
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, [iso]);
  return ref;
}

export function Countdown({ to }: { to: string | undefined }) {
  const ref = useCountdown(to);
  return <span ref={ref} />;
}

export const rarityTone: Record<string, 'default' | 'sky' | 'violet' | 'gold'> = { common: 'default', rare: 'sky', epic: 'violet', legendary: 'gold' };
