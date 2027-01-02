// Unit tests for profiling.mjs bitmap/first-use decode spike telemetry (H15 / M09).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { FrameClock } from './clock.mjs';
import { openGpuWorld } from './gpu-world.mjs';
import { devSettings, PhaseProfile, PaceStats, createBitmapTelemetry } from './profiling.mjs';

class FakeLate {
  constructor(definition, fn) {
    this.definition = definition;
    this.made = null;
    this.told = null;
    this._fn = fn;
  }
  get pixels() {
    throw new Error('lazy late.pixels getter must NEVER be invoked by telemetry');
  }
  get shape() {
    throw new Error('lazy late.shape getter must NEVER be invoked by telemetry');
  }
  decode(...args) {
    const out = this._fn.apply(this, args);
    this.definition = null;
    this.made = out;
    return out;
  }
}

test('devSettings includes deProfile (gated on phaseProfile) and skipUnchanged', () => {
  assert.deepEqual(devSettings(), {
    phaseProfile: false, visual: false, imageDecoding: 'load', drawer: 'auto',
    deProfile: false, skipUnchanged: false
  });
  assert.deepEqual(devSettings({ phaseProfile: false, deProfile: true, skipUnchanged: true }), {
    phaseProfile: false, visual: false, imageDecoding: 'load', drawer: 'auto',
    deProfile: false, skipUnchanged: true
  });
  assert.deepEqual(devSettings({ phaseProfile: true, deProfile: true, skipUnchanged: true, firstUse: true, gpuDrawer: true, visual: true }), {
    phaseProfile: true, visual: true, imageDecoding: 'first-use', drawer: 'gpu',
    deProfile: true, skipUnchanged: true
  });
});

test('lossless ch.pixels getter and ch.late.pixels/shape getters are never triggered', () => {
  let losslessGetterCalls = 0;
  const losslessChar = {
    type: 'bitmap',
    id: 1,
    definition: { type: 'lossless', width: 4, height: 4 },
    get pixels() {
      losslessGetterCalls++;
      return { pixels: new Uint32Array(16) };
    }
  };
  const lateObj = new FakeLate({ type: 'image', format: 'jpeg' }, () => ({ pixels: new Uint32Array(10) }));
  const lateChar = {
    type: 'bitmap',
    id: 2,
    definition: { type: 'image', format: 'jpeg' },
    pixels: null,
    late: lateObj
  };
  const player = { library: { characters: new Map([[1, losslessChar], [2, lateChar]]) } };
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };

  const tel = createBitmapTelemetry(() => player, vm, () => 0);
  const snap = tel.snapshot(true);

  assert.equal(losslessGetterCalls, 0);
  assert.equal(snap.decodedImageScope, 'observable_buffers_excluding_lazy_lossless');
  assert.equal(snap.startupDecodedUncovered, false);
  assert.equal(snap.libraries, 1);
  assert.equal(snap.decodedBitmapCount, 0);
  assert.equal(snap.decodedBitmapBytes, 0);
  assert.equal(snap.pendingLateCount, 1);
  assert.equal(snap.lateDecodedCount, 0);

  tel.dispose();
  assert.equal(Object.hasOwn(lateObj, 'decode'), false);
});

test('ch.late.decode tracks spikes (>33ms, >100ms), deduplicates ArrayBuffers, rethrows errors, and restores descriptors', () => {
  let t = 0;
  const sharedBuf = new ArrayBuffer(4096);
  const viewA = new Uint32Array(sharedBuf, 0, 512);
  const viewB = new Uint32Array(sharedBuf, 2048, 512);

  // Inherited decode on prototype
  const lateFast = new FakeLate({ type: 'image', format: 'jpeg' }, (tag) => {
    t += 40; // > 33ms
    return { tag, pixels: viewA };
  });
  // Own-property decode with custom enumerable descriptor
  const lateSlow = {
    definition: { type: 'image', format: 'png' },
    made: null,
    get pixels() { throw new Error('must not touch late.pixels'); },
    get shape() { throw new Error('must not touch late.shape'); }
  };
  const ownDecodeFn = function ownDecode(arg) {
    t += 120; // > 100ms
    this.made = { arg, pixels: viewB };
    return this.made;
  };
  Object.defineProperty(lateSlow, 'decode', {
    value: ownDecodeFn,
    writable: true,
    enumerable: true,
    configurable: true
  });
  // Throwing decode
  const expectedErr = new Error('corrupt image');
  const lateErr = new FakeLate({ type: 'image', format: 'gif' }, () => {
    t += 5;
    throw expectedErr;
  });

  const lib = {
    characters: new Map([
      [1, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: lateFast }],
      [2, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: lateSlow }],
      [3, { type: 'bitmap', definition: { type: 'image', format: 'gif' }, pixels: null, late: lateErr }]
    ])
  };
  const player = { library: lib };
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };

  const tel = createBitmapTelemetry(() => player, vm, () => t);
  assert.equal(Object.hasOwn(lateFast, 'decode'), true);
  assert.notEqual(lateSlow.decode, ownDecodeFn);

  const outFast = lateFast.decode('ok-fast');
  assert.equal(outFast.tag, 'ok-fast');
  const outSlow = lateSlow.decode('ok-slow');
  assert.equal(outSlow.arg, 'ok-slow');
  assert.throws(() => lateErr.decode(), err => err === expectedErr);

  // Non-consuming snapshot preserves window counters; consuming snapshot drains once.
  const peek = tel.snapshot(false);
  assert.equal(peek.decodedBitmapCount, 1); // viewA & viewB share sharedBuf -> deduplicated!
  assert.equal(peek.decodedBitmapBytes, 4096);
  assert.equal(peek.lateDecodedCount, 2);
  assert.equal(peek.pendingLateCount, 1);
  assert.deepEqual(peek.window, { decodes: 3, totalMs: 165, maxMs: 120, over33: 2, over100: 1, errors: 1 });

  const drained = tel.snapshot(true);
  assert.deepEqual(drained.window, peek.window);
  assert.deepEqual(drained.total, peek.total);

  const afterDrain = tel.snapshot(true);
  assert.deepEqual(afterDrain.window, { decodes: 0, totalMs: 0, maxMs: 0, over33: 0, over100: 0, errors: 0 });
  assert.deepEqual(afterDrain.total, { decodes: 3, totalMs: 165, maxMs: 120, over33: 2, over100: 1, errors: 1 });

  // Dispose restores inherited & own descriptors cleanly.
  tel.dispose();
  assert.equal(Object.hasOwn(lateFast, 'decode'), false);
  assert.equal(lateFast.decode, FakeLate.prototype.decode);
  const restoredDesc = Object.getOwnPropertyDescriptor(lateSlow, 'decode');
  assert.equal(restoredDesc.value, ownDecodeFn);
  assert.equal(restoredDesc.enumerable, true);
  assert.equal(restoredDesc.writable, true);
  assert.equal(restoredDesc.configurable, true);
});

