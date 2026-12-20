/**
 * The playfield. Gameplay runs in the shared deterministic FlightSim at a fixed
 * 60 Hz; this scene only draws it (interpolated) and adds effects. Nothing here
 * can change a result, so what the server replays is exactly what was played.
 */
import Phaser from 'phaser';
import {
  BIRD_X,
  WORLD_WIDTH,
  GROUND_Y,
  FlightSim,
  RivalPilot,
  SURVIVAL_PHASES,
  duelPoints,
  TICK_RATE,
  autopilot,
  buildModeConfig,
  type ModeConfig,
  type RunSummary,
  type SimEvent,
  type SurvivalPhase,
} from '@flappy/core';
import { ensureBird, ensureCommon, ensureTheme, birdById, themeById, trailById, LAYER_H, TEX_SCALE, type ThemeTextures } from './textures';
import { trailParticleKind } from '../art/draw';
import { sound, vibrate } from './sound';

const STEP_MS = 1000 / TICK_RATE;
const BIRD_ORIGIN_X = 30 / 64;
const BIRD_ORIGIN_Y = 30 / 56;
const BIRD_SCALE = 0.5;
const DAY_CYCLE_S = 100;
/*
 * CIRRUS races you visibly: its distance from your bird follows the live points gap. Every
 * coin it takes or life it loses moves it forward or back, so it pulls away, falls behind and
 * overtakes as the race changes. It is always drawn where
 * it really is on the course at that distance (its sim runs a little ahead of yours to allow
 * this), while its points in the HUD and its hit effects follow the course position, so the
 * comparison stays fair. The duel itself is still judged on the server.
 */
/** Frames CIRRUS's simulation runs ahead of the player's, so it can be drawn up to RIVAL_LEAD_MAX in front on the slowest course. */
const RIVAL_AHEAD_FRAMES = 75;
/** Closest CIRRUS rests beside your bird (world px), ahead or behind; it only passes closer while overtaking. */
const RIVAL_MIN_GAP = 34;
const RIVAL_LEAD_MIN = RIVAL_MIN_GAP;
/** Furthest ahead / behind (world px). Behind is also limited by the visible left edge. */
const RIVAL_LEAD_MAX = 150;
const RIVAL_LAG = 105;
const RIVAL_MIN_LAG = RIVAL_MIN_GAP;
/** World px the points lead pulls CIRRUS forward or back: a coin (5) 12 px, a pipe (10) 24 px, a life (25) 60 px. */
const RIVAL_PX_PER_POINT = 2.4;
/** Most the points lead alone can pull it (world px); the surge rides on top. */
const RIVAL_LEAD_PULL = 100;
/**
 * The race surge: CIRRUS pushes ahead and falls back on two overlapping waves (world px, ms per cycle).
 * When the points are close it overtakes you and you overtake it; a lead of a life or more keeps it
 * on its own side of you.
 */
const RIVAL_SURGE = 48;
const RIVAL_SURGE_MS = 5600;
const RIVAL_SURGE2 = 20;
const RIVAL_SURGE2_MS = 2300;
/** How far past you the surge must carry CIRRUS before it switches sides, so it never flickers. */
const RIVAL_SWAP_HYSTERESIS = 6;
/** On tall phones the view crops the world sides; keep CIRRUS and its tag this far inside the visible edge. */
const RIVAL_EDGE_ROOM = 46;

interface RivalTrace {
  frame: number;
  y: number;
  vy: number;
  alive: boolean;
  invuln: boolean;
  finished: boolean;
  score: number;
  coinValue: number;
  livesLeft: number;
}

export type SceneMode = 'idle' | 'attract' | 'ready' | 'running' | 'dying' | 'ended';

export interface VisualSettings {
  reducedMotion: boolean;
  dayNightCycle: boolean;
  haptics: boolean;
}

export interface Cosmetics {
  bird: string;
  theme: string;
  trail: string;
}

export interface RunEnd {
  summary: RunSummary;
  flapFrames: number[];
  endFrame: number;
  clientEnd: 'death' | 'finish' | 'quit';
}

export interface RivalState {
  name: string;
  score: number;
  coinValue: number;
  livesLeft: number;
  points: number;
  alive: boolean;
  finished: boolean;
}

export interface PrepareOptions {
  /** force a world theme (story levels each have their own world) */
  theme?: string;
}

export interface SceneCallbacks {
  onStart?: () => void;
  onLives?: (livesLeft: number, livesLost: number, change: 'lost' | 'gained' | 'full') => void;
  onRival?: (r: RivalState) => void;
  onScore?: (score: number) => void;
  onCoin?: (coinValue: number, collected: number, value: number) => void;
  onPhase?: (phase: SurvivalPhase, label: string) => void;
  onEnd?: (end: RunEnd) => void;
}

interface PipeView {
  topBody: Phaser.GameObjects.TileSprite;
  topCap: Phaser.GameObjects.Image;
  botBody: Phaser.GameObjects.TileSprite;
  botCap: Phaser.GameObjects.Image;
}

export class GameScene extends Phaser.Scene {
  private sim: FlightSim | null = null;
  private ghost: { sim: FlightSim; flaps: number[]; idx: number } | null = null;
  private rival: RivalPilot | null = null;
  private rivalBird!: Phaser.GameObjects.Sprite;
  private rivalTag!: Phaser.GameObjects.Text;
  private rivalFrames: string[] = [];
  /** Rival states by frame, oldest first: a little behind the player up to RIVAL_AHEAD_FRAMES in front. */
  private rivalTrail: RivalTrace[] = [];
  /** Hit effects (by rival frame) waiting until the drawn rival reaches them. */
  private rivalFx: { at: number; y: number; death: boolean }[] = [];
  /** Where CIRRUS is drawn relative to the player, world px: + ahead, - behind (eased). */
  private rivalOffset = RIVAL_LEAD_MIN;
  /** Which side CIRRUS is on (1 ahead, -1 behind); kept while the points are level. */
  private rivalSide = 1;
  /** Last rival state sent to the HUD, to send only changes. */
  private rivalHudKey = '';
  private cropLeft = 0;
  private cropCheckedAt = 0;
  private themeOverride: string | null = null;
  private mode: SceneMode = 'idle';
  private paused = false;
  private acc = 0;
  private flapQueued = 0;
  private cb: SceneCallbacks = {};
  private cos: Cosmetics = { bird: 'sunny', theme: 'meadow', trail: 'none' };
  private vis: VisualSettings = { reducedMotion: false, dayNightCycle: true, haptics: true };
  private tex!: ThemeTextures;
  private worldTime = 0;
  private scroll = 0;
  private prevScroll = 0;
  private endTimer = 0;
  private attractRestart = 0;
  /** Development only: let the autopilot play real runs (used for end-to-end testing). */
  devAutopilot = false;

