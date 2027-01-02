import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameClock } from './clock.mjs';

test('a healthy RAF owns foreground advancement, stale RAF allows a real-time fallback', () => {
  const c = new FrameClock();
  assert.equal(c.delta(12, 'raf'), 12);
  assert.equal(c.delta(42, 'pulse'), 0);
  assert.equal(c.delta(136, 'timer'), 0);
  assert.equal(c.delta(137, 'pulse'), 125);
  assert.equal(c.delta(137, 'raf'), 0);
  assert.equal(c.delta(155, 'raf'), 18);
  assert.deepEqual(c.ticks, { raf: 2, pulse: 1, timer: 0, ignored: 3 });
});

test('forced prewarm and hidden clocks cannot double-spend elapsed time', () => {
  const c = new FrameClock();
  assert.equal(c.delta(20, 'raf'), 20);
  assert.equal(c.delta(49, 'pulse', true), 0);
  assert.equal(c.delta(50, 'pulse', true), 30);
  assert.equal(c.delta(51, 'timer', true), 0);
  assert.equal(c.delta(80, 'timer', true), 30);
  assert.equal(c.delta(82, 'raf'), 2);
});

test('aim hints are bounded; press and release never inherit the aim throttle',()=>{
  const c = new FrameClock();
  c.inputTurn(512, 0, 1);
  assert.equal(c.response, 0);
  c.inputTurn(512, 1, 76);
  assert.equal(c.response, 0);
  c.inputTurn(513, 1, 77);
  assert.equal(c.response, 1);
  c.inputTurn(514, 2, 80);
  assert.equal(c.response, 2);
  c.clearInput();
  assert.equal(c.response, null);
  c.inputTurn(512, 3, 81);
  assert.equal(c.response, 3);
});
