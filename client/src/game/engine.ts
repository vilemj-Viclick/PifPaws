import { SPECIES, type GameMsg, type PeerInfo } from '../../../shared/protocol';
import {
  ANIMAL_LOOK,
  ANIMAL_R,
  ARENA_H,
  ARENA_W,
  BULLET_R,
  BULLET_SPEED,
  CLIP_SIZE,
  INVULN_MS,
  MOVE_SPEED,
  RELOAD_MS,
  RESPAWN_MS,
  SHOT_COOLDOWN_MS,
  STATE_HZ,
} from './constants';
import { drawAnimal, drawPoof } from './draw';
import { npcPose } from './npc';

export interface AnimalState {
  slot: number;
  /** a peer controls this animal (otherwise it is an NPC that teleports around) */
  occupied: boolean;
  mine: boolean;
  x: number;
  y: number;
  /** network target for remote animals */
  tx: number;
  ty: number;
  facing: number;
  ammo: number;
  /** reload progress 0..1, -1 when not reloading */
  reload: number;
  alive: boolean;
  frags: number;
  invulnUntil: number;
}

interface Bullet {
  id: string;
  slot: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface Effect {
  x: number;
  y: number;
  start: number;
  dur: number;
  color: string;
}

export interface Keys {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  fire: boolean;
}

export interface Net {
  broadcast(msg: GameMsg, reliable: boolean): void;
}

export type HudSnapshot = Pick<AnimalState, 'slot' | 'occupied' | 'mine' | 'ammo' | 'reload' | 'frags' | 'alive'>[];

const SPAWNS = [
  { x: 80, y: 80 },
  { x: ARENA_W - 80, y: 80 },
  { x: 80, y: ARENA_H - 80 },
  { x: ARENA_W - 80, y: ARENA_H - 80 },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function freshAnimal(slot: number): AnimalState {
  const s = SPAWNS[slot] ?? SPAWNS[0]!;
  return {
    slot, occupied: false, mine: false, x: s.x, y: s.y, tx: s.x, ty: s.y, facing: Math.PI / 2,
    ammo: CLIP_SIZE, reload: -1, alive: true, frags: 0, invulnUntil: 0,
  };
}

/**
 * Decentralised game simulation. Every client runs the same loop:
 *  - each player is authoritative for their own animal, ammo and frags;
 *  - bullets are spawned by an event and then simulated locally everywhere;
 *  - the *victim's* client decides whether a bullet hit, and announces it.
 * Unplayed animals are deterministic functions of wall-clock time (npc.ts),
 * so no "host" is needed and any player may leave at any moment.
 */
export class Game {
  readonly animals: AnimalState[] = SPECIES.map((_, i) => freshAnimal(i));
  readonly keys: Keys = { left: false, right: false, up: false, down: false, fire: false };
  mySlot: number | null = null;

  private selfId = 0;
  private slotOwner: (number | null)[] = SPECIES.map(() => null);
  private bullets: Bullet[] = [];
  private effects: Effect[] = [];
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private last = 0;
  private stateAcc = 0;
  private hudAcc = 0;
  private nextShotAt = 0;
  private reloadEndsAt = 0;
  private respawnAt = 0;
  private bulletSeq = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private net: Net,
    private onHud: (snap: HudSnapshot) => void,
  ) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = ARENA_W * dpr;
    canvas.height = ARENA_H * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.scale(dpr, dpr);
    this.ctx = ctx;
  }

