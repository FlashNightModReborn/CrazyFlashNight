// RAF owns foreground time. A delayed host message cannot manufacture a
// second player step or pre-empt an on-time RAF at a half-frame boundary.
export class FrameClock {
  constructor() {
    this.lastRaf = -Infinity;
    this.last = 0;
    this.ticks = { raf: 0, timer: 0, pulse: 0, ignored: 0 };
  }
  active(now) { return now - this.lastRaf < 125; }
  delta(now, source, forced) {
    if (source === 'raf') this.lastRaf = now;
    const dt = now - this.last;
    if (dt <= 0 || (source !== 'raf' && (dt < 30 || (!forced && this.active(now))))) {
      this.ticks.ignored++;
      return 0;
    }
    this.last = now;
    this.ticks[source]++;
    return dt;
  }
}
