/**
 * Shared clock. Every client estimates the offset between its own clock and the signaling
 * server's clock (NTP style: keep the sample with the smallest round trip), so all timestamps
 * in game messages are on one common axis ("server time", ms).
 */
export class Clock {
  private offset = 0;
  private samples: { rtt: number; offset: number }[] = [];
  /** true after the first answer from the server */
  synced = false;

  /** Monotonic local epoch-like time in ms (unaffected by tab throttling or system clock changes). */
  private local(): number {
    return performance.timeOrigin + performance.now();
  }

  /** Current shared time in ms. */
  now = (): number => this.local() + this.offset;

  /** Local time to stamp into a ping. */
  stamp(): number {
    return this.local();
  }

  /** Feed a pong: `c` is the stamp from the ping, `s` the server's time when it answered. */
  onPong(c: number, s: number): void {
    const recv = this.local();
    const rtt = recv - c;
    if (rtt < 0 || rtt > 5000) return;
    this.samples.push({ rtt, offset: s + rtt / 2 - recv });
    if (this.samples.length > 12) this.samples.shift();
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.offset = best.offset;
    this.synced = true;
  }
}
