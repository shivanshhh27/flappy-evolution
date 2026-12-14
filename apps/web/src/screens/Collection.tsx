import { useState } from 'react';
import { TRAILS } from '@flappy/core';
import { useApp } from '../lib/store';
import { api, errorMessage } from '../lib/api';
import type { CatalogItem, UnlockResponse } from '../lib/types';
import { BirdPreview, Button, CoinAmount, ErrorState, Loading, Modal, NeedsPlayer, Pill, Screen, Tabs, ThemePreview, rarityTone } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { hex } from '../art/draw';
import { sound } from '../game/sound';

type Kind = 'bird' | 'theme' | 'trail';

export function Collection() {
  return (
    <Screen title="Collection" icon="bird" wide>
      <NeedsPlayer>
        <CollectionBody />
      </NeedsPlayer>
    </Screen>
  );
}

function CollectionBody() {
  const { config, configError, reloadConfig, bundle, setBundle, refreshBundle, notify } = useApp();
  const [kind, setKind] = useState<Kind>('bird');
  const [buying, setBuying] = useState<CatalogItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!config) return configError ? <ErrorState message={configError} onRetry={() => void reloadConfig()} /> : <Loading />;
  const b = bundle!;
  const items = kind === 'bird' ? config.catalog.birds : kind === 'theme' ? config.catalog.themes : config.catalog.trails;
  const owned = new Set(b.inventory.filter((i) => i.kind === kind).map((i) => i.id));
  const ach = new Set(b.achievements.map((a) => a.id));
  const achName = (id: string) => config.catalog.achievements.find((a) => a.id === id)?.name ?? id;
  const selected = b.profile.selected[kind];

  const select = async (id: string) => {
    setBusy(id);
    try {
      await api.post('/api/cosmetics/select', { kind, id });
      setBundle({ ...b, profile: { ...b.profile, selected: { ...b.profile.selected, [kind]: id } } });
    } catch (e) {
      notify({ kind: 'error', title: 'Could not equip', body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const unlock = async (item: CatalogItem) => {
    setBusy(item.id);
    try {
      const r = await api.post<UnlockResponse>('/api/cosmetics/unlock', { kind, id: item.id });
      sound.play('unlock');
      notify({ kind: 'reward', title: `${item.name} unlocked!`, body: r.spent ? `Spent ${r.spent} coins.` : undefined });
      setBuying(null);
      await refreshBundle();
      await api.post('/api/cosmetics/select', { kind, id: item.id }).catch(() => undefined);
      await refreshBundle();
    } catch (e) {
      sound.play('error');
      notify({ kind: 'error', title: 'Could not unlock', body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Tabs
        value={kind}
        onChange={setKind}
        tabs={[
          { id: 'bird', label: 'Birds', icon: 'bird' },
          { id: 'theme', label: 'Worlds', icon: 'palette' },
          { id: 'trail', label: 'Trails', icon: 'sparkle' },
        ]}
      />
      <p className="muted small">Cosmetics are purely visual - every bird flies exactly the same. Coins are earned by playing; nothing is pay-to-win.</p>
      <div className="grid-cards">
        {items.map((it) => {
          const isOwned = owned.has(it.id);
          const levelOk = b.profile.level >= it.required_level;
          const achOk = !it.required_achievement || ach.has(it.required_achievement);
          const afford = b.profile.coins >= it.price;
          const purchasable = !isOwned && it.price > 0 && levelOk && achOk;
          const reqs: string[] = [];
          if (it.required_level > 1) reqs.push(`Level ${it.required_level}`);
          if (it.required_achievement) reqs.push(`Achievement: ${achName(it.required_achievement)}`);
          return (
            <article key={it.id} className={`item-card ${isOwned ? 'owned' : 'locked'} ${selected === it.id ? 'equipped' : ''}`}>
              <div className={`item-art art-${kind}`}>
                {kind === 'bird' && <BirdPreview id={it.id} size={96} className={isOwned ? 'float' : 'dim'} />}
                {kind === 'theme' && <ThemePreview id={it.id} className={isOwned ? '' : 'dim'} />}
                {kind === 'trail' && <TrailSwatch id={it.id} />}
                {!isOwned && (
                  <span className="lock-badge">
                    <Icon name="lock" size={16} />
                  </span>
                )}
              </div>
              <div className="item-body">
                <div className="row gap-sm wrap">
                  <h3>{it.name}</h3>
                  {it.rarity && <Pill tone={rarityTone[it.rarity] ?? 'default'}>{it.rarity}</Pill>}
                </div>
                <p className="muted small">{it.description}</p>
                {!isOwned && reqs.length > 0 && (
                  <ul className="req-list">
                    {reqs.map((r) => (
                      <li key={r} className={(r.startsWith('Level') ? levelOk : achOk) ? 'ok' : ''}>
                        <Icon name={(r.startsWith('Level') ? levelOk : achOk) ? 'check' : 'lock'} size={14} /> {r}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="item-foot">
                {isOwned ? (
                  selected === it.id ? (
                    <Pill tone="mint">
                      <Icon name="check" size={14} /> Equipped
                    </Pill>
                  ) : (
                    <Button size="sm" variant="primary" busy={busy === it.id} onClick={() => void select(it.id)}>
                      Equip
                    </Button>
                  )
                ) : purchasable ? (
                  <Button size="sm" variant="gold" disabled={!afford} onClick={() => setBuying(it)} title={afford ? undefined : 'Not enough coins'}>
                    <CoinAmount value={it.price} />
                  </Button>
                ) : it.price > 0 ? (
                  <span className="muted small">
                    <CoinAmount value={it.price} /> after requirements
                  </span>
                ) : (
                  <span className="muted small">Unlocks automatically</span>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <Modal open={!!buying} onClose={() => setBuying(null)} title={`Unlock ${buying?.name ?? ''}?`}>
        {buying && (
          <>
            <div className="center">{kind === 'bird' ? <BirdPreview id={buying.id} size={110} /> : kind === 'theme' ? <ThemePreview id={buying.id} /> : <TrailSwatch id={buying.id} />}</div>
            <p>
              Spend <CoinAmount value={buying.price} /> - you have <CoinAmount value={b.profile.coins} />.
            </p>
            <div className="row gap end">
              <Button variant="ghost" onClick={() => setBuying(null)}>
                Cancel
              </Button>
              <Button variant="gold" busy={busy === buying.id} onClick={() => void unlock(buying)}>
                Unlock
              </Button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

function TrailSwatch({ id }: { id: string }) {
  const t = TRAILS.find((x) => x.id === id);
  const colors = t?.look.colors.length ? t.look.colors : [0x8890b5];
  return (
    <div className="trail-swatch" aria-hidden="true">
      {Array.from({ length: 9 }).map((_, i) => (
        <span key={i} style={{ background: hex(colors[i % colors.length]!), opacity: t?.look.kind === 'none' ? 0.15 : 1 - i * 0.09, transform: `scale(${1 - i * 0.07})` }} />
      ))}
      <BirdPreview id="sunny" size={56} />
    </div>
  );
}
