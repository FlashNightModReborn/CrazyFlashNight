// Exercise the actual player adapter. No game, browser, GPU, or storage access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { devSettings } from '../player/profiling.mjs';
import { pointerBridge, mapPoint } from '../player/pointer.mjs';
import { presentation, stageSamples } from '../player/presentation.mjs';

const player = readFileSync(new URL('../player/player.mjs', import.meta.url), 'utf8');
function block(a, b) {
  const start = player.indexOf(a), end = player.indexOf(b, start);
  assert.ok(start !== -1 && end > start);
  return player.slice(start, end);
}
const adapter = block('const pointer = pointerBridge', 'function reportProfile') +
  block('function draw(', 'function advance(') + block('function receive(', 'function guardedStorage(');

function fixture() {
  const messages = [], writes = [];
  const gl = { MAX_VIEWPORT_DIMS: 1, getParameter: id => id === 1 ? [8192,8192] : 8192,
    drawingBufferWidth: 1024, drawingBufferHeight: 576, flush() {}, isContextLost: () => false };
  const view = { gl, resolution: 1, render() {}, resize(w,h,k) {
    view.resolution = k;
    gl.drawingBufferWidth = Math.round(w*k);
    gl.drawingBufferHeight = Math.round(h*k);
  }};
  const settings = devSettings({gpuWorld:true,gpuRoot:true});
  settings.world = { pts: 0, accepted: true, submit(required) {
    writes.push(required);
    if (this.accepted) this.pts++;
    return this.accepted;
  }};
  const display = presentation(view, true);
  const c = { view, display, pointerBridge, stageSamples, settings, loaded:true, closing:false, dead:false,
    marker:null, gpuClock:null, fx:null, profile:null, drawn:-1, draws:0, lastVisual:-Infinity, repaint:false,
    player:{changes:1,quality:'HIGH'}, post:m=>messages.push({...m}), error(){}, log(){}, performance:{now:()=>10} };
  runInNewContext(adapter, c);
  const session = '0000000011111111';
  function send(id, opts = {}) {
    c.receive({data:{type:'cf7-pointer', op:'paint', session, id:session+'-'+id, epoch:0, seq:0,
      renderHeight:0,width:1600,height:900,...opts}});
    return messages.findLast(m=>m.type==="cf7-pointer-ack" && m.id===session+"-"+id);
  }
  function cancel() { assert.equal(send(1,{op:'cancel',epoch:1}).ok,true); }
  return { c, gl, writes, messages, send, cancel, display };
}

test('hidden root is an explicit GPU option, independent of profiling',()=>{
  for (const options of [{},{gpuRoot:true},{gpuWorld:1,gpuRoot:true},{gpuWorld:true,gpuRoot:'1'}])
    assert.equal(devSettings(options).gpuRoot,undefined);
  const s=devSettings({gpuWorld:true,gpuRoot:true,phaseProfile:true,deProfile:true,skipUnchanged:true});
  assert.ok(s.gpuWorld && s.gpuRoot && !s.visual && s.phaseProfile && s.deProfile && s.skipUnchanged);
});

test('prewarm and paints use Core physical coordinates, never hidden HWND or CSS size',()=>{
  const {c,gl,writes,send,cancel,display}=fixture();
  assert.equal(c.draw(),true);
  assert.deepEqual([gl.drawingBufferWidth,gl.drawingBufferHeight],[1024,576]);
  assert.equal(send(1).ok,false);
  cancel();
  const a=send(2,{width:2160,height:1334,renderHeight:1000});
  assert.deepEqual([a.ok,a.pts,a.width,a.height],[true,2,1619,911]);
  assert.deepEqual(mapPoint({x:1080,y:667,width:display.rootWidth,height:display.rootHeight}),{x:512,y:288});
  const b=send(3,{width:2160,height:1334});
  assert.deepEqual([b.pts,b.width,b.height],[3,1619,911]);
  const d=send(4,{width:1600,height:900,renderHeight:540});
  assert.deepEqual([d.pts,d.width,d.height],[4,960,540]);
  assert.deepEqual(writes,[true,true,true,true]);
  display.dispose();
});

test('stale, malformed, saturated or mismatched paints cannot recycle a successful PTS',()=>{
  const {c,gl,send,cancel,display}=fixture();cancel();
  assert.equal(send(2).pts,1);
  for(const [id,opts] of [[2,{width:1200}],[3,{width:0}],[4,{height:3.5}],[5,{width:undefined}],[6,{renderHeight:4097}]]) {
    const r=send(id,opts); assert.equal(r.ok,false); assert.equal(r.pts,undefined);
    assert.deepEqual([display.rootWidth,display.rootHeight],[1600,900]);
  }
  c.settings.world.accepted=false;
  assert.equal(send(7).ok,false);
  c.settings.world.accepted=true;
  gl.drawingBufferWidth=444;
  assert.equal(send(8).ok,false);
  gl.drawingBufferWidth=1600;
  c.settings.world.submit=()=>true;
  assert.equal(send(9).ok,false);
  c.settings.world.submit=()=>{throw Error('transport failed')};
  assert.equal(send(10).ok,false);
});

test('hidden static world gets a new 250 ms submission but no direct-visual acknowledgement',()=>{
  const {c,messages,writes}=fixture();
  c.draw('timer',0,1);
  c.draw('pulse',0,250);
  c.draw('timer',0,251);
  assert.deepEqual(writes,[true,false]);
  assert.equal(messages.length,0);
  assert.equal(c.draws,2);
});