test('pre-start load hook tracks newly loaded clip libraries incrementally and detects startup-decoded images', () => {
  let t = 0;
  let player = null;
  const contents = new WeakMap();
  class FakeLoads {
    constructor() { this.movieLoads = []; }
    loadsInitialized() {
      for (let i = this.movieLoads.length - 1; i >= 0; i--) {
        if (this.movieLoads[i].status !== 'pending') this.movieLoads.splice(i, 1);
      }
    }
  }
  const vm = {
    clips: [],
    levels: new Map(),
    contents,
    loads: new FakeLoads()
  };

  // Installed BEFORE player exists / player.start()
  const tel = createBitmapTelemetry(() => player, vm, () => t);
  assert.equal(Object.hasOwn(vm.loads, 'loadsInitialized'), true);

  // Startup library already has one pre-decoded late bitmap
  const preDecodedLate = new FakeLate({ type: 'image', format: 'jpeg' }, () => null);
  preDecodedLate.made = { pixels: new Uint8Array(128) };
  player = {
    library: {
      characters: new Map([
        [1, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: preDecodedLate }]
      ])
    }
  };
  tel.scan();
  assert.equal(tel.startupDecodedUncovered, true);

  // Dynamically loaded clip library arrives via loadsInitialized
  const dynLate = new FakeLate({ type: 'image', format: 'png' }, () => {
    t += 50;
    return { pixels: new Uint8Array(256) };
  });
  const dynLib = {
    characters: new Map([
      [10, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: dynLate }]
    ])
  };
  const clip = {};
  vm.clips.push(clip);
  contents.set(clip, { library: dynLib });
  vm.loads.movieLoads.push({ status: 'loaded', target: clip });

  vm.loads.loadsInitialized();
  assert.equal(Object.hasOwn(dynLate, 'decode'), true);

  dynLate.decode();
  const snap = tel.snapshot(true);
  assert.equal(snap.libraries, 2);
  assert.equal(snap.decodedBitmapCount, 2);
  assert.equal(snap.decodedBitmapBytes, 384);
  assert.equal(snap.window.decodes, 1);
  assert.equal(snap.window.over33, 1);

  // Calling loadsInitialized when movieLoads is empty does not throw or break anything.
  vm.loads.loadsInitialized();
  tel.dispose();
  assert.equal(Object.hasOwn(dynLate, 'decode'), false);
  assert.equal(Object.hasOwn(vm.loads, 'loadsInitialized'), false);
  assert.equal(vm.loads.loadsInitialized, FakeLoads.prototype.loadsInitialized);
});

test('player.mjs probe() performs a single bitmap snapshot drain shared with reportProfile()', () => {
  const src = readFileSync(new URL('./player.mjs', import.meta.url), 'utf8');
  const a = src.indexOf('function reportProfile(');
  const b = src.indexOf('function shutdown(', a);
  assert.ok(a >= 0 && b > a);

  let drainCalls = 0;
  const fakeBmp = { decodedImageScope: 'observable_buffers_excluding_lazy_lossless', window: { decodes: 2 } };
  const messages = [];
  const view = {
    gl: { drawingBufferWidth: 1600, drawingBufferHeight: 900 },
    resolution: 1, quality: 'HIGH', samples: 4,
    displayBitmapCount: 0, displayBitmapBytes: 0,
    counts: { strokeContexts: 0, strokeReuses: 0 },
    textRuns: 0, geometryCount: 0, textRasterized: 0, undrawnTexts: 0,
    drawerCounts: null
  };
  const profile = new PhaseProfile(view, 0);
  profile.record({ at: 10, source: 'raf', steps: 1, gap: 16, advance: 5, draw: 2, flush: 1, busy: 8 });

  const ctx = {
    denied: null,
    bitmapTelemetry: {
      snapshot(consume) {
        drainCalls++;
        assert.equal(consume, true);
        return fakeBmp;
      }
    },
    profile,
    settings: devSettings({ phaseProfile: true }),
    loaded: true,
    document: { hidden: false },
    player: { root: { currentFrame: 12 } },
    steps: 1, draws: 1, innerWidth: 1024, innerHeight: 576,
    canvas: { width: 1024, height: 576 },
    devicePixelRatio: 1,
    view,
    clock: { ticks: { raf: 1, pulse: 0, timer: 0, ignored: 0 } },
    counts: { connected: 1, loaded: 2, missing: 0, blocked: 0, sent: 3, received: 4 },
    failures: 0, storageFailures: 0,
    performance: { now: () => 50, timeOrigin: 1000 },
    post(m) { messages.push(m); }
  };

  runInNewContext(src.slice(a, b), ctx);
  ctx.probe();

  assert.equal(drainCalls, 1);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].type, 'probe');
  assert.deepEqual(messages[0].bitmaps, fakeBmp);
  assert.equal(messages[1].type, 'phase-profile');
  assert.deepEqual(messages[1].bitmaps, fakeBmp);
});

