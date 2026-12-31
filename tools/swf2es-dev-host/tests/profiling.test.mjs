// Node only. Exercise the actual scheduler adapter against a deterministic
// clock and recording doubles; no movie, WebView process, saves or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { devSettings, PhaseProfile } from '../player/profiling.mjs';

const src = readFileSync(new URL('../player/player.mjs', import.meta.url), 'utf8');
function functions(start, end) {
  const a = src.indexOf('function ' + start + '(');
  const b = src.indexOf('function ' + end + '(', a);
  assert.ok(a >= 0 && b > a);
  return src.slice(a, b);
}

function mockView() {
  return {
    counts: { strokeContexts: 2, strokeReuses: 4 }, textRuns: 3, geometryCount: 12,
    textRasterized: 8, undrawnTexts: 0, displayBitmapCount: 0, displayBitmapBytes: 0,
    drawerCounts: { cpu: 1, gpu: 0, readbacks: 0, uploads: 2, reused: 3, checked: 4, fallbacks: 5 }
  };
}

test('switches require the explicit booleans injected by the developer host', () => {
  assert.deepEqual(devSettings(), {
    phaseProfile: false, visual: false, drawer: 'auto', imageDecoding: 'load',
    deProfile: false, skipUnchanged: false
  });
  assert.deepEqual(devSettings({ phaseProfile: '1', firstUse: 1, gpuDrawer: {}, visual: 1, deProfile: 1, skipUnchanged: 'true' }), devSettings());
  assert.deepEqual(devSettings({ phaseProfile: true, firstUse: true, gpuDrawer: true, visual: true, deProfile: true, skipUnchanged: true }),
    { phaseProfile: true, visual: true, drawer: 'gpu', imageDecoding: 'first-use', deProfile: true, skipUnchanged: true });
  assert.deepEqual(devSettings({ phaseProfile: false, deProfile: true, skipUnchanged: true }),
    { phaseProfile: false, visual: false, drawer: 'auto', imageDecoding: 'load', deProfile: false, skipUnchanged: true });
});

test('nearest-rank summaries include true zeros, preserve idle across batches, and omit absent phases', () => {
  const view = mockView();
  const p = new PhaseProfile(view, 10);
  for (let i = 0; i < 20; i++) p.record({ at: 20 + i * 50, source: 'raf', steps: 1, gap: 50,
    advance: i, draw: 3, busy: i + 3, privateUrl: 'DO_NOT_LOG' });
  view.drawerCounts.cpu += 5;
  view.textRasterized++;
  view.geometryCount -= 2;
  const a = p.drain(view, 1000, 100);
  assert.equal(a.seq, 1);
  assert.equal(a.windowBeginMs, 10);
  assert.equal(a.windowEndMs, 1000);
  assert.deepEqual(a.stages.advance, { n: 20, sum: 190, p50: 9, p95: 18, p99: 19, max: 19 });
  assert.equal(a.stages.idle.n, 19);
  assert.equal(a.stages.requestFrame, null);
  assert.equal(a.drawerDelta.cpu, 5);
  assert.equal(a.cacheDelta.geometryCount, -2);
  assert.equal(a.cacheDelta.textRasterized, 1);
  assert.ok(!JSON.stringify(a).includes('DO_NOT_LOG'));
  assert.equal(p.drain(view, 1001, 100), null);
  p.record({ at: 1020, source: 'pulse', steps: 0, gap: 50, busy: 5 });
  const b = p.drain(view, 1040, 100);
  assert.equal(b.seq, 2);
  assert.equal(b.stages.idle.max, 28);
  assert.equal(b.drawerDelta.cpu, 0);
  assert.equal(b.cacheDelta.geometryCount, 0);
  assert.equal(a.rows.length, 20);
});

test('GPU drawer is not a zero count; delayed probes remain bounded and announce overflow', () => {
  const view = { ...mockView(), drawerCounts: null };
  const p = new PhaseProfile(view, 0);
  for (let i = 0; i < 560; i++) p.record({ at: i * 100, source: 'DO_NOT_LOG', steps: 1,
    gap: 100, busy: 19.001, advance: 15.045, draw: 3, flush: 0.112, requestFrame: 0.330 });
  const result = p.drain(view, 56000, 1);
  assert.equal(result.drawerDelta, null);
  assert.equal(result.dropped, 48);
  assert.equal(result.rows.length, 512);
  assert.equal(result.stages.requestFrame.n, 512);
  assert.ok(!JSON.stringify(result).includes('DO_NOT_LOG'));
  assert.ok(JSON.stringify(result).length < 131072);
});

