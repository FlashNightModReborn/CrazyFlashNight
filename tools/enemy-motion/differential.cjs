#!/usr/bin/env node
// CFN-521: repeatable source-body differential, NOT CS6/FP20 evidence.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {fixture}=require('./fixture.cjs');
const {sha256,eraseTypes,loadEventBody}=require('./source-adapter.cjs');
const {buildLocalMinimumBody}=require('./local-minimum.cjs');
const {continuousPath,followEnd,pointOpen,rng}=require('./geometry.cjs');
const args=process.argv.slice(2),opts={};
for(let i=0;i<args.length;i++) {
  if(!['--repo','--baseline','--output','--replay'].includes(args[i]) || i+1>=args.length)
    throw new Error('Usage: node tools/enemy-motion/differential.cjs [--repo dir] [--baseline sha] [--output json] [--replay json]');
  opts[args[i].slice(2)]=args[++i];
}
const repo=path.resolve(opts.repo||path.join(__dirname,'../..'));
const baseline=execFileSync('git',['rev-parse','--verify',(opts.baseline||'bb9f497808c444c57f08a61e6edd1de32019e3b8')+'^{commit}'],{cwd:repo,encoding:'utf8'}).trim();
const paths={motion:'scripts/类定义/org/flashNight/arki/spatial/move/GroundTargetMotion.as',
  mover:'scripts/类定义/org/flashNight/arki/spatial/move/Mover.as',
  enemy:'scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as',
  asset:'flashswf/arts/things5/LIBRARY/Symbol 2300.xml'};
const oldSources={},newSources={};
for(const [name,rel]of Object.entries(paths)) {
  oldSources[name]=execFileSync('git',['show',baseline+':'+rel],{cwd:repo,encoding:'utf8',maxBuffer:8*1024*1024});
  newSources[name]=name==='asset'?oldSources[name]:fs.readFileSync(path.join(repo,rel),'utf8');
}
let checks=0;const scenarios=[],findings=[],failures=[],replayCases=[];
function check(condition,label){checks++;assert.ok(condition,label);}
function equal(actual,expected,label){checks++;assert.deepEqual(actual,expected,label);}
function near(actual,expected,label){check(Math.abs(actual-expected)<1e-7,label+': '+actual+' expected '+expected);}
function scenario(name,fn){try{const detail=fn();scenarios.push({name,status:'PASS',...(detail||{})});}
  catch(error){failures.push({name,error:String(error.stack)});scenarios.push({name,status:'FAIL'});}}
function geometricState(t){return {x:t.actor._x,z:t.actor.Z轴坐标,y:t.actor._y,startY:t.actor.起始Y,face:t.actor.方向};}

// A1 is an executable LOCAL counterfactual, not a second movement implementation.
// The same generated AS2 body can be installed into an isolated native XFL copy.
// Only finite/live/map-domain/budget preconditions are added. The attempted
// writes still execute the signed frozen load body, enemy wrapper and Mover.
// true means the old write path was invoked, NOT that a transaction committed.
function runLocalMinimum(t){
  const body=eraseTypes(buildLocalMinimumBody(t.legacy.body));
  const fn=new vm.Script('(function(){with(this){'+body+'\nreturn cfnA1Admitted;}})',
    {filename:'A1.local-minimum.generated-AS2.js'}).runInContext(t.model.context);
  return fn.call(t.instance);
}

scenario('four legacy back-facing load events reproduce geometric divergence',()=>{
  const t=fixture(oldSources,{x:700,targetX:440,z:500,targetZ:500,bounds:[-3000,0,3000,1200]});
  const points=[t.actor._x];
  for(let i=0;i<4;i++){t.runLegacy();points.push(t.actor._x);}
  equal(points,[700,800,1000,1400,2200],'actual load event + enemy wrapper + Mover body trajectory');
  findings.push({id:'F01',classification:'STATIC_SOURCE_COUNTEREXAMPLE',points,
    condition:'target stays behind; facing stays right; destinations pass endpoint collision; actual game reachability NOT_RUN'});
  return {points};
});

scenario('A0 formula-only and A1 local guards preserve front near retreat without exponential escape',()=>{
  const cases=[];
  for(const facing of [-1,1])for(const distance of [-400,-160,-0.01,0,159.99,160,160.01,400]){
    const config={x:800,targetX:800+facing*distance,z:500,targetZ:510,facing};
    const t=fixture(oldSources,config);
    t.runFormulaOnly();const expected=followEnd([800,500],[800+facing*distance,510],facing,160);
    near(t.actor._x,expected[0],'formula solved target distance');
    near(t.actor.Z轴坐标,expected[1],'legacy Z');equal(t.actor.方向,facing===1?'右':'左','no turn');
    const a1=fixture(oldSources,config);check(runLocalMinimum(a1),'A1 admits legal request');
    equal(geometricState(a1),geometricState(t),'A1 keeps signed formula gameplay on same input');
    cases.push({facing,distance,end:expected});
  }
  return {cases};
});

