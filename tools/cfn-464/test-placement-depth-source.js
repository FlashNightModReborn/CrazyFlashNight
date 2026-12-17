'use strict';

// Production AS2 bodies in Node. RNG, display and hitTest are fixture ports;
// this does not compile or execute native Flash.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {fixture} = require('./source-fixture');
let assertions=0;
const cases=[],sources=new Map();
const equal=(actual,expected,label)=>{assert.equal(actual,expected,label);assertions++;};
const check=(value,label)=>{assert.ok(value,label);assertions++;};
function run(name,callback) {
    const f=fixture(),before=assertions;
    Object.assign(f.r,{Xmin:0,Xmax:3000,Ymin:400,Ymax:500});
    f.pose({x:1500,z:450});
    callback(f);
    for(const source of f.rt.sources)sources.set(source.path,source);
    cases.push({name,status:'PASS',assertions:assertions-before});
    console.log('PASS '+name);
}
function resolve(f,index,roll,depthRoll) {
    return f.c.SpawnPlacementResolver.resolveEdge({},index,f.world,f.manager.environment,roll,depthRoll);
}
run('safe offscreen placement preserves sampled depth and left:right preference',f=>{
    let left=0,right=0;
    for(const depth of [0.125,0.5,0.875])for(const roll of [0,1,2]) {
        const point=resolve(f,-1,roll,depth);
        equal(point.y,402+96*depth,'safe first sample must not be replaced by a farther Y edge');
        equal(point.candidates,8,'depth variability never expands the candidate budget');
        equal(point.x,roll===0?24:2976,'equal-quality sides preserve the existing 1:2 choice');
        if(point.x<1500)left++;else right++;
    }
    equal(right,left*2,'both-safe offscreen 1:2 distribution');
    equal(resolve(f,'left',2,NaN).y,450,'nonfinite depth sample falls back to midpoint');
    equal(resolve(f,'right',0,0.125).x,2976,'explicit right side outranks random side');
});
run('visible or blocked fallback can replace depth without additional randomness',f=>{
    f.r.Xmax=f.world.背景长=700;f.pose({x:350,z:450,width:1024});
    const visible=resolve(f,-1,0,0.5);
    check(visible.y===402||visible.y===498,'screen-visible fallback still uses distance ranking');
    equal(visible.candidates,8,'visible fallback remains bounded');
    f.r.Xmax=f.world.背景长=3000;f.pose({x:1500,z:450});
    f.r.collisionLayer={hitTest:(x,y)=>x<100&&y<450};
    const blocked=resolve(f,'left',0,0.125);
    equal(blocked.x,24,'a clear candidate on the authored side is retained');
    equal(blocked.y,498,'blocked sampled depth tries the finite legal alternative');
    equal(blocked.candidates,8,'blocked depth never retries RNG');
});
run('WaveSpawner draws depth once before reservation and preserves explicit bypass',f=>{
    let draws=0;
    f.sp.linearEngine.nextFloat=()=>{draws++;return 0.25;};
    f.start([f.wave([f.entry({SpawnIndex:'left',InstanceName:'sampled'})])]);f.step();
    equal(draws,1,'ordinary wave resolves once; spawnEnemy must use precomputed coordinates');
    equal(f.world.sampled._y,426,'production wave retains the sample');
    f.sp.spawnEnemy('enemy','event_sample',{},'left');
    equal(draws,2,'direct event path takes one depth sample');
    equal(f.world.event_sample._y,426,'direct path shares the same depth contract');
    f.sp.spawnEnemy('enemy','explicit',{},'left',900,430);
    equal(draws,2,'explicit coordinates never draw placement randomness');
    equal(f.world.explicit._y,430,'explicit position unchanged');
    f.sp.getLeft();f.sp.getRight();
    equal(draws,4,'legacy side wrappers each consume exactly one sample');
    equal(f.facts.failures,0,'placement sampling adds no stage failure');
});
const result={schema:'cfn-464.depth-source-regression.v1',evidenceKind:'production-as2-source-in-node',
    nativeCompiled:false,nativeExecuted:false,assertions,cases,sources:[...sources.values()]};
const outputIndex=process.argv.indexOf('--json-out');
if(outputIndex>=0){const out=path.resolve(process.argv[outputIndex+1]);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');}
console.log(JSON.stringify({assertions,cases:cases.length,nativeCompiled:false,nativeExecuted:false}));
