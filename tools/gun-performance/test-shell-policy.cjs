'use strict';
// Load the actual AS2 emitter with instrumented clip pools, scheduling and FX.
// This checks policy and call routing, without claiming eligibility of unrelated
// projectile types, final pixels, audio, or native scheduling.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const scripts=path.resolve(__dirname,'../../scripts');
const {c,install,atlas}=require('./test-series-motion.cjs');
install();
const cases=c.GunCasePolicy;
const file=path.join(scripts,'类定义/org/flashNight/arki/bullet/BulletComponent/Shell/ShellSystem.as');
const content=fs.readFileSync(file,'utf8');
const text=content.slice(content.indexOf('{',content.indexOf('class org.'))+1,content.lastIndexOf('}'))
    .replace(/#include "\.\.\/macros\/FLAG_VERTICAL.as"/g,()=>fs.readFileSync(path.join(scripts,'macros/FLAG_VERTICAL.as'),'utf8'))
    .replace(/\b(private|public) static /g,'')
    .replace(/:(Number|Void|Boolean|Object|String|Function|MovieClip|Array|ObjectPool|EnhancedCooldownWheel|BaseRandomNumberEngine)\b/g,'');
assert(!text.includes('#include'));
const world={_xscale:100,_x:0,_y:0,globalToLocal(){}};
const root={_agentHarnessActive:true,帧计时器:{当前帧数:302},gameworld:world,暂停:false};
const nativeCalls=[],queue=[],stock={real:{弹壳:'brass',myX:10,myY:5}};
const renders={CombatFxBridge:{
    consumeShellWithoutProjection:()=>false,
    tryShell(...args){nativeCalls.push(args);return true;}
},VisualRandom:{eventSeed:()=>0,getEngine:()=>({randomFloat:(a,b)=>(a+b)/2,randomFloatOffset:()=>0})},
 WorkerProjectionPolicy:{isNone:()=>false}};
const schedule={I(){return this;},addGameFrameTask(f,d,args){queue.push({f,d,args});return 1;}};
const shell=new Function('org','EnhancedCooldownWheel','_root','Stage','maps',text+
    '\nshellMap=maps;initialized=true;isUpdateLoopRunning=true;maxShellCount=128;'+
    'shellPools={brass:{getObject:()=>({swapDepths(){}})}};return {launchShell,releaseHeld,activeShells,caseInfo,updateAllShells,limit:n=>maxShellCount=n};')(
    {flashNight:{arki:{render:renders}}},schedule,root,{width:1400,height:900},stock);
function sample(name,side=1){
 const key=Object.keys(atlas).find(id=>id.slice(5)===name);assert(key,name);
 const def=atlas[key],slot=def.identity.slotUse,art=c.GunAtlasPilot.get(key);
 const owned={},man={__gunPoseToken:{},子弹属性:{}};
 const hero=man._parent={_parent:world,man,攻击模式:slot,_xscale:100*side,[slot]:owned};
 const skin=hero[slot+'_引用']={_parent:{},localToGlobal(p){p.x=555+side*p.x*.32;p.y=315+p.y*.32;}};
 man.枪={枪:{装扮:skin}};
 const rig=skin.__gunParts={modSlot:slot,modOwner:owned,skin,profile:art,id:key,caseArt:cases.get(key)};
 const fire=(bullet={},props=man.子弹属性)=>shell.launchShell({子弹种类:'real',flags:0,...bullet},450,370,hero._xscale,false,hero,props,null);
 return {fire,hero,rig,slot,skin,man};
}
const table=Object.entries(atlas);
const no=table.filter(([k,d])=>d.classification.shellEjectionTiming==='none');
for(const [k] of no){
 const x=sample(k.slice(5));x.fire();assert.equal(x.rig.casesBlocked,1,k);assert(!x.rig.cases && !x.rig.portSamples);
}
assert.equal(nativeCalls.length+queue.length+shell.activeShells.length,0);
for(const [k,d] of table){
 const art=cases.get(k);
 if(!art || art.silent) continue;
 assert.equal(art.kind,d.gameplayFlags.bullet);
 assert.equal(shell.caseInfo(art.kind,{caseArt:art}).弹壳,art.弹壳);
 assert(!shell.caseInfo('unknown',{caseArt:art}));
 assert.equal(shell.caseInfo('real',{caseArt:art}),stock.real);
}
const rifle=sample('毛瑟98k');
rifle.fire({子弹种类:'精制普通子弹',noShell:true});assert(!queue.length);
rifle.fire({子弹种类:'精制普通子弹'});assert.equal(queue.length,1);const paid=queue.shift();
assert.equal(paid.d,5);paid.f(...paid.args);
assert.equal(nativeCalls[0][0],'步枪弹壳');
rifle.fire({子弹种类:'精制普通子弹'});const old=queue.pop();rifle.hero[rifle.slot]={};old.f(...old.args);
assert.equal(nativeCalls.length,1,'old hand leaked');
sample('白火铳').fire({},{});assert.equal(nativeCalls.length,2,'secondary template affected');
for(const dir of [1,-1]){
 const x=sample('M134',dir);x.fire();assert(x.rig.portDown>0.99);
 const y=shell.activeShells.at(-1);
 assert(y.垂直速度>5 && y.水平速度*dir>0);
}
const held=sample('Six12-Matryoshka');
for(let i=0;i<12;i++)held.fire();assert.equal(held.rig.cases,12);
const start=shell.activeShells.length;
shell.releaseHeld(held.hero,held.rig);shell.releaseHeld(held.hero,held.rig);
assert.equal(held.rig.cases,0);
assert.equal(shell.activeShells.length-start,12);
assert(shell.activeShells.slice(start).every(q=>q.垂直速度>0&&q.垂直速度<4));
assert.equal(nativeCalls.length,2);
{
 // If a second drum is sampled, its moving feed wins over the first
 // cylinder and over the loading prop, which is still in the hand.
 const x=sample('Six12-Matryoshka');
 x.fire();x.rig.cylinder={_visible:true,_x:-90,_y:-19};
 const gate={x:67,y:13};
 shell.releaseHeld(x.hero,x.rig,gate);
 const spent=shell.activeShells.at(-1);
 assert(Math.abs(spent._x-(555+67*.32))<.01 && Math.abs(spent._y-(315+13*.32))<.01);
}
{
 const guitar=sample('吉他喷火器');
 const kind='加强普通子弹';
 stock[kind]={弹壳:'加强弹壳',myX:60,myY:0};
 const {rig,hero,skin}=guitar;
 const ref={rockAlive:true,自机:hero,rockItem:hero.长枪,weaponMode:'机枪'};
 hero.__rockQueenRefs={guitar:ref};skin.动画={_currentframe:13};
 guitar.fire({子弹种类:kind});
 assert.equal(nativeCalls.length,3);
 assert.equal(nativeCalls[2][0],'加强弹壳');
 assert.equal(rig.caseDisplay,'加强弹壳');
 for(const patch of [{rockAlive:false},{自机:{}},{rockItem:{}},{weaponMode:'喷火器'}]){
   hero.__rockQueenRefs.guitar={...ref,...patch};
   guitar.fire({子弹种类:kind});
   assert.equal(rig.caseDisplay,'none');
 }
 hero.__rockQueenRefs.guitar=ref;
 guitar.fire({子弹种类:'real'});skin.动画._currentframe=15;guitar.fire({子弹种类:kind});
 assert.equal(nativeCalls.length,3,'wrong mode or shared projectile created a casing');
 assert.equal(rig.casesBlocked,6);
}
assert.equal(held.rig.spawnedCases,12);
const mirror=sample('Six12-Matryoshka',-1);
for(let i=0;i<12;i++)mirror.fire();
shell.limit(shell.activeShells.length+10);
shell.releaseHeld(mirror.hero,mirror.rig);
assert.equal(mirror.rig.caseReleaseCount,12);
assert.equal(mirror.rig.spawnedCases,10);
const state=()=>shell.activeShells.map(q=>[q._x,q._y,q.存活帧,q.水平速度,q.垂直速度]);
const beforePause=state();
root.暂停=true;
for(let j=0;j<60;j++)shell.updateAllShells();
assert.deepEqual(state(),beforePause);
root.暂停=false; shell.updateAllShells();
assert(shell.activeShells.every((s,i)=>s._y>beforePause[i][1] && s.存活帧>beforePause[i][2]));
console.log('PASS',JSON.stringify({profiles:table.length,suppressed:no.length,spilled:held.rig.spawnedCases,
  budget:mirror.rig.spawnedCases,delayed:paid.d,pause:60}));

