import { MOVIE, resourcePath } from './bridge.mjs';

// Development-only timing. Durations are JS wall time through the host call's
// return. None of these readings is a GPU completion or display timestamp.
export function devSettings(options) {
  const phaseProfile = options?.phaseProfile === true;
  return {
    phaseProfile,
    visual: options?.visual === true,
    ...(options?.gpuWorld === true ? { gpuWorld: true } : {}),
    ...(options?.gpuWorld === true && options?.gpuRoot === true ? { gpuRoot: true } : {}),
    ...(options?.gpuWorld === true && options.gpuRoot === true && ['overlap','fresh'].includes(options.rootPace) &&
       options.visual !== true && !phaseProfile && options.skipUnchanged !== true
      ? { rootPace: options.rootPace } : {}),
    ...(options?.paceStats === true ? { paceStats: true } : {}),
    imageDecoding: options?.firstUse === true ? 'first-use' : 'load',
    drawer: options?.gpuDrawer === true ? 'gpu' : 'auto',
    deProfile: phaseProfile && options?.deProfile === true,
    skipUnchanged: options?.skipUnchanged === true
  };
}

// Probe v1. A priority turn is an ordinary step. Samples contain no coordinates.
// A write settles in the interval where its promise completes.
const paceFields = ['gap', 'idle', 'busy', 'advance', 'draw', 'flush', 'submit', 'make', 'write', 'settle', 'late'];
const roundPace = n => Math.round(n * 100) / 100;
export class PaceStats {
  constructor(begin) {
    this.begin = begin;
    this.end = null;
    this.marks = [];
    this.lastMove = -Infinity;
    this.pending = 0;
    this.reset();
  }

  reset() {
    this.zeros = this.steps = this.multi = this.paints = this.skips = this.inputTurns = 0;
    this.hiPending = this.pending;
    this.costs = Object.create(null);
    for (const name of paceFields)
      this.costs[name] = { n: 0, sum: 0, max: 0, ge67: 0, ge100: 0 };
  }

  add(name, ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    const target = this.costs[name];
    target.n++;
    target.sum += ms;
    if (ms > target.max) target.max = ms;
    if (ms >= 67) target.ge67++;
    if (ms >= 100) target.ge100++;
  }

  moved(at, dt, elapsed, steps) {
    this.add('gap', dt);
    if (this.end !== null) this.add('idle', at - this.end);
    this.add('advance', elapsed);
    this.steps += steps;
    if (steps === 0) this.zeros++;
    if (steps > 1) this.multi++;
  }

  complete(at, busy) {
    this.end = at + busy;
    this.add('busy', busy);
  }

  enqueued(pending) {
    this.pending = pending;
    if (pending > this.hiPending) this.hiPending = pending;
  }

  input(m, step, now) {
    if (m.op === 'cancel' || m.op === 'paint') { this.marks.length = 0; return; }
    if (m.op !== 'input' || !(m.acceptedQpcMs > 0) || !Number.isFinite(m.acceptedQpcMs)) return;
    if (m.message === 512) {
      if (now - this.lastMove < 80) return;
      this.lastMove = now;
    }
    if (this.marks.length === 16) this.marks.shift();
    this.marks.push({seq:m.seq, message:m.message, qpc:m.acceptedQpcMs, step, at:now});
  }

  published(step, pts, now, emit) {
    for (const m of this.marks) {
      if (step <= m.step || now - m.at > 2000) continue;
      emit('event=gpu_input_submit seq=' + m.seq + ' message=' + m.message +
        ' qpc=' + roundPace(m.qpc) + ' before=' + m.step + ' submitted=' + step +
        ' pts=' + pts + ' jsMs=' + roundPace(now - m.at));
    }
    if (this.marks.length) this.marks = this.marks.filter(m => step <= m.step && now - m.at <= 2000);
  }