test('B-P03: unloaded libraries and hooked late bitmaps are weakly referenced and collectible before dispose', async () => {
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };
  let player = { library: { characters: new Map() } };
  const tel = createBitmapTelemetry(() => player, vm, () => 0);

  let weakLateRef = null;
  let weakBufRef = null;
  function loadAndUnloadOnce(tag) {
    const buf = new ArrayBuffer(64 * 1024);
    const late = new FakeLate({ type: 'image', format: 'jpeg' }, () => ({ tag, pixels: new Uint8Array(buf) }));
    const lib = {
      characters: new Map([[1, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late }]])
    };
    const clip = { library: lib };
    vm.clips.push(clip);
    tel.scan();
    assert.equal(Object.hasOwn(late, 'decode'), true);
    late.decode();
    vm.clips.pop();
    return { lateRef: new WeakRef(late), bufRef: new WeakRef(buf) };
  }

  for (let i = 0; i < 8; i++) {
    const refs = loadAndUnloadOnce(i);
    if (i === 0) {
      weakLateRef = refs.lateRef;
      weakBufRef = refs.bufRef;
    }
  }

  // Surviving owner stays restorable on dispose even after unloading prior libraries.
  const survivor = new FakeLate({ type: 'image', format: 'png' }, () => ({ pixels: new Uint8Array(32) }));
  player.library.characters.set(99, {
    type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: survivor
  });
  // Force rescan via a separate library for survivor
  const survivorLib = {
    characters: new Map([[1, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: survivor }]])
  };
  vm.clips.push({ library: survivorLib });
  tel.scan();
  assert.equal(Object.hasOwn(survivor, 'decode'), true);

  if (typeof globalThis.gc === 'function') {
    for (let i = 0; i < 4; i++) {
      globalThis.gc();
      await new Promise(r => setImmediate(r));
    }
    tel.snapshot(false);
    assert.equal(weakLateRef.deref(), undefined, 'unloaded late object must not be strongly retained');
    assert.equal(weakBufRef.deref(), undefined, 'unloaded decoded ArrayBuffer must not be strongly retained');
  }

  tel.dispose();
  assert.equal(Object.hasOwn(survivor, 'decode'), false);
  assert.equal(survivor.decode, FakeLate.prototype.decode);
});

test('B-P07: getter descriptors on decode/pixels are skipped safely and throwing snapshot never breaks probe()', () => {
  let getterInvoked = 0;
  const accessorLate = {
    definition: { type: 'image', format: 'jpeg' },
    made: null
  };
  Object.defineProperty(accessorLate, 'decode', {
    get() { getterInvoked++; return () => null; },
    configurable: true,
    enumerable: true
  });
  const accessorPixelsObj = {};
  Object.defineProperty(accessorPixelsObj, 'pixels', {
    get() { getterInvoked++; return new Uint32Array(4); },
    configurable: true
  });
  const player = {
    library: {
      characters: new Map([
        [1, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: accessorPixelsObj, late: accessorLate }]
      ])
    }
  };
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };

  const tel = createBitmapTelemetry(() => player, vm, () => 0);
  const snap = tel.snapshot(true);
  assert.equal(getterInvoked, 0);
  assert.equal(snap.decodedBitmapCount, 0);
  tel.dispose();

  // Throwing snapshot in player.mjs probe() must be isolated and still post probe + phase-profile.
  const src = readFileSync(new URL('./player.mjs', import.meta.url), 'utf8');
  const a = src.indexOf('function reportProfile(');
  const b = src.indexOf('function shutdown(', a);
  const messages = [];
  let disposedOnError = false;
  const ctx = {
    denied: null,
    bitmapTelemetry: {
      snapshot() { throw new Error('telemetry boom'); },
      dispose() { disposedOnError = true; }
    },
    profile: null,
    settings: devSettings({}),
    loaded: true,
    document: { hidden: false },
    player: { root: { currentFrame: 1 } },
    steps: 0, draws: 0, innerWidth: 1024, innerHeight: 576,
    canvas: { width: 1024, height: 576 },
    devicePixelRatio: 1,
    view: { gl: { drawingBufferWidth: 1024, drawingBufferHeight: 576 } },
    clock: { ticks: { raf: 0, pulse: 0, timer: 0, ignored: 0 } },
    counts: { connected: 0, loaded: 0, missing: 0, blocked: 0, sent: 0, received: 0 },
    failures: 0, storageFailures: 0,
    performance: { now: () => 0, timeOrigin: 0 },
    post(m) { messages.push(m); }
  };
  runInNewContext(src.slice(a, b), ctx);
  ctx.probe();
  assert.equal(disposedOnError, true);
  assert.equal(ctx.bitmapTelemetry, null);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'probe');
  assert.equal(messages[0].bitmaps, null);
});

