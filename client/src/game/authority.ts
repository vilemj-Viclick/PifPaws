/**
 * Authority election helpers (pure functions).
 *
 * The authority is the player whose average round trip to the other players is lowest. It is only
 * (re)negotiated when there is none, i.e. at the start and when the current one leaves.
 */

export interface Candidate {
  id: number;
  /** average RTT in ms to the other players, null = unknown (loses against any known value) */
  avgRtt: number | null;
}

/** Lowest average latency wins; ties go to the lowest id so everybody computes the same winner. */
export function pickAuthority(candidates: readonly Candidate[]): number | null {
  let best: Candidate | null = null;
  for (const c of candidates) {
    const v = c.avgRtt ?? Infinity;
    const bv = best ? (best.avgRtt ?? Infinity) : Infinity;
    if (!best || v < bv || (v === bv && c.id < best.id)) best = c;
  }
  return best ? best.id : null;
}

export function averageRtt(values: readonly (number | undefined)[]): number | null {
  const known = values.filter((v): v is number => v !== undefined && Number.isFinite(v) && v >= 0);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
}

/** Should a claim for `epoch` by `from` replace the current authority? Higher epoch wins, then lower id. */
export function claimWins(claim: { epoch: number; from: number }, current: { epoch: number; id: number | null }): boolean {
  if (current.id === null) return true;
  return claim.epoch > current.epoch || (claim.epoch === current.epoch && claim.from < current.id);
}
