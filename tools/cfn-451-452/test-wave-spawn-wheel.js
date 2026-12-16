'use strict';
// Executes the actual WaveSpawnWheel method bodies. The narrow source executor
// erases AS2 types; Node is neither an AS2 compiler nor an AVM1/MovieClip emulator.
// The native companion is scripts/run-wave-spawn-wheel-tests.ps1. Production
// spawn/death/unload combination is covered by the sibling lifecycle suite.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createRuntime} = require('../cfn-396/as2-source-runtime');
const WHEEL = 'scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheel.as';
const SUITE = 'scripts/类定义/org/flashNight/arki/scene/WaveSpawnWheelLivenessTest.as';
const args = process.argv.slice(2);
function option(name) { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; }
const baselineRef = option('--baseline-ref');
const evidence = {schema:'cfn-451-452.wave-wheel-source.v1', evidenceKind:'production-source-in-node',
  nativeCompiled:false, nativeExecuted:false, baselineRef:baselineRef || null, cases:[]};
let passed = 0;
function check(name, run) { run(); passed++; evidence.cases.push({name, passed:true}); }

function fixture(sourceRef, accept) {
  const runtime = createRuntime(sourceRef ? {sourceRef} : {});
  const calls = [], failures = [];
  const world = runtime.plain({__stageIntroExecutionHeld:false});
  world.dispatcher = new runtime.context.EventDispatcher();
  runtime.context._root.gameworld = world;
  runtime.context._root.暂停 = false;
  let wheel;
  const spawner = {gameworld:world, isCurrentScene:()=>true,
    spawn(attribute, index, waveIndex, quantity, ordinal) {
      calls.push({id:attribute.id, index, waveIndex, quantity, ordinal, frame:wheel.fastFrame});
      return accept ? accept(attribute, wheel, runtime, calls.at(-1)) : true;
    },
    failSpawnConfiguration(reason, waveIndex, index) { failures.push({reason,waveIndex,index}); wheel.clear(); }
  };
  runtime.context.WaveSpawner = {instance:spawner};
  runtime.setPackage('org.flashNight.arki.scene.WaveSpawner', runtime.context.WaveSpawner);
  const Wheel = runtime.load(WHEEL);
  wheel = Wheel.getInstance();wheel.init();
  return {runtime, wheel, calls, failures, spawner};
}

if (baselineRef) {
  const old = fixture(baselineRef, a => a.id !== 'ally');
  old.wheel.addTask(3,100,0,{id:'enemy'},1,0);
  old.wheel.addTask(8,100,0,{id:'ally'},2,0);
  for(let frame=0;frame<60;frame++)old.wheel.minHeapTick();
  check('baseline production LIFO reproduces deterministic enemy starvation', () => {
    assert.equal(old.calls.length,300);
    assert.equal(old.calls.filter(r=>r.id==='enemy').length,0);
    assert.equal(old.wheel.minHeap[1].quantity,8);
    assert.equal(old.wheel.minHeap[1].spawnOrdinal,0);
  });
  evidence.baselineCounterexample = {frames:60, spawnAttempts:old.calls.length,
    enemyAdmissions:0, blockedQuantity:old.wheel.minHeap[1].quantity,
    blockedOrdinal:old.wheel.minHeap[1].spawnOrdinal,
    source:old.runtime.sources.find(s=>s.path===WHEEL)};

  const legacy = fixture(baselineRef), current = fixture();
  for(const f of [legacy,current]) {
    f.wheel.addTask(4,100,0,{id:'A'},1,0);f.wheel.addTask(3,100,0,{id:'B'},2,0);
    f.wheel.addTask(1,100,0,{id:'C'},3,0);
    f.wheel.minHeapTick();f.wheel.minHeapTick();
  }
  check('unblocked quick sequence matches baseline production bodies byte for byte at the port',()=>{
    const port = f=>f.calls.map(({frame,...rest})=>rest);
    assert.deepEqual(port(current),port(legacy));
  });
}

const native = fixture();
// Adapters supply only display primitives and subscription bookkeeping. The
// native fixture imports the real EventDispatcher when compiled in Flash.
native.runtime.context._root.getNextHighestDepth=()=>30040;
native.runtime.context._root.createEmptyMovieClip=(name,depth)=>{
  const clip=native.runtime.plain({_name:name,_depth:depth});
  clip.removeMovieClip=()=>{clip.removed=true;};return clip;
};
vm.runInContext(`Object.defineProperty(EventDispatcher.prototype,'_subCount',{get:function(){
  var n=0;for(var key in this.events)n+=this.events[key].length;return n;}});`,native.runtime.context);
native.runtime.load(SUITE);
check('all 58 native companion assertions execute against actual wheel source in Node',()=>{
  native.runtime.context.WaveSpawnWheelLivenessTest.runAllTests();
  assert(native.runtime.logs.includes('WaveSpawnWheelLivenessTest Tests Passed: 58'));
  assert(native.runtime.logs.includes('WaveSpawnWheelLivenessTest Tests Failed: 0'));
});
evidence.nativeCompanionSourceAssertions = 58;
evidence.sources = native.runtime.sources.filter(s=>s.path===WHEEL || s.path===SUITE);

