// Exercise draw/advance/reportProfile against the actual development player.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { installDetail } from './detail.mjs';
import { devSettings, PhaseProfile, createBitmapTelemetry } from './profiling.mjs';

const src = readFileSync(new URL('./player.mjs', import.meta.url), 'utf8');
function section(start, end) {
  const a = src.indexOf('function ' + start + '(');
  const b = src.indexOf('function ' + end + '(', a);
  assert.ok(a >= 0 && b > a);
  return src.slice(a,b);
}

function fixture(opts) {
  let t = 0;
  const now = () => t;
  const messages = [], advances = [];
  const view = {
    gl: { drawingBufferWidth: 1600, drawingBufferHeight: 900,
      isContextLost: () => false, flush() { t += 1; } },
    counts: { strokeContexts: 0, strokeReuses: 0 }, textRuns: 0, geometryCount: 0,
    textRasterized: 0, undrawnTexts: 0, displayBitmapCount: 0, displayBitmapBytes: 0,
    walkFrom() { t += 3; }, backend: { execute() { t += 4; } },
    render() { this.walkFrom(); this.backend.execute(); },
    unchanged: stage => stage === 'still'
  };
  const vm = { tick() { t += 2; this.queue.run(); }, queue: { run() { t += 6; } } };
  const settings = devSettings(opts);
  const detail = installDetail(opts, vm, view, now);
  if (detail) settings.detail = detail;
  const player = { stage: 'still', changes: 0, frameRate: 30, frameElapsed: 0,
    advance(dt, busy) { advances.push([dt,busy]); this.changes++; vm.tick(); return 1; } };
  const c = { settings, view, player, loaded: true, closing: false, repaint: false,
    drawn: -1, draws: 0, steps: 0, busy: 0, lastVisual: -Infinity,
    document: { hidden: false }, performance: { now, timeOrigin: 1e12 },
    clock: { delta: () => 40 }, display: { sync: () => false },
    fx: null, marker: null, gpuClock: null, post(m) { messages.push(m); }, fail(m) { throw Error(m); },
    profile: settings.phaseProfile ? new PhaseProfile(view, 0) : null };
  runInNewContext(section('draw','frame') + section('reportProfile','probe'), c);
  return { c, messages, advances, jump(ms) { t += ms; } };
}

test('observation leaves the frame clock and draw cadence intact, including paint rows', () => {
  const base = fixture({ phaseProfile: true });
  const observed = fixture({ phaseProfile: true, deProfile: true });
  for (const { c, jump } of [base, observed]) {
    c.draw();
    c.advance('raf');
    jump(12);
    c.advance('timer');
    c.reportProfile();
  }
  assert.deepEqual(base.advances, observed.advances);
  assert.equal(base.c.draws, observed.c.draws);
  assert.equal(base.messages[0].de, undefined);
  assert.deepEqual(base.messages[0].rows, observed.messages[0].rows);
  const { de, rows } = observed.messages[0];
  assert.equal(rows.length, 3);
  assert.equal(de.status, 'ready');
  assert.deepEqual(de.rows.map(a => a[0]), [1,2]);
  for (const row of de.rows) {
    const d = Object.fromEntries(de.fields.map((k,i) => [k,row[i]]));
    assert.equal(d.tickSelf + d.queueInTick, 8);
    assert.equal(d.walk + d.execute, 7);
    assert.equal(d.unchanged, 1);
  }
});

test('the skip experiment still advances, never skips forced draws, and honors changes', () => {
  const { c, messages } = fixture({ phaseProfile: true, deProfile: true, skipUnchanged: true });
  c.draw(); // paint
  c.advance('raf'); // same
  assert.equal(c.draws, 1);
  assert.equal(c.drawn, c.player.changes);
  c.repaint = true;
  c.advance('raf'); // repaint
  c.fx = { beginAdvance() {}, endAdvance() {}, dirty: true, draw() { this.dirty = false; } };
  c.settings.visual = true;
  c.advance('raf');
  c.settings.visual = false;
  c.advance('raf');
  c.player.stage = 'changed';
  c.advance('raf');
  c.reportProfile();
  assert.equal(c.steps, 5);
  assert.equal(c.draws, 4);
  const { de, stages } = messages.at(-1);
  assert.deepEqual(de.rows.map(a => a.at(-1)), [2,-1,-1,2,0]);
  assert.equal(stages.advance.n, 5);
  assert.equal(stages.draw.n, 4);
});

test('visual forced refresh at 250 ms survives even with profiling off', () => {
  const { c, messages, jump } = fixture({ visual: true, skipUnchanged: true });
  c.draw();
  jump(241);
  c.advance('raf'); // 249 ms from the first presentation
  assert.equal(c.draws, 1);
  c.advance('raf');
  assert.equal(c.draws, 2);
  assert.deepEqual(messages.map(m => m.type), ['dev-visual-frame','dev-visual-frame']);
});

test('first-use rows join the real advance/draw/flush phase row including standalone paints', () => {
  const { c, messages, jump } = fixture({ phaseProfile: true });
  const vm = { media: { frames: 40 } };
  const characters = new Map([1, 2, 3, 4].map(id => [id, {
    type: 'bitmap', id, late: { decode() { jump(id); return { pixels: new Uint8Array(8) }; } }
  }]));
  const t = createBitmapTelemetry({ library: { characters } }, vm, c.performance.now, c.settings);
  c.settings.decodeTrace = t.trace;
  function use(i) {
    const late = characters.get(i).late;
    late.made = late.decode();
  }
  c.player.advance = () => { vm.media.frames++; c.player.changes++; use(2); return 1; };
  c.view.render = () => use(c.draws === 0 ? 1 : 3);
  c.view.gl.flush = () => { if (c.draws === 1) use(4); };
  c.draw();
  c.advance('raf');
  c.reportProfile(t.snapshot(true));
  const { rows, fields, decodeTrace, bitmaps } = messages[0];
  assert.equal(bitmaps.total.decodes, 4);
  assert.equal(rows.length, 2);
  assert.deepEqual(decodeTrace.rows.map(r => r.slice(1, 5)), [
    [1, 40, 0, 'draw'], [2, 41, 1, 'advance'], [3, 41, 1, 'draw'], [4, 41, 1, 'flush']
  ]);
  for (const [, ms, , i, stage] of decodeTrace.rows) assert.equal(rows[i][fields.indexOf(stage)], ms);
  t.dispose();
});