test('B-P03 (#80): throwing movieLoads getter is isolated and init failure rolls back loadsInitialized hook', () => {
  let baseCalls = 0;
  class ThrowingLoads {
    get movieLoads() { throw new Error('movieLoads boom'); }
    loadsInitialized() { baseCalls++; return 'ok'; }
  }
  const loads = new ThrowingLoads();
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads };
  const tel = createBitmapTelemetry(() => null, vm, () => 0);
  assert.equal(vm.loads.loadsInitialized(), 'ok');
  assert.equal(baseCalls, 1);
  tel.dispose();
  assert.equal(Object.hasOwn(loads, 'loadsInitialized'), false);

  // Init failure inside discoverNewLibraries must roll back loadsInitialized hook cleanly.
  class CleanLoads {
    constructor() { this.movieLoads = []; }
    loadsInitialized() {}
  }
  const cleanLoads = new CleanLoads();
  const failingVm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: cleanLoads };
  assert.throws(() => createBitmapTelemetry(() => { throw new Error('init boom'); }, failingVm, () => 0), /init boom/);
  assert.equal(Object.hasOwn(cleanLoads, 'loadsInitialized'), false);
  assert.equal(cleanLoads.loadsInitialized, CleanLoads.prototype.loadsInitialized);
});

test('W3-4: disambiguates lateDecodedObserved vs lateDecodeHookedCalls, lateDecodedBeforeHook, and lateDecodedUnwrappedDelta', () => {
  let t = 0;

  // 3 items already decoded BEFORE telemetry hook attaches (e.g. startup-decoded during player.start()).
  const pre1 = new FakeLate({ type: 'image', format: 'jpeg' }, () => null);
  pre1.made = { pixels: new Uint8Array(64) };
  const pre2 = new FakeLate({ type: 'image', format: 'jpeg' }, () => null);
  pre2.made = { pixels: new Uint8Array(64) };
  const pre3 = new FakeLate({ type: 'image', format: 'png' }, () => null);
  pre3.made = { pixels: new Uint8Array(64) };

  // 2 items decoded through hooked ch.late.decode wrapper.
  const hooked1 = new FakeLate({ type: 'image', format: 'jpeg' }, () => {
    t += 55.2;
    return { pixels: new Uint8Array(128) };
  });
  const hooked2 = new FakeLate({ type: 'image', format: 'png' }, () => {
    t += 3.0;
    return { pixels: new Uint8Array(128) };
  });

  // 1 item hooked, then mutated directly bypassing ch.late.decode().
  const bypassed = new FakeLate({ type: 'image', format: 'jpeg' }, () => ({ pixels: new Uint8Array(64) }));

  // 1 item with unwrappable accessor decode whose made later becomes non-null.
  const unwrappable = { definition: { type: 'image', format: 'png' }, made: null };
  Object.defineProperty(unwrappable, 'decode', {
    get() { return () => null; },
    configurable: true
  });

  // 1 pending item that remains undecoded.
  const stillPending = new FakeLate({ type: 'image', format: 'jpeg' }, () => ({ pixels: new Uint8Array(64) }));

  const player = {
    library: {
      characters: new Map([
        [1, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: pre1 }],
        [2, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: pre2 }],
        [3, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: pre3 }],
        [4, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: hooked1 }],
        [5, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: hooked2 }],
        [6, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: bypassed }],
        [7, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: unwrappable }],
        [8, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: stillPending }]
      ])
    }
  };
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };

  const tel = createBitmapTelemetry(() => player, vm, () => t);

  // Immediately after attach: only the 3 pre-decoded startup items are observed.
  const snap0 = tel.snapshot(true);
  assert.equal(snap0.startupDecodedUncovered, true);
  assert.equal(snap0.lateDecodedCount, 3);
  assert.equal(snap0.pendingLateCount, 5);
  assert.equal(snap0.lateDecodedObserved, 3);
  assert.equal(snap0.lateDecodeHookedCalls, 0);
  assert.equal(snap0.lateDecodedBeforeHook, 3);
  assert.equal(snap0.lateDecodedUnwrappedDelta, 0);
  assert.equal(snap0.total.decodes, 0);

  // Trigger 2 hooked decodes.
  hooked1.decode();
  hooked2.decode();
  const snap1 = tel.snapshot(true);
  assert.equal(snap1.lateDecodedCount, 5);
  assert.equal(snap1.pendingLateCount, 3);
  assert.equal(snap1.lateDecodedObserved, 5);
  assert.equal(snap1.lateDecodeHookedCalls, 2);
  assert.equal(snap1.lateDecodeHookedCalls, snap1.total.decodes);
  assert.equal(snap1.lateDecodedBeforeHook, 3);
  assert.equal(snap1.lateDecodedUnwrappedDelta, 0);
  assert.equal(snap1.lateDecodedObserved, snap1.lateDecodedBeforeHook + snap1.lateDecodeHookedCalls + snap1.lateDecodedUnwrappedDelta);

  // Trigger direct bypass + unwrappable decode completion.
  bypassed.made = { pixels: new Uint8Array(64) };
  unwrappable.made = { pixels: new Uint8Array(64) };
  const snap2 = tel.snapshot(true);
  assert.equal(snap2.lateDecodedCount, 7);
  assert.equal(snap2.pendingLateCount, 1);
  assert.equal(snap2.lateDecodedObserved, 7);
  assert.equal(snap2.lateDecodeHookedCalls, 2);
  assert.equal(snap2.lateDecodedBeforeHook, 3);
  assert.equal(snap2.lateDecodedUnwrappedDelta, 2);
  assert.equal(snap2.lateDecodedObserved, snap2.lateDecodedBeforeHook + snap2.lateDecodeHookedCalls + snap2.lateDecodedUnwrappedDelta);

  // Repeated snapshot with no new decodes must not double-count.
  const snap3 = tel.snapshot(true);
  assert.equal(snap3.lateDecodedObserved, 7);
  assert.equal(snap3.lateDecodeHookedCalls, 2);
  assert.equal(snap3.lateDecodedBeforeHook, 3);
  assert.equal(snap3.lateDecodedUnwrappedDelta, 2);

  tel.dispose();
});

