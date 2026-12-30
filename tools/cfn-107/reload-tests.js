'use strict';
// Production AS2 event controller, both adapters and ReloadManager. Flash
// placements, inventory IO, skill policy and the host pointer are test ports.
const assert=require('node:assert/strict');
const {environment}=require('./persistent-tests');
const cowboy=require('./rig-tests');
const e=environment(),c=e.c,r=c._root,R=c.ReloadManager;
let checks=0,cases=0;
function ok(v,m){checks++;assert.ok(v,m);}
function eq(a,b,m){checks++;assert.deepEqual(a,b,m);}
function run(label,body){body();cases++;console.log('PASS',label);}
const modes=['长枪','手枪','手枪2','双枪'];
function make(mode,opts={}){
 const f=e.fixture(mode),m=f.man,u=f.unit,driver=m.__reloadDriver;
 r.控制目标=u._name;r.暂停=false;
 u.被动技能={枪械师:{启用:!!opts.gs,等级:10}};
 u.动作A=u.动作B=u.动作C=false;
 c.TargetCacheManager.findHero=()=>u;
 c.LongGunSubWeaponCore.hasSubweapon=()=>false;
 c.LongGunSubWeaponCore.isManualReloadRequest=()=>!!opts.manual;
 c.LongGunSubWeaponCore.isLinkedReloadRequest=()=>!!opts.link;
 c.LongGunSubWeaponCore.getManualReloadBurden=()=>80;
 c.LongGunSubWeaponCore.clearReloadRequest=()=>{};
 c.ShootCore.stopForReload=()=>{};
 const hits=[],audio=[],shots=[];
 m.__reloadSounds.gotoAndStop=id=>audio.push([m.__gunPoseProbe.reloadPosition,id]);
 m.换弹匣=m.主手换弹匣=m.副手换弹匣=()=>hits.push([m.dualReloadWeaponType||mode,m.__gunPoseProbe.reloadPosition]);
 m.开始射击=m.主手开始射击=()=>shots.push('main');
 m.副手开始射击=()=>shots.push('second');
 const step=(n=1)=>{for(let i=0;i<n;i++)f.tick();};
 const start=(off=false)=>{
  R.beginReloadInput(m,u);R.bumpReloadGeneration(m);
  m.换弹标签=true;m.startReloadPose(mode==='双枪'?(off?'副手换弹匣':'主手换弹匣'):'换弹匣');
 };
 return {f,m,u,driver,hits,audio,shots,step,start};
}
for(const mode of modes)run(mode+' original rate controller vs fractional event cursor',()=>{
 const plan=c.GunReloadData.schedule(mode);
 for(const amount of [20,45,65,83,100,125,150,200,315]){
  for(const section of plan.sections){
   const {m,u,driver,step,start,hits,audio}=make(mode);
   start(section.start===77);
   m.reloadBurden=amount;
   const old={_parent:u,_currentframe:section.start,换弹标签:true,reloadFrameControlRequest:true,
    reloadAudioFrames:section.audio,reloadBurden:amount,reloadFrameProgress:0,reloadEndFrame:section.limit,
    stop(){},nextFrame(){this._currentframe++;},gotoAndPlay(i){this._currentframe=i;}};
   for(let i=0;old._currentframe<section.limit&&i<180;i++){
    R.controlReloadFrameRate(old);step();
    eq(driver.frameIndex,old._currentframe,mode+' rate='+amount+' tick='+i);
    ok(!m.reloadFrameControlRequest&&!m.reloadFrameControlActive,'no hijack');
   }
   for(let i=0;i<50&&driver.frameIndex<section.commit;i++)step();
   eq(hits,[[mode==='双枪'?(section.start===77?'手枪2':'手枪'):mode,section.commit]],'one commit');
   eq(audio.map(v=>v[0]),Array.from(section.audio),'each cue once');
   R.cancelReload(m,true);
  }
 }
});
run('cancelling at a cue and restarting the same palette slot replays it exactly once',()=>{
 for(const mode of modes) for(const off of mode==='双枪'?[false,true]:[false]){
  const {m,u,driver,start,step,hits}=make(mode);
  const bank=m.__reloadSounds,heard=[],visits=[];
  bank._currentframe=1;
  bank.gotoAndStop=function(slot){
   if(this._currentframe===slot)return; // A stopped AVM1 timeline skips an identical destination.
   this._currentframe=slot;visits.push(slot);
   if(slot!==1)heard.push([m.__gunPoseProbe.reloadPosition,slot]);
  };
  const section=c.GunReloadData.schedule(mode).sections[off?1:0];
  const first=section.audio[0],key=(mode==='双枪'&&!off)?6:2;
  for(let cycle=1;cycle<=2;cycle++){
   start(off);
   for(let i=0;i<75&&driver.frameIndex<first;i++)step();
   eq(driver.frameIndex,first,'first sound is a clock pin');
   eq(heard.length,cycle,'new generation must reach the sound service');
   eq(heard[cycle-1],[first,key],'first sound after cancellation');
   driver.advance(r.帧计时器.当前帧数);
   r.暂停=true;
   try {step(3);} finally {r.暂停=false;}
   eq(heard.length,cycle,'same tick and pause are silent');
   eq(hits,[],'no ammo committed by cue or interruption');
   R.cancelReload(m,true);
  }
  eq(visits,[key,1,key],'only a repeated slot uses the silent reset frame');
 }
});
run('quick reload, rifle burden, linked and manual launcher',()=>{
 for(const mode of modes){
  const x=make(mode,{gs:true});x.start();
  eq(x.m.reloadBurden,mode==='双枪'?53:66,'maintained gunslinger scaling');
 }
 for(const option of ['link','manual','ordinary']){
  const x=make('长枪',{[option]:true});x.u.长枪属性.reloadPenalty=50;x.start();
  eq(x.m.reloadBurden,option==='link'?230:option==='manual'?80:150,'subweapon '+option);
 }
});
run('one hand may end early, start off-hand directly or reload in sequence',()=>{
 for(const off of [false,true])for(const early of [false,true]){
  const x=make('双枪'),{m,step,start,hits}=x;
  if(early){const fn=m.主手换弹匣;m.主手换弹匣=m.副手换弹匣=()=>{fn();R.redirectReload(m,'换弹结束');};}
  start(off);step(85);
  eq(hits,off?[['手枪2',100]]:early?[['手枪',76]]:[['手枪',76],['手枪2',100]],'ordered hands');
  ok(!m.换弹标签,'end restored');
 }
});
run('held buttons, fresh interrupt, no ammo, stale callbacks and weapon identity',()=>{
 for(const mode of modes){
  const x=make(mode),{m,u,step,start,hits,shots}=x,slot=mode==='双枪'?'手枪':mode;
  u.动作A=true;start();const old=m.结束换弹;step(5);
  ok(m.换弹标签,'held trigger cannot cancel its own reload');
  u.动作A=false;step();u[slot].value.shot=u[slot+'弹匣容量'];u.动作A=true;step();
  ok(m.换弹标签,'empty shot cannot interrupt');
  u.动作A=false;step();u[slot].value.shot=1;u.动作A=true;step();
  eq(shots,['main'],'fresh interrupt');eq(hits,[],'no spend before insertion');
  u.动作A=false;start();old.call(m);ok(m.换弹标签,'prior generation cannot end later reload');
  u[slot].value={shot:1};step();ok(!m.换弹标签,'changed weapon cancels');
  step(60);eq(hits,[],'old request never replayed');
 }
});
run('opposite hand may interrupt held primary, no delayed spend',()=>{
 const {m,u,start,step,hits,shots}=make('双枪');
 u.动作A=true;start();step(3);u.动作B=true;step();step(68);
 eq(shots,['second']);eq(hits,[]);ok(!m.换弹标签);
});
run('tube gate loops, stops on release, and never repeats full magazine',()=>{
 const ammo=c.WeaponAmmoRuntime;
 const saved=R.updateAmmoDisplay;
 R.updateAmmoDisplay=()=>{};
 c.ItemUtil={getTotal:()=>5};
 c.org.flashNight.arki.scene.Cf6SoldierSignals.reloadCommitted=()=>{};
 r.soundEffectManager={playSound(){}};
 ammo.ensure=()=>({});ammo.missing=(u,slot)=>u[slot].value.shot;
 ammo.fillRounds=(u,slot,n)=>{const loaded=Math.min(u[slot].value.shot,n);u[slot].value.shot-=loaded;return loaded;};
 try{
  for(const mode of modes)for(const held of [true,false]){
   const {m,u,step,start}=make(mode),slot=mode==='双枪'?'手枪2':mode;
   u[slot+'属性'].reloadType='tube';u[slot+'弹匣容量']=8;
   u[slot].value.shot=held?8:3;u.动作C=held;
   m.换弹匣=m.副手换弹匣=()=>ok(m.perRoundReload,'commit skips magazine on tube');
   start(mode==='双枪');
   const initial=u[slot].value.shot;
   for(let j=0;j<60&&u[slot].value.shot===initial;j++)step();
   eq(u[slot].value.shot,initial-1,'first gate only');
   u.动作C=false;step(120);
   eq(u[slot].value.shot,held?7:0,'held-selection cancellation vs automatic top-up');
   ok(!m.换弹标签,'tube ends');
  }
 }finally{R.updateAmmoDisplay=saved;}
});
run('pointer needs a fresh admitted click, keeps hands independent and leaves pistol K to commands',()=>{
 const old=c.TacticalAimController;
 const base='scripts/类定义/org/flashNight/arki/';
 e.rt.load(base+'unit/Action/Shoot/TacticalAimController.as');
 const actual=c.TacticalAimController;
 c.TacticalAimController=old;
 c._root.快捷技能栏1='战术目镜';
 c._root.gameworld.__stageReturnWorldIdentity={};
 const point={trigger:1,secondary:0,lastReleaseSequence:0};
 c.ServerManager={instance:{sampleWorldAim(owner,world,p){Object.assign(p,point);return !!point.valid;}}};
 old.reloadPointer=actual.reloadPointer.bind(actual);old.equipped=actual.equipped;
 old.driveMouse=()=>{};
 for(const mode of modes){
  const x=make(mode),{u,m,step,start}=x;
  u.被动技能.战术目镜={等级:1,启用:true};u.hp=10;
  const session=u.__tacticalAimSession={pointer:{lastReleaseSequence:0},pointerOwner:{},mouseEquipped:true,mode,
    trigger:true,poseToken:m.__gunPoseToken,world:r.gameworld.__stageReturnWorldIdentity,
    weapon:u[mode==='双枪'?'手枪':mode],otherWeapon:u.手枪2};
  point.valid=true;point.trigger=1;point.secondary=0;
  start();step(4);ok(m.换弹标签,'held mouse');
  point.valid=false;point.trigger=0;step();point.valid=true;point.trigger=1;step();
  ok(m.换弹标签,'transport gap does not synthesize a second click');
  point.secondary=1;step();
  if(mode==='双枪')ok(!m.换弹标签,'right hand interrupts independently');
  else{
   ok(m.换弹标签,'unsupported right cannot cancel reload as a shot');
   point.trigger=0;step();point.trigger=2;step();ok(!m.换弹标签,'new left tap interrupts');
   eq(session.manualValid,false,'a reload supplies no shot projection');
  }
 }
});
run('cowboy rifle same driver, one native-indexed commit and exact exit',()=>{
 const {fixture}=cowboy.environment(),x=fixture();
 x.man.换弹标签=true;x.man.startReloadPose('换弹匣');
 x.tick(20);eq(x.reloads(),[0,0]);x.tick();eq(x.reloads(),[1,0]);x.tick(5);eq(x.reloads(),[1,1]);
});
run('combat load: snapshot survives redirects, per-hand RP, legacy single pistol and cancellation',()=>{
 const close=(actual,want)=>ok(Math.abs(actual-want)<1e-7,actual+' should be '+want);
 for(const mode of modes){
  for(const weight of [96,144,192,260]){
   const {m,u,start,step,driver}=make(mode);
   u.等级=60;u.重量=weight;
   const mult=weight===96?1:weight===144?1.075:1.15;
   const hand=mode==='双枪'?'手枪':mode;
   u[hand+'属性'].reloadPenalty=50;
   if(mode==='双枪')u.手枪2属性.reloadPenalty=-17;
   start();
   close(m.reloadBurden,(mode==='长枪'||mode==='双枪'?150:100)*mult);
   const identity=m.__reloadIdentity;
   u.重量=0;
   R.bumpReloadGeneration(m);
   ok(m.__reloadIdentity===identity,'commit may not resample');
   if(mode==='双枪'){
    for(let i=0;driver.frameIndex<77&&i<90;i++)step();
    close(m.reloadBurden,83*mult);
   }
   R.cancelReload(m,true);start();
   close(m.reloadBurden,mode==='长枪'||mode==='双枪'?150:100);
   R.cancelReload(m,true);
  }
 }
 for(const option of ['link','manual','ordinary']){
  const {m,u,start}=make('长枪',{[option]:true});
  u.等级=60;u.重量=192;u.长枪属性.reloadPenalty=50;
  start();
  close(m.reloadBurden,(option==='link'?230:option==='manual'?80:150)*1.15);
  R.cancelReload(m,true);
 }
 for(const mode of ['长枪','手枪','手枪2','双枪']){
  const snap=weight=>{
   const {m,u,start}=make(mode),hand=mode==='双枪'?'手枪':mode;
   u.等级=60;u.重量=weight;u[hand+'属性'].reloadType='tube';u[hand].value.shot=2;
   start();
   const v=[m.reloadBurden,m.reloadFullBurden,m.reloadPerRoundBurden];
   R.cancelReload(m,true);return v;
  };
  const a=snap(96),b=snap(192);
  a.forEach((v,i)=>close(b[i],v*1.15));
 }
});
console.log(JSON.stringify({cases,checks,passed:true}));
