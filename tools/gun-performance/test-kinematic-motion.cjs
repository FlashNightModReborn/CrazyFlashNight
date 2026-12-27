'use strict';

// node tools/gun-performance/test-kinematic-motion.cjs
// Real AS2 actor, authored joint tracks, weapon profiles and reload clock.
// Inventory, display lists and the airborne drop are ports. No native pixel claim.
const assert = require('node:assert/strict');
const {
    install, fixture, mount, begin, drawingClip, placeMarker, profiles,
    ids, atlas, R, c, events
} = require('./test-series-motion.cjs');
const pilot = require('./pilot-sources.json');
const batch = require('./batch32.json').profiles;
const all = [...Object.keys(pilot), ...Object.keys(batch), ...ids];
assert.equal(new Set(all).size,all.length,'overlapping sources');
assert.equal(all.length,405,'missing gun coverage');
assert.deepEqual(all.slice().sort(),Object.keys(atlas).sort(),'gun manifest mismatch');
install();

const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const position = matrix => [matrix.tx,matrix.ty];
const convert = (clip,x=0,y=0) => {
    const p={x,y};
    clip.localToGlobal(p);
    return [p.x,p.y];
};
const counters = {guns:all.length, full:0, tubes:0, samples:0, replays:0,
    interrupts:0, receipts:0, committed:0, abandoned:0, retained:0, locked:0,
    paired:0, contacts:0, docked:0, parked:0};
const peaks = {};
const release = c.GunMagazineDrop.release;
let decal;
c.GunMagazineDrop.release = (u,p,slot,ticket) => {
    assert.ok(ticket && ticket.slot===slot && ticket.value===u[slot].value,p.id+' drop ticket');
    assert.equal(ticket.decal,undefined,p.id+' duplicate decal');
    assert.equal(p.tactical,!ticket.empty,p.id+' retained flag');
    if(p.brass)assert.equal(p.brass._visible,!ticket.empty,p.id+' visible live round on empty mag');
    release(u,p,slot,ticket);
    ticket.decal=decal={state:0};
    return true;
};

function bound(group,field,value,limit,why) {
    assert.ok(Number.isFinite(value) && value<=limit,why+' '+field+' '+value+' > '+limit);
    const peak=peaks[group] ||= {};
    peak[field] = Math.max(peak[field]||0,value);
}

