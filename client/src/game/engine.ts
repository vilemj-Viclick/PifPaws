import { SPECIES, type GameMsg, type PeerInfo } from '../../../shared/protocol';
import { allowedDirs, bestShot, gaussian, isThreatened, muzzle, pickSpot, sameDir, type Body } from './ai';
import {
  ANIMAL_LOOK,
  ANIMAL_R,
  BOT_AIM_DELAY_MEAN_MS,
  BOT_AIM_DELAY_SD_MS,
  BOT_MIN_AIM_DELAY_MS,
  BOT_MIN_SHOT_GAP_MS,
  BOT_MIN_TELEPORT_MS,
  BOT_SHOOTING_RANGE,
  BOT_SHOT_GAP_MEAN_MS,
  BOT_SHOT_GAP_SD_MS,
  BOT_TELEPORT_MEAN_MS,
  BOT_TELEPORT_SD_MS,
  BOT_CAN_SHOOT_DIAGONALLY,
  BOT_DODGE_CHANCE,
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
  FIRE_BUFFER_MS,
  TELEPORT_MS,
  TURN_LOCK_MS,
} from './constants';
import { drawAnimal, drawPoof } from './draw';

export interface AnimalState {
  slot: number;
  /** a peer controls this animal (otherwise it is a bot) */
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
  /** teleport animation: start time and where the animal vanishes from (null = just appears) */
  tpStart: number;
  tpFrom: { x: number; y: number } | null;
  deadAt: number;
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
  /** set for a death: the falling animal, blood drops and a stain that fades slowly */
  death?: {
    slot: number;
    facing: number;
    drops: { a: number; v: number; s: number }[];
    stains: { dx: number; dy: number; r: number }[];
  };
}

/** Per-animal timing for the animals this client simulates (me, or bots when leader). */
interface Timers {
  nextShotAt: number;
  reloadEndsAt: number;
  respawnAt: number;
}

/** Bot "brain", only used by the leader. */
interface Brain {
  nextTpAt: number;
  fireAt: number;
  nextReactAt: number;
  nextLookAt: number;
  minTpAt: number;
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

const CORNERS = [
  { x: 80, y: 80 },
  { x: ARENA_W - 80, y: 80 },
  { x: 80, y: ARENA_H - 80 },
  { x: ARENA_W - 80, y: ARENA_H - 80 },
];
const TOP_MARGIN = ANIMAL_R * 1.6; // ears stick out above the body

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const BOT_AIM = { diagonals: BOT_CAN_SHOOT_DIAGONALLY, maxRange: BOT_SHOOTING_RANGE };
const botAimDelay = () => gaussian(BOT_AIM_DELAY_MEAN_MS, BOT_AIM_DELAY_SD_MS, BOT_MIN_AIM_DELAY_MS);
const botShotGap = () => gaussian(BOT_SHOT_GAP_MEAN_MS, BOT_SHOT_GAP_SD_MS, BOT_MIN_SHOT_GAP_MS);
const botTeleportGap = () => gaussian(BOT_TELEPORT_MEAN_MS, BOT_TELEPORT_SD_MS, BOT_MIN_TELEPORT_MS);
const colorOf = (slot: number) => ANIMAL_LOOK[SPECIES[slot]!].color;

function freshAnimal(slot: number): AnimalState {
  const s = CORNERS[slot] ?? CORNERS[0]!;
  return {
    slot, occupied: false, mine: false, x: s.x, y: s.y, tx: s.x, ty: s.y, facing: Math.PI / 2,
    ammo: CLIP_SIZE, reload: -1, alive: true, frags: 0, invulnUntil: 0, tpStart: -1e9, tpFrom: null, deadAt: -1e9,
  };
}

/**
 * Decentralised game simulation. Every client runs the same loop:
 *  - each player is authoritative for their own animal, ammo and frags;
 *  - bullets are spawned by an event and then simulated locally everywhere;
 *  - the *victim's* client decides whether a bullet hit and announces it;
 *  - bots (slots nobody plays) are simulated by the "leader" = the connected client
 *    with the lowest id, which streams their state. When the leader leaves, the next
 *    one takes over, so there is never a fixed host.
 */
export class Game {
  readonly animals: AnimalState[] = SPECIES.map((_, i) => freshAnimal(i));
  readonly keys: Keys = { left: false, right: false, up: false, down: false, fire: false };
  mySlot: number | null = null;

