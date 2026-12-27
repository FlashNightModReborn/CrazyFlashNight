'use strict';
// node tools/gun-performance/test-wave-motion.cjs
// #107 executes the production AS2 bodies. Host input, MovieClip/bitmap
// placement, admission, magazine birth and ammo commits are observation ports.
// This suite does not exercise the native display list, slots or damage.
const assert = require('node:assert/strict');
const {environment} = require('../cfn-107/persistent-tests');
const {equippedRifle, pistolFixture} = require('../cfn-107/test-aim-rig-integration');
const batch = require('./batch32.json');
const mechanics = require('./mechanics.json');
const atlas = require('../../data/gun-atlas/atlas.v1.json').dressups;
const {loadVisuals} = require('./test-visual-fixture.cjs');
const ids = batch.waves.flat();
const rifles = ids.filter(id => atlas[id].identity.slotUse === '长枪');
const pistols = ids.filter(id => atlas[id].identity.slotUse === '手枪');
assert.deepEqual([batch.waves.length, ...batch.waves.map(q => q.length)], [4,8,8,8,8]);
assert.deepEqual([new Set(ids).size, rifles.length, pistols.length], [32,24,8]);
assert.deepEqual(Object.keys(batch.profiles).sort(), ids.slice().sort());
const counts = {routes:0, launches:0, reloads:0, commits:0, drops:0, interrupts:0, samples:0};
const near = (a,b,label) => assert.ok(Math.abs(a-b)<1e-5, label + ' ' + a + ' vs ' + b);

function layers(p) {
    return Array.from(p.profile.cuts, ([role]) => {
        const mc=p[role];
        return [role, mc._x+0, mc._y+0, mc._rotation+0, mc._visible];
    });
}
function verifyRest(p) {
    assert.equal(p.active,false,p.id+' original skin');
    assert.deepEqual(layers(p),p.initial,p.id+' rest matrices');
}
function ports(e, enabled=true) {
    const {c,rt}=e, drops=[];
    loadVisuals(rt);
    const api=c.GunAtlasPilot;
    const expose=(name,value)=>{
        c[name]=value;
        rt.setPackage('org.flashNight.arki.unit.Action.Shoot.'+name,value);
    };
    expose('GunPartRig',{
        bind(unit,slot,skin) {
            if (!enabled) return null;
            assert.equal(unit[slot+'_引用'],skin);
            const id=skin.__gunAtlasId;
            const profile=api.get(id);
            if(!profile)return null;
            const p={id,profile,skin,owner:skin.__dressupPlacementIdentity,active:false,
                displayDx:0,displayDy:0,caddy:{_visible:false},follower:{_visible:false}};
            for(const [role,x,y] of profile.cuts) p[role]={_x:x,_y:y,_rotation:0,_visible:true};
            p.initial=layers(p);
            return skin.__gunParts=p;
        },
        pose(p,active){p.active=active;},
        releaseOwned(p){if (p && p.skin?.__gunParts===p) delete p.skin.__gunParts;},
        release(skin){delete skin.__gunParts;}
    });
    expose('GunMagazineDrop',{release(unit,p,slot){
        assert.equal(unit[slot+'_引用'].__gunParts,p,p.id+' drop owner');
        assert.equal(p.active && p.mag._visible,true,p.id+' drop source');
        assert.ok(Number.isFinite(p.mag._x+p.mag._y+p.mag._rotation));
        drops.push([slot,p.id]);
        return true;
    }});
    return {api,drops};
}
function validateData(api) {
    for (const id of ids) {
        const p=api.get(id), entry=batch.profiles[id];
        assert.equal(p.dressupId,id);
        assert.equal(api.get(id),p,id+' stable lookup');
        assert.equal(p.mechanism,entry.mechanism);
        // Body retains the original geometry default. Effective movement
        // is independently authored in the tuning column.
        assert.equal(p.reciprocates,!entry.paths.port);
        assert.equal(api.tuning(id).cycleMode,mechanics[id]?.cycleMode,id+' authored handle');
        assert.deepEqual(Array.from(p.cuts,c=>c[0]).sort(),Object.keys(entry.paths).sort());
        const [ox,oy,z]=entry.registration;
        for(const [role,x,y,contour] of p.cuts) {
            const pin=role==='mag'?entry.lipPx:role==='bolt'?entry.handlePx:null;
            if(pin){
                near(x,(pin[0]-ox)/z,id+' '+role+' pivot.x');
                near(y,(pin[1]-oy)/z,id+' '+role+' pivot.y');
            }
            assert.ok(contour.length>=6 && contour.length===entry.paths[role].length);
            for(let j=0;j<contour.length;j++)
                assert.ok(Math.abs(contour[j]-(entry.paths[role][j]-(j%2?oy:ox))/z)<0.00051,id+' '+role+' vertex '+j);
        }
        if(id==='枪-长枪-M1A1SMG') near(p.anchors.chargingHandle.pullTravelPx,5.5,id+' short handle');
        counts.routes++;
    }
    assert.equal(api.get('枪-手枪-no-such-profile'),null);
}
function mount(f,api,mode,list) {
    return list.map((id,i)=>{
        const m=f.man,u=f.unit,slot=mode==='双枪'?(i?'手枪2':'手枪'):mode;
        const holder=(i?m.枪2:m.枪).枪,skin=holder.装扮,tip=skin.枪口位置;
        assert.equal(u[slot+'_引用'],skin);
        assert.equal(atlas[id].identity.slotUse,slot==='手枪2'?'手枪':slot);
        const profile=api.get(id), pin=profile.pivotCheck;
        holder._matrix.tx=slot==='手枪2'?0:slot==='手枪'?28.5:44.95;
        holder._matrix.ty=slot==='手枪2'?0:slot==='手枪'?-4.5:-5.5;
        tip._x=tip._matrix.tx=pin.x;tip._y=tip._matrix.ty=pin.y;
        u[slot].name=atlas[id].identity.primaryItem;
        u[slot+'_装扮']=skin.__gunAtlasId=id;
        skin.__dressupPlacementIdentity={};
        delete skin.__gunParts;
        return {slot,id,skin,tip,profile};
    });
}
function loadouts(mode) {
    if(mode==='长枪')return rifles.map(id=>[id]);
    if(mode==='双枪')return pistols.map((id,i)=>[id,pistols[(i+1)%pistols.length]]);
    return pistols.map(id=>[id]);
}