scenario('formula-only is insufficient: finite wall ring outside is empty',()=>{
  const options={x:900,targetX:2000,z:400,targetZ:500,bounds:[0,0,1000,800],walls:[[1000,-300,1300,1100]]};
  const a=fixture(oldSources,options);a.runFormulaOnly();
  check(a.actor._x===1840&&!pointOpen(a.actor._x,a.actor.Z轴坐标,a.bounds,a.walls),'A escapes legal domain into blank');
  const a1=fixture(oldSources,options),beforeA1=geometricState(a1);a1.clearCounters();
  check(!runLocalMinimum(a1),'A1 domain guard fixes this outside-target counterexample');
  equal(geometricState(a1),beforeA1,'A1 refuses before legacy writes');
  equal(a1.counters.mcWrites,0,'A1 outside guard has zero MC writes');
  const b=fixture(oldSources,options),before=geometricState(b);
  check(!b.runExisting(),'B refuses outside target');equal(geometricState(b),before,'B atomic');
  const c=fixture(oldSources,options),beforeC=geometricState(c);
  check(!c.runZXPrototype(),'C refuses outside target');equal(geometricState(c),beforeC,'C atomic');
  findings.push({id:'F02',classification:'INDEPENDENT_COUNTEREXAMPLE',legacyEnd:[a.actor._x,a.actor.Z轴坐标],
    condition:'finite map wall and outside blank; wall width alone is not a universal crossing threshold'});
});

scenario('legacy Z write partially commits before blocked X, transactional alternatives reject whole move',()=>{
  const options={x:600,targetX:1000,z:400,targetZ:500,walls:[[830,490,850,510]]};
  const a=fixture(oldSources,options);a.runFormulaOnly();
  equal([a.actor._x,a.actor.Z轴坐标],[600,500],'A leaves new Z even when X blocked');
  const a1=fixture(oldSources,options);check(runLocalMinimum(a1),'A1 endpoint-domain guards pass');
  equal([a1.actor._x,a1.actor.Z轴坐标],[600,500],'A1 still partially commits Z when legacy X refuses');
  const c=fixture(oldSources,options),before=geometricState(c);c.clearCounters();
  check(!c.runZXPrototype(),'C second axis rejected');equal(geometricState(c),before,'C state unchanged');
  check(c.counters.aabb===0&&c.counters.depth===0,'C no projection write');
  findings.push({id:'F03',classification:'STATIC_SOURCE_COUNTEREXAMPLE',before:[600,400],partial:[600,500]});
});

scenario('A1 finite live domain and budget guards reject before invoking legacy writes',()=>{
  const variants=[
    ['missing-target',t=>{delete t.world.target;}],['dead-target',t=>{t.target.hp=0;}],
    ['dead-actor',t=>{t.actor.hp=0;}],['non-finite-target',t=>{t.target._x=Infinity;}],
    ['non-finite-actor',t=>{t.actor.Z轴坐标=NaN;}],['huge-target',t=>{t.target._x=1e308;}],
    ['outside-start',t=>{t.actor._x=-1;}],['outside-target',t=>{t.target._x=2001;}],
    ['outside-endpoint',t=>{t.target._x=100;}],['x-budget',t=>{t.target._x=1528.001;}],
    ['z-budget',t=>{t.actor.Z轴坐标=100;t.actor._y=100;t.target.Z轴坐标=868.001;t.target._y=868.001;}],
    ['non-finite-domain',t=>{t.root.Xmax=Infinity;}]
  ];
  for(const [name,mutate]of variants){
    const t=fixture(oldSources);mutate(t);const before=geometricState(t);t.clearCounters();
    check(!runLocalMinimum(t),name+' rejected');equal(geometricState(t),before,name+' no partial commit');
    equal(t.counters.mcWrites,0,name+' zero MC writes');equal(t.counters.hitTest,0,name+' no old path invoked');
  }
  return{variants:variants.map(([name])=>name),contract:'Preconditions only; no path, collision-revision, independent epoch or shared atomic commit added.'};
});

