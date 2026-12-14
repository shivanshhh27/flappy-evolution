/**
 * Authentication. Uses Supabase Auth when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
 * are set (email + password, Google, anonymous guests). Without them the game runs
 * against the API's development-only local sandbox auth so it works with zero setup.
 *
 * Only the public anon key ever reaches the browser - never a service-role key.
 */
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export interface AuthUser {
  id: string;
  email: string | null;
  isAnonymous: boolean;
}

type Listener = (u: AuthUser | null) => void;

const SB_URL = import.meta.env.VITE_SUPABASE_URL?.trim();
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
const LOCAL_KEY = 'fe.localSession';
const PENDING_MERGE = 'fe.pendingMerge';

export interface SignInResult {
  user: AuthUser;
  /** a guest session that should be merged into this account */
  mergeFrom: string | null;
  notice?: string;
}

function fromSupabase(u: User | null | undefined): AuthUser | null {
  if (!u) return null;
  return { id: u.id, email: u.email ?? null, isAnonymous: !!u.is_anonymous };
}

async function localCall(path: string, body: unknown): Promise<{ accessToken: string; user: AuthUser }> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/local-auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Could not reach the game server.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error?.message ?? 'Sign-in failed');
  return data;
}

class Auth {
  readonly mode: 'supabase' | 'local' = SB_URL && SB_KEY ? 'supabase' : 'local';
  readonly supabase: SupabaseClient | null = this.mode === 'supabase' ? createClient(SB_URL!, SB_KEY!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;
  user: AuthUser | null = null;
  private listeners = new Set<Listener>();
  private local: { accessToken: string; user: AuthUser } | null = null;

  async init(): Promise<AuthUser | null> {
    if (this.supabase) {
      const { data } = await this.supabase.auth.getSession();
      this.user = fromSupabase(data.session?.user);
      this.supabase.auth.onAuthStateChange((_evt, session) => {
        const next = fromSupabase(session?.user);
        if (next?.id !== this.user?.id || next?.isAnonymous !== this.user?.isAnonymous) {
          this.user = next;
          this.emit();
        }
      });
    } else {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        this.local = raw ? JSON.parse(raw) : null;
        if (this.local && tokenExpired(this.local.accessToken)) this.local = null;
      } catch {
        this.local = null;
      }
      this.user = this.local?.user ?? null;
    }
    return this.user;
  }

  onChange(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const l of this.listeners) l(this.user);
  }

  private setLocal(s: { accessToken: string; user: AuthUser } | null) {
    this.local = s;
    if (s) localStorage.setItem(LOCAL_KEY, JSON.stringify(s));
    else localStorage.removeItem(LOCAL_KEY);
    this.user = s?.user ?? null;
    this.emit();
  }

  async getToken(): Promise<string | null> {
    if (this.supabase) {
      const { data } = await this.supabase.auth.getSession();
      return data.session?.access_token ?? null;
    }
    return this.local?.accessToken ?? null;
  }

  /** Session expired or revoked on the server. */
  handleUnauthorized() {
    if (this.supabase) void this.supabase.auth.signOut({ scope: 'local' });
    else this.setLocal(null);
  }

  get googleAvailable() {
    return this.mode === 'supabase';
  }

  async signInGuest(): Promise<AuthUser> {
    if (this.supabase) {
      const { data, error } = await this.supabase.auth.signInAnonymously();
      if (error) throw new Error(error.message.includes('disabled') ? 'Guest play is disabled on this server - please create an account.' : error.message);
      this.user = fromSupabase(data.user);
      this.emit();
      return this.user!;
    }
    const s = await localCall('guest', {});
    this.setLocal(s);
    return s.user;
  }

  /**
   * Create an account. A guest is upgraded in place (same id), so all progress is kept.
   */
  async signUp(email: string, password: string): Promise<SignInResult> {
    if (this.supabase) {
      if (this.user?.isAnonymous) {
        const { error } = await this.supabase.auth.updateUser({ email }, { emailRedirectTo: `${location.origin}/profile` });
        if (error) throw new Error(error.message);
        const { data, error: pwErr } = await this.supabase.auth.updateUser({ password });
        if (pwErr) {
          return {
            user: this.user,
            mergeFrom: null,
            notice: 'Check your inbox to confirm your email. Your progress is kept on this device meanwhile - then set your password from the Profile screen.',
          };
        }
        this.user = fromSupabase(data.user);
        this.emit();
        return { user: this.user!, mergeFrom: null };
      }
      const { data, error } = await this.supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
      if (error) throw new Error(error.message);
      if (!data.session) return { user: fromSupabase(data.user)!, mergeFrom: null, notice: 'Account created. Confirm your email from the message we sent, then sign in.' };
      this.user = fromSupabase(data.user);
      this.emit();
      return { user: this.user!, mergeFrom: null };
    }
    const guestToken = this.user?.isAnonymous ? this.local?.accessToken : undefined;
    const s = await localCall('signup', { email, password, guestToken });
    this.setLocal(s);
    return { user: s.user, mergeFrom: null };
  }

  /** Sign in to an existing account. If a guest was playing, its token is returned for merging. */
  async signIn(email: string, password: string): Promise<SignInResult> {
    const guestToken = this.user?.isAnonymous ? await this.freshToken() : null;
    if (this.supabase) {
      const { data, error } = await this.supabase.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Email or password is incorrect' : error.message);
      this.user = fromSupabase(data.user);
      this.emit();
      return { user: this.user!, mergeFrom: guestToken };
    }
    const s = await localCall('login', { email, password });
    this.setLocal(s);
    return { user: s.user, mergeFrom: guestToken };
  }

  async signInWithGoogle(): Promise<void> {
    if (!this.supabase) throw new Error('Google sign-in needs Supabase to be configured.');
    if (this.user?.isAnonymous) {
      const t = await this.freshToken();
      if (t) sessionStorage.setItem(PENDING_MERGE, JSON.stringify({ token: t, guestId: this.user.id, at: Date.now() }));
    }
    const { error } = await this.supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } });
    if (error) throw new Error(error.message);
  }

  /** After an OAuth redirect: a guest token waiting to be merged into the new account. */
  takePendingMerge(): string | null {
    const raw = sessionStorage.getItem(PENDING_MERGE);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_MERGE);
    try {
      const p = JSON.parse(raw) as { token: string; guestId: string; at: number };
      if (!this.user || this.user.isAnonymous || this.user.id === p.guestId || Date.now() - p.at > 50 * 60 * 1000) return null;
      return p.token;
    } catch {
      return null;
    }
  }

  async setPassword(password: string) {
    if (!this.supabase) throw new Error('Not available in the local sandbox');
    const { error } = await this.supabase.auth.updateUser({ password });
    if (error) throw new Error(error.message);
  }

  async signOut() {
    if (this.supabase) await this.supabase.auth.signOut();
    else this.setLocal(null);
    this.user = null;
    this.emit();
  }

  private async freshToken(): Promise<string | null> {
    if (this.supabase) {
      const { data } = await this.supabase.auth.refreshSession();
      return data.session?.access_token ?? (await this.getToken());
    }
    return this.local?.accessToken ?? null;
  }
}

function tokenExpired(token: string): boolean {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' && payload.exp * 1000 < Date.now() + 60_000;
  } catch {
    return true;
  }
}

export const auth = new Auth();
