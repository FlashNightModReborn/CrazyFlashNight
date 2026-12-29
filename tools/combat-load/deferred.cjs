'use strict';
// Execute both real enter/exit methods with explicit admission, visual and scheduling ports.
const assert = require('node:assert/strict');
const {createRuntime}=require('../cfn-396/as2-source-runtime');
const rt=createRuntime(),c=rt.context,r=c._root;
const base='scripts/类定义/org/flashNight/arki/unit/';
for(const file of ['UnitUtil','CombatLoad','Action/Skill/ManualCooldownService',
    'UnitComponent/Dressup/EquipmentUtil/D12BastionController','UnitComponent/Dressup/EquipmentUtil/DeadHandController'])
  rt.load(base+file+'.as');
const d=c.D12BastionController,hand=c.DeadHandController,cd=c.ManualCooldownService;
const hero={_name:'hero',等级:60,hp:100,man:{},状态:'长枪站立'};
r.gameworld={hero};r.控制目标='hero';r.装备生命周期函数={死者之手更新形态属性(){},死者之手装载阶段战技(){}};
const queue=[];cd.setSchedulerForTests(fn=>queue.push(fn));
const key=cd.WEAPON_SKILL_KEY;
function reset(){
 cd.reset(key);queue.length=0;
}
hand.死者之手是否持有模式=()=>true;
d.canTriggerSkill=()=>true;d.syncVisual=d.notifyPlayer=()=>{};
for(const [w,steps] of [[96,751],[144,796],[192,841],[224,841]]) {
 for(const mode of [d.SKILL_SHIELD,d.SKILL_TURRET]){
  reset();hero.重量=w;
  const ref={自机:hero,是否为主角:true,skillCooldownMs:25000,skillCooldownFrames:751,sharedCooldownUntilFrame:0};
  d.getLiveRef=()=>ref;
  assert.equal(d.triggerSkill(hero,mode),true);
  assert.equal(hero.__weaponSkillUntilExit,ref);
  assert(cd.isReady(key));assert.equal(queue.length,0);
  hero.重量=0;d.commitSharedCooldown(ref,500);d.commitSharedCooldown(ref,600);
  assert.equal(cd.getSnapshot(key).totalSteps,steps);
  assert.equal(ref.sharedCooldownUntilFrame,500+steps);
  assert.equal(queue.length,1);
 }
 reset();hero.重量=w;r.帧计时器.当前帧数=20;
 const ref={自机:hero,是否为主角:true,超载冷却毫秒:25000,超载冷却帧数:751,超载持续帧数:240,超载冷却结束帧:0};
 assert(hand.死者之手开启超载(ref));assert.equal(ref.超载结束帧,260);assert(cd.isReady(key));
 r.帧计时器.当前帧数=260;hero.重量=0;
 hand.死者之手结束超载(ref,true,false);
 assert.equal(ref.超载冷却结束帧,260+steps);
 assert.equal(cd.getSnapshot(key).totalSteps,steps);
 assert.equal(queue.length,1);
}
console.log('PASS D-12 shield/turret and Dead Hand snapshot, local and shared exit timing');
