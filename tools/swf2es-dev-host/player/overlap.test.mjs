import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { FrameClock } from './clock.mjs';
import { devSettings, PaceStats } from './profiling.mjs';
import { openGpuWorld } from './gpu-world.mjs';
import { pointerBridge } from './pointer.mjs';
import { presentation } from './presentation.mjs';


const src=readFileSync(new URL('./player.mjs',import.meta.url),'utf8');
const functions=src.slice(src.indexOf('function draw('),src.indexOf('function guardedStorage('));
const root={gpuRoot:true,gpuWorld:true,rootPace:'overlap',paceStats:true};
const session='1111222233334444';

test('an explicit paint never signs an input from the preceding pose',async()=>{
  for (const mode of ['overlap','fresh']) {
    const x=await fixture({mode,manual:true});
    const log=[];
    x.c.log=s=>log.push(s);
    await x.advance(40);
    await x.advance(76);
    assert.equal(x.settings.world.saturated,true);
    const m={op:'input',seq:1,epoch:1,message:513,flags:1,data:0,width:800,height:450,x:2,y:3,acceptedQpcMs:111};
    assert.equal(x.pointer(m).ok,true);
    await x.advance(113);
    assert.equal(x.settings.metrics.marks.length,1);
    assert.equal(x.paint().ok,true);
    assert.equal(x.settings.metrics.marks.length,0);
    assert.deepEqual(log,[]);
  }
});

test('failed initial down retains a cancel target without requiring a prior hover',()=>{
  const calls=[];
  const p=pointerBridge(()=>({handle(k,v){calls.push([k,v.canceled]);if(k==='down')throw Error('after down')}}),()=>true);
  const send=(i,v)=>p.receive({session,id:session+'-'+i,epoch:1,seq:0,...v});
  assert.equal(send(1,{op:'cancel'}),true);
  assert.throws(()=>send(2,{op:'input',seq:1,message:513,flags:1,width:800,height:450,x:8,y:9}),/after down/);
  assert.equal(send(3,{op:'cancel',epoch:2}),true);
  assert.equal(send(4,{op:'cancel',epoch:2}),true);
  assert.deepEqual(calls.map(x=>x[0]),['down','up','leave']);
  assert.equal(calls[1][1],true);
});

test('fresh uses the completed step, retains the paint slot, and correlates only accepted input', async()=>{
  const f=devSettings({...root,rootPace:'fresh'});
  assert.equal(f.rootPace,'fresh');
  for(const bad of [{gpuRoot:false},{gpuWorld:false},{phaseProfile:true},{visual:true},{skipUnchanged:true}])
    assert.notEqual(devSettings({...root,rootPace:'fresh',...bad}).rootPace,'fresh');
  const x=await fixture({mode:'fresh',manual:true});
  const log=[];
  x.c.log=s=>log.push(s);
  const m={op:'input',seq:1,epoch:1,message:512,flags:0,data:0,width:800,height:450,x:2,y:3,acceptedQpcMs:111};
  assert.equal(x.pointer(m).ok,true);
  assert.equal(x.pointer(m).ok,false);
  await x.advance(40);
  assert.equal(x.frames.at(-1).content,1);
  assert.equal(log.length,1);
  assert.match(log[0],/seq=1 message=512 qpc=111 before=0 submitted=1 pts=40000/);
  x.stage(1); // a pending ordinary frame while both writer slots are occupied
  await x.advance(80);
  assert.equal(x.frames.length,2);
  assert.equal(x.events.filter(e=>e.startsWith('draw')).length,2);
  assert.equal(x.settings.world.skipped,1);
  assert.equal(x.paint().ok,true);
  assert.equal(x.frames.at(-1).content,2);
  assert.equal(x.paint().ok,false);
  assert.equal(x.errors.length,0);
});

test('retirement or layout drops pending diagnostics rather than crediting a stale click',()=>{
  const p=new PaceStats(0), logs=[];
  const m={op:'input',seq:4,message:513,acceptedQpcMs:103};
  for(const op of ['cancel','paint']){
    p.input(m,12,290);p.published(12,195,297,s=>logs.push(s));
    p.input({op},12,302);p.published(13,210,331,s=>logs.push(s));
  }
  assert.deepEqual(logs,[]);
});

