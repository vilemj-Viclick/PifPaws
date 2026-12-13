import { ANIMAL_R, ARENA_H, ARENA_W, BULLET_R, RESPAWN_MS } from './constants';

/**
 * Bullet flight + hit judging, completely time based (no frames involved).
 *
 * A bullet is fully described by its initial conditions: position at time `t0` and a constant
 * velocity, so its position at any time t is `x0 + vx * (t - t0)`. Animals are known through
 * timestamped position samples. The authority replays bullets against the animals' interpolated
 * positions, which also lets it cross-check late samples ("this animal was really there 200 ms ago").
 * Every client keeps the same data, so any of them can take over as authority at any moment.
 */

export interface Bullet {
  id: string;
  slot: number;
  x0: number;
  y0: number;
  vx: number; // px/s
  vy: number;
  t0: number; // ms, shared clock
  /** time the bullet leaves the arena */
  tEnd: number;
  /** set once the authority's verdict says it hit something */
  hitAt?: number;
  /**
   * Predicted impact time, computed locally from the known positions (every client does this).
   * Only used to stop drawing the bullet the moment it touches an animal, so it never seems to fly
   * through it while the authority's verdict is still on its way. The verdict stays authoritative.
   */
  predHitAt?: number;
  predCheckedTo?: number;
  /** judged up to this time */
  checkedTo: number;
}

export interface Sample {
  ts: number;
  x: number;
  y: number;
  alive: boolean;
  /** spawn protection lasts until this time */
  ivUntil: number;
  /** the animal teleported / respawned to get here: do not interpolate from the previous sample */
  jump?: boolean;
}

export interface Death {
  id: string;
  victim: number;
  killer: number;
  ts: number;
  x: number;
  y: number;
}

const STEP_MS = 8;
/** Faster than this between two samples means a teleport/respawn, not walking. */
const JUMP_SPEED = 900;
const KEEP_SAMPLES_MS = 6000;
const KEEP_BULLETS_MS = 3000;
const OUT = 20;

export function bulletPos(b: Bullet, t: number): { x: number; y: number } {
  const dt = (t - b.t0) / 1000;
  return { x: b.x0 + b.vx * dt, y: b.y0 + b.vy * dt };
}

/** When does a bullet fired at (x, y) with this velocity leave the arena (ms after firing)? */
export function flightMs(x: number, y: number, vx: number, vy: number): number {
  const axis = (p: number, v: number, lo: number, hi: number) => (v > 0 ? (hi - p) / v : v < 0 ? (lo - p) / v : Infinity);
  const sec = Math.min(axis(x, vx, -OUT, ARENA_W + OUT), axis(y, vy, -OUT, ARENA_H + OUT));
  return Math.max(0, sec * 1000);
}

export class Judge {
  bullets: Bullet[] = [];
  /** time up to which the forward evaluation has run */
  horizon = 0;
  private samples = new Map<number, Sample[]>();
  private shots = new Map<number, number[]>();
  private deadUntil = new Map<number, number>();

  // ---- input ----

  addBullet(id: string, slot: number, x: number, y: number, vx: number, vy: number, t0: number): Bullet | null {
    if (this.bullets.some((b) => b.id === id)) return null;
    const b: Bullet = { id, slot, x0: x, y0: y, vx, vy, t0, tEnd: t0 + flightMs(x, y, vx, vy), checkedTo: t0 };
    this.bullets.push(b);
    const shots = this.shots.get(slot) ?? [];
    shots.push(t0);
    if (shots.length > 12) shots.shift();
    this.shots.set(slot, shots);
    return b;
  }

  /**
   * Record where an animal was at time `ts`. Samples may arrive out of order. When `recheck` is
   * set and the sample is older than the judged horizon, the bullets that could have touched the
   * animal in the affected interval are re-evaluated and any new deaths returned.
   */
  addSample(slot: number, s: Omit<Sample, 'jump'>, recheck = false): Death[] {
    const list = this.samples.get(slot) ?? [];
    this.samples.set(slot, list);
    let i = list.length;
    while (i > 0 && list[i - 1]!.ts > s.ts) i--;
    if (i > 0 && list[i - 1]!.ts === s.ts) return [];
    list.splice(i, 0, { ...s });
    this.markJump(list, i);
    this.markJump(list, i + 1);
    const cutoff = s.ts - KEEP_SAMPLES_MS;
    while (list.length > 2 && list[1]!.ts < cutoff) list.shift();
    if (!recheck || s.ts >= this.horizon) return [];
    const from = (list[Math.max(0, i - 1)] ?? s).ts;
    const to = Math.min(list[i + 1]?.ts ?? this.horizon, this.horizon);
    return this.scan(from, to, slot);
  }