  // display objects
  private skyDay!: Phaser.GameObjects.Image;
  private skyNight!: Phaser.GameObjects.Image;
  private stars!: Phaser.GameObjects.Image;
  private layers: Phaser.GameObjects.TileSprite[] = [];
  private clouds: Array<{ img: Phaser.GameObjects.Image; speed: number }> = [];
  private ground!: Phaser.GameObjects.TileSprite;
  private nightShade!: Phaser.GameObjects.Rectangle;
  private fog!: Phaser.GameObjects.Image;
  private heavyShade!: Phaser.GameObjects.Rectangle;
  private bird!: Phaser.GameObjects.Sprite;
  private ghostBird!: Phaser.GameObjects.Sprite;
  private pipes = new Map<number, PipeView>();
  private pipePool: PipeView[] = [];
  private coins = new Map<number, Phaser.GameObjects.Image>();
  private coinPool: Phaser.GameObjects.Image[] = [];
  private birdFrames: string[] = [];
  private flapAnim = 0;
  private birdAngle = 0;

  private trail: Phaser.GameObjects.Particles.ParticleEmitter | null = null;
  private ambient: Phaser.GameObjects.Particles.ParticleEmitter | null = null;
  private phaseFx: Phaser.GameObjects.Particles.ParticleEmitter | null = null;
  private feathers: Phaser.GameObjects.Particles.ParticleEmitter | null = null;
  private sparkles!: Phaser.GameObjects.Particles.ParticleEmitter;
  private lightningTimer = 0;
  private phaseVisual = 'clear';

  constructor() {
    super('game');
  }

  create() {
    const cam = this.cameras.main;
    cam.setZoom(TEX_SCALE);
    cam.centerOn(240, 400);
    cam.setRoundPixels(false);
    ensureCommon(this);

    this.skyDay = this.add.image(0, 0, '__WHITE').setOrigin(0).setDepth(0);
    this.skyNight = this.add.image(0, 0, '__WHITE').setOrigin(0).setDepth(0.5).setAlpha(0);
    this.stars = this.add.image(0, 0, 'stars').setOrigin(0).setDepth(1).setAlpha(0);
    for (let i = 0; i < 3; i++) this.layers.push(this.add.tileSprite(0, 0, 480, LAYER_H, '__WHITE').setOrigin(0).setDepth(3 + i));
    for (let i = 0; i < 6; i++) {
      const img = this.add.image(Phaser.Math.Between(0, 520), Phaser.Math.Between(50, 380), '__WHITE').setDepth(2);
      this.clouds.push({ img, speed: 0.08 + Math.random() * 0.16 });
    }
    this.ground = this.add.tileSprite(0, GROUND_Y, 480, 800 - GROUND_Y, '__WHITE').setOrigin(0).setDepth(15);
    this.nightShade = this.add.rectangle(240, 400, 480, 800, 0x0a0a30, 0).setDepth(16);
    this.heavyShade = this.add.rectangle(240, 400, 480, 800, 0x1a1030, 0).setDepth(16.5);
    this.fog = this.add.image(0, 0, 'fog').setOrigin(0).setDepth(17).setAlpha(0);
    this.add.image(0, 0, 'vignette').setOrigin(0).setDepth(30).setAlpha(0.6);

    this.ghostBird = this.add.sprite(BIRD_X, 380, '__WHITE').setOrigin(BIRD_ORIGIN_X, BIRD_ORIGIN_Y).setScale(BIRD_SCALE).setDepth(19).setAlpha(0).setTint(0xd8ecff);
    this.rivalBird = this.add.sprite(BIRD_X, 380, '__WHITE').setOrigin(BIRD_ORIGIN_X, BIRD_ORIGIN_Y).setScale(BIRD_SCALE).setDepth(19.5).setVisible(false);
    this.rivalTag = this.add
      .text(BIRD_X, 340, 'AI', { fontFamily: 'Fredoka Variable, system-ui, sans-serif', fontSize: '13px', fontStyle: '700', color: '#ffffff', backgroundColor: '#6c4bd8', padding: { x: 5, y: 1 }, resolution: 2 })
      .setOrigin(0.5)
      .setDepth(26)
      .setVisible(false);
    this.bird = this.add.sprite(BIRD_X, 380, '__WHITE').setOrigin(BIRD_ORIGIN_X, BIRD_ORIGIN_Y).setScale(BIRD_SCALE).setDepth(20).setVisible(false);
    this.sparkles = this.add.particles(0, 0, 'p:spark', {
      emitting: false,
      lifespan: 520,
      speed: { min: 60, max: 170 },
      scale: { start: 0.7, end: 0 },
      alpha: { start: 1, end: 0 },
      tint: [0xfff3a0, 0xffffff, 0xffc832],
      blendMode: 'ADD',
    });
    this.sparkles.setDepth(22);

    this.applyCosmetics();
    this.game.events.emit('scene-ready');

    this.events.on(Phaser.Scenes.Events.SLEEP, () => sound.suspend());
    this.events.on(Phaser.Scenes.Events.WAKE, () => sound.resume());
  }

  // ---------------------------------------------------------------- API (controller)

  setCosmetics(c: Cosmetics) {
    this.cos = { ...c };
    if (this.sys.isActive() || this.sys.isSleeping()) this.applyCosmetics();
  }

