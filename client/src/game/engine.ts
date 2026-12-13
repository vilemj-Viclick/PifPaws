import { SPECIES, type GameMsg, type PeerInfo } from '../../../shared/protocol';
import { allowedDirs, bestShot, gaussian, isThreatened, muzzle, pickSpot, sameDir, type Body } from './ai';
import { averageRtt, claimWins, pickAuthority } from './authority';
import {
  ANIMAL_LOOK,
  ANIMAL_R,
  ARENA_H,
  ARENA_W,
  AUTHORITY_HOLDBACK_MS,
  BOT_AIM_DELAY_MEAN_MS,
  BOT_AIM_DELAY_SD_MS,
  BOT_CAN_SHOOT_DIAGONALLY,
  BOT_DODGE_CHANCE,
  BOT_MIN_AIM_DELAY_MS,
  BOT_MIN_SHOT_GAP_MS,
  BOT_MIN_TELEPORT_MS,
  BOT_SHOOTING_RANGE,
  BOT_SHOT_GAP_MEAN_MS,
  BOT_SHOT_GAP_SD_MS,
  BOT_TELEPORT_MEAN_MS,
  BOT_TELEPORT_SD_MS,
  BULLET_R,
  BULLET_SPEED,
  CLIP_SIZE,
  FIRE_BUFFER_MS,
  INVULN_MS,
  MOVE_SPEED,
  RELOAD_MS,
  RESPAWN_MS,
  SHOT_COOLDOWN_MS,
  STATE_HZ,
  TELEPORT_MS,
  TURN_LOCK_MS,
} from './constants';
import { drawAnimal, drawPoof } from './draw';
import { sfx } from './audio';
import { Judge, bulletPos, type Death } from './judge';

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
  /** spawn protection ends at this time (visual only; the authority judges from the state samples) */
  invulnUntil: number;
  /** teleport animation: start time and where the animal vanishes from (null = just appears) */
  tpStart: number;
  tpFrom: { x: number; y: number } | null;
  /** time of death (shared clock); the animal comes back RESPAWN_MS later */
  deadAt: number;
  /** timestamp of the newest state received for this animal */
  stateTs: number;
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

/** Per-animal timing for the animals this client simulates (me, or bots when authority). */
interface Timers {
  nextShotAt: number;
  reloadEndsAt: number;
}

/** Bot "brain", only used by the authority. */
interface Brain {
  nextTpAt: number;
  fireAt: number;
  nextReactAt: number;
  nextLookAt: number;
  minTpAt: number;
  lastRecordAt: number;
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
  send(to: number, msg: GameMsg, reliable: boolean): void;
}

export type HudSnapshot = (Pick<AnimalState, 'slot' | 'occupied' | 'mine' | 'ammo' | 'reload' | 'frags' | 'alive'> & {
  /** this player's browser is the current hit authority ("server") */
  authority: boolean;
})[];

const CORNERS = [
  { x: 80, y: 80 },
  { x: ARENA_W - 80, y: 80 },
  { x: 80, y: ARENA_H - 80 },
  { x: ARENA_W - 80, y: ARENA_H - 80 },
];
const TOP_MARGIN = ANIMAL_R * 1.6; // ears stick out above the body

/** Fixed simulation step. The simulation is replayed in these steps against the clock, never per frame. */
const STEP_MS = 1000 / 60;
/** A tab that was suspended for longer than this is not replayed step by step. */
const MAX_CATCHUP_MS = 2000;
const PING_EVERY_MS = 1000;
const REPORT_EVERY_MS = 1500;
/** Election: wait this long for everybody's latency report ... */
const ELECTION_WAIT_MS = 1200;
/** The authority repeats its claim this often so that newcomers (whose links come up later) learn who it is. */
const CLAIM_EVERY_MS = 500;
/** ... and look again if the winner stays silent this long. */
const ELECTION_TIMEOUT_MS = 3000;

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
    ammo: CLIP_SIZE, reload: -1, alive: true, frags: 0, invulnUntil: 0, tpStart: -1e9, tpFrom: null,
    deadAt: -1e9, stateTs: -1e9,
  };
}