check('five-hundred permanently full entries remain bounded for ten thousand effective frames',()=>{
  const f=fixture(undefined,()=>false), first=new Map(), latest=new Map();
  for(let i=0;i<500;i++)f.wheel.addTask(3,100,0,{id:'B'+i},i,0);
  let maxFrameAttempts=0;
  for(let frame=1;frame<=10000;frame++) {
    const before=f.calls.length;f.wheel.minHeapTick();
    maxFrameAttempts=Math.max(maxFrameAttempts,f.calls.length-before);
    for(const row of f.calls.slice(before)) {
      if(latest.has(row.id))assert(row.frame-latest.get(row.id)>=30);
      else first.set(row.id,row.frame);
      latest.set(row.id,row.frame);assert.equal(row.quantity,3);assert.equal(row.ordinal,0);
    }
  }
  assert.equal(first.size,500);assert.equal(f.wheel.retryCount,500);
  assert.equal(f.wheel.minHeap.length,0);assert.equal(f.wheel.longDelaySlot.length,0);
  assert.equal(f.wheel.slots.filter(Boolean).length,0);
  assert(maxFrameAttempts<=5);
  const seen=new Set();let cursor=f.wheel.retryHead;
  while(cursor){assert(!seen.has(cursor));seen.add(cursor);cursor=cursor.retryNext;}
  assert.equal(seen.size,500);
  evidence.fullCapacityPressure={effectiveFrames:10000,entries:500,totalAttempts:f.calls.length,
    maxFrameAttempts,remainingQuantityPerEntry:3,ordinalPerEntry:0,
    retryNodes:seen.size,ordinarySlotsUsed:0,longSlotsUsed:0};
});

check('all blocked tasks observe a finite FIFO retry bound even under new quick arrivals',()=>{
  const f=fixture(undefined,a=>!a.blocked), first=new Map(), retries=new Map(), queueAhead=new Map();
  for(let i=0;i<50;i++)f.wheel.addTask(1,100,0,{id:'B'+i,blocked:true},i,0);
  for(let frame=1;frame<=150;frame++) {
    if(frame>15)f.wheel.addTask(20,100,0,{id:'new'+frame},1000+frame,1);
    const before=f.calls.length;f.wheel.minHeapTick();
    for(const row of f.calls.slice(before))if(row.id.startsWith('B')){
      if(!first.has(row.id)) {first.set(row.id,row.frame);queueAhead.set(row.id,49);}
      else if(!retries.has(row.id))retries.set(row.id,row.frame);
    }
  }
  assert.equal(retries.size,50);
  for(const [id, at] of retries)assert(at<=first.get(id)+30+queueAhead.get(id));
});

check('retry interrupted by a new pause retains ready status instead of restarting backoff',()=>{
  let blocked=true, raisePause=false;
  const f=fixture(undefined,(a,w,r)=>{
    if(raisePause)r.context._root.暂停=true;
    return !blocked;
  });
  f.wheel.addTask(1,100,0,{id:'A'},1,0);f.wheel.minHeapTick();
  for(let i=0;i<29;i++)f.wheel.minHeapTick();
  raisePause=true;f.wheel.minHeapTick();
  assert.equal(f.calls.length,2);assert.equal(f.wheel.retryHead.retryAt,31);
  raisePause=false;blocked=false;f.runtime.context._root.暂停=false;f.wheel.minHeapTick();
  assert.equal(f.calls.length,3);assert.equal(f.wheel.retryCount,0);
});

check('slot and long-slot invalidation cannot reinsert stale wrappers after same-stack reinitialization',()=>{
  for(const mode of ['slot','long']) {
    const f=fixture(undefined,(a,w)=>{w.clear();w.init();w.addTask(1,100,0,{id:'fresh'},1,0);return false;});
    f.wheel.addTask(2,mode==='slot'?200:6000,0,{id:'old'},1,0);
    if(mode==='slot')for(let i=0;i<3;i++)f.wheel.slotTick();
    else for(let i=0;i<6;i++)f.wheel.longDelaySlotTick();
    assert.equal(f.calls.length,1);assert.equal(f.wheel.minHeap.length,1);
    assert.equal(f.wheel.minHeap[0].attribute.id,'fresh');
    assert.equal(f.wheel.longDelaySlot.length,0);assert.equal(f.wheel.slots.filter(Boolean).length,0);
  }
});

check('zero-interval task with an authored delay keeps its legacy one-slot repeat cadence',()=>{
  const f=fixture();f.wheel.addTask(3,0,500,{id:'delayedZero'},1,0);
  for(let i=0;i<6;i++)f.wheel.slotTick();
  assert.equal(f.calls.length,1);assert.equal(f.wheel.slots[6][0].interval,0);
  f.wheel.slotTick();f.wheel.slotTick();
  assert.equal(f.calls.length,3);assert.deepEqual(f.calls.map(r=>r.ordinal),[0,1,2]);
});

check('no live scene rejects all three scheduling substeps without advancing clocks',()=>{
  const f=fixture();f.wheel.addTask(1,100,0,{id:'A'},1,0);f.spawner.isCurrentScene=()=>false;
  f.wheel.minHeapTick();assert.equal(f.wheel.slotTick(),false);assert.equal(f.wheel.longDelaySlotTick(),false);
  assert.equal(f.calls.length,0);assert.equal(f.wheel.fastFrame,0);assert.equal(f.wheel.currentPointer,0);
});

evidence.nodeCasesPassed=passed;evidence.nodeCasesFailed=0;
const destination=option('--json-out');
if(destination){fs.mkdirSync(path.dirname(path.resolve(destination)),{recursive:true});fs.writeFileSync(destination,JSON.stringify(evidence,null,2)+'\n');}
console.log(`WaveSpawnWheel production-source checks: ${passed} passed, 0 failed; native companion 58 source assertions passed.`);
console.log('Native AS2 compilation/AVM1 execution: NOT RUN. Use scripts/run-wave-spawn-wheel-tests.ps1 on the native toolchain.');
if(evidence.baselineCounterexample)console.log(`Baseline counterexample: 60 frames, 300 blocked attempts, 0 enemy admissions (${baselineRef}).`);