scenario('A1 admits an interior-wall tunnel even with legal live start target and endpoint',()=>{
  const config={x:600,z:400,targetX:1000,targetZ:500,walls:[[690,490,710,510]]};
  const a1=fixture(oldSources,config),start=[600,400],end=[840,500];
  for(const p of [start,[1000,500],end])check(pointOpen(p[0],p[1],a1.bounds,a1.walls),'all three points are legal and collision-free');
  const oracle=continuousPath({start,end,xFirst:false,bounds:a1.bounds,walls:a1.walls});
  check(!oracle.ok,'independent continuous Z-X oracle intersects interior wall');
  a1.clearCounters();check(runLocalMinimum(a1),'A1 minimal guards admit old path');
  equal([a1.actor._x,a1.actor.Z轴坐标],end,'A1 crossed wall using old endpoint-only X move');
  const c=fixture(oldSources,config),before=geometricState(c);
  check(!c.runZXPrototype(),'shared same-order preflight rejects crossing');equal(geometricState(c),before,'shared rejection atomic');
  findings.push({id:'F07',classification:'LOCAL_MINIMUM_COUNTEREXAMPLE',input:config,
    a1Attempted:true,a1End:end,oracleAccepted:false,hitTests:a1.counters.hitTest,
    scope:'A1 adds finite/live/map-domain/768-axis guards and signed formula only. This disproves this small patch, not every possible complete local repair.'});
  return{input:config,a1End:end,oracle};
});

scenario('X-Z and Z-X differ with identical endpoints; both obstacle orientations',()=>{
  const examples=[];
  for(const walls of [[[690,390,710,410]],[[590,440,610,460]]]){
    const options={x:600,targetX:1000,z:400,targetZ:500,walls};
    const b=fixture(oldSources,options),c=fixture(oldSources,options);
    const br=b.runExisting(),cr=c.runZXPrototype();check(br!==cr,'route order changes admission');
    const end=[840,500];
    equal(br,continuousPath({start:[600,400],end,xFirst:true,bounds:b.bounds,walls}).ok,'B agrees X-Z oracle');
    equal(cr,continuousPath({start:[600,400],end,xFirst:false,bounds:c.bounds,walls}).ok,'C agrees Z-X oracle');
    examples.push({walls,xz:br,zx:cr});
  }
  findings.push({id:'F04',classification:'ORACLE_DIFFERENTIAL',examples});return{examples};
});

scenario('sampled preflight limitations: sub-two-pixel walls across independent phase sweep',()=>{
  const rows=[];let witnessedMiss=false;
  for(const width of [0.05,0.1,0.5,1,1.9,2,2.5]){
    let misses=0,total=0;
    for(let phase=0;phase<2;phase+=0.125){
      const walls=[[650+phase,450,650+phase+width,550]];
      const t=fixture(oldSources,{x:600,targetX:1000,z:500,targetZ:500,walls});
      const truth=continuousPath({start:[600,500],end:[840,500],xFirst:false,bounds:t.bounds,walls});
      check(!truth.ok,'continuous oracle intersects wall');const got=t.runZXPrototype();
      if(got)misses++;total++;
    }
    if(width>=2)equal(misses,0,'width>=2 blocks this axis family');
    if(misses)witnessedMiss=true;rows.push({width,total,misses});
  }
  check(witnessedMiss,'negative control exposes fixed-sample misses');
  findings.push({id:'F05',classification:'KNOWN_APPROXIMATION_LIMIT',rows,
    condition:'axis registration-point paths; any thickness guarantee is conditional on wall cross-section and sample phase'});
  return{rows};
});

scenario('height preserved by shared commit, compared to legacy flattening',()=>{
  const options={x:600,targetX:1000,z:400,targetZ:450,height:65};
  const a=fixture(oldSources,options);a.runLegacy();equal(a.actor._y,450,'legacy display flattens');
  const c=fixture(oldSources,options);check(c.runZXPrototype(),'C accepts legal height');
  equal([c.actor.Z轴坐标,c.actor._y,c.actor.起始Y],[450,385,450],'height and startY translate together');
  const d=fixture(oldSources,options);d.actor.起始Y=undefined;const before=geometricState(d);
  check(!d.runZXPrototype(),'unknown airborne source rejected');equal(geometricState(d),before,'unknown source unchanged');
});