// Earlier profiles have no native timeline owner or auxiliary marker.
// They use the same Flash clip port as the remaining series.
function mountStatic(f,mode,list,mirror) {
    const u=f.unit,m=f.man;
    c.TargetCacheManager.findHero=()=>u;
    u._matrix.a=mirror?-1:1;
    u.被动技能={枪械师:{启用:false}};
    u.动作A=u.动作B=u.动作C=false;
    const arms=list.map((id,i)=>{
        const slot=mode==='双枪'?(i?'手枪2':'手枪'):mode;
        const holder=(i?m.枪2:m.枪).枪;
        const skin=holder.装扮,tip=skin.枪口位置;
        const profile=c.GunAtlasPilot.get(id), entry=atlas[id];
        assert.ok(profile && !profile.nativeFire && !profile.dualBore,id+' static profile');
        holder._matrix.tx=slot==='手枪2'?0:slot==='手枪'?28.5:44.95;
        holder._matrix.ty=slot==='手枪2'?0:slot==='手枪'?-4.5:-5.5;
        holder.getNextHighestDepth=()=>10;
        holder.createEmptyMovieClip=drawingClip;
        skin.setMask=mask=>{skin.mask=mask;};
        skin.__dressupPlacementIdentity={};
        skin.getBounds=()=>({...profile.bounds});
        skin._totalframes=entry.provenance.frameCount;
        skin._currentframe=1;
        placeMarker(tip,profile.pivotCheck);
        u[slot].name=entry.identity.primaryItem;
        u[slot+'_装扮']=skin.__gunAtlasId=id;
        u[slot+'属性'].reloadType=entry.gameplayFlags.reloadType;
        const capacity=+entry.gameplayFlags.capacity;
        assert.ok(capacity>0,id+' capacity');
        u[slot].value.shot=u[slot+'弹匣容量']=capacity;
        return {slot,id,skin,tip,profile};
    });
    f.tick();
    for(const [i,arm] of arms.entries()){
        arm.parts=arm.skin.__gunParts;
        assert.ok(arm.parts && f.rig._mechanisms[i],arm.id+' binding');
    }
    return arms;
}
function equip(list,mirror) {
    const mode=list.length===2?'双枪':atlas[list[0]].identity.slotUse;
    const f=fixture(mode);
    const arms=(list.every(id=>profiles[id])?mount:mountStatic)(f,mode,list,mirror);
    for(const log of Object.values(events))log.length=0;
    decal=null;
    return {f,arms,m:f.man,u:f.unit,driver:f.man.__reloadDriver,mode};
}
function dispose(f) {
    assert.equal(f.rig.rejected,0,'rejected pose');
    f.rig.dispose();
    assert.equal(c.GunPartRig.counters().live,0,'payload lease after disposal');
}
function frame(m) {
    return [m.farHand,m.farFore,m.nearHand,m.nearFore].map(q=>position(q._matrix));
}
function step(a,b) {return a.map((v,i)=>distance(v,b[i]));}
function full(id,burden,perRound) {
    const {f,arms:[arm],u,m,driver,mode}=equip([id],burden!==100);
    const why=id+' @'+burden+(perRound?' tube':' full');
    const group=perRound?'tube':String(burden);
    const item=u[mode].value;
    const records=[];
    m.换弹匣=()=>{records.push(driver.frameIndex);item.shot=0;};
    if(perRound)item.shot=1;
    begin(f,false);
    assert.equal(!!m.perRoundReload,perRound,why+' routing');
    let before=frame(m);
    let sampled=0;
    while(m.换弹标签 && sampled<150){
        m.reloadBurden=burden;
        f.tick();
        const pose=frame(m),changes=step(before,pose);
        const label=why+' @'+driver.position+' elapsed '+driver.elapsed;
        bound(group,'wrist',changes[0],59.9,label);
        bound(group,'elbow',changes[1],49.9,label);
        bound(group,'nearWrist',changes[2],59.9,label);
        bound(group,'nearElbow',changes[3],49.9,label);
        if(driver.elapsed===8){
            bound(group,'handoff',Math.max(changes[0],changes[1]),40,label);
            if(m.换弹标签){
                const old=driver.position;
                f.rig.syncPose();
                assert.deepEqual(frame(m),pose,label+' replay moved joints');
                assert.equal(driver.position,old,label+' replay advanced clock');
                counters.replays++;
            }
        }
        before=pose;
        sampled++;
    }
    assert.ok(sampled>=8 && !m.换弹标签,why+' stalled');
    const commit=driver._section.commit;
    assert.deepEqual(records,perRound && mode==='长枪'?[]:[commit],why+' commit');
    if(decal){
        assert.equal(decal.state,1,why+' commit releases decal');
        counters.committed++;
    }
    counters.samples+=sampled;
    counters[perRound?'tubes':'full']++;
    dispose(f);
}

