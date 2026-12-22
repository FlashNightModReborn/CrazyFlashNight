#!/usr/bin/env node
// Final CFN-521 production candidate contracts. Node source bodies, not native AVM1.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {fixture}=require('./fixture.cjs');
const {sha256,methodSources}=require('./source-adapter.cjs');
const {continuousPath,followEnd,pointOpen,rng}=require('./geometry.cjs');
const options={},args=process.argv.slice(2);
for(let i=0;i<args.length;i++){
  if(!['--repo','--baseline','--output'].includes(args[i])||i+1===args.length)
    throw new Error('Usage: node tools/enemy-motion/candidate.cjs [--repo dir] [--baseline sha] [--output json]');
  options[args[i].slice(2)]=args[++i];
}
const repo=path.resolve(options.repo||path.join(__dirname,'../..'));
const baseline=execFileSync('git',['rev-parse','--verify',(options.baseline||'bb9f497808c444c57f08a61e6edd1de32019e3b8')+'^{commit}'],{cwd:repo,encoding:'utf8'}).trim();
const paths={motion:'scripts/类定义/org/flashNight/arki/spatial/move/GroundTargetMotion.as',
  mover:'scripts/类定义/org/flashNight/arki/spatial/move/Mover.as',
  enemy:'scripts/逻辑/单位函数/单位函数_lsy_敌人模板迁移.as',
  asset:'flashswf/arts/things5/LIBRARY/Symbol 2300.xml'};
const sources={},old={};
for(const[key,rel]of Object.entries(paths)){
  old[key]=execFileSync('git',['show',baseline+':'+rel],{cwd:repo,encoding:'utf8',maxBuffer:8*1024*1024});
  sources[key]=key==='asset'?old[key]:fs.readFileSync(path.join(repo,rel),'utf8');
}
let assertions=0;const scenarios=[],failures=[];
function check(v,label){assertions++;assert.ok(v,label);}
function eq(a,b,label){assertions++;assert.deepEqual(a,b,label);}
function near(a,b,label){check(Math.abs(a-b)<1e-7,label+': '+a+' vs '+b);}
function run(name,fn){try{scenarios.push({name,status:'PASS',...(fn()||{})});}
  catch(e){failures.push({name,error:String(e.stack)});scenarios.push({name,status:'FAIL'});}}
function setup(config={}){const t=fixture(sources,config);const api=t.model.api;
  for(const name of ['beginEnemyAction','followEnemyAxes','endEnemyAction','isEnemyActionCurrent'])
    if(typeof api[name]!=='function')throw new Error('Production candidate API missing '+name);
  t.owner=api.beginEnemyAction(t.action);t.follow=(keep=160,owner=t.owner)=>api.followEnemyAxes(t.action,keep,owner);
  return t;}
function state(t){return {x:t.actor._x,z:t.actor.Z轴坐标,y:t.actor._y,startY:t.actor.起始Y,face:t.actor.方向};}

run('authored parent frames have no deferred consumer and cannot run twice',()=>{
  const p0=JSON.parse(fs.readFileSync(path.join(repo,'docs/reports/CFN-521/P0_MANIFEST.json'),'utf8'));
  const {scripts}=require('./native/overlay.cjs');
  const vm=require('node:vm');
  let seen=0;
  for(const spec of p0.assets)for(const row of scripts(fs.readFileSync(path.join(repo,spec.path),'utf8'))){
    if(!row.body.includes('followEnemyAxes('))continue;
    check(!row.body.includes('onClipEvent') && spec.frames0.includes(row.frame0),'direct authored frame');
    const b=setup({x:700,targetX:440,targetZ:550}),api=b.model.api;
    const f=new vm.Script('(function(){with(this){'+row.body+'\n}})').runInContext(b.model.context);
    const old=b.owner, start=state(b);
    b.action._currentframe=1;
    api.endEnemyAction(b.action,old);
    const fresh=api.beginEnemyAction(b.action);
    check(!api.followEnemyAxes(b.action,160,old,row.frame0+1),'old owner');
    f.call(b.action);eq(state(b),start,'wrong frame after reentry');
    b.action._currentframe=row.frame0+1;
    f.call(b.action);eq(b.actor._x,280,'current action moved');eq(b.actor.Z轴坐标,550,'z');
    const once=state(b);b.target._x=840;
    f.call(b.action);eq(state(b),once,'duplicate consumer rejected');
    check(api.isEnemyActionCurrent(b.action,fresh),'fresh action retained');
    seen++;
  }
  eq(seen,11,'all eleven');return {seen};
});

