// 直接运行地图时序的可移植子集。显示、声音与结算为记录器，另用 CS6 实测装载和镜头。
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const src = name => fs.readFileSync(path.join(root, 'flashswf/movies/禁区清洗', name + '.as'), 'utf8');
const stage = fs.readFileSync(path.join(root, 'data/stages/地下2层/深入禁区.xml'), 'utf8');
const rooms = [...stage.matchAll(/<SubStage id="\d+">([\s\S]*?)<\/SubStage>/g)].map(m => m[1]);
assert.equal(rooms.length, 7);
for (const index of [4, 5]) assert(!/禁区清洗|hk-search|hk-sky/.test(rooms[index]));
const code = ['Impact', 'AirStrike', 'Glass', 'Shutter', 'Finale', 'Encounter'].map(src).join('\n')
  .replace(/:(?:MovieClip|Number|Boolean|String|Object|Function|Array|Void)\b/g, '')
  .replace(/typeof u=="movieclip"/g, 'u instanceof Unit')
  .replace(/typeof unit!="movieclip"/g, '!(unit instanceof Unit)')
  .replace(/\?\./g, '? .');
class Unit {
  constructor(world, name, x, z, extra) {
    Object.assign(this, {_parent:world, _name:name, _x:x, Z轴坐标:z, hp:5000, hp满血值:5000,
      dispatcher:{}, 是否为敌人:false, 魔法抗性:{}, label:{}}, extra);
    world[name]=this;
  }
}
function child(name,depth){
  const host=this;
  const layer=Object.assign(mc(),{_parent:host,_name:name,getDepth:()=>depth,
    removeMovieClip(){if(host[name]===this)delete host[name];}});
  return host[name]=layer;
}
const mc = () => ({_visible:true, _alpha:100, clear(){}, gotoAndStop(){}, setMask(){},
  lineStyle(){},beginFill(){},moveTo(){},lineTo(){},endFill(){},createEmptyMovieClip:child});