// No wall-clock tween may steer the sampled bore. The actor returns to
// the blended pose only after the shot receipt, even when both calls occur
// in the exact same tick as a secondary-hand interrupt.
function interrupt(list,ticks,which,mirror) {
    const {f,m,u,arms}=equip(list,mirror);
    const arm=arms[which],slot=arm.slot,action=which?'动作B':'动作A';
    const label=list.join('/')+' interrupt '+ticks+' '+slot;
    const command=which?'射击2':'射击';
    m.prepareStandardShotPose(command);
    const bore=convert(arm.tip);
    const gun=which?m.枪2:m.枪;
    const direction=()=>Math.atan2(gun._matrix.b,gun._matrix.a);
    const heading=direction();
    f.tick();
    m.换弹匣=m.主手换弹匣=m.副手换弹匣=()=>{};
    begin(f,false);
    for(let i=0;i<ticks;i++){m.reloadBurden=100;f.tick();}
    assert.ok(m.换弹标签,label+' missed reload');
    let last=frame(m);
    R.cancelReload(m,true);
    if(decal){
        assert.equal(decal.state,-1,label+' abandoned stamp');
        counters.abandoned++;
    }
    u[action]=true;
    m.prepareStandardShotPose(command);
    assert.ok(m.__gunPoseProbe.ready,label+' prepare rejected');
    bound('interrupt','angleDeviation',Math.abs(direction()-heading),1e-6,label);
    const socket=arm.parts.outlet || (arm.id==='枪-长枪-RShG4Я'?arm.profile.idleMarker:null);
    if(!socket)
        bound('interrupt','boreDeviation',distance(bore,convert(arm.tip)),1e-6,label);
    const tip=socket||arm.profile.anchors.muzzle.visualTip;
    const birth=convert(arm.skin,tip.x,tip.y);
    const predicted=convert(arm.skin,tip.x+arm.parts.displayDx,tip.y+arm.parts.displayDy);
    const n=m.__gunPoseProbe.commits;
    m.commitGunPoseShot(slot,u[slot],m.__gunPoseToken,1);
    assert.equal(m.__gunPoseProbe.commits,n+1,label+' receipt');
    if(socket)
        bound('interrupt','outletDeviation',distance(convert(arm.skin,tip.x,tip.y),birth),1e-6,label);
    bound('interrupt','effectDeviation',distance(convert(arm.skin,tip.x,tip.y),predicted),1e-6,label);
    for(let i=0;i<=13;i++){
        if(i)f.tick();
        const now=frame(m);
        const [w,e,x,y]=step(last,now);
        bound('interrupt','wrist',Math.max(w,x),59.9,label+' tick '+i);
        bound('interrupt','elbow',Math.max(e,y),49.9,label+' tick '+i);
        if(!i)bound('interrupt','receiptStep',Math.max(w,x,e,y),35,label);
        last=now;
    }
    counters.interrupts++;
    counters.receipts+=m.__gunPoseProbe.commits-n;
    dispose(f);
}
// A tactical reload follows the same item and release ticket. The loose
// visual magazine cannot be baked into the floor on a failed inventory call.
function tactical(id) {
    const {f,arms:[arm],m,u,driver,mode}=equip([id],false);
    const p=arm.parts;
    const x=p.bolt?._x, y=p.bolt?._y, port=p.port?._x;
    const hinge=arm.profile.mechanism==='top' && p.cover!=null;
    u[mode].value.shot=1;
    m.换弹匣=()=>{};
    begin(f,false);
    assert.equal(driver._magTicket.empty,false,id+' partial load');
    assert.equal(driver._magTicket.spent,1,id+' frozen spent count');
    for(let i=0;i<110&&m.换弹标签;i++){
        m.reloadBurden=100;
        f.tick();
        if(p.bolt){
            const r=hinge?p.cover._rotation*Math.PI/180:0;
            const px=hinge?p.cover._x:0, py=hinge?p.cover._y:0;
            const goal=[px+Math.cos(r)*(x-px)-Math.sin(r)*(y-py),
                py+Math.sin(r)*(x-px)+Math.cos(r)*(y-py)];
            bound('retained','rearwardStroke',distance([p.bolt._x,p.bolt._y],goal),1e-6,id);
        }
        if(p.port)bound('retained','port',Math.abs(p.port._x-port),1e-6,id);
    }
    assert.ok(!m.换弹标签,id+' partial reload stalled');
    assert.equal(events.drops.length,1,id+' partial drop count');
    assert.equal(decal.state,-1,id+' unchanged ammo rejects permanent decal');
    assert.equal(u[mode].value.shot,1,id+' visual stroke spent a round');
    counters.retained++;
    dispose(f);
}

