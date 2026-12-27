'use strict';
// Exercise production AS2 methods against the existing #107 Matrix/MovieClip
// port. No claims about AVM1 placement, painted pixels, or native frame timing.
const assert = require('node:assert/strict');
const {environment} = require('../cfn-107/persistent-tests');
const {fixture, c, rt} = environment();
require('./test-visual-fixture.cjs').loadVisuals(rt);
const root = c._root;
const clock = root.帧计时器;
const ids = ['枪-长枪-M4A1','枪-长枪-M4A1狱火','枪-长枪-AK47','枪-长枪-M249',
    '枪-手枪-Glock 18','枪-手枪-P90','枪-手枪-Mossberg500'];
const drops=[];
c.GunMagazineDrop={release(unit,p,slot){
    assert(p.active && p.mag._visible && p===unit[slot+'_引用'].__gunParts);
    drops.push({id:p.id,slot,x:p.mag._x,y:p.mag._y});return true;
}};
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.GunMagazineDrop',c.GunMagazineDrop);
const port = {
    bind(unit,slot,skin) {
        assert.equal(unit[slot+'_引用'],skin);
        const id=skin.__gunAtlasId, profile=c.GunAtlasPilot.get(id);
        if (!profile || !ids.includes(id)) return null;
        const a=profile.anchors;
        const piece=(p,visible=true)=>({_x:p.x,_y:p.y,_rotation:0,_visible:visible});
        const p={id,profile,active:false};
        if (id.endsWith('Mossberg500')) {
            p.pump=piece(a.chargingHandle);
            p.shell=piece(a.magazine.wellCenter,false);
        } else {
            p.mag=piece(a.magazine.topSeat); p.bolt=piece(a.chargingHandle);
            if(id.includes('M4A1'))p.port=piece(a.ejectionPort);
            if(id.endsWith('M249')){
                p.cover=piece({x:77,y:-55});p.belt=piece({x:54,y:-54});
            }
        }
        p.initial=raw(p);
        return skin.__gunParts=p;
    },
    pose(p,active){p.active=active;},
    releaseOwned(p){if (p && p.skin?.__gunParts===p) delete p.skin.__gunParts;},
        release(skin){delete skin.__gunParts;}
};
c.GunPartRig=port;
rt.setPackage('org.flashNight.arki.unit.Action.Shoot.GunPartRig',port);
c.LongGunSubWeaponCore.hasSubweapon=()=>false;
c.ShootCore.stopForReload=()=>{};
const raw = p => Object.fromEntries(Object.entries(p).filter(([,v])=>v&&v._x!=null)
    .map(([k,v])=>[k,[v._x,v._y,v._rotation+0,v._visible]]));