function fixture(options) {
  let at = 0;
  const events = [], messages = [], steps = [];
  const view = { ...mockView(), render() { events.push('draw'); at += 5; }, gl: { drawingBufferWidth: 1600, drawingBufferHeight: 900,
    isContextLost: () => false, flush() { events.push('flush'); at += 2; } } };
  const c = {
    fx: null, marker: null, gpuClock: null,
    settings: devSettings(options), loaded: true, closing: false, dead: false, repaint: false,
    drawn: -1, draws: 0, steps: 0, busy: 0, lastVisual: -Infinity,
    document: { hidden: false }, performance: { now: () => at },
    player: { changes: 1, advance(dt, busy) { steps.push([dt, busy]); at += 8; return 1; } },
    clock: { delta() { return 33; } }, view, display: { sync: () => false },
    post(m) { messages.push(m); events.push(m.type); }, fail(e) { throw Error(e); },
    profile: options?.phaseProfile ? new PhaseProfile(view, at) : null
  };
  runInNewContext(functions('draw', 'frame') + functions('receive', 'guardedStorage'), c);
  return { c, events, messages, steps };
}

test('timed and ordinary host calls pass exactly the same clock inputs, including skipped renders', () => {
  for (const phaseProfile of [false, true]) {
    const { c, events, steps } = fixture({ phaseProfile });
    c.advance('raf');
    c.advance('raf');
    assert.deepEqual(events, ['draw', 'flush']);
    assert.deepEqual(steps, [[33, 0], [33, 15]]);
    assert.equal(c.draws, 1);
    if (!phaseProfile) continue;
    const { stages } = c.profile.drain(c.view, 100, 0);
    assert.equal(stages.busy.n, 2);
    assert.equal(stages.advance.max, 8);
    assert.equal(stages.draw.n, 1);
    assert.equal(stages.draw.max, 5);
    assert.equal(stages.flush.max, 2);
    assert.equal(stages.requestFrame, null);
  }
});

test('visual mode rejects texture startup, posts only size after flush and refreshes static content at 250ms', () => {
  const { c, events, messages } = fixture({ phaseProfile: true, visual: true });
  c.receive({ data: { type: 'texture-start' } });
  c.draw('raf', 1, 10);
  c.draw('raf', 0, 259);
  c.draw('raf', 0, 260);
  assert.deepEqual(events, ['draw', 'flush', 'dev-visual-frame', 'draw', 'flush', 'dev-visual-frame']);
  assert.deepEqual({ ...messages[0] }, { type: 'dev-visual-frame', width: 1600, height: 900 });
  assert.equal(c.profile.drain(c.view, 300, 0).stages.requestFrame, null);
});

test('only a visual route samples effects and finishes them in the world draw before flushing', () => {
  const { c, events } = fixture({ visual: true });
  c.fx = { beginAdvance() { events.push('start'); }, endAdvance(n) { events.push(n); },
    draw() { events.push('effects'); } };
  c.advance('raf');
  assert.deepEqual(events,['start', 1, 'draw', 'effects', 'flush', 'dev-visual-frame']);
});

test('GPU queries end before the optional marker and repaint never skips drawing', () => {
  const { c, events } = fixture({ phaseProfile: true });
  const token = {};
  c.gpuClock = {
    begin() { events.push('begin'); return token; },
    finish(id) { assert.equal(id, token); events.push('end'); }
  };
  c.marker = () => events.push('marker');
  c.advance('raf');
  c.draw('paint');
  assert.deepEqual(events, [
    'begin', 'draw', 'end', 'marker', 'flush',
    'begin', 'draw', 'end', 'marker', 'flush'
  ]);
  assert.equal(c.profile.drain(c.view, 100, 0).stages.requestFrame, null);
});

test('a throwing presentation closes the pending query and posts no visual receipt', () => {
  const { c, events, messages } = fixture({ phaseProfile: true, visual: true });
  c.gpuClock = { begin: () => 1, finish(id) { events.push(id); } };
  c.view.render = () => { throw Error('lost'); };
  assert.throws(() => c.draw(), /lost/);
  assert.deepEqual(events, [1]);
  assert.equal(messages.length, 0);
});
