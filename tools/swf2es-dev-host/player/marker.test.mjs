import { test } from 'node:test';
import assert from 'node:assert/strict';
import { code, once, stamp } from './marker.mjs';

function device(back=0, enabled=false) {
  let fb = 'stage-fbo', mask = [false,true,true,false], scissor = [42,17,11,22];
  const band = new Uint8Array(160);
  const gl = {
    canvas: { width: 1600, height: 900 }, drawingBufferWidth: 1600, drawingBufferHeight: 900,
    DRAW_FRAMEBUFFER: 5, DRAW_FRAMEBUFFER_BINDING: 6, DRAW_BUFFER0: 7, SCISSOR_TEST: 8,
    SCISSOR_BOX: 9, COLOR_WRITEMASK: 10, COLOR: 11, BACK: 12, NONE: 0,
    getParameter: k => ({6:fb,7:back,9:scissor,10:mask})[k],
    isEnabled: key => { assert.equal(key,8); return enabled; },
    enable(key) { assert.equal(key,8); enabled = true; },
    disable(key) { assert.equal(key,8); enabled = false; },
    isContextLost: () => false,
    bindFramebuffer(key,value) { assert.equal(key,5); fb = value; },
    colorMask(...next) { mask = next; },
    scissor(...next) { scissor = next; },
    drawBuffers([value]) { assert.equal(fb,null); back = value; },
    clearBufferfv(key,n,rgba) {
      assert.equal(key,11);
      assert.equal(n,0);
      assert.ok(mask.every(Boolean) && fb === null && enabled && back === 12);
      const [x,y,w,h] = scissor;
      assert.equal(y,684);
      assert.equal(h,8);
      assert.ok(x >= 736 && x+w <= 896 && w >= 4 && !(w % 4));
      assert.equal(rgba[3],1);
      assert.ok(rgba[0] === 0 || rgba[0] === 1);
      band.fill(rgba[0] + 1, x-736, x-736+w);
    }
  };
  return { gl, band, state: () => ({ fb, back, mask, scissor, enabled }) };
}

test('marker writes only the requested band and restores scissor, mask, draw buffer and stage FBO', () => {
  for (const [back, enabled] of [[0,false], [12,true]]) {
    const { gl, band, state } = device(back,enabled);
    const saved = state();
    for (const n of [1, 2, 127, 255, 256, 4095]) {
      band.fill(0);
      assert.equal(stamp(gl,gl.canvas,n),true);
      assert.deepEqual(state(),saved);
      const bits = code(n).map(byte=>byte.toString(2).padStart(8,'0')).join('');
      assert.deepEqual([...band], [...bits].flatMap(s=>Array(4).fill(Number(s)+1)));
    }
  }
});

test('failure restores drawing state and rejects any other geometry or context', () => {
  const { gl, state } = device();
  const saved = state();
  gl.clearBufferfv = () => { throw Error('test'); };
  assert.throws(() => stamp(gl,gl.canvas,1),/test/);
  assert.deepEqual(state(),saved);
  assert.equal(stamp(gl,{...gl.canvas},1),false);
  gl.drawingBufferWidth = 1067;
  assert.equal(stamp(gl,gl.canvas,1),false);
  assert.deepEqual(state(),saved);
  assert.throws(() => code(0));
  assert.throws(() => code(4096));
});

test('timer ends the diagnostic and requests one normal redraw, shutdown requests none', async () => {
  for (const stop of [false,true]) {
    const { gl } = device();
    const ac = new AbortController();
    let ended = 0, redrawn = 0;
    const logs = [];
    const paint = once({ gl, canvas:gl.canvas, signal:ac.signal, log:s=>logs.push(s),
      durationMs:50, redraw:()=>{ redrawn++; return true; }, finished:()=>ended++ });
    paint();
    if (stop) ac.abort();
    await new Promise(resolve=>setTimeout(resolve,80));
    paint();
    assert.equal(ended,1);
    assert.equal(redrawn,stop ? 0 : 1);
    if (!stop) assert.match(logs.at(-1),/state=end reason=timeout count=1 .*redraw=true/);
  }
});
