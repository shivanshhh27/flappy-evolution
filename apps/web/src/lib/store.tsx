/**
 * App state: config, auth session, player bundle and toasts.
 * Supabase (via the API) is the source of truth; localStorage only caches the last
 * known bundle/config so the UI can render while offline.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, errorMessage } from './api';
import { auth, type AuthUser } from './auth';
import { runQueue } from './queue';
import type { AppConfig, Bundle, Settings } from './types';
import { game } from '../game/controller';
import { sound } from '../game/sound';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'reward';
  title: string;
  body?: string;
}

interface AppState {
  config: AppConfig | null;
  configError: string | null;
  user: AuthUser | null;
  authReady: boolean;
  bundle: Bundle | null;
  bundleLoading: boolean;
  bundleError: string | null;
  online: boolean;
  pendingRuns: number;
  toasts: Toast[];
  reloadConfig: () => Promise<void>;
  refreshBundle: () => Promise<Bundle | null>;
  setBundle: (b: Bundle) => void;
  ensureSession: () => Promise<AuthUser>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  notify: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: number) => void;
  flushQueue: () => Promise<void>;
  mergeGuest: (guestToken: string, guestId?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

const cacheGet = <T,>(k: string): T | null => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
};
const cacheSet = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage full / disabled */
  }
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig | null>(() => cacheGet<AppConfig>('fe.config'));
  const [configError, setConfigError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [bundle, setBundleState] = useState<Bundle | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [pendingRuns, setPendingRuns] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(1);
  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;

  const notify = useCallback((t: Omit<Toast, 'id'>) => {
    const id = toastId.current++;
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), t.kind === 'error' ? 6500 : 4200);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);

  const setBundle = useCallback((b: Bundle) => {
    setBundleState(b);
    cacheSet(`fe.bundle.${b.profile.id}`, b);
  }, []);

  const reloadConfig = useCallback(async () => {
    try {
      const c = await api.get<AppConfig>('/api/config', { auth: false, retries: 3 });
      setConfig(c);
      setConfigError(null);
      cacheSet('fe.config', c);
    } catch (e) {
      setConfigError(errorMessage(e));
    }
  }, []);

  const refreshBundle = useCallback(async () => {
    if (!userRef.current) return null;
    setBundleLoading(true);
    try {
      const b = await api.get<Bundle>('/api/me');
      setBundle(b);
      setBundleError(null);
      return b;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        auth.handleUnauthorized();
        setUser(null);
        setBundleState(null);
      }
      setBundleError(errorMessage(e));
      return null;
    } finally {
      setBundleLoading(false);
    }
  }, [setBundle]);

  const flushQueue = useCallback(async () => {
    const u = userRef.current;
    if (!u) return;
    setPendingRuns(runQueue.list(u.id).length);
    if (!runQueue.list(u.id).length) return;
    const { sent, dropped } = await runQueue.flush(u.id);
    setPendingRuns(runQueue.list(u.id).length);
    if (sent.length) {
      notify({ kind: 'success', title: `Synced ${sent.length} offline run${sent.length > 1 ? 's' : ''}`, body: 'Your rewards and records are up to date.' });
      await refreshBundle();
    }
    if (dropped.length) notify({ kind: 'error', title: `${dropped.length} offline run${dropped.length > 1 ? 's' : ''} could not be saved`, body: 'They expired or failed verification.' });
  }, [notify, refreshBundle]);

  const mergeGuest = useCallback(
    async (guestToken: string, guestId?: string) => {
      try {
        const r = await api.post<{ merged: boolean; coins?: number; runs?: number }>('/api/account/merge-guest', { guestToken });
        if (guestId && userRef.current) runQueue.reassign(guestId, userRef.current.id);
        if (r.merged) notify({ kind: 'success', title: 'Guest progress merged', body: 'Your coins, unlocks and stats from guest play were added to this account.' });
      } catch (e) {
        notify({ kind: 'error', title: 'Could not merge guest progress', body: errorMessage(e) });
      }
      await refreshBundle();
    },
    [notify, refreshBundle],
  );

  // boot
  useEffect(() => {
    void reloadConfig();
    let unsub = () => {};
    void auth.init().then((u) => {
      setUser(u);
      setAuthReady(true);
      unsub = auth.onChange((nu) => setUser(nu)) as unknown as () => void;
    });
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      unsub();
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [reloadConfig]);

  // user changed: load bundle (cached first), process pending OAuth merge, flush offline runs
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setBundleState(null);
      return;
    }
    const cached = cacheGet<Bundle>(`fe.bundle.${user.id}`);
    if (cached) setBundleState(cached);
    void (async () => {
      const pending = auth.takePendingMerge();
      if (pending) await mergeGuest(pending);
      else await refreshBundle();
      await flushQueue();
    })();
  }, [user?.id, user?.isAnonymous, authReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (online && user) {
      void flushQueue();
      if (!config || configError) void reloadConfig();
    }
  }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  // keep the game & audio in sync with the profile
  useEffect(() => {
    const p = bundle?.profile;
    const s = p?.settings;
    game.setCosmetics(p ? p.selected : { bird: 'sunny', theme: 'meadow', trail: 'none' });
    const prefersReduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    game.setVisuals({
      reducedMotion: s ? s.reducedMotion : prefersReduced,
      dayNightCycle: s ? s.dayNightCycle : true,
      haptics: s ? s.haptics : true,
    });
    sound.setVolumes(s?.sfxVolume ?? 0.8, s?.musicVolume ?? 0.5);
    document.documentElement.dataset.reducedMotion = String(s ? s.reducedMotion : prefersReduced);
  }, [bundle?.profile.selected.bird, bundle?.profile.selected.theme, bundle?.profile.selected.trail, bundle?.profile.settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const ensureSession = useCallback(async () => {
    if (userRef.current) return userRef.current;
    const u = await auth.signInGuest();
    setUser(u);
    return u;
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      if (!bundle) return;
      const prev = bundle;
      const next = { ...bundle, profile: { ...bundle.profile, settings: { ...bundle.profile.settings, ...patch } } };
      setBundleState(next);
      try {
        const b = await api.patch<Bundle>('/api/me', { settings: patch });
        setBundle(b);
      } catch (e) {
        setBundleState(prev);
        notify({ kind: 'error', title: 'Settings not saved', body: errorMessage(e) });
      }
    },
    [bundle, notify, setBundle],
  );

  const signOut = useCallback(async () => {
    await auth.signOut();
    setUser(null);
    setBundleState(null);
  }, []);

  const value = useMemo<AppState>(
    () => ({
      config,
      configError,
      user,
      authReady,
      bundle,
      bundleLoading,
      bundleError,
      online,
      pendingRuns,
      toasts,
      reloadConfig,
      refreshBundle,
      setBundle,
      ensureSession,
      updateSettings,
      notify,
      dismiss,
      flushQueue,
      mergeGuest,
      signOut,
    }),
    [config, configError, user, authReady, bundle, bundleLoading, bundleError, online, pendingRuns, toasts, reloadConfig, refreshBundle, setBundle, ensureSession, updateSettings, notify, dismiss, flushQueue, mergeGuest, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}
