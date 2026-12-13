import { describe, expect, it } from 'vitest';
import { ANIMAL_R, GUN_OFFSET } from './constants';
import { DIRS, bestShot, gaussian, isThreatened, muzzle, pickSpot, shotDistance } from './ai';

const body = (slot: number, x: number, y: number, facing = 0) => ({ slot, x, y, facing });

describe('bot aiming', () => {
  it('fires from an off-centre muzzle', () => {
    const m = muzzle({ x: 100, y: 100 }, 0);
    expect(Math.abs(m.y - 100)).toBeCloseTo(Math.abs(GUN_OFFSET)); // off-centre
    expect(m.x).toBeGreaterThan(100 + ANIMAL_R);
  });

  it('hits only when the off-centre bullet line crosses the target', () => {
    // facing right: the bullet line is offset to the side the gun is held
    expect(shotDistance({ x: 100, y: 100 }, 0, { x: 400, y: 100 + GUN_OFFSET })).not.toBeNull();
    expect(shotDistance({ x: 100, y: 100 }, 0, { x: 400, y: 100 - 3 * Math.abs(GUN_OFFSET) - 30 })).toBeNull();
    expect(shotDistance({ x: 100, y: 100 }, 0, { x: 50, y: 100 + GUN_OFFSET })).toBeNull();
  });

  it('turns toward an aligned target and ignores unaligned ones', () => {
    const shot = bestShot(body(0, 100, 100), [body(1, 100 - GUN_OFFSET, 400)]);
    expect(shot).not.toBeNull();
    expect(shot!.angle).toBeCloseTo(DIRS[2]!); // down
    expect(bestShot(body(0, 100, 100), [body(1, 300, 170)])).toBeNull();
  });
});

describe('diagonal shooting switch', () => {
  // target is on the down-right diagonal of the shooter (bullet line offset accounted for roughly)
  const shooter = body(0, 100, 100);
  const m = muzzle(shooter, DIRS[1]!);
  const target = body(1, m.x + 200, m.y + 200);

  it('can aim diagonally when allowed', () => {
    const shot = bestShot(shooter, [target], { diagonals: true });
    expect(shot?.angle).toBeCloseTo(DIRS[1]!);
  });

  it('never aims diagonally when disabled', () => {
    expect(bestShot(shooter, [target], { diagonals: false })).toBeNull();
    const straight = bestShot(shooter, [body(1, 100 - GUN_OFFSET, 400)], { diagonals: false });
    expect(straight!.angle).toBeCloseTo(DIRS[2]!);
  });
});

describe('bot safety', () => {
  it('detects incoming bullets', () => {
    const me = body(0, 300, 100);
    expect(isThreatened(me, [{ slot: 1, x: 200, y: 105, vx: 500, vy: 0 }])).toBe(true);
    expect(isThreatened(me, [{ slot: 1, x: 200, y: 200, vx: 500, vy: 0 }])).toBe(false);
    expect(isThreatened(me, [{ slot: 0, x: 200, y: 105, vx: 500, vy: 0 }])).toBe(false);
  });

  it('never teleports onto or next to a player', () => {
    const player = body(0, 480, 270);
    for (let i = 0; i < 300; i++) {
      const spot = pickSpot(1, [player, body(1, 50, 50)], new Set([0]));
      if (spot) expect(Math.hypot(spot.x - player.x, spot.y - player.y)).toBeGreaterThan(ANIMAL_R * 2 + 80);
    }
  });
});

describe('gaussian timing', () => {
  it('has the requested mean and standard deviation and never goes below the minimum', () => {
    const n = 20000;
    const xs = Array.from({ length: n }, () => gaussian(1000, 200, 0));
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
    expect(mean).toBeGreaterThan(980);
    expect(mean).toBeLessThan(1020);
    expect(sd).toBeGreaterThan(185);
    expect(sd).toBeLessThan(215);
    for (let i = 0; i < 2000; i++) expect(gaussian(100, 500, 50)).toBeGreaterThanOrEqual(50);
  });
});
