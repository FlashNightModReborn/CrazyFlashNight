// swf2es 0.1.75 development projector. No prototype or renderer-package edits.
// One exclusive wall-time bucket per instant, including recursive calls. Timers
// stop when the synchronous JS method returns, NOT when GPU work completes.
const fields = [
  'i', 'tickSelf', 'queueInTick', 'queueOther', 'advanceWalk', 'advanceExecute',
  'walk', 'execute', 'drawVm', 'ticks', 'queuesInTick', 'queuesOther',
  'advanceWalks', 'advanceExecutes', 'walks', 'executes', 'drawVmCalls', 'unchanged'
];
const TICK = 1, QUEUE = 2, WALK = 3, EXECUTE = 4;
const limit = 512;
const clock = () => performance.now();

// The switches are deliberately independent. Observing is not permission to
// skip draws, and skipping alone does not install any timing wrappers.
export function installDetail(options, vm, view, now = clock) {
  const measure = options?.phaseProfile === true && options.deProfile === true;
  const skip = options?.skipUnchanged === true;
  if (!measure && !skip) return null;

  let status = measure ? 'ready' : 'off';
  let checking = typeof view?.unchanged === 'function';
  let rows = [], dropped = 0, row = null;
  let drawing = false, bucket = 0, last = 0, ticking = 0;
  const undo = [];

  // A timing failure must not swallow or replace the original call's result.
  function select(next) {
    if (bucket === next) return;
    const at = now();
    if (bucket) row[bucket] += at - last;
    bucket = next;
    last = at;
  }

  function hook(owner, name, kind) {
    const original = owner?.[name];
    if (typeof original !== 'function') throw Error('unsupported hook');
    const own = Object.getOwnPropertyDescriptor(owner, name);
    if (own && (!own.writable || !('value' in own))) throw Error('read-only hook');
    function timed(...args) {
      const active = row;
      if (!active || this !== owner) return Reflect.apply(original, this, args);
      const parent = bucket;
      const next = drawing ? (kind === WALK ? 6 : kind === EXECUTE ? 7 : 8)
        : kind === TICK ? 1 : kind === QUEUE ? (ticking ? 2 : 3) : kind === WALK ? 4 : 5;
      if (kind === TICK) ticking++;
      active[8 + next]++;
      try { select(next); } catch { status = 'clock'; row = null; }
      try {
        return Reflect.apply(original, this, args);
      } finally {
        if (kind === TICK) ticking--;
        if (row === active) {
          try { select(parent); } catch { status = 'clock'; row = null; }
        }
      }
    }
    Object.defineProperty(owner, name, own ? { ...own, value: timed }
      : { configurable: true, writable: true, value: timed });
    undo.push(() => {
      if (owner[name] !== timed) return; // Never overwrite another observer.
      if (own) Object.defineProperty(owner, name, own);
      else delete owner[name];
    });
  }

  function remove() {
    row = null;
    while (undo.length) {
      try { undo.pop()(); } catch { /* The scope is inactive even if frozen. */ }
    }
  }

  if (measure) {
    try {
      hook(vm, 'tick', TICK);
      hook(vm.queue, 'run', QUEUE);
      hook(view, 'walkFrom', WALK);
      hook(view.backend, 'execute', EXECUTE);
    } catch {
      remove();
      status = 'unsupported';
    }
  }

  return {
    begin() {
      if (status !== 'ready') return;
      drawing = false;
      bucket = ticking = 0;
      row = new Array(fields.length).fill(0);
      row[17] = -1;
    },
    drawing() { drawing = true; },
    // Host calls this only on non-forced, dirty, non-interpolated draws.
    // No changes to Player.advance, painter cadence, or the refresh deadline.
    skip(stage) {
      if (!checking || (!row && !skip)) return false;
      let same;
      try { same = view.unchanged(stage) === true; }
      catch {
        checking = false;
        if (row) row[17] = -2;
        return false;
      }
      if (row) row[17] = same ? (skip ? 2 : 1) : 0;
      return same && skip;
    },
    finish(index) {
      if (!row) return;
      const sample = row;
      row = null;
      if (index >= limit || rows.length >= limit) { dropped++; return; }
      sample[0] = index;
      for (let i = 1; i <= 8; i++) sample[i] = Math.round(sample[i] * 1000) / 1000;
      rows.push(sample);
    },
    attach(report) {
      if (!measure) return;
      const de = { version: 1, status, skipUnchanged: skip, checking, fields, rows, dropped };
      rows = [];
      dropped = 0;
      report.de = de;
      // Keep the original v1 data if a delayed probe risks the C# log cap.
      if (report.rows.length > 256 && JSON.stringify(report).length > 130000) {
        de.dropped += de.rows.length;
        de.rows = [];
        de.truncated = true;
        if (JSON.stringify(report).length > 131072) delete report.de;
      }
    },
    get status() { return status; },
    dispose() { remove(); status = 'disposed'; rows = []; }
  };
}
