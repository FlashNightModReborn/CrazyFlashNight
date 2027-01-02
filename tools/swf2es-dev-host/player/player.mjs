import { createCodegen } from '@swf2es/codegen';
import { Avm1, Player, canvasFonts } from '@swf2es/player';
import { RenderView } from '@swf2es/player/scene';
import { MOVIE_URL, ORIGIN, resourcePath, readAsset, assetHost, socketBridge, sharedStorage, blockedCategory } from './bridge.mjs';
import { openGpuWorld } from './gpu-world.mjs';
import { createDirectBullets } from './direct-bullets.mjs';
import { FrameClock } from './clock.mjs';
import { devSettings, PhaseProfile, PaceStats, createBitmapTelemetry } from './profiling.mjs';
import { installDetail } from './detail.mjs';
import { presentation, playerRenderer, stageSamples } from './presentation.mjs';
import { once as startMarker } from './marker.mjs';
import { gpuSample } from './gpu-sample.mjs';
import { WIDTH, HEIGHT, pointerBridge } from './pointer.mjs';

const port = window.chrome?.webview;
if (window !== window.top || !port || location.origin !== ORIGIN || location.pathname !== '/index.html') {
  throw Error('Development projector host required');
}
const post = message => port.postMessage(message);
const log = message => post({ type: 'log', message });
const error = message => post({ type: 'error', message });
const canvas = document.getElementById('stage');
const lifetime = new AbortController();
const counts = { loaded: 0, bytes: 0, missing: 0, blocked: 0, connected: 0, sent: 0, received: 0 };
const settings = devSettings(globalThis.__cf7Lab);
// Keep the canvas connected even in a hidden host. Detached delivery grew
// WebView2 GPU process memory continuously in a full-movie stress run.
if (settings.paceStats)
  Object.defineProperty(settings, 'metrics', { value:new PaceStats(performance.now()) });
if (settings.gpuWorld && settings.visual) throw Error('Conflicting world routes');
let fx = settings.visual ? createDirectBullets(log) : null;
const sockets = socketBridge(post, counts, settings.visual ? (bytes,id) => fx?.observe(bytes,id) : null);
let player, view, vm, loaded = false, dead = false, closing = false;
let animation, timer, busy = 0, drawn = -1, draws = 0, steps = 0;
let phase = 'bootstrap', failures = 0, storageFailures = 0;
let display, repaint = false;
const clock = new FrameClock();
const denied = settings.phaseProfile ? Object.create(null) : null;
const classifyDenied = denied ? request => {
  const name = blockedCategory(request);
  denied[name] = (denied[name] ?? 0) + 1;
} : null;
let profile = null;
let bitmapTelemetry = null;
let lastVisual = -Infinity;
let marker = null, markerUsed = false, gpuClock = null, gpuUsed = false;
const pointer = pointerBridge(() => loaded ? player.pointer : null, draw,
  (height, samples) => display?.setHeight(height, samples),
  settings.gpuRoot ? (w, h, budget, samples) => display?.setRootLayout(w, h, budget, samples) : null,
  settings.gpuRoot === true && settings.rootPace === 'fresh');

function reportRaster() {
  post({ type: 'dev-raster-receipt', width: view.gl.drawingBufferWidth,
    height: view.gl.drawingBufferHeight, quality: view.quality,
    requestedSamples: view.samples, actualSamples: stageSamples(view) });
}

function reportProfile(bitmapSnapshot = null) {
  if (!profile) return;
  try {
    const report = profile.drain(view, performance.now(), performance.timeOrigin);
    if (report) {
      settings.detail?.attach(report);
      if (bitmapSnapshot) report.bitmaps = bitmapSnapshot;
      settings.decodeTrace?.attach(report);
      post(report);
    }
  } catch {
    // Diagnostics cannot hold up the game or its shutdown handshake.
    profile = null;
    settings.detail?.dispose();
  }
}