scenario('non-finite target and actor fields refuse without partial commit',()=>{
  let variants=0;
  for(const field of ['_x','Z轴坐标','_y','hp'])for(const who of ['actor','target'])
    for(const value of [NaN,Infinity,-Infinity,undefined,1e308]){
      const t=fixture(oldSources);t[who][field]=value;const before=geometricState(t);t.clearCounters();
      const result=t.runZXPrototype();
      // Huge finite positive hp/_y remains a legal numeric field unless a derived coordinate overflows.
      if(value===1e308&&(field==='hp'||field==='_y'))continue;
      check(!result,who+'.'+field+' refused');equal(geometricState(t),before,'invalid input no partial writes');
      check(t.counters.aabb===0&&t.counters.depth===0,'invalid input no projection');variants++;
    }
  return{variants};
});

scenario('collision revision and layer identity changes during preflight reject',()=>{
  for(const mode of ['revision','layer']){
    let fired=false;const t=fixture(oldSources,{targetX:1000,targetZ:600,hitHook(info){
      if(!fired&&info.counters.hitTest===8){fired=true;if(mode==='revision')info.collision.revision++;
        else info.root.collisionLayer={hitTest(){return false;}};}
    }});const before=geometricState(t);
    check(!t.runZXPrototype(),mode+' refuses');check(fired,'fault injected');equal(geometricState(t),before,'atomic after drift');
  }
});

scenario('existing numeric identities reject distinct replacements; same-action recurrence remains independent risk',()=>{
  const results=[];
  for(const kind of ['target','actor','action','world']){
    const t=fixture(oldSources);const owner=t.model.api.beginContext(t.action);
    t.model.api.captureTarget(t.action,t.target,owner);
    if(kind==='target')t.target.__dictUID++;
    if(kind==='actor')t.actor.__dictUID++;
    if(kind==='action')t.action.__dictUID++;
    if(kind==='world')t.world.__dictUID++;
    const before=geometricState(t);check(!t.model.api.followAxes(t.action,160,undefined,undefined,undefined,owner),kind+' invalidated');
    equal(geometricState(t),before,kind+' unchanged');results.push(kind);
  }
  const t=fixture(oldSources);const first=t.model.api.beginContext(t.action),again=t.model.api.beginContext(t.action);
  equal(first,again,'same MovieClip action UID is not a new invocation token');
  check(t.model.api.isActionCurrent(t.action,first),'old owner still accepted after begin on same object');
  findings.push({id:'F06',classification:'IDENTITY_MODEL_COUNTEREXAMPLE',first,again,
    condition:'ordinary object model; actual same-MovieClip action reentry reachability needs asset/native proof'});
  return{distinctReplacementTypes:results};
});

function generatedCases(seed,count){
  const random=rng(seed),cases=[];
  for(let i=0;i<count;i++){
    const x=400+random()*1000,z=200+random()*650,facing=random()<0.5?-1:1;
    const targetX=x+(random()-0.5)*1400,targetZ=z+(random()-0.5)*800;
    const walls=[];
    for(let j=0;j<4;j++){
      const wx=random()*1900,wz=random()*1100;
      walls.push([wx,wz,wx+2.5+random()*90,wz+2.5+random()*90]);
    }
    cases.push({id:seed+':'+i,x,z,targetX,targetZ,facing,walls,bounds:[0,0,2000,1200]});
  }
  return cases;
}
function runGeometry(cases,label){
  let routeDifferences=0,accepted=0,refused=0,maxHits=0;
  const counterexamples=[];
  for(const config of cases){
    for(const xFirst of [false,true]){
      const t=fixture(oldSources,config),start=[config.x,config.z],end=followEnd(start,[config.targetX,config.targetZ],config.facing,160);
      const oracle=continuousPath({start,end,xFirst,bounds:t.bounds,walls:config.walls});
      const targetLegal=pointOpen(config.targetX,config.targetZ,t.bounds,config.walls);
      const expected=oracle.ok&&targetLegal;
      const before=geometricState(t);t.clearCounters();
      const got=xFirst?t.runExisting():t.runZXPrototype();
      try{equal(got,expected,label+' '+config.id+' '+(xFirst?'XZ':'ZX'));
        if(got){near(t.actor._x,end[0],'commit x');near(t.actor.Z轴坐标,end[1],'commit z');accepted++;}
        else{equal(geometricState(t),before,'reject atomic');refused++;}
      }catch(error){const failed={...config,xFirst,got,expected,oracle};counterexamples.push(failed);replayCases.push(failed);throw error;}
      maxHits=Math.max(maxHits,t.counters.hitTest);
    }
    const end=followEnd([config.x,config.z],[config.targetX,config.targetZ],config.facing,160);
    const a=continuousPath({start:[config.x,config.z],end,xFirst:false,bounds:config.bounds,walls:config.walls});
    const b=continuousPath({start:[config.x,config.z],end,xFirst:true,bounds:config.bounds,walls:config.walls});
    if(a.ok!==b.ok)routeDifferences++;
  }
  return{seed:label,cases:cases.length,executions:cases.length*2,accepted,refused,routeDifferences,maxHits,counterexamples};
}
scenario('seeded continuous oracle training matrix',()=>runGeometry(generatedCases(521202612,1024),'training'));
scenario('independent held-out seed matrix',()=>runGeometry(generatedCases(1751637,256),'holdout'));