// Both branches receive the same marker placement and same clock. Only the
// presentation layer is absent on the control branch.
function fire(mode,mirror,enabled) {
    const {e,c,f,u,m,xy,aim,dir}=mode==='长枪'?
        equippedRifle('persistent',mirror):pistolFixture(mode,false,mirror);
    const {api,drops}=ports(e,enabled);
    const pointer={x:dir*410,y:-112,turn:2,trigger:0,secondary:0};
    c.ServerManager.instance.sampleWorldAim=(owner,w,out)=>{Object.assign(out,pointer);return true;};
    const result=[];
    for(const list of loadouts(mode)) {
        const arms=mount(f,api,mode,list);
        f.tick();
        for(const [index,{slot,id,tip,skin,profile}] of arms.entries()){
            const p=skin.__gunParts;
            assert.equal(!!p,enabled);
            const label=index?'射击2':'射击';
            for(const y of [-112,-297,70]) {
                pointer.y=y;pointer.trigger=index?0:1;pointer.secondary=index?1:0;
                m.prepareStandardShotPose(label);
                assert.ok(m.__gunPoseProbe.ready,id+' ready');
                assert.ok(aim.manualShotPoint(u,m,slot),id+' pointer');
                result.push([xy(tip),xy(skin,tip._x+256,tip._y),xy(index?m.farHand:m.nearHand)]);
                const before=m.__gunPoseProbe.commits;
                m.commitGunPoseShot(slot,u[slot],{},1);
                assert.equal(m.__gunPoseProbe.commits,before);
                if(p)verifyRest(p);
                m.commitGunPoseShot(slot,u[slot],m.__gunPoseToken,1);
                assert.equal(m.__gunPoseProbe.commits,before+1);
                if(p) {
                    const h=profile.anchors.chargingHandle;
                    assert.equal(p.active,true,id+' active');
                    const mode=mechanics[id]?.cycleMode;
                    const moves=mode==null?profile.reciprocates:mode==='reciprocating';
                    near(p.bolt._x,h.x-(moves?h.pullTravelPx:0),id+' handle motion');
                    if(p.port)near(p.port._x,profile.anchors.ejectionPort.x-14,id+' window motion');
                    near(p.mag._x,profile.anchors.magazine.topSeat.x,id+' retained mag');
                    assert.equal(p.mag._visible,true);
                    if(arms.length===2)verifyRest(arms[1-index].skin.__gunParts);
                }
                pointer.trigger=pointer.secondary=0;
                for(let n=0;n<4;n++) f.tick();
                if(p)verifyRest(p);
            }
        }
    }
    assert.deepEqual(drops,[]);
    return result;
}
function compareFire(mode,mirror) {
    const ref=fire(mode,mirror,false),live=fire(mode,mirror,true);
    assert.equal(live.length,ref.length);
    for(const [i,points] of live.entries()){
        for (const [j,point] of points.entries()) {
            near(point.x,ref[i][j].x,mode+' marker/bore/trigger X');
            near(point.y,ref[i][j].y,mode+' marker/bore/trigger Y');
        }
        counts.launches++;
    }
}