function probe(final = false) {
  if (!final && denied) post({ type: 'lab-schedule', denied });
  let bmp = null;
  if (bitmapTelemetry) {
    try { bmp = bitmapTelemetry.snapshot(true); }
    catch {
      try { bitmapTelemetry.dispose(); } catch { }
      bitmapTelemetry = null;
    }
  }
  post({ type: 'probe', final, loaded, visible: !document.hidden,
    ...(settings.metrics ? { pace: settings.metrics.drain(performance.now()) } : {}),
    ...(settings.metrics && settings.gpuRoot ? { attached: canvas.isConnected,
      submittedStep: settings.metrics.submittedStep ?? null } : {}),
    ...(settings.gpuRoot ? { gpuRoot: true, clientWidth: display?.rootWidth, clientHeight: display?.rootHeight } : {}),
    ...(settings.world ? { gpuPts: settings.world.pts } : {}),
    frame: loaded ? player.root.currentFrame : 0, steps, draws,
    width: innerWidth, height: innerHeight, stageWidth: canvas.width, stageHeight: canvas.height,
    dpr: devicePixelRatio, bufferWidth: view?.gl.drawingBufferWidth, bufferHeight: view?.gl.drawingBufferHeight,
    resolution: view?.resolution, quality: view?.quality, requestedSamples: view?.samples,
    displayBitmapCount: view?.displayBitmapCount, displayBitmapBytes: view?.displayBitmapBytes,
    bitmaps: bmp,
    interpolationEnabled: false, midpoints: 0,
    ticks: clock.ticks, texture: !!settings.world, requested: settings.world?.requested ?? 0, skippedGpu: settings.world?.skipped ?? 0,
    socket: counts.connected, resources: counts.loaded, missing: counts.missing, blocked: counts.blocked,
    sent: counts.sent, received: counts.received, errors: failures, storageErrors: storageFailures });
  reportProfile(bmp);
}

function shutdown(id = null) {
  if (dead || closing) return;
  closing = true;
  let ok = true;
  cancelAnimationFrame(animation);
  clearInterval(timer);
  // Drain once before abort disposes the hooks. A phase profile is optional and
  // may itself have no rows, so always send the final counters in a probe.
  try { probe(true); } catch { /* Telemetry cannot veto or delay the stop receipt. */ }
  lifetime.abort();
  function attempt(name, fn) {
    try { fn(); } catch { ok = false; error(name + ' failed'); }
  }
  attempt('release', () => pointer.cancel());
  attempt('effects', () => fx?.close());
  fx = null;
  attempt('deactivate', () => player?.setActive(false));
  // Player.destroy saves SharedObjects synchronously and closes its own audio host.
  attempt('destroy player', () => player ? player.destroy() : vm?.destroy());
  loaded = false;
  attempt('destroy sockets', () => sockets.destroy());
  attempt('destroy display', () => display?.dispose());
  attempt('destroy renderer', () => view?.destroy());
  port.removeEventListener('message', receive);
  dead = true;
  // AVM1 may catch storage exceptions inside destroy. This is a shutdown
  // receipt only, not a claim that the game requested or committed a save.
  post({ type: 'stopped', id, ok: ok && storageFailures === 0, storageErrors: storageFailures });
}

function fail(message) {
  if (dead || closing) return;
  error(message);
  // Do not reenter the VM while handling one of its own host calls.
  queueMicrotask(shutdown);
}

function draw(source = 'paint', advanced = 0, now = performance.now(), sample = null) {
  if (!loaded || closing || view.gl.isContextLost()) return false;
  view.background = player.background;
  const reset = display.sync(player.quality) || repaint;
  repaint = false;
  const force = reset || source === 'paint' ||
    ((settings.visual || settings.world) && (now - lastVisual >= 250 || fx?.dirty));
  const dirty = drawn !== player.changes;
  if (!dirty && !force) return true;
  if (settings.rootPace === 'fresh' && !force && settings.world?.saturated) {
    settings.world.defer();
    if (settings.metrics) settings.metrics.skips++;
    return true; // retain the dirty step, without paying for a rejected traversal
  }
  if (settings.detail && dirty && !force && settings.detail.skip(player.stage)) {
    drawn = player.changes;
    return true;
  }
  const costs = settings.metrics;
  const drawStart = profile || costs ? performance.now() : 0;
  const query = gpuClock?.begin();
  const trace = profile && settings.decodeTrace;
  trace?.enter('draw', profile.rows.length);
  try {
    view.render(player.stage);
    if (fx) {
      try { fx.draw(view); }
      catch {
        log('event=dev_visual_tracers state=disabled');
        try { fx.close(); } catch { /* optional */ }
        fx = null;
      }
    }
  } finally {
    trace?.leave();
    if (query) gpuClock.finish(query);
  }
  if (marker) marker();
  const flushStart = profile || costs ? performance.now() : 0;
  trace?.enter('flush', profile.rows.length);
  try { view.gl.flush(); }
  finally { trace?.leave(); }
  const flushEnd = profile || costs ? performance.now() : 0;
  if (costs) {
    costs.add('draw', flushStart - drawStart);
    costs.add('flush', flushEnd - flushStart);
    if (source === 'paint') costs.paints++;
  }
  if (view.gl.isContextLost()) return false;
  if (settings.world) {
    const required = reset || source === 'paint';
    if (!settings.world.submit(required, now)) {
      if (costs) costs.skips++;
      if (required) return false;
      // Do not advance drawn or lastVisual. The next tick must retry this change.
      repaint = false;
      return true;
    }
    if (costs) {
      costs.add('submit', performance.now() - flushEnd);
      costs.submittedStep = steps;
      if (settings.gpuRoot && costs.marks.length)
        costs.published(steps, settings.world.pts, performance.now(), log);
    }
    lastVisual = now;
  } else if (settings.visual) {
    post({ type: 'dev-visual-frame', width: view.gl.drawingBufferWidth, height: view.gl.drawingBufferHeight });
    lastVisual = now;
  }
  if (profile) {
    const row = sample ?? { at: now, source: 'paint', steps: 0 };
    row.draw = flushStart - drawStart;
    row.flush = flushEnd - flushStart;
    if (!sample) profile.record(row);
  }
  drawn = player.changes;
  draws++;
  return true;
}

