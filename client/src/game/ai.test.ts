import { describe, expect, it } from 'vitest';
import { ANIMAL_R } from './constants';
import { DIRS, bestShot, isThreatened, muzzle, pickSpot, shotDistance } from './ai';

const body = (slot: number, x: number, y: number, facing = 0) => ({ slot, x, y, facing });

describe('bot aiming', () => {
  it('fires from an off-centre muzzle', () => {
    const m = muzzle({ x: 100, y: 100 }, 0);
    expect(m.y).toBeGreaterThan(100);
    expect(m.x).toBeGreaterThan(100 + ANIMAL_R);
  });

  it('hits only when the off-centre bullet line crosses the target', () => {
    // facing right: the bullet line is slightly below the shooter's centre
    expect(shotDistance({ x: 100, y: 100 }, 0, { x: 400, y: 112 })).not.toBeNull();
    expect(shotDistance({ x: 100, y: 100 }, 0, { x: 400, y: 70 })).toBeNull();
    expect(shotDistance({ x: 100, y: 100 }, 0, { x: 50, y: 112 })).toBeNull();
  });

  it('turns toward an aligned target and ignores unaligned ones', () => {
    const shot = bestShot(body(0, 100, 100), [body(1, 100, 112 + 300)]);
    expect(shot).not.toBeNull();
    expect(shot!.angle).toBeCloseTo(DIRS[2]!); // down
    expect(bestShot(body(0, 100, 100), [body(1, 300, 170)])).toBeNull();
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