  setVisuals(v: VisualSettings) {
    this.vis = { ...v };
    if (this.ambient) this.ambient.setVisible(!v.reducedMotion);
  }

  /** Background autopilot used behind the home screen. */
  attract() {
    this.cb = {};
    this.paused = false;
    this.setRival(null);
    this.setThemeOverride(null);
    this.startSim(buildModeConfig('classic'), (Math.random() * 2 ** 31) >>> 0);
    this.mode = 'attract';
    this.bird.setVisible(true);
    this.ghost = null;
    this.ghostBird.setAlpha(0);
  }

  /** Prepare a run: world is visible, bird hovers until the first flap. */
  prepare(cfg: ModeConfig, seed: number, cb: SceneCallbacks, ghostFlaps: number[] | null, opts: PrepareOptions = {}) {
    this.cb = cb;
    this.paused = false;
    this.setThemeOverride(opts.theme ?? null);
    this.startSim(cfg, seed);
    this.setRival(cfg.rival ? new RivalPilot(cfg, seed) : null);
    this.mode = 'ready';
    this.bird.setVisible(true);
    this.ghost = ghostFlaps && ghostFlaps.length ? { sim: new FlightSim(cfg, seed), flaps: ghostFlaps, idx: 0 } : null;
    this.ghostBird.setAlpha(this.ghost ? 0.42 : 0);
  }

  flap() {
    if (this.paused) return;
    if (this.mode === 'ready') {
      this.mode = 'running';
      this.acc = 0;
      this.cb.onStart?.();
    }
    if (this.mode === 'running') this.flapQueued = 4; // buffered for a few ticks if still on cooldown
  }

  setPaused(p: boolean) {
    if (this.mode !== 'running' && this.mode !== 'ready') return;
    this.paused = p;
    this.acc = 0;
  }

  get isPaused() {
    return this.paused;
  }

  get currentMode() {
    return this.mode;
  }

  /** frames flown in the current run (60 per second of play; stops while paused) */
  get frame() {
    return this.mode === 'idle' || this.mode === 'attract' ? 0 : (this.sim?.frame ?? 0);
  }

  quit() {
    if (!this.sim) return;
    if (this.mode === 'running' || this.mode === 'ready') {
      if (this.mode === 'ready') {
        // never started: nothing to submit
        this.mode = 'ended';
        return;
      }
      this.sim.quit();
      this.paused = false;
      this.finish('quit');
    }
  }

  stopToIdle() {
    this.mode = 'idle';
    this.cb = {};
    this.bird.setVisible(false);
    this.setRival(null);
  }

  private setThemeOverride(theme: string | null) {
    if (theme === this.themeOverride) return;
    this.themeOverride = theme;
    if (this.sys.isActive() || this.sys.isSleeping()) this.applyCosmetics();
  }

  private setRival(r: RivalPilot | null) {
    this.rival = r;
    this.rivalTrail = [];
    this.rivalFx = [];
    this.rivalOffset = RIVAL_LEAD_MIN;
    this.rivalSide = 1;
    this.rivalHudKey = '';
    this.rivalBird.setVisible(!!r).setAlpha(1);
    this.rivalTag.setVisible(!!r).setAlpha(1);
    if (r) {
      this.rivalTag.setText(`${r.sim.cfg.rival?.name ?? 'AI'} · AI`);
      this.rivalFrames = ensureBird(this, r.sim.cfg.rival?.bird ?? 'robo');
      this.rivalBird.setTexture(this.rivalFrames[1]!);
      this.recordRival();
      this.emitRival(this.rivalTrail[0]!);
      // run CIRRUS ahead now, while the level loads, so the first frame of the race doesn't stutter
      this.advanceRival(RIVAL_AHEAD_FRAMES);
    }
  }

  private advanceRival(toFrame: number) {
    const r = this.rival!;
    while (r.running && r.sim.frame < toFrame) {
      for (const e of r.step()) {
        if (e.type === 'lifeLost' || e.type === 'death') this.rivalFx.push({ at: r.sim.frame, y: r.sim.bird.y, death: e.type === 'death' });
      }
      this.recordRival();
    }
  }

  private recordRival() {
    const s = this.rival!.sim;
    this.rivalTrail.push({
      frame: s.frame,
      y: s.bird.y,
      vy: s.bird.vy,
      alive: s.alive,
      invuln: s.invuln > 0,
      finished: s.endReason === 'finish',
      score: s.score,
      coinValue: s.coinValue,
      livesLeft: s.livesLeft,
    });
  }

  private emitRival(e: RivalTrace) {
    this.cb.onRival?.({
      name: this.rival?.sim.cfg.rival?.name ?? 'AI',
      score: e.score,
      coinValue: e.coinValue,
      livesLeft: e.livesLeft,
      points: duelPoints({ score: e.score, coinValue: e.coinValue, completed: e.finished, livesLeft: e.livesLeft }),
      alive: e.alive,
      finished: e.finished,
    });
  }

  /** Keep CIRRUS's simulation RIVAL_AHEAD_FRAMES in front of the player's (called once per player tick). */
  private stepRival() {
    const r = this.rival;
    const sim = this.sim;
    if (!r || !sim) return;
    this.advanceRival(sim.frame + 1 + RIVAL_AHEAD_FRAMES);
    // keep only what can still be drawn behind the player (plus a margin)
    while (this.rivalTrail.length > 2 && this.rivalTrail[1]!.frame < sim.frame - 90) this.rivalTrail.shift();
  }

  /** CIRRUS's recorded state at a (fractional) frame of the course. */
  private rivalAt(frame: number): RivalTrace | null {
    const t = this.rivalTrail;
    if (!t.length) return null;
    if (frame <= t[0]!.frame) return t[0]!;
    for (let i = t.length - 1; i > 0; i--) {
      const a = t[i - 1]!, b = t[i]!;
      if (frame >= a.frame) {
        if (frame >= b.frame) return b;
        const k = (frame - a.frame) / Math.max(1e-6, b.frame - a.frame);
        // a respawn jumps the bird; don't slide it through the pipes
        const y = Math.abs(b.y - a.y) > 40 ? (k < 0.5 ? a.y : b.y) : a.y + (b.y - a.y) * k;
        return { ...(k < 0.5 ? a : b), y, vy: a.vy + (b.vy - a.vy) * k };
      }
    }
    return t[0]!;
  }

