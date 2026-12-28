import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDetail } from './detail.mjs';

const on = { phaseProfile: true, deProfile: true };
function fixture(options = on, clock) {
  let t = 0;
  const view = {
    unchanged: stage => stage === 'still',
    walkFrom() { t += 5; },
    backend: { execute() { t += 7; } }
  };
  const vm = Object.create({
    tick(arg) { t += 2; this.queue.run(1); t += 3; return arg; }
  });
  vm.queue = { run(depth) {
    t += 4;
    if (depth) { this.run(0); view.walkFrom(); view.backend.execute(); }
  } };
  const de = installDetail(options, vm, view, clock ?? (() => t));
  return { de, vm, view, take(n = 1) {
    const report = { rows: Array(n).fill([]) };
    de.attach(report);
    return report.de;
  } };
}
function read(de, i = 0) {
  return Object.fromEntries(de.fields.map((k, j) => [k, de.rows[i][j]]));
}

test('defaults touch neither VM nor view; string switches are not booleans', () => {
  const fail = new Proxy({}, { get() { throw Error('read'); } });
  for (const opts of [null, {}, { deProfile: true }, { ...on, phaseProfile: 1 },
    { ...on, deProfile: '1' }, { skipUnchanged: 'true' }]) {
    assert.equal(installDetail(opts, fail, fail), null);
  }
});

test('nested action queues, draw-inside-tick and draw-outside-advance are exclusive', () => {
  const { de, vm, view, take } = fixture();
  vm.tick(); // outside the accepted callback
  const secret = { value: 'NEVER_LOG_THIS' };
  de.begin();
  assert.equal(vm.tick(secret), secret);
  vm.queue.run(0);
  de.drawing();
  assert.equal(de.skip('still'), false);
  view.walkFrom();
  view.backend.execute();
  vm.queue.run(0);
  de.finish(1); // e.g. follows a standalone paint
  const result = take(2);
  assert.deepEqual(read(result), { i: 1, tickSelf: 5, queueInTick: 8, queueOther: 4,
    advanceWalk: 5, advanceExecute: 7, walk: 5, execute: 7, drawVm: 4, ticks: 1,
    queuesInTick: 2, queuesOther: 1, advanceWalks: 1, advanceExecutes: 1,
    walks: 1, executes: 1, drawVmCalls: 1, unchanged: 1 });
  assert.ok(!JSON.stringify(result).includes(secret.value));
  assert.deepEqual(take().rows, []);
  de.dispose();
  de.dispose();
  assert.equal(Object.hasOwn(vm, 'tick'), false);
  assert.equal(vm.tick(secret), secret);
});

test('unsupported target rolls back the earlier hooks, and disposal respects later owners', () => {
  const vm = { tick() {}, queue: { run() {} } };
  const view = { walkFrom() {}, backend: Object.freeze({ execute() {} }) };
  const saved = [vm.tick, vm.queue.run, view.walkFrom];
  assert.equal(installDetail(on, vm, view).status, 'unsupported');
  assert.deepEqual([vm.tick, vm.queue.run, view.walkFrom], saved);
  const e = fixture();
  const next = () => {};
  e.view.walkFrom = next;
  e.de.dispose();
  assert.equal(e.view.walkFrom, next);
});

test('exceptions from the original VM and inspector fail in different directions', () => {
  const error = new Error('expected');
  const vm = { tick() { throw error; }, queue: { run() {} } };
  const view = { walkFrom() {}, backend: { execute() {} }, unchanged() { throw error; } };
  const de = installDetail({ ...on, skipUnchanged: true }, vm, view, () => 0);
  de.begin();
  assert.throws(() => vm.tick(), e => e === error);
  assert.equal(de.skip('still'), false);
  de.finish(0);
  const report = { rows: [[]] };
  de.attach(report);
  assert.equal(read(report.de).unchanged, -2);
  assert.equal(report.de.checking, false);
  const bad = fixture(on, () => { throw error; });
  bad.de.begin();
  assert.equal(bad.vm.tick(9), 9);
  assert.equal(bad.de.status, 'clock');
});

test('skip alone leaves the VM unwrapped and emits no timing data', () => {
  const { de, vm, take } = fixture({ skipUnchanged: true });
  assert.equal(Object.hasOwn(vm, 'tick'), false);
  assert.equal(de.skip('changed'), false);
  assert.equal(de.skip('still'), true);
  assert.equal(take(), undefined);
});

test('bounded storage, counter reset and log budget', () => {
  const { de, take } = fixture({ ...on, skipUnchanged: true });
  for (let i = 0; i < 513; i++) {
    de.begin(); de.drawing(); assert.equal(de.skip('still'), true); de.finish(i);
  }
  const first = take(512);
  assert.equal(first.rows.length, 512);
  assert.equal(first.dropped, 1);
  assert.equal(read(first).unchanged, 2);
  assert.equal(take().dropped, 0);
  const report = { rows: Array(512).fill('x'.repeat(240)) };
  for (let i=0; i<512; i++) { de.begin(); de.finish(i); }
  de.attach(report);
  assert.equal(report.de.truncated, true);
  assert.equal(report.de.dropped, 512);
  assert.ok(JSON.stringify(report).length < 131072);
});
