'use strict';
// Deterministic operation/allocation-site counts, never a Node timing/AVM1 benchmark.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const assert=require('node:assert/strict');
const {env}=require('./shoot-tests');
const {loadClass}=require('./timer-source');
const root=path.resolve(__dirname,'../..');
const BASE='4ff9a888bc7e861e2417440c0b3d43a4e13ebe4d';
const sourceDir='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cfn-cadence-cost-'));
const adapters=[];
for(const name of ['ShootCore','ShootInitCore','WeaponFireCore']){
 let s=cp.execFileSync('git',['show',BASE+':'+sourceDir+name+'.as'],{cwd:root,encoding:'utf8'});
 // AS2 undefined.field is undefined; JS throws. These bridge only that difference.
 if(name==='ShootCore'){
  s=s.replace(/core\[(RECOIL_LANE_PREFIX \+ \w+\.taskName)\]\.active/g,'(core[$1] || false).active');
  s=s.replace(/if \(previous\.taskId != null\)/g,'if (previous != null && previous.taskId != null)');
  s=s.replace(/if \(owner\.(pendingId|pollId|taskId) != null\)/g,'if (owner != null && owner.$1 != null)');
  adapters.push('ShootCore optional recoil and timer owner reads explicitly guarded for JS undefined.property semantics');
 }
 if(name==='WeaponFireCore')s=s.replace('new Vector(null)\n','new Vector(null);\n');
 fs.writeFileSync(path.join(temp,name+'.as'),s);
}
function run(version,kind,interval,frames){
 const e=env(),c=e.c;
 if(version==='baseline'){
  for(const name of ['ShootCore','ShootInitCore','WeaponFireCore'])
   loadClass(c,path.join(temp,name+'.as'),name,['EventDispatcher','WeaponStateManager','Vector']);
  c.org.flashNight.arki.unit.Action.Shoot.ShootCore=c.ShootCore;
  c.org.flashNight.arki.unit.Action.Shoot.WeaponFireCore=c.WeaponFireCore;
 }
 const stats={registrations:0,legacyRegistrations:0,gameRegistrations:0,delayedRegistrations:0,labelRegistrations:0,removeCalls:0,removeByLabelCalls:0,providerEvaluations:0,providerCommits:0,
  managedNodes:0,gameNodeTriggerAndArgs:0,phaseEvaluations:0,peakActiveTasks:0,byCallback:{}};
 const wheel=e.wheel;
 const names=new Map(Object.entries(c.ShootCore).filter(([,v])=>typeof v==='function').map(([k,v])=>[v,k]));
 for(const api of ['addTask','addDelayedTask','addOrUpdateTask','addGameFrameTask']){
  const fn=wheel[api];wheel[api]=function(...args){
   stats.registrations++;stats[api==='addTask'?'legacyRegistrations':api==='addDelayedTask'?'delayedRegistrations':api==='addOrUpdateTask'?'labelRegistrations':'gameRegistrations']++;
   const name=names.get(args[api==='addDelayedTask'?1:api==='addOrUpdateTask'?2:0])||'other';stats.byCallback[name]=(stats.byCallback[name]||0)+1;
   const id=fn.apply(this,args);
   if(api==='addGameFrameTask'&&id!=null){stats.managedNodes++;stats.gameNodeTriggerAndArgs++;}
   stats.peakActiveTasks=Math.max(stats.peakActiveTasks,this.getActiveTaskCount());return id;
  };
 }
 const create=wheel.createTaskNode;wheel.createTaskNode=function(...a){stats.managedNodes++;return create.apply(this,a);};
 const remove=wheel.removeTask;wheel.removeTask=function(...a){stats.removeCalls++;return remove.apply(this,a);};
 const removeLabel=wheel.removeTaskByLabel;wheel.removeTaskByLabel=function(...a){stats.removeByLabelCalls++;return removeLabel.apply(this,a);};
 const prepare=c.FireCadenceState.prototype.prepare;
 c.FireCadenceState.prototype.prepare=function(...a){stats.phaseEvaluations++;return prepare.apply(this,a);};
 const f=e.fixture({interval,semi:kind==='gunslinger',gs:kind==='gunslinger'});
 if(kind==='dynamic'){
  c.ShootCore.setIntervalProvider(f.u,c.ShootCore.primaryParams,f.u.长枪,{
   evaluate(u,slot,base){stats.providerEvaluations++;return base;},
   committed(){stats.providerCommits++;}});
 }
 f.start();e.tick(frames);
 assert.equal(stats.registrations,stats.managedNodes,'all managed registration APIs counted');
 stats.successfulShots=f.shots.length;stats.activeAtEnd=wheel.getActiveTaskCount();
 stats.managedNodesPerSuccess=stats.managedNodes/stats.successfulShots;
 stats.candidateLaneFields=Object.keys(f.u._fireCadence_keepshooting||{}).sort();
 stats.candidatePhaseFields=Object.keys(f.u._fireCadence_keepshooting?.phase||{}).sort();
 stats.globalRateOwners=Object.keys(c.ShootCore._lastShotTimes).length;
 return {version,kind,interval,frames,...stats};
}
try{
 const rows=[];
 for(const [kind,ms] of [['automatic',75],['automatic',150],['automatic',1000],['gunslinger',75],['gunslinger',1000]]){
  for(const version of ['baseline','candidate'])rows.push(run(version,kind,ms,3000));
 }
 for(let i=0;i<rows.length;i+=2){
  assert(rows[i+1].successfulShots>=rows[i].successfulShots);
  assert(rows[i+1].managedNodes<rows[i].managedNodes);
  assert.equal(rows[i+1].byCallback._clearRateLimit,undefined);
  assert.equal(rows[i+1].gameRegistrations,1);
  assert.equal(rows[i+1].globalRateOwners,0);
 }
 rows.push(run('candidate','dynamic',150,3000));
 assert.equal(rows.at(-1).providerEvaluations,rows.at(-1).successfulShots);
 assert.equal(rows.at(-1).providerCommits,rows.at(-1).successfulShots);
 const result={schema:'cfn-fire-cadence-cost-counts.v1',baseline:BASE,passed:true,
  evidence:'actual old/new AS2 firing method bodies; candidate legacy wheel behavior reused; counted API/allocation sites, not AVM1 elapsed time, byte size or GC',
  adapters,limits:['No native AVM1 instruction latency or heap measurement.',
   'candidateLaneFields/candidatePhaseFields enumerate only new state; baseline empty lists do not mean zero baseline state.',
   'registrations count all addTask/addDelayedTask/addOrUpdateTask/addGameFrameTask calls; they equal constructed managed nodes in these fixtures.',
   'dynamic uses a pure constant provider to isolate one evaluation plus one optional success notification per commit; warmup curve costs are additional.',
   'managedNodes counts timer objects; each node creates one trigger closure and holds an argument-array reference (array allocation depends on its API/caller).',
   'Recoil and semi release tasks intentionally remain; no ammo/display/plugin allocation counted.',
   'Baseline armRateLimit additionally allocates a lock-owner object per arm, absent from candidate.',
   'Candidate adds one lane and one phase object per channel, and one global passive wheel on first use.',
   'args/rest and event harness allocations in Node are adapters, excluded from production counts.'],rows};
 const pos=process.argv.indexOf('--json');if(pos!==-1)fs.writeFileSync(process.argv[pos+1],JSON.stringify(result,null,2)+'\n');
 for(const row of rows)console.log(JSON.stringify({...row,candidateLaneFields:row.candidateLaneFields.length,candidatePhaseFields:row.candidatePhaseFields.length}));
 console.log(JSON.stringify({suite:'source-cost-counts',passed:true,scenarios:rows.length,baseline:BASE}));
}finally{fs.rmSync(temp,{recursive:true,force:true});}