  start(): void {
    this.last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.update(dt, now);
      this.render(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
  }

  // ---- roster / network input ----

  setRoster(selfId: number, peers: PeerInfo[]): void {
    this.selfId = selfId;
    const owners: (number | null)[] = SPECIES.map(() => null);
    for (const p of peers) if (p.slot !== null && p.slot >= 0 && p.slot < owners.length) owners[p.slot] = p.id;

    for (const a of this.animals) {
      const owner = owners[a.slot] ?? null;
      const changed = owner !== this.slotOwner[a.slot];
      a.occupied = owner !== null;
      a.mine = owner === selfId;
      if (changed) {
        // new (or no) owner: start from a clean slate
        Object.assign(a, freshAnimal(a.slot), { occupied: a.occupied, mine: a.mine });
        if (a.mine) this.respawn(a, performance.now(), false);
      }
    }
    this.slotOwner = owners;
    const mine = this.animals.find((a) => a.mine);
    this.mySlot = mine ? mine.slot : null;
  }

  handleMessage(from: number, msg: GameMsg): void {
    const slot = (msg as { slot?: number }).slot;
    switch (msg.t) {
      case 's': {
        const a = this.animals[msg.slot];
        if (!a || a.mine || this.slotOwner[msg.slot] !== from) return;
        if (![msg.x, msg.y, msg.f, msg.a, msg.r, msg.fr].every(finite)) return;
        const wasAlive = a.alive;
        a.tx = clamp(msg.x, 0, ARENA_W);
        a.ty = clamp(msg.y, 0, ARENA_H);
        if (!wasAlive && msg.al === 1) {
          a.x = a.tx;
          a.y = a.ty;
          this.addEffect(a.x, a.y, ANIMAL_LOOK[SPECIES[a.slot]!].color);
        }
        a.facing = msg.f;
        a.ammo = clamp(Math.round(msg.a), 0, CLIP_SIZE);
        a.reload = msg.r;
        a.alive = msg.al === 1;
        a.frags = Math.max(0, Math.round(msg.fr));
        break;
      }
      case 'b': {
        if (slot === undefined || this.slotOwner[slot] !== from) return;
        if (![msg.x, msg.y, msg.vx, msg.vy].every(finite) || typeof msg.id !== 'string') return;
        // never trust a remote speed beyond what the rules allow
        const sp = Math.hypot(msg.vx, msg.vy);
        if (sp === 0 || sp > BULLET_SPEED * 1.01) return;
        this.bullets.push({ id: msg.id, slot: msg.slot, x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy });
        break;
      }
      case 'h': {
        if (this.slotOwner[msg.victim] !== from) return;
        this.bullets = this.bullets.filter((b) => b.id !== msg.id);
        const victim = this.animals[msg.victim];
        if (victim && !victim.mine) {
          victim.alive = false;
          this.addEffect(victim.x, victim.y, ANIMAL_LOOK[SPECIES[victim.slot]!].color);
        }
        const killer = this.animals[msg.killer];
        if (killer?.mine && msg.victim !== msg.killer) killer.frags++;
        break;
      }
    }
  }

  // ---- simulation ----

  private respawn(a: AnimalState, now: number, effect = true): void {
    const spot = SPAWNS[a.slot]!;
    const jitter = () => (Math.random() - 0.5) * 120;
    a.x = a.tx = clamp(spot.x + jitter(), ANIMAL_R, ARENA_W - ANIMAL_R);
    a.y = a.ty = clamp(spot.y + jitter(), ANIMAL_R, ARENA_H - ANIMAL_R);
    a.alive = true;
    a.ammo = CLIP_SIZE;
    a.reload = -1;
    a.invulnUntil = now + INVULN_MS;
    this.reloadEndsAt = 0;
    if (effect) this.addEffect(a.x, a.y, ANIMAL_LOOK[SPECIES[a.slot]!].color);
  }

  private addEffect(x: number, y: number, color: string): void {
    this.effects.push({ x, y, start: performance.now(), dur: 500, color });
  }

  private update(dt: number, now: number): void {
    const me = this.mySlot !== null ? this.animals[this.mySlot] : undefined;
    if (me) this.updateMe(me, dt, now);

    // remote animals glide toward their last reported position
    const k = Math.min(1, dt * 14);
    for (const a of this.animals) {
      if (a.occupied && !a.mine) {
        a.x += (a.tx - a.x) * k;
        a.y += (a.ty - a.y) * k;
      }
    }

    // bullets
    for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    if (me && me.alive && now >= me.invulnUntil) {
      for (const b of this.bullets) {
        if (b.slot === me.slot) continue;
        if (Math.hypot(b.x - me.x, b.y - me.y) < ANIMAL_R + BULLET_R) {
          this.net.broadcast({ t: 'h', id: b.id, victim: me.slot, killer: b.slot }, true);
          this.bullets = this.bullets.filter((o) => o !== b);
          me.alive = false;
          me.ammo = 0;
          this.respawnAt = now + RESPAWN_MS;
          this.addEffect(me.x, me.y, ANIMAL_LOOK[SPECIES[me.slot]!].color);
          this.sendState(me, true);
          break;
        }
      }
    }
    this.bullets = this.bullets.filter((b) => b.x > -20 && b.x < ARENA_W + 20 && b.y > -20 && b.y < ARENA_H + 20);

    // network + HUD tick
    this.stateAcc += dt;
    if (me && this.stateAcc >= 1 / STATE_HZ) {
      this.stateAcc = 0;
      this.sendState(me, false);
    }
    this.hudAcc += dt;
    if (this.hudAcc >= 0.066) {
      this.hudAcc = 0;
      this.onHud(
        this.animals.map(({ slot, occupied, mine, ammo, reload, frags, alive }) => ({
          slot, occupied, mine, ammo, reload, frags, alive,
        })),
      );
    }
  }

  private updateMe(me: AnimalState, dt: number, now: number): void {
    if (!me.alive) {
      if (now >= this.respawnAt) this.respawn(me, now);
      return;
    }
    const dx = Number(this.keys.right) - Number(this.keys.left);
    const dy = Number(this.keys.down) - Number(this.keys.up);
    if (dx || dy) {
      const len = Math.hypot(dx, dy);
      me.x = clamp(me.x + (dx / len) * MOVE_SPEED * dt, ANIMAL_R, ARENA_W - ANIMAL_R);
      me.y = clamp(me.y + (dy / len) * MOVE_SPEED * dt, ANIMAL_R * 1.6, ARENA_H - ANIMAL_R);
      me.facing = Math.atan2(dy, dx);
    }
    me.tx = me.x;
    me.ty = me.y;

    if (me.reload >= 0) {
      me.reload = clamp(1 - (this.reloadEndsAt - now) / RELOAD_MS, 0, 1);
      if (now >= this.reloadEndsAt) {
        me.reload = -1;
        me.ammo = CLIP_SIZE;
      }
    }
    if (this.keys.fire && me.reload < 0 && me.ammo > 0 && now >= this.nextShotAt) {
      this.nextShotAt = now + SHOT_COOLDOWN_MS;
      me.ammo--;
      const vx = Math.cos(me.facing) * BULLET_SPEED;
      const vy = Math.sin(me.facing) * BULLET_SPEED;
      const bullet: Bullet = {
        id: `${this.selfId}-${this.bulletSeq++}`,
        slot: me.slot,
        x: me.x + Math.cos(me.facing) * (ANIMAL_R + 14),
        y: me.y + Math.sin(me.facing) * (ANIMAL_R + 14),
        vx,
        vy,
      };
      this.bullets.push(bullet);
      this.net.broadcast({ t: 'b', ...bullet }, true);
      if (me.ammo === 0) {
        me.reload = 0;
        this.reloadEndsAt = now + RELOAD_MS;
      }
    }
  }

  private sendState(me: AnimalState, reliable: boolean): void {
    this.net.broadcast(
      {
        t: 's', slot: me.slot, x: Math.round(me.x * 10) / 10, y: Math.round(me.y * 10) / 10,
        f: Math.round(me.facing * 100) / 100, a: me.ammo, r: Math.round(me.reload * 100) / 100,
        al: me.alive ? 1 : 0, fr: me.frags,
      },
      reliable,
    );
  }

  // ---- rendering ----

  private render(now: number): void {
    const ctx = this.ctx;
    // grass with a soft checker pattern
    const tile = 60;
    for (let y = 0; y < ARENA_H; y += tile) {
      for (let x = 0; x < ARENA_W; x += tile) {
        ctx.fillStyle = ((x + y) / tile) % 2 === 0 ? '#bfe3a0' : '#b3da93';
        ctx.fillRect(x, y, tile, tile);
      }
    }
    ctx.strokeStyle = '#6a8f4e';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, ARENA_W - 6, ARENA_H - 6);

    const wall = Date.now();
    for (const a of this.animals) {
      const species = SPECIES[a.slot]!;
      const color = ANIMAL_LOOK[species].color;
      if (!a.occupied) {
        const pose = npcPose(a.slot, wall);
        if (pose.leaving) {
          drawPoof(ctx, pose.leaving.x, pose.leaving.y, 1 - pose.leaving.scale, color);
          drawAnimal(ctx, species, pose.leaving.x, pose.leaving.y, ANIMAL_R, Math.PI / 2, { scale: pose.leaving.scale, alpha: 0.6 + 0.4 * pose.leaving.scale, gun: false });
        }
        if (pose.arriving.scale < 1) drawPoof(ctx, pose.arriving.x, pose.arriving.y, pose.arriving.scale, color);
        drawAnimal(ctx, species, pose.arriving.x, pose.arriving.y, ANIMAL_R, Math.PI / 2, { scale: pose.arriving.scale, gun: false });
        continue;
      }
      if (!a.alive) continue;
      const blink = now < a.invulnUntil && Math.floor(now / 90) % 2 === 0;
      drawAnimal(ctx, species, a.x, a.y, ANIMAL_R, a.facing, { alpha: blink ? 0.4 : 1 });
      if (a.mine) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y - ANIMAL_R - 30);
        ctx.lineTo(a.x - 7, a.y - ANIMAL_R - 42);
        ctx.lineTo(a.x + 7, a.y - ANIMAL_R - 42);
        ctx.closePath();
        ctx.fill();
      }
    }

    for (const b of this.bullets) {
      const color = ANIMAL_LOOK[SPECIES[b.slot]!].color;
      const sp = Math.hypot(b.vx, b.vy) || 1;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = BULLET_R * 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - (b.vx / sp) * 18, b.y - (b.vy / sp) * 18);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = ANIMAL_LOOK[SPECIES[b.slot]!].dark;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(b.x, b.y, BULLET_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    this.effects = this.effects.filter((e) => now - e.start < e.dur);
    for (const e of this.effects) drawPoof(ctx, e.x, e.y, (now - e.start) / e.dur, e.color);
  }
}