run('depth refusal, superseding flight, and death after accepted segment',()=>{
  let b=setup({depthReject:true,targetZ:550,height:20}),prior=state(b);
  check(!b.follow(),'depth refused');eq(state(b),prior,'no coordinate writes');eq(b.counters.aabb,0,'no collider changes');eq(b.owner.reason,'depth-rejected','reason');
  b=setup({targetZ:550,height:20,hitHook({counters}){if(counters.hitTest===8)b.actor.flyID=83;}});
  b.actor.flyID=82;prior=state(b);check(!b.follow(),'flight replaced');eq(state(b),prior,'flight unchanged');eq(b.actor.flyID,83,'new flight retained');
  b=setup();check(b.follow(),'valid first segment');b.target.hp=0;check(!b.follow(),'dead');eq(b.owner.reason,'invalid-target','fresh reason');eq(b.owner.targetUID,undefined,'cleared snapshot');
});

run('preserved facing, signed spacing and repeat-combo stability at 160±epsilon',()=>{
  let cases=0;
  for(const facing of [-1,1])for(const d of [-400,-160,-0.01,0,159.99,160,160.01,400]){
    const t=setup({x:800,z:500,targetX:800+facing*d,targetZ:510,facing});
    const expected=followEnd([800,500],[800+facing*d,510],facing,160);
    for(let segment=0;segment<4;segment++){
      check(t.follow(),'accepted segment '+segment);near(t.actor._x,expected[0],'signed endpoint');
      near(t.actor.Z轴坐标,expected[1],'ground endpoint');eq(t.actor.方向,facing===1?'右':'左','face preserved');
    }
    cases++;
  }
  return{cases,segments:cases*4};
});

run('map edges, corners, long requests and legal zero move',()=>{
  let cases=0;
  for(const x of [0,2000])for(const z of [0,1200]){
    const t=setup({x,z,targetX:x,targetZ:z,facing:x===0?1:-1});const before=state(t);t.clearCounters();
    check(!t.follow(),'offset outside map rejected');eq(state(t),before,'corner no partial commit');
    check(t.counters.aabb===0&&t.counters.depth===0,'corner no projection');cases++;
  }
  for(const config of [{x:500,z:600,targetX:159,targetZ:600},
    {x:1500,z:600,targetX:1841,targetZ:600,facing:-1},
    {x:500,z:100,targetX:660,targetZ:-1},{x:500,z:1100,targetX:660,targetZ:1201}]){
    const t=setup(config),before=state(t);check(!t.follow(),'one of four edges denied');eq(state(t),before,'edge atomic');cases++;
  }
  for(const delta of [768,768.000001,900,1e8]){
    const t=setup({x:500,z:300,targetX:500+160+delta,targetZ:300,bounds:[0,0,1e10,1200]});
    const before=state(t),accepted=t.follow();eq(accepted,delta<=768,'768 per-axis budget');
    if(!accepted)eq(state(t),before,'over-budget atomic');cases++;
  }
  const zero=setup({x:500,z:300,targetX:660,targetZ:300});zero.clearCounters();
  check(zero.follow(),'zero move accepted');eq(zero.counters.aabb,0,'no-op no AABB refresh');eq(zero.counters.depth,0,'no-op no depth');
  return{cases:cases+1};
});

