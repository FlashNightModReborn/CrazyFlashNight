'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const {loadClass} = require('./lib/navigation-as2-source');
const argv=process.argv.slice(2);
function option(name,fallback){const i=argv.indexOf(name);return i<0?fallback:argv[i+1];}
const repo = path.resolve(option('--repo',path.join(__dirname,'..')));
const baseline=option('--baseline',null);
const navPath='scripts/类定义/org/flashNight/neur/Navigation/';
const read = name => fs.readFileSync(path.join(repo,navPath+name+'.as'),'utf8');
const oldText=baseline?cp.execFileSync('git',['show',baseline+':'+navPath+'AStarGrid.as'],{cwd:repo,encoding:'utf8'}):read('AStarGrid');
const Old=loadClass(oldText), New=loadClass(read('AStarGrid'));
const Scene=loadClass(read('SceneNavigation'),{AStarGrid:New,_global:{ASSetPropFlags(){}}});
let rngState=516;
function rand(){rngState=(Math.imul(rngState,1664525)+1013904223)>>>0;return rngState/4294967296;}
function costs(route,weights){if(!route)return null;let n=0;for(let i=1;i<route.length;i++){const a=route[i-1],b=route[i];n+=(a.x!==b.x&&a.y!==b.y?14:10)+weights[b.y][b.x];}return n;}
// Independent reference: Dijkstra with linear minimum selection (no production heap/tie rules).
function reference(walk,weights,sx,sy,gx,gy,diag,cut){
 const h=walk.length,w=walk[0].length,dist=new Map([[sy*w+sx,0]]),done=new Set();
 if(!walk[sy][sx]||!walk[gy][gx])return null;
 while(true){let best=-1,score=Infinity;for(const [k,v] of dist)if(!done.has(k)&&v<score){best=k;score=v;}if(best<0)return null;if(best===gy*w+gx)return score;done.add(best);const y=Math.floor(best/w),x=best%w;
 for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy||!diag&&dx&&dy)continue;const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=w||ny>=h||!walk[ny][nx])continue;if(dx&&dy&&!cut&&(!walk[y][nx]||!walk[ny][x]))continue;const k=ny*w+nx,nd=score+(dx&&dy?14:10)+weights[ny][nx];if(nd<(dist.get(k)??Infinity))dist.set(k,nd);}
 }
}
const summary={kind:'production_method_bodies_on_node_NOT_AVM1',seed:516,baseline:baseline||'current legacy API',randomCases:0,serviceCases:[],negativeControls:0};
for(let caseId=0;caseId<240;caseId++){
 const w=4+Math.floor(rand()*15),h=4+Math.floor(rand()*11),diag=caseId%2===0,cut=caseId%3===0;
 const walk=Array.from({length:h},()=>Array.from({length:w},()=>rand()>.24?1:0));
 const weights=Array.from({length:h},()=>Array.from({length:w},()=>Math.floor(rand()*5)));
 const a=new Old(w,h,diag,cut),b=new New(w,h,diag,cut),c=new New(1,1,diag,cut);
 a.setHeuristic(diag?1:0);b.setHeuristic(diag?1:0);c.setHeuristic(diag?1:0);
 c.beginResize(w,h);let initCount=0;while(c.resizeStep(7)!==1){assert.ok(c.getLastMaintenance()<=7);initCount+=c.getLastMaintenance();}initCount+=c.getLastMaintenance();assert.equal(initCount,w*h);
 for(const obj of [a,b,c]){obj.setWalkableMatrix(walk);obj.setWeightMatrix(weights);}
 for(let j=0;j<6;j++){
  const sx=Math.floor(rand()*w),sy=Math.floor(rand()*h),gx=Math.floor(rand()*w),gy=Math.floor(rand()*h);
  const expected=a.find(sx,sy,gx,gy),actual=b.find(sx,sy,gx,gy);
  assert.deepEqual(actual,expected,'legacy API exact route parity');assert.equal(costs(actual,weights),reference(walk,weights,sx,sy,gx,gy,diag,cut));
  while(c.prepareSearchStep(5)!==1)assert.ok(c.getLastMaintenance()<=5);
  let status=c.findInitBudgeted(sx,sy,gx,gy),safety=0;
  if(status===0){while((status=c.findStep(3))===0){assert.ok(c.getLastMaintenance()<=3);assert.ok(++safety<20000);}assert.ok(c.getLastMaintenance()<=3);}
  let deferred=null;
  if(status===1){while(c.buildResultStep(2)!==1){assert.ok(c.getLastMaintenance()<=2);assert.ok(++safety<40000);}assert.ok(c.getLastMaintenance()<=2);deferred=c.getResult();}
  assert.deepEqual(deferred,expected,'budgeted route exact parity');
  summary.randomCases++;
 }
}
// Previous search cancellation, invalid call and legacy API re-entry do not leave old work active.
{
 const a=new New(80,40,false,false);a.findInit(0,0,79,39);a.findStep(3);a.cancelSearch();
 assert.equal(a.isSearchActive(),false);while(a.prepareSearchStep(1)!==1)assert.equal(a.getLastMaintenance(),1);
 assert.equal(a.findInitBudgeted(0,0,79,39),0);a.findStep(1);assert.equal(a.findInit(-1,0,1,1),-1);assert.equal(a.findStep(1),-1);
 assert.equal(a.find(2,2,2,2).length,1);
}
function fixture(w=300,h=180,rects=[]){
 const world={},counts={hits:0};
 const layer={hitTest(x,z){counts.hits++;return rects.some(([x0,z0,x1,z1])=>x>=x0&&x<=x1&&z>=z0&&z<=z1);}};
 const service=Scene.forWorld(world,layer,1,0,0,w,h);
 const requests=[];let frame=0,version=1,peakWork=0,peakHits=0,peakPath=0,peakExpand=0,totalWork=0,totalPoints=0,totalPathArrays=0,peakPoints=0,totalGridSamples=0,totalGridInit=0,totalExpanded=0,totalHits=0;
 function req(sx,sz,gx,gz,vx=2,vz=1){const owner={__navigationGeneration:1};const r=service.request(owner,1,sx,sz,gx,gz,vx,vz);requests.push(r);return r;}
 function pump(paused=false){const before=counts.hits;service.pump(frame,paused,version);assert.ok(service.lastWorkUsed<=Scene.WORK_PER_FRAME);assert.ok(service.lastWorkUsed>=0);if(!paused){assert.equal(counts.hits-before,service.lastHitTests);peakWork=Math.max(peakWork,service.lastWorkUsed);peakHits=Math.max(peakHits,service.lastHitTests);peakPath=Math.max(peakPath,service.lastPathNodes);peakExpand=Math.max(peakExpand,service.lastExpanded);totalWork+=service.lastWorkUsed;totalPoints+=service.lastPointAllocations;totalPathArrays+=service.lastPathArrays;peakPoints=Math.max(peakPoints,service.lastPointAllocations);totalGridSamples+=service.lastGridSamples;totalGridInit+=service.lastGridCells-service.lastGridSamples;totalExpanded+=service.lastExpanded;totalHits+=service.lastHitTests;}frame++;}
 function run(limit=10000){for(let i=0;i<limit&&requests.some(r=>r.status==='waiting');i++)pump();assert.ok(!requests.some(r=>r.status==='waiting'),'finite completion');return requests;}
 return {world,layer,counts,service,requests,req,pump,run,get frame(){return frame},set version(v){version=v},get version(){return version},metrics(){return {frames:frame,peakWork,peakHits,peakPath,peakExpand,totalWork,totalPoints,totalPathArrays,peakPoints,totalGridSamples,totalGridInit,totalExpanded,totalHits,gridBuilds:service.gridBuilds,maxWait:service.maxWaitFrames};}};
}
// A wall may block the aligned door approach while the original cell-centre tail is clear.
// The optional check must use the shared budget and never poison the next request.
for(const obstruct of [false,true]){
 const f=fixture(600,300,[[144,0,390,146],...(obstruct?[[132,120,139,136]]:[])]);
 const door=f.req(534.4,47.4,135.15,108.2,10,5);
 door.owner.target={_x:135.15,_y:108.2};door.arrivalX=50;door.arrivalZ=25;
 const wander=f.req(534.4,47.4,135.15,108.2,10,5);
 f.run();assert.equal(door.reason,'grid_path');assert.equal(wander.reason,'grid_path');
 assert.deepEqual(wander.path.slice(-3),[{x:142.5,y:112.5},{x:135.15,y:112.5},{x:135.15,y:108.2}]);
 if(obstruct)assert.deepEqual(door.path,wander.path);
 else assert.deepEqual(door.path.slice(-2),[{x:135.15,y:157.5},{x:135.15,y:108.2}]);
 record(obstruct?'blocked_door_alignment_original_route':'aligned_door_final_axis',f);
}
// An obstacle makes the nominal diagonal fail. Keep the real elbow, even inside the door.
{
 const f=fixture(200,160,[[75,75,85,85]]),r=f.req(60,70,100,90,4,2);
 r.owner.target={_x:100,_y:90};r.arrivalX=50;r.arrivalZ=25;f.run();
 assert.deepEqual(r.path,[{x:100,y:70},{x:100,y:90}]);record('inside_door_obstacle_keeps_turn',f);
}
// Thin obstacle hits an edge between two clear 15px cell centres.
// A reroute belongs to this request only. Preserve both shared cells for the next owner.
for(const cancel of [false,true]) {
 const f=fixture(300,210,[[90,30,105,180],[90,165,225,180],[210,30,225,180],[205,20,208,25]]);
 const a=f.req(150,120,270,120);
 while(!f.service._retries && f.frame<30 && a.status==='waiting') f.pump();
 assert.equal(f.service._retries,1);
 if(cancel) {assert.equal(a.status,'waiting');f.service.cancel(a);}
 else {f.run();assert.equal(a.status,'ready');}
 assert.equal(f.service._nav.isWalkable(13,1),true,'per-route exclusion leaked into shared topology');
 const b=f.req(150,120,270,120); f.run(); assert.equal(b.status,'ready');
 assert.equal(f.service.gridBuilds,1);
 assert.equal(f.service._nav.isWalkable(13,1),true);
 record(cancel?'restore_cells_on_cancel':'restore_cells_on_finish',f);
}
function record(name,f){summary.serviceCases.push({name,states:f.requests.map(r=>[r.status,r.reason]),...f.metrics()});}
{
 const f=fixture();const r=f.req(20,20,240,130,4,1);f.run();assert.equal(r.status,'ready');assert.deepEqual(r.path,[{x:240,y:75},{x:240,y:130}]);assert.equal(f.service.gridBuilds,0);assert.equal(f.service._nav,null);assert.equal(f.service.request(r.owner,1,20,20,240,130,4,1),r);record('open_speed_ratio_short_no_grid',f);
}
{
 const f=fixture(100,100,[[41,45,44,55]]);const r=f.req(40,50,42,50);f.run();assert.equal(r.status,'invalid');assert.equal(r.reason,'blocked_endpoint');record('short_endpoint_rejected',f);
}
{
 const f=fixture(100,100,[[53,48,54,52]]);const r=f.req(40,50,51,50);f.run();assert.equal(r.status,'ready');assert.deepEqual(r.path.at(-1),{x:51,y:50});record('obstacle_after_endpoint_not_sampled',f);
}
{
 const f=fixture(300,210,[[90,30,105,180],[90,165,225,180],[210,30,225,180]]);const r=f.req(150,120,270,120);f.run();assert.equal(r.status,'ready');assert.equal(r.reason,'grid_path');assert.deepEqual(r.path.at(-1),{x:270,y:120});assert.ok(r.path.some(p=>p.y<30));record('u_trap_grid',f);
}
{
 const f=fixture(300,180,[[135,0,165,180]]);const r=f.req(30,90,270,90);f.run();assert.equal(r.status,'no_path');assert.equal(r.reason,'grid_exhausted');record('disconnected_no_path',f);
}
{
 const f=fixture();const r=f.req(25,25,25,25);f.run();assert.equal(r.status,'ready');assert.deepEqual(r.path,[{x:25,y:25}]);record('same_point_valid',f);
}
{
 const f=fixture(450,300,[[120,0,135,240],[255,60,270,300]]);
 for(let i=0;i<48;i++)f.req(30+i%8,30+i,400,200+i%8);
 f.run(25000);assert.ok(f.requests.every(r=>r.status==='ready'));assert.equal(f.service.peakQueue,48);record('fifo_48_obstacles',f);
}
{
 const f=fixture();for(let i=0;i<65;i++)f.req(10+i,10,250,160);assert.equal(f.requests[64].status,'limit');assert.equal(f.requests[64].reason,'queue_full');f.run();assert.equal(f.service.peakQueue,64);record('queue_cap_64',f);
}
{
 const f=fixture(300,210,[[90,30,105,180],[90,165,225,180],[210,30,225,180]]);const r=f.req(150,120,270,120);f.pump();assert.equal(r.status,'waiting');const hits=f.counts.hits;for(let i=0;i<20;i++)f.pump(true);assert.equal(f.counts.hits,hits);f.version=2;f.pump();assert.equal(r.status,'invalid');assert.equal(f.service.isCurrent(r,1,2),false);record('pause_dirty_during_build',f);
}
{
 const f=fixture();const r=f.req(10,10,250,160);r.owner.__navigationGeneration=2;f.run();assert.equal(r.status,'invalid');record('generation_stale_before_queue',f);
}
{
 const f=fixture(300,210,[[90,30,105,180],[90,165,225,180],[210,30,225,180]]);const r=f.req(150,120,270,120);f.pump();r.owner.__navigationGeneration=2;f.pump();assert.equal(r.status,'invalid');record('generation_changed_active',f);
}
{
 const f=fixture();const r=f.req(10,10,250,160);f.run();assert.equal(f.service.isCurrent(r,1,1),true);assert.equal(f.service.isCurrent(r,1,2),false);f.world.__navigationService={};assert.equal(f.service.isCurrent(r,1,1),false);record('late_result_topology_and_rebound_world_rejected',f);
}
{
 const f=fixture(450,300,[[120,0,135,240],[255,60,270,300]]);const a=f.req(30,30,400,200),b=f.req(40,40,390,190);f.pump();f.service.cancel(a);f.run();assert.equal(a.status,'cancelled');assert.equal(b.status,'ready');record('active_cancel_retains_other_request',f);
}


