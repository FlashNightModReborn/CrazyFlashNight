'use strict';
// Trigger/clip matrix, independent of the mix or actual sound output.
const assert=require('node:assert/strict');
const {equip,dispose}=require('./test-kinematic-motion.cjs');
const {begin}=require('./test-series-motion.cjs');
const short=new Set(['MAC10sil','P90','Mossberg500','Glock 18','M1911']);
const key=id=>'枪-'+(short.has(id)?'手枪':'长枪')+'-'+id;
let checked=0;
function sample(which,empty,rate,off=false,lock=false,held=false){
    const ids=which.split('/').map(key);
    const {f,m,u,mode,arms,driver}=equip(ids,rate===65.6);
    const notes=[],commits=[];
    for (const arm of arms) u[arm.slot].value.shot=empty?u[arm.slot+'弹匣容量']:1;
    if(lock){
        const val=u[mode].value;
        val.shot--;m.prepareStandardShotPose('射击');val.shot++;
        m.commitGunPoseShot(mode,u[mode],m.__gunPoseToken,1);
        for(let i=0;i<14;i++)f.tick();
    }
    m.__reloadSounds={gotoAndStop(frame){notes.push([driver.frameIndex,frame]);}};
    const pay=slot=>()=>{commits.push(driver.frameIndex);u[slot].value.shot=0;};
    m.换弹匣=pay(mode);m.主手换弹匣=pay('手枪');m.副手换弹匣=pay('手枪2');
    u.动作C=held;
    begin(f,off);
    let i=0;
    while(m.换弹标签&&i++<180){m.reloadBurden=rate;f.tick();}
    assert.ok(i<180,which);
    dispose(f);checked++;
    return {notes,commits};
}
for(const rate of [65.6,100,160]){
    for(const empty of [true,false]){
        const rifle=[[51,2],[56,3]],side=[[40,2],[56,5]],dual=[[71,5],[90,2],[96,5]];
        for (const id of ['AK47','M4A1','M249','M134','RPG']){
            const rack=empty&&id!=='M134'&&id!=='RPG';
            assert.deepEqual(sample(id,empty,rate),{notes:rack?[...rifle,[64,4]]:rifle,commits:[74]},id);
        }
        for (const id of ['P90','MAC10sil','Glock 18','M1911']){
            const rack=empty&&(id==='P90'||id==='MAC10sil');
            assert.deepEqual(sample(id,empty,rate),{notes:rack?[...side,[64,6]]:side,commits:[72]},id);
        }
        for(const id of ['MAC10sil/M1911','M1911/MAC10sil']){
            const rack=empty&&id.startsWith('MAC');
            assert.deepEqual(sample(id,empty,rate),{notes:rack?[[65,6],...dual]:dual,commits:[76,100]},id);
            assert.deepEqual(sample(id,empty,rate,true),{notes:dual.slice(1),commits:[100]},id);
        }
    }
    // A bolt already held open is released, not pulled a second time.
    assert.deepEqual(sample('M4A1',true,rate,false,true),{notes:[[51,2],[56,3]],commits:[74]});
    assert.deepEqual(sample('毛瑟98k',false,rate).notes,[]);
    // Tube inserts jump straight to the tail. Never invent a skipped
    // sound event. A real full-load cocking stroke still owns its cue.
    for(const id of ['毛瑟98k','Marlin1895']){
        assert.deepEqual(sample(id,false,rate,false,false,true).notes,[]);
        assert.deepEqual(sample(id,true,rate).notes,[[51,2],[56,3],[64,4]]);
    }
}
console.log('PASS reload cue and commit frames',checked);
