import { lazy, Suspense, useEffect, useRef, Component, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './lib/store';
import { game } from './game/controller';
import { Loading, Toasts, Button } from './ui/kit';
import { Icon } from './ui/Icon';
import { Home } from './screens/Home';
import { Modes } from './screens/Modes';
import { Play } from './screens/Play';

const Auth = lazy(() => import('./screens/Account').then((m) => ({ default: m.Auth })));
const Profile = lazy(() => import('./screens/Account').then((m) => ({ default: m.Profile })));
const Collection = lazy(() => import('./screens/Collection').then((m) => ({ default: m.Collection })));
const Missions = lazy(() => import('./screens/Progress').then((m) => ({ default: m.Missions })));
const Achievements = lazy(() => import('./screens/Progress').then((m) => ({ default: m.Achievements })));
const ProgressMap = lazy(() => import('./screens/Progress').then((m) => ({ default: m.ProgressMap })));
const Leaderboard = lazy(() => import('./screens/Leaderboard').then((m) => ({ default: m.Leaderboard })));
const Stats = lazy(() => import('./screens/Stats').then((m) => ({ default: m.Stats })));
const SettingsScreen = lazy(() => import('./screens/Settings').then((m) => ({ default: m.SettingsScreen })));
const Levels = lazy(() => import('./screens/Story').then((m) => ({ default: m.Levels })));
const HowToPlay = lazy(() => import('./screens/Story').then((m) => ({ default: m.HowToPlay })));
const Admin = lazy(() => import('./screens/Admin').then((m) => ({ default: m.Admin })));

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error)
      return (
        <div className="screen">
          <div className="state-box state-error" role="alert">
            <Icon name="info" size={34} />
            <p className="state-title">This screen hit a problem</p>
            <p className="muted">{this.state.error.message}</p>
            <Button icon="home" onClick={() => (window.location.href = '/')}>
              Back to home
            </Button>
          </div>
        </div>
      );
    return this.props.children;
  }
}

function Stage() {
  const ref = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  useEffect(() => {
    if (ref.current) game.mount(ref.current);
  }, []);
  // The game is visible on home (attract mode) and play; other screens cover it, so it sleeps.
  useEffect(() => {
    if (loc.pathname === '/') void game.attract();
    else if (!loc.pathname.startsWith('/play')) game.sleep();
  }, [loc.pathname]);
  const visible = loc.pathname === '/' || loc.pathname.startsWith('/play');
  return <div className={`stage ${visible ? '' : 'stage-hidden'} ${loc.pathname === '/' ? 'stage-dim' : ''}`} ref={ref} aria-hidden={!loc.pathname.startsWith('/play')} />;
}

function OfflineBanner() {
  const { online, pendingRuns } = useApp();
  if (online && !pendingRuns) return null;
  return (
    <div className="offline-banner" role="status" data-no-flap>
      <Icon name="wifiOff" size={16} />
      {online ? `${pendingRuns} run${pendingRuns > 1 ? 's' : ''} waiting to sync…` : `Offline${pendingRuns ? ` · ${pendingRuns} run${pendingRuns > 1 ? 's' : ''} will sync when you reconnect` : ' · progress syncs when you reconnect'}`}
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <div className="app">
          <Stage />
          <Boundary>
            <Suspense fallback={<div className="screen"><Loading /></div>}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/modes" element={<Modes />} />
                <Route path="/play/:mode" element={<Play />} />
                <Route path="/play/:mode/:level" element={<Play />} />
                <Route path="/levels" element={<Levels />} />
                <Route path="/how-to-play" element={<HowToPlay />} />
                <Route path="/auth" element={<Auth />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/collection" element={<Collection />} />
                <Route path="/missions" element={<Missions />} />
                <Route path="/achievements" element={<Achievements />} />
                <Route path="/progress" element={<ProgressMap />} />
                <Route path="/leaderboard" element={<Leaderboard />} />
                <Route path="/stats" element={<Stats />} />
                <Route path="/settings" element={<SettingsScreen />} />
                <Route path="/admin" element={<Admin />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </Boundary>
          <OfflineBanner />
          <Toasts />
        </div>
      </BrowserRouter>
    </AppProvider>
  );
}