scenario('per-request source operation counts compare A0 A1 B C at equal work',()=>{
  const rows=[];
  for(const config of [{x:600,z:400,targetX:1000,targetZ:500},{x:600,z:400,targetX:500,targetZ:410},
    {x:600,z:400,targetX:1528,targetZ:1168},{x:600,z:400,targetX:1700,targetZ:500},
    {x:600,z:400,targetX:1000,targetZ:500,walls:[[830,490,850,510]]},
    {x:600,z:400,targetX:1000,targetZ:500,walls:[[690,490,710,510]]}]){
    const outputs={};
    for(const [name,fn]of [['legacy','runLegacy'],['A0_formula','runFormulaOnly'],['A1_local_minimum',null],['B_existing_XZ','runExisting'],['C_shared_ZX','runZXPrototype']]){
      const t=fixture(oldSources,config);t.clearCounters();const result=fn===null?runLocalMinimum(t):t[fn]();
      outputs[name]={accepted:fn===null?(result?'preconditions-pass-legacy-attempted':'precondition-refusal'):
        result===undefined?'legacy-no-result':result,end:geometricState(t),...t.counters,
        sourceMethodCalls:t.model.stats.calls+t.mover.stats.calls,
        groundTargetMotionCalls:t.model.stats.calls,moverCalls:t.mover.stats.calls,
        maxSourceCallDepth:Math.max(t.model.stats.maxCallDepth,t.mover.stats.maxCallDepth)};
    }
    rows.push({input:config,outputs});
  }
  return{rows,interpretation:'MC reads/writes and hitTest/AABB/depth calls are modeled. Method counters cover extracted GroundTargetMotion and Mover methods; depth is within each instrumented class and excludes timeline/wrapper/generated A1 body calls. A1 true means legacy path attempted, not atomic success. No AVM1 instructions/milliseconds, allocation/GC or native tail-latency claim.'};
});

if(opts.replay){const cases=JSON.parse(fs.readFileSync(path.resolve(opts.replay),'utf8'));
  scenario('replayed failure input',()=>runGeometry(Array.isArray(cases)?cases:[cases],'replay'));}

const receipt={schema:'cfn-521-source-differential/v1',baseline,engine:'Node production source bodies + independent continuous rectangle oracle',
  status:failures.length?'FAIL':'PASS',checks,scenarios,findings,failures,replayCases,
  inputs:Object.fromEntries(Object.keys(paths).map(k=>[k,{path:paths[k],baselineSha256:sha256(oldSources[k]),candidateSha256:sha256(newSources[k])}])),
  tools:Object.fromEntries(['source-adapter.cjs','geometry.cjs','fixture.cjs','local-minimum.cjs','differential.cjs'].map(n=>[n,sha256(fs.readFileSync(path.join(__dirname,n)))])),
  counterfactualBodies:{A1:sha256(buildLocalMinimumBody(loadEventBody(oldSources.asset).body))},
  limitations:['NOT_RUN: CS6 compiler','NOT_RUN: FP20 native MovieClip identity rebinding and property semantics',
    'NOT_RUN: production timeline reachability and actual combat journey','NOT_RUN: AVM1 latency/GC/whole-frame performance',
    'Point collision uses closed synthetic rectangles; thin-wall counterexamples remain explicit',
    'A0 formula-only, A1 finite/live/map-domain/768-axis local guard, and shared-ZX prototype C are explicit counterfactuals; final production candidate is tested separately',
    'A1 does not include continuous-path/atomic-commit/height/epoch/revision repair. Its failure does not prove a complete local implementation impossible or slower.']};
if(opts.output){const dest=path.resolve(opts.output);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,JSON.stringify(receipt,null,2)+'\n');}
console.log(JSON.stringify({status:receipt.status,checks,scenarios:scenarios.length,failures:failures.map(f=>({name:f.name,error:f.error.split('\n')[0]})),findings:findings.length,output:opts.output||null}));
if(failures.length)process.exitCode=1;
