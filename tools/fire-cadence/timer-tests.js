'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createTimerContext} = require('./timer-source');
let checks = 0;
const cases = [];
function check(ok, label) { checks++; if(!ok) throw new Error(label); }
function same(actual, expected, label) { checks++; assert.deepEqual(actual,expected,label); }
function test(name, body) { const before=checks; body(); cases.push({name,checks:checks-before,status:'passed'}); }
const env = createTimerContext();
const State = env.FireCadenceState;
const denominator = 1000000n;
const ceil = n => (n+denominator-1n)/denominator;

test('integer milliseconds 1..10000: independent cumulative BigInt deadline oracle',()=>{
  for(let interval=1;interval<=10000;interval++) {
    const state=new State(); let frame=0n,ideal=0n;
    const units=BigInt(interval)*30000n;
    for(let shot=0;shot<64;shot++) {
      check(state.prepare(interval,true),'valid integer interval rejected');
      ideal += units<denominator?denominator:units;
      const expected=ceil(ideal); frame+=BigInt(state.candidateFrames);
      check(frame===expected,'integer deadline differs from exact rational oracle');
      check(state.candidateRemainder>=0&&state.candidateRemainder<1000000,'unbounded residual');
      state.commit();
    }
  }
});
test('long chains: no cumulative frame quantization drift; bounded state above 2^53 cumulative units',()=>{
  for(const interval of [75,80,100,150,2000000]) {
    const state=new State(); const units=BigInt(interval)*30000n; let frame=0n;
    const count=interval===2000000?200000:100000;
    for(let shot=1;shot<=count;shot++) {
      check(state.prepare(interval,true),'long-chain prepare'); frame+=BigInt(state.candidateFrames); state.commit();
      const ideal=BigInt(shot)*units;
      check(frame===ceil(ideal),'long-chain cumulative deadline');
      check(frame*denominator>=ideal&&frame*denominator-ideal<denominator,'Never-Early / quantization error');
    }
  }
});
test('fractional milliseconds and plugin/skill products: represented deadline oracle',()=>{
  const intervals=[];
  for(let i=1;i<=1200;i++) for(const factor of [0.7,0.8,0.9,1.1,1.25,1.5])intervals.push(i*factor);
  for(const interval of intervals) {
    const state=new State();const units=BigInt(Math.ceil(interval*30000));let frame=0n;
    for(let shot=1;shot<=32;shot++) {
      check(state.prepare(interval,true),'fractional prepare'); frame+=BigInt(state.candidateFrames);
      check(frame===ceil(BigInt(shot)*(units<denominator?denominator:units)),'fractional represented deadline');
      state.commit();
    }
  }
});
test('exact frame boundaries and adjacent binary64 values; representation error is separate',()=>{
  function adjacent(value,up) {
    const buffer=new ArrayBuffer(8),view=new DataView(buffer);view.setFloat64(0,value);
    view.setBigUint64(0,view.getBigUint64(0)+(up?1n:-1n));return view.getFloat64(0);
  }
  for(const frames of [1,2,3,4,5,8,25,127,128,60000]) {
    const value=frames*1000/30;
    for(const input of [adjacent(value,false),value,adjacent(value,true)]) {
      const state=new State();const valid=state.prepare(input,true);
      const scaled=input*30000;
      same(valid,scaled<=60000000000,'upper-bound rejection must not wrap');
      if(valid) {
        same(state.candidateUnits,Math.ceil(scaled),'boundary conversion');
        const representationMs=state.candidateUnits/30000-input;
        check(representationMs>-5e-10&&representationMs<1/30000+5e-10,'explicit fixed-point representation error');
      }
    }
  }
});
test('dynamic intervals, successful commit only, saturation and stop do not bank debt',()=>{
  const state=new State();let ideal=0n,frame=0n;let seed=0x12345678;
  for(let i=0;i<100000;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const interval=34+(seed%20000)/8;
    const old=state.remainder;
    check(state.prepare(interval,true),'dynamic interval accepted');
    if(i%17===0) { state.discard();check(state.remainder===old,'failure advanced phase');continue; }
    ideal+=BigInt(Math.ceil(interval*30000));frame+=BigInt(state.candidateFrames);
    check(frame===ceil(ideal),'dynamic accumulated ideal mismatch');state.commit();
  }
  const saved=state.remainder;state.prepare(75,true);state.discard();state.commit();
  same(state.remainder,saved,'discarded candidate cannot commit');
  state.resetPhase();state.prepare(75,true);same(state.candidateFrames,3,'new chain has no old credit');state.commit();
  for(const input of [0.001,1,10,30]) {
    state.prepare(input,true);same(state.candidateFrames,1,'subframe saturation');state.commit();same(state.remainder,0,'subframe debt');
  }
  state.prepare(75,true);state.commit();state.prepare(75,false);same(state.candidateFrames,3,'manual no-phase interval');
});
test('invalid periods discard candidate without changing committed state',()=>{
  const state=new State();state.prepare(75,true);state.commit();
  for(const bad of [0,-1,NaN,Infinity,-Infinity,undefined,null,'75',2000000.001,1e100]) {
    state.prepare(80,true);same(state.prepare(bad,true),false,'invalid period');state.commit();same(state.remainder,750000,'bad input committed stale phase');
  }
});

