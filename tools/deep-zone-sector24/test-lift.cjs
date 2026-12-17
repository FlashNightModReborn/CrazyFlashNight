// 运行 XFL 实际引用的帧脚本。XML 决定发车时间、脚点、兼容的角色和两批顺序。
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vm=require('node:vm'),zlib=require('node:zlib');
const root=path.resolve(__dirname,'../..');
const text=p=>fs.readFileSync(path.resolve(root,p),'utf8').replace(/^\ufeff/,'');
const dir='flashswf/movies/禁区升降梯';
const bytes=fs.readFileSync(path.resolve(root,dir,'Lift.as'));
assert.equal(bytes.subarray(0,3).toString('hex'),'efbbbf');
const code=text(dir+'/Lift.as').replace(/:(MovieClip|Number|Void|Boolean|Object|Color)\b/g,'');
assert(!code.includes('\ufeff'));
assert(!/attachMovie|loadMovie|startDrag|setInterval|setTimeout|Math\.random|\.hp\b|\.spawn\(/.test(code));
assert(text(dir+'/DOMDocument.xml').includes('#include "Lift.as"'));
const swf=fs.readFileSync(path.resolve(root,dir+'.swf'));
const data=swf[0]===67?zlib.inflateSync(swf.subarray(8)):swf.subarray(8);
assert.equal(data.length,swf.readUInt32LE(4)-8);
for(const fn of ['liftDraw','liftAperture','liftCarFrame','liftPhase','liftRider','canPrepareArrival','prepareArrival','liftGuide','leftCar','rightCar'])assert(data.includes(Buffer.from(fn)),fn);
const xml=text('data/stages/地下2层/深入禁区.xml');
const rows=(s,k)=>Array.from(s.matchAll(new RegExp('<'+k+'(?: [^>]*)?>([\\s\\S]*?)</'+k+'>','g')),m=>m[1]);
const field=(s,k)=>rows(s,k)[0];
const scenes=rows(xml,'SubStage');
const room=scenes[5], entries=rows(rows(room,'SubWave')[1],'Enemy'),feeds=rows(field(room,'SpawnPoint'),'Point');
assert.equal(entries.length,4);assert.equal(feeds.length,2);
assert(!field(scenes[4],'Instances')&&!field(scenes[4],'Lights')&&!field(scenes[4],'Skybox'));
assert.equal(field(field(room,'Instances'),'url'),dir+'.swf');
const units=new Map(JSON.parse(text('data/units/units.json')).map(u=>[u.key,u]));
// slotTick 首次处理槽 0，再移到下一槽。
const times=entries.map(e=>3*(1+Math.floor((+field(e,'Interval')+ +field(e,'Delay'))/100)));
const roster=entries.map(e=>units.get(field(e,'Type')));
assert(!/Passenger|cargo|\.eye\b/.test(code+text(dir+'/LIBRARY/Car.xml')));
assert(!data.includes(Buffer.from('Passenger')));
class Color {
 constructor(man){this.man=man;}
 getTransform(){return {ra:100,ga:100,ba:100,rb:0,gb:0,bb:0};}
 setTransform(t){this.man.tint=t;}
}
const empty=()=>{};
function car(x){
 return {_x:x,setMask:empty,rack:{},leftGrip:{},rightGrip:{},mist:{},steam:{},board:{},warning:{}};
}
function fresh(){
 const spy={sounds:[],draws:0},w={__combatAdmitted:true};
 const manager={spawner:{tickCount:0,currentWave:0},isActive:true};
 const seats=[];
 manager.spawner.canPrepareArrival=owner=>owner===w.stageInstance0 && !spy.loading;
 manager.spawner.prepareArrival=(owner,wave,index,id,side)=>{
  assert.equal(wave,1);assert.equal(owner,w.stageInstance0);
  assert.equal(roster[index].spritename,id);assert.equal(side,index%2?'右':'左');
  assert.equal(seats[index],undefined);
  const man={};
  return seats[index]={unit:{man},ready:true,closed:false,
   lockIdle(){assert(!this.closed);man.locked=true;},
   pose(x,y,scale,mask){assert(!this.closed);assert(man.locked);this.at={x,y,scale,mask};},
   cancel(){if(!this.closed){this.canceled=true;this.closed=true;}}
  };
 };
 const instance={Color,leftCar:car(483),rightCar:car(578),_parent:w,
  rail:{createEmptyMovieClip(){return {clear(){spy.draws++;},lineStyle:empty,beginFill:empty,moveTo:empty,lineTo:empty,endFill:empty};}},
  createEmptyMovieClip(){return {beginFill:empty,moveTo:empty,lineTo:empty,endFill:empty};},
  _root:{gameworld:w,播放音效(x){spy.sounds.push(x);}},
  _global:{org:{flashNight:{arki:{scene:{StageManager:{getInstance(){return manager;}}}}}}}};
 vm.createContext(instance);
 vm.runInContext(code,instance);
 const mc=instance.liftCars[0]._x===483?instance:undefined;
 // VM 全局 this 使用代理，回写同一个引用。
 vm.runInContext('this._parent.stageInstance0=this;',instance);
 function frame(wave,t){
  manager.spawner.currentWave=wave;
  manager.spawner.tickCount=t;
  vm.runInContext('if(this.onEnterFrame)this.onEnterFrame()',instance);
 }
 return {mc,w,spy,manager,frame,seats};
}
{
 // 重复 tick 只响一次。第二批回升、停靠相对第一批的真实交接时刻。
 for(const lag of [0,6]){
  const {mc,w,frame,seats}=fresh();
  const log=[];let t=0;
  mc._root.播放音效=id=>log.push([t,id]);
  w.__combatAdmitted=false;frame(0,9);w.__combatAdmitted=true;
  for(;t<100;t++){frame(0,t);frame(0,t);}
  for(;t<=225;t++){
   const k=t-100;
   for(let i=0;i<4;i++)if(k===times[i]+(i===0?lag:0))seats[i].closed=true;
   frame(1,k);frame(1,k);
  }
  const frames=id=>log.filter(x=>x[1]==='dz_'+id+'.wav').map(x=>x[0]);
  const shift=lag?lag-1:0;
  assert.deepEqual(frames('lift'),[9]);
  assert.deepEqual(frames('release'),times.map(v=>v+96));
  assert.deepEqual(frames('servo'),[134+shift,161]);
  assert.deepEqual(frames('dock'),[57,65,161+shift,188]);
 }
}
{
 const {mc,frame,seats,spy}=fresh();
 frame(0,1);seats[0].ready=false;frame(1,20);
 assert.deepEqual(spy.sounds,[]);
 mc.onUnload();
}
{
 const {mc,w,spy,frame,seats}=fresh();
 assert.deepEqual(Array.from(mc.liftTicks),times);
 feeds.forEach((p,k)=>{
  assert.equal(mc.liftX[k],+field(p,'x'));assert.equal(mc.liftY[k],+field(p,'y'));
  assert.equal(+field(p,'QuantityMax'),2);
  assert(!field(p,'Identifier')&&!field(p,'BiasX')&&!field(p,'BiasY'));
 });
 entries.forEach((e,i)=>{
  assert.equal(+field(e,'Quantity'),1);assert.equal(+field(e,'SpawnIndex'),i%2);
  assert(!field(e,'InstanceName'));assert(data.includes(Buffer.from(roster[i].spritename)));
 });
 w.__combatAdmitted=false;frame(0,1);assert.equal(spy.draws,0);w.__combatAdmitted=true;
 spy.loading=true;frame(0,0);assert.equal(seats.length,0);assert.equal(spy.draws,0);
 spy.loading=false;frame(0,0);assert.equal(mc.leftCar._y,36);frame(0,9);frame(0,9);
 assert(seats.every(s=>s.at.y<53),'装配完成前踏板停在顶梁后');
 assert.equal(spy.sounds.length,1);
 frame(0,31);const now=mc.leftCar._y;
 assert(now>36&&now<273&&mc.rightCar._y<now);
 mc._root.暂停=true;frame(0,45);assert.equal(mc.leftCar._y,now);mc._root.暂停=false;
 frame(0,81);assert.equal(mc.leftCar._y,273);assert.equal(mc.rightCar._y,273);
 const resting=spy.draws;frame(0,800);assert.equal(spy.draws,resting);
 assert.equal(seats.length,2);
 assert(mc.rightCar.rack._yscale>mc.leftCar.rack._yscale);
 for(let t=0;t<=125;t++){
  const i=times.indexOf(t);
  if(i>=0)seats[i].closed=true;
  frame(1,t);
  const next=times.indexOf(t+1);
  if(next>=0){
   const k=next%2,seat=seats[next],car=mc.liftCars[k];
   assert(!seat.closed && car.mist._visible);
   assert.equal(seat.at.x,mc.liftX[k]);assert.equal(seat.at.y,mc.liftY[k]);
   assert.equal(seat.at.mask,mc.liftMasks[k]);assert.equal(seat.at.scale,1);
   assert.equal(seat.unit.man.tint.rb,0);
   assert.equal(car._y+car.board._y,seat.at.y);
  }
  if(i>=0){
   assert.equal(mc.liftCars[i%2]._y+mc.liftCars[i%2].board._y,mc.liftY[i%2]);
   assert(seats[i].closed&&!seats[i].canceled);
  }
 }
 assert.equal(seats.length,4);assert(!mc.onEnterFrame);
 assert.equal(mc.leftCar.board._y+mc.rightCar.board._y,0);
}
{
 const {mc,manager,frame,seats}=fresh();
 frame(0,1);frame(1,22);frame(1,24);frame(1,45);
 assert.equal(seats.length,2);assert.equal(seats[0].at.y,365);
 assert.equal(mc.leftCar.board._y,92);
 seats[0].closed=true;frame(1,46);
 assert.equal(mc.leftCar.board._y,92);
 manager.isCleared=true;frame(1,47);
 assert(!seats[0].canceled && seats[1].canceled && !mc.onEnterFrame);
 mc.onUnload();assert.equal(mc.liftManager,null);
}
{
 const {mc,w,frame,seats}=fresh();
 frame(0,80);w.stageInstance0={};frame(1,0);assert(!mc.onEnterFrame&&!mc._visible);
 assert(seats.every(s=>s.canceled));
}
{
 const {mc,manager,frame}=fresh();
 manager.spawner.prepareArrival=()=>null;
 frame(0,1);for(let t=1;t<=125;t++)frame(1,t);
 assert(!mc.onEnterFrame);mc.onUnload();
}
console.log('Lift OK. Two loads, XML ticks '+times.join('/')+', admission delay, pause, handoff, fallback and retirement verified.');
