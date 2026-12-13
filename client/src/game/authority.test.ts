import { describe, expect, it } from 'vitest';
import { averageRtt, claimWins, pickAuthority } from './authority';

describe('authority election', () => {
  it('picks the player with the lowest average latency', () => {
    expect(pickAuthority([{ id: 3, avgRtt: 80 }, { id: 5, avgRtt: 25 }, { id: 9, avgRtt: 40 }])).toBe(5);
  });
  it('breaks ties by lowest id, prefers known latency, handles nobody', () => {
    expect(pickAuthority([{ id: 7, avgRtt: 30 }, { id: 4, avgRtt: 30 }])).toBe(4);
    expect(pickAuthority([{ id: 1, avgRtt: null }, { id: 2, avgRtt: 500 }])).toBe(2);
    expect(pickAuthority([])).toBeNull();
    expect(pickAuthority([{ id: 8, avgRtt: null }])).toBe(8);
  });
  it('averages only known values', () => {
    expect(averageRtt([10, undefined, 30])).toBe(20);
    expect(averageRtt([undefined])).toBeNull();
  });
  it('resolves competing claims the same way everywhere', () => {
    expect(claimWins({ epoch: 2, from: 9 }, { epoch: 1, id: 1 })).toBe(true);
    expect(claimWins({ epoch: 1, from: 9 }, { epoch: 1, id: 4 })).toBe(false);
    expect(claimWins({ epoch: 1, from: 3 }, { epoch: 1, id: 4 })).toBe(true);
    expect(claimWins({ epoch: 0, from: 3 }, { epoch: 1, id: null })).toBe(true);
  });
});