  private selfId = 0;
  private leaderId = 0;
  private slotOwner: (number | null)[] = SPECIES.map(() => null);
  private bullets: Bullet[] = [];
  private effects: Effect[] = [];
  private timers: Timers[] = SPECIES.map(() => ({ nextShotAt: 0, reloadEndsAt: 0, respawnAt: 0 }));
  private brains = new Map<number, Brain>();
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private last = 0;
  private stateAcc = 0;
  private hudAcc = 0;
  private bulletSeq = 0;
  private turnLockUntil = 0;
  private firePressedAt: number | null = null;

  constructor(
    canvas: HTMLCanvasElement,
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

  /** Call on each fresh Space key press (not on key repeat). */
  pressFire(): void {
    if (this.mySlot !== null) this.firePressedAt = performance.now();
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

  private get isLeader(): boolean {
    return this.selfId !== 0 && this.leaderId === this.selfId;
  }

  // ---- roster / network input ----

  setRoster(selfId: number, peers: PeerInfo[]): void {
    const now = performance.now();
    this.selfId = selfId;
    this.leaderId = peers.reduce((m, p) => Math.min(m, p.id), Infinity);
    const owners: (number | null)[] = SPECIES.map(() => null);
    for (const p of peers) if (p.slot !== null && p.slot >= 0 && p.slot < owners.length) owners[p.slot] = p.id;

    for (const a of this.animals) {
      const owner = owners[a.slot] ?? null;
      const changed = owner !== this.slotOwner[a.slot];
      a.occupied = owner !== null;
      a.mine = owner === this.selfId;
      if (!changed) continue;
      this.timers[a.slot] = { nextShotAt: 0, reloadEndsAt: 0, respawnAt: 0 }; // a new player always starts with a full clip
      if (owner === null) {
        // the player left: the animal stays where it is and becomes a bot
        Object.assign(a, { ammo: CLIP_SIZE, reload: -1, alive: true, frags: 0 });
        this.brains.delete(a.slot);
      } else {
        Object.assign(a, freshAnimal(a.slot), { occupied: true, mine: a.mine });
        if (a.mine) this.respawn(a, now, owners);
      }
    }
    this.slotOwner = owners;
    this.mySlot = this.animals.find((a) => a.mine)?.slot ?? null;
  }

  handleMessage(from: number, msg: GameMsg): void {
    const now = performance.now();
    switch (msg.t) {
      case 's': {
        const a = this.animals[msg.slot];
        if (!a || a.mine || this.slotOwner[msg.slot] !== from) return;
        if (![msg.x, msg.y, msg.f, msg.a, msg.r, msg.fr].every(finite)) return;
        this.applyRemote(a, msg.x, msg.y, msg.f, msg.a, msg.r, msg.al === 1, now);
        a.invulnUntil = now + (finite(msg.iv) ? clamp(msg.iv, 0, 10_000) : 0);
        a.frags = Math.max(0, Math.round(msg.fr));
        break;
      }
      case 'n': {
        if (from !== this.leaderId || this.isLeader || !Array.isArray(msg.a)) return;
        for (const n of msg.a.slice(0, SPECIES.length)) {
          const a = this.animals[n.slot];
          if (!a || a.occupied || ![n.x, n.y, n.f, n.a, n.r].every(finite)) continue;
          this.applyRemote(a, n.x, n.y, n.f, n.a, n.r, n.al === 1, now);
          a.invulnUntil = now + (finite(n.iv) ? clamp(n.iv, 0, 10_000) : 0);
        }
        break;
      }
      case 'b': {
        const owner = this.slotOwner[msg.slot];
        // a bullet comes from its player, or from a bot via the leader
        if (owner === undefined || (owner !== null ? owner !== from : from !== this.leaderId)) return;
        if (![msg.x, msg.y, msg.vx, msg.vy].every(finite) || typeof msg.id !== 'string') return;
        const sp = Math.hypot(msg.vx, msg.vy); // never trust a remote speed beyond the rules
        if (sp === 0 || sp > BULLET_SPEED * 1.01) return;
        this.bullets.push({ id: msg.id, slot: msg.slot, x: msg.x, y: msg.y, vx: msg.vx, vy: msg.vy });
        break;
      }
      case 'h': {
        const owner = this.slotOwner[msg.victim];
        if (owner === undefined || (owner !== null ? owner !== from : from !== this.leaderId)) return;
        this.applyHit(msg.id, msg.victim, msg.killer, now);
        break;
      }
    }
  }

  private applyRemote(a: AnimalState, x: number, y: number, f: number, ammo: number, r: number, alive: boolean, now: number): void {
    if (alive && !a.alive && now - a.deadAt < 400) return; // stale packet from before the hit
    const nx = clamp(x, 0, ARENA_W);
    const ny = clamp(y, 0, ARENA_H);
    if (alive && !a.alive) {
      this.startTeleport(a, nx, ny, false, now);
    } else if (alive && !a.occupied && Math.hypot(nx - a.x, ny - a.y) > 60) {
      this.startTeleport(a, nx, ny, true, now);
    } else {
      a.tx = nx;
      a.ty = ny;
      if (!a.occupied) {
        a.x = nx;
        a.y = ny;
      }
    }
    a.facing = f;
    a.ammo = clamp(Math.round(ammo), 0, CLIP_SIZE);
    a.reload = r;
    if (a.alive && !alive) {
      a.deadAt = now;
      this.addDeathEffect(a);
    }
    a.alive = alive;
  }

  private applyHit(bulletId: string, victimSlot: number, killerSlot: number, now: number): void {
    this.bullets = this.bullets.filter((b) => b.id !== bulletId);
    const victim = this.animals[victimSlot];
    if (victim && victim.alive) {
      victim.alive = false;
      victim.deadAt = now;
      this.addDeathEffect(victim);
      this.timers[victimSlot]!.respawnAt = now + RESPAWN_MS;
    }
    const killer = this.animals[killerSlot];
    if (killer?.mine && victimSlot !== killerSlot) killer.frags++;
  }

  // ---- simulation helpers ----

  private bodies(except?: number): Body[] {
    return this.animals.filter((a) => a.alive && a.slot !== except).map((a) => ({ slot: a.slot, x: a.x, y: a.y, facing: a.facing }));
  }

  private startTeleport(a: AnimalState, nx: number, ny: number, showFrom: boolean, now: number): void {
    a.tpFrom = showFrom ? { x: a.x, y: a.y } : null;
    a.tpStart = now;
    a.x = a.tx = nx;
    a.y = a.ty = ny;
  }

  private isTeleporting(a: AnimalState, now: number): boolean {
    return now - a.tpStart < TELEPORT_MS;
  }

  private playerSlots(owners = this.slotOwner): Set<number> {
    return new Set(owners.flatMap((o, i) => (o !== null ? [i] : [])));
  }

  /** Coming back from the dead keeps the clip/reload state: a reload in progress carries on. */
  private respawn(a: AnimalState, now: number, owners = this.slotOwner): void {
    const spot = pickSpot(a.slot, this.bodies(a.slot), this.playerSlots(owners)) ?? CORNERS[a.slot]!;
    a.alive = true;
    a.invulnUntil = now + INVULN_MS;
    this.startTeleport(a, spot.x, spot.y, false, now);
  }

  private addEffect(x: number, y: number, color: string): void {
    this.effects.push({ x, y, start: performance.now(), dur: 500, color });
  }

  /** Cartoon death: the animal tumbles away while blood sprays and leaves a stain on the grass. */
  private addDeathEffect(a: AnimalState): void {
    const drops = Array.from({ length: 22 }, () => ({ a: rand(0, Math.PI * 2), v: rand(25, 95), s: rand(2.5, 6) }));
    const stains = Array.from({ length: 9 }, () => {
      const ang = rand(0, Math.PI * 2);
      const d = rand(0, 34);
      return { dx: Math.cos(ang) * d, dy: Math.sin(ang) * d * 0.8, r: rand(5, 16) };
    });
    this.effects.push({ x: a.x, y: a.y, start: performance.now(), dur: 3600, color: '#c1121f', death: { slot: a.slot, facing: a.facing, drops, stains } });
  }

  /** Reload bookkeeping shared by me and the bots I simulate. */
  private tickReload(a: AnimalState, now: number): void {
    const t = this.timers[a.slot]!;
    if (a.reload < 0) return;
    a.reload = clamp(1 - (t.reloadEndsAt - now) / RELOAD_MS, 0, 1);
    if (now >= t.reloadEndsAt) {
      a.reload = -1;
      a.ammo = CLIP_SIZE;
    }
  }

  private canFire(a: AnimalState, now: number): boolean {
    return a.alive && a.reload < 0 && a.ammo > 0 && now >= this.timers[a.slot]!.nextShotAt && !this.isTeleporting(a, now);
  }

  private fire(a: AnimalState, now: number, cooldown = SHOT_COOLDOWN_MS): void {
    const t = this.timers[a.slot]!;
    t.nextShotAt = now + cooldown;
    a.invulnUntil = 0; // shooting ends spawn protection
    a.ammo--;
    const m = muzzle(a, a.facing);
    const bullet: Bullet = {
      id: `${this.selfId}-${this.bulletSeq++}`,
      slot: a.slot,
      x: m.x,
      y: m.y,
      vx: Math.cos(a.facing) * BULLET_SPEED,
      vy: Math.sin(a.facing) * BULLET_SPEED,
    };
    this.bullets.push(bullet);
    this.net.broadcast({ t: 'b', ...bullet }, true);
    if (a.ammo === 0) {
      a.reload = 0;
      t.reloadEndsAt = now + RELOAD_MS;
    }
  }

  /** Animals are solid: push `a` out of everyone else. */
  private separate(a: AnimalState): void {
    for (const o of this.animals) {
      if (o === a || !o.alive) continue;
      const dx = a.x - o.x;
      const dy = a.y - o.y;
      const d = Math.hypot(dx, dy);
      const min = ANIMAL_R * 2;
      if (d >= min) continue;
      const nx = d > 0.001 ? dx / d : 1;
      const ny = d > 0.001 ? dy / d : 0;
      a.x = clamp(o.x + nx * min, ANIMAL_R, ARENA_W - ANIMAL_R);
      a.y = clamp(o.y + ny * min, TOP_MARGIN, ARENA_H - ANIMAL_R);
    }
  }

  // ---- simulation ----

  private update(dt: number, now: number): void {
    const me = this.mySlot !== null ? this.animals[this.mySlot] : undefined;
    if (me) this.updateMe(me, dt, now);
    if (this.isLeader) for (const a of this.animals) if (!a.occupied) this.updateBot(a, now);

    // remote players glide toward their last reported position
    const k = Math.min(1, dt * 14);
    for (const a of this.animals) {
      if (a.occupied && !a.mine) {
        a.x += (a.tx - a.x) * k;
        a.y += (a.ty - a.y) * k;
      }
    }

    for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }

    // hit tests: I judge my own animal, the leader judges the bots
    for (const a of this.animals) {
      const judged = a.mine || (!a.occupied && this.isLeader);
      if (!judged || !a.alive || now < a.invulnUntil || (a.mine && this.isTeleporting(a, now))) continue;
      const b = this.bullets.find((o) => o.slot !== a.slot && Math.hypot(o.x - a.x, o.y - a.y) < ANIMAL_R + BULLET_R);
      if (!b) continue;
      this.net.broadcast({ t: 'h', id: b.id, victim: a.slot, killer: b.slot }, true);
      this.applyHit(b.id, a.slot, b.slot, now);
      if (a.mine) this.sendState(a, true);
    }
    this.bullets = this.bullets.filter((b) => b.x > -20 && b.x < ARENA_W + 20 && b.y > -20 && b.y < ARENA_H + 20);

    this.stateAcc += dt;
    if (this.stateAcc >= 1 / STATE_HZ) {
      this.stateAcc = 0;
      if (me) this.sendState(me, false);
      if (this.isLeader) {
        const bots = this.animals.filter((a) => !a.occupied);
        if (bots.length) {
          this.net.broadcast(
            { t: 'n', a: bots.map((a) => ({ slot: a.slot, x: Math.round(a.x * 10) / 10, y: Math.round(a.y * 10) / 10, f: Math.round(a.facing * 100) / 100, a: a.ammo, r: Math.round(a.reload * 100) / 100, al: a.alive ? 1 : 0, iv: Math.max(0, Math.round(a.invulnUntil - performance.now())) })) },
            false,
          );
        }
      }
    }
    this.hudAcc += dt;
    if (this.hudAcc >= 0.066) {
      this.hudAcc = 0;
      this.onHud(this.animals.map(({ slot, occupied, mine, ammo, reload, frags, alive }) => ({ slot, occupied, mine, ammo, reload, frags, alive })));
    }
  }

  /**
   * Movement: pressing a direction first TURNS the animal on the spot; it only walks once it
   * already faces that way or the key is held a moment longer. A quick tap = pure turn.
   */
  private updateMe(me: AnimalState, dt: number, now: number): void {
    const t = this.timers[me.slot]!;
    this.tickReload(me, now); // reloading continues while dead
    if (!me.alive) {
      if (now >= t.respawnAt) this.respawn(me, now);
      return;
    }
    const dx = Number(this.keys.right) - Number(this.keys.left);
    const dy = Number(this.keys.down) - Number(this.keys.up);
    if (dx || dy) {
      const want = Math.atan2(dy, dx);
      if (!sameDir(want, me.facing)) {
        me.facing = want;
        this.turnLockUntil = now + TURN_LOCK_MS;
      } else if (now >= this.turnLockUntil) {
        const len = Math.hypot(dx, dy);
        me.x = clamp(me.x + (dx / len) * MOVE_SPEED * dt, ANIMAL_R, ARENA_W - ANIMAL_R);
        me.y = clamp(me.y + (dy / len) * MOVE_SPEED * dt, TOP_MARGIN, ARENA_H - ANIMAL_R);
        this.separate(me);
      }
    }
    me.tx = me.x;
    me.ty = me.y;
    // one bullet per key press (holding Space does not auto-fire); a press is buffered briefly
    if (this.firePressedAt !== null) {
      if (now - this.firePressedAt > FIRE_BUFFER_MS) this.firePressedAt = null;
      else if (this.canFire(me, now)) {
        this.firePressedAt = null;
        this.fire(me, now);
      }
    }
  }

  // ---- bots (leader only) ----

  private brain(slot: number, now: number): Brain {
    let b = this.brains.get(slot);
    if (!b) {
      b = { nextTpAt: now + botTeleportGap() * 0.6, fireAt: 0, nextReactAt: 0, nextLookAt: 0, minTpAt: 0 };
      this.brains.set(slot, b);
    }
    return b;
  }

  private botTeleport(a: AnimalState, brain: Brain, now: number): void {
    const spot = pickSpot(a.slot, this.bodies(a.slot), this.playerSlots(), Math.random, { ...BOT_AIM, attackBias: 4 });
    brain.nextTpAt = now + botTeleportGap(); // every bot has its own rhythm
    brain.minTpAt = now + 700;
    if (!spot) return;
    this.startTeleport(a, spot.x, spot.y, true, now);
    const shot = bestShot(a, this.bodies(a.slot), BOT_AIM);
    if (shot) a.facing = shot.angle;
    brain.fireAt = now + botAimDelay();
  }

  private updateBot(a: AnimalState, now: number): void {
    const brain = this.brain(a.slot, now);
    const t = this.timers[a.slot]!;
    this.tickReload(a, now); // reloading continues while dead
    if (!a.alive) {
      if (t.respawnAt <= a.deadAt) t.respawnAt = a.deadAt + RESPAWN_MS; // e.g. a new leader inherits a dead bot
      if (now >= t.respawnAt) {
        const spot = pickSpot(a.slot, this.bodies(a.slot), this.playerSlots(), Math.random, { ...BOT_AIM, attackBias: 4 });
        if (spot) {
          a.alive = true;
          this.startTeleport(a, spot.x, spot.y, false, now);
        }
      }
      return;
    }
    if (this.isTeleporting(a, now)) return;

    // dodge: an incoming bullet makes the bot hop away
    if (now >= brain.nextReactAt) {
      brain.nextReactAt = now + 120;
      if (now >= brain.minTpAt && isThreatened(a, this.bullets) && Math.random() < BOT_DODGE_CHANCE) return this.botTeleport(a, brain, now);
    }
    if (now >= brain.nextTpAt) return this.botTeleport(a, brain, now);

    const targets = this.bodies(a.slot);
    const shot = bestShot(a, targets, BOT_AIM);
    if (shot) {
      // turn on the spot, take a moment to aim, then shoot
      if (!sameDir(a.facing, shot.angle)) {
        a.facing = shot.angle;
        brain.fireAt = now + botAimDelay();
      }
      if (now >= brain.fireAt && this.canFire(a, now)) this.fire(a, now, botShotGap());
    } else if (now >= brain.nextLookAt) {
      brain.nextLookAt = now + rand(600, 1800);
      const near = targets.sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y))[0];
      if (near) {
        const want = Math.atan2(near.y - a.y, near.x - a.x);
        const dirs = allowedDirs(BOT_AIM.diagonals);
        a.facing = dirs.reduce((best, d) => (Math.abs(Math.atan2(Math.sin(d - want), Math.cos(d - want))) < Math.abs(Math.atan2(Math.sin(best - want), Math.cos(best - want))) ? d : best), dirs[0]!);
      }
    }
  }