test('W3-4: throwing hooked decode does not mask unwrapped bypass or produce negative unwrappedDelta', () => {
  let t = 0;
  const errLate = new FakeLate({ type: 'image', format: 'gif' }, () => {
    t += 10;
    throw new Error('decode failed');
  });
  const bypassed = new FakeLate({ type: 'image', format: 'jpeg' }, () => ({ pixels: new Uint8Array(32) }));

  const player = {
    library: {
      characters: new Map([
        [1, { type: 'bitmap', definition: { type: 'image', format: 'gif' }, pixels: null, late: errLate }],
        [2, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: bypassed }]
      ])
    }
  };
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };

  const tel = createBitmapTelemetry(() => player, vm, () => t);
  assert.throws(() => errLate.decode(), /decode failed/);
  bypassed.made = { pixels: new Uint8Array(32) };

  const snap = tel.snapshot(true);
  assert.equal(snap.total.decodes, 1);
  assert.equal(snap.total.errors, 1);
  assert.equal(snap.lateDecodeHookedCalls, 1);
  assert.equal(snap.lateDecodedBeforeHook, 0);
  assert.equal(snap.lateDecodedObserved, 1);
  assert.equal(snap.lateDecodedUnwrappedDelta, 1);
  assert.equal(snap.lateDecodedCount, 1);

  tel.dispose();
});

test('W3-4: cumulative counters stay monotonic across unloaded libraries without retaining references', async () => {
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };
  const player = { library: { characters: new Map() } };
  const tel = createBitmapTelemetry(() => player, vm, () => 0);

  function loadDecodeAndUnload() {
    const preBuf = new ArrayBuffer(16 * 1024);
    const hookedBuf = new ArrayBuffer(16 * 1024);
    const bypassBuf = new ArrayBuffer(16 * 1024);

    const pre = new FakeLate({ type: 'image', format: 'jpeg' }, () => null);
    pre.made = { pixels: new Uint8Array(preBuf) };
    const hooked = new FakeLate({ type: 'image', format: 'png' }, () => ({ pixels: new Uint8Array(hookedBuf) }));
    const bypass = new FakeLate({ type: 'image', format: 'jpeg' }, () => null);

    const lib = {
      characters: new Map([
        [1, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: pre }],
        [2, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: hooked }],
        [3, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: bypass }]
      ])
    };
    const clip = { library: lib };
    vm.clips.push(clip);
    tel.scan();
    hooked.decode();
    bypass.made = { pixels: new Uint8Array(bypassBuf) };

    const activeSnap = tel.snapshot(true);
    assert.equal(activeSnap.lateDecodedCount, 3);
    assert.equal(activeSnap.lateDecodedObserved, 3);
    assert.equal(activeSnap.lateDecodeHookedCalls, 1);
    assert.equal(activeSnap.lateDecodedBeforeHook, 1);
    assert.equal(activeSnap.lateDecodedUnwrappedDelta, 1);

    vm.clips.pop();
    return {
      preRef: new WeakRef(pre),
      hookedRef: new WeakRef(hooked),
      bypassRef: new WeakRef(bypass)
    };
  }

  const refs = loadDecodeAndUnload();

  if (typeof globalThis.gc === 'function') {
    for (let i = 0; i < 4; i++) {
      globalThis.gc();
      await new Promise(r => setImmediate(r));
    }
    const afterGc = tel.snapshot(true);
    assert.equal(refs.preRef.deref(), undefined, 'beforeHook late must remain weakly held');
    assert.equal(refs.hookedRef.deref(), undefined, 'hooked late must remain weakly held');
    assert.equal(refs.bypassRef.deref(), undefined, 'unwrapped late must remain weakly held');
    assert.equal(afterGc.lateDecodedCount, 0);
    assert.equal(afterGc.lateDecodedObserved, 3);
    assert.equal(afterGc.lateDecodeHookedCalls, 1);
    assert.equal(afterGc.lateDecodedBeforeHook, 1);
    assert.equal(afterGc.lateDecodedUnwrappedDelta, 1);
  }

  tel.dispose();
});