// RAF is the clock in foreground. The auxiliary timer and host pulses service
// occluded WebViews. All sources use one monotonic sample, never synthetic ticks.
function advance(source, force = false) {
  if (!loaded || closing) return;
  const now = performance.now();
  const dt = clock.delta(now, source, force || document.hidden);
  if (dt <= 0) return;
  const sample = profile ? { at: now, source, gap: dt } : null;
  // Snapshot the current stage before spending CPU time on the next update.
  // There is no retained stage, submission queue, synthetic tick or second
  // clock. An intervening explicit paint still snapshots the live tree and
  // gets its own PTS. A successful draw can precede one logical update.
  // devSettings reserves this order for an unprofiled GPU root. PaceStats
  // can observe either order; decodeTrace follows the phase-profile rows.
  // One draw at most per real callback. With an urgent input, draw after
  // the first advance that can consume it. Do not add a second VM tick
  // or flush on the input thread. Multiple completed states can coalesce.
  const adaptive = settings.rootPace === 'fresh';
  const prioritize = adaptive && clock.response === steps;
  const overlap = settings.rootPace === 'overlap' || (adaptive && !prioritize);
  try {
    if (overlap && !draw(source, 0, now, sample)) return fail('WebGL render unavailable');
    if (sample) {
      settings.detail?.begin();
      settings.decodeTrace?.enter('advance', profile.rows.length);
    }
    const begin = sample || settings.metrics ? performance.now() : 0;
    fx?.beginAdvance();
    const advanced = player.advance(dt, busy);
    fx?.endAdvance(advanced);
    const advanceMs = sample || settings.metrics ? performance.now() - begin : 0;
    if (settings.metrics) settings.metrics.moved(now, dt, advanceMs, advanced);
    if (sample) {
      sample.advance = advanceMs;
      sample.steps = advanced;
      settings.decodeTrace?.leave();
      settings.detail?.drawing();
    }
    steps += advanced;
    if (!overlap && !draw(source, advanced, now, sample)) return fail('WebGL render unavailable');
    if (prioritize && advanced > 0) {
      clock.response = null;
      if (settings.metrics) settings.metrics.inputTurns++;
    }
  } catch {
    fail('player advance or render failed');
  } finally {
    busy = performance.now() - now;
    if (settings.metrics) settings.metrics.complete(now, busy);
    if (sample) {
      settings.decodeTrace?.leave();
      sample.busy = busy;
      settings.detail?.finish(profile.rows.length);
      profile.record(sample);
    }
  }
}
function frame() {
  if (closing) return;
  advance('raf');
  animation = requestAnimationFrame(frame);
}

// A ready document is inert until this host has accepted the exact build.
// The host sends at most one grant on the existing, ordered WebView channel.
let startGranted = false;
function grantStart() {
  if (dead || closing || startGranted) return;
  startGranted = true;
  start().catch(() => fail('initialization failed at ' + phase));
}

