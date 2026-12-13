import {
  ANIMAL_R,
  BOT_CAN_SHOOT_DIAGONALLY,
  ARENA_H,
  ARENA_W,
  BULLET_R,
  GUN_OFFSET,
  MAX_SHOT_RANGE,
  SPAWN_CLEAR,
  SPAWN_CLEAR_PLAYER,
} from './constants';

export interface Body {
  slot: number;
  x: number;
  y: number;
  facing: number;
}

/** The eight facing directions (same atan2 values the keyboard produces). */
export const DIRS: readonly number[] = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
].map(([x, y]) => Math.atan2(y!, x!));

/** Facing directions available for shooting (all 8, or only the 4 straight ones). */
export const allowedDirs = (diagonals: boolean): readonly number[] => (diagonals ? DIRS : DIRS.filter((_, i) => i % 2 === 0));

export interface AimOpts {
  diagonals?: boolean;
  maxRange?: number;
}

export const sameDir = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 1e-4;

/** Where a bullet leaves the blaster: ahead of the body and offset to the animal's right. */
export function muzzle(b: { x: number; y: number }, facing: number): { x: number; y: number } {
  const fx = Math.cos(facing);
  const fy = Math.sin(facing);
  return { x: b.x + fx * (ANIMAL_R + 14) - fy * GUN_OFFSET, y: b.y + fy * (ANIMAL_R + 14) + fx * GUN_OFFSET };
}

/** Distance along the shot if a bullet fired from `shooter` toward `facing` would hit `target`, else null. */
export function shotDistance(shooter: { x: number; y: number }, facing: number, target: { x: number; y: number }): number | null {
  const m = muzzle(shooter, facing);
  const dx = target.x - m.x;
  const dy = target.y - m.y;
  const forward = dx * Math.cos(facing) + dy * Math.sin(facing);
  const lateral = -dx * Math.sin(facing) + dy * Math.cos(facing);
  return forward > 0 && Math.abs(lateral) < ANIMAL_R + BULLET_R - 4 ? forward : null;
}

/** Best direction to turn to and shoot from where `self` stands: the nearest target it can actually hit. */
export function bestShot(
  self: Body,
  others: readonly Body[],
  { diagonals = BOT_CAN_SHOOT_DIAGONALLY, maxRange = MAX_SHOT_RANGE }: AimOpts = {},
): { angle: number; target: Body; dist: number } | null {
  let best: { angle: number; target: Body; dist: number } | null = null;
  for (const t of others) {
    for (const angle of allowedDirs(diagonals)) {
      const dist = shotDistance(self, angle, t);
      if (dist !== null && dist <= maxRange && (!best || dist < best.dist)) best = { angle, target: t, dist };
    }
  }
  return best;
}

export interface MovingBullet {
  slot: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** Will a foreign bullet hit `self` within `horizon` seconds? */
export function isThreatened(self: Body, bullets: readonly MovingBullet[], horizon = 0.45): boolean {
  for (const b of bullets) {
    if (b.slot === self.slot) continue;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp === 0) continue;
    const ux = b.vx / sp;
    const uy = b.vy / sp;
    const rx = self.x - b.x;
    const ry = self.y - b.y;
    const forward = rx * ux + ry * uy;
    const lateral = Math.abs(rx * uy - ry * ux);
    if (forward > 0 && forward / sp < horizon && lateral < ANIMAL_R + BULLET_R + 4) return true;
  }
  return false;
}

/**
 * Choose where a bot (re)appears. Never within reach of another animal (extra room around players),
 * prefers spots from which it can shoot someone and avoids lines of fire of others.
 */
export function pickSpot(
  slot: number,
  bodies: readonly Body[],
  playerSlots: ReadonlySet<number>,
  rnd: () => number = Math.random,
  { diagonals = BOT_CAN_SHOOT_DIAGONALLY, maxRange = MAX_SHOT_RANGE, attackBias = 4 }: AimOpts & { attackBias?: number } = {},
): { x: number; y: number } | null {
  const others = bodies.filter((b) => b.slot !== slot);
  const mx = ANIMAL_R + 16;
  let best: { x: number; y: number } | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < 40; i++) {
    const c = { x: mx + rnd() * (ARENA_W - 2 * mx), y: mx + rnd() * (ARENA_H - 2 * mx) };
    if (others.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < (playerSlots.has(o.slot) ? SPAWN_CLEAR_PLAYER : SPAWN_CLEAR))) continue;
    let score = rnd() * 1.5;
    if (bestShot({ slot, ...c, facing: 0 }, others, { diagonals, maxRange })) score += attackBias;
    for (const o of others) {
      const d = shotDistance(o, o.facing, c);
      if (d !== null && d < MAX_SHOT_RANGE) score -= 5;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Normally distributed random number (Box-Muller), clamped to at least `min`. */
export function gaussian(mean: number, sd: number, min = 0, rnd: () => number = Math.random): number {
  const u = 1 - rnd(); // (0, 1]
  const v = rnd();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return Math.max(min, mean + z * sd);
}
