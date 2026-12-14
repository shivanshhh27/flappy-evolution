import { useNavigate } from 'react-router-dom';
import { useApp } from '../lib/store';
import type { Settings } from '../lib/types';
import { Button, NeedsPlayer, Screen } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { sound } from '../game/sound';

export function SettingsScreen() {
  return (
    <Screen title="Settings" icon="gear">
      <NeedsPlayer>
        <SettingsBody />
      </NeedsPlayer>
    </Screen>
  );
}

function Toggle({ k, label, hint }: { k: keyof Settings; label: string; hint: string }) {
  const { bundle, updateSettings } = useApp();
  const on = !!bundle!.profile.settings[k];
  return (
    <label className="setting">
      <span>
        <strong>{label}</strong>
        <small className="muted">{hint}</small>
      </span>
      <input type="checkbox" role="switch" className="switch" checked={on} onChange={(e) => void updateSettings({ [k]: e.target.checked })} />
    </label>
  );
}

function Slider({ k, label }: { k: 'musicVolume' | 'sfxVolume'; label: string }) {
  const { bundle, updateSettings, setBundle } = useApp();
  const b = bundle!;
  const v = b.profile.settings[k];
  return (
    <label className="setting">
      <span>
        <strong>{label}</strong>
        <small className="muted">{Math.round(v * 100)}%</small>
      </span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={v}
        onChange={(e) => {
          const nv = Number(e.target.value);
          setBundle({ ...b, profile: { ...b.profile, settings: { ...b.profile.settings, [k]: nv } } });
        }}
        onPointerUp={(e) => {
          sound.unlock();
          sound.play('coin');
          void updateSettings({ [k]: Number((e.target as HTMLInputElement).value) });
        }}
        onKeyUp={(e) => void updateSettings({ [k]: Number((e.target as HTMLInputElement).value) })}
      />
    </label>
  );
}

function SettingsBody() {
  const nav = useNavigate();
  const { user } = useApp();
  return (
    <div className="stack">
      <section className="card">
        <h2>
          <Icon name="volume" /> Sound
        </h2>
        <Slider k="musicVolume" label="Music" />
        <Slider k="sfxVolume" label="Sound effects" />
      </section>
      <section className="card">
        <h2>
          <Icon name="eye" /> Display & accessibility
        </h2>
        <Toggle k="reducedMotion" label="Reduce motion" hint="No screen shake, flashes, ambient particles or bobbing." />
        <Toggle k="dayNightCycle" label="Day & night cycle" hint="The sky slowly changes during longer runs." />
        <Toggle k="haptics" label="Vibration" hint="Buzz on crashes (supported phones)." />
        <Toggle k="showGhost" label="Daily ghost" hint="Race a ghost of your best Daily Challenge run." />
      </section>
      <section className="card">
        <h2>
          <Icon name="brain" /> AI coach
        </h2>
        <Toggle k="aiCoach" label="Post-run tips" hint="A short tip after each run, based only on what was measured in that run and your history." />
      </section>
      <section className="card">
        <h2>
          <Icon name="user" /> Account & data
        </h2>
        <p className="muted small">Settings are saved to your profile and follow you across devices.</p>
        <div className="row gap wrap">
          <Button icon="user" onClick={() => nav(user?.isAnonymous ? '/auth' : '/profile')}>
            {user?.isAnonymous ? 'Create account' : 'Profile, export & deletion'}
          </Button>
        </div>
      </section>
      <section className="card">
        <h2>Controls</h2>
        <ul className="controls">
          <li>
            <kbd>Space</kbd> / <kbd>↑</kbd> / <kbd>W</kbd> / tap / click - flap
          </li>
          <li>
            <kbd>Esc</kbd> / <kbd>P</kbd> - pause & resume
          </li>
          <li>
            <kbd>Space</kbd> / <kbd>Enter</kbd> on results - play again
          </li>
        </ul>
      </section>
    </div>
  );
}
