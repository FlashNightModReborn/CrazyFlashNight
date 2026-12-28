import test from 'node:test';
import assert from 'node:assert/strict';
import { presentation, fittedScale } from './presentation.mjs';
import { pointerBridge, mapPoint } from './pointer.mjs';

test('internal raster budget includes the bars without remapping stage input', () => {
  const raster = (w, h, height) => {
    const scale = fittedScale(w, h, Infinity, height);
    return [Math.round(1024 * scale), Math.round(576 * scale)];
  };
  assert.deepEqual(raster(2160, 1334, 1000), [1619, 911]);
  assert.deepEqual(raster(1600, 900, 540), [960, 540]);
  assert.deepEqual(raster(800, 450, 900), [800, 450]);
  assert.deepEqual(raster(1600, 900, 0), [1600, 900]);
  assert.deepEqual(mapPoint({ x: 1080, y: 667, width: 2160, height: 1334 }), { x: 512, y: 288 });
});

test('only an admitted, ordered paint can resize and acknowledge the new canvas', t => {
  const sizes = [];
  const viewport = { width: 1600, height: 900 };
  const mocks = {
    document: { documentElement: { getBoundingClientRect: () => viewport } },
    window: { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} },
    ResizeObserver: class { observe() {} disconnect() {} }
  };
  for (const [key, value] of Object.entries(mocks)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
    globalThis[key] = value;
  }
  const view = {
    gl: { MAX_VIEWPORT_DIMS: 1, getParameter: id => id === 1 ? [8192, 8192] : 8192 },
    resolution: 1, resize(w, h, factor) { this.resolution = factor; sizes.push([w * factor, h * factor]); }
  };
  const display = presentation(view);
  let quality = 'MEDIUM', paints = 0;
  const pointer = pointerBridge(() => null, () => { paints++; display.sync(quality); return true; },
    height => display.setHeight(height));
  const session = '00000000deadbeef';
  const cmd = (n, height) => ({ session, id: session + '-' + n, op: 'paint', epoch: 0, seq: 0, renderHeight: height });
  assert.equal(pointer.receive(cmd(1, 720)), false);
  assert.equal(pointer.receive({ ...cmd(1, 0), op: 'cancel', epoch: 1 }), true);
  assert.equal(pointer.receive(cmd(2, 720)), true);
  assert.equal(pointer.receive(cmd(2, 360)), false);
  assert.equal(pointer.receive(cmd(3, 4097)), false);
  assert.equal(pointer.receive(cmd(4, -1)), false);
  assert.equal(pointer.receive(cmd(5, 360.5)), false);
  assert.equal(pointer.receive(cmd(6, 720)), true);
  assert.equal(pointer.receive(cmd(7, 0)), true); // ordinary repaint preserves budget
  assert.equal(view.samples, 2);
  view.gl.drawingBufferWidth = 1279;
  view.gl.drawingBufferHeight = 720;
  assert.equal(display.matchesHeight(720), false);
  view.gl.drawingBufferWidth = 1280;
  assert.equal(display.matchesHeight(720), true);
  assert.equal(display.matchesHeight(900), false);
  quality = 'LOW';
  assert.equal(pointer.receive(cmd(8, 720)), true);
  assert.equal(view.samples, 1);
  assert.equal(pointer.receive(cmd(9, 540)), true);
  assert.equal(paints, 5);
  assert.equal(display.matchesHeight(540), false);
  view.gl.drawingBufferWidth = 960;
  view.gl.drawingBufferHeight = 540;
  assert.equal(display.matchesHeight(540), true);
  assert.deepEqual(sizes, [[1280, 720], [960, 540]]);
  display.dispose();
});