run('invalid inputs and invalid origins reject without partial projection',()=>{
  let cases=0;
  for(const who of ['actor','target'])for(const field of ['_x','Z轴坐标','_y','hp'])for(const value of [NaN,Infinity,-Infinity,undefined]){
    const t=setup();t[who][field]=value;const before=state(t);t.clearCounters();
    check(!t.follow(),who+'.'+field+' rejected');eq(state(t),before,'no coordinate commit');
    eq(t.counters.aabb,0,'no AABB');eq(t.counters.depth,0,'no depth');cases++;
  }
  for(const keep of [NaN,Infinity,-Infinity,undefined,-1,1e308]){
    const t=setup(),before=state(t);check(!t.model.api.followEnemyAxes(t.action,keep,t.owner),'bad keep rejected');
    eq(state(t),before,'bad keep atomic');cases++;
  }
  for(const config of [{x:-1},{walls:[[590,490,610,510]]}]){
    const t=setup(config),before=state(t);check(!t.follow(),'invalid origin rejected');eq(state(t),before,'no forced recovery');
    eq(t.owner.reason,'invalid-origin','origin has independent reason');cases++;
  }
  return{cases};
});

run('state owner invalidation, same MC action epochs and old cleanup cannot clear new motion',()=>{
  const t=setup(),oldOwner=t.owner;
  const newOwner=t.model.api.beginEnemyAction(t.action);check(oldOwner!==newOwner,'new ordinary object epoch');
  check(!t.model.api.isEnemyActionCurrent(t.action,oldOwner),'old action no authority');
  check(t.model.api.isEnemyActionCurrent(t.action,newOwner),'new action live');
  const before=state(t);check(!t.follow(160,oldOwner),'late old callback rejected');eq(state(t),before,'no old move');
  t.actor.flyID=71;t.actor.__enemyHitMoveDriver=function(){};const driver=t.actor.__enemyHitMoveDriver;
  t.model.api.endEnemyAction(t.action,oldOwner);
  check(t.model.api.isEnemyActionCurrent(t.action,newOwner),'old cleanup preserved new owner');
  eq(t.actor.flyID,71,'flight owner retained');eq(t.actor.__enemyHitMoveDriver,driver,'hit driver retained');
  check(t.follow(160,newOwner),'new owner remains functional');
  t.model.api.endEnemyAction(t.action,newOwner);check(!t.follow(160,newOwner),'ended action cannot move');
});

run('actor/action/world replacements and state exit deny old owner',()=>{
  const variants=['actor-id','action-id','world-id','actor-registry','action-registry','world-new','state-exit','actor-dead'];
  for(const variant of variants){
    const t=setup();
    if(variant==='actor-id')t.actor.__dictUID++;
    if(variant==='action-id')t.action.__dictUID++;
    if(variant==='world-id')t.world.__dictUID++;
    if(variant==='actor-registry')t.world.actor={_name:'actor',__dictUID:999};
    if(variant==='action-registry')t.actor.man={_name:'man',_parent:t.actor,__dictUID:999};
    if(variant==='world-new')t.root.gameworld={__dictUID:999};
    if(variant==='state-exit')t.actor.状态='受击';
    if(variant==='actor-dead')t.actor.hp=0;
    const before=state(t);check(!t.follow(),variant+' denied');eq(state(t),before,variant+' no coordinate write');
  }
  return{variants};
});

run('target death, absence, same-name replacement and explicit name switch',()=>{
  for(const variant of ['dead','absent','same-name-id','same-name-new']){
    const t=setup();
    if(variant==='dead')t.target.hp=0;
    if(variant==='absent')delete t.world.target;
    if(variant==='same-name-id')t.target.__dictUID++;
    if(variant==='same-name-new')t.addUnit('target',900,500,{enemy:false});
    const before=state(t);check(!t.follow(),variant+' denied');eq(state(t),before,variant+' atomic');
  }
  const t=setup();check(t.follow(),'first selection');
  const other=t.addUnit('other',1100,550,{enemy:false});t.actor.攻击目标='other';
  check(t.follow(),'explicit different-name selection allowed');near(t.actor._x,other._x-160,'new chosen target');
  eq(t.owner.selectedUID,other.__dictUID,'new target independent identity');
  const between=setup();check(between.follow(),'before between-segment replacement');
  between.addUnit('target',1050,550,{enemy:false});const before=state(between);
  check(!between.follow(),'same-name replacement between segments denied');eq(state(between),before,'between-segment replacement atomic');
});