function receive(e) {
  const m = e.data;
  if (!m || typeof m.type !== 'string' || dead) return;
  if (m.type === 'start-movie') {
    grantStart();
  } else if (m.type === 'cf7-pointer') {
    let ok = false;
    const rootPaint = settings.gpuRoot && m.op === 'paint';
    const previous = rootPaint ? settings.world?.pts : 0;
    let receipt;
    try {
      // An ordered paint can call draw() synchronously inside receive().
      // Retire old probes before it can publish, even on a rejected resize.
      if (settings.gpuRoot && (m.op === 'paint' || m.op === 'cancel')) {
        settings.metrics?.input(m, steps, performance.now());
        if (settings.rootPace === 'fresh') clock.clearInput();
      }
      ok = !closing && pointer.receive(m);
      if (ok && settings.rootPace === 'fresh') {
        if (m.op === 'input') clock.inputTurn(m.message, steps, performance.now());
        else if (m.op === 'move-down') clock.inputTurn(m.down.message, steps, performance.now());
      }
      const effectiveInput = m.op === 'move-down' ? m.down : m;
      if (ok && settings.gpuRoot && settings.metrics) {
        if (m.op === 'move-down') settings.metrics.input(m.move, steps, performance.now());
        settings.metrics.input(effectiveInput, steps, performance.now());
      }
      if (ok && rootPaint) {
        // This receipt identifies a real write from this ordered paint. Only
        // Core can verify GPU consumption and a matching subsequent Present.
        const pts = settings.world.pts;
        ok = Number.isSafeInteger(pts) && pts > previous && display.matchesHeight(m.renderHeight);
        if (ok) receipt = { pts, width: view.gl.drawingBufferWidth, height: view.gl.drawingBufferHeight };
      } else if (ok && m.op === 'paint' && m.renderHeight > 0) {
        ok = display.matchesHeight(m.renderHeight);
        log('event=dev_canvas_ack height=' + m.renderHeight + ' buffer=' +
          view.gl.drawingBufferWidth + 'x' + view.gl.drawingBufferHeight + ' ok=' + ok);
      }
    }
    catch { ok = false; error('pointer dispatch failed'); }
    post({ type: 'cf7-pointer-ack', id: m.id, ok, ...receipt });
    if (ok && m.op === 'paint' && m.renderHeight > 0 && typeof reportRaster === 'function') reportRaster();
  } else if (m.type === 'shutdown') {
    shutdown(m.id);
  }
  else if (m.type === 'dev-gpu-window' && globalThis.__cf7Lab?.gpuTiming === true && !gpuUsed) {
    gpuUsed = true;
    const duration = m.expiresUtcMs - Date.now();
    if (Number.isSafeInteger(duration) && duration > 0 && duration <= 10000 &&
        !closing && loaded && !marker)
      gpuClock = gpuSample(view.gl, log, lifetime.signal, duration);
    else log('event=dev_gpu_window state=refused');
  }
  else if (m.type === 'dev-world-marker' && globalThis.__cf7Lab?.markerEnabled === true && !markerUsed) {
    markerUsed = true;
    const durationMs = Math.min(10000, m.expiresUtcMs - Date.now());
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || closing || !loaded ||
        view.gl.drawingBufferWidth !== 1600 || view.gl.drawingBufferHeight !== 900) {
      log('event=dev_world_marker state=refused');
      return;
    }
    marker = startMarker({ gl: view.gl, canvas, signal: lifetime.signal, durationMs, log,
      redraw() { repaint = true; return draw('paint'); },
      finished() { marker = null; } });
  }
  else if (m.type === 'pulse') {
    advance('pulse', m.force === true);
    post({type:'pulse-ack', id:m.id, raf:loaded && !m.force && !document.hidden && clock.active(performance.now())});
  }
  else if (m.type === 'probe') probe();
  else if (m.type.startsWith('socket-')) sockets.receive(m);
}

function guardedStorage(host) {
  // Once a synchronous COM call loses its reply, AVM1's automatic final flush
  // must not replay that key. Other SharedObjects can still finish independently.
  const storage = sharedStorage(host, op => {
    storageFailures++;
    if (storageFailures <= 3) error('storage ' + op + ' unconfirmed');
  });
  const blocked = new Set();
  function call(key, run) {
    if (blocked.has(key)) throw Error('Unconfirmed storage operation');
    try { return run(); } catch (cause) {
      blocked.add(key);
      throw cause;
    }
  }
  return {
    get: key => call(key, () => storage.get(key)),
    set: (key, bytes) => call(key, () => storage.set(key, bytes)),
    remove: key => call(key, () => storage.remove(key))
  };
}

