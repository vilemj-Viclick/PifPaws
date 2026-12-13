import { describe, expect, it } from 'vitest';
import { ANIMAL_R, ARENA_H, ARENA_W, NPC_PERIOD_MS, NPC_TELEPORT_MS } from './constants';
import { npcPose, npcSpot } from './npc';

describe('npc teleporting', () => {
  it('is deterministic for the same slot and time', () => {
    expect(npcPose(2, 123456)).toEqual(npcPose(2, 123456));
  });

  it('stays inside the arena', () => {
    for (let cell = 0; cell < 200; cell++) {
      const { x, y } = npcSpot(1, cell);
      expect(x).toBeGreaterThan(ANIMAL_R);
      expect(x).toBeLessThan(ARENA_W - ANIMAL_R);
      expect(y).toBeGreaterThan(ANIMAL_R);
      expect(y).toBeLessThan(ARENA_H - ANIMAL_R);
    }
  });

  it('animates for the first part of each period, then rests', () => {
    const t0 = 10 * NPC_PERIOD_MS;
    const early = npcPose(0, t0 + NPC_TELEPORT_MS / 2);
    expect(early.leaving).not.toBeNull();
    expect(early.arriving.scale).toBeCloseTo(0.5);
    const late = npcPose(0, t0 + NPC_TELEPORT_MS + 1);
    expect(late.leaving).toBeNull();
    expect(late.arriving.scale).toBe(1);
  });
});
