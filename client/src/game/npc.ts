import { ANIMAL_R, ARENA_H, ARENA_W, NPC_PERIOD_MS, NPC_TELEPORT_MS } from './constants';

/** Small deterministic PRNG (mulberry32) so every client agrees on NPC spots. */
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function npcSpot(slot: number, cell: number): { x: number; y: number } {
  const r = rand(slot * 1_000_003 + cell * 7919 + 17);
  const m = ANIMAL_R + 20;
  return { x: m + r() * (ARENA_W - 2 * m), y: m + r() * (ARENA_H - 2 * m) };
}

export interface NpcPose {
  /** the animal appearing at the new spot (scale 0..1) */
  arriving: { x: number; y: number; scale: number };
  /** the animal vanishing from the previous spot, null once finished */
  leaving: { x: number; y: number; scale: number } | null;
}

/** Position of an unplayed animal at wall-clock time `nowMs`. */
export function npcPose(slot: number, nowMs: number): NpcPose {
  const cell = Math.floor(nowMs / NPC_PERIOD_MS);
  const phase = nowMs - cell * NPC_PERIOD_MS;
  const here = npcSpot(slot, cell);
  if (phase >= NPC_TELEPORT_MS) return { arriving: { ...here, scale: 1 }, leaving: null };
  const p = phase / NPC_TELEPORT_MS;
  const prev = npcSpot(slot, cell - 1);
  return { arriving: { ...here, scale: p }, leaving: { ...prev, scale: 1 - p } };
}