function reload(env,mode,mirror,list,offOnly,empty) {
    const {e,api,drops}=env,{c}=e;
    const f=e.fixture(mode),m=f.man,u=f.unit,driver=m.__reloadDriver;
    const R=c.ReloadManager;
    u._matrix.a=mirror?-1:1;
    u.被动技能={枪械师:{启用:false}};
    u.动作A=u.动作B=u.动作C=false;
    c.TargetCacheManager.findHero=()=>u;
    const arms=mount(f,api,mode,list);
    const dual=mode==='双枪';
    for(const arm of arms) {
        const n=Number(atlas[arm.id].gameplayFlags.capacity);
        assert.ok(Number.isFinite(n)&&n>1,arm.id+' capacity');
        u[arm.slot+'弹匣容量']=n;
        u[arm.slot].value.shot=empty?n:1;
        arm.progress={hidden:false,fresh:false,mag:0,bolt:0};
    }
    const hits=[];
    m.换弹匣=m.主手换弹匣=m.副手换弹匣=()=>hits.push(driver.frameIndex);
    function start() {
        drops.length=0;
        R.beginReloadInput(m,u);
        R.bumpReloadGeneration(m);
        m.换弹标签=true;
        m.startReloadPose(dual?(offOnly?'副手换弹匣':'主手换弹匣'):'换弹匣');
    }
    // First bind directly into reload. Both hands have independent tickets.
    start();
    for(let frame=0;frame<130&&m.换弹标签;frame++){
        m.reloadBurden=mirror?127:100;
        f.tick();
        if(!m.换弹标签)break;
        counts.samples++;
        const current=arms[driver._hand];
        const {id,skin,profile,progress}=current;
        const p=skin.__gunParts;
        assert.ok(p && p.active,id+' active');
        if(dual) verifyRest(arms[1-driver._hand].skin.__gunParts);
        for(const part of [m.nearHand,m.farHand,m.nearFore,m.farFore,m.枪,...(dual?[m.枪2]:[])]) {
            const q=part._matrix;
            assert.ok(Number.isFinite(q.tx+q.ty+q.a+q.b+q.c+q.d) && Math.abs(q.a*q.d-q.b*q.c)>0.01,
                id+' finite non-degenerate pose');
        }
        const seat=profile.anchors.magazine.topSeat;
        progress.mag=Math.max(progress.mag,Math.hypot(p.mag._x-seat.x,p.mag._y-seat.y));
        progress.bolt=Math.max(progress.bolt,Math.abs(p.bolt._x-profile.anchors.chargingHandle.x));
        progress.hidden ||= !p.mag._visible;
        progress.fresh ||= p.newMag && p.mag._visible;
        if (!p.mag._visible || p.newMag) {
            const sample=layers(p);
            const n=drops.length;
            f.rig.syncPose();
            assert.deepEqual(layers(p),sample,id+' repeatable sample');
            assert.equal(drops.length,n,id+' no duplicate ejection on resample');
        }
    }
    assert.equal(m.换弹标签,false,'reload finished');
    const expected=offOnly?arms.slice(1):arms;
    assert.deepEqual(drops,expected.map(a=>[a.slot,a.id]),'one discard per physical slot');
    assert.deepEqual(hits,dual?(offOnly?[100]:[76,100]):[mode==='长枪'?74:72]);
    for(const arm of arms)verifyRest(arm.skin.__gunParts);
    for(const {id,profile,progress:t} of expected) {
        assert.ok(t.hidden&&t.fresh&&t.mag>8,id+' visible replacement');
        const travel=profile.anchors.chargingHandle.pullTravelPx;
        if(!empty) near(t.bolt,0,id+' stays chambered');
        else assert.ok(t.bolt>travel*0.6&&t.bolt<=travel+0.0001,id+' rack '+t.bolt+'/'+travel);
    }
    counts.reloads++;
    counts.commits+=hits.length;
    counts.drops+=drops.length;
    const previous=hits.length;
    // Cancel once before release, once after release. Neither may grant ammo.
    for (const after of [false,true]) {
        start();
        for(let i=0;i<20;i++) {
            f.tick();
            if(!after||drops.length>0)break;
        }
        assert.equal(drops.length,after?1:0,'drop edge');
        R.cancelReload(m,true);
        f.tick();
        assert.equal(m.换弹标签,false);
        assert.equal(hits.length,previous,'cancelled shot count');
        assert.equal(drops.length,after?1:0,'no late drop after cancel');
        for(const a of arms)verifyRest(a.skin.__gunParts);
        counts.interrupts++;
    }
}
const e=environment(),env={e,...ports(e)};
e.c.LongGunSubWeaponCore.hasSubweapon=()=>false;
e.c.ShootCore.stopForReload=()=>{};
validateData(env.api);
for(const mode of ['长枪','手枪','手枪2','双枪']) for(const mirror of [false,true]) {
    compareFire(mode,mirror);
    for(const list of loadouts(mode)) {
        reload(env,mode,mirror,list,false,true);
        if(mode==='双枪')reload(env,mode,mirror,list,true,false);
    }
}
assert.equal(counts.commits,counts.drops);
assert.equal(counts.launches,336);
assert.equal(counts.commits,128);
console.log(JSON.stringify({passed:true,counts,scope:'AS2 production source ports; no CS6, pixels, ammo or physical drop claim'}));