/**
 * Peer-to-peer game simulation.
 *
 * Time: everything runs on a shared clock (server time) and is replayed in fixed steps against it,
 * so it does not matter if the tab is hidden and rendering stops: the next advance() catches up.
 * Bullets are not integrated at all: their position is a function of the timestamp.
 *
 * Authority: the animal handlers (players) elect one authority, the one with the lowest average
 * latency to the others, and only re-elect when it leaves. The authority alone decides deaths
 * (see Judge) and simulates the bots. Everyone else just simulates bullets for display and
 * applies the authority's verdicts (`d`) - including snapping a lagging victim to where it
 * really was when it got hit.
 * With no player present there is no authority and the bots stay passive.
 */
export class Game {
  readonly animals: AnimalState[] = SPECIES.map((_, i) => freshAnimal(i));
  readonly keys: Keys = { left: false, right: false, up: false, down: false, fire: false };
  readonly judge = new Judge();
  mySlot: number | null = null;

  private selfId = 0;
  private peers: PeerInfo[] = [];
  private slotOwner: (number | null)[] = SPECIES.map(() => null);
  private authId: number | null = null;
  private epoch = 0;
  private electionStart: number | null = null;
  /** measured round trips (ms) to other peers, and the averages other players reported */
  private rtt = new Map<number, number>();
  private reports = new Map<number, number>();
  private effects: Effect[] = [];
  private timers: Timers[] = SPECIES.map(() => ({ nextShotAt: 0, reloadEndsAt: 0 }));
  private brains = new Map<number, Brain>();
  private ctx: CanvasRenderingContext2D;
  private raf = 0;
  private loop = 0;
  private simTime = 0;
  private bulletSeq = 0;
  private turnLockUntil = 0;
  private firePressedAt: number | null = null;
  private lastStateAt = 0;
  private lastBotsAt = 0;
  private lastPingAt = 0;
  private lastReportAt = 0;
  private lastClaimAt = 0;
  private lastHudAt = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private net: Net,
    /** shared clock, ms */
    private now: () => number,
    /** true once the shared clock has been synchronised with the server */
    private ready: () => boolean,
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
    if (this.mySlot === null) return;
    this.firePressedAt = this.now();
    const me = this.animals[this.mySlot];
    if (me?.alive && me.ammo === 0 && !document.hidden) sfx.play('empty', { x: me.x, own: true }); // out of ammo: dry click
  }

  start(): void {
    // The simulation is driven by a timer that is independent of rendering. Browsers throttle timers
    // in hidden tabs (to ~1/s) but advance() replays the elapsed time, and incoming network messages
    // advance it too, so a hidden tab keeps playing.
    this.loop = window.setInterval(() => this.advance(), 16);
    const draw = () => {
      this.render(this.now());
      this.raf = requestAnimationFrame(draw);
    };
    this.raf = requestAnimationFrame(draw);
  }

  stop(): void {
    clearInterval(this.loop);
    cancelAnimationFrame(this.raf);
  }

  /** The tab is visible again (or anything else wants the simulation brought up to date). */
  resume(): void {
    this.advance();
  }

  /** Snapshot for tests/debugging (`?debug` in the URL exposes the game as window.__game). */
  debugInfo() {
    return { selfId: this.selfId, authId: this.authId, epoch: this.epoch, isAuthority: this.isAuthority, now: this.now(), simTime: this.simTime, bullets: this.judge.bullets.length, rtt: Object.fromEntries(this.rtt) };
  }

  get isAuthority(): boolean {
    return this.selfId !== 0 && this.authId === this.selfId;
  }

  // ---- roster / authority ----

  setRoster(selfId: number, peers: PeerInfo[]): void {
    this.advance();
    const t = this.simTime || this.now();
    this.selfId = selfId;
    this.peers = peers;
    const owners: (number | null)[] = SPECIES.map(() => null);
    for (const p of peers) if (p.slot !== null && p.slot >= 0 && p.slot < owners.length) owners[p.slot] = p.id;

    for (const a of this.animals) {
      const owner = owners[a.slot] ?? null;
      const changed = owner !== this.slotOwner[a.slot];
      a.occupied = owner !== null;
      a.mine = owner === this.selfId;
      if (!changed) continue;
      this.timers[a.slot] = { nextShotAt: 0, reloadEndsAt: 0 }; // a new player always starts with a full clip
      this.judge.resetSlot(a.slot);
      if (owner === null) {
        // the player left: the animal stays where it is and becomes a bot
        Object.assign(a, { ammo: CLIP_SIZE, reload: -1, alive: true, frags: 0, stateTs: -1e9 });
        this.brains.delete(a.slot);
      } else {
        Object.assign(a, freshAnimal(a.slot), { occupied: true, mine: a.mine });
        if (a.mine) this.respawn(a, t, owners);
      }
    }
    this.slotOwner = owners;
    this.mySlot = this.animals.find((a) => a.mine)?.slot ?? null;

    const ids = new Set(peers.map((p) => p.id));
    for (const id of [...this.rtt.keys()]) if (!ids.has(id)) this.rtt.delete(id);
    for (const id of [...this.reports.keys()]) if (!ids.has(id)) this.reports.delete(id);
    this.tickElection(this.now());
  }

  private handlerIds(): number[] {
    return this.peers.filter((p) => p.slot !== null).map((p) => p.id);
  }

  private myAvgRtt(): number | null {
    return averageRtt(this.handlerIds().filter((id) => id !== this.selfId).map((id) => this.rtt.get(id)));
  }

  private setAuthority(id: number | null, epoch: number): void {
    if (id === this.authId && epoch === this.epoch) return;
    this.authId = id;
    this.epoch = epoch;
    if (id === this.selfId) this.brains.clear(); // take over the bots from their current state
  }

  /**
   * An authority is negotiated only when there is none: at the start, or when it left (or stopped
   * being a player). Every player announces its average latency; the lowest wins and claims the role.
   */
  private tickElection(now: number): void {
    const handlers = this.handlerIds();
    if (this.authId !== null && !handlers.includes(this.authId)) this.setAuthority(null, this.epoch);
    if (this.authId !== null || !handlers.includes(this.selfId)) {
      this.electionStart = null;
      return; // fine as is, or I am only a spectator and wait for somebody's claim
    }
    this.electionStart ??= now;
    // Never claim before the grace period is over: an authority that already exists repeats its claim
    // and would otherwise be challenged by every newcomer. Wait for the others' latency reports too.
    const ready = handlers.every((id) => id === this.selfId || this.reports.has(id));
    if (now - this.electionStart < ELECTION_WAIT_MS || (!ready && now - this.electionStart < ELECTION_WAIT_MS * 2)) return;
    const winner = pickAuthority(
      handlers.map((id) => {
        const avg = id === this.selfId ? this.myAvgRtt() : (this.reports.get(id) ?? -1);
        return { id, avgRtt: avg !== null && avg >= 0 ? avg : null };
      }),
    );
    if (winner === this.selfId) {
      this.setAuthority(this.selfId, this.epoch + 1);
      this.net.broadcast({ t: 'a', epoch: this.epoch }, true);
      this.electionStart = null;
    } else if (now - this.electionStart > ELECTION_TIMEOUT_MS) {
      this.electionStart = now; // the winner stayed silent: look again with the current roster
    }
  }

  // ---- network input ----

  handleMessage(from: number, msg: GameMsg): void {
    if (!this.ready()) return;
    this.advance();
    const now = this.now();
    switch (msg.t) {
      case 's': {
        const a = this.animals[msg.slot];
        if (!a || a.mine || this.slotOwner[msg.slot] !== from) return;
        if (![msg.ts, msg.x, msg.y, msg.f, msg.a, msg.r, msg.fr, msg.iv].every(finite)) return;
        this.receiveState(a, msg.ts, msg.x, msg.y, msg.f, msg.a, msg.r, msg.al === 1, msg.iv, now);
        a.frags = Math.max(0, Math.round(msg.fr));
        break;
      }
      case 'n': {
        if (from !== this.authId || this.isAuthority || !Array.isArray(msg.a) || !finite(msg.ts)) return;
        for (const n of msg.a.slice(0, SPECIES.length)) {
          const a = this.animals[n.slot];
          if (!a || a.occupied || ![n.x, n.y, n.f, n.a, n.r].every(finite)) continue;
          this.receiveState(a, msg.ts, n.x, n.y, n.f, n.a, n.r, n.al === 1, 0, now);
        }
        break;
      }
      case 'b': {
        const owner = this.slotOwner[msg.slot];
        // a bullet comes from its player, or from a bot via the authority
        if (owner === undefined || (owner !== null ? owner !== from : from !== this.authId)) return;
        if (![msg.ts, msg.x, msg.y, msg.vx, msg.vy].every(finite) || typeof msg.id !== 'string') return;
        const sp = Math.hypot(msg.vx, msg.vy); // never trust a remote speed beyond the rules
        if (sp === 0 || sp > BULLET_SPEED * 1.01) return;
        const ts = Math.min(msg.ts, now);
        if (ts < now - 4000) return;
        this.judge.addBullet(msg.id, msg.slot, msg.x, msg.y, msg.vx, msg.vy, ts);
        if (this.fresh(ts)) sfx.play('shot', { x: msg.x, own: false });
        break;
      }
      case 'd': {
        if (from !== this.authId || ![msg.ts, msg.x, msg.y].every(finite)) return;
        if (!this.animals[msg.victim] || typeof msg.id !== 'string') return;
        this.applyDeath({ id: msg.id, victim: msg.victim, killer: msg.killer, ts: Math.min(msg.ts, now), x: msg.x, y: msg.y });
        break;
      }
      case 'p':
        this.net.send(from, { t: 'q', c: msg.c }, false);
        break;
      case 'q': {
        const r = performance.now() - msg.c;
        if (finite(r) && r >= 0 && r < 5000) this.rtt.set(from, this.rtt.has(from) ? this.rtt.get(from)! * 0.7 + r * 0.3 : r);
        break;
      }
      case 'l':
        if (finite(msg.avg)) this.reports.set(from, msg.avg);
        break;
      case 'a': {
        if (!finite(msg.epoch) || !this.handlerIds().includes(from)) return;
        if (claimWins({ epoch: msg.epoch, from }, { epoch: this.epoch, id: this.authId })) this.setAuthority(from, msg.epoch);
        break;
      }
    }
  }

  /** A timestamped position of some animal: feeds the judge and, if newest, the visible state. */
  private receiveState(a: AnimalState, ts: number, x: number, y: number, f: number, ammo: number, r: number, alive: boolean, iv: number, now: number): void {
    ts = Math.min(ts, now);
    if (alive && !a.alive && ts < a.deadAt + RESPAWN_MS - 50) return; // stale packet from before the verdict
    const nx = clamp(x, 0, ARENA_W);
    const ny = clamp(y, 0, ARENA_H);
    const ivMs = clamp(iv, 0, 10_000);
    const late = this.judge.addSample(a.slot, { ts, x: nx, y: ny, alive, ivUntil: ts + ivMs }, this.isAuthority);
    this.publish(late);
    if (ts < a.stateTs) return; // an older packet that arrived late
    const known = a.stateTs > -1e8; // the first state of a newly met animal is silent
    a.stateTs = ts;
    if (alive && !a.alive) {
      this.startTeleport(a, nx, ny, false, ts, known);
    } else if (alive && !a.occupied && Math.hypot(nx - a.x, ny - a.y) > 60) {
      this.startTeleport(a, nx, ny, true, ts, known);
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
    a.invulnUntil = ts + ivMs;
    a.alive = alive; // includes coming back to life after a respawn
  }

  /** Authority only: announce verdicts and apply them locally. */
  private publish(deaths: Death[]): void {
    for (const d of deaths) {
      this.net.broadcast({ t: 'd', ts: d.ts, id: d.id, victim: d.victim, killer: d.killer, x: d.x, y: d.y }, true);
      this.applyDeath(d);
    }
  }

  /** Everybody applies verdicts the same way. The victim snaps to where it was at the time of the hit. */
  private applyDeath(d: Death): void {
    this.judge.markHit(d.id, d.ts);
    this.judge.markDead(d.victim, d.ts);
    const v = this.animals[d.victim];
    if (v && v.alive && d.ts >= v.deadAt) {
      v.alive = false;
      v.deadAt = d.ts;
      v.x = v.tx = d.x;
      v.y = v.ty = d.y;
      this.addDeathEffect(v);
      if (this.fresh(d.ts, 1000)) sfx.play('death', { x: d.x, own: v.mine });
    }
    const killer = this.animals[d.killer];
    if (killer?.mine && d.victim !== d.killer) killer.frags++;
  }

  // ---- simulation helpers ----

  private bodies(except?: number): Body[] {
    return this.animals.filter((a) => a.alive && a.slot !== except).map((a) => ({ slot: a.slot, x: a.x, y: a.y, facing: a.facing }));
  }

  /** Only sounds for things that just happened and while the tab is visible (a catching-up tab stays quiet). */
  private fresh(ts: number, tol = 500): boolean {
    return !document.hidden && this.now() - ts < tol;
  }

  private startTeleport(a: AnimalState, nx: number, ny: number, showFrom: boolean, t: number, sound = true): void {
    if (sound && this.fresh(t)) {
      if (showFrom) sfx.play('teleport', { x: a.x, toX: nx, own: a.mine });
      else sfx.play('spawn', { x: nx, own: a.mine });
    }
    a.tpFrom = showFrom ? { x: a.x, y: a.y } : null;
    a.tpStart = t;
    a.x = a.tx = nx;
    a.y = a.ty = ny;
  }

  private isTeleporting(a: AnimalState, t: number): boolean {
    return t - a.tpStart < TELEPORT_MS;
  }

  private playerSlots(owners = this.slotOwner): Set<number> {
    return new Set(owners.flatMap((o, i) => (o !== null ? [i] : [])));
  }

  /** Coming back from the dead keeps the clip/reload state: a reload in progress carries on. */
  private respawn(a: AnimalState, t: number, owners = this.slotOwner): void {
    const spot = pickSpot(a.slot, this.bodies(a.slot), this.playerSlots(owners)) ?? CORNERS[a.slot]!;
    a.alive = true;
    a.invulnUntil = a.occupied ? t + INVULN_MS : 0; // bots get no spawn protection
    this.startTeleport(a, spot.x, spot.y, false, t);
    if (a.mine) this.sendState(a, t, true);
  }

  private addEffect(x: number, y: number, color: string): void {
    this.effects.push({ x, y, start: this.now(), dur: 500, color });
  }

  /** Cartoon death: the animal tumbles away while blood sprays and leaves a stain on the grass. */
  private addDeathEffect(a: AnimalState): void {
    const drops = Array.from({ length: 22 }, () => ({ a: rand(0, Math.PI * 2), v: rand(25, 95), s: rand(2.5, 6) }));
    const stains = Array.from({ length: 9 }, () => {
      const ang = rand(0, Math.PI * 2);
      const d = rand(0, 34);
      return { dx: Math.cos(ang) * d, dy: Math.sin(ang) * d * 0.8, r: rand(5, 16) };
    });
    this.effects.push({ x: a.x, y: a.y, start: this.now(), dur: 3600, color: '#c1121f', death: { slot: a.slot, facing: a.facing, drops, stains } });
  }

  /** Reload bookkeeping shared by me and the bots I simulate. */
  private tickReload(a: AnimalState, t: number): void {
    const tm = this.timers[a.slot]!;
    if (a.reload < 0) return;
    a.reload = clamp(1 - (tm.reloadEndsAt - t) / RELOAD_MS, 0, 1);
    if (t >= tm.reloadEndsAt) {
      a.reload = -1;
      a.ammo = CLIP_SIZE;
      if (a.mine && this.fresh(t, 1000)) sfx.play('reload', { x: a.x, own: true }); // only the reloading player hears it
    }
  }

  private canFire(a: AnimalState, t: number): boolean {
    return a.alive && a.reload < 0 && a.ammo > 0 && t >= this.timers[a.slot]!.nextShotAt && !this.isTeleporting(a, t);
  }

  private fire(a: AnimalState, t: number, cooldown = SHOT_COOLDOWN_MS): void {
    const tm = this.timers[a.slot]!;
    tm.nextShotAt = t + cooldown;
    a.invulnUntil = 0; // shooting ends spawn protection
    a.ammo--;
    const m = muzzle(a, a.facing);
    const id = `${this.selfId}-${this.bulletSeq++}`;
    const vx = Math.cos(a.facing) * BULLET_SPEED;
    const vy = Math.sin(a.facing) * BULLET_SPEED;
    this.judge.addBullet(id, a.slot, m.x, m.y, vx, vy, t);
    if (this.fresh(t)) sfx.play('shot', { x: m.x, own: a.mine });
    // everything a remote simulation needs: origin, velocity and the timestamp of the shot
    this.net.broadcast({ t: 'b', ts: t, id, slot: a.slot, x: m.x, y: m.y, vx, vy }, true);
    if (a.ammo === 0) {
      a.reload = 0;
      tm.reloadEndsAt = t + RELOAD_MS;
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

  private activeBullets(t: number) {
    return this.judge.bullets
      .filter((b) => b.hitAt === undefined && t >= b.t0 && t < b.tEnd)
      .map((b) => ({ slot: b.slot, ...bulletPos(b, t), vx: b.vx, vy: b.vy }));
  }

  // ---- simulation ----

  /** Bring the simulation up to the current time (any number of fixed steps), then do the network chores. */
  private advance(): void {
    const now = this.now();
    if (!this.ready()) return; // the shared clock is not known yet: timestamps would be meaningless
    if (this.simTime === 0 || this.simTime - now > 250) this.simTime = now; // first run, or the clock was corrected backwards
    if (now - this.simTime > MAX_CATCHUP_MS) this.simTime = now - MAX_CATCHUP_MS;
    while (this.simTime + STEP_MS <= now) {
      this.simTime += STEP_MS;
      this.step(STEP_MS / 1000, this.simTime);
    }
    this.judge.predict(now);
    this.network(now);
  }

  private step(dt: number, t: number): void {
    const me = this.mySlot !== null ? this.animals[this.mySlot] : undefined;
    if (me) this.updateMe(me, dt, t);
    if (this.isAuthority) for (const a of this.animals) if (!a.occupied) this.updateBot(a, t);
    // remote players glide toward their last reported position (display only)
    const k = Math.min(1, dt * 14);
    for (const a of this.animals) {
      if (a.occupied && !a.mine) {
        a.x += (a.tx - a.x) * k;
        a.y += (a.ty - a.y) * k;
      }
    }
  }

  private network(now: number): void {
    const me = this.mySlot !== null ? this.animals[this.mySlot] : undefined;
    if (this.isAuthority) this.publish(this.judge.evaluate(now - AUTHORITY_HOLDBACK_MS));

    if (me && now - this.lastStateAt >= 1000 / STATE_HZ) {
      this.lastStateAt = now;
      this.sendState(me, now, false);
    }
    if (this.isAuthority && now - this.lastBotsAt >= 1000 / STATE_HZ) {
      this.lastBotsAt = now;
      const bots = this.animals.filter((a) => !a.occupied);
      for (const a of bots) this.recordBot(a, now);
      if (bots.length) {
        this.net.broadcast(
          { t: 'n', ts: now, a: bots.map((a) => ({ slot: a.slot, x: Math.round(a.x * 10) / 10, y: Math.round(a.y * 10) / 10, f: Math.round(a.facing * 100) / 100, a: a.ammo, r: Math.round(a.reload * 100) / 100, al: a.alive ? 1 : 0 })) },
          false,
        );
      }
    }
    if (me && now - this.lastPingAt >= PING_EVERY_MS) {
      this.lastPingAt = now;
      this.net.broadcast({ t: 'p', c: performance.now() }, false);
    }
    if (me && now - this.lastReportAt >= REPORT_EVERY_MS) {
      this.lastReportAt = now;
      this.net.broadcast({ t: 'l', avg: this.myAvgRtt() ?? -1 }, true);
    }
    if (this.isAuthority && now - this.lastClaimAt >= CLAIM_EVERY_MS) {
      this.lastClaimAt = now;
      this.net.broadcast({ t: 'a', epoch: this.epoch }, true);
    }
    this.tickElection(now);
    this.judge.prune(now);
    if (now - this.lastHudAt >= 66) {
      this.lastHudAt = now;
      this.onHud(
        this.animals.map(({ slot, occupied, mine, ammo, reload, frags, alive }) => ({
          slot, occupied, mine, ammo, reload, frags, alive,
          authority: this.authId !== null && this.slotOwner[slot] === this.authId,
        })),
      );
    }
  }

  /**
   * Movement: pressing a direction first TURNS the animal on the spot; it only walks once it
   * already faces that way or the key is held a moment longer. A quick tap = pure turn.
   */
  private updateMe(me: AnimalState, dt: number, t: number): void {
    this.tickReload(me, t); // reloading continues while dead
    if (!me.alive) {
      if (t >= me.deadAt + RESPAWN_MS) this.respawn(me, t);
      return;
    }
    const dx = Number(this.keys.right) - Number(this.keys.left);
    const dy = Number(this.keys.down) - Number(this.keys.up);
    if (dx || dy) {
      const want = Math.atan2(dy, dx);
      if (!sameDir(want, me.facing)) {
        me.facing = want;
        this.turnLockUntil = t + TURN_LOCK_MS;
      } else if (t >= this.turnLockUntil) {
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
      if (t - this.firePressedAt > FIRE_BUFFER_MS) this.firePressedAt = null;
      else if (this.canFire(me, t)) {
        this.firePressedAt = null;
        this.fire(me, t);
      }
    }
  }

  // ---- bots (authority only) ----

  private brain(slot: number, t: number): Brain {
    let b = this.brains.get(slot);
    if (!b) {
      b = { nextTpAt: t + botTeleportGap() * 0.6, fireAt: 0, nextReactAt: 0, nextLookAt: 0, minTpAt: 0, lastRecordAt: 0 };
      this.brains.set(slot, b);
    }
    return b;
  }

  /** The authority writes the bots' own history into the judge (exactly, at the moment things change). */
  private recordBot(a: AnimalState, t: number): void {
    this.judge.addSample(a.slot, { ts: t, x: a.x, y: a.y, alive: a.alive, ivUntil: 0 });
  }

  private botTeleport(a: AnimalState, brain: Brain, t: number): void {
    const spot = pickSpot(a.slot, this.bodies(a.slot), this.playerSlots(), Math.random, { ...BOT_AIM, attackBias: 4 });
    brain.nextTpAt = t + botTeleportGap(); // every bot has its own rhythm
    brain.minTpAt = t + 700;
    if (!spot) return;
    this.recordBot(a, t - 1);
    this.startTeleport(a, spot.x, spot.y, true, t);
    this.recordBot(a, t);
    const shot = bestShot(a, this.bodies(a.slot), BOT_AIM);
    if (shot) a.facing = shot.angle;
    brain.fireAt = t + botAimDelay();
  }

  private updateBot(a: AnimalState, t: number): void {
    const brain = this.brain(a.slot, t);
    this.tickReload(a, t); // reloading continues while dead
    if (!a.alive) {
      if (t >= a.deadAt + RESPAWN_MS) {
        const spot = pickSpot(a.slot, this.bodies(a.slot), this.playerSlots(), Math.random, { ...BOT_AIM, attackBias: 4 });
        if (spot) {
          a.alive = true;
          this.startTeleport(a, spot.x, spot.y, false, t);
          this.recordBot(a, t);
        }
      }
      return;
    }
    if (this.isTeleporting(a, t)) return;
    if (t - brain.lastRecordAt >= 100) {
      brain.lastRecordAt = t;
      this.recordBot(a, t);
    }

    // dodge: an incoming bullet makes the bot hop away
    if (t >= brain.nextReactAt) {
      brain.nextReactAt = t + 120;
      if (t >= brain.minTpAt && isThreatened(a, this.activeBullets(t)) && Math.random() < BOT_DODGE_CHANCE) return this.botTeleport(a, brain, t);
    }
    if (t >= brain.nextTpAt) return this.botTeleport(a, brain, t);

    const targets = this.bodies(a.slot);
    const shot = bestShot(a, targets, BOT_AIM);
    if (shot) {
      // turn on the spot, take a moment to aim, then shoot
      if (!sameDir(a.facing, shot.angle)) {
        a.facing = shot.angle;
        brain.fireAt = t + botAimDelay();
      }
      if (t >= brain.fireAt && this.canFire(a, t)) this.fire(a, t, botShotGap());
    } else if (t >= brain.nextLookAt) {
      brain.nextLookAt = t + rand(600, 1800);
      const near = targets.sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y))[0];
      if (near) {
        const want = Math.atan2(near.y - a.y, near.x - a.x);
        const dirs = allowedDirs(BOT_AIM.diagonals);
        a.facing = dirs.reduce((best, d) => (Math.abs(Math.atan2(Math.sin(d - want), Math.cos(d - want))) < Math.abs(Math.atan2(Math.sin(best - want), Math.cos(best - want))) ? d : best), dirs[0]!);
      }
    }
  }

  private sendState(me: AnimalState, t: number, reliable: boolean): void {
    const iv = Math.max(0, Math.round(me.invulnUntil - t));
    this.judge.addSample(me.slot, { ts: t, x: me.x, y: me.y, alive: me.alive, ivUntil: t + iv });
    this.net.broadcast(
      {
        t: 's', ts: t, slot: me.slot, x: Math.round(me.x * 10) / 10, y: Math.round(me.y * 10) / 10,
        f: Math.round(me.facing * 100) / 100, a: me.ammo, r: Math.round(me.reload * 100) / 100,
        al: me.alive ? 1 : 0, iv, fr: me.frags,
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

    // bullets are a pure function of time: position = origin + velocity * (now - shot time)
    for (const jb of this.judge.bullets) {
      if (now < jb.t0 || now >= jb.tEnd || now >= Math.min(jb.hitAt ?? Infinity, jb.predHitAt ?? Infinity)) continue;
      const pos = bulletPos(jb, now);
      const b = { slot: jb.slot, x: pos.x, y: pos.y, vx: jb.vx, vy: jb.vy };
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
