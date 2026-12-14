/**
 * Procedural, original cartoon art drawn with the Canvas 2D API.
 * Used both by Phaser (as canvas textures) and by React (previews), so the
 * collection screens show exactly what flies in the game.
 */
import type { BirdSkin, Theme, Trail } from '@flappy/core';

export type Ctx2D = CanvasRenderingContext2D;
type BirdLook = BirdSkin['look'];
type ThemeLook = Theme['look'];

export const hex = (n: number, a = 1): string => {
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
};

/** Mix colour toward white (amt > 0) or black (amt < 0). */
export function shade(n: number, amt: number): number {
  const t = amt < 0 ? 0 : 255;
  const p = Math.abs(amt);
  const r = Math.round(((n >> 16) & 255) + (t - ((n >> 16) & 255)) * p);
  const g = Math.round(((n >> 8) & 255) + (t - ((n >> 8) & 255)) * p);
  const b = Math.round((n & 255) + (t - (n & 255)) * p);
  return (r << 16) | (g << 8) | b;
}

export function mix(a: number, b: number, t: number): number {
  const r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
  const g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
  const bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
  return (r << 16) | (g << 8) | bl;
}

const OUTLINE = '#1d1b2f';

/** Small deterministic RNG for decorative detail (never used by gameplay). */
export function artRng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function star(ctx: Ctx2D, x: number, y: number, r: number, points = 5, inner = 0.45) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 ? r * inner : r;
    const a = (Math.PI * i) / points - Math.PI / 2;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ------------------------------------------------------------------ bird

export const BIRD_TEX_W = 64;
export const BIRD_TEX_H = 56;

/**
 * Draw a bird facing right, centred in a 64x56 box (in units; caller scales).
 * frame: 0 = wings up, 1 = mid, 2 = down.
 */
