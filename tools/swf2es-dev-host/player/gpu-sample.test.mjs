import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gpuSample } from './gpu-sample.mjs';

function mock() {
  const jobs = new Map(), report = [], controller = new AbortController();
  let i = 0, t = 0, active = null, deleted = 0;
  const api = { performance:{now:()=>t}, setTimeout(fn,ms){jobs.set(++i,{fn,at:t+ms});return i;},
    clearTimeout(k){jobs.delete(k);} };
  const gl = { drawingBufferWidth:1600, drawingBufferHeight:900,
    getExtension:()=>({}), isContextLost:()=>false, getParameter:()=>false,
    getQuery:()=>active, createQuery:()=>({}), beginQuery(k,q){active=q;}, endQuery(){active=null;},
    getQueryParameter:(q,p)=>p===1?true:4032000, deleteQuery(){deleted++;}, QUERY_RESULT_AVAILABLE:1 };
  function start() { return gpuSample(gl, r=>report.push(JSON.parse(r.slice(r.indexOf('{')))),controller.signal,9000,api); }
  function finish() {
    let n=0;
    while (jobs.size) {
      assert(++n<120);
      const [k,{fn,at}]=jobs.entries().next().value; jobs.delete(k);t=at;fn();
    }
    return report;
  }
  return { gl,start,finish,controller,deleted:()=>deleted };
}
test('reads only available queries, counts elapsed time and stops',()=>{
  const m=mock(), g=m.start();
  for(let i=0;i<17;i++) g.finish(g.begin());
  assert.equal(m.finish()[0].meanUs,4032);
  assert.equal(m.finish()[0].n,17);
  assert.equal(m.deleted(),17);
  assert.equal(g.begin(),null);
});
test('no timer support and foreign query do not render or touch queries',()=>{
  for(const [key,status] of [['getExtension','unavailable'],['getQuery','occupied']]){
    const m=mock();m.gl[key]=()=>key==='getQuery'?{}:null;
    assert.equal(m.start(),null); assert.equal(m.finish()[0].status,status);assert.equal(m.deleted(),0);
  }
});
test('drains bounded work and rejects disjoint, resize, timeout and cancellation',()=>{
  for(const why of ['disjoint','resize','timeout','cancelled']){
    const m=mock();m.gl.getQueryParameter=()=>false;
    const g=m.start();for(let i=0;i<9;i++)g.finish(g.begin());
    if(why==='disjoint')m.gl.getParameter=()=>true;
    if(why==='resize')m.gl.drawingBufferWidth++;
    if(why==='cancelled')m.controller.abort();
    const r=m.finish();
    assert.equal(m.deleted(),8);
    if(why==='cancelled')assert.equal(r.length,0);
    else{assert.equal(r[0].status,why);assert.equal(r[0].meanUs,undefined);}
  }
});
