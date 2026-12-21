'use strict';
// Execute the actual frame functions with controlled display and slot ports.
// Native selection order, rejection and debit coverage lives in PistolSkillAdmissionTest.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {setup}=require('./test-tactical-fire');
const {functionBody,eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const root=path.resolve(__dirname,'../..');
const {c,r}=setup(),actions=r.技能函数={手枪搓招枪类型:g=>g.kind};
c.org.flashNight.arki.unit.Action.Shoot.AimPointResolver=c.AimPointResolver;
const text=fs.readFileSync(path.join(root,'scripts/逻辑/单位函数/单位函数_雾人_手枪搓招指令.as'),'utf8')
 .replace(/_root\.技能函数\.([\w\u0080-\uffff]+)\s*=\s*function/g,'$1=function');
for(const name of ['手枪搓招弹丸免费','手枪搓招锁定瞄准','跟随多重打击准星','手枪搓招范围索敌']){
 actions[name]=vm.runInContext('('+eraseTypes(functionBody(text,name))+')',c);
}
let reads=0,transforms=0;
const p={shootX:0,shootY:200,shootZ:300,Z轴攻击范围:25},gun={kind:'手枪'};
const tip={_x:0,_y:200,_parent:{_parent:{Z轴坐标:300},localToGlobal(){transforms++;}}};
const target={_name:'test',dispatcher:{},hp:100,_x:150,_y:300,Z轴坐标:300,状态:'站立',_xscale:100,_yscale:100};
let box={xMin:166,xMax:194,yMin:242,yMax:300};
target.area={getRect(w){assert.equal(w,r.gameworld);reads++;return box;}};
const fire=(g=gun)=>actions.手枪搓招锁定瞄准(tip,target,50,g,p);
const impact=(aim,x)=>p.shootY+(x-p.shootX)*aim.速度Y/aim.速度X;
const near=(x,y)=>assert(Math.abs(x-y)<1e-7,x+' vs '+y);
r.帧计时器.获取敌人缓存=()=>Array.from({length:32},(_,i)=>({...target,hp:100+i,_name:'e'+i,dispatcher:{}}));
const list=actions.手枪搓招范围索敌({方向:'右',_x:0,Z轴坐标:300},4,'前',800,true);
assert.deepEqual(Array.from(list,e=>e.血量),[131,130,129,128]);
for(const e of list)assert.equal(e.锁定代次,e.敌人.dispatcher);
assert.equal(reads,0);
const legacy=actions.手枪搓招锁定瞄准(tip,target,50,gun);
near(impact(legacy,150),225);assert.equal(reads,0);assert.equal(transforms,1);
const xml=fs.readFileSync(path.join(root,'flashswf/arts/new/瓦巴杰克/LIBRARY/特效与子弹/自瞄准星特效/自瞄准星.xml'),'utf8');
const start=xml.indexOf('var scopeSession:Object'),end=xml.indexOf('_parent.发射者.攻击目标 = _parent.追踪目标._name;',start);
assert(start>=0 && end>start);
const follow=vm.runInContext('(function(_parent){'+eraseTypes(xml.slice(start,end))+'})',c);
const aim=fire(),reticle={__multiShotAim:aim,追踪目标:target};
assert.equal(reads,1);assert.equal(transforms,1);near(impact(aim,170),246);
near(Math.hypot(aim.速度X,aim.速度Y),50);assert.equal(aim.保散射,false);
for(let i=0;i<60;i++){
 target._x=150+i;follow(reticle);near(reticle._x,170+i);near(reticle._y,246);
}
assert.equal(reads,1);target._x=150;
const untouched={追踪目标:target};
follow(untouched);near(untouched._x,150);near(untouched._y,225);
const active={追踪目标:target,__tacticalAimSession:{placeScopeReticle(owner,clip){clip._x=333;clip._y=444;return true;}}};
follow(active);near(active._x,333);near(active._y,444);
for(const change of [{dispatcher:{}},{_name:'other'},{hp:0},{状态:'倒地'},{浮空高度:30},{_xscale:-100},{_yscale:110}]){
 reticle.__multiShotAim=aim;
 assert.equal(actions.跟随多重打击准星(reticle,{...target,...change},aim),false);
 assert.equal(reticle.__multiShotAim,null);
}
assert.equal(fire({kind:'霰弹枪'}).保散射,true);
box={xMin:130,xMax:170,yMin:196,yMax:270};
target._y=target.Z轴坐标=270;
const horizontal=fire();near(impact(horizontal,150),195);near(horizontal.ZY比例,6);
near(195*horizontal.ZY比例+horizontal.Z偏移,270);
const v={};actions.跟随多重打击准星(v,target,horizontal);near(v._y,195);
box={xMin:-200,xMax:-150,yMin:100,yMax:240};near(impact(fire(),150),195);
target._y=target.Z轴坐标=300;target.状态='倒地';target.浮空高度=10;
box={xMin:0,xMax:0,yMin:0,yMax:0};near(impact(fire(),150),255);
box={xMin:120,xMax:172,yMin:198,yMax:242};near(impact(fire(),150),238);
assert.equal(reads,6);assert.equal(transforms,1);
delete target.area;near(impact(fire(),150),255);assert.equal(reads,6);
assert.deepEqual(Object.keys(p),['shootX','shootY','shootZ','Z轴攻击范围']);
console.log(JSON.stringify({suite:'multi-hit-aim-source',passed:true,selection:32,taken:4,frames:60,followReads:0,reads,transforms}));