  drain(now) {
    const costs = this.costs;
    for (const name of paceFields) {
      costs[name].sum = roundPace(costs[name].sum);
      costs[name].max = roundPace(costs[name].max);
    }
    const out = {
      v: 1, from: roundPace(this.begin), to: roundPace(now),
      steps: this.steps, zero: this.zeros, multi: this.multi, rescues: 0, inputTurns: this.inputTurns,
      paints: this.paints, skips: this.skips,
      pending: this.pending, hiPending: this.hiPending, costs
    };
    this.begin = now;
    this.reset();
    return out;
  }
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

const DECODED_IMAGE_SCOPE = 'observable_buffers_excluding_lazy_lossless';

function emptyDecodeBucket() {
  return { decodes: 0, totalMs: 0, maxMs: 0, over33: 0, over100: 0, errors: 0 };
}

function copyRoundedBucket(b) {
  return {
    decodes: b.decodes,
    totalMs: rounded(b.totalMs),
    maxMs: rounded(b.maxMs),
    over33: b.over33,
    over100: b.over100,
    errors: b.errors
  };
}

function recordBucket(b, dt, threw) {
  b.decodes++;
  b.totalMs += dt;
  if (dt > b.maxMs) b.maxMs = dt;
  if (dt > 33) b.over33++;
  if (dt > 100) b.over100++;
  if (threw) b.errors++;
}

function extractArrayBuffer(value) {
  if (!value || typeof value !== 'object') return null;
  const pxDesc = Object.getOwnPropertyDescriptor(value, 'pixels');
  if (!pxDesc || !('value' in pxDesc)) return null;
  const px = pxDesc.value;
  if (!px) return null;
  if (px instanceof ArrayBuffer) return px;
  if (ArrayBuffer.isView(px) && px.buffer instanceof ArrayBuffer) return px.buffer;
  return null;
}

function findInheritedMethod(owner, name) {
  let proto = Object.getPrototypeOf(owner);
  while (proto) {
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (desc) {
      return 'value' in desc && typeof desc.value === 'function' ? desc.value : null;
    }
    proto = Object.getPrototypeOf(proto);
  }
  return null;
}

// The player resolves AVM1 URLs into the development tree. Only keep names of
// game assets, never raw URLs, query strings, user paths or unknown schemes.
function assetName(url) {
  const path = resourcePath(url);
  if (!path) return null;
  const name = decodeURIComponent(path.slice('/res/'.length));
  if (name === MOVIE || /^scripts\/asLoader(?:Logic|Shared|Bootstrap)?\.swf$/i.test(name)) return name;
  return name.length <= 160 && /^flashswf\/(?:arts|backgrounds|movies)\//i.test(name)
    && /\.swf$/i.test(name) && !/[\x00-\x1f\x7f%?#]/.test(name) ? name : null;
}

function dataValue(obj, key) {
  return obj && Object.getOwnPropertyDescriptor(obj, key)?.value;
}

// These rows contain only scalars. No SWF, Bitmap, decoded array or clip is
// retained while a delayed probe waits. The row index is local to this drain.
function createDecodeTrace(vm) {
  const hooks = { copy: false, arrived: false, importAssets: false, load: false };
  const traceFields = ['at', 'ms', 'logicFrame', 'row', 'phase', 'source', 'swf', 'id', 'bytes', 'error'];
  let phase = 'outside', index = null, rows = [], dropped = 0;
  return {
    hooks,
    enter(stage, i) {
      phase = stage;
      index = Number.isInteger(i) && i >= 0 && i < 512 ? i : null;
    },
    leave() { phase = 'outside'; index = null; },
    record(at, ms, meta, result, threw) {
      if (rows.length >= 256 || !Number.isFinite(at) || !Number.isFinite(ms)) { dropped++; return; }
      const tick = dataValue(dataValue(vm, 'media'), 'frames');
      const buffer = extractArrayBuffer(result);
      rows.push([rounded(at), rounded(ms), Number.isSafeInteger(tick) ? tick : null, index, phase,
        meta?.source ?? 'scan', meta?.swf ?? null, meta?.id ?? null, buffer?.byteLength ?? null, threw]);
    },
    attach(report) {
      const trace = { version: 1, hooks, fields: traceFields, rows, dropped };
      rows = [];
      dropped = 0;
      report.decodeTrace = trace;
      // Projector.cs caps phase-profile at 131072 characters. Prefer dropping
      // optional decode detail to losing the entire frame/bitmap window.
      if (report.rows.length > 256 || trace.rows.length > 128) {
        while (JSON.stringify(report).length > 130000) {
          if (!trace.rows.length) { delete report.decodeTrace; break; }
          const keep = trace.rows.length >> 1;
          trace.dropped += trace.rows.length - keep;
          trace.rows.length = keep;
        }
      }
    },
    clear() { rows = []; dropped = 0; }
  };
}

// Observe bitmap decode spikes and observable decoded pixel buffers without
// triggering lazy lossless getters (ch.pixels) or first-use getters (ch.late.pixels/shape),
// and without replacing Avm1's decodeImage (preserving vm.imagesAtUse === true).
// Restoration metadata is stored in a WeakMap + WeakRef set so unloaded SWF bitmaps
// and decoded ArrayBuffers are never strongly retained by telemetry (B-P03).
export function createBitmapTelemetry(playerRef, vm, now = () => performance.now(), options = null) {
  const trace = options?.phaseProfile === true ? createDecodeTrace(vm) : null;
  const scannedLibs = new WeakSet();
  const hookedLate = new WeakSet();
  const observedDecodedLate = new WeakSet();
  const beforeHookLate = new WeakSet();
  // swf2es 0.1.75 commits made in the caller after decode() returns.
  // Remember the exact successful result weakly so a later unrelated bypass
  // cannot be mistaken for this call and unloaded pixel buffers remain collectible.
  const pendingHookResults = new WeakMap();
  const knownFormat = new WeakMap();
  const trackedLibs = new Set(); // WeakRef<library>
  const restoreMeta = new WeakMap(); // owner -> Map<propName, { prevDesc, wrapped }>
  const hookedOwnerRefs = new Set(); // WeakRef<owner>

  let disposed = false;
  let startupDecodedUncovered = false;
  let lateDecodedObserved = 0;
  let lateDecodedBeforeHook = 0;
  let lateDecodedUnwrappedDelta = 0;
  let win = emptyDecodeBucket();
  const total = emptyDecodeBucket();

  function wrapOwnMethod(owner, name, buildWrapper) {
    if (!owner || typeof owner !== 'object') return false;
    // B-P07: Inspect own descriptor BEFORE reading owner[name] to avoid triggering
    // getters or constructing an invalid mixed accessor+value descriptor.
    const prevDesc = Object.getOwnPropertyDescriptor(owner, name);
    let original;
    if (prevDesc) {
      if (!('value' in prevDesc) || typeof prevDesc.value !== 'function') return false;
      if (!prevDesc.configurable && !prevDesc.writable) return false;
      original = prevDesc.value;
    } else {
      original = findInheritedMethod(owner, name);
      if (typeof original !== 'function') return false;
    }

    const wrapped = buildWrapper(original);
    const nextDesc = prevDesc
      ? { ...prevDesc, value: wrapped }
      : { configurable: true, writable: true, enumerable: false, value: wrapped };
    try {
      Object.defineProperty(owner, name, nextDesc);
    } catch {
      return false;
    }

    let propMap = restoreMeta.get(owner);
    if (!propMap) {
      propMap = new Map();
      restoreMeta.set(owner, propMap);
      hookedOwnerRefs.add(new WeakRef(owner));
    }
    propMap.set(name, { prevDesc, wrapped });
    return true;
  }

  function pruneDeadOwnerRefs() {
    for (const ref of hookedOwnerRefs) {
      if (!ref.deref()) hookedOwnerRefs.delete(ref);
    }
  }

  function wrapLate(late, format, meta = null) {
    if (!late || typeof late !== 'object' || hookedLate.has(late)) return;
    hookedLate.add(late);
    if (format != null) knownFormat.set(late, format);
    if (dataValue(late, 'made') != null) {
      startupDecodedUncovered = true;
      if (!beforeHookLate.has(late)) {
        beforeHookLate.add(late);
        lateDecodedBeforeHook++;
      }
      if (!observedDecodedLate.has(late)) {
        observedDecodedLate.add(late);
        lateDecodedObserved++;
      }
      return;
    }
    wrapOwnMethod(late, 'decode', original => function timedDecode() {
      let t0 = 0;
      let hasClock = true;
      try { t0 = now(); } catch { hasClock = false; }
      let threw = false;
      let decoded;
      try {
        decoded = arguments.length === 0
          ? original.call(this)
          : Reflect.apply(original, this, arguments);
        return decoded;
      } catch (err) {
        threw = true;
        throw err;
      } finally {
        if (!disposed) {
          if (hasClock) {
            try {
              const dt = Math.max(0, now() - t0);
              recordBucket(win, dt, threw);
              recordBucket(total, dt, threw);
              trace?.record(t0, dt, meta, decoded, threw);
            } catch { /* Telemetry must never affect decode output or error. */ }
          }
          try {
            const target = this && typeof this === 'object' ? this : late;
            const made = dataValue(target, 'made');
            if (made == null && !threw && decoded && typeof decoded === 'object') {
              pendingHookResults.set(target, new WeakRef(decoded));
            } else if (made != null) {
              if (!observedDecodedLate.has(target)) {
                observedDecodedLate.add(target);
                lateDecodedObserved++;
              }
            }
          } catch { /* Telemetry must never affect decode output or error. */ }
        }
      }
    });
  }

  function inspectLibrary(lib) {
    if (disposed || !lib || typeof lib !== 'object' || scannedLibs.has(lib)) return;
    const chars = lib.characters;
    if (!chars || typeof chars.values !== 'function') return;
    scannedLibs.add(lib);
    trackedLibs.add(new WeakRef(lib));
    for (const ch of chars.values()) {
      if (!ch || ch.type !== 'bitmap') continue;
      const fmt = ch.definition?.format;
      const late = dataValue(ch, 'late');
      if (late && typeof late === 'object') {
        wrapLate(late, fmt, trace && bitmapMeta(ch, null, 'scan', null));
        continue;
      }
      if (ch.definition?.type === 'image') {
        const desc = Object.getOwnPropertyDescriptor(ch, 'pixels');
        if (desc && 'value' in desc && extractArrayBuffer(desc.value) != null) {
          startupDecodedUncovered = true;
        }
      }
    }
  }

  function inspectClip(clip) {
    if (!clip || typeof clip !== 'object') return;
    if (clip.library) inspectLibrary(clip.library);
    const content = vm?.contents?.get?.(clip);
    if (content?.library) inspectLibrary(content.library);
  }

  function discoverNewLibraries() {
    if (disposed) return;
    const p = typeof playerRef === 'function' ? playerRef() : playerRef;
    if (p?.library) inspectLibrary(p.library);
    if (vm?.main?.library) inspectLibrary(vm.main.library);
    if (Array.isArray(vm?.clips)) {
      for (const clip of vm.clips) inspectClip(clip);
    }
    if (vm?.levels && typeof vm.levels.values === 'function') {
      for (const clip of vm.levels.values()) inspectClip(clip);
    }
  }

  // In 0.1.75 import libraries can be consumed before the first frame and
  // loadMovie callbacks can execute in netDelivered, before loadsInitialized.
  // Arm only the actual lazy objects. The existing discovery path still owns
  // the library/byte census: a copied or cancelled load is not a live clip.
  function bitmapMeta(ch, key, source, swf) {
    const id = dataValue(ch, 'id') ?? key;
    return { source, swf, id: Number.isSafeInteger(id) && id >= 0 && id <= 65535 ? id : null };
  }

  function armLibrary(lib, source, url) {
    if (disposed || !lib) return;
    const chars = dataValue(lib, 'characters');
    if (!(chars instanceof Map)) return;
    const swf = assetName(url);
    for (const [key, ch] of chars) {
      if (dataValue(ch, 'type') !== 'bitmap') continue;
      const late = dataValue(ch, 'late');
      if (!late || hookedLate.has(late)) continue;
      wrapLate(late, dataValue(dataValue(ch, 'definition'), 'format'), bitmapMeta(ch, key, source, swf));
    }
  }

  if (trace) {
    // Observe the original promise without chaining a replacement into gather.
    // Register first so the consumer sees the timed decoder even on a cache hit.
    trace.hooks.copy = wrapOwnMethod(vm?.imports, 'copy', original => function timedCopy(url) {
      const result = Reflect.apply(original, this, arguments);
      try {
        Promise.prototype.then.call(result, value => {
          try { armLibrary(dataValue(value, 'library'), 'import', url); } catch { /* optional */ }
        }, () => {});
      } catch { /* Unsupported import contract: keep the original result. */ }
      return result;
    });
    trace.hooks.arrived = wrapOwnMethod(vm?.loads, 'arrived', original => function timedArrival(job, result) {
      try {
        if (dataValue(result, 'type') === 'swf' && dataValue(job, 'status') === 'pending') {
          armLibrary(dataValue(result, 'library'), 'arrived', dataValue(job, 'url'));
        }
      } catch { /* Always deliver the original job exactly once. */ }
      return Reflect.apply(original, this, arguments);
    });
    // Player.start populates the main JPEG wrappers before importAssets (if
    // present) or load. Never touch Player's pixels/shape accessors ourselves.
    for (const name of ['importAssets', 'load']) {
      trace.hooks[name] = wrapOwnMethod(vm, name, original => function timedMain() {
        try {
          const p = typeof playerRef === 'function' ? playerRef() : playerRef;
          armLibrary(dataValue(p, 'library'), 'main', dataValue(vm, 'url'));
        } catch { /* Keep the first-frame fallback below. */ }
        return Reflect.apply(original, this, arguments);
      });
    }
  }

  // Install load hook immediately (before player.start()) when available.
  // B-P06: Zero-rest fast path on empty movieLoads (99.9% of ticks).
  if (vm?.loads && typeof vm.loads === 'object') {
    wrapOwnMethod(vm.loads, 'loadsInitialized', original => function hookedLoadsInitialized() {
      let movieLoads;
      let skipScan = disposed;
      if (!skipScan) {
        try {
          movieLoads = this?.movieLoads;
          if (Array.isArray(movieLoads) && movieLoads.length === 0) {
            skipScan = true;
          }
        } catch {
          skipScan = true;
        }
      }
      if (skipScan) {
        return arguments.length === 0
          ? original.call(this)
          : Reflect.apply(original, this, arguments);
      }

      let targets = null;
      let shouldScan = false;
      try {
        if (Array.isArray(movieLoads)) {
          for (let i = 0; i < movieLoads.length; i++) {
            const entry = movieLoads[i];
            if (entry && entry.status !== 'pending') {
              shouldScan = true;
              if (entry.target) {
                if (!targets) targets = [];
                targets.push(entry.target);
              }
            }
          }
        } else {
          shouldScan = true;
        }
      } catch { /* Never perturb VM load dispatch. */ }

      const result = arguments.length === 0
        ? original.call(this)
        : Reflect.apply(original, this, arguments);

      if (shouldScan && !disposed) {
        try {
          if (targets) {
            for (const target of targets) inspectClip(target);
          }
          discoverNewLibraries();
        } catch { /* Isolate telemetry inspection from VM tick. */ }
      }
      return result;
    });
  }

  try {
    discoverNewLibraries();
  } catch (err) {
    dispose();
    throw err;
  }

  function snapshot(consumeWindow = false) {
    if (disposed) return null;
    discoverNewLibraries();
    pruneDeadOwnerRefs();
    const seenBuffers = new Set();
    let libraries = 0;
    let decodedBitmapCount = 0;
    let decodedBitmapBytes = 0;
    let pendingLateCount = 0;
    let lateDecodedCount = 0;

    for (const ref of trackedLibs) {
      const lib = ref.deref();
      if (!lib) {
        trackedLibs.delete(ref);
        continue;
      }
      libraries++;
      const chars = lib.characters;
      if (!chars || typeof chars.values !== 'function') continue;
      for (const ch of chars.values()) {
        if (!ch || ch.type !== 'bitmap') continue;
        // Read own data property only; never invoke lazy lossless getters.
        const desc = Object.getOwnPropertyDescriptor(ch, 'pixels');
        if (desc && 'value' in desc) {
          const ab = extractArrayBuffer(desc.value);
          if (ab && !seenBuffers.has(ab)) {
            seenBuffers.add(ab);
            decodedBitmapCount++;
            decodedBitmapBytes += ab.byteLength;
          }
        }
        // Read ch.late.made directly; never touch ch.late.pixels or ch.late.shape.
        const late = dataValue(ch, 'late');
        if (late && typeof late === 'object') {
          if (!hookedLate.has(late)) {
            wrapLate(late, ch.definition?.format, trace && bitmapMeta(ch, null, 'scan', null));
          }
          const made = dataValue(late, 'made');
          if (made == null) {
            pendingLateCount++;
          } else {
            lateDecodedCount++;
            if (!observedDecodedLate.has(late)) {
              observedDecodedLate.add(late);
              lateDecodedObserved++;
              const hooked = pendingHookResults.get(late)?.deref() === made;
              pendingHookResults.delete(late);
              if (!beforeHookLate.has(late) && !hooked) {
                lateDecodedUnwrappedDelta++;
              }
            }
            const ab = extractArrayBuffer(made);
            if (ab && !seenBuffers.has(ab)) {
              seenBuffers.add(ab);
              decodedBitmapCount++;
              decodedBitmapBytes += ab.byteLength;
            }
          }
        }
      }
    }

    const windowSnapshot = copyRoundedBucket(win);
    if (consumeWindow) win = emptyDecodeBucket();

    return {
      decodedImageScope: DECODED_IMAGE_SCOPE,
      startupDecodedUncovered,
      libraries,
      decodedBitmapCount,
      decodedBitmapBytes,
      pendingLateCount,
      lateDecodedCount,
      lateDecodedObserved,
      lateDecodeHookedCalls: total.decodes,
      lateDecodedBeforeHook,
      lateDecodedUnwrappedDelta,
      window: windowSnapshot,
      total: copyRoundedBucket(total)
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const ref of hookedOwnerRefs) {
      const owner = ref.deref();
      if (!owner) continue;
      const propMap = restoreMeta.get(owner);
      if (!propMap) continue;
      for (const [name, meta] of propMap) {
        try {
          const cur = Object.getOwnPropertyDescriptor(owner, name);
          if (!cur || !('value' in cur) || cur.value !== meta.wrapped) continue;
          if (meta.prevDesc) Object.defineProperty(owner, name, meta.prevDesc);
          else delete owner[name];
        } catch { /* Ignore frozen or detached targets during teardown. */ }
      }
      restoreMeta.delete(owner);
    }
    hookedOwnerRefs.clear();
    trackedLibs.clear();
    trace?.clear();
  }

  return {
    trace,
    get startupDecodedUncovered() { return startupDecodedUncovered; },
    scan: discoverNewLibraries,
    snapshot,
    dispose
  };
}