test('G3-02: snapshot wraps late bitmaps added to an already-scanned library before reading made', () => {
  let t = 0;
  const characters = new Map();
  const player = { library: { characters } };
  const vm = { clips: [], levels: new Map(), contents: new WeakMap(), loads: { movieLoads: [], loadsInitialized() {} } };

  // Initial scan records player.library in scannedLibs while characters is empty.
  const tel = createBitmapTelemetry(() => player, vm, () => t);
  assert.equal(tel.snapshot(true).pendingLateCount, 0);

  // Add a pending late bitmap and a pre-decoded late bitmap directly to the already-scanned library.
  const addedPending = new FakeLate({ type: 'image', format: 'jpeg' }, () => {
    t += 42;
    return { pixels: new Uint8Array(256) };
  });
  const addedPreDecoded = new FakeLate({ type: 'image', format: 'png' }, () => null);
  addedPreDecoded.made = { pixels: new Uint8Array(128) };

  characters.set(10, { type: 'bitmap', definition: { type: 'image', format: 'jpeg' }, pixels: null, late: addedPending });
  characters.set(11, { type: 'bitmap', definition: { type: 'image', format: 'png' }, pixels: null, late: addedPreDecoded });

  // snapshot() must wrap newly added late objects before inspecting made.
  const snap1 = tel.snapshot(true);
  assert.equal(Object.hasOwn(addedPending, 'decode'), true);
  assert.equal(snap1.pendingLateCount, 1);
  assert.equal(snap1.lateDecodedCount, 1);
  assert.equal(snap1.lateDecodedObserved, 1);
  assert.equal(snap1.lateDecodedBeforeHook, 1);
  assert.equal(snap1.lateDecodeHookedCalls, 0);
  assert.equal(snap1.lateDecodedUnwrappedDelta, 0);

  // Decoding the newly wrapped bitmap must be timed and counted under hooked calls, NOT unwrappedDelta.
  addedPending.decode();
  const snap2 = tel.snapshot(true);
  assert.equal(snap2.pendingLateCount, 0);
  assert.equal(snap2.lateDecodedCount, 2);
  assert.equal(snap2.lateDecodedObserved, 2);
  assert.equal(snap2.lateDecodeHookedCalls, 1);
  assert.equal(snap2.total.decodes, 1);
  assert.equal(snap2.total.over33, 1);
  assert.equal(snap2.lateDecodedBeforeHook, 1);
  assert.equal(snap2.lateDecodedUnwrappedDelta, 0);

  tel.dispose();
  assert.equal(Object.hasOwn(addedPending, 'decode'), false);
  assert.equal(addedPending.decode, FakeLate.prototype.decode);
});

test('0.1.75 caller assigns made after decode returns; only that exact result is hooked', () => {
  const make = () => ({
    made: null,
    decode() { return { pixels: new Uint8Array(16) }; },
    get pixels() { return this.made ??= this.decode(); }
  });
  const late = make(), bypassed = make();
  const library = { characters: new Map([late, bypassed].map((obj, i) =>
    [i, { type: 'bitmap', definition: { type: 'image' }, late: obj }])) };
  const t = createBitmapTelemetry({ library }, {}, () => 0);
  assert.equal(t.snapshot().pendingLateCount, 2);
  const pixels = late.pixels;
  assert.equal(pixels, late.made);
  const first = t.snapshot(true);
  assert.equal(first.lateDecodedObserved, 1);
  assert.equal(first.lateDecodeHookedCalls, 1);
  assert.equal(first.lateDecodedUnwrappedDelta, 0);
  bypassed.decode(); // result discarded, another path supplied a different object
  bypassed.made = { pixels: new Uint8Array(16) };
  for (let i = 0; i < 2; i++) {
    const snap = t.snapshot(true);
    assert.equal(snap.lateDecodedObserved, 2);
    assert.equal(snap.lateDecodeHookedCalls, 2);
    assert.equal(snap.lateDecodedUnwrappedDelta, 1);
    assert.equal(snap.lateDecodedBeforeHook, 0);
  }
  t.dispose();
});

