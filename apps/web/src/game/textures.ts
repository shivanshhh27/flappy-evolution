/** Builds Phaser canvas textures from the procedural art (cached per key). */
import type Phaser from 'phaser';
import { BIRD_SKINS, THEMES, TRAILS, type BirdSkin, type Theme, type Trail } from '@flappy/core';
import {
  BIRD_TEX_H,
  BIRD_TEX_W,
  drawBird,
  drawCloud,
  drawCoin,
  drawGem,
  drawHeartPickup,
  drawGround,
  drawLayer,
  drawParticle,
  drawPipeBody,
  drawPipeCap,
  drawSky,
  drawStars,
  type Ctx2D,
  type ParticleKind,
} from '../art/draw';

/** Textures are drawn at 2x and the camera is zoomed 2x, so art stays crisp on high-DPI screens. */
export const TEX_SCALE = 2;

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: Ctx2D) => void, scale = TEX_SCALE) {
  if (scene.textures.exists(key)) return key;
  const t = scene.textures.createCanvas(key, Math.ceil(w * scale), Math.ceil(h * scale));
  if (!t) return key;
  const ctx = t.getContext();
  ctx.save();
  ctx.scale(scale, scale);
  draw(ctx);
  ctx.restore();
  t.refresh();
  return key;
}

export const birdById = (id: string): BirdSkin => BIRD_SKINS.find((b) => b.id === id) ?? BIRD_SKINS[0]!;
export const themeById = (id: string): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0]!;
export const trailById = (id: string): Trail => TRAILS.find((t) => t.id === id) ?? TRAILS[0]!;

export function ensureBird(scene: Phaser.Scene, id: string): string[] {
  const skin = birdById(id);
  return [0, 1, 2].map((f) => canvasTex(scene, `bird:${skin.id}:${f}`, BIRD_TEX_W, BIRD_TEX_H, (ctx) => drawBird(ctx, skin.look, f)));
}

export interface ThemeTextures {
  skyDay: string;
  skyNight: string;
  layers: [string, string, string];
  ground: string;
  pipeBody: string;
  pipeCap: string;
  clouds: string[];
}

export const LAYER_W = 960;
export const LAYER_H = 712;

export function ensureTheme(scene: Phaser.Scene, id: string): ThemeTextures {
  const th = themeById(id);
  const l = th.look;
  const k = (s: string) => `theme:${th.id}:${s}`;
  return {
    skyDay: canvasTex(scene, k('skyDay'), 480, 800, (c) => drawSky(c, 480, 800, l.skyTop, l.skyBottom), 1),
    skyNight: canvasTex(scene, k('skyNight'), 480, 800, (c) => drawSky(c, 480, 800, l.nightSkyTop, l.nightSkyBottom), 1),
    layers: [0, 1, 2].map((d) => canvasTex(scene, k(`layer${d}`), LAYER_W, LAYER_H, (c) => drawLayer(c, l, d as 0 | 1 | 2, LAYER_W, LAYER_H), 1.5)) as [
      string,
      string,
      string,
    ],
    ground: canvasTex(scene, k('ground'), 96, 88, (c) => drawGround(c, l, 96, 88)),
    pipeBody: canvasTex(scene, k('pipeBody'), 84, 256, (c) => drawPipeBody(c, l, 84, 256)),
    pipeCap: canvasTex(scene, k('pipeCap'), 96, 34, (c) => drawPipeCap(c, l, 96, 34)),
    clouds: [0, 1, 2].map((v) => canvasTex(scene, k(`cloud${v}`), 140, 64, (c) => drawCloud(c, l.cloud, v, 140, 64))),
  };
}

export function ensureCommon(scene: Phaser.Scene) {
  canvasTex(scene, 'stars', 480, 800, (c) => drawStars(c, 480, 800), 1);
  canvasTex(scene, 'coin', 28, 28, (c) => drawCoin(c, 28));
  canvasTex(scene, 'gem', 30, 30, (c) => drawGem(c, 30));
  canvasTex(scene, 'heartPickup', 34, 34, (c) => drawHeartPickup(c, 34));
  const kinds: ParticleKind[] = ['dot', 'spark', 'heart', 'feather', 'ring', 'streak', 'flake', 'square'];
  for (const kind of kinds) {
    if (kind === 'streak') {
      canvasTex(scene, 'p:streak', 8, 40, (c) => {
        c.translate(-16, 0); // the streak is drawn centred in a 40-wide box
        drawParticle(c, 'streak', 40);
      });
    } else canvasTex(scene, `p:${kind}`, 16, 16, (c) => drawParticle(c, kind, 16));
  }
  canvasTex(scene, 'px', 4, 4, (c) => {
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 4, 4);
  });
  canvasTex(
    scene,
    'fog',
    480,
    800,
    (c) => {
      const g = c.createLinearGradient(0, 0, 480, 0);
      g.addColorStop(0, 'rgba(235,240,255,0)');
      g.addColorStop(0.45, 'rgba(235,240,255,0.25)');
      g.addColorStop(1, 'rgba(235,240,255,0.55)');
      c.fillStyle = g;
      c.fillRect(0, 0, 480, 800);
    },
    1,
  );
  canvasTex(
    scene,
    'vignette',
    480,
    800,
    (c) => {
      const g = c.createRadialGradient(240, 400, 200, 240, 400, 560);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,0.35)');
      c.fillStyle = g;
      c.fillRect(0, 0, 480, 800);
    },
    1,
  );
}
