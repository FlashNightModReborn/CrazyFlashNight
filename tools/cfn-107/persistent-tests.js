'use strict';
// Original AS2 method bodies run through the existing #396 source port.
// MovieClip attachment, matrix conversion and initializer bindings are explicit
// test ports; native placement/load order/reload frames are NOT simulated proof.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {createRuntime,ROOT}=require('../cfn-396/as2-source-runtime');
const {shape}=require('../fire-cadence/syntax-check');
const BASE='scripts/类定义/org/flashNight/arki/unit/';
const SHOOT=BASE+'Action/Shoot/';
const ROUTE=BASE+'UnitComponent/Routing/';
const DRESS=BASE+'UnitComponent/Dressup/';
let checks=0;const cases=[];
function check(value,message){checks++;assert.ok(value,message);}
function eq(a,b,message){checks++;assert.deepEqual(a,b,message);}
function near(a,b,message,tolerance=1e-6){checks++;assert.ok(Number.isFinite(a)&&Math.abs(a-b)<tolerance,message||`${a} ~= ${b}`);}
function test(name,body){const before=checks;body();cases.push({name,checks:checks-before,status:'passed'});}
function environment(mutant){
 const rt=createRuntime({transformSource(s,p){return mutant?mutant(s,p):s;}}),c=rt.context;
 let matrices=0;
 function Matrix(a=1,b=0,cc=0,d=1,tx=0,ty=0){matrices++;Object.assign(this,{a,b,c:cc,d,tx,ty});}
 Matrix.prototype.clone=function(){return new Matrix(this.a,this.b,this.c,this.d,this.tx,this.ty);};
 c.Matrix=Matrix;c.getTimer=()=>0;c.random=()=>0;c.length=s=>String(s).length;
 c.MovieClip=function(){};c.MovieClip.__instanceNames=[];c.MovieClip.__initialize=function(){};
 vm.runInContext('Object.registerClass=function(){};',c);
 c._root.gameworld={__combatAdmitted:true};c._root.暂停=false;
 c._root.主角函数={};c._root.技能函数={};c.cleanupCount=0;c.moveCount=0;c.attachCount=0;c.goal=NaN;
 c.TacticalAimController={sampleAngle(){return c.goal;}};
 c.ShootCore={isPresentationControlled(){return false;},cleanup(){c.cleanupCount++;}};
 rt.setPackage('org.flashNight.arki.unit.Action.Shoot.ShootCore',c.ShootCore);
 rt.setPackage('org.flashNight.arki.unit.Action.Skill.ComboExecution',{finishCurrent(){},beforeAttach(){return null;},afterAttach(){}});
 c.ComboExecution=c.org.flashNight.arki.unit.Action.Skill.ComboExecution;
 rt.setPackage('org.flashNight.arki.unit.Action.Huofeng.HuofengNative',{linkage(u,k,n,l){return l;}});
 rt.setPackage('org.flashNight.arki.scene.Cf6SoldierSignals',{playerContainer(){},playerState(){}});
 c.TargetCacheManager={findHero(){return null;}};
 c.WeaponAmmoRuntime={beginReload(){}};
 c.LongGunSubWeaponCore={isManualReloadRequest(){return false;},isLinkedReloadRequest(){return false;},clearReloadRequest(){}};
 // Optional pilot assets are an explicit source port in test-motion.js.
 c.GunPartRig={bind(){return null;},release(skin){delete skin.__gunParts;}};
 rt.setPackage('org.flashNight.arki.unit.Action.Shoot.GunPartRig',c.GunPartRig);
 rt.load('scripts/类定义/org/flashNight/arki/unit/UnitUtil.as');
 rt.load('scripts/类定义/org/flashNight/arki/unit/CombatLoad.as');
 rt.load(SHOOT+'ReloadManager.as');
 for(const f of ['SkinReadyClass','DressupReferenceManager'])rt.load(DRESS+f+'.as');
 for(const f of ['GunRigPolicy','PlayerGunPoseProfile','GunPoseMath','GunPoseTransition','GunReloadData','GunMechanismPose','GunReloadDriver','GunRecoilState','PersistentGunRig'])rt.load(SHOOT+f+'.as');
 for(const f of ['ContainerSpec','RoutingRuntime','ContainerAttachAction','RoutingIntent','PersistentGunMan','StateTransitionCore','StateTransitionPlan','StateTransition'])rt.load(ROUTE+f+'.as');
 function clip(name,parent,m=new Matrix()){
  const o={_name:name,_parent:parent,_matrix:m,_x:m.tx,_y:m.ty,_visible:true};o.transform={};
  Object.defineProperty(o.transform,'matrix',{get(){return o._matrix.clone();},set(v){o._matrix=Object.assign(Object.create(Matrix.prototype),v);}});
  o.localToGlobal=p=>{for(let q=o;q;q=q._parent){if(!q._matrix)continue;const a=q._matrix,x=p.x,y=p.y;p.x=a.a*x+a.c*y+a.tx;p.y=a.b*x+a.d*y+a.ty;}};
  o.globalToLocal=p=>{const chain=[];for(let q=o;q;q=q._parent)chain.push(q);for(const q of chain.reverse()){if(!q._matrix)continue;const a=q._matrix,d=a.a*a.d-a.b*a.c,x=p.x-a.tx,y=p.y-a.ty;p.x=(a.d*x-a.c*y)/d;p.y=(-a.b*x+a.a*y)/d;}};
  o.removeMovieClip=function(){this.removed=true;if(this._parent&&this._parent[this._name]===this)delete this._parent[this._name];};
  o.gotoAndStop=function(label){this.lastLabel=label;};o.gotoAndPlay=function(label){this.lastLabel=label;};
  if(parent)parent[name]=o;return o;
 }
 function holder(part,unit,reference,skinName='skin'){
  const h=clip('枪',part);h.基本款=clip('基本款',h);
  h.attachMovie=function(linkage,name,depth,init){const skin=clip(name,this);Object.assign(skin,init||{});skin.linkage=linkage;clip('枪口位置',skin,new Matrix(1,0,0,1,110,7));return skin;};
  c.DressupReferenceManager.attach(h,skinName,'装扮',reference);
  return h;
 }
 function makeMan(unit,mode,init){
  const p=c.PlayerGunPoseProfile.get(mode),m=clip('man',unit,new Matrix(...Array.from(p.unitBind)));Object.assign(m,init);
  for(let i=0;i<p.names.length;i++){
   clip(p.names[i],m,new Matrix(...Array.from(p.bind[i])));
  }
  m.__reloadSounds={gotoAndStop(id){this.cue=id;}};
  const lower=c.PlayerGunPoseProfile.lower();for(let i=0;i<lower.names.length;i++)clip(lower.names[i],m,new Matrix(...Array.from(lower.bind[i])));
  holder(m.枪,unit,(mode==='双枪'?'手枪':mode)+'_引用');
  if(mode==='双枪')holder(m.枪2,unit,'手枪2_引用');
  holder(m.holsterPrimary,unit,'手枪_引用');holder(m.holsterSecondary,unit,'手枪2_引用');
  if(m.backLongGun)holder(m.backLongGun,unit,'长枪_引用');
  if(m.backBlade)holder(m.backBlade,unit,'刀_引用');
  return m;
 }
 for(const mode of ['长枪','手枪','手枪2','双枪'])c._root.主角函数['初始化'+mode+'射击函数']=function(){
  this.开始换弹=function(){};this.开始射击=function(){};this.主手开始射击=function(){};this.副手开始射击=function(){};this.射击许可标签=true;
 };
 c._root.主角函数.持枪行走状态机=c._root.主角函数.双枪行走状态机=function(){c.moveCount++;};
 c.RoutingRuntime.setAttachMovieAdapterForTest({attachMovie(unit,linkage,name,depth,init){
  c.attachCount++;if(c.missing)return undefined;const m=makeMan(unit,init.__persistentGunMode,init);c.PersistentGunMan.initialize(m,init.__persistentGunMode);return m;
 }});
 function fixture(mode='双枪',options={}){
  const unit=clip('hero',null);Object.assign(unit,{兵种:'主角-男',攻击模式:mode,状态:mode+'站立',__stateGotoLabel:mode+'站立',
   手枪:{name:'p1',value:{shot:1}},手枪2:{name:'p2',value:{shot:1}},长枪:{name:'long',value:{shot:1}},
   长枪属性:{},手枪属性:{},手枪2属性:{},长枪弹匣容量:30,手枪弹匣容量:8,手枪2弹匣容量:8,格斗架势:true,性别:'男',空手动作类型:'正常',
   syncRefs:{},dressupRegistry:{},头部装备数据:{},手部装备数据:{data:{splitFistDressup:{}}},published:[],gotoCount:0,
   长枪_装扮:'longSkin',手枪_装扮:'p1Skin',手枪2_装扮:'p2Skin',刀_装扮:'blade',刀2_装扮:'blade2',刀3_装扮:'sheath'});
  unit.dispatcher={publish(key){unit.published.push(key);}};
  unit.gotoAndStop=function(label){this.gotoCount++;this.lastLabel=label;};unit.读取当前飞行状态=function(){};unit.存储当前飞行状态=function(){};
  unit.状态改变=function(state){c.StateTransition.apply(this,state);};Object.assign(unit,options);
  c._root.控制目标="hero";c._root.gameworld.hero=unit;
  unit.状态改变(mode+'站立');
  return {unit,man:unit.man,rig:unit.man&&unit.man.__persistentGunRig,tick(){c._root.帧计时器.当前帧数++;unit.man.__persistentGunRig.tick();}};
 }
 return {rt,c,clip,holder,fixture,matrices:()=>matrices};
}
function matrix(m){return ['a','b','c','d','tx','ty'].map(k=>m._matrix[k]);}
if(require.main===module){
 const e=environment(),{c}=e;
 test('four actual generated profiles, controlled player, stable repeated and standing/walking routes',()=>{
  for(const mode of ['长枪','手枪','手枪2','双枪']){
   const f=e.fixture(mode),u=f.unit,m=f.man;check(m&&m.__persistentGunMode===mode,'actual candidate attached '+mode);check(m.__gunPoseProbe.ready,'first source-port pose ready '+mode);
   const token=m.__gunPoseToken,count=u.__persistentGunAttachCount,gotos=u.gotoCount;
   for(let i=0;i<10;i++){u.状态改变(mode+'站立');u.状态改变(mode+'行走');u.状态改变(mode+'站立');}
   eq(u.man,m,'same native path object retained');eq(u.man.__gunPoseToken,token,'ordinary generation retained');eq(u.__persistentGunAttachCount,count,'zero reattach');eq(u.gotoCount,gotos,'zero root timeline goto');
   c.PersistentGunMan.initialize(m,mode);eq(m.__persistentGunRig,f.rig,'initialization idempotent');
  }
  const off=e.fixture('双枪',{__gunRigUnavailable:true});eq(off.unit.man,undefined,'failed rig stays retired');
  for(const savePath of ['ordinary','cf7_agent_unrelated','bookrun_new',undefined]){
   c._root.savePath=savePath;
   const f=e.fixture('长枪');
   check(f.man.__gunPoseProbe.ready,'controlled actor without automation '+savePath);
   eq(c.GunRigPolicy.controls({...f.unit}),false,'same-name stale instance');
   const old=f.unit;
   const newer=e.fixture('长枪',{性别:'女'});
   eq(c.GunRigPolicy.controls(old),false,'old actor after respawn');
   check(newer.man.__gunPoseProbe.ready,'female skin on player template');
  }
  c._root._agentHarnessBridge={};
  eq(e.fixture('手枪',{兵种:'敌人-枪手'}).man,undefined,'unsupported template');
  eq(e.fixture('手枪',{_name:'ally'}).man,undefined,'companion cannot borrow player control');
  delete c._root._agentHarnessBridge;
  const other=e.fixture('双枪',{兵种:'主角-女'});eq(other.unit.man,undefined,'deprecated/other template not silently migrated');
 });
 test('independent hands, keyboard angles, shared-gun grip and matrix staging',()=>{
  for(const mode of ['长枪','手枪','手枪2','双枪']){
   const f=e.fixture(mode);const b0=matrix(f.man.枪),b1=mode==='双枪'?matrix(f.man.枪2):null;
   f.man.prepareStandardShotPose('上射击');check(f.man.__gunPoseProbe.ready,'up pose ready '+mode);check(matrix(f.man.枪).some((x,i)=>Math.abs(x-b0[i])>1e-6),'primary changes');
   if(mode==='双枪'){
    eq(matrix(f.man.枪2),b1,'primary does not cancel secondary pose');const before=matrix(f.man.枪);f.man.prepareStandardShotPose('下射击2');eq(matrix(f.man.枪),before,'secondary does not cancel primary pose');
    near(f.rig._angles[0],f.rig._profile.keyboardAngles[0][1]);near(f.rig._angles[1],f.rig._profile.keyboardAngles[1][2]);
   }else{
    const a=f.rig._arms[0],b=f.rig._arms[1];near(a.solution.wristX-b.solution.wristX,a.target.wx-b.target.wx,'same rigid gun grip x');near(a.solution.wristY-b.solution.wristY,a.target.wy-b.target.wy,'same rigid gun grip y');
   }
   const stable=matrix(f.man.枪);for(let i=0;i<20;i++)f.rig.syncPose();eq(matrix(f.man.枪),stable,'no accumulated matrix drift');
   const armBefore=matrix(f.man.nearUpper);delete f.man.farHand;f.man.prepareStandardShotPose('下射击');eq(matrix(f.man.nearUpper),armBefore,'missing far part cannot half-commit near arm');check(!f.man.__gunPoseProbe.ready,'missing part closes fire gate');
  }
 });
 test('cross-review grid: 10080 four-mode/profile/angle/recoil boundary poses',()=>{
  let count=0,valid=true;
  for(const mode of ['长枪','手枪','手枪2','双枪'])for(const profile of [undefined,'compact']){
   const f=e.fixture(mode,{__gunPoseProfile:profile}),r=f.rig;
   for(let a=-30;a<=30;a+=3)for(let b=-30;b<=30;b+=15)for(const back0 of [0,5,15,20])for(const back1 of [0,5,15]){
    r._angles[0]=a;r._angles[1]=b;r._recoil[0].back=back0;r._recoil[1].back=back1;
    r._recoil[0].pitch=-Math.min(back0/4,5);r._recoil[1].pitch=-Math.min(back1/4,5);
    r.syncPose();count++;valid=valid&&f.man.__gunPoseProbe.ready&&matrix(f.man.枪).every(Number.isFinite);
   }
  }
  check(valid&&count===10080,'all source boundary poses are reachable and finite, no claim of visual quality');
  const f=e.fixture('长枪'),before=matrix(f.man.nearUpper);f.rig._arms[1].lower=0;f.rig.syncPose();
  check(!f.man.__gunPoseProbe.ready&&!f.man.__gunAimBasis.valid,'failed shared solve revokes both pose and aim basis');eq(matrix(f.man.nearUpper),before,'failed solve commits no partial matrix');
 });
 test('receipt authority, same-frame multi-emission, zero allocations from resampling, pause',()=>{
  const f=e.fixture(),u=f.unit,m=f.man,r=f.rig,t=m.__gunPoseToken;
  m.commitGunPoseShot('手枪',u.手枪,t,9);near(r._recoil[0].back,5,'pellets one emission impulse');near(r._recoil[1].back,0,'other lane unchanged');
  m.commitGunPoseShot('手枪',u.手枪,t,1);m.commitGunPoseShot('手枪2',u.手枪2,t,1);near(r._recoil[0].back,10);near(r._recoil[1].back,5);
  const commits=r._recoil[0].commits;m.commitGunPoseShot('手枪',u.手枪,{},1);m.commitGunPoseShot('长枪',u.长枪,t,1);m.commitGunPoseShot('手枪',{},t,1);m.commitGunPoseShot('手枪',u.手枪,t,0);eq(r._recoil[0].commits,commits,'all bad evidence rejected');
  eq(m.__gunPoseProbe.commits,3,'probe reports actual accepted transactions');eq(m.__gunPoseProbe.projectiles,11,'probe keeps actual projectile evidence');
  f.tick();const steps=m.__gunPoseProbe.advances,matrices=e.matrices(),stride=r._walkFrame;
  for(let i=0;i<30;i++){r.tick();m.prepareStandardShotPose('上射击');}
  eq(m.__gunPoseProbe.advances,steps,'once per active tick');eq(r._walkFrame,stride,'per shot never advances stride');eq(e.matrices(),matrices,'no new explicit Matrix in warm resample');
  c._root.暂停=true;f.tick();eq(m.__gunPoseProbe.advances,steps,'pause does not advance');m.prepareStandardShotPose('射击');check(!m.__gunPoseProbe.ready,'pause closes readiness');c._root.暂停=false;
 });
 test('reload owns author matrices, rest stance, backward gait and continuous long-gun basis',()=>{
  const f=e.fixture(),m=f.man,r=f.rig;const before=matrix(m.枪);
  m.换弹标签=true;m.startReloadPose('主手换弹匣');eq(m.lastLabel,'空闲','no timeline jump');r.syncPose();
  matrix(m.枪).forEach((v,i)=>near(v,before[i],'entry starts at rendered grip'));check(!m.__gunPoseProbe.ready,'reload closes pose');
  c.ReloadManager.cancelReload(m,true);r.syncPose();check(m.__gunPoseProbe.ready,'reacquires after reload');
  m.prepareStandardShotPose('射击');
  f.unit.格斗架势=false;r.syncPose();near(m.nearThigh._matrix.tx,c.PlayerGunPoseProfile.lower().bind[3][4],'a stale stance flag cannot relax the legs alone');
  c._root.帧计时器.当前帧数+=43;r.syncPose();eq(m.__gunPoseProbe.restPhase,1,'lower both hands together');
  c._root.帧计时器.当前帧数+=13;r.syncPose();near(m.nearThigh._matrix.tx,c.PlayerGunPoseProfile.get('双枪').relax[1][1][3][4],'intact relaxed lower stance');
  f.unit.状态改变('双枪行走');f.unit.移动射击倒退=true;f.tick();eq(r._walkFrame,21,'backward walk uses previous author sample');
  const long=e.fixture('长枪');check(long.man.__gunAimBasis.valid,'live bore identity available');c.goal=-17.3;long.man.prepareStandardShotPose('射击');near(long.rig._arms[0].angle,-17.3*Math.PI/180,'continuous via common sample');c.goal=NaN;
 });
 test('fractional moving reload, one physical container, original event positions',()=>{
  for(const mode of ['长枪','手枪','手枪2','双枪']){
   const f=e.fixture(mode),m=f.man,r=f.rig,u=f.unit,commits=[],sounds=[];
   m.换弹匣=m.主手换弹匣=m.副手换弹匣=()=>commits.push(m.__gunPoseProbe.reloadPosition);
   m.__reloadSounds.gotoAndStop=id=>sounds.push(id);
   u.状态改变(mode+'行走');
   m.换弹标签=true;r.startReload(mode==='双枪'?'主手换弹匣':'换弹匣');
   m.reloadBurden=200;
   const start=m.__reloadDriver.position;
   f.tick();f.tick();near(m.__reloadDriver.position,start+0.5,'fractional step');
   c._root.暂停=true;f.tick();c._root.暂停=false;
   near(m.__reloadDriver.position,start+0.5,'held on pause');
   for(let step=0;step<160&&m.换弹标签;step++){
    const at=m.__reloadDriver.position;
    r.syncPose();r.syncPose();eq(m.__reloadDriver.position,at,'resample does not advance');
    check(!m.__gunPoseProbe.ready&&u.man===m,'no firing or replacement');
    f.tick();
   }
   eq(commits,mode==='双枪'?[76,100]:mode==='长枪'?[74]:[72],'authored commits');
   eq(sounds.length,mode==='双枪'?4:3,'audio exactly once');
   check(!m.换弹标签&&m.lastLabel==='空闲'&&m.__gunPoseProbe.ready,'recovers from reload');
  }
 });
 test('accepted exits/equipment changes retire; late old callbacks cannot own successor',()=>{
  const f=e.fixture(),u=f.unit,old=f.man,token=old.__gunPoseToken,callback=old.commitGunPoseShot,unload=old.onUnload;
  const count=u.__persistentGunAttachCount;u.手枪={name:'replaced'};u.状态改变('双枪站立');check(u.man!==old,'same labels rebuild on item identity change');eq(u.__persistentGunAttachCount,count+1);check(token.retired,'old identity retired');
  const fresh=u.man,newToken=fresh.__gunPoseToken;callback('手枪',u.手枪,token,1);unload();eq(u.man,fresh);eq(u.__persistentGunToken,newToken);check(fresh.__gunPoseProbe.ready,'new hooks survive old unload');
  u.状态改变('双枪跑');check(newToken.retired,'run exits persistent family');check(u.man===undefined||u.man.__gunPoseToken!==newToken,'dynamic man removed');
  u.状态改变('双枪站立');check(u.man.__gunPoseToken!==newToken,'return gets new generation');
  const g=e.fixture();g.unit.手枪={name:'silent replacement'};g.man.prepareStandardShotPose('射击');check(!g.man.__gunPoseProbe.ready,'silent item replacement cannot shoot old pose');
 });
 test('missing native linkage falls back once without polling/reattach loop',()=>{
  c.missing=true;const f=e.fixture();eq(f.unit.__gunRigUnavailable,true);eq(f.unit.lastLabel,'双枪站立');const before=c.attachCount;
  f.unit.状态改变('双枪行走');f.unit.状态改变('双枪站立');eq(c.attachCount,before,'no retry');c.missing=false;
 });
 test('closed holders stay closed across refresh; inactive refs and actual knife skin slots',()=>{
  const f=e.fixture('双枪'),u=f.unit,m=f.man,manager=c.DressupReferenceManager;
  check(u.手枪_引用===m.枪.枪.装扮&&u.手枪2_引用===m.枪2.枪.装扮,'both active canonical writers');
  check(!m.holsterPrimary.枪._visible&&!m.holsterSecondary.枪._visible,'dual holsters hidden');
  manager.setPersistentRoleVisible(u,'heldPrimary',false);eq(u.手枪_引用,undefined);check(!m.枪.枪._visible,'closed');
  u.手枪_装扮='replacement';manager.refreshAll(u,'手枪_装扮');eq(u.手枪_引用,undefined);check(!m.枪.枪._visible,'closed refresh not reopened');eq(m.枪.枪.装扮.linkage,'replacement');
  manager.setPersistentRoleVisible(u,'heldPrimary',true);eq(u.手枪_引用,m.枪.枪.装扮);check(m.枪.枪._visible,'reopen current skin');
  manager.setPersistentRoleVisible(u,'holsterPrimary',true);check(u['手枪_引用#holsterPrimary']===m.holsterPrimary.枪.装扮,'explicit nonactive ref');check(u.手枪_引用===m.枪.枪.装扮,'holster cannot steal active canonical');
  const blade2=e.holder(m.body,u,'刀2_引用','blade2');const blade3=e.holder(e.clip('sheathPart',m),u,'刀3_引用','sheath');
  eq(u.dressupRegistry['刀2_引用#bladeSecondary@装扮'].skinKeyName,'刀2_装扮');eq(u.dressupRegistry['刀3_引用#bladeSheath@装扮'].skinKeyName,'刀3_装扮');
  u.刀2_装扮='changed2';u.刀3_装扮='changed3';manager.refreshAll(u,'刀2_装扮');manager.refreshAll(u,'刀3_装扮');eq(blade2.装扮.linkage,'changed2');eq(blade3.装扮.linkage,'changed3');
  manager.setPersistentRoleVisible(u,'heldPrimary',false);f.man.prepareStandardShotPose('射击');check(!m.__gunPoseProbe.ready,'closed active role fails ready');
 });
 test('deferred ready identity rejects stale/closed placements; Cowboy scale refresh preserved',()=>{
  const f=e.fixture('长枪'),u=f.unit;u._parent={};u.syncRefs['长枪_引用:ready']=true;
  const h=f.man.枪.枪;h.__dressupSkinScaleX=-80;h.__dressupSkinScaleY=80;c.DressupReferenceManager.refreshAll(u,'长枪_装扮');const old=h.装扮;
  near(old._xscale,-80);near(old._yscale,80);const oldCallback=old.onLoad;c.DressupReferenceManager.refreshAll(u,'长枪_装扮');const fresh=h.装扮;u.published=[];
  oldCallback.call(old);eq(u.published.length,0,'late old ready rejected');oldCallback.call(fresh);eq(u.published.length,0,'old callback rebound to new skin cannot steal identity');fresh.onLoad();eq(u.published,['长枪_引用:ready'],'current ready accepted');
  c.DressupReferenceManager.setPersistentRoleVisible(u,'heldPrimary',false);u.published=[];fresh.onLoad();eq(u.published.length,0,'closed ready rejected');
 });
 test('landing initializer takes the actor from the receiving man even under another timeline',()=>{
  const src=fs.readFileSync(path.join(ROOT,'scripts/逻辑/单位函数/单位函数_lsy_主角射击函数.as'),'utf8');
  const ctx={_root:{主角函数:{}},_parent:{攻击模式:'空手'},ShootInitCore:{}};
  const source=src.slice(src.indexOf('_root.主角函数.初始化长枪射击函数 ='),src.indexOf('// 固定骨架的混合武器入口'));
  vm.runInNewContext(shape(source).source,ctx);
  for(const [mode,method] of Object.entries({长枪:'initLongGun',手枪:'initPistol',手枪2:'initPistol2',双枪:'initDualGun'})){
   const f=e.fixture(mode),u=f.unit;
   u.状态改变('空手跳');
   const old=e.clip('man',u);
   u.状态改变(mode+'站立');
   check(u.man!==old && u.man.__gunPoseProbe.ready && !u.__gunRigUnavailable,'landing '+mode);
   let calls=0;
   ctx.ShootInitCore[method]=(man,unit)=>{calls++;check(man===u.man && unit===u,'live owner '+mode);};
   ctx._root.主角函数['初始化'+mode+'射击函数'].call(u.man);
   eq(calls,1,'one initialization '+mode);
  }
 });
 test('tracked native class/source BOM and syntax port',()=>{
  for(const p of [SHOOT+'PersistentGunRig.as',SHOOT+'PlayerGunPoseProfile.as',SHOOT+'PersistentGunNativeTest.as',ROUTE+'PersistentGunMan.as']){
   const bytes=fs.readFileSync(path.join(ROOT,p));check(bytes.subarray(0,3).equals(Buffer.from([239,187,191])),'BOM '+p);
   new vm.Script(shape(bytes.toString('utf8').replace(/^\uFEFF/,'')).source);checks++;
  }
 });
 test('existing ContainerSpecTest and StateTransitionPlanTest method bodies remain compatible',()=>{
  const before=e.rt.logs.length;
  for(const name of ['ContainerSpecTest','StateTransitionPlanTest']){
   e.rt.load(ROUTE+name+'.as');check(c[name].runAll(),'existing '+name);
  }
  check(!e.rt.logs.slice(before).some(s=>s.includes('[FAIL]')),'legacy test suites have no failed assertion');
 });
 const negatives=[];
 for(const [name,mutate,prove] of [
  ['remove dynamic retention',(s,p)=>p.endsWith('StateTransitionPlan.as')?s.replace('plan.removeDynamicMan = false;','plan.removeDynamicMan = true;'):s,env=>{const f=env.fixture(),m=f.man;f.unit.状态改变('双枪行走');assert.equal(f.unit.man,m);} ],
  ['lose receipt token',(s,p)=>p.endsWith('PersistentGunRig.as')?s.replace(' || expected !== _token',''):s,env=>{const f=env.fixture();f.man.commitGunPoseShot('手枪',f.unit.手枪,{},1);assert.equal(f.rig._recoil[0].commits,0);} ],
  ['reopen hidden role on refresh',(s,p)=>p.endsWith('DressupReferenceManager.as')?s.replace('placement && placement.enabled === false','false'):s,env=>{const f=env.fixture();env.c.DressupReferenceManager.setPersistentRoleVisible(f.unit,'heldPrimary',false);env.c.DressupReferenceManager.refreshAll(f.unit,'手枪_装扮');assert.equal(f.man.枪.枪._visible,false);} ]
  ,['replace authored keyboard angles with uniform +/-30',(s,p)=>p.endsWith('PersistentGunRig.as')?s.replace('_profile.keyboardAngles[hand][direction]','(direction==1 ? -30 : (direction==2 ? 30 : 0))'):s,env=>{const f=env.fixture('长枪');f.man.prepareStandardShotPose('上射击');assert.ok(Math.abs(f.rig._angles[0]+20.089386281799293)<1e-6);} ]
 ]){let caught=false;try{prove(environment(mutate));}catch(error){if(error.code!=='ERR_ASSERTION')throw error;caught=true;}check(caught,'negative control '+name);negatives.push({name,status:'caught'});}
 const sources=e.rt.sources.filter(x=>x.path.startsWith(BASE)&&!x.path.includes('/Buff/'));
 const report={suite:'cfn-107-persistent-production-source',passed:true,checks,cases,negativeControls:negatives,sources,
  evidence:'Original production AS2 bodies via the existing #396 source executor. Attach, initializer, Matrix and MovieClip APIs are explicit test ports.',
  unverified:['CS6 compile and actual child load order','AVM1 same-path reference rebinding','native matrix/layer occlusion and reload audio/frame commit','FP20 latency, frame-time percentiles and allocations hidden in transform.matrix']};
 if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
module.exports={environment};
