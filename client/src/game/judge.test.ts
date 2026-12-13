import { describe, expect, it } from 'vitest';
import { ANIMAL_R, BULLET_R, RESPAWN_MS } from './constants';
import { Judge, bulletPos, flightMs } from './judge';

const alive = (ts: number, x: number, y: number, ivUntil = 0) => ({ ts, x, y, alive: true, ivUntil });

function setup(victim: { x: number; y: number; alive?: boolean; ivUntil?: number } = { x: 500, y: 200 }) {
  const j = new Judge();
  j.addSample(0, alive(0, 100, 200)); // shooter
  j.addSample(1, { ts: 0, alive: true, ivUntil: 0, ...victim }); // victim, standing still
  return j;
}

describe('bullet flight is time based', () => {
  it('position depends only on the timestamp', () => {
    const j = new Judge();
    const b = j.addBullet('a', 0, 100, 100, 500, 0, 1000)!;
    expect(bulletPos(b, 1000).x).toBe(100);
    expect(bulletPos(b, 2000).x).toBe(600);
  });

  it('knows when it leaves the arena', () => {
    expect(flightMs(100, 100, 500, 0)).toBeCloseTo(((960 + 20 - 100) / 500) * 1000);
    expect(flightMs(100, 100, 0, -500)).toBeCloseTo(((100 + 20) / 500) * 1000);
  });
});

describe('judging', () => {
  it('kills a stationary animal in the path, at the right time and place', () => {
    const j = setup();
    j.addBullet('b1', 0, 120, 200, 500, 0, 0);
    const deaths = j.evaluate(2000);
    expect(deaths).toHaveLength(1);
    const d = deaths[0]!;
    expect(d).toMatchObject({ id: 'b1', victim: 1, killer: 0 });
    expect(d.x).toBe(500);
    // bullet reaches 500 - (R + BR) = 473 at t = (473-120)/500 s ~ 706 ms
    expect(d.ts).toBeGreaterThan(690);
    expect(d.ts).toBeLessThan(730);
  });

  it('misses an animal that is off the line', () => {
    const j = setup({ x: 500, y: 200 + ANIMAL_R + BULLET_R + 10 });
    j.addBullet('b1', 0, 120, 200, 500, 0, 0);
    expect(j.evaluate(2000)).toHaveLength(0);
  });

  it('does not hit the shooter and does not kill twice', () => {
    const j = setup();
    j.addBullet('b1', 0, 120, 200, 500, 0, 0);
    j.addBullet('b2', 0, 130, 200, 500, 0, 10);
    const deaths = j.evaluate(2000);
    expect(deaths).toHaveLength(1);
    expect(j.evaluate(3000)).toHaveLength(0);
  });

  it('ignores animals that are dead or protected by spawn invulnerability', () => {
    const j = setup({ x: 500, y: 200, ivUntil: 5000 });
    j.addBullet('b1', 0, 120, 200, 500, 0, 0);
    expect(j.evaluate(2000)).toHaveLength(0);
    const k = setup({ x: 500, y: 200, alive: false });
    k.addBullet('b1', 0, 120, 200, 500, 0, 0);
    expect(k.evaluate(2000)).toHaveLength(0);
  });

  it('shooting ends the shooter\'s own spawn protection', () => {
    const j = new Judge();
    j.addSample(0, { ts: 0, x: 100, y: 200, alive: true, ivUntil: 5000 });
    j.addSample(1, alive(0, 500, 200));
    j.addBullet('mine', 0, 120, 200, 500, 0, 100); // shooter fires -> protection gone
    j.addBullet('theirs', 1, 480, 200, -500, 0, 200);
    const deaths = j.evaluate(3000);
    expect(deaths.map((d) => d.victim).sort()).toEqual([0, 1]);
  });

  it('a victim cannot be killed again until it has respawned', () => {
    const j = setup();
    j.addBullet('b1', 0, 120, 200, 500, 0, 0);
    expect(j.evaluate(1000)).toHaveLength(1);
    j.addBullet('b2', 0, 120, 200, 500, 0, 1200);
    expect(j.evaluate(2500)).toHaveLength(0); // still inside the respawn window
    j.addBullet('b3', 0, 120, 200, 500, 0, 1000 + RESPAWN_MS + 500);
    expect(j.evaluate(1000 + RESPAWN_MS + 2500)).toHaveLength(1);
  });
});

describe('impact prediction (display)', () => {
  it('predicts the same impact time the authority later judges', () => {
    const j = setup();
    const b = j.addBullet('b1', 0, 120, 200, 500, 0, 0)!;
    j.predict(2000);
    expect(b.predHitAt).toBeDefined();
    const d = j.evaluate(2000)[0]!;
    expect(b.predHitAt).toBe(d.ts);
  });

  it('predicts nothing for a protected animal or a miss, and works incrementally', () => {
    const prot = setup({ x: 500, y: 200, ivUntil: 5000 });
    const b1 = prot.addBullet('b1', 0, 120, 200, 500, 0, 0)!;
    prot.predict(2000);
    expect(b1.predHitAt).toBeUndefined();
    const j = setup();
    const b2 = j.addBullet('b2', 0, 120, 200, 500, 0, 0)!;
    j.predict(300);
    expect(b2.predHitAt).toBeUndefined(); // not there yet
    j.predict(900);
    expect(b2.predHitAt).toBeGreaterThan(690);
  });
});

describe('late data cross-check', () => {
  it('a late sample showing the animal in the line of fire still produces the death', () => {
    const j = new Judge();
    j.addSample(0, alive(0, 100, 200));
    j.addSample(1, alive(0, 500, 400)); // victim is far below the line of fire...
    j.addBullet('b1', 0, 120, 200, 500, 0, 0);
    expect(j.evaluate(2000)).toHaveLength(0); // ...so nothing is found at first
    // a delayed packet reveals it actually stood at (500,200) at t=700 (it was lagging)
    j.addSample(1, alive(600, 500, 200), false);
    const deaths = j.addSample(1, alive(800, 500, 200), true);
    expect(deaths).toHaveLength(1);
    expect(deaths[0]!.victim).toBe(1);
    expect(deaths[0]!.y).toBeCloseTo(200, 0);
  });

  it('teleports are not interpolated through the bullet', () => {
    const j = new Judge();
    j.addSample(0, alive(0, 100, 200));
    j.addSample(1, alive(0, 300, 100));
    j.addSample(1, alive(50, 700, 100)); // teleported; must not sweep across y=100..200 path
    j.addSample(1, alive(100, 700, 100));
    j.addBullet('b1', 0, 120, 200, 500, 0, 0);
    expect(j.evaluate(2000)).toHaveLength(0);
    expect(j.posAt(1, 25)).toEqual({ x: 300, y: 100 });
  });
});