run('legal external movement between segments is preserved, floating and flying heights are not flattened',()=>{
  for(const flying of [false,true]){
    const t=setup({x:600,z:400,targetX:1000,targetZ:450,height:65});
    t.actor.飞行浮空=flying;const externalDriver=function(){};t.actor.__enemyHitMoveDriver=externalDriver;t.actor.flyID=82;
    check(t.follow(),'legal height translated');eq([t.actor.Z轴坐标,t.actor._y,t.actor.起始Y],[450,385,450],'height preserved');
    t.actor._x-=20;t.actor.Z轴坐标+=10;t.actor._y+=10;t.actor.起始Y+=10;
    check(t.follow(),'next segment starts from current external motion result');
    eq([t.actor.Z轴坐标,t.actor._y,t.actor.起始Y],[450,385,450],'external offset not flattened');
    eq(t.actor.flyID,82,'flight ownership unchanged');eq(t.actor.__enemyHitMoveDriver,externalDriver,'hit ownership unchanged');
    eq(t.actor.飞行浮空,flying,'flight flag unchanged');
  }
  const invalid=setup({height:65,targetZ:550});delete invalid.actor.起始Y;
  const before=state(invalid);check(!invalid.follow(),'missing startY rejected');eq(state(invalid),before,'missing startY atomic');
});

run('pause is non-consuming and resumes the same valid action',()=>{
  const t=setup(),before=state(t);t.root.暂停=true;check(!t.follow(),'pause denies movement');eq(state(t),before,'pause atomic');
  t.root.暂停=false;check(t.follow(),'resume valid owner');
});

run('fault injection after preflight begins rejects stale request and preserves external writes',()=>{
  const variants=['target-id','target-x','target-z','target-dead','selection','actor-x','actor-z','actor-y',
    'direction','state','air','flying','start-y','world-id','action-id','layer','collision-id','revision','pause','end-action','new-action'];
  for(const variant of variants){
    let t,fired=false;
    t=setup({height:20,targetX:1000,targetZ:600,hitHook(info){
      if(fired||info.counters.hitTest!==8)return;fired=true;
      if(variant==='target-id')t.target.__dictUID++;
      if(variant==='target-x')t.target._x++;
      if(variant==='target-z')t.target.Z轴坐标++;
      if(variant==='target-dead')t.target.hp=0;
      if(variant==='selection')t.actor.攻击目标='other';
      if(variant==='actor-x')t.actor._x++;
      if(variant==='actor-z')t.actor.Z轴坐标++;
      if(variant==='actor-y')t.actor._y++;
      if(variant==='direction')t.actor.方向='左';
      if(variant==='state')t.actor.状态='受击';
      if(variant==='air')t.actor.浮空=false;
      if(variant==='flying')t.actor.飞行浮空=true;
      if(variant==='start-y')t.actor.起始Y++;
      if(variant==='world-id')t.world.__dictUID++;
      if(variant==='action-id')t.action.__dictUID++;
      if(variant==='layer')t.root.collisionLayer={hitTest(){return false;}};
      if(variant==='collision-id')t.root.collisionLayer.__dictUID++;
      if(variant==='revision')t.collision.revision++;
      if(variant==='pause')t.root.暂停=true;
      if(variant==='end-action')t.model.api.endEnemyAction(t.action,t.owner);
      if(variant==='new-action')t.model.api.beginEnemyAction(t.action);
    }});const before=state(t);t.clearCounters();
    check(!t.follow(),variant+' stale denied');check(fired,variant+' injected');
    if(variant==='actor-x')before.x++;
    if(variant==='actor-z')before.z++;
    if(variant==='actor-y')before.y++;
    if(variant==='start-y')before.startY++;
    if(variant==='direction')before.face='左';
    eq(state(t),before,variant+' no competing commit');eq(t.counters.aabb,0,'no AABB');eq(t.counters.depth,0,'no depth');
  }
  return{variants};
});

run('observer call-site is disabled by default and enabled observation preserves movement outcome',()=>{
  const disabled=setup({targetX:1000,targetZ:600}),enabled=setup({targetX:1000,targetZ:600,enemyObserver:true});
  disabled.clearCounters();enabled.clearCounters();
  eq(enabled.follow(),disabled.follow(),'diagnostic call-site outcome parity');eq(state(enabled),state(disabled),'diagnostic coordinate parity');
  eq(disabled.counters.enemyObservations,0,'disabled observer has no calls');
  eq(enabled.counters.enemyObservations,2,'enabled before/after observations');
  eq(enabled.events.filter(x=>x[0]==='enemy-observer').map(x=>x.slice(1,4)),[['before',600,500],['after',840,600]],'first source transaction before/after');
  return{scope:'Tests the production call site with a passive sink, not native telemetry internals; early identity rejection observation is a separate native fixture responsibility.'};
});