test('only an explicitly selected unprofiled GPU root can use overlap',()=>{
  assert.equal(devSettings(root).rootPace,'overlap');
  for(const bad of [{gpuRoot:false},{gpuWorld:false},{gpuRoot:1},{gpuWorld:'true'},
    {phaseProfile:true},{visual:true},{skipUnchanged:true},{rootPace:'Overlap'},{rootPace:undefined}])
    assert.notEqual(devSettings({...root,...bad}).rootPace,'overlap');
  for(const old of ['prearm','deadline'])
    assert.notEqual(devSettings({...root,rootPace:old}).rootPace,'overlap');
});

// Execute the actual player adapter, clock, layout, pointer protocol and GPU
// admission path. Only the VM, WebGL device, video sink and host are stand-ins.
async function fixture({mode='overlap',manual=false,counts=[],stats=true}={}){
  let time=0,command=0,turn=0;
  const events=[],calls=[],frames=[],errors=[],messages=[],pending=[],edges=[];
  const clock=new FrameClock(),life=new AbortController();
  const settings=devSettings({...root,rootPace:mode});
  if(stats)settings.metrics=new PaceStats(0);
  const canvas={width:1024,height:576,content:null};
  class Frame {
    constructor(source,{timestamp}) {
      this.timestamp=timestamp;this.format='RGBA';this.displayWidth=source.width;this.displayHeight=source.height;
      this.content=source.content;
    }
    close(){}
  }
  class Track {
    writable={getWriter:()=>({closed:new Promise(()=>{}),abort:async()=>{},write(frame){
      events.push('submit'+frame.content);frames.push(frame);time++;
      return manual?new Promise(resolve=>pending.push(resolve)):Promise.resolve();
    }})};
    stop(){}
  }
  const fail=s=>errors.push(s);
  settings.world=await openGpuWorld(canvas,{registerTextureStream:async()=>{}},life.signal,fail,()=>{},
     {MediaStreamTrackGenerator:Track,VideoFrame:Frame},settings.metrics);
  const gl={MAX_VIEWPORT_DIMS:1,MAX_TEXTURE_SIZE:2,MAX_RENDERBUFFER_SIZE:3,lost:false,
    getParameter:n=>n===1?[8192,8192]:8192,
    get drawingBufferWidth(){return canvas.width},get drawingBufferHeight(){return canvas.height},
    isContextLost(){return this.lost},flush(){time++}};
  const view={gl,quality:'MEDIUM',resolution:1,samples:2,
    resize(w,h,s){this.resolution=s;canvas.width=Math.round(w*s);canvas.height=Math.round(h*s)},
    render(tree){events.push('draw'+tree.id);canvas.content=tree.id;time+=4}};
  const display=presentation(view,true);
  const player={changes:0,stage:{id:0},quality:'MEDIUM',background:0,
    advance(dt,previous){
      events.push('vm');calls.push([dt,previous]);
      const result=counts[turn++]??1;
      if(result) {this.changes++;this.stage={id:this.stage.id+result}}
      time+=7;return result;
    },
    pointer:{handle(kind){edges.push([kind,player.stage.id,frames.at(-1)?.content])}}
  };
  const c={settings,clock,player,view,display,performance:{now:()=>time},document:{hidden:false},
    loaded:true,closing:false,dead:false,repaint:false,lastVisual:-Infinity,drawn:-1,draws:0,steps:0,busy:0,
    animation:null,requestAnimationFrame(){return 1},gpuClock:null,marker:null,fx:null,profile:null,
    post:m=>messages.push(m),log(){},error:fail,fail};
  runInNewContext(functions,c);
  c.pointer=pointerBridge(()=>player.pointer,c.draw,h=>display.setHeight(h),(w,h,b)=>display.setRootLayout(w,h,b),mode==='fresh');
  assert.equal(c.draw(),true);clock.last=time;
  await Promise.resolve();
  function pointer(payload){
    c.receive({data:{type:'cf7-pointer',session,id:session+'-'+(++command),epoch:0,seq:0,...payload}});
    return messages.at(-1);
  }
  assert.ok(pointer({op:'cancel',epoch:1}).ok);
  return {c,calls,events,frames,errors,messages,pending,edges,view,clock,life,settings,player,pointer,
    paint:(width=1600,height=900,renderHeight=900)=>pointer({op:'paint',width,height,renderHeight}),
    advance:async(at,source='raf',force=false)=>{time=at;c.advance(source,force);await Promise.resolve()},
    stage(id){player.changes++;player.stage={id}}};
}

