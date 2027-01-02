import test from 'node:test';
import assert from 'node:assert/strict';
import {openGpuWorld} from '../player/gpu-world.mjs';
import {devSettings} from '../player/profiling.mjs';
import {readFileSync} from 'node:fs';

function environment(format='RGBA') {
  const canvas={width:1600,height:900}, signal=new AbortController();
  const state={slots:[],closed:0,stop:0,errors:[],abort:0};
  const writer={
    closed:new Promise(()=>{}),
    async abort(){state.abort++},
    write(frame){return new Promise((done,fail)=>state.slots.push({done,fail,stamp:frame.stamp}))}
  };
  class Track{
    writable={getWriter:()=>writer};
    stop(){state.stop++}
  }
  class Frame{
    constructor(c,{timestamp}){
      this.stamp=timestamp;this.displayWidth=c.width;this.displayHeight=c.height;this.format=format;
    }
    close(){state.closed++}
  }
  const port={registerTextureStream:async(id,t)=>{assert.equal(id,'cf7world');assert.ok(t instanceof Track)}};
  const api={MediaStreamTrackGenerator:Track,VideoFrame:Frame};
  return {canvas,signal,state,port,api,open:()=>openGpuWorld(canvas,port,signal.signal,e=>state.errors.push(e),()=>{},api)};
}
test('GPU opt-in is strict and leaves the opaque world over an RGBA backing buffer',()=>{
  assert.equal(devSettings({gpuWorld:'1'}).gpuWorld,undefined);
  assert.equal(devSettings({gpuWorld:true}).gpuWorld,true);
  const src=readFileSync(new URL('../player/player.mjs',import.meta.url),'utf8');
  assert.match(src,/transparent: !!settings.gpuWorld[\s\S]+view.transparent = false;[\s\S]+openGpuWorld\(canvas/);
});
test('backpressure preserves a repaint slot and timestamps strictly increase',async()=>{
  const x=environment(),tx=await x.open();
  assert.equal(tx.pts,0);
  assert.ok(tx.submit(false,3));assert.ok(tx.submit(false,3));
  assert.equal(tx.pts,3001);
  assert.equal(tx.submit(false,3),false);assert.ok(tx.submit(true,2));
  assert.equal(tx.submit(true,7),false);
  assert.equal(tx.pts,3002);
  assert.deepEqual(x.state.slots.map(s=>s.stamp),[3000,3001,3002]);
  x.state.slots[0].done();await Promise.resolve();
  assert.ok(tx.submit(true,8));assert.equal(x.state.closed,4);
  x.signal.abort();assert.equal(x.state.stop,1);assert.equal(x.state.abort,1);
  x.state.slots[1].fail();await Promise.resolve();
  assert.equal(x.state.errors.length,0);
  assert.throws(()=>tx.submit(false,10));
});
test('RGBX is rejected before the first send and closes the frame',async()=>{
  const x=environment('RGBX'),tx=await x.open();
  assert.throws(()=>tx.submit(true,0));assert.equal(x.state.closed,1);
  assert.equal(tx.requested,0);x.signal.abort();
});
test('missing registration or a dead stream is terminal',async()=>{
  const a=environment();delete a.port.registerTextureStream;
  await assert.rejects(a.open());
  const x=environment(),tx=await x.open();
  tx.submit(false,3);x.state.slots[0].fail();await Promise.resolve();
  assert.equal(x.state.errors.length,1);assert.throws(()=>tx.submit(true,4));x.signal.abort();
});