  /** The furthest CIRRUS may be drawn behind: RIVAL_LAG, or less when a tall phone crops the left of the world. */
  private rivalLag(): number {
    return Math.max(RIVAL_MIN_LAG, Math.min(RIVAL_LAG, BIRD_X - this.visibleLeft() - RIVAL_EDGE_ROOM));
  }

  /** World x of the left screen edge (0 unless a tall phone crops the world), measured from the layout twice a second. */
  private visibleLeft(): number {
    if (this.worldTime - this.cropCheckedAt < 500 && this.cropCheckedAt > 0) return this.cropLeft;
    this.cropCheckedAt = Math.max(1, this.worldTime);
    const canvas = this.game.canvas;
    const host = canvas?.parentElement;
    if (!canvas || !host) return (this.cropLeft = 0);
    const c = canvas.getBoundingClientRect(), h = host.getBoundingClientRect();
    this.cropLeft = c.width > 0 ? (Math.max(0, h.left - c.left) * WORLD_WIDTH) / c.width : 0;
    return this.cropLeft;
  }

  // ---------------------------------------------------------------- internals

  private applyCosmetics() {
    this.tex = ensureTheme(this, this.themeOverride ?? this.cos.theme);
    this.birdFrames = ensureBird(this, this.cos.bird);
    this.skyDay.setTexture(this.tex.skyDay);
    this.skyNight.setTexture(this.tex.skyNight);
    this.layers.forEach((l, i) => {
      l.setTexture(this.tex.layers[i]!);
      l.setTileScale(1 / 1.5, 1 / 1.5);
    });
    this.clouds.forEach((c, i) => {
      c.img.setTexture(this.tex.clouds[i % 3]!).setScale((0.6 + (i % 3) * 0.25) / TEX_SCALE);
      c.img.setAlpha(themeById(this.themeOverride ?? this.cos.theme).look.night ? 0.35 : 0.85);
    });
    this.ground.setTexture(this.tex.ground);
    this.ground.setTileScale(1 / TEX_SCALE, 1 / TEX_SCALE);
    this.bird.setTexture(this.birdFrames[1]!);
    this.ghostBird.setTexture(this.birdFrames[1]!);
    for (const v of [...this.pipes.values(), ...this.pipePool]) this.skinPipe(v);

    const look = birdById(this.cos.bird).look;
    this.feathers?.destroy();
    this.feathers = this.add.particles(0, 0, 'p:feather', {
      emitting: false,
      lifespan: 1100,
      speed: { min: 50, max: 190 },
      gravityY: 220,
      rotate: { min: 0, max: 360 },
      scale: { start: 0.9, end: 0.5 },
      alpha: { start: 1, end: 0 },
      tint: [look.body, look.wing, look.belly],
    });
    this.feathers.setDepth(21);

    const trail = trailById(this.cos.trail);
    this.trail?.destroy();
    this.trail = null;
    if (trail.look.kind !== 'none') {
      const kind = trailParticleKind(trail.look.kind);
      this.trail = this.add.particles(0, 0, `p:${kind}`, {
        emitting: false,
        frequency: kind === 'square' ? 16 : 45,
        lifespan: kind === 'square' ? 420 : 650,
        speedX: { min: -150, max: -90 },
        speedY: kind === 'ring' ? { min: -30, max: -5 } : { min: -18, max: 18 },
        scale: kind === 'square' ? { start: 1.3, end: 0.6 } : { start: 0.75, end: 0.1 },
        alpha: { start: 0.9, end: 0 },
        tint: trail.look.colors,
        blendMode: kind === 'spark' || trail.look.kind === 'embers' ? 'ADD' : 'NORMAL',
      });
      this.trail.setDepth(18);
    }
    this.setupAmbient();
    sound.setMusic(true, this.themeOverride ?? this.cos.theme);
  }

  private setupAmbient() {
    this.ambient?.destroy();
    const look = themeById(this.themeOverride ?? this.cos.theme).look;
    const base = { blendMode: 'NORMAL' as Phaser.BlendModes | string, emitting: true };
    let cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig;
    let key = 'p:dot';
    switch (look.ambient) {
      case 'pollen':
        cfg = { x: { min: 0, max: 480 }, y: { min: 100, max: 650 }, lifespan: 6000, speedX: { min: -30, max: -10 }, speedY: { min: -8, max: 8 }, scale: { min: 0.15, max: 0.35 }, alpha: { start: 0.8, end: 0 }, tint: [0xfff5b8, 0xffffff], frequency: 260 };
        break;
      case 'dust':
        cfg = { x: { min: 0, max: 480 }, y: { min: 200, max: 700 }, lifespan: 5000, speedX: { min: -60, max: -25 }, speedY: { min: -6, max: 6 }, scale: { min: 0.12, max: 0.3 }, alpha: { start: 0.6, end: 0 }, tint: [0xffd2a6, 0xffb27a], frequency: 220 };
        break;
      case 'rain':
        key = 'p:streak';
        cfg = { x: { min: 0, max: 600 }, y: -40, lifespan: 1100, speedX: -140, speedY: 760, rotate: 10, scale: { min: 0.35, max: 0.6 }, alpha: { min: 0.25, max: 0.5 }, tint: 0x9fd8ff, frequency: 28 };
        break;
      case 'snow':
        key = 'p:flake';
        cfg = { x: { min: 0, max: 560 }, y: -20, lifespan: 9000, speedX: { min: -50, max: -15 }, speedY: { min: 40, max: 90 }, rotate: { min: 0, max: 360 }, scale: { min: 0.3, max: 0.7 }, alpha: { min: 0.6, max: 0.95 }, frequency: 120 };
        break;
      case 'bubbles':
        key = 'p:ring';
        cfg = { x: { min: 0, max: 480 }, y: 720, lifespan: 7000, speedX: { min: -30, max: -10 }, speedY: { min: -90, max: -40 }, scale: { min: 0.3, max: 0.8 }, alpha: { start: 0.7, end: 0 }, tint: 0xbff6ff, frequency: 200 };
        break;
      case 'embers':
        cfg = { x: { min: 0, max: 520 }, y: 720, lifespan: 4500, speedX: { min: -50, max: -20 }, speedY: { min: -120, max: -50 }, scale: { start: 0.35, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xff7b1f, 0xffd166, 0xff3d00], frequency: 90 };
        base.blendMode = 'ADD';
        break;
      case 'stars':
        key = 'p:spark';
        cfg = { x: { min: 0, max: 480 }, y: { min: 0, max: 650 }, lifespan: 2200, speedX: { min: -12, max: -4 }, scale: { start: 0, end: 0.5, ease: 'Sine.easeInOut', yoyo: true } as unknown as number, alpha: { start: 1, end: 0 }, tint: [0xffffff, 0x7df9ff, 0xc8b6ff], frequency: 180 };
        base.blendMode = 'ADD';
        break;
    }
    this.ambient = this.add.particles(0, 0, key, { ...cfg!, ...base });
    this.ambient.setDepth(key === 'p:ring' || look.ambient === 'rain' || look.ambient === 'snow' ? 23 : 6);
    this.ambient.setVisible(!this.vis.reducedMotion);
  }

