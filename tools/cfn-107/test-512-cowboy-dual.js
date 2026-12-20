'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
// Run the unified cowboy rig against its XFL bind. Transport, clip timeline and shot sink are test ports.
const {pistolFixture}=require('./test-aim-rig-integration');
const xml=fs.readFileSync('flashswf/arts/new/素材库-牛仔支线/LIBRARY/主角模板牛仔/动作/双枪动作模板.xml','utf8');
const file='scripts/类定义/org/flashNight/arki/unit/Action/Shoot/CowboyDualGunRig.as';
function fixture(mirror){
 const x=pistolFixture('双枪',true,mirror),{e,rt,c,m,u,input}=x;
 // The test timeline holds the initial author guides fixed. CS6 covers the animated placements.
 const val=name=>{
  const row=xml.match(new RegExp('<DOMSymbolInstance [^>]*name="'+name+'"[^>]*>\\s*<matrix>\\s*<Matrix ([^>]*)/>'));
  assert(row,name);return Object.assign(new c.Matrix(),Object.fromEntries([...row[1].matchAll(/(\w+)="([^"]+)"/g)].map(t=>[t[1],Number(t[2])])));
 };
 for(const name of ['nearHand','nearUpper','nearFore','枪','头','身体','farHand','farFore','farUpper','枪2','__cowboyHeadAuthor','__cowboyBodyAuthor']){
  if(!m[name])e.clip(name,m,val(name));else m[name]._matrix=val(name);
 }
 for(const g of [m.枪,m.枪2])g.createEmptyMovieClip=()=>g.枪;
 // Keep both real test holders and their existing placement identities.
 c.DressupReferenceManager.attach=()=>{};
 c.ShootCore.isAnyShooting=()=>false;
 c.ShootCore.primaryParams={};c.ShootCore.cowboySecondaryParams={};
 input.valid=false;m.gotoAndStop=k=>{m._currentframe=k;};u.移动=()=>{};
 rt.load(file);
 const rig=c.CowboyDualGunRig.attach(m);
 const next=(n=1)=>{for(let j=0;j<n;j++){c._root.帧计时器.当前帧数++;rig.tick();}};
 const fired=[];
 c.ShootCore.fireSingleChannel=(_,man,params,slot,ms)=>{
  const second=slot==='手枪2';assert.equal(params,second?c.ShootCore.cowboySecondaryParams:c.ShootCore.primaryParams);man.prepareStandardShotPose(second?'射击2':'射击');
  if(!man.__gunPoseProbe.ready)return false;
  if(!u.动作A&&!x.aim.manualShotPoint(u,man,slot,true))return false;
  fired.push([slot,ms,c._root.帧计时器.当前帧数]);return true;
 };
 return {...x,rig,b:m.__gunAimBasis,pr:m.__gunPoseProbe,next,fired};
}
const suites=[];
function test(name,fn){fn();suites.push(name);}
for(const mirror of [false,true]){
 const dir=mirror?-1:1;
 const label=mirror?'left ':'right ';
 for(const [x,y,want] of [[27,-173,'000'],[0,-179,'111'],[0,-230,'010'],[0,-173,'']]){
  test(label+'single trigger reach '+x+' '+y,()=>{
   const z=fixture(mirror);
   Object.assign(z.input,{x:dir*x,y,valid:true,trigger:1,secondary:0});
   z.next(13);
   assert(z.pr.ready && z.b.displayPlan && z.b.second.displayPlan);
   assert.equal(z.fired.map(q=>q[0]==='手枪2'?'1':'0').join(''),want);
   assert.deepEqual(z.fired.map(q=>q.slice(1)),want?[[166,1],[166,6],[166,11]]:[]);
   if(!want){
    z.input.x=dir*250;z.input.trigger=2;z.next();
    assert.deepEqual(z.fired,[['手枪',166,14]]);
   }
  });
 }
 for(const state of ['双枪站立','双枪行走','双枪跑','双枪蹲']){
  test(label+state+' alternating cadence',()=>{
   const z=fixture(mirror),{rig,m,u,next,fired}=z;
   u.状态=state;u.下蹲=state==='双枪蹲';next(8);
   const quick=u.下蹲,n=quick?3:5,ms=quick?100:166;
   if(quick)assert.equal(rig._bodyFrame,138);
   u.动作A=true;m.开始射击();next(2*n);
   assert.deepEqual(fired,[['手枪',ms,8],['手枪2',ms,8+n],['手枪',ms,8+2*n]]);
   assert(z.pr.ready);
  });
 }
 test(label+'standing transition, reject second arm, recover in place',()=>{
  const z=fixture(mirror),{m,rig,next,pr,b}=z,t=rig._transition;
  m.prepareStandardShotPose('射击');next(44);
  assert.equal(pr.restPhase,1);assert(t._near.sol.valid&&t._far.sol.valid);
  const matrices=()=>Array.from(rig._parts,q=>[q._matrix.a,q._matrix.b,q._matrix.c,q._matrix.d,q._matrix.tx,q._matrix.ty]);
  const before=matrices(),token=m.__gunPoseToken,fn=t.armPath;
  t.armPath=function(a,p){fn.call(t,a,p);if(a===t._far)a.upper=0;};
  try{rig.applyPose();assert(!pr.ready&&!b.valid&&!b.second.valid);assert.deepEqual(matrices(),before);}
  finally{t.armPath=fn;}
  rig.applyPose();assert(pr.ready&&b.valid&&b.second.valid);assert.equal(m.__gunPoseToken,token);
  const old=rig._reload.sample,blend=t.sampleReload;
  m.换弹标签=true;const preReload=matrices();
  rig._reload.sample=()=>true;t.sampleReload=()=>false;
  try{rig.applyPose();assert(!pr.ready&&!b.valid&&!b.second.valid);assert.deepEqual(matrices(),preReload);}
  finally{rig._reload.sample=old;t.sampleReload=blend;m.换弹标签=false;}
  m.prepareStandardShotPose('射击');assert(pr.ready&&b.valid&&b.second.valid);
 });
}
// Execute the real pre-debit gates as well. Here only the magazine and projectile
// sinks are observed; the pose fixture above exercises the actual XFL transforms.
const {pistol}=require('./test-tactical-fire');
for(const [state,mainOK,subOK,left] of [
 ['双枪站立',true,false,true], ['双枪蹲',false,true,true],
 ['双枪跑',true,true,true], ['双枪站立',true,true,false]
]){
 test(state+' secondary lane via single trigger '+[mainOK,subOK,left],()=>{
  const {u,m,c,samples,feedback,emissions}=pistol('双枪');
  u.兵种='主角-牛仔';u.状态=state;u.动作B=state==='双枪蹲';
  m.__cowboyDualTrigger=true;m.__allowRunShoot=true;
  const b=m.__gunAimBasis;
  b.boreOffset=mainOK?0:600;b.second.boreOffset=subOK?0:600;
  Object.assign(samples,{x:500,y:-22,trigger:+left,secondary:+!left});
  m.prepareStandardShotPose('射击2');
  assert.equal(!!b.plan,mainOK);assert.equal(!!b.second.plan,subOK);
  const core=c.ShootCore, expect=left&&subOK;
  assert.equal(c.TacticalAimController.held(u,false),left);
  assert.equal(core.fireSingleChannel(u,m,core.cowboySecondaryParams,'手枪2',u.动作B?100:166),expect);
  assert.deepEqual(feedback.map(v=>v[0]),expect?['手枪2']:[]);
  assert.deepEqual([emissions.length,u.手枪.value.shot,u.手枪2.value.shot],[+expect,0,+expect]);
 });
}

test('cowboy root still places both single pistols and routes dual mode through the unified timeline',()=>{
 const actor=fs.readFileSync('flashswf/arts/new/素材库-牛仔支线/LIBRARY/主角模板牛仔/主角-牛仔.xml','utf8');
 const rows=Array.from(actor.matchAll(/<DOMFrame\b([^>]*)>([\s\S]*?)<\/DOMFrame>/g),m=>({
  index:Number(m[1].match(/\bindex="(\d+)"/)[1]),label:m[1].match(/\bname="([^"]+)"/)?.[1],body:m[2]}));
 function placement(label,symbol,instance){
  const tagged=rows.filter(r=>r.label===label);
  assert.equal(tagged.length,1,label);
  const rx=new RegExp('<DOMSymbolInstance\\b(?=[^>]*libraryItemName="主角模板牛仔/动作/'+symbol+'")(?=[^>]*name="'+instance+'")[^>]*>');
  assert(rows.some(r=>r.index===tagged[0].index&&rx.test(r.body)),label+' missing '+instance);
 }
 for(const mode of ['手枪','手枪2']){
  placement('持枪'+mode,'CFN107-'+mode,'man');
  placement('持枪'+mode,'CFN107-持枪下身','__pistolLower');
 }
 placement('双枪站立','双枪动作模板','man');
});


console.log(JSON.stringify({suite:'cfn512-cowboy-unified',cases:suites.length,passed:true,
 evidence:'CowboyDualGunRig + TacticalAimController methods, fixed author guides and explicit input/display/shot ports'}));