  private sendState(me: AnimalState, reliable: boolean): void {
    this.net.broadcast(
      {
        t: 's', slot: me.slot, x: Math.round(me.x * 10) / 10, y: Math.round(me.y * 10) / 10,
        f: Math.round(me.facing * 100) / 100, a: me.ammo, r: Math.round(me.reload * 100) / 100,
        al: me.alive ? 1 : 0, iv: Math.max(0, Math.round(me.invulnUntil - performance.now())), fr: me.frags,
      },
      reliable,
    );
  }

  // ---- rendering ----

  private render(now: number): void {
    const ctx = this.ctx;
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

    for (const e of this.effects) if (e.death) this.drawStain(e, now);

    for (const a of this.animals) {
      if (!a.alive) continue;
      const species = SPECIES[a.slot]!;
      const p = (now - a.tpStart) / TELEPORT_MS;
      if (p < 1) {
        if (a.tpFrom) {
          drawPoof(ctx, a.tpFrom.x, a.tpFrom.y, p, colorOf(a.slot));
          drawAnimal(ctx, species, a.tpFrom.x, a.tpFrom.y, ANIMAL_R, a.facing, { scale: 1 - p, alpha: 0.6 + 0.4 * (1 - p) });
        }
        drawPoof(ctx, a.x, a.y, p, colorOf(a.slot));
        drawAnimal(ctx, species, a.x, a.y, ANIMAL_R, a.facing, { scale: p });
        continue;
      }
      const blink = now < a.invulnUntil && Math.floor(now / 90) % 2 === 0;
      drawAnimal(ctx, species, a.x, a.y, ANIMAL_R, a.facing, { alpha: blink ? 0.4 : 1 });
    }

    for (const b of this.bullets) {
      const look = ANIMAL_LOOK[SPECIES[b.slot]!];
      const sp = Math.hypot(b.vx, b.vy) || 1;
      ctx.strokeStyle = look.color;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = BULLET_R * 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - (b.vx / sp) * 18, b.y - (b.vy / sp) * 18);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = look.dark;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(b.x, b.y, BULLET_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    this.effects = this.effects.filter((e) => now - e.start < e.dur);
    for (const e of this.effects) {
      if (e.death) this.drawDeath(e, now);
      else drawPoof(ctx, e.x, e.y, (now - e.start) / e.dur, e.color);
    }
  }

  private drawStain(e: Effect, now: number): void {
    const age = Math.max(0, now - e.start);
    const fade = 1 - clamp((age - 1500) / (e.dur - 1500), 0, 1);
    const grow = Math.min(1, age / 250);
    const ctx = this.ctx;
    ctx.save();
    for (const s of e.death!.stains) {
      ctx.fillStyle = `rgba(140,10,22,${0.7 * fade})`;
      ctx.beginPath();
      ctx.ellipse(e.x + s.dx, e.y + s.dy, s.r * grow, s.r * 0.8 * grow, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(200,25,40,${0.55 * fade})`;
      ctx.beginPath();
      ctx.ellipse(e.x + s.dx - 1, e.y + s.dy - 1, s.r * 0.55 * grow, s.r * 0.45 * grow, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawDeath(e: Effect, now: number): void {
    const d = e.death!;
    const ctx = this.ctx;
    const age = Math.max(0, now - e.start);
    const body = clamp(age / 700, 0, 1);
    if (body < 1) {
      // the animal spins and shrinks away
      ctx.save();
      ctx.translate(e.x, e.y - Math.sin(body * Math.PI) * 18);
      ctx.rotate(body * Math.PI * 3);
      drawAnimal(ctx, SPECIES[d.slot]!, 0, 0, ANIMAL_R, d.facing, { scale: 1 - body * 0.85, alpha: 1 - body * 0.7 });
      ctx.restore();
    }
    const p = clamp(age / 900, 0, 1);
    if (p < 1) {
      const out = 1 - (1 - p) * (1 - p);
      ctx.save();
      for (const dr of d.drops) {
        ctx.globalAlpha = 1 - p * p;
        ctx.fillStyle = '#c1121f';
        ctx.beginPath();
        ctx.arc(e.x + Math.cos(dr.a) * dr.v * out, e.y + Math.sin(dr.a) * dr.v * out, dr.s * (1 - p * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