test('old default Never-Early and repeat API preserved',()=>{
  const x=createTimerContext();const got=[];let frame=0;
  x.wheel.addTask(()=>got.push(frame),75,4);
  for(frame=1;frame<=15;frame++)x.wheel.tick();
  same(got,[3,6,9,12],'legacy API changed');
});
test('game-frame task uses exact absolute registration frame before/after tick, including slot wrap',()=>{
  for(const at of [0,1,126,127,128,129,511]) for(const delay of [1,2,3,126,127,128,129,255,256,60000]) {
    for(const before of [false,true]) {
      const x=createTimerContext();x.root.server.gameFrame=at;x.root.server.gameFrameAdvanced=true;
      if(!before)x.dispatch();const got=[];
      x.wheel.addGameFrameTask(()=>{got.push(x.root.server.gameFrame);return 0;},delay,[]);
      if(before)x.dispatch();
      for(let i=0;i<delay+1;i++)x.step();
      same(got,[at+delay],'absolute registration / segmented delay');same(x.wheel.getActiveTaskCount(),0,'one-shot retired');
    }
  }
});
test('pause, duplicate frame event and in-dispatch pause changes follow sampled gameFrame',()=>{
  const x=createTimerContext();const got=[];
  x.wheel.addGameFrameTask(()=>{got.push(x.root.server.gameFrame);return got.length<3?2:0;},2,[]);
  x.step();for(let i=0;i<100;i++)x.step(false);same(got,[],'paused callback executed');
  x.step();x.dispatch();same(got,[2],'duplicate frame double dispatch');
  x.root.暂停=true;x.step();x.step();same(got,[2,4],'mid-frame pause re-sampled instead of existing clock');
  x.step();x.step();same(got,[2,4,6],'resume catch-up or drift');
});
test('absolute frame mask across signed/unsigned Int32 boundaries remains exact',()=>{
  for(const at of [2147483646,2147483648,4294967294,4294967296,9007199254680000]) {
    const x=createTimerContext();x.root.server.gameFrame=at;const got=[];
    x.wheel.addGameFrameTask(()=>{got.push(x.root.server.gameFrame);return 0;},129,[]);
    for(let i=0;i<130;i++)x.step();same(got,[at+129],'large frame mask / segment');
  }
});
test('callback cancellation, retirement, scene deactivation and reset cannot revive tasks',()=>{
  const x=createTimerContext();let calls=0,id;
  id=x.wheel.addGameFrameTask(()=>{calls++;x.wheel.removeTask(id);return 1;},1,[]);
  for(let i=0;i<10;i++)x.step();same(calls,1,'self cancellation');
  x.wheel.addGameFrameTask(()=>{calls++;return 1;},127,[]);x.wheel.deactivateAll();
  for(let i=0;i<130;i++)x.step();same(calls,1,'deactivated callback');
  let replacement=0;
  x.wheel.addGameFrameTask(()=>{x.wheel.reset();x.wheel.addGameFrameTask(()=>{replacement++;return 0;},1,[]);return 1;},1,[]);
  for(let i=0;i<5;i++)x.step();same(replacement,1,'reset same ID replacement');same(x.wheel.getActiveTaskCount(),0,'reset old callback resurrected');
  // Reset while there are multiple callbacks in the same LIFO batch.
  x.wheel.addGameFrameTask(()=>{throw new Error('retired batch callback');},1,[]);
  x.wheel.addGameFrameTask(()=>{x.wheel.reset();return 0;},1,[]);x.step();
});
test('label retirement cannot cancel a later reused ID or erase a replacement label',()=>{
  const x=createTimerContext(),owner={};let fired=0;
  let old=x.wheel.addOrUpdateTask(owner,'recoil',()=>{},100,false,1,[]);
  x.wheel.removeTask(old);same(owner.taskLabel.recoil,undefined,'explicit removal clears only its label');
  old=x.wheel.addOrUpdateTask(owner,'recoil',()=>{},100,false,1,[]);
  x.wheel.deactivateAll();same(owner.taskLabel.recoil,undefined,'scene retirement clears current label');
  old=x.wheel.addOrUpdateTask(owner,'recoil',()=>{},100,false,1,[]);
  x.wheel.reset();same(owner.taskLabel.recoil,undefined,'reset cannot retain stale reused ID');
  const next=x.wheel.addGameFrameTask(()=>{fired++;return 0;},1,[]);
  x.wheel.addOrUpdateTask(owner,'recoil',()=>{},100,false,1,[]);x.step();
  same(fired,1,'old label canceled a new game task with reused ID');
  x.wheel.reset();let replacement;
  x.wheel.addOrUpdateTask(owner,'recoil',()=>{
    replacement=x.wheel.addOrUpdateTask(owner,'recoil',()=>{},100,false,1,[]);
  },100,false,1,[]);
  for(let i=0;i<3;i++)x.wheel.tick();
  same(owner.taskLabel.recoil,replacement,'old callback completion erased its newly registered replacement label');
  same(x.wheel.getActiveTaskCount(),1,'replacement label task was retired');
});
test('invalid callback delays retire and invalid registrations have no hidden task',()=>{
  for(const bad of [0,-1,1.5,NaN,Infinity,-Infinity,undefined,null,true,'2',60001,2147483648]) {
    const x=createTimerContext();same(x.wheel.addGameFrameTask(()=>0,bad,[]),null,'invalid registration');
    same(x.wheel.getActiveTaskCount(),0,'invalid registration created node');
    x.wheel.addGameFrameTask(()=>bad,1,[]);x.step();same(x.wheel.getActiveTaskCount(),0,'invalid callback delay leaked');
  }
  const x=createTimerContext();x.root.server.gameFrame=9007199254680992;
  same(x.wheel.addGameFrameTask(()=>0,1,[]),null,'absolute deadline safe range');
});
test('one task/node/trigger/argument array reused across 100000 successful callbacks',()=>{
  const x=createTimerContext();let calls=0;const args=[1];
  const id=x.wheel.addGameFrameTask(()=>{calls++;return 1;},1,args);
  const node=x.wheel.activeTasks[id],trigger=node.trigger;
  for(let i=0;i<100000;i++)x.step();
  same(calls,100000,'repeat count');same(x.wheel.getActiveTaskCount(),1,'node count');
  check(x.wheel.activeTasks[id]===node&&node.trigger===trigger&&node.args===args,'per-shot node/closure/args replacement');
  same(x.wheel.nextTaskId,id+1,'per-shot registration');x.wheel.removeTask(id);
});
test('plain identity token simulation rejects same-path replacement; native MovieClip proof remains required',()=>{
  const x=createTimerContext();let entity={identity:{}};const captured=entity.identity;let count=0;
  x.wheel.addGameFrameTask(()=>{if(entity.identity!==captured)return 0;count++;return 1;},2,[]);
  entity={identity:{}};x.step();x.step();same(count,0,'replacement token');same(x.wheel.getActiveTaskCount(),0,'replacement retirement');
});
test('AS2 BOM and absence of wall-clock/independent frame counter in new scheduling code',()=>{
  const base=path.resolve(__dirname,'../../scripts/类定义/org/flashNight');
  for(const relative of ['neur/ScheduleTimer/CooldownWheel.as','neur/ScheduleTimer/EnhancedCooldownWheel.as','arki/unit/Action/Shoot/FireCadenceState.as'])
    same(fs.readFileSync(path.join(base,relative)).subarray(0,3).toString('hex'),'efbbbf','AS2 BOM');
  const source=fs.readFileSync(path.join(base,'neur/ScheduleTimer/EnhancedCooldownWheel.as'),'utf8');
  check(!source.includes('getTimer('),'wall-clock introduced');
  check(!/lastGameFrame\s*(?:\+\+|\+=)/.test(source),'independent battle clock introduced');
});
const sequences={};
for(const interval of [40,75,80,100,150,250,4275]) {
  const state=new State();sequences[interval]=[];
  for(let i=0;i<16;i++){state.prepare(interval,true);sequences[interval].push(state.candidateFrames);state.commit();}
}
const report={suite:'fire-cadence-timer-source-backed',status:'passed',checks,cases,sequences,
  evidence:'Node executes extracted AS2 method bodies plus deterministic BigInt oracles. No Flash CS6 compilation or AVM1 execution claimed.'};
const out=process.argv.indexOf('--json');if(out>=0)fs.writeFileSync(process.argv[out+1],JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
