'use strict';
// node tools/gun-performance/test-mechanics.cjs
// Use actual placement and shot receipts. The clip tree, inventory and
// drawing APIs are ports. No equipment eligibility or Flash pixel claim.
const assert = require('node:assert/strict');
const {equip}=require('./test-kinematic-motion.cjs');
const {begin,c,events}=require('./test-series-motion.cjs');
const {createRuntime}=require('../cfn-396/as2-source-runtime');
const {loadVisuals}=require('./test-visual-fixture.cjs');

// Keep expected behavior independent of both the generator and the column.
const rifles = names=>names.map(name=>'枪-长枪-'+name);
const pistols = names=>names.map(name=>'枪-手枪-'+name);
const open=pistols(['MAC10','MAC10sil','UZI','UZI战术版','极品UZI战术版']);
const pdw=[...open,...pistols(['MP7','MP7极品战术版','加强版MP7','TMP','TMPmerc','转换者']),
    '枪-短枪-vactorPP-7400U','枪-短枪-vactorPP-7400U长枪托'];
const windows=rifles(['HKSL8','HKSL8EX','HKSL8BLACK','HKSL8GOLD','M1A1SMG','MP40BLACK','ASH12.7',
    'Codex-中国88式狙击步枪黑爪','Codex-中国88式狙击步枪圣骸','G36','M14墨冰','M14狱火','M1915Chauchat','QBZ95',
    '中国88式狙击步枪','中国88式狙击步枪改造版','墨冰88式狙击枪','狱火88式狙击枪','穿刺QBZ95']);
const stationary=[...rifles(['M249','M60E3','ZB-26','OPDW17EXL']),...pistols(['OPDW17','OPDW17EXS'])];
const moves=new Set([...windows,...pistols(['MAC10','MAC10sil','转换者']),
    '枪-短枪-vactorPP-7400U','枪-短枪-vactorPP-7400U长枪托']);
const ids=[...windows,...stationary,...pdw];
assert.deepEqual(Object.keys(require('./coating-profiles.cjs').expand(require('./mechanics.json'))).sort(),ids.slice().sort());
const counts={skins:ids.length,carriers:0,receipts:0,pulls:0,tactical:0};
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-6,msg+' '+a+' vs '+b);

// Use the original attachment frame builder on the moving clips, without
// replacing the kinematic suite's separate ammo and drawing observation ports.
const modsRT=createRuntime();
loadVisuals(modsRT);
const mods=modsRT.load('scripts/类定义/org/flashNight/arki/unit/Action/Shoot/GunAtlasMods.as');
function rails(p) {
    const sockets=c.GunModSockets.resolve(p.profile);
    p.frames={};p.modGroups=[];p.modStamp={};
    for (const part of [p.root,p.bolt,p.cover,p.mag]) if(part) part.getNextHighestDepth=()=>101;
    return ['upper','side'].map(key=>{
        const role=sockets[key];
        const hinged=key==='upper' && (p.id==='枪-长枪-M249' || p.id==='枪-长枪-M60E3');
        assert.equal(role,hinged?'cover':'root',p.id+' '+key+' mount');
        const carrier=mods.carrier(p,role);
        assert.equal(carrier._parent,role==='root'?p.root:p[role],p.id+' '+key+' parent');
        counts.carriers++;
        return {carrier,role};
    });
}

for (const [i,id] of ids.entries()) {
    const {f,m,u,arms:[arm],mode}=equip([id],!!(i%2));
    const {parts:p,profile:r,skin}=arm;
    const h=r.anchors.chargingHandle, tip=skin.枪口位置, home=[tip._x,tip._y];
    const holder=rails(p), motion=f.rig._mechanisms[0];
    const item=u[mode], value=item.value, cap=u[mode+'弹匣容量'];
    const x=p.bolt._x, window=p.port?._x;
    assert.equal(c.GunAtlasPilot.tuning(id).openBolt===true,open.includes(id),id+' open action');
    assert.equal(motion.rackCue(false),false,id+' retained cue');
    assert.equal(motion.rackCue(true),true,id+' empty cue');
    if (pdw.includes(id)) assert.ok(motion._slide && !motion._canLock,id+' grip layout without catch');
    const rest=()=>{
        near(p.bolt._x,x,id+' handle reset');
        if (p.port) near(p.port._x,window,id+' port reset');
        assert.equal(skin.枪口位置,tip,id+' marker identity');
        assert.deepEqual([tip._x,tip._y],home,id+' marker coordinates');
    };
    // Being empty at bind, or a vetoed prepare, cannot manufacture a catch.
    value.shot=cap;
    f.tick();rest();
    value.shot=cap-1;
    m.prepareStandardShotPose('射击');
    m.commitGunPoseShot(mode,item,{},1);
    m.restoreGunPresentation();rest();
    assert.equal(m.__gunPoseProbe.commits,0,id+' veto');
    value.shot=cap-2;
    for (const spent of [cap-1,cap]) {
        m.prepareStandardShotPose('射击');
        value.shot=spent;
        m.commitGunPoseShot(mode,item,m.__gunPoseToken,1);
        const travel=moves.has(id)?h.pullTravelPx:0;
        near(p.bolt._x,x-travel,id+' visible handle');
        if (p.port) near(p.port._x,window-14,id+' window cycle');
        for (const {carrier,role} of holder) {
            const offset=role==='root'?0:carrier._parent._x+carrier._x;
            near(offset,role==='bolt'?-travel:0,id+' rail follows its own cut');
        }
        for(let j=0;j<14;j++) f.tick();
        rest();
        assert.ok(!p.active && !motion._heldOpen,id+' false empty stop');
        counts.receipts++;
    }
    assert.equal(m.__gunPoseProbe.commits,2,id+' receipts');
    m.换弹匣=()=>{value.shot=0;};
    for (const empty of [true,false]) {
        value.shot=empty?cap:1;
        const before=events.drops.length;
        begin(f,false);
        const driver=m.__reloadDriver;
        assert.equal(driver._magTicket.empty,empty,id+' reload ticket');
        let peak=0;
        for(let j=0;j<100 && m.换弹标签;j++) {
            m.reloadBurden=100;
            f.tick();
            const t=(driver.position-driver._section.start)/(driver._section.commit-driver._section.start);
            if(t<0.75 || !empty) rest();
            else peak=Math.max(peak,x-p.bolt._x);
        }
        assert.ok(!m.换弹标签 && !value.shot,id+' reload completion');
        assert.equal(events.drops.length,before+1,id+' one owner');
        if(empty){
            assert.ok(peak>h.pullTravelPx*0.5 && peak<=h.pullTravelPx+1e-6,id+' late stroke '+peak);
            counts.pulls++;
        } else counts.tactical++;
        rest();
    }
    assert.equal(f.rig.rejected,1,id+' only the deliberately stale receipt');
    f.rig.dispose();
    assert.equal(c.GunPartRig.counters().live,0,id+' released');
    assert.equal(motion.rackCue(true),false,id+' retired');
}
console.log(JSON.stringify({passed:true,counts,scope:'AS2 source, simulated clips and inventory'}));
