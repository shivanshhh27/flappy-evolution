/**
 * Owns the single Phaser game instance and bridges it to React.
 * Input is handled here with DOM listeners so overlays and buttons behave normally.
 */
import Phaser from 'phaser';
import type { ModeConfig } from '@flappy/core';
import { GameScene, type Cosmetics, type SceneCallbacks, type VisualSettings, type PrepareOptions } from './GameScene';
import { sound } from './sound';

class GameController {
  private game: Phaser.Game | null = null;
  private scene: GameScene | null = null;
  private ready: Promise<GameScene> | null = null;
  private host: HTMLElement | null = null;
  private inputEnabled = false;
  private pendingCosmetics: Cosmetics | null = null;
  private pendingVisuals: VisualSettings | null = null;
  onPauseRequest: (() => void) | null = null;

  mount(host: HTMLElement) {
    if (this.game) {
      if (this.host !== host) {
        host.appendChild(this.game.canvas);
        this.host = host;
        this.game.scale.parent = host;
        this.game.scale.refresh();
      }
      return;
    }
    this.host = host;
    const scene = new GameScene();
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: host,
      width: 960,
      height: 1600,
      backgroundColor: '#16123a',
      banner: false,
      audio: { noAudio: true },
      input: { keyboard: false, mouse: false, touch: false, gamepad: false },
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      render: { antialias: true, powerPreference: 'high-performance' },
      fps: { target: 60, smoothStep: true },
      scene: [scene],
    });
    this.ready = new Promise((resolve) => {
      this.game!.events.once('scene-ready', () => {
        this.scene = scene;
        if (import.meta.env.DEV) (window as unknown as { __fe: unknown }).__fe = { scene, controller: this };
        if (this.pendingCosmetics) scene.setCosmetics(this.pendingCosmetics);
        if (this.pendingVisuals) scene.setVisuals(this.pendingVisuals);
        resolve(scene);
      });
    });
    this.applyScaleMode();
    window.addEventListener('resize', this.applyScaleMode);
    host.addEventListener('pointerdown', this.onPointer, { passive: false });
    window.addEventListener('keydown', this.onKey);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('blur', this.onBlur);
  }

  /**
   * Tall phones (aspect below the 0.6 world aspect) fill the screen height and crop a sliver
   * off each side instead of letterboxing; very narrow or wide screens keep the whole world visible.
   * Purely visual - the simulation and its fairness are unaffected.
   */
  private applyScaleMode = () => {
    if (!this.game) return;
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const mode = aspect >= 0.42 && aspect < 0.6 ? Phaser.Scale.ENVELOP : Phaser.Scale.FIT;
    if (this.game.scale.scaleMode !== mode) {
      this.game.scale.scaleMode = mode;
      // Phaser caches the aspect mode on its display-size helper at boot; keep both in sync.
      this.game.scale.displaySize.setAspectMode(mode);
      this.game.scale.refresh();
    }
  };

  private onPointer = (e: PointerEvent) => {
    sound.unlock();
    if (!this.inputEnabled) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.closest('button, a, input, select, textarea, [data-no-flap]')) return;
    e.preventDefault();
    this.scene?.flap();
  };

  private onKey = (e: KeyboardEvent) => {
    if (!this.inputEnabled || e.repeat) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.closest('input, select, textarea')) return;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      sound.unlock();
      if (this.scene?.isPaused) return;
      this.scene?.flap();
    } else if (e.code === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      this.onPauseRequest?.();
    }
  };

  private onVisibility = () => {
    if (document.hidden) {
      sound.suspend();
      if (this.scene?.currentMode === 'running' && !this.scene.isPaused) this.onPauseRequest?.();
    } else sound.resume();
  };

  private onBlur = () => {
    if (this.scene?.currentMode === 'running' && !this.scene.isPaused) this.onPauseRequest?.();
  };

  async whenReady() {
    return this.ready ?? Promise.reject(new Error('Game not mounted'));
  }

  setCosmetics(c: Cosmetics) {
    this.pendingCosmetics = c;
    this.scene?.setCosmetics(c);
  }

  setVisuals(v: VisualSettings) {
    this.pendingVisuals = v;
    this.scene?.setVisuals(v);
  }

  async attract() {
    const s = await this.whenReady();
    this.inputEnabled = false;
    this.wake();
    s.attract();
  }

  async prepare(cfg: ModeConfig, seed: number, cb: SceneCallbacks, ghost: number[] | null, opts: PrepareOptions = {}) {
    const s = await this.whenReady();
    this.wake();
    s.prepare(cfg, seed, cb, ghost, opts);
    this.inputEnabled = true;
  }

  flap() {
    sound.unlock();
    if (this.inputEnabled) this.scene?.flap();
  }

  setPaused(p: boolean) {
    this.scene?.setPaused(p);
  }

  quit() {
    this.scene?.quit();
  }

  disableInput() {
    this.inputEnabled = false;
  }

  /** Stop rendering entirely while an opaque screen covers the game. */
  sleep() {
    this.inputEnabled = false;
    if (this.game && this.scene && this.scene.sys.isActive()) this.game.scene.sleep('game');
  }

  wake() {
    if (this.game && this.scene && this.scene.sys.isSleeping()) this.game.scene.wake('game');
  }

  get mode() {
    return this.scene?.currentMode ?? 'idle';
  }

  get frame() {
    return this.scene?.frame ?? 0;
  }
}

export const game = new GameController();
export type { Cosmetics, VisualSettings, RunEnd, SceneCallbacks, RivalState, PrepareOptions } from './GameScene';
