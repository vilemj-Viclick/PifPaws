import type { Species } from '../../../shared/protocol';
import { ANIMAL_LOOK, ANIMAL_R, GUN_OFFSET } from './constants';

export interface DrawOpts {
  scale?: number;
  alpha?: number;
  /** draw the little blaster */
  gun?: boolean;
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function tri(ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void {
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.lineTo(cx, cy);
  ctx.closePath();
}

/**
 * Procedurally drawn, original cartoon animals (no external assets).
 * (x, y) is the centre, r the body radius, facing an angle in radians.
 */
export function drawAnimal(
  ctx: CanvasRenderingContext2D,
  species: Species,
  x: number,
  y: number,
  r: number,
  facing: number,
  opts: DrawOpts = {},
): void {
  const look = ANIMAL_LOOK[species];
  const { scale = 1, alpha = 1, gun = true } = opts;
  if (scale <= 0 || alpha <= 0) return;
  const fx = Math.cos(facing);
  const fy = Math.sin(facing);
  const lw = r * 0.1;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = look.dark;
  ctx.lineWidth = lw;

  // ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.95, r * 0.9, r * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();

  // --- parts behind the body ---
  if (species === 'squirrel') {
    ctx.fillStyle = look.color;
    ctx.beginPath();
    ctx.ellipse(-r * 0.85, -r * 0.25, r * 0.55, r * 0.95, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = look.light;
    ctx.beginPath();
    ctx.ellipse(-r * 1.0, -r * 0.75, r * 0.28, r * 0.35, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (species === 'hedgehog') {
    ctx.fillStyle = look.dark;
    for (let i = 0; i < 14; i++) {
      const a = Math.PI * 0.55 + (i / 13) * Math.PI * 1.9;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      tri(ctx, ca * r * 0.8 - sa * r * 0.16, sa * r * 0.8 + ca * r * 0.16, ca * r * 0.8 + sa * r * 0.16, sa * r * 0.8 - ca * r * 0.16, ca * r * 1.4, sa * r * 1.4);
      ctx.fill();
    }
  }

  // --- ears (behind head outline) ---
  ctx.fillStyle = look.color;
  if (species === 'cat') {
    for (const s of [-1, 1]) {
      tri(ctx, s * r * 0.25, -r * 0.8, s * r * 0.95, -r * 0.55, s * r * 0.7, -r * 1.35);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffb3c7';
      tri(ctx, s * r * 0.45, -r * 0.85, s * r * 0.8, -r * 0.7, s * r * 0.68, -r * 1.1);
      ctx.fill();
      ctx.fillStyle = look.color;
    }
  }
  if (species === 'squirrel' || species === 'hedgehog') {
    for (const s of [-1, 1]) {
      circle(ctx, s * r * 0.62, -r * 0.8, r * 0.28);
      ctx.fill();
      ctx.stroke();
    }
  }

  // --- body ---
  ctx.fillStyle = look.color;
  circle(ctx, 0, 0, r);
  ctx.fill();
  ctx.stroke();

  if (species === 'frog') {
    for (const s of [-1, 1]) {
      circle(ctx, s * r * 0.5, -r * 0.82, r * 0.36);
      ctx.fill();
      ctx.stroke();
    }
  }

  // belly / muzzle
  ctx.fillStyle = look.light;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.42, r * 0.62, r * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();

  // --- blaster, held off-centre on the animal's right-hand side ---
  if (gun) {
    ctx.save();
    ctx.rotate(facing);
    ctx.translate(0, GUN_OFFSET * (r / ANIMAL_R));
    ctx.fillStyle = '#3a3f4b';
    ctx.strokeStyle = '#1b1e26';
    ctx.lineWidth = lw * 0.8;
    ctx.beginPath();
    ctx.roundRect(r * 0.2, -r * 0.16, r * 1.1, r * 0.32, r * 0.1);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffcf33';
    ctx.fillRect(r * 0.4, -r * 0.08, r * 0.14, r * 0.16);
    // little paw gripping it
    ctx.fillStyle = look.color;
    ctx.strokeStyle = look.dark;
    ctx.lineWidth = lw * 0.7;
    circle(ctx, r * 0.35, -r * 0.02, r * 0.2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // --- face (eyes glance toward the facing direction) ---
  const ex = fx * r * 0.12;
  const ey = fy * r * 0.1;
  const eyeY = species === 'frog' ? -r * 0.82 : -r * 0.12;
  const eyeX = species === 'frog' ? r * 0.5 : r * 0.34;
  const eyeR = species === 'frog' ? r * 0.2 : r * 0.17;
  for (const s of [-1, 1]) {
    ctx.fillStyle = '#fff';
    circle(ctx, s * eyeX, eyeY, eyeR * 1.35);
    ctx.fill();
    ctx.fillStyle = '#16181f';
    circle(ctx, s * eyeX + ex, eyeY + ey, eyeR);
    ctx.fill();
    ctx.fillStyle = '#fff';
    circle(ctx, s * eyeX + ex - eyeR * 0.3, eyeY + ey - eyeR * 0.3, eyeR * 0.35);
    ctx.fill();
  }

  ctx.strokeStyle = '#2b1d1d';
  ctx.lineWidth = lw * 0.7;
  if (species === 'frog') {
    ctx.beginPath();
    ctx.arc(0, r * 0.12, r * 0.45, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else {
    ctx.fillStyle = species === 'cat' ? '#ff8fae' : '#2b1d1d';
    tri(ctx, -r * 0.1, r * 0.1, r * 0.1, r * 0.1, 0, r * 0.22);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, r * 0.22);
    ctx.quadraticCurveTo(-r * 0.12, r * 0.38, -r * 0.24, r * 0.3);
    ctx.moveTo(0, r * 0.22);
    ctx.quadraticCurveTo(r * 0.12, r * 0.38, r * 0.24, r * 0.3);
    ctx.stroke();
  }
  if (species === 'cat') {
    ctx.lineWidth = lw * 0.5;
    for (const s of [-1, 1]) {
      for (const dy of [-0.06, 0.1]) {
        ctx.beginPath();
        ctx.moveTo(s * r * 0.35, r * (0.2 + dy));
        ctx.lineTo(s * r * 0.95, r * (0.12 + dy * 2.4));
        ctx.stroke();
      }
    }
  }
  // blush
  ctx.fillStyle = 'rgba(255,120,140,0.35)';
  for (const s of [-1, 1]) {
    circle(ctx, s * r * 0.58, r * 0.14, r * 0.12);
    ctx.fill();
  }

  ctx.restore();
}

/** Round popping puff used for teleports, deaths and respawns. */
export function drawPoof(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, color: string): void {
  if (t < 0 || t > 1) return;
  ctx.save();
  ctx.globalAlpha = 1 - t;
  ctx.strokeStyle = color;
  ctx.lineWidth = 4 * (1 - t) + 1;
  circle(ctx, x, y, 12 + t * 34);
  ctx.stroke();
  ctx.fillStyle = color;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    circle(ctx, x + Math.cos(a) * (10 + t * 40), y + Math.sin(a) * (10 + t * 40), 4 * (1 - t) + 1);
    ctx.fill();
  }
  ctx.restore();
}
