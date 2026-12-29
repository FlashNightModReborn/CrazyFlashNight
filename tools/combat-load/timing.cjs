'use strict';
// Executes the AS2 source. The clip port models one native advance per tick.
// Native load/enterFrame order is covered separately in BasicAttackClockTest.
const assert=require('node:assert/strict'),{createRuntime}=require('../cfn-396/as2-source-runtime');
const rt=createRuntime(),c=rt.context,root=c._root;
const unitPath='scripts/类定义/org/flashNight/arki/unit/';
for (const file of ['UnitUtil','CombatLoad','Action/Melee/BasicAttackClock']) rt.load(unitPath+file+'.as');
const load=c.CombatLoad,clock=c.BasicAttackClock;
root.gameworld={};root.控制目标='actor';root.暂停=false;
const u=root.gameworld.actor={_name:'actor',等级:60,重量:192,hp:500,兵种:'主角-男',
    getNextHighestDepth(){return 99;},
    createEmptyMovieClip(k){return (this[k]={_parent:this,removeMovieClip(){if(u[k]===this)delete u[k];}});}
};
function begin(name='刀剑'){
 const m=u.man={_currentframe:1,_parent:u,__isDynamicMan:true,playing:true,plays:0,moves:0,
  stop(){this.playing=false;},play(){this.playing=true;this.plays++;},攻击时移动(){this.moves++;}};
 u.状态='兵器攻击';u.兵器动作类型=name;
 clock.attach(u,m,name+'1连招',true);
 return m;
}
function tick(){
 root.帧计时器.当前帧数++;
 const m=u.man;
 if (m?.playing) m._currentframe++;
 u.__attackTempoWatch?.onEnterFrame();
}
function exit(gap){
 delete u.man;u.状态='兵器站立';
 for(let n=0;n<gap;n++)tick();
}
for (const [w,pct] of [[-9,0],[48,0],[96,0],[97,1/96],[144,.5],[192,1],[2500,1],[NaN,0],[Infinity,0]]) {
 u.重量=w;assert.equal(load.sample(u),pct);
 const man=begin();assert.equal(!!man.__attackTempo,pct>0);exit(15);
}
u.重量=192;
assert.equal(load.sample({...u}),0);
for(const key of ['__enemyActionRuntime','__cf6VehicleOwner']){
 u[key]={enabled:true};assert.equal(load.sample(u),0);delete u[key];
}
load.enabled=false;assert.equal(load.sample(u),0);load.enabled=true;
let m=begin(),t=u.__attackTempo;
u.重量=0;
for(let i=0;i<108;i++)tick();
assert.deepEqual([m._currentframe,t.steps,t.holds],[101,100,8]);
assert.equal(t.debt<1e-6,true);
exit(15);
u.重量=192;
for(const gap of [14,15,16]){
 m=begin();for(let i=0;i<5;i++)tick();exit(0);
 root.暂停=true;exit(23);root.暂停=false;u.stiffID=5;exit(24);u.stiffID=null;
 exit(gap);m=begin();
 assert.equal(m.__attackTempo.debt>0,gap===14);
 exit(15);
}
// Consecutive four-step attacks: actual holds, not rounded once per animation.
let total=0;
for (let i=0;i<25;i++){
 m=begin();
 do {tick();total++;} while (m._currentframe<5||!m.playing);
 exit(2);
}
assert.equal(total,108);exit(15);
m=begin();for(let i=0;i<7;i++)tick();
t=m.__attackTempo;assert(!m.playing);
clock.resume(u,m,t);assert(!m.playing);
m.攻击时移动();m.攻击时移动();tick();m.攻击时移动();assert.equal(m.moves,2);
assert(m.playing);assert.equal(t.holds,1);
root.暂停=true;tick();const f=m._currentframe;
for(let i=0;i<25;i++)tick();
assert.equal(m._currentframe,f);
root.暂停=false;tick();assert(m.playing);
t.debt=.49;tick();assert(!m.playing);
const firstMove=m.moves;
tick();m.攻击时移动();assert.equal(m.moves,firstMove);
t.debt=.49;tick();assert(!m.playing);
u.stiffID=77;tick();assert(!m.playing);assert.equal(t.holds,2);
u.stiffID=null;clock.resume(u,m,t);assert(m.playing);
tick();assert(!m.playing);
m._currentframe=181;m.play();tick();
assert.equal(t.holds,2);assert(m.playing);
m=begin('长刀');assert.equal(m.__attackTempo.debt,0);
clock.resume(u,m,t);assert.equal(m.plays,0);
m.onEnterFrame=()=>{};m.stop();
for(let i=0;i<24;i++)tick();
assert.equal(m._currentframe,1);assert.equal(m.plays,0);
u.hp=0;tick();assert(!u.__attackTempoWatch && !u.__attackTempo);
console.log('PASS CombatLoad thresholds, isolation, pause, stale/frozen clips, 14/15/16, 25x4 => '+total+' ticks');