async function start() {
  const storage = guardedStorage(port.hostObjects.sync.storage);
  const signal = lifetime.signal;
  // One diagnostic animation opportunity. It never advances the movie.
  if (settings.gpuRoot && settings.paceStats && globalThis.__cf7Lab?.rootController === 'active') {
    const issued = performance.now();
    const observation = requestAnimationFrame(() => {
      if (!signal.aborted) log('event=dev_root_raf visible=' + !document.hidden +
        ' delayMs=' + (performance.now() - issued).toFixed(2));
    });
    signal.addEventListener('abort', () => cancelAnimationFrame(observation), {once:true});
  }
  phase = 'movie and compiler';
  const [bytes, compiler] = await Promise.all([
    readAsset(resourcePath(MOVIE_URL), signal),
    readAsset('/codegen.wasm', signal).then(async bytes => createCodegen(await WebAssembly.compile(bytes)))
  ]);
  if (closing) return;
  if (!bytes?.length) throw Error('Missing movie');
  phase = 'WebGL 2';
  view = new RenderView({ width: WIDTH, height: HEIGHT, canvas, drawer: settings.drawer, transparent: !!settings.gpuWorld,
    bitmapResolution: 'display', bitmapResolutionBudget: 64 * 1024 * 1024 });
  display = presentation(view, settings.gpuRoot);
  await view.drawerReady;
  if (closing) return;
  if (settings.gpuWorld) {
    phase = 'GPU world stream';
    // Keep a real RGBA canvas for the browser media bridge. The movie itself
    // must still render an opaque background, exactly as on the WGC route.
    if (!view.canvasAlpha || !view.gl.getContextAttributes()?.alpha) throw Error('Missing alpha channel');
    view.transparent = false;
    settings.world = await openGpuWorld(canvas, port, signal, fail, log, globalThis, settings.metrics);
    if (closing) return;
  }
  phase = 'AVM1';
  vm = new Avm1(compiler, {
    imageDecoding: settings.imageDecoding,
    url: MOVIE_URL, base: MOVIE_URL,
    parameters: { cf7R1PassiveInput: '1' },
    sandboxType: 'localTrusted', realTime: () => performance.now(),
    fileHost: null, navigate: null, capture: null, sendToUrl: false,
    storage, socket: sockets, fetch: assetHost(readAsset, sockets, counts, fail, classifyDenied),
    deviceFonts: canvasFonts((width, height) => Object.assign(document.createElement('canvas'), { width, height })),
    print: () => {},
    onUncaught: () => { if (++failures <= 3) error('AVM1 uncaught exception'); },
    fsCommand: command => { if (command.toLowerCase() === 'quit') post({ type: 'quit' }); }
  });
  vm.drawer = view;
  post({ type: 'dev-settings', ...settings, playerVersion: __CF7_PLAYER_VERSION__, world: undefined,
    imagesAtUse: vm.imagesAtUse, autoDrawerReady: view.drawerCounts != null });
  try {
    bitmapTelemetry = createBitmapTelemetry(() => player, vm, undefined, settings);
    settings.decodeTrace = bitmapTelemetry.trace;
    signal.addEventListener('abort', () => {
      try { bitmapTelemetry?.dispose(); } catch { }
    }, { once: true });
  } catch {
    bitmapTelemetry = null;
  }
  phase = 'movie parse';
  player = new Player(bytes, null, vm);
  view.setViewport(player.originX, player.originY, WIDTH, HEIGHT);
  phase = 'first frame';
  await player.start();
  if (closing) return;
  try { bitmapTelemetry?.scan(); }
  catch {
    try { bitmapTelemetry?.dispose(); } catch { }
    bitmapTelemetry = null;
  }
  loaded = true;
  phase = 'initial render';
  if (settings.phaseProfile) profile = new PhaseProfile(view, performance.now());
  const detail = installDetail(globalThis.__cf7Lab, vm, view);
  if (detail) {
    settings.detail = detail;
    signal.addEventListener('abort', () => detail.dispose(), { once: true });
    log('dev-detail status=' + detail.status + ' skipUnchanged=' + (globalThis.__cf7Lab.skipUnchanged === true));
  }
  if (!draw()) throw Error('No WebGL drawing');
  post({ type: 'dev-player-renderer', name: playerRenderer(view.gl) });
  reportRaster();
  vm.audio?.resume?.();
  log('swf2es ' + __CF7_PLAYER_VERSION__ + ' started ' + player.width + 'x' + player.height + ' fps=' + player.frameRate +
    ' WebGL2 audio=' + Boolean(vm.audio));
  clock.last = performance.now();
  timer = setInterval(() => advance('timer'), 50);
  animation = requestAnimationFrame(frame);
  probe();
}

port.addEventListener('message', receive);
window.addEventListener('pagehide', () => shutdown(), { once: true });
window.addEventListener('error', () => fail('development page error'));
window.addEventListener('unhandledrejection', () => fail('asynchronous player error'));
canvas.addEventListener('webglcontextlost', () => {
  post({ type: 'dev-player-renderer', name: null });
  fail('WebGL context lost');
});
post({ type: 'player-ready', playerVersion: __CF7_PLAYER_VERSION__ });
