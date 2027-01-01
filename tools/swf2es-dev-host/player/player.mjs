import { createCodegen } from '@swf2es/codegen';
import { Avm1, Player, canvasFonts } from '@swf2es/player';
import { RenderView } from '@swf2es/player/scene';
import { MOVIE_URL, ORIGIN, resourcePath, readAsset, assetHost, socketBridge, sharedStorage, blockedCategory } from './bridge.mjs';
import { createDirectBullets } from './direct-bullets.mjs';
import { FrameClock } from './clock.mjs';
import { devSettings, PhaseProfile, createBitmapTelemetry } from './profiling.mjs';
import { installDetail } from './detail.mjs';
import { presentation } from './presentation.mjs';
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
  height => display?.setHeight(height));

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
    frame: loaded ? player.root.currentFrame : 0, steps, draws,
    width: innerWidth, height: innerHeight, stageWidth: canvas.width, stageHeight: canvas.height,
    dpr: devicePixelRatio, bufferWidth: view?.gl.drawingBufferWidth, bufferHeight: view?.gl.drawingBufferHeight,
    resolution: view?.resolution, quality: view?.quality, requestedSamples: view?.samples,
    displayBitmapCount: view?.displayBitmapCount, displayBitmapBytes: view?.displayBitmapBytes,
    bitmaps: bmp,
    interpolationEnabled: false, midpoints: 0,
    ticks: clock.ticks, texture: false, requested: 0,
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
    (settings.visual && (now - lastVisual >= 250 || fx?.dirty));
  const dirty = drawn !== player.changes;
  if (!dirty && !force) return true;
  if (settings.detail && dirty && !force && settings.detail.skip(player.stage)) {
    drawn = player.changes;
    return true;
  }
  const drawStart = profile ? performance.now() : 0;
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
  const flushStart = profile ? performance.now() : 0;
  trace?.enter('flush', profile.rows.length);
  try { view.gl.flush(); }
  finally { trace?.leave(); }
  const flushEnd = profile ? performance.now() : 0;
  if (view.gl.isContextLost()) return false;
  if (settings.visual) {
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
  try {
    if (sample) {
      settings.detail?.begin();
      settings.decodeTrace?.enter('advance', profile.rows.length);
    }
    const begin = sample ? performance.now() : 0;
    fx?.beginAdvance();
    const advanced = player.advance(dt, busy);
    fx?.endAdvance(advanced);
    if (sample) {
      sample.advance = performance.now() - begin;
      sample.steps = advanced;
      settings.decodeTrace?.leave();
      settings.detail?.drawing();
    }
    steps += advanced;
    if (!draw(source, advanced, now, sample)) fail('WebGL render unavailable');
  } catch {
    fail('player advance or render failed');
  } finally {
    busy = performance.now() - now;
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

function receive(e) {
  const m = e.data;
  if (!m || typeof m.type !== 'string' || dead) return;
  if (m.type === 'cf7-pointer') {
    let ok = false;
    try {
      ok = !closing && pointer.receive(m);
      if (ok && m.op === 'paint' && m.renderHeight > 0) {
        ok = display.matchesHeight(m.renderHeight);
        log('event=dev_canvas_ack height=' + m.renderHeight + ' buffer=' +
          view.gl.drawingBufferWidth + 'x' + view.gl.drawingBufferHeight + ' ok=' + ok);
      }
    }
    catch { error('pointer dispatch failed'); }
    post({ type: 'cf7-pointer-ack', id: m.id, ok });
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
  phase = 'movie and compiler';
  const [bytes, compiler] = await Promise.all([
    readAsset(resourcePath(MOVIE_URL), signal),
    readAsset('/codegen.wasm', signal).then(async bytes => createCodegen(await WebAssembly.compile(bytes)))
  ]);
  if (closing) return;
  if (!bytes?.length) throw Error('Missing movie');
  phase = 'WebGL 2';
  view = new RenderView({ width: WIDTH, height: HEIGHT, canvas, drawer: settings.drawer,
    bitmapResolution: 'display', bitmapResolutionBudget: 64 * 1024 * 1024 });
  display = presentation(view);
  await view.drawerReady;
  if (closing) return;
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
  post({ type: 'dev-settings', ...settings,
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
  vm.audio?.resume?.();
  log('swf2es 0.1.75 started ' + player.width + 'x' + player.height + ' fps=' + player.frameRate +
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
canvas.addEventListener('webglcontextlost', () => fail('WebGL context lost'));
post({ type: 'player-ready' });
start().catch(() => fail('initialization failed at ' + phase));