  private makePipeView(): PipeView {
    const v: PipeView = {
      topBody: this.add.tileSprite(0, 0, 84, 800, '__WHITE').setOrigin(0, 1).setDepth(10),
      topCap: this.add.image(0, 0, '__WHITE').setOrigin(0, 1).setDepth(10.5),
      botBody: this.add.tileSprite(0, 0, 84, 800, '__WHITE').setOrigin(0, 0).setDepth(10),
      botCap: this.add.image(0, 0, '__WHITE').setOrigin(0, 0).setDepth(10.5),
    };
    this.skinPipe(v);
    return v;
  }

  private skinPipe(v: PipeView) {
    v.topBody.setTexture(this.tex.pipeBody).setTileScale(1 / TEX_SCALE, 1 / TEX_SCALE);
    v.botBody.setTexture(this.tex.pipeBody).setTileScale(1 / TEX_SCALE, 1 / TEX_SCALE);
    v.topCap.setTexture(this.tex.pipeCap).setScale(1 / TEX_SCALE).setFlipY(true);
    v.botCap.setTexture(this.tex.pipeCap).setScale(1 / TEX_SCALE);
  }

  private clearWorld() {
    for (const v of this.pipes.values()) {
      for (const o of Object.values(v)) (o as Phaser.GameObjects.Components.Visible).setVisible(false);
      this.pipePool.push(v);
    }
    this.pipes.clear();
    for (const c of this.coins.values()) {
      c.setVisible(false);
      this.coinPool.push(c);
    }
    this.coins.clear();
  }

  private startSim(cfg: ModeConfig, seed: number) {
    this.clearWorld();
    this.sim = new FlightSim(cfg, seed);
    this.acc = 0;
    this.flapQueued = 0;
    this.endTimer = 0;
    this.birdAngle = 0;
    this.setPhaseVisual('clear');
    this.bird.setAlpha(1).setAngle(0);
  }

  private finish(clientEnd: RunEnd['clientEnd']) {
    const sim = this.sim!;
    const end: RunEnd = { summary: sim.summary(), flapFrames: sim.getFlapFrames(), endFrame: sim.frame, clientEnd };
    this.mode = clientEnd === 'death' ? 'dying' : 'ended';
    this.trail?.stop();
    this.cb.onEnd?.(end);
  }

  private handleEvents(events: SimEvent[]) {
    for (const e of events) {
      switch (e.type) {
        case 'flap':
          if (this.mode === 'running') {
            sound.play('flap');
            this.flapAnim = 0.001;
            if (!this.vis.reducedMotion) this.tweens.add({ targets: this.bird, scaleY: { from: BIRD_SCALE * 0.82, to: BIRD_SCALE }, scaleX: { from: BIRD_SCALE * 1.12, to: BIRD_SCALE }, duration: 140, ease: 'Quad.easeOut' });
          }
          break;
        case 'score':
          if (this.mode === 'running') {
            sound.play('score');
            this.cb.onScore?.(e.score);
          }
          break;
        case 'lifeLost':
          if (this.mode !== 'running') break;
          sound.play('hit');
          vibrate([40, 30, 40], this.vis.haptics);
          this.feathers?.explode(10, BIRD_X, this.sim!.bird.y);
          if (!this.vis.reducedMotion) {
            this.cameras.main.shake(200, 0.01);
            this.cameras.main.flash(120, 255, 120, 140);
          }
          this.floatText(e.livesLeft === 1 ? 'Last life!' : '-1 life', BIRD_X + 30, this.sim!.bird.y - 30, '#ff6b8b');
          this.cb.onLives?.(e.livesLeft, this.sim!.livesLost, 'lost');
          break;
        case 'heart':
          if (this.mode !== 'running') break;
          sound.play(e.gained ? 'unlock' : 'gem');
          if (!this.vis.reducedMotion) this.sparkles.explode(14, e.x, e.y);
          this.floatText(e.gained ? '+1 life' : 'Lives full', e.x, e.y - 12, '#ff8fab');
          this.cb.onLives?.(e.livesLeft, this.sim!.livesLost, e.gained ? 'gained' : 'full');
          break;
        case 'coin': {
          const sim = this.sim!;
          if (this.mode === 'running') {
            sound.play(e.value > 1 ? 'gem' : 'coin');
            this.cb.onCoin?.(sim.coinValue, sim.coinsCollected, e.value);
          }
          if (!this.vis.reducedMotion) this.sparkles.explode(e.value > 1 ? 16 : 8, e.x, e.y);
          this.floatText(`+${e.value}`, e.x, e.y - 10, e.value > 1 ? '#7df9ff' : '#ffe066');
          break;
        }
        case 'phase': {
          const info = SURVIVAL_PHASES[e.phase];
          this.setPhaseVisual(info.visual);
          if (this.mode === 'running') {
            sound.play('phase');
            this.cb.onPhase?.(e.phase, info.label);
          }
          break;
        }
        case 'death':
          if (this.mode === 'attract') {
            this.attractRestart = 900;
            this.mode = 'dying';
            break;
          }
          sound.play('hit');
          vibrate([40, 30, 60], this.vis.haptics);
          this.feathers?.explode(14, BIRD_X, this.sim!.bird.y);
          if (!this.vis.reducedMotion) {
            this.cameras.main.shake(260, 0.012);
            this.cameras.main.flash(140, 255, 255, 255);
          }
          this.time.delayedCall(220, () => sound.play('fall'));
          this.finish('death');
          break;
        case 'finish':
          if (this.mode === 'running') {
            sound.play('levelup');
            if (!this.vis.reducedMotion) {
              for (let i = 0; i < 4; i++) this.time.delayedCall(i * 160, () => this.sparkles.explode(24, 160 + Math.random() * 200, 200 + Math.random() * 300));
            }
            this.finish('finish');
          }
          break;
      }
    }
  }

