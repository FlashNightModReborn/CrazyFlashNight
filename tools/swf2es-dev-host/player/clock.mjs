// RAF owns foreground time. A delayed host message cannot manufacture a
// second player step or pre-empt an on-time RAF at a half-frame boundary.
export class FrameClock {
  constructor() {
    this.lastRaf = -Infinity;
    this.last = 0;
    this.ticks = { raf: 0, timer: 0, pulse: 0, ignored: 0 };
  }
  // Stay overlapped during animation. A newly accepted pointer edge can
  // request the very next simulated pose instead. A continuous stream of
  // passive moves must not turn the entire fight into advance-first mode.
  inputTurn(message, step, now) {
    if (message === 675) return;
    if (message === 512) {
      if (this.lastAim != null && now - this.lastAim < 100) return;
      this.lastAim = now;
    }
    this.response = step;
  }
  clearInput() {
    this.lastAim = null;
    this.response = null;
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