export function drawBird(ctx: Ctx2D, look: BirdLook, frame: number, ox = 0, oy = 0) {
  const cx = ox + 30;
  const cy = oy + 30;
  const shape = look.shape;
  const rx = shape === 'sleek' ? 19.5 : shape === 'chubby' ? 18.5 : 17.5;
  const ry = shape === 'sleek' ? 14.5 : shape === 'chubby' ? 17 : 16;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // scarf tails behind body
  if (look.accessory === 'scarf') {
    ctx.fillStyle = hex(look.accent);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 5);
    ctx.quadraticCurveTo(cx - 20, cy + 2 + frame * 2, cx - 27, cy + 8 + frame * 2);
    ctx.lineTo(cx - 24, cy + 13 + frame);
    ctx.quadraticCurveTo(cx - 16, cy + 10, cx - 5, cy + 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // tail feathers
  ctx.fillStyle = hex(look.wing);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - rx + 4, cy - 3);
  ctx.lineTo(cx - rx - 9, cy - 8);
  ctx.quadraticCurveTo(cx - rx - 6, cy, cx - rx - 10, cy + 5);
  ctx.lineTo(cx - rx + 4, cy + 5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // body
  const g = ctx.createRadialGradient(cx - rx * 0.35, cy - ry * 0.45, 2, cx, cy, rx * 1.15);
  g.addColorStop(0, hex(shade(look.body, 0.35)));
  g.addColorStop(0.55, hex(look.body));
  g.addColorStop(1, hex(shade(look.body, -0.18)));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();

  // pattern (clipped to body)
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.clip();
  drawPattern(ctx, look, cx, cy, rx, ry);
  // belly
  const bg = ctx.createRadialGradient(cx + 4, cy + 8, 1, cx + 4, cy + 8, rx * 0.9);
  bg.addColorStop(0, hex(shade(look.belly, 0.25)));
  bg.addColorStop(1, hex(look.belly));
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.ellipse(cx + 5, cy + ry * 0.55, rx * 0.72, ry * 0.58, -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  // scarf band
  if (look.accessory === 'scarf') {
    ctx.fillStyle = hex(look.accent);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx + 5, cy + 7, 11, 4.2, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // cheek
  ctx.fillStyle = 'rgba(255,110,140,0.35)';
  ctx.beginPath();
  ctx.ellipse(cx + 9, cy + 4, 4, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // beak
  const bx = cx + rx - 3;
  ctx.fillStyle = hex(look.beak);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(bx - 2, cy - 4);
  ctx.quadraticCurveTo(bx + 11, cy - 3, bx + 12, cy + 1);
  ctx.quadraticCurveTo(bx + 6, cy + 2, bx - 2, cy + 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = hex(shade(look.beak, -0.15));
  ctx.beginPath();
  ctx.moveTo(bx - 1, cy + 2);
  ctx.quadraticCurveTo(bx + 7, cy + 3, bx + 9, cy + 4);
  ctx.quadraticCurveTo(bx + 4, cy + 7, bx - 1, cy + 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // eye
  const ex = cx + 7;
  const ey = cy - 6;
  if (look.accessory === 'goggles') {
    ctx.strokeStyle = hex(look.accent);
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(cx - rx + 2, cy - 7);
    ctx.lineTo(ex - 4, ey);
    ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.ellipse(ex, ey, 6.4, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = hex(look.eye);
  ctx.beginPath();
  ctx.ellipse(ex + 2.2, ey + 0.6, 3, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(ex + 3.2, ey - 1, 1.2, 0, Math.PI * 2);
  ctx.fill();

  if (look.accessory === 'goggles') {
    ctx.fillStyle = 'rgba(160,220,255,0.45)';
    ctx.strokeStyle = hex(shade(look.accent, -0.2));
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(ex, ey, 8, 8.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.ellipse(ex - 2.5, ey - 3, 2, 1.3, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  if (look.accessory === 'mask') {
    ctx.fillStyle = hex(look.accent);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy - 11);
    ctx.quadraticCurveTo(ex, ey - 9, ex + 9, ey - 3);
    ctx.lineTo(ex + 8, ey + 4);
    ctx.quadraticCurveTo(ex, ey - 1, cx - 7, cy - 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // eye hole re-drawn
    ctx.fillStyle = hex(look.eye);
    ctx.beginPath();
    ctx.ellipse(ex + 2, ey, 3.2, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(ex + 2.6, ey, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  drawHeadAccessory(ctx, look, cx, cy, rx, ry, frame);

  // wing (drawn last, over the body)
  const wingAngle = frame === 0 ? -0.75 : frame === 1 ? -0.05 : 0.6;
  const wx = cx - 5;
  const wy = cy + 2;
  ctx.save();
  ctx.translate(wx, wy);
  ctx.rotate(wingAngle);
  const wg = ctx.createLinearGradient(-12, -6, 12, 6);
  wg.addColorStop(0, hex(shade(look.wing, 0.25)));
  wg.addColorStop(1, hex(shade(look.wing, -0.15)));
  ctx.fillStyle = wg;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(6, -3);
  ctx.quadraticCurveTo(-4, -9, -15, -3);
  ctx.quadraticCurveTo(-13, 1, -16, 4);
  ctx.quadraticCurveTo(-8, 8, 6, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = hex(shade(look.wing, -0.3), 0.8);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-3, -2);
  ctx.lineTo(-11, 0);
  ctx.moveTo(-2, 2);
  ctx.lineTo(-10, 4);
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawPattern(ctx: Ctx2D, look: BirdLook, cx: number, cy: number, rx: number, ry: number) {
  const acc = hex(shade(look.body, -0.22), 0.55);
  switch (look.pattern) {
    case 'stripes': {
      ctx.strokeStyle = acc;
      ctx.lineWidth = 3;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.arc(cx - 6 + i * 7, cy + 20, 26, Math.PI * 1.25, Math.PI * 1.5);
        ctx.stroke();
      }
      break;
    }
    case 'spots': {
      ctx.fillStyle = hex(shade(look.body, 0.4), 0.7);
      const pts = [[-9, -9, 3], [-2, -12, 2.2], [-13, 0, 2.6], [-5, -4, 1.8]] as const;
      for (const [dx, dy, r] of pts) {
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'stars': {
      ctx.fillStyle = hex(look.accent, 0.85);
      for (const [dx, dy, r] of [[-10, -6, 3.4], [-2, -12, 2.4], [-14, 4, 2.2], [2, -3, 1.6]] as const) {
        star(ctx, cx + dx, cy + dy, r, 4, 0.4);
        ctx.fill();
      }
      break;
    }
    case 'circuits': {
      ctx.strokeStyle = hex(look.accent, 0.75);
      ctx.fillStyle = hex(look.accent, 0.9);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - rx, cy - 4);
      ctx.lineTo(cx - 8, cy - 4);
      ctx.lineTo(cx - 4, cy - 10);
      ctx.lineTo(cx + 2, cy - 10);
      ctx.moveTo(cx - rx, cy + 4);
      ctx.lineTo(cx - 10, cy + 4);
      ctx.lineTo(cx - 6, cy + 9);
      ctx.stroke();
      for (const [x, y] of [[cx + 2, cy - 10], [cx - 6, cy + 9], [cx - 8, cy - 4]] as const) {
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'pixel': {
      const s = 4;
      for (let x = cx - rx; x < cx + rx; x += s) {
        for (let y = cy - ry; y < cy + ry; y += s) {
          const v = ((x * 7 + y * 13) | 0) % 5;
          if (v === 0) {
            ctx.fillStyle = hex(shade(look.body, 0.25), 0.6);
            ctx.fillRect(x, y, s, s);
          } else if (v === 1) {
            ctx.fillStyle = hex(shade(look.body, -0.15), 0.5);
            ctx.fillRect(x, y, s, s);
          }
        }
      }
      break;
    }
    default:
      break;
  }
}

function drawHeadAccessory(ctx: Ctx2D, look: BirdLook, cx: number, cy: number, rx: number, ry: number, frame: number) {
  const top = cy - ry;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.2;
  switch (look.accessory) {
    case 'crest': {
      ctx.fillStyle = hex(look.accent);
      for (const [dx, h, lean] of [[-4, 10, -0.5], [1, 13, -0.15], [6, 9, 0.3]] as const) {
        ctx.beginPath();
        ctx.moveTo(cx + dx - 3, top + 3);
        ctx.quadraticCurveTo(cx + dx + lean * 10 - 4, top - h * 0.6, cx + dx + lean * 8, top - h);
        ctx.quadraticCurveTo(cx + dx + lean * 4 + 3, top - h * 0.4, cx + dx + 3, top + 3);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'crown': {
      const gx = cx - 6;
      const gy = top - 9;
      const gg = ctx.createLinearGradient(gx, gy, gx, gy + 12);
      gg.addColorStop(0, '#fff3a3');
      gg.addColorStop(1, '#f0b400');
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.moveTo(gx - 7, gy + 12);
      ctx.lineTo(gx - 9, gy);
      ctx.lineTo(gx - 3, gy + 5);
      ctx.lineTo(gx + 1, gy - 3);
      ctx.lineTo(gx + 5, gy + 5);
      ctx.lineTo(gx + 11, gy);
      ctx.lineTo(gx + 9, gy + 12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = hex(look.accent);
      ctx.beginPath();
      ctx.arc(gx + 1, gy + 8, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'horn': {
      const hg = ctx.createLinearGradient(cx, top - 14, cx + 6, top + 2);
      hg.addColorStop(0, '#fff6c9');
      hg.addColorStop(1, hex(look.accent));
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.moveTo(cx + 1, top + 4);
      ctx.lineTo(cx + 9, top - 15);
      ctx.lineTo(cx + 10, top + 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + 4, top - 2);
      ctx.lineTo(cx + 9, top - 4);
      ctx.moveTo(cx + 6, top - 8);
      ctx.lineTo(cx + 9, top - 9);
      ctx.stroke();
      break;
    }
    case 'antenna': {
      ctx.beginPath();
      ctx.moveTo(cx - 2, top + 2);
      ctx.quadraticCurveTo(cx - 6, top - 8, cx - 3, top - 13);
      ctx.stroke();
      const glow = ctx.createRadialGradient(cx - 3, top - 14, 0, cx - 3, top - 14, 7);
      glow.addColorStop(0, hex(look.accent, 0.9));
      glow.addColorStop(1, hex(look.accent, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx - 3, top - 14, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hex(look.accent);
      ctx.beginPath();
      ctx.arc(cx - 3, top - 14, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'flame': {
      const fl = (dx: number, h: number, w: number) => {
        const fg = ctx.createLinearGradient(cx + dx, top - h, cx + dx, top + 4);
        fg.addColorStop(0, '#fff3a0');
        fg.addColorStop(0.5, hex(look.accent));
        fg.addColorStop(1, '#ff3d00');
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.moveTo(cx + dx - w, top + 4);
        ctx.quadraticCurveTo(cx + dx - w - 1, top - h * 0.5, cx + dx + (frame - 1) * 2, top - h);
        ctx.quadraticCurveTo(cx + dx + w + 2, top - h * 0.4, cx + dx + w, top + 4);
        ctx.closePath();
        ctx.fill();
      };
      fl(-6, 11, 4);
      fl(2, 16, 5);
      fl(8, 10, 3.5);
      break;
    }
    case 'halo': {
      ctx.strokeStyle = hex(look.accent);
      ctx.lineWidth = 3;
      ctx.shadowColor = hex(look.accent);
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.ellipse(cx, top - 6, 11, 3.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      break;
    }
    case 'bow': {
      ctx.fillStyle = hex(look.accent);
      const bx = cx - 4;
      const by = top + 1;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx - 10, by - 10, bx - 11, by + 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + 10, by - 10, bx + 11, by + 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bx, by, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'headphones': {
      ctx.strokeStyle = hex(shade(look.accent, -0.3));
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.arc(cx - 1, cy - 2, ry + 1, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      ctx.fillStyle = hex(look.accent);
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 2;
      roundRect(ctx, cx - 7, cy - 9, 9, 13, 4);
      ctx.fill();
      ctx.stroke();
      break;
    }
    default:
      break;
  }
}

// ------------------------------------------------------------------ sky & layers

export function drawSky(ctx: Ctx2D, w: number, h: number, top: number, bottom: number) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, hex(top));
  g.addColorStop(1, hex(bottom));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

export function drawStars(ctx: Ctx2D, w: number, h: number, seed = 7) {
  const r = artRng(seed);
  for (let i = 0; i < 140; i++) {
    const x = r() * w;
    const y = r() * h * 0.8;
    const s = r() < 0.08 ? 1.8 : r() < 0.4 ? 1.1 : 0.7;
    ctx.fillStyle = `rgba(255,255,255,${0.35 + r() * 0.6})`;
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Periodic noise across the width so layers tile seamlessly. */
function wave(x: number, w: number, terms: Array<[number, number, number]>): number {
  let v = 0;
  for (const [cycles, amp, phase] of terms) v += Math.sin((x / w) * Math.PI * 2 * cycles + phase) * amp;
  return v;
}

/**
 * Draw one parallax layer (depth 0 = far, 1 = mid, 2 = near) into a w x h canvas
 * whose bottom aligns with the ground line.
 */
export function drawLayer(ctx: Ctx2D, look: ThemeLook, depth: 0 | 1 | 2, w: number, h: number) {
  const color = depth === 0 ? look.far : depth === 1 ? look.mid : look.near;
  const r = artRng(look.skyline.length * 97 + depth * 13 + color);
  ctx.clearRect(0, 0, w, h);
  const base = h;
  const fillGrad = (top: number) => {
    const g = ctx.createLinearGradient(0, top, 0, h);
    g.addColorStop(0, hex(shade(color, 0.12)));
    g.addColorStop(1, hex(shade(color, -0.12)));
    return g;
  };
  switch (look.skyline) {
    case 'hills':
    case 'reef': {
      const amp = [38, 30, 22][depth]!;
      const off = [120, 80, 40][depth]!;
      ctx.fillStyle = fillGrad(base - off - amp);
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 4) {
        const y = base - off + wave(x, w, [[2, amp, depth], [5, amp * 0.4, 1.3], [9, amp * 0.15, 2.1]]);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
      if (look.skyline === 'hills' && depth > 0) {
        // trees / bushes
        for (let i = 0; i < (depth === 1 ? 14 : 10); i++) {
          const x = Math.floor(r() * w);
          const y = base - off + wave(x, w, [[2, amp, depth], [5, amp * 0.4, 1.3], [9, amp * 0.15, 2.1]]);
          const s = depth === 1 ? 10 + r() * 8 : 16 + r() * 10;
          ctx.fillStyle = hex(shade(color, -0.18));
          ctx.beginPath();
          ctx.arc(x, y - s * 0.4, s, 0, Math.PI * 2);
          ctx.arc(x + s * 0.8, y - s * 0.2, s * 0.75, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = hex(shade(color, 0.1), 0.6);
          ctx.beginPath();
          ctx.arc(x - s * 0.3, y - s * 0.7, s * 0.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (look.skyline === 'reef') {
        // seaweed and coral fans
        for (let i = 0; i < 12; i++) {
          const x = r() * w;
          const y = base - off + wave(x, w, [[2, amp, depth], [5, amp * 0.4, 1.3], [9, amp * 0.15, 2.1]]);
          const hgt = (20 + r() * 40) * (depth + 1) * 0.6;
          ctx.strokeStyle = hex(i % 2 ? shade(color, -0.25) : mix(color, look.pipe, 0.4));
          ctx.lineWidth = 3 + depth * 2;
          ctx.beginPath();
          ctx.moveTo(x, y + 4);
          ctx.quadraticCurveTo(x + 10, y - hgt * 0.5, x - 4, y - hgt);
          ctx.stroke();
        }
      }
      break;
    }
    case 'mesas': {
      const off = [150, 95, 45][depth]!;
      ctx.fillStyle = fillGrad(base - off - 60);
      ctx.beginPath();
      ctx.moveTo(0, h);
      let x = 0;
      let y = base - off;
      ctx.lineTo(0, y);
      while (x < w) {
        const run = 40 + r() * 90;
        const nx = Math.min(w, x + run);
        const target = x + run >= w ? base - off : base - off - (r() < 0.55 ? 30 + r() * 50 : r() * 12);
        ctx.lineTo(x + 8, target);
        ctx.lineTo(nx - 8, target);
        ctx.lineTo(nx, nx >= w ? base - off : target + (r() - 0.5) * 20);
        x = nx;
        y = target;
      }
      void y;
      ctx.lineTo(w, base - off);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
      // strata lines
      ctx.strokeStyle = hex(shade(color, 0.18), 0.35);
      ctx.lineWidth = 2;
      for (let k = 1; k < 4; k++) {
        ctx.beginPath();
        ctx.moveTo(0, base - off + k * 14);
        ctx.lineTo(w, base - off + k * 14);
        ctx.stroke();
      }
      break;
    }
    case 'city': {
      const off = [90, 50, 20][depth]!;
      let x = 0;
      while (x < w) {
        const bw = 30 + r() * (depth === 2 ? 70 : 50);
        const bh = off + 40 + r() * (depth === 0 ? 220 : depth === 1 ? 160 : 100);
        const bx = x;
        const realW = Math.min(bw, w - bx);
        ctx.fillStyle = fillGrad(base - bh);
        ctx.fillRect(bx, base - bh, realW - 3, bh);
        // windows
        const lit = [look.pipeLight, look.pipeAccent, 0xffe9a8];
        for (let wy = base - bh + 10; wy < base - 12; wy += 12) {
          for (let wx = bx + 5; wx < bx + realW - 10; wx += 9) {
            if (r() < 0.32) {
              ctx.fillStyle = hex(lit[Math.floor(r() * 3)]!, 0.35 + depth * 0.2);
              ctx.fillRect(wx, wy, 4, 5);
            }
          }
        }
        if (depth === 0 && r() < 0.3) {
          ctx.fillStyle = hex(look.pipeAccent, 0.8);
          ctx.fillRect(bx + realW / 2 - 1, base - bh - 18, 2, 18);
        }
        x += bw;
      }
      break;
    }
    case 'peaks': {
      const off = [110, 70, 30][depth]!;
      const n = [5, 7, 9][depth]!;
      for (let i = -1; i <= n; i++) {
        const px = (i / n) * w + r() * 30;
        const ph = off + 80 + r() * (depth === 0 ? 200 : 120);
        const pw = (w / n) * (1.1 + r() * 0.5);
        const draw = (sx: number) => {
          ctx.fillStyle = fillGrad(base - ph);
          ctx.beginPath();
          ctx.moveTo(sx - pw / 2, h);
          ctx.lineTo(sx, base - ph);
          ctx.lineTo(sx + pw / 2, h);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.92)';
          ctx.beginPath();
          ctx.moveTo(sx, base - ph);
          ctx.lineTo(sx - pw * 0.13, base - ph + ph * 0.25);
          ctx.lineTo(sx - pw * 0.04, base - ph + ph * 0.2);
          ctx.lineTo(sx + pw * 0.03, base - ph + ph * 0.27);
          ctx.lineTo(sx + pw * 0.13, base - ph + ph * 0.25);
          ctx.closePath();
          ctx.fill();
        };
        draw(px);
        if (px - pw / 2 < 0) draw(px + w);
        if (px + pw / 2 > w) draw(px - w);
      }
      break;
    }
    case 'volcano': {
      const off = [100, 60, 25][depth]!;
      if (depth === 0) {
        const vx = w * 0.62;
        const glow = ctx.createRadialGradient(vx, base - 260, 10, vx, base - 260, 150);
        glow.addColorStop(0, 'rgba(255,120,40,0.55)');
        glow.addColorStop(1, 'rgba(255,120,40,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = fillGrad(base - 260);
        ctx.beginPath();
        ctx.moveTo(vx - 260, h);
        ctx.lineTo(vx - 40, base - 260);
        ctx.lineTo(vx + 40, base - 260);
        ctx.lineTo(vx + 260, h);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,107,31,0.85)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(vx - 10, base - 258);
        ctx.quadraticCurveTo(vx - 30, base - 180, vx - 60, base - 100);
        ctx.moveTo(vx + 15, base - 258);
        ctx.quadraticCurveTo(vx + 25, base - 200, vx + 70, base - 120);
        ctx.stroke();
      }
      ctx.fillStyle = fillGrad(base - off - 40);
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 6) {
        const jag = (r() - 0.5) * 10;
        ctx.lineTo(x, base - off + wave(x, w, [[3, 26, depth], [7, 12, 0.7]]) + jag);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'planets': {
      const off = [80, 45, 18][depth]!;
      if (depth === 0) {
        const planet = (px: number, py: number, pr: number, c: number, ring: boolean) => {
          const pg = ctx.createRadialGradient(px - pr * 0.4, py - pr * 0.4, pr * 0.1, px, py, pr);
          pg.addColorStop(0, hex(shade(c, 0.4)));
          pg.addColorStop(1, hex(shade(c, -0.35)));
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(px, py, pr, 0, Math.PI * 2);
          ctx.fill();
          if (ring) {
            ctx.strokeStyle = hex(shade(c, 0.5), 0.7);
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.ellipse(px, py, pr * 1.8, pr * 0.45, -0.3, 0, Math.PI * 2);
            ctx.stroke();
          }
        };
        planet(w * 0.25, base - 420, 46, 0xb084ff, true);
        planet(w * 0.75, base - 300, 22, 0x7df9ff, false);
        planet(w * 0.55, base - 520, 12, 0xff9ec0, false);
      }
      ctx.fillStyle = fillGrad(base - off - 30);
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 4) ctx.lineTo(x, base - off + wave(x, w, [[4, 14, depth], [9, 6, 1.1]]));
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
      // craters
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = hex(shade(color, -0.25), 0.6);
        ctx.beginPath();
        ctx.ellipse(r() * w, base - off * 0.5 + r() * off * 0.4, 6 + r() * 10, 2 + r() * 3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }
}

export function drawCloud(ctx: Ctx2D, color: number, variant: number, w: number, h: number) {
  ctx.clearRect(0, 0, w, h);
  const r = artRng(variant * 31 + 5);
  const blobs = 5 + variant;
  ctx.fillStyle = hex(color, 0.92);
  for (let i = 0; i < blobs; i++) {
    const x = w * (0.18 + (0.64 * i) / (blobs - 1));
    const y = h * (0.6 - r() * 0.25);
    const rr = h * (0.22 + r() * 0.18);
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillRect(w * 0.15, h * 0.58, w * 0.7, h * 0.22);
  ctx.fillStyle = hex(shade(color, -0.12), 0.5);
  ctx.fillRect(w * 0.18, h * 0.72, w * 0.64, h * 0.08);
}

export function drawGround(ctx: Ctx2D, look: ThemeLook, w: number, h: number) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, hex(look.ground));
  g.addColorStop(1, hex(shade(look.ground, -0.3)));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const r = artRng(look.ground);
  // texture specks
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = hex(shade(look.ground, r() < 0.5 ? 0.12 : -0.15), 0.6);
    ctx.fillRect(Math.floor(r() * w), 16 + Math.floor(r() * (h - 18)), 3, 2);
  }
  // diagonal stripes for motion readability
  ctx.fillStyle = hex(shade(look.ground, 0.08), 0.5);
  for (let x = -h; x < w; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x, 14);
    ctx.lineTo(x + 12, 14);
    ctx.lineTo(x + 12 + h, h);
    ctx.lineTo(x + h, h);
    ctx.closePath();
    ctx.fill();
  }
  // top strip
  ctx.fillStyle = hex(look.groundTop);
  ctx.fillRect(0, 0, w, 12);
  ctx.fillStyle = hex(shade(look.groundTop, -0.25));
  ctx.fillRect(0, 12, w, 3);
  ctx.fillStyle = hex(shade(look.groundTop, 0.3));
  ctx.fillRect(0, 0, w, 3);
  if (look.pipeStyle === 'leafy') {
    ctx.fillStyle = hex(shade(look.groundTop, -0.15));
    for (let x = 4; x < w; x += 12) {
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x + 4, 18);
      ctx.lineTo(x + 8, 12);
      ctx.fill();
    }
  }
}

// ------------------------------------------------------------------ pipes

/** Vertically tileable pipe body, w x h. */
export function drawPipeBody(ctx: Ctx2D, look: ThemeLook, w: number, h: number) {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, hex(look.pipeDark));
  g.addColorStop(0.18, hex(look.pipe));
  g.addColorStop(0.32, hex(look.pipeLight));
  g.addColorStop(0.5, hex(look.pipe));
  g.addColorStop(0.9, hex(shade(look.pipeDark, 0.1)));
  g.addColorStop(1, hex(shade(look.pipeDark, -0.25)));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const r = artRng(look.pipe + 3);
  switch (look.pipeStyle) {
    case 'leafy': {
      ctx.strokeStyle = hex(shade(look.pipeDark, -0.1), 0.9);
      ctx.lineWidth = w * 0.05;
      ctx.beginPath();
      for (let y = 0; y <= h; y += 2) ctx.lineTo(w * 0.55 + Math.sin((y / h) * Math.PI * 4) * w * 0.25, y);
      ctx.stroke();
      for (let y = h / 8; y < h; y += h / 4) {
        const x = w * 0.55 + Math.sin((y / h) * Math.PI * 4) * w * 0.25;
        ctx.fillStyle = hex(look.pipeLight);
        ctx.beginPath();
        ctx.ellipse(x + w * 0.1, y, w * 0.11, w * 0.05, -0.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = hex(look.pipeAccent, 0.9);
        ctx.beginPath();
        ctx.arc(x - w * 0.08, y + h / 8, w * 0.03, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'stone': {
      ctx.strokeStyle = hex(look.pipeDark, 0.55);
      ctx.lineWidth = 2;
      const rows = 6;
      for (let i = 0; i < rows; i++) {
        const y = (i / rows) * h;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        const off = i % 2 ? w * 0.5 : w * 0.2;
        ctx.moveTo(off, y);
        ctx.lineTo(off, y + h / rows);
        ctx.moveTo(off + w * 0.5 > w ? off - w * 0.5 : off + w * 0.5, y);
        ctx.lineTo(off + w * 0.5 > w ? off - w * 0.5 : off + w * 0.5, y + h / rows);
        ctx.stroke();
      }
      ctx.fillStyle = hex(look.pipeAccent, 0.35);
      ctx.fillRect(w * 0.12, 0, w * 0.04, h);
      break;
    }
    case 'neon': {
      ctx.fillStyle = hex(look.pipe);
      ctx.fillRect(w * 0.08, 0, w * 0.84, h);
      ctx.shadowColor = hex(look.pipeLight);
      ctx.shadowBlur = w * 0.12;
      ctx.fillStyle = hex(look.pipeLight);
      ctx.fillRect(w * 0.08, 0, w * 0.04, h);
      ctx.fillRect(w * 0.88, 0, w * 0.04, h);
      ctx.shadowColor = hex(look.pipeAccent);
      ctx.fillStyle = hex(look.pipeAccent, 0.85);
      for (let y = h / 8; y < h; y += h / 4) ctx.fillRect(w * 0.3, y, w * 0.4, w * 0.03);
      ctx.shadowBlur = 0;
      break;
    }
    case 'ice': {
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      for (let i = 0; i < 5; i++) {
        const y = r() * h;
        ctx.beginPath();
        ctx.moveTo(w * 0.15, y);
        ctx.lineTo(w * 0.5, y - w * 0.3);
        ctx.lineTo(w * 0.85, y);
        ctx.lineTo(w * 0.5, y + w * 0.12);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillRect(w * 0.24, 0, w * 0.05, h);
      break;
    }
    case 'coral': {
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = hex(i % 3 ? shade(look.pipe, 0.2) : look.pipeDark, 0.6);
        ctx.beginPath();
        ctx.arc(w * (0.15 + r() * 0.7), r() * h, w * (0.04 + r() * 0.06), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'basalt': {
      ctx.strokeStyle = hex(look.pipeDark, 0.9);
      ctx.lineWidth = 2;
      for (const fx of [0.33, 0.66]) {
        ctx.beginPath();
        ctx.moveTo(w * fx, 0);
        ctx.lineTo(w * fx, h);
        ctx.stroke();
      }
      ctx.strokeStyle = hex(look.pipeAccent, 0.85);
      ctx.shadowColor = hex(look.pipeAccent);
      ctx.shadowBlur = 6;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let x = w * 0.5;
      ctx.moveTo(x, 0);
      for (let y = 0; y <= h; y += h / 8) {
        x = w * (0.4 + Math.sin((y / h) * Math.PI * 2) * 0.12);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
      break;
    }
    case 'metal': {
      ctx.strokeStyle = hex(look.pipeDark, 0.7);
      ctx.lineWidth = 2;
      for (let y = 0; y < h; y += h / 4) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        ctx.fillStyle = hex(look.pipeLight, 0.9);
        for (const fx of [0.15, 0.85]) {
          ctx.beginPath();
          ctx.arc(w * fx, y + h / 8, w * 0.025, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = hex(look.pipeAccent, 0.5);
      ctx.fillRect(w * 0.47, 0, w * 0.06, h);
      break;
    }
  }
}

/** Pipe cap (lip) facing down if flip=false (bottom of the top pipe). */
export function drawPipeCap(ctx: Ctx2D, look: ThemeLook, w: number, h: number) {
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, hex(look.pipeDark));
  g.addColorStop(0.2, hex(look.pipe));
  g.addColorStop(0.32, hex(look.pipeLight));
  g.addColorStop(0.55, hex(look.pipe));
  g.addColorStop(1, hex(shade(look.pipeDark, -0.25)));
  ctx.fillStyle = g;
  const rad = look.pipeStyle === 'neon' || look.pipeStyle === 'metal' ? h * 0.12 : h * 0.28;
  roundRect(ctx, 1, 1, w - 2, h - 2, rad);
  ctx.fill();
  ctx.strokeStyle = hex(shade(look.pipeDark, -0.35));
  ctx.lineWidth = Math.max(2, h * 0.07);
  ctx.stroke();
  if (look.pipeStyle === 'neon') {
    ctx.shadowColor = hex(look.pipeAccent);
    ctx.shadowBlur = h * 0.4;
    ctx.strokeStyle = hex(look.pipeAccent);
    ctx.lineWidth = h * 0.08;
    roundRect(ctx, h * 0.12, h * 0.12, w - h * 0.24, h - h * 0.24, rad);
    ctx.stroke();
    ctx.shadowBlur = 0;
  } else {
    ctx.fillStyle = hex(look.pipeAccent, look.pipeStyle === 'ice' ? 0.9 : 0.75);
    ctx.fillRect(w * 0.1, h * 0.38, w * 0.8, h * 0.12);
    if (look.pipeStyle === 'leafy') {
      for (let x = w * 0.08; x < w * 0.92; x += w * 0.14) {
        ctx.fillStyle = hex(look.pipeLight);
        ctx.beginPath();
        ctx.ellipse(x, h * 0.92, w * 0.06, h * 0.16, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (look.pipeStyle === 'ice') {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (let x = w * 0.12; x < w * 0.9; x += w * 0.16) {
        ctx.beginPath();
        ctx.moveTo(x - w * 0.03, h * 0.95);
        ctx.lineTo(x, h * 1.0);
        ctx.lineTo(x + w * 0.03, h * 0.95);
        ctx.fill();
      }
    }
  }
}

// ------------------------------------------------------------------ pickups & particles

/** Heart power-up: an extra life. A glowing pink heart in a soft bubble. */
export function drawHeartPickup(ctx: Ctx2D, s: number) {
  const c = s / 2;
  const glow = ctx.createRadialGradient(c, c, s * 0.1, c, c, s * 0.5);
  glow.addColorStop(0, 'rgba(255,190,210,0.9)');
  glow.addColorStop(1, 'rgba(255,120,160,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(c, c, s * 0.5, 0, Math.PI * 2);
  ctx.fill();
  const g = ctx.createLinearGradient(0, s * 0.2, 0, s * 0.85);
  g.addColorStop(0, '#ff8fb1');
  g.addColorStop(1, '#e0245e');
  ctx.fillStyle = g;
  ctx.strokeStyle = '#7a0f33';
  ctx.lineWidth = s * 0.06;
  ctx.beginPath();
  ctx.moveTo(c, s * 0.82);
  ctx.bezierCurveTo(s * 0.1, s * 0.52, s * 0.16, s * 0.16, c, s * 0.33);
  ctx.bezierCurveTo(s * 0.84, s * 0.16, s * 0.9, s * 0.52, c, s * 0.82);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.ellipse(s * 0.36, s * 0.36, s * 0.07, s * 0.05, -0.6, 0, Math.PI * 2);
  ctx.fill();
}

export function drawCoin(ctx: Ctx2D, s: number) {
  const c = s / 2;
  const g = ctx.createRadialGradient(c - s * 0.15, c - s * 0.15, s * 0.05, c, c, s * 0.5);
  g.addColorStop(0, '#fff6b0');
  g.addColorStop(0.6, '#ffc832');
  g.addColorStop(1, '#e08a00');
  ctx.fillStyle = g;
  ctx.strokeStyle = '#8a4b00';
  ctx.lineWidth = s * 0.07;
  ctx.beginPath();
  ctx.arc(c, c, s * 0.44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = s * 0.05;
  ctx.beginPath();
  ctx.arc(c, c, s * 0.32, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#fff2a0';
  star(ctx, c, c + s * 0.02, s * 0.2, 5, 0.45);
  ctx.fill();
  ctx.strokeStyle = '#c57200';
  ctx.lineWidth = s * 0.03;
  ctx.stroke();
}

export function drawGem(ctx: Ctx2D, s: number) {
  const c = s / 2;
  ctx.lineJoin = 'round';
  const g = ctx.createLinearGradient(0, 0, s, s);
  g.addColorStop(0, '#c9fbff');
  g.addColorStop(0.5, '#5ee7ff');
  g.addColorStop(1, '#7a5cff');
  ctx.fillStyle = g;
  ctx.strokeStyle = '#2a1d6e';
  ctx.lineWidth = s * 0.06;
  ctx.beginPath();
  ctx.moveTo(c, s * 0.08);
  ctx.lineTo(s * 0.88, s * 0.38);
  ctx.lineTo(c, s * 0.94);
  ctx.lineTo(s * 0.12, s * 0.38);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.moveTo(c, s * 0.14);
  ctx.lineTo(s * 0.66, s * 0.38);
  ctx.lineTo(c, s * 0.48);
  ctx.lineTo(s * 0.34, s * 0.38);
  ctx.closePath();
  ctx.fill();
}

export type ParticleKind = 'dot' | 'spark' | 'heart' | 'feather' | 'ring' | 'streak' | 'flake' | 'square';

export function drawParticle(ctx: Ctx2D, kind: ParticleKind, s: number) {
  const c = s / 2;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  switch (kind) {
    case 'dot': {
      const g = ctx.createRadialGradient(c, c, 0, c, c, c);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.8)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      break;
    }
    case 'spark':
      star(ctx, c, c, c * 0.95, 4, 0.28);
      ctx.fill();
      break;
    case 'heart':
      ctx.beginPath();
      ctx.moveTo(c, s * 0.85);
      ctx.bezierCurveTo(s * 0.05, s * 0.5, s * 0.15, s * 0.1, c, s * 0.3);
      ctx.bezierCurveTo(s * 0.85, s * 0.1, s * 0.95, s * 0.5, c, s * 0.85);
      ctx.fill();
      break;
    case 'feather':
      ctx.beginPath();
      ctx.ellipse(c, c, s * 0.42, s * 0.16, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(s * 0.18, s * 0.78);
      ctx.lineTo(s * 0.8, s * 0.24);
      ctx.stroke();
      break;
    case 'ring':
      ctx.lineWidth = s * 0.1;
      ctx.beginPath();
      ctx.arc(c, c, s * 0.38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath();
      ctx.arc(c - s * 0.13, c - s * 0.13, s * 0.08, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'streak': {
      const g = ctx.createLinearGradient(0, 0, 0, s);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(1, 'rgba(255,255,255,0.9)');
      ctx.fillStyle = g;
      ctx.fillRect(c - s * 0.04, 0, s * 0.08, s);
      break;
    }
    case 'flake':
      ctx.lineWidth = s * 0.08;
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const a = (Math.PI / 3) * i;
        ctx.beginPath();
        ctx.moveTo(c - Math.cos(a) * c * 0.85, c - Math.sin(a) * c * 0.85);
        ctx.lineTo(c + Math.cos(a) * c * 0.85, c + Math.sin(a) * c * 0.85);
        ctx.stroke();
      }
      break;
    case 'square':
      ctx.fillRect(s * 0.2, s * 0.2, s * 0.6, s * 0.6);
      break;
  }
}

export function trailParticleKind(kind: Trail['look']['kind']): ParticleKind {
  switch (kind) {
    case 'hearts':
      return 'heart';
    case 'bubbles':
      return 'ring';
    case 'sparkle':
    case 'stardust':
      return 'spark';
    case 'rainbow':
      return 'square';
    default:
      return 'dot';
  }
}

/** Small scene used for theme cards: sky, layers, a pipe pair and ground. */
export function drawThemePreview(ctx: Ctx2D, look: ThemeLook, w: number, h: number) {
  drawSky(ctx, w, h, look.skyTop, look.skyBottom);
  if (look.night) {
    ctx.save();
    ctx.globalAlpha = 0.7;
    drawStars(ctx, w, h, 3);
    ctx.restore();
  }
  const groundH = Math.round(h * 0.14);
  const layerH = h - groundH;
  for (const d of [0, 1, 2] as const) {
    const lc = document.createElement('canvas');
    lc.width = 960;
    lc.height = 800 - 88;
    const lctx = lc.getContext('2d')!;
    drawLayer(lctx, look, d, lc.width, lc.height);
    ctx.drawImage(lc, 0, 0, lc.width * 0.45, lc.height, 0, 0, w, layerH);
  }
  const pw = w * 0.17;
  const px = w * 0.62;
  const gapC = layerH * 0.5;
  const gap = layerH * 0.3;
  const body = document.createElement('canvas');
  body.width = 84;
  body.height = 256;
  drawPipeBody(body.getContext('2d')!, look, 84, 256);
  ctx.drawImage(body, px, 0, pw, gapC - gap / 2);
  ctx.drawImage(body, px, gapC + gap / 2, pw, layerH - gapC - gap / 2);
  const cap = document.createElement('canvas');
  cap.width = 96;
  cap.height = 34;
  drawPipeCap(cap.getContext('2d')!, look, 96, 34);
  const ch = pw * 0.35;
  ctx.drawImage(cap, px - pw * 0.07, gapC - gap / 2 - ch, pw * 1.14, ch);
  ctx.drawImage(cap, px - pw * 0.07, gapC + gap / 2, pw * 1.14, ch);
  const gc = document.createElement('canvas');
  gc.width = 96;
  gc.height = 88;
  drawGround(gc.getContext('2d')!, look, 96, 88);
  for (let x = 0; x < w; x += groundH * (96 / 88)) ctx.drawImage(gc, x, layerH, groundH * (96 / 88), groundH);
}