  private floatText(text: string, x: number, y: number, color: string) {
    const t = this.add
      .text(x, y, text, { fontFamily: 'Fredoka Variable, system-ui, sans-serif', fontSize: '20px', fontStyle: '700', color, stroke: '#1d1b2f', strokeThickness: 5, resolution: 2 })
      .setOrigin(0.5)
      .setDepth(25);
    this.tweens.add({ targets: t, y: y - (this.vis.reducedMotion ? 0 : 34), alpha: 0, duration: 700, ease: 'Quad.easeOut', onComplete: () => t.destroy() });
  }

  private setPhaseVisual(visual: string) {
    this.phaseVisual = visual;
    this.phaseFx?.destroy();
    this.phaseFx = null;
    const rm = this.vis.reducedMotion;
    this.tweens.add({ targets: this.fog, alpha: visual === 'fog' ? 1 : 0, duration: 900 });
    this.tweens.add({ targets: this.heavyShade, fillAlpha: visual === 'heavy' ? 0.18 : visual === 'storm' ? 0.22 : 0, duration: 900 });
    let cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig | null = null;
    let key = 'p:streak';
    switch (visual) {
      case 'windUp':
        cfg = { x: { min: 0, max: 480 }, y: 820, lifespan: 1400, speedY: { min: -520, max: -380 }, speedX: -60, scale: { min: 0.3, max: 0.6 }, alpha: { start: 0.5, end: 0 }, frequency: rm ? 160 : 40 };
        break;
      case 'windDown':
        cfg = { x: { min: 0, max: 480 }, y: -40, lifespan: 1400, speedY: { min: 380, max: 520 }, speedX: -60, scale: { min: 0.3, max: 0.6 }, alpha: { start: 0.5, end: 0 }, frequency: rm ? 160 : 40 };
        break;
      case 'light':
        key = 'p:dot';
        cfg = { x: { min: 0, max: 480 }, y: 720, lifespan: 4000, speedY: { min: -90, max: -40 }, speedX: -30, scale: { min: 0.2, max: 0.4 }, alpha: { start: 0.7, end: 0 }, tint: 0xe8f6ff, frequency: rm ? 300 : 90 };
        break;
      case 'surge':
        cfg = { x: 500, y: { min: 20, max: 700 }, lifespan: 500, speedX: { min: -1400, max: -1000 }, rotate: 90, scale: { min: 0.4, max: 0.8 }, alpha: { start: 0.6, end: 0 }, frequency: rm ? 120 : 30 };
        break;
      case 'storm':
        cfg = { x: { min: 0, max: 640 }, y: -40, lifespan: 900, speedX: -260, speedY: 900, rotate: 16, scale: { min: 0.4, max: 0.7 }, alpha: { min: 0.3, max: 0.55 }, tint: 0xb6dcff, frequency: rm ? 60 : 14 };
        break;
    }
    if (cfg) {
      this.phaseFx = this.add.particles(0, 0, key, cfg);
      this.phaseFx.setDepth(24);
    }
  }

  // ---------------------------------------------------------------- loop

