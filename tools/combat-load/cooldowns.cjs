'use strict';
// Production release, cooldown and progression bodies. Loadout and frame queue are explicit ports.
const assert = require('node:assert/strict');
const {createRuntime} = require('../cfn-396/as2-source-runtime');
const rt = createRuntime(), c = rt.context;
const prefix = 'scripts/类定义/org/flashNight/arki/unit/';
for (const file of ['UnitUtil','CombatLoad','Action/Skill/ManualCooldownService','Action/Skill/QuickSkillInputService'])
    rt.load(prefix + file + '.as');
const cd = c.ManualCooldownService, q = c.QuickSkillInputService;
const queue=[];
cd.setSchedulerForTests(callback=>queue.push(callback));
const descriptor={equipped:true,skillKey:'小跳',__domainDescriptor:true,cooldownMs:1000,mp:5,stateHealth:'ok'};
let slots=[], transactions=0, calls=0, reject=false;
c.getTimer=()=>2000;
c.SkillLoadoutService={findEquippedSlots(){return slots;},getSkillDescriptor(){return descriptor;},getSlotDescriptor(){return descriptor;}};
c.SkillResourceService={begin(){transactions++;},finish(){transactions--;}};
c.SkillReleaseGuard={normalizeSkillName(s){return s;}};
const player={_name:'hero',等级:60,mp:200,释放技能(name,cost){
    calls++;
    if(reject)return false;
    this.mp-=cost;
    this.重量=0;
    return true;
}};
c._root.gameworld={hero:player};
c._root.控制目标='hero';
for (const route of ['quick','assigned','command']){
    slots=route==='command'?[]:[1];
    const key=slots.length?'quick:1':'skill:小跳';
    const trigger=()=>route==='quick'?q.releaseSlot(player,1,descriptor,32,false):q.releaseBySkillName(player,'小跳',32);
    for (const [w,steps] of [[0,31],[96,31],[144,32],[192,34],[224,34]]){
        player.重量=w;
        const before=player.mp,n=calls;
        assert(trigger().released);
        assert.equal(player.mp,before-5);
        assert.equal(calls,n+1);
        assert.equal(transactions,0);
        assert.equal(cd.getSnapshot(key).totalSteps,steps);
        assert.equal(q.releaseBySkillName(player,'小跳',32).reason,'cooldown');
        assert.equal(calls,n+1);
        assert.equal(queue.length,1);
        c._root.暂停=true;
        for (let i=1;i<steps;i++){queue.shift()();assert(!cd.isReady(key));}
        c._root.暂停=false;
        queue.shift()();
        assert(cd.isReady(key));
        assert.equal(queue.length,0);
    }
    reject=true;
    assert.equal(trigger().released,false);
    assert.equal(transactions,0);
    assert(cd.isReady(key));assert.equal(queue.length,0);
    reject=false;
}
player.mp=1;
assert.equal(q.releaseBySkillName(player,'小跳',32).reason,'mp');
assert.equal(queue.length,0);
console.log('PASS keyboard / assigned command / unassigned command: threshold, MP, reentry, synchronous swap, paused timer');