run('same-frame recursive entry is refused without corrupting the outer request',()=>{
  let t,nested,once=false;t=setup({targetX:1000,targetZ:600,hitHook(info){
    if(once||info.counters.hitTest!==8)return;once=true;nested=t.follow();
  }});check(t.follow(),'outer request finishes');eq(nested,false,'nested denied');
  eq(t.owner.busy,false,'busy released');eq([t.actor._x,t.actor.Z轴坐标],[840,600],'single outer endpoint');
});

run('deliberate production-source mutants are detected by independent negative controls',()=>{
  function mutate(find,replacement){check(sources.motion.includes(find),'mutation anchor exists');
    return {...sources,motion:sources.motion.replace(find,replacement)};}
  const finalGuard='if (enemyRequest !== undefined && !isEnemyRequestCurrent(enemyRequest)) return false;';
  let t,once=false;
  t=fixture(mutate(finalGuard,'/* injected final guard removal */'),{targetX:1000,targetZ:600,hitHook(info){
    if(once||info.counters.hitTest!==8)return;once=true;t.target.__dictUID++;
  }});
  const owner=t.model.api.beginEnemyAction(t.action);
  check(t.model.api.followEnemyAxes(t.action,160,owner),'removing final guard exposes stale accepted commit');
  check(once,'late replacement was injected');
  const sameName='unit.攻击目标 === owner.selectedName && selectedUID !== owner.selectedUID';
  const n=fixture(mutate(sameName,'false'));const nOwner=n.model.api.beginEnemyAction(n.action);n.target.__dictUID++;
  check(n.model.api.followEnemyAxes(n.action,160,nOwner),'removing same-name UID gate exposes replacement');
  const wrongOrder='tryCommitAxes(unit, dx, dz, false, undefined, owner)';
  const z=fixture(mutate(wrongOrder,'tryCommitAxes(unit, dx, dz, true, undefined, owner)'),
    {x:600,z:400,targetX:1000,targetZ:500,walls:[[690,390,710,410]]});
  const zOwner=z.model.api.beginEnemyAction(z.action);
  check(!z.model.api.followEnemyAxes(z.action,160,zOwner),'wrong X-Z order rejects a legal Z-X route');
  check(continuousPath({start:[600,400],end:[840,500],xFirst:false,bounds:z.bounds,walls:z.walls}).ok,'independent Z-X oracle admits');
  const epochSources=mutate('if (previous != undefined) previous.active = false;','/* injected retirement removal */');
  epochSources.motion=epochSources.motion.replace('action.enemyMotionOwner !== owner','false');
  const e=fixture(epochSources),eOld=e.model.api.beginEnemyAction(e.action);e.model.api.beginEnemyAction(e.action);
  check(e.model.api.isEnemyActionCurrent(e.action,eOld),'removing epoch ownership exposes old callback');
  return{mutants:['final-request-guard','same-name-target-UID','axis-order','action-retirement-and-owner']};
});

function matrix(seed,count){const random=rng(seed);let accepted=0,refused=0,maxHitTest=0;
  for(let i=0;i<count;i++){
    const config={x:400+random()*1000,z:200+random()*650,facing:random()<0.5?-1:1,walls:[]};
    config.targetX=config.x+(random()-0.5)*1400;config.targetZ=config.z+(random()-0.5)*800;
    for(let j=0;j<4;j++){const x=random()*1900,z=random()*1100;config.walls.push([x,z,x+2.5+random()*90,z+2.5+random()*90]);}
    const t=setup(config),before=state(t),end=followEnd([config.x,config.z],[config.targetX,config.targetZ],config.facing,160);
    const expected=continuousPath({start:[config.x,config.z],end,xFirst:false,bounds:t.bounds,walls:t.walls}).ok
      &&pointOpen(config.targetX,config.targetZ,t.bounds,t.walls);
    t.clearCounters();const got=t.follow();eq(got,expected,'candidate oracle '+seed+':'+i);
    if(got){near(t.actor._x,end[0],'x');near(t.actor.Z轴坐标,end[1],'z');accepted++;}
    else{eq(state(t),before,'candidate atomic reject');refused++;}maxHitTest=Math.max(maxHitTest,t.counters.hitTest);
  }return{seed,cases:count,accepted,refused,maxHitTest};}
