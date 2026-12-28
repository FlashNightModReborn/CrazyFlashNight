// Development-only timing. Durations are JS wall time through the host call's
// return. None of these readings is a GPU completion or display timestamp.
export function devSettings(options) {
  return {
    phaseProfile: options?.phaseProfile === true,
    visual: options?.visual === true,
    imageDecoding: options?.firstUse === true ? 'first-use' : 'load',
    drawer: options?.gpuDrawer === true ? 'gpu' : 'auto'
  };
}

const stages = ['gap', 'idle', 'advance', 'draw', 'flush', 'requestFrame', 'busy'];
const fields = ['at', 'source', 'steps', ...stages];
const rounded = n => Math.round(n * 1000) / 1000;

function distribution(rows, column) {
  const values = [];
  let sum = 0;
  for (const row of rows) {
    const value = row[column];
    if (value == null) continue;
    sum += value;
    values.push(value);
  }
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const n = values.length;
  const percentile = p => values[Math.ceil(n * p) - 1];
  return { n, sum: rounded(sum), p50: percentile(.5), p95: percentile(.95),
    p99: percentile(.99), max: values[n - 1] };
}

// Snapshot current cache occupancy separately from monotonically accumulated
// operations. Geometry and text runs can shrink, so their deltas are signed.
function counters(view) {
  const { geometryCount, textRuns, textRasterized, undrawnTexts,
    displayBitmapCount, displayBitmapBytes } = view;
  const drawer = view.drawerCounts;
  const cache = { geometryCount, textRuns, textRasterized, undrawnTexts,
    displayBitmapCount, displayBitmapBytes, strokeContexts: view.counts.strokeContexts,
    strokeReuses: view.counts.strokeReuses };
  if (!drawer) return { drawer: null, cache };
  const { cpu, gpu, readbacks, uploads, checked, fallbacks, reused } = drawer;
  return { drawer: { cpu, gpu, readbacks, uploads, checked, fallbacks, reused }, cache };
}

function delta(current, previous) {
  if (!current || !previous) return null;
  return Object.fromEntries(Object.keys(current).map(k => [k, current[k] - previous[k]]));
}

export class PhaseProfile {
  constructor(view, now) {
    this.begin = now;
    this.previous = counters(view);
    this.lastEnd = null;
    this.rows = [];
    this.dropped = 0;
    this.seq = 0;
  }

  // Store only scalar fields and a fixed source name. Never retain game data,
  // input, socket content or URLs. A delayed probe cannot grow memory unboundedly.
  record(sample) {
    const { at, source, steps, gap, advance, draw, flush, requestFrame, busy } = sample;
    const paint = source === 'paint';
    const idle = !paint && this.lastEnd != null ? at - this.lastEnd : null;
    if (!paint) this.lastEnd = at + busy;
    if (this.rows.length >= 512) { this.dropped++; return; }
    const kind = ['paint', 'raf', 'pulse', 'timer'].includes(source) ? source : 'other';
    const row = [at, kind, steps, gap, idle, advance, draw, flush, requestFrame, busy];
    for (let i = 0; i < row.length; i++) {
      if (i !== 1) row[i] = Number.isFinite(row[i]) ? rounded(row[i]) : null;
    }
    this.rows.push(row);
  }

  // Drain alongside the existing ~3s probe, never in advance(), so sorting
  // and serialization are excluded from the duration given to Player.advance.
  drain(view, now, originMs) {
    if (!this.rows.length) return null;
    const current = counters(view);
    const report = {
      type: 'phase-profile', version: 1, seq: ++this.seq,
      originMs, windowBeginMs: rounded(this.begin), windowEndMs: rounded(now),
      stages: Object.fromEntries(stages.map(k => [k, distribution(this.rows, fields.indexOf(k))])),
      drawerDelta: delta(current.drawer, this.previous.drawer),
      cache: current.cache, cacheDelta: delta(current.cache, this.previous.cache),
      dropped: this.dropped, fields, rows: this.rows
    };
    this.begin = now;
    this.previous = current;
    this.rows = [];
    this.dropped = 0;
    return report;
  }
}