  update(_time: number, delta: number) {
    const dt = Math.min(delta, 100);
    if (!this.sim || this.mode === 'idle') return;
    const sim = this.sim;

    if (this.mode === 'running' && !this.paused) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP_MS && steps < 6 && this.mode === 'running') {
        if (import.meta.env.DEV && this.devAutopilot && autopilot(sim, 1)) this.flapQueued = 1;
        const wantFlap = this.flapQueued > 0 && sim.canFlap();
        if (this.flapQueued > 0) this.flapQueued = wantFlap ? 0 : this.flapQueued - 1;
        this.prevScroll = this.scroll;
        this.scroll += sim.speed;
        this.stepGhost();
        this.stepRival();
        const events = sim.step(wantFlap);
        this.handleEvents(events);
        if (this.mode === 'running' && sim.endReason === 'timeout') this.finish('death');
        this.acc -= STEP_MS;
        steps++;
      }
      if (steps === 6) this.acc = 0;
    } else if (this.mode === 'attract') {
      this.acc += dt;
      while (this.acc >= STEP_MS) {
        this.prevScroll = this.scroll;
        this.scroll += sim.speed;
        this.handleEvents(sim.step(autopilot(sim, 0.985)));
        this.acc -= STEP_MS;
      }
    } else if (this.mode === 'ready' && !this.paused) {
      // the world keeps scrolling gently; the bird hovers
      this.prevScroll = this.scroll;
      this.scroll += (sim.cfg.pipeSpeed * dt) / STEP_MS;
      this.acc = 0;
    } else if (this.mode === 'dying') {
      this.acc += dt;
      while (this.acc >= STEP_MS) {
        sim.stepCorpse();
        this.acc -= STEP_MS;
      }
      if (this.attractRestart > 0) {
        this.attractRestart -= dt;
        if (this.attractRestart <= 0) this.attract();
      }
    }
    if (!this.paused) this.worldTime += dt;
    const alpha = this.mode === 'running' && !this.paused ? this.acc / STEP_MS : 1;
    this.renderWorld(alpha, dt);
  }

  private stepGhost() {
    const g = this.ghost;
    if (!g || !g.sim.running) return;
    const flap = g.idx < g.flaps.length && g.flaps[g.idx] === g.sim.frame;
    if (flap) g.idx++;
    g.sim.step(flap);
  }

  private renderWorld(alpha: number, dt: number) {
    const sim = this.sim!;
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    const scroll = this.mode === 'running' ? lerp(this.prevScroll, this.scroll) : this.scroll;
    const tileFactor = 1.5;
    this.layers[0]!.tilePositionX = scroll * 0.12 * tileFactor;
    this.layers[1]!.tilePositionX = scroll * 0.28 * tileFactor;
    this.layers[2]!.tilePositionX = scroll * 0.5 * tileFactor;
    this.ground.tilePositionX = scroll * TEX_SCALE;
    if (!this.paused) {
      for (const c of this.clouds) {
        c.img.x -= c.speed * (dt / STEP_MS) * (this.mode === 'dying' || this.mode === 'ended' ? 0.3 : 1);
        if (c.img.x < -90) {
          c.img.x = 560 + Math.random() * 80;
          c.img.y = 50 + Math.random() * 330;
        }
      }
    }

    // day / night
    const look = themeById(this.themeOverride ?? this.cos.theme).look;
    let night = look.night ? 0.35 : 0;
    if (this.vis.dayNightCycle) {
      const ph = ((this.worldTime / 1000) % DAY_CYCLE_S) / DAY_CYCLE_S;
      const raw = (1 - Math.cos(ph * Math.PI * 2)) / 2;
      night = Math.max(night, Math.min(1, Math.max(0, (raw - 0.2) / 0.6)));
    }
    this.skyNight.setAlpha(night);
    this.stars.setAlpha(Math.max(look.night ? 0.6 : 0, night));
    this.nightShade.setFillStyle(0x0a0a30, night * 0.26);
    if (this.phaseVisual === 'storm' && !this.vis.reducedMotion && this.mode === 'running' && !this.paused) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.cameras.main.flash(90, 220, 230, 255);
        this.lightningTimer = 3500 + Math.random() * 3000;
      }
    }

    // pipes
    const seen = new Set<number>();
    for (const p of sim.pipes) {
      seen.add(p.id);
      let v = this.pipes.get(p.id);
      if (!v) {
        v = this.pipePool.pop() ?? this.makePipeView();
        for (const o of Object.values(v)) (o as Phaser.GameObjects.Components.Visible).setVisible(true);
        this.pipes.set(p.id, v);
      }
      const x = this.mode === 'running' ? lerp(p.prevX, p.x) : p.x;
      const top = p.center - p.gap / 2;
      const bottom = p.center + p.gap / 2;
      const capH = 28;
      v.topCap.setPosition(x - 3, top);
      v.topBody.setPosition(x, top - capH);
      v.botCap.setPosition(x - 3, bottom);
      v.botBody.setPosition(x, bottom + capH);
      v.topCap.setDisplaySize(p.width + 6, capH);
      v.botCap.setDisplaySize(p.width + 6, capH);
    }
    for (const [id, v] of this.pipes) {
      if (!seen.has(id)) {
        for (const o of Object.values(v)) (o as Phaser.GameObjects.Components.Visible).setVisible(false);
        this.pipes.delete(id);
        this.pipePool.push(v);
      }
    }

    // coins
    const seenC = new Set<number>();
    const spin = Math.abs(Math.cos(this.worldTime / 260));
    for (const c of sim.coins) {
      if (c.taken) continue;
      seenC.add(c.id);
      let img = this.coins.get(c.id);
      if (!img) {
        img = this.coinPool.pop() ?? this.add.image(0, 0, 'coin').setDepth(11);
        img.setTexture(c.kind === 'heart' ? 'heartPickup' : c.value > 1 ? 'gem' : 'coin').setVisible(true);
        this.coins.set(c.id, img);
      }
      const x = this.mode === 'running' ? lerp(c.prevX, c.x) : c.x;
      const bob = this.vis.reducedMotion ? 0 : Math.sin(this.worldTime / 300 + c.id) * 2;
      img.setPosition(x, c.y + bob);
      if (c.kind === 'heart') img.setScale((1 + (this.vis.reducedMotion ? 0 : Math.sin(this.worldTime / 140) * 0.08)) / TEX_SCALE);
      else img.setScale((c.value > 1 ? 1 : 0.25 + spin * 0.75) / TEX_SCALE, 1 / TEX_SCALE);
    }
    for (const [id, img] of this.coins) {
      if (!seenC.has(id)) {
        img.setVisible(false);
        this.coins.delete(id);
        this.coinPool.push(img);
      }
    }

    // bird
    const b = sim.bird;
    let y = this.mode === 'running' ? lerp(b.prevY, b.y) : b.y;
    if (this.mode === 'ready') y = b.y + (this.vis.reducedMotion ? 0 : Math.sin(this.worldTime / 220) * 7);
    if (this.mode === 'dying' || this.mode === 'ended') y = lerp(b.prevY, b.y);
    this.bird.setPosition(BIRD_X, y);
    let target = 0;
    if (this.mode === 'running' || this.mode === 'attract' || this.mode === 'dying') {
      target = b.vy < 0 ? -22 : Math.min(80, -22 + b.vy * 9);
    }
    if (this.mode === 'dying' && !sim.alive) target = 88;
    this.birdAngle += (target - this.birdAngle) * Math.min(1, dt / 70);
    this.bird.setAngle(this.birdAngle);

    // wing animation
    let frame = 1;
    if (this.mode === 'ready' || this.mode === 'attract') frame = Math.floor(this.worldTime / 90) % 4;
    else if (this.mode === 'running') {
      if (this.flapAnim > 0) {
        this.flapAnim += dt;
        frame = this.flapAnim < 50 ? 2 : this.flapAnim < 100 ? 1 : this.flapAnim < 150 ? 0 : 1;
        if (this.flapAnim > 200) this.flapAnim = 0;
      } else frame = b.vy < -1 ? Math.floor(this.worldTime / 80) % 4 : 1;
    }
    const f = frame === 3 ? 1 : frame;
    this.bird.setTexture(this.birdFrames[f]!);
    // shield after losing a life: the bird blinks while it can't be hurt
    if (this.mode === 'running' && sim.invuln > 0) this.bird.setAlpha(Math.floor(this.worldTime / 90) % 2 ? 0.35 : 1);
    else if (this.mode === 'running' || this.mode === 'ready') this.bird.setAlpha(1);

    // the AI rival races you: drawn ahead while it leads on points, behind while you lead
    if (this.rival) {
      const racing = this.mode !== 'ready';
      // HUD: CIRRUS at the same point of the course as you
      const hud = this.rivalAt(sim.frame);
      if (hud) {
        const key = `${hud.score}|${hud.coinValue}|${hud.livesLeft}|${hud.alive}|${hud.finished}`;
        if (key !== this.rivalHudKey) {
          this.rivalHudKey = key;
          this.emitRival(hud);
        }
        // standing: pipes, coins and lives left, both sides counted the same way
        const lead = hud.score * 10 + hud.coinValue * 5 + hud.livesLeft * 25 - (sim.score * 10 + sim.coinValue * 5 + sim.livesLeft * 25);
        const pull = Math.max(-RIVAL_LEAD_PULL, Math.min(RIVAL_LEAD_PULL, lead * RIVAL_PX_PER_POINT));
        const t = this.worldTime;
        const surge =
          racing && !this.vis.reducedMotion
            ? RIVAL_SURGE * Math.sin((t / RIVAL_SURGE_MS) * Math.PI * 2) + RIVAL_SURGE2 * Math.sin((t / RIVAL_SURGE2_MS) * Math.PI * 2 + 1.3)
            : 0;
        // where the race puts it: + ahead of you, - behind; it overtakes when this crosses zero
        const pos = pull + surge;
        if (this.rivalSide > 0 && pos < -RIVAL_SWAP_HYSTERESIS) this.rivalSide = -1;
        else if (this.rivalSide < 0 && pos > RIVAL_SWAP_HYSTERESIS) this.rivalSide = 1;
        const dist = Math.max(RIVAL_MIN_GAP, Math.abs(pos));
        const target = this.rivalSide > 0 ? Math.min(RIVAL_LEAD_MAX, dist) : -Math.min(this.rivalLag(), dist);
        if (!this.paused) this.rivalOffset += (target - this.rivalOffset) * Math.min(1, dt / 650);
      }
      const rx = BIRD_X + this.rivalOffset;
      // draw CIRRUS where it really is on the course at that distance from you
      const playerFrame = this.mode === 'running' ? sim.frame - 1 + alpha : sim.frame;
      const drawnFrame = playerFrame + this.rivalOffset / Math.max(0.5, sim.speed);
      const at = racing ? this.rivalAt(drawnFrame) : null;
      const ry = at ? at.y : y + 30;
      const vy = at ? at.vy : 0;
      this.rivalBird.setPosition(rx, ry);
      this.rivalBird.setAngle(vy < 0 ? -20 : Math.min(70, -20 + vy * 8));
      this.rivalBird.setTexture(this.rivalFrames[vy < -1 ? Math.floor(this.worldTime / 80) % 3 : 1]!);
      let a = 0.9;
      if (at && !at.alive) a = Math.max(0, this.rivalBird.alpha - dt / 700);
      else if (at?.invuln) a = Math.floor(this.worldTime / 90) % 2 ? 0.25 : 0.9;
      else if (at?.finished) a = Math.max(0, this.rivalBird.alpha - dt / 900);
      this.rivalBird.setAlpha(a);
      // keep the name tag on screen even when a tall phone crops the left edge
      const tagX = Math.max(rx, this.visibleLeft() + this.rivalTag.width / 2 + 4);
      this.rivalTag.setPosition(tagX, ry + 27).setAlpha(Math.min(1, a + 0.15));
      // play hit effects when the drawn rival reaches the spot
      while (racing && this.rivalFx.length && this.rivalFx[0]!.at <= drawnFrame) {
        const fx = this.rivalFx.shift()!;
        if (!this.vis.reducedMotion) this.sparkles.explode(10, rx, fx.y);
        this.floatText(fx.death ? 'CIRRUS out!' : 'CIRRUS -1', rx + 30, fx.y - 24, '#c8b6ff');
      }
    }

    if (this.trail) {
      this.trail.setPosition(BIRD_X - 12, y + 4);
      const want = this.mode === 'running' && !this.paused && !this.vis.reducedMotion;
      if (want && !this.trail.emitting) this.trail.start();
      if (!want && this.trail.emitting) this.trail.stop();
    }

    // ghost
    if (this.ghost) {
      const gs = this.ghost.sim;
      const gy = this.mode === 'running' ? lerp(gs.bird.prevY, gs.bird.y) : gs.bird.y;
      this.ghostBird.setPosition(BIRD_X, this.mode === 'ready' ? y : gy);
      this.ghostBird.setAngle(gs.bird.vy < 0 ? -22 : Math.min(80, -22 + gs.bird.vy * 9));
      this.ghostBird.setTexture(this.birdFrames[gs.bird.vy < -1 ? Math.floor(this.worldTime / 80) % 3 : 1]!);
      if (!gs.alive && this.ghostBird.alpha > 0) this.ghostBird.setAlpha(Math.max(0, this.ghostBird.alpha - dt / 600));
    }

    // dying: notify end-of-fall
    if (this.mode === 'dying' && this.attractRestart <= 0) {
      this.endTimer += dt;
      if (this.endTimer > 1200) this.mode = 'ended';
    }
    void GROUND_Y;
  }
}