run('candidate independent continuous oracle training seed',()=>matrix(521202612,1024));
run('candidate independent continuous oracle held-out seed',()=>matrix(1751637,256));

run('old player followAxes source behavior remains equivalent over independent inputs',()=>{
  const random=rng(177516),examples=[];let cases=0;
  for(let i=0;i<256;i++){
    const config={x:500,z:400,targetX:250+random()*1200,targetZ:50+random()*900,facing:random()<0.5?-1:1};
    const a=fixture(old,config),b=fixture(sources,config);const ar=a.runExisting(),br=b.runExisting();
    eq(br,ar,'old/new player outcome');eq(state(b),state(a),'old/new player commit');
    eq(b.counters.hitTest,a.counters.hitTest,'old/new player hitTest count');cases++;
  }return{cases};
});

run('same-frame multi-unit work counts are bounded per request and linear in actual work',()=>{
  const rows=[];
  for(const count of [1,4,12,24,48])for(const kind of ['short','long','reject']){
    const t=setup({bounds:[0,0,4000,2000]});const pairs=[];
    for(let i=0;i<count;i++){
      const u=t.addUnit('enemy'+i,500,300);const target=t.addUnit('victim'+i,kind==='short'?680:kind==='long'?1428:1800,kind==='long'?1068:310,{enemy:false});
      u.攻击目标=target._name;
      const action={_name:'man',_parent:u,__dictUID:100000+i,_currentframe:1};u.man=action;
      const owner=t.model.api.beginEnemyAction(action);check(owner!=null,'owner created');pairs.push({u,action,owner});
    }
    t.clearCounters();let accepted=0;
    for(const p of pairs)if(t.model.api.followEnemyAxes(p.action,160,p.owner))accepted++;
    const cost={...t.counters,sourceMethodCalls:t.model.stats.calls,maxSourceCallDepth:t.model.stats.maxCallDepth};
    eq(accepted,kind==='reject'?0:count,'actual requested count');check(cost.hitTest<=count*770,'2*384 + source/target checks per request');
    rows.push({units:count,kind,requests:count,accepted,...cost,actionContextObjects:count,requestContextObjects:0});
  }
  return{rows,limits:'Context counts cover explicit returned action contexts only; engine/Dictionary/AABB allocations and native GC are NOT_RUN. No global same-frame quota is asserted.'};
});

const result={schema:'cfn-521-production-candidate/v1',baseline,status:failures.length?'FAIL':'PASS',assertions,scenarios,failures,
  inputs:Object.fromEntries(Object.entries(paths).map(([k,p])=>[k,{path:p,baselineSha256:sha256(old[k]),candidateSha256:sha256(sources[k])}])),
  methodHashes:methodSources(sources.motion).map(({name,sha256})=>({name,sha256})),
  tools:Object.fromEntries(['source-adapter.cjs','geometry.cjs','fixture.cjs','candidate.cjs'].map(n=>[n,sha256(fs.readFileSync(path.join(__dirname,n)))])),
  nativeExecuted:false,limitations:['AVM1 MovieClip rebinding, getters and callback order NOT_RUN',
    'Actual assets, rendered visibility/depth, attack/hit attribution and combat liveness NOT_RUN',
    'AVM1 instruction counts, latency, P50/P95/P99 and GC NOT_RUN',
    'Independent oracle uses synthetic continuous rectangles; sub-2px sampling misses remain in differential.cjs']};
if(options.output){const output=path.resolve(options.output);fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');}
console.log(JSON.stringify({status:result.status,assertions,scenarios:scenarios.length,failures:failures.map(x=>({name:x.name,error:x.error.split('\n')[0]})),output:options.output||null}));
if(failures.length)process.exitCode=1;