function finalRound(id){
    const {f,m,u,mode,arms:[arm]}=equip([id],false);
    const value=u[mode].value, cap=u[mode+'弹匣容量'];
    const slide=arm.parts.port||arm.parts.bolt;
    const home=slide._x;
    value.shot=cap-1;
    m.prepareStandardShotPose('射击');
    value.shot=cap;
    m.commitGunPoseShot(mode,u[mode],m.__gunPoseToken,1);
    for(let i=0;i<14;i++){
        f.tick();
        assert.ok(arm.parts.active && slide._x<home-4,id+' lost last-round latch');
    }
    m.换弹匣=()=>{value.shot=0;};
    begin(f,false);
    for(let i=0;i<100&&m.换弹标签;i++){m.reloadBurden=100;f.tick();}
    assert.equal(value.shot,0,id+' no ammo commit');
    assert.equal(slide._x,home,id+' latch did not reset');
    assert.equal(m.__gunPoseProbe.commits,1,id+' extra shot');
    counters.locked++;
    dispose(f);
}
// Both grips have different origins. Measure the accepted display matrices
// after transition blending, not the two-hand solver's requested pose.
function paired(id,burden){
    const {f,m,u,arms,driver}=equip([id,id],burden!==100);
    const label=id+' paired @'+burden;
    m.主手换弹匣=()=>{u.手枪.value.shot=0;};
    m.副手换弹匣=()=>{u.手枪2.value.shot=0;};
    begin(f,false);
    let last=frame(m);
    const captured=[0,0];
    const apply=(r,x,y)=>[r.tx+r.a*x+r.c*y,r.ty+r.b*x+r.d*y];
    for(let i=0;i<130&&m.换弹标签;i++){
        m.reloadBurden=burden;
        f.tick();
        const cur=frame(m);
        const [w,e,x,y]=step(last,cur);
        last=cur;
        bound('paired','wrist',Math.max(w,x),59.9,label+' @'+driver.position);
        bound('paired','elbow',Math.max(e,y),49.9,label+' @'+driver.position);
        if(!m.换弹标签)break;
        const k=driver._hand,act=f.rig._mechanisms[k],p=arms[k].parts;
        const idle=arms[1-k].parts,waist=m.pelvis._matrix;
        const gun=(k?m.枪2:m.枪)._matrix;
        const helper=(k?m.nearHand:m.farHand)._matrix;
        const t=act._series?act._series.transfer:act._reloadT;
        const show=act.braced();
        assert.equal(!!idle.holster._visible,show,label+' idle cup');
        assert.ok(!p.holster._visible,label+' carrier trapped by cup');
        if(show){
            const other=(k?m.枪:m.枪2)._matrix, cup=idle.holster;
            const at=apply(f.rig._mechanisms[1-k]._toGun,cup._x,cup._y);
            bound('paired','cup',distance(apply(other,...at),
                [waist.tx+(k?34:79),waist.ty-30]),1e-6,label);
            counters.parked++;
        }
        if(t<0.405||t>0.60)continue;
        if(act._slide){
            assert.ok(p.newMag && p.atWaist && p.caddy._visible,label+' waist transfer');
            const at=apply(act._toGun,p.mag._x,p.mag._y);
            bound('paired','seat',distance(apply(gun,...at),
                [waist.tx+(k?56:27),waist.ty-3]),1e-6,label);
            counters.docked++;
        } else {
            assert.ok(show,label+' missing support');
            const at=apply(act._toGun,act._targetX,act._targetY);
            const err=distance(apply(gun,...at),apply(helper,34,0));
            bound(burden===100?'steady':'accelerated','palm',err,0.1,label+' @'+driver.position);
            counters.contacts++;
        }
        captured[k]++;
    }
    assert.ok(!m.换弹标签,label+' unfinished');
    for(const arm of arms)assert.ok(!arm.parts.holster._visible,label+' cup left on return');
    assert.ok(captured.every(n=>n>=2),label+' missed one hand');
    counters.paired++;
    dispose(f);
}
function run(){
    for(const id of ['枪-手枪-Glock 18','枪-长枪-M4A1','枪-长枪-M4A1狱火'])finalRound(id);
    for(const pair of [
        ['Codex-特勤沙鹰','Glock18狱火'],['Glock 18','P90'],
        ['P90','Mossberg500'],['Mp5 pdw','M3SMG'],['Origin12','KHAOS 12']
    ])for(const ticks of [8,12,18,27,36,44])for(const hand of [0,1])
        interrupt(pair.map(v=>'枪-手枪-'+v),ticks,hand,!!hand);
    for(const name of ['M4A1','M249','AMML3','NLAW','王国毁灭者','M16A1','RShG4Я'])
        for(const t of [7,14,23,27,30])interrupt(['枪-长枪-'+name],t,0,false);
    for(const id of all){
        if(atlas[id].identity.slotUse==='手枪' && id!=='枪-手枪-dominator')
            for(const speed of [100,65.6])paired(id,speed);
        for(const speed of [100,65.6])full(id,speed,false);
        if(atlas[id].gameplayFlags.reloadType==='tube' && +atlas[id].gameplayFlags.capacity>1)
            full(id,65.6,true);
        if(!profiles[id]?.noDrop && atlas[id].gameplayFlags.reloadType!=='tube' &&
            id!=='枪-手枪-Mossberg500' && +atlas[id].gameplayFlags.capacity>1) tactical(id);
    }
    assert.equal(counters.full,all.length*2);
    assert.ok(counters.abandoned>0 && counters.committed>0 && counters.tubes>0);
    console.log(JSON.stringify({passed:true,counters,peaks,
        scope:'Source-level kinematics, unscaled actor coordinates. Flash masks and physical inventory are ports.'}));

}
if(require.main===module)run();
module.exports={all,equip,dispose,convert,frame,step,distance};