test('phase probe observes copy before gather and arrived before first-frame callbacks, without preloading', async () => {
  let time = 100, reads = 0, calls = 0;
  function asset(id) {
    const late = {
      made: null,
      get pixels() { reads++; throw Error('no read'); },
      get shape() { reads++; throw Error('no read'); },
      decode() { calls++; time += id; return { pixels: new Uint8Array(8) }; }
    };
    return { type: 'bitmap', id, definition: { type: 'image', format: 'jpeg' }, late };
  }
  const root = asset(1), imported = asset(14), dynamic = asset(35);
  const library = { characters: new Map([[1, root]]) };
  const loaded = { type: 'swf', library: { characters: new Map([[35, dynamic]]) } };
  const copy = Promise.resolve({ library: { characters: new Map([[14, imported]]) } });
  const job = { status: 'pending', url: 'file:///C:/resources/flashswf/arts/new/蓝环章鱼烧.swf?token=private' };
  class Imports { copy() { return copy; } }
  class Loads {
    movieLoads = [];
    arrived(item, result) {
      assert.equal(this, vm.loads);
      assert.equal(item, job);
      assert.equal(result, loaded);
      vm.clips.push({ library: result.library });
      dynamic.late.made = dynamic.late.decode();
      return 'original arrival';
    }
    loadsInitialized() {}
  }
  const vm = {
    url: 'file:///C:/resources/CRAZYFLASHER7MercenaryEmpire.swf?cf7R1PassiveInput=1',
    clips: [], media: { frames: 0 }, imports: new Imports(), loads: new Loads(),
    importAssets() { root.late.made = root.late.decode(); }, load() {}
  };
  let player = null;
  const original = dynamic.late.decode;
  const t = createBitmapTelemetry(() => player, vm, () => time, { phaseProfile: true });
  // Simulate Player construction after telemetry installation.
  vm.main = player = { library };
  vm.importAssets();
  const pending = vm.imports.copy('file:///C:/resources/flashswf/arts/%E7%81%B0.swf#private');
  assert.equal(pending, copy);
  const importedLibrary = (await pending).library;
  assert.equal(calls, 1);
  library.characters.set(99, importedLibrary.characters.get(14)); // linked under a different local id
  imported.late.made = imported.late.decode();
  vm.media.frames++;
  t.trace.enter('advance', 0);
  assert.equal(vm.loads.arrived(job, loaded), 'original arrival');
  t.trace.leave();
  vm.loads.loadsInitialized();
  assert.equal(calls, 3);
  assert.equal(reads, 0);
  const bmp = t.snapshot(true);
  assert.equal(bmp.total.decodes, 3);
  assert.equal(bmp.lateDecodedObserved, 3);
  assert.equal(bmp.lateDecodedBeforeHook, 0);
  assert.equal(bmp.lateDecodedUnwrappedDelta, 0);
  assert.equal(bmp.libraries, 2);
  assert.equal(bmp.pendingLateCount, 0);
  const report = { rows: [[]] };
  t.trace.attach(report);
  assert.deepEqual(report.decodeTrace.rows, [
    [100, 1, 0, null, 'outside', 'main', 'CRAZYFLASHER7MercenaryEmpire.swf', 1, 8, false],
    [101, 14, 0, null, 'outside', 'import', 'flashswf/arts/灰.swf', 14, 8, false],
    [115, 35, 1, 0, 'advance', 'arrived', 'flashswf/arts/new/蓝环章鱼烧.swf', 35, 8, false]
  ]);
  assert.equal(report.decodeTrace.dropped, 0);
  assert.equal(Object.values(report.decodeTrace.hooks).every(Boolean), true);
  t.trace.attach(report);
  assert.equal(report.decodeTrace.rows.length, 0);
  t.dispose();
  assert.equal(dynamic.late.decode, original);
  assert.equal(Object.hasOwn(vm.loads, 'arrived'), false);
  assert.equal(Object.hasOwn(vm.imports, 'copy'), false);
});

test('early decoder trace is opt-in, bounded, redacts non-game URLs and preserves failures', async () => {
  const error = Error('private');
  const vm = {
    imports: { copy() { return Promise.reject(error); } },
    loads: { arrived(job, result) { return result.library.characters.get(50).late.decode(); } }
  };
  const original = vm.loads.arrived;
  const off = createBitmapTelemetry(null, vm);
  assert.equal(off.trace, null);
  assert.equal(vm.loads.arrived, original);
  off.dispose();
  const t = createBitmapTelemetry(null, vm, () => 12, { phaseProfile: true });
  await assert.rejects(vm.imports.copy('private'), e => e === error);
  const urls = ['file:///C:/Users/private/aa.swf', 'file:///C:/resources/saves/private.swf',
    'file:///C:/resources/flashswf/arts/%2E%2E/private.swf', 'https://private/a.swf',
    'file:///C:/resources/flashswf/arts/bad%2Fprivate.swf'];
  let accesses = 0;
  for (let i = 0; i < 300; i++) {
    const late = { decode() { throw error; }, get made() { accesses++; } };
    const lib = { characters: new Map([[50, { type: 'bitmap', late }]]) };
    const job = { status: 'pending', url: urls[i % urls.length] };
    assert.throws(() => vm.loads.arrived(job, { type: 'swf', library: lib }), e => e === error);
  }
  const report = { rows: [] };
  t.trace.attach(report);
  assert.equal(accesses, 0);
  assert.equal(report.decodeTrace.rows.length, 256);
  assert.equal(report.decodeTrace.dropped, 44);
  assert.equal(report.decodeTrace.rows.every(r => r[6] === null && r[9] === true), true);
  assert.equal(JSON.stringify(report).includes('private'), false);
  assert.equal(t.snapshot().total.errors, 300);
  t.dispose();
  assert.equal(vm.loads.arrived, original);
});

test('pace telemetry requires an explicit boolean and cannot change the clock', () => {
  assert.equal(devSettings({ paceStats: '1' }).paceStats, undefined);
  const options = { gpuRoot: true, gpuWorld: true, paceStats: true };
  assert.equal(devSettings(options).paceStats, true);
  for (const rootPace of ['prearm', 'deadline'])
    assert.deepEqual(devSettings({ ...options, rootPace }), devSettings(options));
});

test('stats include idle, advancement, zero-step and multiple-step calls across boundaries',()=>{
  const m=new PaceStats(0);
  m.moved(35,35,2,0);m.complete(35,9);m.enqueued(2);
  const a=m.drain(500);assert.equal(a.zero,1);assert.equal(a.pending,2);
  m.moved(540,505,180,2);m.complete(540,200);m.enqueued(0);
  const b=m.drain(1000);
  assert.equal(b.costs.idle.sum,496);assert.equal(b.costs.busy.ge100,1);
  assert.equal(a.costs.busy.max,9);assert.equal(b.steps,2);assert.equal(b.multi,1);
  assert.equal(b.hiPending,2);assert.equal(b.pending,0);
  assert.equal(b.v, 1);
  assert.equal(b.rescues, 0);
  assert.equal(b.costs.late.n, 0);
  assert.equal('schedule' in b, false);
  assert.ok(JSON.stringify(b).length < 1500);
});