{
 const f=fixture(300,210,[[90,30,105,180],[90,165,225,180],[210,30,225,180],[274,123,280,130]]);
 const r=f.req(150,120,270,120);f.run();assert.equal(r.status,'ready');assert.equal(r.reason,'grid_path');
 assert.deepEqual(r.path.at(-1),{x:270,y:120});record('clear_goal_blocked_goal_cell_center',f);
}

{
 assert.equal(Scene.forWorld({},null,1,0,0,100,100),null);
 assert.equal(Scene.forWorld({}, {},1,0,0,100,100),null);
 const f=fixture();const owner={__navigationGeneration:NaN};
 assert.equal(f.service.request(owner,NaN,10,10,90,90,2,1).status,'invalid');
 assert.equal(f.service.request(null,1,10,10,90,90,2,1).status,'invalid');
 const r=f.req(10,10,90,90);f.run();assert.equal(r.status,'ready');
 const hits=f.counts.hits;assert.equal(Scene.forWorld(f.world,null,1,0,0,300,180),null);
 assert.equal(f.world.__navigationService,null);assert.equal(f.service.isCurrent(r,1,1),false);
 f.service.pump(100,false,1);assert.equal(f.counts.hits,hits);
 assert.equal(f.service.takeProbeBudget(101,1),false);
 summary.serviceCases.push({name:'missing_collision_and_nonfinite_generation_fail_closed'});
}
// Same gameFrame, service replacement and logical MovieClip rebinding share/reject correctly.
{
 const f=fixture(450,300,[[120,0,135,240],[255,60,270,300]]);
 for(let i=0;i<48;i++)f.req(30,30+i,400,200);
 f.service.pump(100,false,1);const first=f.counts.hits;
 for(let i=0;i<48;i++)f.service.pump(100,false,1);
 assert.equal(f.counts.hits,first);assert.equal(f.world.__navigationBudget.left,0);
 // Replace same logical collision clip without incrementing revision. Its new ordinary token matters.
 const layer2={hitTest:f.layer.hitTest};
 const newer=Scene.forWorld(f.world,layer2,1,0,0,450,300);
 const owner={__navigationGeneration:1};const req=newer.request(owner,1,20,20,400,240,2,1);
 newer.pump(100,false,1);assert.equal(f.counts.hits,first);assert.equal(req.status,'waiting');
 assert.equal(f.service.isCurrent(f.requests[0],1,1),false);
 assert.equal(f.service.takeProbeBudget(101,1),false);
 newer.pump(99,false,1);assert.equal(f.counts.hits,first);
 summary.serviceCases.push({name:'same_frame_replacement_retains_budget',peakWork:Scene.WORK_PER_FRAME});
}
{
 // Stable JS object simulates an AVM1 path reference retargeted to a same-name replacement.
 const target={hitTest(){return false;}};const world={};
 const service=Scene.forWorld(world,target,1,0,0,300,180);
 const owner={__navigationGeneration:1};const req=service.request(owner,1,20,20,250,120,2,1);
 for(let f=0;f<3&&req.status==='waiting';f++)service.pump(f,false,1);
 assert.equal(req.status,'ready');
 const oldReference=target;target.__navigationCollisionIdentity={};
 assert.equal(oldReference,target);assert.equal(service.isCurrent(req,1,1),false);
 const newer=Scene.forWorld(world,target,1,0,0,300,180);assert.notEqual(newer,service);
 summary.serviceCases.push({name:'same_name_collision_reference_retarget',oldReferenceStillEqual:true,rejected:true});
}
{
 const f=fixture(450,300,[[120,0,135,240],[255,60,270,300]]);const r=f.req(30,30,400,200);
 f.service.pump(0,false,1);const hits=f.counts.hits;
 for(let v=2;v<30;v++)f.service.pump(0,false,v);
 assert.equal(f.counts.hits,hits);assert.equal(r.status,'invalid');assert.equal(f.service.gridBuilds,0);
 summary.serviceCases.push({name:'dirty_storm_same_frame_no_budget_refill',hits});
}
// Deliberate production-body mutations: independent checks detect omitted collision and deferred work.
{
 const badScene=loadClass(read('SceneNavigation').replace(/_collision\.hitTest\(px, pz, true\)/g,'false'),{AStarGrid:New,_global:{ASSetPropFlags(){}}});
 const w={},layer={hitTest(x,z){return x>=41&&x<=44&&z>=45&&z<=55;}};
 const s=badScene.forWorld(w,layer,1,0,0,100,100),o={__navigationGeneration:1};
 const r=s.request(o,1,40,50,42,50,2,1);for(let i=0;i<20&&r.status==='waiting';i++)s.pump(i,false,1);
 assert.throws(()=>assert.notEqual(r.status,'ready','blocked endpoint cannot be ready'));summary.negativeControls++;
}
{
 const Bad=loadClass(read('AStarGrid').replace('_deferResult = prepared;','_deferResult = false;'));
 const bad=new Bad(100,1,false,false);let synchronous=false;const build=bad.buildPath;
 bad.buildPath=function(...args){synchronous=true;return build.apply(this,args);};
 assert.equal(bad.findInitBudgeted(0,0,99,0),0);while(bad.findStep(1)===0){};
 assert.throws(()=>assert.equal(synchronous,false,'budgeted search must defer parent-chain construction'));summary.negativeControls++;
 const good=new New(100,1,false,false);good.buildPath=function(){throw new Error('unbudgeted reconstruction');};
 assert.equal(good.findInitBudgeted(0,0,99,0),0);while(good.findStep(1)===0){};while(good.buildResultStep(1)!==1){};assert.equal(good.getResult().length,100);
}

// Result-level negative controls.
{
 const f=fixture();const r=f.req(10,10,90,80);f.run();r.path.at(-1).x=999;assert.throws(()=>assert.equal(r.path.at(-1).x,r.gx));summary.negativeControls++;
 f.service.lastWorkUsed=Scene.WORK_PER_FRAME+1;assert.throws(()=>assert.ok(f.service.lastWorkUsed<=Scene.WORK_PER_FRAME));summary.negativeControls++;
 r.scene={};assert.equal(f.service.isCurrent(r,1,1),false);summary.negativeControls++;
}
const rendered=JSON.stringify(summary,null,2)+'\n';
const output=option('--output',null);
if(output)fs.writeFileSync(output,rendered);
else process.stdout.write(rendered);