test('legacy still advances before rendering the same turn',async()=>{
  const x=await fixture({mode:'legacy'});
  await x.advance(40);await x.advance(80);
  assert.deepEqual(x.events,['draw0','submit0','vm','draw1','submit1','vm','draw2','submit2']);
  assert.deepEqual(x.calls,[[34,0],[40,13]]);assert.deepEqual(x.errors,[]);
});

test('overlap uses real elapsed time, emits each prior dirty state, and charges the whole previous turn',async()=>{
  const x=await fixture();
  await x.advance(40);await x.advance(80);await x.advance(120);
  assert.deepEqual(x.events,['draw0','submit0','vm','draw1','submit1','vm','draw2','submit2','vm']);
  assert.deepEqual(x.calls,[[34,0],[40,7],[40,13]]);
  assert.deepEqual(x.frames.map(f=>f.timestamp),[1,80000,120000]);
  assert.equal(x.player.stage.id,3);
  assert.equal(x.frames.at(-1).content,2); // The current logic is one update ahead.
  const r=x.settings.metrics.drain(150);
  assert.equal(r.steps,3);assert.equal(r.costs.advance.sum,21);assert.equal(r.costs.busy.sum,33);
  assert.deepEqual(x.errors,[]);
});

test('RAF, stale rescue, hidden timer and zero-step callback never duplicate an advance',async()=>{
  const x=await fixture({counts:[1,0,0,1,1]});
  await x.advance(40);await x.advance(65,'timer');await x.advance(100,'pulse');
  assert.equal(x.calls.length,1);
  x.c.document.hidden=true;await x.advance(110,'timer');await x.advance(113,'pulse',true);
  assert.equal(x.calls.length,2);assert.equal(x.frames.at(-1).content,1);
  await x.advance(160,'timer');assert.equal(x.frames.length,2);
  await x.advance(12160,'pulse',true);
  assert.deepEqual(x.calls.map(a=>a[0]),[34,70,50,12000]);
  assert.equal(x.frames.at(-1).content,1);
  assert.equal(x.player.stage.id,2);assert.deepEqual(x.errors,[]);
});

test('required paint shares the latest tree and confirms the exact PTS and DRS without advancing',async()=>{
  const x=await fixture({stats:false});
  await x.advance(40);
  const ack=x.paint(1600,900,720);
  assert.equal(ack.ok,true);
  assert.equal(ack.pts,x.frames.at(-1).timestamp);assert.equal(ack.pts,47000);
  assert.equal(ack.width,1280);assert.equal(ack.height,720);
  assert.equal(x.frames.at(-1).content,1);assert.equal(x.calls.length,1);
  await Promise.resolve();await x.advance(80);
  assert.equal(x.frames.length,2);assert.equal(x.calls.length,2);
  x.stage(99);await x.advance(120);
  assert.equal(x.frames.at(-1).content,99);assert.equal(x.player.stage.id,100);
  assert.equal(x.paint(0,900,720).ok,false);assert.deepEqual(x.errors,[]);
});

test('pressure leaves a real extra paint slot and a rejected receipt has no PTS',async()=>{
  const x=await fixture({manual:true});
  await x.advance(40);await x.advance(80);await x.advance(120);
  assert.equal(x.frames.length,2);assert.equal(x.settings.world.skipped,1);
  const ack=x.paint();assert.equal(ack.ok,true);assert.equal(ack.pts,x.frames.at(-1).timestamp);
  const failed=x.paint();assert.equal(failed.ok,false);assert.equal(failed.pts,undefined);
  assert.equal(x.frames.length,3);assert.equal(x.calls.length,3);
  for(const resume of x.pending.splice(0))resume();await Promise.resolve();
  await x.advance(160);await x.advance(200);
  assert.equal(x.frames.at(-1).content,4);assert.equal(x.calls.length,5);
  assert.deepEqual(x.errors,[]);
});