const xy=m=>[m._matrix.tx,m._matrix.ty];
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function install(f,id,second=false) {
    const m=f.man, skin=(second?m.枪2:m.枪).枪.装扮;
    const holder=skin._parent;
    holder._matrix.tx=second||f.unit.攻击模式==='手枪2'?0:id.includes('长枪')?44.95:28.5;
    holder._matrix.ty=holder._matrix.tx===0?0:id.includes('长枪')?-5.5:-4.5;
    skin.__gunAtlasId=id;skin.__dressupPlacementIdentity={};
    return skin;
}
function rig(mode,id,secondary,mirror=false) {
    const f=fixture(mode), m=f.man, u=f.unit;
    c.TargetCacheManager.findHero=()=>u;
    u._matrix.a=mirror?-1:1;
    u.被动技能={枪械师:{启用:false}};u.动作A=u.动作B=u.动作C=false;
    const a=install(f,id), b=secondary&&install(f,secondary,true);
    const commits=[];
    m.换弹匣=m.主手换弹匣=m.副手换弹匣=()=>commits.push(m.__reloadDriver.frameIndex);
    const start=(second=false)=>{
        c.ReloadManager.beginReloadInput(m,u);
        c.ReloadManager.bumpReloadGeneration(m);
        m.换弹标签=true;
        m.startReloadPose(mode==='双枪'?(second?'副手换弹匣':'主手换弹匣'):'换弹匣');
    };
    return {f,m,u,a,b,commits,start};
}
let maxSeam=0, seams=0;let samples=0, contacts=0, bindChecks=0;
for (const id of ids) for(const mode of id.includes('长枪')?['长枪']:['手枪','手枪2']) {
    for(const mirror of [false,true]) {
        const {f,m,a}=rig(mode,id,null,mirror);
        f.rig.syncPose();
        const assertBind=(held=false)=>{
            for(const arm of (held?[f.rig._arms[0]]:f.rig._arms)){
                for(const i of [arm.upperIndex,arm.foreIndex,arm.handIndex]){
                    const actual=f.rig._parts[i]._matrix, expected=f.rig._bind[i];
                    assert.ok(dist([expected.tx,expected.ty],[actual.tx,actual.ty])<0.06,
                        id+' exact authored joint '+i);
                    bindChecks++;
                }
            }
        };
        // Large sidearms have an authored carry offset. The prepared
        // launch, including both wrist chains, must still match the bind.
        const preHeld=id.endsWith('Mossberg500')||id.endsWith('P90');
        if(preHeld)m.prepareStandardShotPose('射击');
        assertBind();
        // Only supported underbarrel hosts produce a displaced grip.
        if (id.includes('M4A1') || id.endsWith('AK47')) a.__gunParts.grip={x:118,y:14};
        f.rig.syncPose();
        const palm=xy(m.farHand);
        m.prepareStandardShotPose('射击');
        assertBind(true);
        if(!preHeld) assert.ok(dist(palm,xy(m.farHand))<0.06,'held grip must survive prepare');
    }
}
for(const id of ids)for(const mode of id.includes('长枪')?['长枪']:['手枪','手枪2']) {
    for(const mirror of [false,true]) {
        const {f,m,u,a,start,commits}=rig(mode,id,null,mirror);
        u[mode].value.shot=u[mode+'弹匣容量']=30;
        drops.length=0; start(); // Bind from reload, before a normal stance sees this skin.
        m.reloadBurden=mirror?127:100;
        f.tick();
        const p=a.__gunParts;
        const initial=p.initial;
        const peaks={};
        const rows=c.PlayerGunPoseProfile.get(mode).names.map(()=>new c.Matrix());
        const wid=c.PlayerGunPoseProfile.get(mode).names.indexOf('farHand');
        let hidden=false;
        for(let i=0;i<86&&m.换弹标签;i++){
            f.tick();
            if(!m.换弹标签) break;
            assert.ok(p.active,id);
            const snap=raw(p);samples++;
            for(const [key,values] of Object.entries(snap)){
                for(let k=0;k<3;k++){
                    assert.ok(Number.isFinite(values[k]));
                    peaks[key]=Math.max(peaks[key]||0,Math.abs(values[k]-initial[key][k]));
                }
            }
            if(p.mag && !p.mag._visible) hidden=true;
            if(p.shell && p.shell._visible) hidden=true;
            if(m.__reloadDriver.elapsed>=8) {
                assert.ok(m.__reloadDriver.sample(rows,0,0));
                assert.ok(dist(xy(m.farHand),[rows[wid].tx,rows[wid].ty])<0.0001,id+' arm oracle');
                // Independent raw-track reference. Transform the authored elbow
                // and wrist insertions through the displayed parent segments.
                const d=m.__reloadDriver;
                const active=d._mechanisms;d._mechanisms=null;
                try { assert.ok(d.sample(rows,0,0)); } finally { d._mechanisms=active; }
                for(const arm of f.rig._arms) {
                    const links=[arm.upperIndex,arm.foreIndex,arm.handIndex];
                    for(let i=0;i<2;i++){
                        let a=links[i],b=links[i+1];
                        const q=rows[a],w=rows[b], newQ=f.rig._parts[a]._matrix,newW=f.rig._parts[b]._matrix;
                        const delta={x:w.tx-q.tx,y:w.ty-q.ty};
                        const det=q.a*q.d-q.b*q.c;
                        const x=(q.d*delta.x-q.c*delta.y)/det,y=(-q.b*delta.x+q.a*delta.y)/det;
                        const predicted=[newQ.tx+newQ.a*x+newQ.c*y,newQ.ty+newQ.b*x+newQ.d*y];
                        const err=dist(predicted,[newW.tx,newW.ty]);
                        assert.ok(err<1e-6, 'seam '+err);
                        maxSeam=Math.max(maxSeam,err);
                        seams++;
                    }
                }
                // Verify the projected contact, not just finite matrices.
                const mo=f.rig._mechanisms[0];
                if(mo._reach===1){
                    const gun=m.枪._matrix,g=mo._toGun,h=m.farHand._matrix;
                    const x=g.a*mo._targetX+g.c*mo._targetY+g.tx;
                    const y=g.b*mo._targetX+g.d*mo._targetY+g.ty;
                    const cx=gun.a*x+gun.c*y+gun.tx,cy=gun.b*x+gun.d*y+gun.ty;
                    assert.ok(dist([cx,cy],[h.tx+34*h.a,h.ty+34*h.b])<0.5,id+' palm contact');
                    contacts++;
                }
            }
            f.rig.syncPose();
            assert.deepEqual(raw(p),snap,'same progress is idempotent');
        }
        assert.equal(drops.length,p.pump?0:1,id+' exactly one discard even on repeated samples');
        if(p.mag)assert.equal(drops[0].slot,mode);
        assert.ok(hidden,id+' removes magazine or feeds shell');
        assert.deepEqual(commits,[mode==='长枪'?74:72]);
        assert.equal(p.active,false);
        assert.deepEqual(raw(p),initial,id+' restore');
        if(p.mag)assert.ok(peaks.mag>20 && peaks.bolt>6,id);
        if(p.pump)assert.ok(peaks.pump>18 && peaks.shell>12);
        if(p.cover)assert.ok(peaks.cover>45 && peaks.belt>12);
        if(p.port)assert.ok(peaks.port>=10);
        m.prepareStandardShotPose('射击');
        const ok=m.__gunPoseToken;
        m.commitGunPoseShot(mode,u[mode],{},1);
        assert.equal(p.active,false,'invalid token rejected');
        m.commitGunPoseShot(mode,u[mode],ok,5);
        if(p.port)assert.equal(p.port._x,initial.port[0]-14);
        if(id.endsWith('P90'))assert.equal(p.active,false);
        if(p.belt) {
            assert.equal(p.bolt._x,initial.bolt[0],id+' stationary handle');
            assert.equal(p.belt._x,initial.belt[0]-2,id+' feed link step');
            assert.equal(p.belt._y,initial.belt[1]-5,id+' feed link lift');
        }
        else if(p.port || id.endsWith('P90'))assert.equal(p.bolt._x,initial.bolt[0]);
        else if(p.bolt)assert.ok(p.bolt._x<initial.bolt[0]);
        for(let i=0;i<8;i++){
            f.tick();
            if(i===2&&p.pump){
                assert.equal(p.pump._x,109);
                const tucked=xy(m.枪);
                m.prepareStandardShotPose('射击');
                assert.ok(dist(tucked,xy(m.枪))<40,'no full-body pumping stroke');
            }
        }
        assert.equal(p.active,false);
        assert.deepEqual(raw(p),initial,id+' shot restore');
        start();
        for(let i=0;i<14;i++)f.tick();
        c.ReloadManager.cancelReload(m,true);
        assert.equal(p.active,false);
        assert.deepEqual(raw(p),initial,id+' interrupt');
    }
}
for (const second of [false,true]){
    const {f,m,a,b,start,commits}=rig('双枪',ids[4],ids[5]);
    f.rig.syncPose();
    drops.length=0; start(second);
    let seen=0;
    for(let i=0;i<75&&m.换弹标签;i++){
        f.tick();
        if(!m.换弹标签)break;
        const off=m.__reloadDriver._hand===1;
        assert.equal(a.__gunParts.active,!off);
        assert.equal(b.__gunParts.active,off);
        seen|=off?2:1;
    }
    assert.equal(seen,second?2:3);
    assert.deepEqual(drops.map(v=>v.slot),second?['手枪2']:['手枪','手枪2']);
    assert.deepEqual(commits,second?[100]:[76,100]);
    assert.equal(a.__gunParts.active||b.__gunParts.active,false);
}
{
    const {f,m,a,start}=rig('长枪',ids[0]);
    start();
    for(let i=0;i<13;i++)f.tick();
    const p=a.__gunParts;
    a.__dressupPlacementIdentity={};
    p.mag._x=123456;
    c.ReloadManager.cancelReload(m,true);
    assert.equal(p.mag._x,123456,'late reset cannot write through a rebound reference');
}
{
    const {f,m,a,start,commits}=rig('手枪',ids[6]);
    start();f.tick();
    m.perRoundReload=true;
    const driver=m.__reloadDriver;
    const p=a.__gunParts;
    const phases=[];
    for(let pass=0;pass<3;pass++){
        driver.redirect(31);
        const arc=[];
        for(let n=31;n<38;n++){
            driver.position=n;f.rig.syncPose();
            arc.push(raw(p));
            assert.equal(p.pump._x,135);
        }
        phases.push(arc);
    }
    assert.deepEqual(phases[0],phases[1]);
    assert.deepEqual(phases[1],phases[2]);
    assert.ok(phases[0].some(step=>step.shell[3]));
    assert.equal(phases[0].at(-1).shell[3],false);
    assert.deepEqual(commits,[],'visual resampling never commits ammo');
    c.ReloadManager.cancelReload(m,true);
    assert.deepEqual(raw(p),p.initial);
}
{
    const {f,m,a,start}=rig('长枪',ids[0]);
    c.LongGunSubWeaponCore.getManualReloadBurden=()=>80;
    c.LongGunSubWeaponCore.isManualReloadRequest=()=>true;
    start();
    for(let i=0;i<17;i++) f.tick();
    assert.equal(a.__gunParts.active,false,'manual secondary reload must leave primary magazine in place');
    c.LongGunSubWeaponCore.isManualReloadRequest=()=>false;
    c.ReloadManager.cancelReload(m,true);
}
// The spare stands against the actor's belt while the active hand lowers
// the well. Test both orders and facing directions in the actor's local space.
let dockedPairs=0;
for (const mirror of [false,true]) for (const second of [false,true]){
    drops.length=0;
    const {f,m,a,b,start,commits}=rig('双枪',ids[4],ids[4],mirror);
    f.rig.syncPose();start(second);
    let seats=[[],[]];
    const at=(t,x,y)=>[t.a*x+t.c*y+t.tx,t.b*x+t.d*y+t.ty];
    for(let i=0;i<100&&m.换弹标签;i++){
        f.tick();
        if(!m.换弹标签)break;
        const driver=m.__reloadDriver,j=driver._hand;
        const mo=f.rig._mechanisms[j], p=(j?b:a).__gunParts;
        f.rig.syncPose();
        if(!p.atWaist)continue;
        const point=at((j?m.枪2:m.枪)._matrix,...at(mo._toGun,p.mag._x,p.mag._y));
        const pelvis=m.pelvis._matrix;
        assert.ok(p.mag._visible&&p.newMag);
        assert.ok(dist(point,[pelvis.tx+(j?56:27),pelvis.ty-3])<2,'spare moved away from belt');
        seats[j].push(p.mag._y);
    }
    for(const a of seats.slice(second?1:0)){
        assert(a.length>=3 && Math.max(...a)-Math.min(...a)>20,'magazine well did not press down');
        dockedPairs++;
    }
    assert.deepEqual(drops.map(x=>x.slot),second?['手枪2']:['手枪','手枪2']);
    assert.deepEqual(commits,second?[100]:[76,100]);
}
// Weapon retirement, cancellation before the latch, and a missed threshold
// during a low frame never produce speculative or repeated spawns.
for(const j of [0,1,2,3,4,5]){
    const id=ids[j],mode=j<4?'长枪':'手枪';
    const {f,m,a,start}=rig(mode,id);
    drops.length=0;start();f.tick();
    c.ReloadManager.cancelReload(m,true);
    assert.equal(drops.length,0);
    start();f.tick();
    const d=m.__reloadDriver;
    d.position=d._section.start+0.55*(d._section.commit-d._section.start);
    f.rig.syncPose();f.rig.syncPose();
    assert.equal(drops.length,1,'skipped release '+id);
    a.__dressupPlacementIdentity={};
    f.rig.syncPose();
    assert.equal(drops.length,1,'same-path visual rebinding '+id);
    c.ReloadManager.cancelReload(m,true);
    assert.equal(drops.length,1,'interruption re-emission '+id);
}
assert.ok(contacts>250);
console.log(JSON.stringify({passed:true,skins:ids.length,dockedPairs,samples,contacts,bindChecks,seams,maxSeam,scope:'AS2 source port; no CS6/AVM1 or visual claim'}));
