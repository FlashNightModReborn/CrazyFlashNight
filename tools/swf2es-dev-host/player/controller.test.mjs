import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const src=readFileSync(new URL('./player.mjs',import.meta.url),'utf8');
const frag=src.slice(src.indexOf('  // One diagnostic animation'),src.indexOf("  phase = 'movie and compiler'"));
function run(active=true,gpuRoot=true,paceStats=true) {
  let time=500,callback,cancelled=0;
  const life=new AbortController(),messages=[];
  const context={__cf7Lab:{rootController:active?'active':'default'},settings:{gpuRoot,paceStats},signal:life.signal,
    performance:{now:()=>time},requestAnimationFrame(fn){assert.equal(callback,undefined);callback=fn;return 17},
    cancelAnimationFrame(n){assert.equal(n,17);cancelled++},document:{hidden:false},log:x=>messages.push(x)};
  runInNewContext(frag,context);
  return {callback,messages,life,cancelled:()=>cancelled,go:()=>{time+=18;callback()}};
}
test('no extra RAF in baseline, visible, uninstrumented, or comparison routes',()=>{
  for(const args of [[false,true,true],[true,false,true],[true,true,false],[false,false,false]])
    assert.equal(run(...args).callback,undefined);
});
test('single opportunity reports visibility only, does not enter player',()=>{
  const s=run();s.go();
  assert.deepEqual(s.messages,['event=dev_root_raf visible=true delayMs=18.00']);
});
test('unrun observer is cancelled and stale callback stays silent',()=>{
  const s=run();s.life.abort();s.go();assert.equal(s.cancelled(),1);
  assert.deepEqual(s.messages,[]);
});