test('context loss blocks the next advance; shutdown cannot flush a stale tree',async()=>{
  const x=await fixture();
  await x.advance(40);x.view.gl.lost=true;await x.advance(80);
  assert.equal(x.errors.length,1);assert.equal(x.calls.length,1);
  x.c.closing=true;x.view.gl.lost=false;x.life.abort();
  await x.advance(160);assert.equal(x.frames.length,1);assert.equal(x.calls.length,1);
  assert.equal(x.paint().ok,false);
});

test('a click between callbacks observes the VM state ahead of the last submitted image',async()=>{
  const x=await fixture();await x.advance(40);
  const input={op:'input',message:513,flags:1,data:0,width:1024,height:576,x:90,y:80,epoch:2,seq:1};
  assert.ok(x.pointer(input).ok);assert.deepEqual(x.edges.at(-1),['down',1,0]);
  assert.ok(x.pointer({op:'cancel',epoch:3}).ok);
  assert.equal(x.pointer({...input,seq:2}).ok,false);
  assert.equal(x.edges.filter(e=>e[0]==='down').length,1);
  const ack=x.paint();assert.equal(ack.ok,true);assert.equal(x.frames.at(-1).content,1);
});

test('fresh keeps move then press in one ordered turn; never batches the release',async()=>{
  const x=await fixture({mode:'fresh'});
  const log=[];
  x.c.log=s=>log.push(s);
  const move={op:'input',epoch:1,seq:1,message:512,flags:0,data:0,width:800,height:450,x:15,y:42,
    acceptedQpcMs:300,gesture:0,geometry:3};
  const down={...move,epoch:2,seq:2,message:513,flags:1,gesture:1,acceptedQpcMs:301};
  const pair={op:'move-down',epoch:2,seq:2,move,down};
  assert.equal(x.pointer(pair).ok,true);
  assert.equal(x.pointer(pair).ok,false);
  assert.deepEqual(x.edges.map(e=>e[0]),['move','down']);
  await x.advance(40);
  assert.equal(x.frames.at(-1).content,1);
  assert.equal(log.length,2);
  assert.match(log[0],/seq=1 message=512 .*pts=40000/);
  assert.match(log[1],/seq=2 message=513 .*pts=40000/);
  assert.equal(x.pointer({...down,seq:3,message:514,flags:0,acceptedQpcMs:324}).ok,true);
  await x.advance(80);
  assert.equal(x.frames.at(-1).content,2);
  assert.equal(x.calls.length,2);
  assert.equal(x.settings.metrics.inputTurns,2);
  assert.equal(x.edges.at(-1)[0],'up');
  for (const mode of ['legacy','overlap']) {
    const other=await fixture({mode});
    assert.equal(other.pointer(pair).ok,false);
    assert.deepEqual(other.edges,[]);
  }
});

test('adaptive preserves overlap except at an accepted input and retires it after a real step',async()=>{
  const x=await fixture({mode:'fresh',counts:[1,0,1,1,1],stats:false});
  await x.advance(40);
  assert.equal(x.frames.at(-1).content,0);
  const m={op:'input',seq:1,epoch:1,message:513,flags:1,data:0,width:800,height:450,x:2,y:3};
  assert.equal(x.pointer(m).ok,true);
  await x.advance(50);
  assert.equal(x.frames.at(-1).content,1);
  assert.equal(x.clock.response,1);
  await x.advance(76);
  assert.equal(x.frames.at(-1).content,2);
  assert.equal(x.clock.response,null);
  await x.advance(111);
  assert.equal(x.frames.at(-1).content,2);
  assert.equal(x.pointer({...m,seq:2,message:514,flags:0}).ok,true);
  assert.equal(x.pointer({op:'cancel',epoch:2}).ok,true);
  await x.advance(145);
  assert.equal(x.frames.at(-1).content,3);
  assert.equal(x.calls.length,5);
});