function trial(room, defer=false, floor=true) {
  const w = {_x:0, _y:0, _xscale:100, _yscale:100, 地图:{僵尸型敌人场上实际人数:1}};
  if(floor)w.deadbody=Object.assign(mc(),{_x:-33,_y:-80,layers:[{},null,{}],getNextHighestDepth:()=>5});
  const m = {isActive:true, spawner:{currentWave:0, count:3, getEnemyCount(){return this.count;}}};
  const player = new Unit(w, 'player', 510, 410);
  const enemy = new Unit(w, 'enemy', 530, 410, {是否为敌人:true, label:{机械:true}});
  const sounds=[], packets=[], shots=[], actions=[], focus=[];
  const r = {gameworld:w, 控制目标:'player', Xmin:50, Xmax:2618, Ymin:350, Ymax:638,
    帧计时器:{当前帧数:0}, 播放音效(v){sounds.push(v);}};
  const arki = {scene:{StageManager:{getInstance:()=>m}}, dialogue:{NativeDialogueService:{hasActiveSession:()=>false}},
    camera:{HorizontalScroller:{pushFocus(){const handle={};focus.push(handle);return handle;},
      releaseFocus(handle){assert.equal(handle,focus[0]);focus.pop();}}},
    bullet:{Factory:{BulletFactory:{createSettlementBullet:p=>p}},BulletComponent:{Queue:{BulletQueueProcessor:{
      injectHit(p,s,u){packets.push([p.魔法伤害属性,p.子弹威力,u._name]);}
    }}}}};
  const context = {_parent:w,_root:r,Unit,Stage:{width:1024,height:576},_global:{ASSetPropFlags(){},
    org:{flashNight:{arki,neur:{Event:{EventDispatcher:function(){}}}}}},
    hkShellL:mc(),hkShellR:mc(),createEmptyMovieClip:child,
    hkPlate(){},hkSeam(){},hkBezel(){},hkLight(){},hkIon(){},hkBand(){}};
  w.场景背景url=rooms[room-1].match(/<Background>([^<]+)<\/Background>/)[1];
  const parameters={};
  for(const key of ['hkRoom','hkAirOrder','hkTankOrder']){
    const value=rooms[room-1].match(new RegExp('<'+key+'>([^<]+)</'+key+'>'))[1];
    parameters[key]=key==='hkRoom'?Number(value):value;
  }
  if(!defer)Object.assign(context,parameters);
  const a=vm.runInNewContext(code+'; _parent.stageInstance0=this; this',context,{timeout:1000});
  const begin=a.hkBegin, resolve=a.hkResolve;
  Object.assign(a,{
    hkBegin(k){begin.call(a,k); actions.push([k,a.hkClock,a.hkShots.length]);},
    hkResolve(p){shots.push(p);resolve.call(a,p);},
    hkBuildShadow(){a.hkShadow=mc();},hkFlyShadow(k){a.hkShadow._visible=true;a.hkShadow._x=k;},
    hkOverflight(k){a.hkFlyShadow(k);},hkAirEnd(){if(a.hkShadow)a.hkShadow._visible=false;},
    hkArt(){a.hkArtReady=true;a.hkRidge=mc();},hkProjectSky(){},hkTankPose(){},hkPark(){},
    hkReleaseSky(){a.hkRidge=undefined;},hkRenderRays(){},hkWarn(){},hkScar(){},hkSpread(){},hkBranch(){},hkRift(){},
    hkStrafeGuide(){},hkAirBolt(){},hkAirSplash(){},
    hkGateLamp(){},hkDust(){},hkBand(){},hkGateRays(){},hkShatter(){},hkGateRuin(){a.breached=(a.breached||0)+1;}
  });
  const step = count => {for(let k=0;k<count;k++){
    r.帧计时器.当前帧数++;
    a.onEnterFrame();
    a.onEnterFrame();
  }};
  return {r,w,m,a,step,actions,shots,sounds,packets,player,enemy,focus,parameters};
}
// 复现播放器先跑外载片的首帧、再写 hkRoom 的顺序。插图不能等战斗开始才出现。
// 只给 2–4 图的 T600 配置出生通知。其余关卡和枪库仍用原声。
function dispatcher(){
  const handlers=new Map();
  return {
    subscribe(id,fn,owner){
      if(handlers.has(id))return false;
      handlers.set(id,{fn,owner});return true;
    },
    unsubscribe(id,fn,owner){
      const h=handlers.get(id);
      return h?.fn===fn && h.owner===owner && handlers.delete(id);
    },
    publish(id,...args){const h=handlers.get(id);h?.fn.apply(h.owner,args);},
    size(){return handlers.size;}
  };
}
for(const room of [1,2,3,4,5,6,7]){
  const enabled=room>=2 && room<=4;
  for(const [text] of rooms[room-1].matchAll(/<Enemy>[\s\S]*?<\/Enemy>/g)){
    assert.equal(text.includes('<publishStageEvent>true</publishStageEvent>'),
      enabled && text.includes('<Type>终结者.T600.'));
  }
  if(room===5 || room===6)continue;
  const {a,w,step,player,r,m}=trial(room);
  w.dispatcher=dispatcher();
  const spawn=(name,extra={})=>new Unit(w,name,330,430,{cf6SpawnWave:1,是否为敌人:true,
    兵种:'敌人-终结者T600纯钢骨',publishStageEvent:true,dispatcher:dispatcher(),man:{},...extra});
  const early=spawn('early');
  Object.assign(player,{兵种:early.兵种,cf6SpawnWave:1,publishStageEvent:true,是否为敌人:true,dispatcher:dispatcher()});
  step(1);
  const late=spawn('late',{兵种:'敌人-终结者T600织物伪装'});
  const others=[player,spawn('pet',{宠物属性:{}}),spawn('ally',{是否为敌人:false}),
    spawn('other',{兵种:'敌人-终结者T700'}),spawn('outside',{cf6SpawnWave:undefined}),
    spawn('ordinary',{publishStageEvent:false})];
  for(const u of [early,late,late,...others])w.dispatcher.publish('UnitSpawn',u._name);
  assert.equal(w.dispatcher.size(),Number(enabled));
  assert(others.every(u=>u.dispatcher.size()===0));
  for(const u of [early,late]){
    assert.equal(u.dispatcher.size(),Number(enabled));
    const guns=[['m134_6连发_2.wav','dz_vulcan.wav'],['re_Rifle_g36.wav','dz_rifle.wav'],
      ['re_SMG_P90.wav','dz_smg.wav'],['re_GL_M3rocket.wav','dz_tube.wav'],['',''],['缄默.mp3','缄默.mp3']];
    for(const [dry,wet] of guns){
      const base={声音:dry,子弹威力:146,角度偏移:9}, p={...base};
      const item=Object.freeze({sound:dry});
      const shoot=()=>u.dispatcher.publish('processShot',u,'长枪',null,p,item);
      shoot();shoot();
      assert.deepEqual(p,{...base,声音:enabled?wet:dry});
      u.是否为敌人=false;shoot();assert.deepEqual(p,base);
      u.是否为敌人=true;shoot();
      const prev=r.控制目标;r.控制目标=u._name;shoot();r.控制目标=prev;
      assert.deepEqual(p,base);
    }
    u.man.子弹属性={声音:guns[0][0]};u.man.子弹属性2={声音:guns[1][0]};
    u.dispatcher.publish('processShot',u,'手枪',null,u.man.子弹属性);
    u.dispatcher.publish('processShot',u,'手枪2',null,u.man.子弹属性2);
  }
  if(enabled)assert.equal(a.hkGunners.length,2);
  delete w.late;
  if(room===2){m.isCleared=true;step(1);}
  else if(room===3){m.isFailed=true;step(1);}
  else {w.stageInstance0=null;step(1);}
  if(room===2 || room===3){
    const waiting=spawn('afterCeasefire');
    w.dispatcher.publish('UnitSpawn',waiting._name);
    assert.equal(waiting.dispatcher.size(),0);
    assert.equal(w.dispatcher.size(),0);
    const tail={声音:'re_Rifle_g36.wav'};
    early.dispatcher.publish('processShot',early,'手枪2',null,tail);
    assert.equal(tail.声音,'dz_rifle.wav');
  }
  a.onUnload();
  assert.equal(w.dispatcher.size(),0);
  assert.equal(early.dispatcher.size(),0);
  assert.equal(early.man.子弹属性.声音,'m134_6连发_2.wav');
  assert.equal(early.man.子弹属性2.声音,'re_Rifle_g36.wav');
}
for(const id of [1,2,3,4,7]){
  const {a,w,step,sounds,parameters}=trial(id,true);
  const first=a.hkGate;
  assert.equal(!!first,id===7);
  if(first){
    assert(first.tunnel && first.visor && first.leaf._y===-268);
    assert.equal(first,w.deadbody.hkGate);
    assert.equal(first.getDepth(),5);
    assert.equal(first._x+w.deadbody._x,0);assert.equal(first._y+w.deadbody._y,0);
  }
  step(2);assert.equal(a.hkDoorAge,0);assert.equal(a.hkClock,0);assert.equal(sounds.length,0);
  Object.assign(a,parameters);step(1);
  assert.equal(a.hkGate,first);
  assert.equal(a.hkDoorAge,id===7?1:0);
  a.onUnload();assert.equal(w.deadbody.hkGate,undefined);
}
{
  const {a,w}=trial(7);
  const replacement=w.deadbody.hkGate;
  replacement.__dzGateOwner={};
  a.onUnload();
  assert.equal(w.deadbody.hkGate,replacement);assert(replacement._visible);
}
{
  const {a,w,step}=trial(7);
  w.stageInstance0={};step(2);
  assert.equal(w.deadbody.hkGate,undefined);
}
{
  const {a,parameters,step}=trial(7,true,false);
  assert.equal(a.hkGate,undefined);
  Object.assign(a,parameters);step(1);
  assert(a.hkGate.tunnel && a.hkGate.leaf._y===-268 && a.hkDoorAge===1);
}
for (const id of [1,2,3,4,7]) {
  const {a,r,m,w,step,actions,packets,shots}=trial(id);
  step(51);
  r.暂停=true;step(20);r.暂停=false;
  assert.equal(a.hkClock,51);
  step(3350);
  assert.equal(a.hkClock,3401);
  assert.equal(!!a.hkArtReady,id>=3);
  assert.equal(!!a.hkGate,id===7);
  assert.equal(actions[0][0],0);
  if(id===1)assert(actions.every(([kind,,n])=>kind===0&&n===0));
  if(id===2||id===3)assert.deepEqual(actions.slice(0,5).map(x=>x[0]),[0,1,3,1,3]);
  if(id>=4)assert.deepEqual(actions.slice(0,6).map(x=>x[0]),[0,1,2,3,2,4]);
  for(const [k,,count] of actions)assert.equal(count,[0,10,2,6,0][k]);
  assert.equal(packets.length>0,id!==1);
  assert(packets.every(([type])=>type==='波'));
  assert.equal(shots.length>0,id!==1);
  const ridge=a.hkRidge, total=packets.length;
  m.isCleared=true;step(150);
  assert(a.hkSettled && a.hkKind===-1 && !a.hkGlide);
  assert.equal(w.__hkHoldUntil,undefined);
  assert.equal(a.hkRidge,ridge);
  assert.equal(packets.length,total);
  a.onUnload();assert.equal(a.hkRidge,undefined);
}
// 每个动作从真实发射/落点帧取声。重复 onEnterFrame、暂停或清场均不能补发。
const offsets = (log,id) => log.filter(x=>x[1]==='dz_'+id+'.wav').map(x=>x[0]);
for(const k of [0,1,2,3,4]) {
  const {a,r,step,m}=trial(k===0?1:4);
  step(30);
  const log=[];
  let t=0;
  r.播放音效=id=>log.push([t,id]);
  a.hkBegin(k);
  const end=[88,95,270,92,222][k];
  for(t=1;t<=end;t++){
    if(t===45){
      const before=log.length;
      r.暂停=true;step(8);r.暂停=false;
      assert.equal(log.length,before);
    }
    step(1);
  }
  const frames = id=>offsets(log,id);
  if(k===0){
    assert.deepEqual(log,[[0,'dz_flyby.wav']]);
  }else if(k===1||k===3){
    assert.deepEqual(frames('flyby'),[0]);
    assert.deepEqual(frames('lock'),[17]);
    assert.deepEqual(frames('strafe'),k===1?[45,49,53,57,61]:[]);
    assert.deepEqual(frames('bolt'),k===3?[45,49,53,57,61,65]:[]);
    assert.deepEqual(frames('strike'),k===1?[54,58,62,66,70]:[57,61,65,69,73]);
    assert.deepEqual(frames('arc'),k===1?[72]:[77]);
    assert.deepEqual(frames('charge'),[]);
  }else{
    const pair=k===2;
    assert.deepEqual(frames('charge'),pair?[0,105]:[0]);
    assert.deepEqual(frames('prime'),pair?[35,139]:[35]);
    assert.deepEqual(frames('cannon'),pair?[45,61]:[]);
    assert.deepEqual(frames('pulse'),pair?[57,73]:[]);
    assert.deepEqual(frames('lance'),pair?[149]:[45]);
    assert.deepEqual(frames('trip'),pair?[257]:[207]);
    const tails=log.filter(x=>/^dz_(burn|sear)\.wav$/.test(x[1]));
    assert.deepEqual(tails,Array.from({length:pair?9:13},(_,i)=>
      [(pair?158:54)+12*i,i%2?'dz_sear.wav':'dz_burn.wav']));
    const missiles=frames('rocket');
    assert.equal(missiles.length>0,!pair);
    assert(missiles.every((v,i)=>!i || v-missiles[i-1]>=9));
    assert.deepEqual(frames('arc'),missiles.map(t=>t+6));
  }
  const count=log.length;
  m.isCleared=true;step(120);
  assert.equal(log.length,count);
}
{
  const {step,r,m}=trial(7);
  const log=[];let t=0;
  r.播放音效=id=>log.push([t,id]);
  for(t=1;t<=184;t++){if(t===75)m.isCleared=true;step(1);}
  for(const [id,frame] of Object.entries({gate:6,slam:35,prime:82,cannon:92,breach:102}))
    assert.deepEqual(offsets(log,id),[frame]);
}
for(const failed of [false,true]){
  const {step,r,m,a,sounds}=trial(4);
  step(30);a.hkBegin(4);step(82);
  m[failed?'isFailed':'isCleared']=true;sounds.length=0;
  r.暂停=true;step(5);assert.deepEqual(sounds,[]);
  r.暂停=false;step(130);
  assert.deepEqual(sounds,failed?[]:['dz_trip.wav']);
}
// 扫区收拢时也完整覆盖余下每个步行者命中椭圆。
for(const k of [1,3])for(const dir of [-1,1]){
  const {a,step,m,w,player,enemy,packets}=trial(2);
  step(1); a.hkBegin(k);a.hkSign=dir;a.hkShots=[];a.hkPrepareAir(k);
  const list=a.hkShots;
  for(let first=0;first<list.length;first++){
    const loop=a.hkEnvelope(list,first);
    for(const p of list.slice(first)) for(let n=0;n<90;n++){
      const x=p.x+p.rx*Math.cos(n*Math.PI/45),y=p.z+p.rz*Math.sin(n*Math.PI/45);
      for(let i=0;i+3<loop.length;i+=2)
        assert((loop[i+2]-loop[i])*(y-loop[i+1])-(loop[i+3]-loop[i+1])*(x-loop[i])>=-1e-5);
    }
  }
  assert.equal(a.hkWavePower(enemy,900),1800);
  const car = new Unit(w,'bike',0,0,{是否为敌人:true,vehicleStasis(){}});
  assert.equal(a.hkWavePower(car,900),1260);
  car.vBoss=true;assert(Math.abs(a.hkWavePower(car,900)-1250)<1e-6);
  car.是否为敌人=false;assert.equal(a.hkWavePower(car,900),900);
  car.是否为敌人=true;car.宠物属性={};assert.equal(a.hkWavePower(car,900),900);
  player.label.机械=true;assert.equal(a.hkWavePower(player,900),900);
  for(let i=0;i<4;i++)a.hkResolve(list[(list.length/2)|0]);
  assert.equal(packets.filter(p=>p[2]==='player').length,1);
  assert.equal(packets.filter(p=>p[2]==='enemy').length,2);
  step(48);const x=a.hkShadow._x,n=packets.length;
  m.isCleared=true;step(12);
  assert(a.hkShadow._visible&&a.hkShadow._x>x);
  step(108);assert(!a.hkShadow._visible&&a.hkSettled);
  assert.equal(packets.length,n);
}
{
  const {a,w,m,step,r,enemy,focus,packets}=trial(7);
  w.__stageIntroExecutionHeld=true;
  step(15);
  const gate=a.hkGate;
  assert(gate && gate.visor._visible && gate.leaf._y===-268);
  assert.equal(a.hkDoorAge,0);
  assert.equal(a.hkClock,0);
  w.__stageIntroExecutionHeld=false;
  step(11);
  assert.equal(a.hkGate,gate);
  assert.equal(gate.leaf._y,-268);
  step(17);assert(gate.leaf._y>-268 && gate.leaf._y<0);
  step(7);assert(gate.leaf._y===0 && gate.leaf._visible);
  step(1);assert(a.hkGate.leaf._visible);
  enemy.hp=0;step(90);assert(!a.hkQuiet); // 两辆仍待出生
  m.spawner.count=1;enemy.hp=1;step(40);assert(!a.hkQuiet);
  const n=packets.length;
  enemy.hp=0;step(7);assert.equal(focus.length,0);
  step(13);assert.equal(focus.length,1);
  r.暂停=true;step(20);r.暂停=false;assert.equal(a.hkGateAge,20);
  step(7);assert.equal(a.hkGate.leaf._visible,true);
  assert(a.hkGate.visor._visible);
  step(1);assert.equal(a.hkGate.visor._visible,true);
  step(1);assert.equal(a.hkGate.visor._visible,false);
  assert.equal(a.hkGate.leaf._visible,true);
  step(2);assert.equal(a.hkGate.leaf._visible,true);
  step(1);assert.equal(a.hkGate.leaf._visible,false);
  m.isCleared=true;m.isFinished=true;w.关卡结束=true;
  step(100);assert.equal(a.breached,1);assert.equal(focus.length,0);assert.equal(packets.length,n);
}
for(const release of ['fail','unload']){
  const {step,a,m,focus}=trial(7);
  step(60);
  if(release==='unload'){m.isCleared=true;step(10);assert.equal(focus.length,1);a.onUnload();}
  else {m.isFailed=true;step(100);}
  assert.equal(focus.length,0);assert.equal(a.breached,undefined);
}
console.log('Room permissions, patrol exit, wave packets, air warning coverage, delayed entrants and gate ownership passed.');
// 在每种演出的预告、发射、接地和余辉中途分别清场。
// 同时覆盖三种清场通知和暂停，检查不会补发落弹、移除车体或继续计时。
const phases = [
  [0, [1, 37, 83]],
  [1, [10, 45, 53, 54, 64, 72, 93]],
  [2, [8, 45, 57, 61, 76, 107, 150, 196, 258]],
  [3, [8, 46, 57, 75, 90]],
  [4, [4, 44, 45, 50, 51, 100, 202, 219]]
];
let interrupted=0;
for (const [kind,ages] of phases) for (const age of ages) {
  const {step,a,m,w,r,packets,actions,shots}=trial(4);
  step(30);
  const ridge=a.hkRidge;
  assert(ridge);
  a.hkBegin(kind);
  step(age);
  assert.equal(a.hkKind,kind);
  const counts=[packets.length,actions.length,shots.length], clock=a.hkClock;
  if (interrupted%3===0) m.isCleared=true;
  else if (interrupted%3===1) m.isFinished=true;
  else w.关卡结束=true;
  r.暂停=true;
  step(2);
  assert(a.hkQuiet && a.hkKind===-1 && !a.hkCut);
  assert.equal(w.__hkHoldUntil,undefined);
  assert.equal(a.hkShots.length,0);
  assert.equal(a.hkOutro,0);
  r.暂停=false;
  step(1);
  assert.equal(a.hkRidge,ridge);
  if(kind===0||kind===1||kind===3)assert.equal(a.hkShadow._visible,age+1<a.hkEnd);
  step(135);
  assert(a.hkSettled && !a.hkGlide && !a.hkEcho);
  assert.equal(a.hkRidge,ridge);
  assert.equal(a.hkClock,clock);
  assert.deepEqual([packets.length,actions.length,shots.length],counts);
  a.onUnload();
  assert.equal(a.hkRidge,undefined);
  interrupted++;
}
assert.equal(interrupted,32);
console.log(interrupted+' interrupted passes: immediate ceasefire, visual exit and unload passed.');