  private markJump(list: Sample[], i: number): void {
    const cur = list[i];
    const prev = list[i - 1];
    if (!cur || !prev) return;
    const dt = Math.max(1, cur.ts - prev.ts) / 1000;
    cur.jump = !prev.alive || !cur.alive || Math.hypot(cur.x - prev.x, cur.y - prev.y) / dt > JUMP_SPEED;
  }

  /** Forget everything about an animal (a different player took the slot). */
  resetSlot(slot: number): void {
    this.samples.delete(slot);
    this.shots.delete(slot);
    this.deadUntil.delete(slot);
  }

  markHit(bulletId: string, ts: number): void {
    const b = this.bullets.find((o) => o.id === bulletId);
    if (b && (b.hitAt === undefined || ts < b.hitAt)) b.hitAt = ts;
  }

  markDead(slot: number, ts: number): void {
    this.deadUntil.set(slot, Math.max(this.deadUntil.get(slot) ?? 0, ts + RESPAWN_MS));
  }

  // ---- queries ----

  /** Interpolated position at time t (null if the animal is unknown or not alive then). */
  posAt(slot: number, t: number): { x: number; y: number } | null {
    const list = this.samples.get(slot);
    if (!list || list.length === 0) return null;
    let i = list.length - 1;
    while (i >= 0 && list[i]!.ts > t) i--;
    if (i < 0) return null;
    const a = list[i]!;
    const b = list[i + 1];
    if (!b || b.jump) return { x: a.x, y: a.y };
    const k = (t - a.ts) / Math.max(1, b.ts - a.ts);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  }

  /** Is the animal hittable at time t? */
  private hittable(slot: number, t: number): boolean {
    if (t < (this.deadUntil.get(slot) ?? 0)) return false;
    const list = this.samples.get(slot);
    if (!list) return false;
    let i = list.length - 1;
    while (i >= 0 && list[i]!.ts > t) i--;
    const s = list[i];
    if (!s || !s.alive) return false;
    if (t < s.ivUntil) {
      // firing a shot ends spawn protection
      const shotSince = (this.shots.get(slot) ?? []).some((ts) => ts >= s.ts - 1 && ts <= t);
      if (!shotSince) return false;
    }
    return true;
  }

  // ---- judging ----

  /** Judge every bullet up to `horizon`. Call regularly on the authority. */
  evaluate(horizon: number): Death[] {
    const deaths = this.scan(-Infinity, horizon, null);
    this.horizon = Math.max(this.horizon, horizon);
    return deaths;
  }

  /**
   * Replay bullets against animals between `from` and `to`.
   * With `onlySlot` just that animal is considered (cross-check after a late sample), and bullets
   * already judged past `from` are still examined.
   */
  /** First moment in [start, end] the bullet touches a hittable animal (without changing any state). */
  private firstHit(b: Bullet, start: number, end: number, slots: readonly number[]): Death | null {
    for (let t = start; t <= end; t += STEP_MS) {
      const bp = bulletPos(b, t);
      for (const slot of slots) {
        if (slot === b.slot || !this.hittable(slot, t)) continue;
        const p = this.posAt(slot, t);
        if (p && Math.hypot(p.x - bp.x, p.y - bp.y) < ANIMAL_R + BULLET_R) {
          return { id: b.id, victim: slot, killer: b.slot, ts: t, x: p.x, y: p.y };
        }
      }
    }
    return null;
  }

  /** Local impact prediction for display (see Bullet.predHitAt). Cheap: continues where it stopped. */
  predict(now: number): void {
    const slots = [...this.samples.keys()];
    for (const b of this.bullets) {
      if (b.hitAt !== undefined || b.predHitAt !== undefined) continue;
      const start = Math.max(b.t0, b.predCheckedTo ?? b.t0);
      const end = Math.min(b.tEnd, now);
      if (start > end) continue;
      b.predCheckedTo = end + STEP_MS;
      const hit = this.firstHit(b, start, end, slots);
      if (hit) b.predHitAt = hit.ts;
    }
  }

  private scan(from: number, to: number, onlySlot: number | null): Death[] {
    const deaths: Death[] = [];
    const slots = onlySlot !== null ? [onlySlot] : [...this.samples.keys()];
    for (const b of this.bullets) {
      if (b.hitAt !== undefined) continue;
      const start = onlySlot !== null ? Math.max(b.t0, from) : Math.max(b.t0, b.checkedTo, from);
      const end = Math.min(b.tEnd, to);
      const hit = this.firstHit(b, start, end, slots);
      if (onlySlot === null) b.checkedTo = Math.max(b.checkedTo, end);
      if (hit) {
        b.hitAt = hit.ts;
        this.markDead(hit.victim, hit.ts);
        deaths.push(hit);
      }
    }
    return deaths;
  }

  prune(now: number): void {
    this.bullets = this.bullets.filter((b) => now < b.tEnd + KEEP_BULLETS_MS);
  }
}