test('real adapter records elapsed time and static paint refreshes',()=>{
  const src=readFileSync(new URL('./player.mjs',import.meta.url),'utf8');
  const code=src.slice(src.indexOf('function draw('),src.indexOf('function frame('));
  let t=0;
  const metrics=new PaceStats(0),calls=[],posted=[];
  const c={settings:{metrics,world:{submit(required,at){t+=2;posted.push([required,at]);return true}}},
    fx:null,marker:null,gpuClock:null,closing:false,loaded:true,repaint:false,drawn:-1,draws:0,steps:0,busy:0,lastVisual:-Infinity,
    performance:{now:()=>t},clock:new FrameClock(),profile:null,document:{hidden:true},
    display:{sync:()=>false},view:{render(){t+=4},gl:{isContextLost:()=>false,flush(){t+=1}}},
    player:{changes:1,advance(dt,busy){calls.push([dt,busy]);t+=7;return 0;}},
    fail(message){throw Error(message)}
  };
  runInNewContext(code,c);
  for(const sample of [34,68,102,136,170,204,238,272,306,12200]){t=sample;c.advance('timer',true)}
  assert.deepEqual(posted,[[false,34],[false,306],[false,12200]]);
  assert.deepEqual(calls.slice(0,3),[[34,0],[34,14],[34,7]]);
  assert.deepEqual(calls.at(-1),[11894,14]);
  const report=metrics.drain(t);
  assert.equal(report.zero,10);assert.equal(report.steps,0);assert.equal(report.costs.advance.sum,70);
  assert.equal(report.costs.draw.sum,12);assert.equal(report.costs.flush.sum,3);assert.equal(report.costs.submit.sum,6);
});

test('measurement keeps the original media timestamps, bounded queue and immediate close', async()=>{
  for (const toggled of [false,true]) {
    const stats=toggled?new PaceStats(0):null, life=new AbortController(), stamps=[], tasks=[];
    let closed=0;
    class Track { writable={getWriter:()=>({closed:new Promise(()=>{}),abort:async()=>{},
      write(frame){stamps.push(frame.timestamp);return new Promise(resolve=>tasks.push(resolve))}})};stop(){} }
    class Frame { constructor(c,o){Object.assign(this,{format:'RGBA',displayWidth:1600,displayHeight:900},o)}close(){closed++} }
    const w=await openGpuWorld({width:1600,height:900},{registerTextureStream:async()=>{}},life.signal,
      assert.fail,()=>{},{MediaStreamTrackGenerator:Track,VideoFrame:Frame},stats);
    assert.ok(w.submit(false,10));assert.ok(w.submit(false,10));
    assert.equal(w.submit(false,12),false);assert.ok(w.submit(true,11));assert.equal(w.submit(true,11),false);
    assert.deepEqual(stamps,[10000,10001,11000]);assert.equal(closed,3);
    if(stats){const m=stats.drain(200);assert.equal(m.hiPending,3);assert.equal(m.costs.write.n,3);assert.equal(m.costs.make.n,3);}
    tasks.forEach(resolve=>resolve());await Promise.resolve();
    if(stats){const m=stats.drain(300);assert.equal(m.costs.settle.n,3);assert.equal(m.pending,0);}
    life.abort();
  }
});

test('phase tracing keeps advance first and shares draw and flush timing with pace stats', () => {
  const settings = devSettings({
    gpuWorld: true, gpuRoot: true, rootPace: 'overlap', paceStats: true, phaseProfile: true
  });
  assert.equal(settings.rootPace, undefined);
  const src = readFileSync(new URL('./player.mjs', import.meta.url), 'utf8');
  const code = src.slice(src.indexOf('function draw('), src.indexOf('function frame('));
  let time = 34, stage = null;
  const calls = [], profile = { rows: [], record(row) { this.rows.push(row); } };
  settings.metrics = new PaceStats(0);
  settings.decodeTrace = {
    enter(name, i) { assert.equal(i, 0); stage = name; },
    leave() { stage = null; }
  };
  settings.world = { submit() { calls.push(stage); time += 2; return true; } };
  const context = {
    settings, profile, clock: new FrameClock(), performance: { now: () => time },
    loaded: true, closing: false, document: { hidden: false },
    repaint: false, drawn: -1, draws: 0, steps: 0, busy: 0, lastVisual: -Infinity,
    fx: null, marker: null, gpuClock: null, display: { sync: () => false },
    player: { changes: 1, advance() { calls.push(stage); time += 7; return 1; } },
    view: { render() { calls.push(stage); time += 4; },
      gl: { isContextLost: () => false, flush() { calls.push(stage); time++; } } },
    fail: assert.fail
  };
  runInNewContext(code, context);
  context.advance('raf');
  assert.deepEqual(calls, ['advance', 'draw', 'flush', null]);
  assert.equal(settings.metrics.submittedStep, 1);
  assert.equal(profile.rows.length, 1);
  const { costs } = settings.metrics.drain(time);
  for (const [k, value] of Object.entries({ advance: 7, draw: 4, flush: 1, busy: 14 })) {
    assert.equal(profile.rows[0][k], value);
    assert.equal(costs[k].sum, value);
  }
  assert.equal(costs.submit.sum, 2);
});
