'use strict';
// Executes real #107 pose, transition, aim, recoil and cadence AS2 bodies.
// Matrix/Host, admitted shot receipt and accessory attachment points are
// controlled ports. This is not a renderer, native event-order or ammo test.
// Optional --r1 <path-to-frozen-source-root> also compares the old pilot.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {equippedRifle, pistolFixture} = require('../cfn-107/test-aim-rig-integration.js');
const shoot = 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const r1Flag = process.argv.indexOf('--r1');
const oldRoot = r1Flag < 0 ? null : path.resolve(process.argv[r1Flag + 1]);
const oldFiles = new Set(['PersistentGunRig.as', 'GunReloadDriver.as', 'GunMechanismPose.as']);
function snapshot(source, file) {
    return oldFiles.has(path.basename(file))
        ? fs.readFileSync(path.join(oldRoot, file), 'utf8').replace(/^\uFEFF/, '') : source;
}
// Installed grip points from the kit assessed separately by test-mods.cjs.
const cases = [
    ['M4A1',100,116,-3], ['M4A1狱火',100,118,3], ['AK47',120,128,5],
    ['M249',80], ['Mossberg500',330], ['Glock 18',75], ['P90',70]
];
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const compare = (a,b) => Object.fromEntries(Object.keys(a).map(k => [k,distance(a[k],b[k])]));
const peak = steps => Object.fromEntries(Object.keys(steps[0]).map(k => [k,Math.max(...steps.map(x => x[k]))]));
const rounded = d => Math.round(1000*d)/1000;
let receipts = 0;
function run([name,ms,gx,gy],variant,order,mirror,y=-112,limit=31) {
    const slot = ['Glock 18','P90','Mossberg500'].includes(name) ? '手枪' : '长枪';
    const transform = variant==='r1' ? snapshot : undefined;
    const {e,c,u,m,f,xy,dir,aim} = slot==='长枪'
        ? equippedRifle('persistent',mirror,transform)
        : pistolFixture(slot,false,mirror,transform);
    require('./test-visual-fixture.cjs').loadVisuals(e.rt);
    e.rt.load(shoot+'FireCadenceState.as');
    const id='枪-'+slot+'-'+name;
    const profile=c.GunAtlasPilot.get(id);
    const skin=m.枪.枪.装扮,tip=skin.枪口位置;
    const p={id,profile,skin,displayDx:0,displayDy:0};
    if (gx!==undefined) p.grip={x:gx,y:gy};
    for(const [role,x,y] of profile.cuts) p[role]={_x:x,_y:y,_rotation:0,_visible:true};
    if(name==='Mossberg500') p.shell={_x:70,_y:-16,_visible:false};
    tip._x=tip._matrix.tx=profile.pivotCheck.x;
    tip._y=tip._matrix.ty=profile.pivotCheck.y;
    u[slot].name=name;
    c.GunPartRig={bind(actor,which,art) {
        assert.equal(actor[which+'_引用'],art);
        return variant==='plain' ? null : art.__gunParts=p;
    },pose(parts,active){parts.active=active;},releaseOwned(){},release(){}};
    e.rt.setPackage('org.flashNight.arki.unit.Action.Shoot.GunPartRig',c.GunPartRig);
    skin.__gunAtlasId=id;
    skin.__dressupPlacementIdentity={};
    const input={x:400*dir,y,turn:2,trigger:0,secondary:0,valid:true};
    c.ServerManager.instance.sampleWorldAim=(owner,world,out)=>{Object.assign(out,input);return true;};
    const snap=()=>({wrist:xy(m.farHand),elbow:xy(m.farFore),palm:xy(m.farHand,34,0),
        trigger:xy(m.nearHand),tip:xy(tip),bore:xy(skin,tip._x+256,tip._y)});
    const launches=[],steps=[],rewrites=[],frames=[],displacements=[];
    const cadence=new c.FireCadenceState();
    let fire=false, i=0;
    function admit() {
        if(!fire) return;
        fire=false;
        const ordinary=snap();
        m.prepareStandardShotPose('射击');
        assert.ok(m.__gunPoseProbe.ready);
        if(order==='mouse') assert.ok(aim.manualShotPoint(u,m,slot),'fresh admitted pointer');
        const prepared=snap();
        launches.push({i,tip:prepared.tip,bore:prepared.bore,trigger:prepared.trigger});
        const point=profile.anchors.muzzle.visualTip;
        const fx=xy(skin,point.x+p.displayDx,point.y+p.displayDy);
        m.commitGunPoseShot(slot,u[slot],m.__gunPoseToken,1);
        if(variant==='r2') {
            assert.ok(distance(fx,xy(skin,point.x,point.y))<1e-5,name+' post-shot flash projection');
            assert.equal(p.displayDx,0); assert.equal(p.displayDy,0);
        }
        rewrites.push(compare(ordinary,snap()));
    }
    if(order==='keyboard') {
        u.动作A=true;u.被动技能={};c._root.快捷技能栏2='';aim.end(u);
        m.__persistentMovement=admit;
    } else m.开始射击=admit;
    f.tick();
    let prev=snap();
    const origin=prev;
    let due=0;
    for(i=0;i<limit+18;i++){
        if(i===due && i<limit) {
            fire=true;
            assert.ok(cadence.prepare(ms,i>0));
            cadence.commit();due+=cadence.plannedFrames;
        }
        input.trigger=order==='keyboard'?0:1;
        f.tick();
        assert.ok(!fire,name+' missing emission');
        const current=snap();
        frames.push(current);
        steps.push(compare(prev,current));
        displacements.push(compare(origin,current));
        if(name==='Mossberg500' && variant==='r2' && i===3) {
            assert.equal(p.pump._x,109,'pump reaches the rear stop at the ejection tick');
            const palm={...current.palm};skin.globalToLocal(palm);
            assert.ok(Math.abs(palm.x-(p.pump._x-31))<1 && Math.abs(palm.y-p.pump._y)<1,
                'palm rides the pump');
        }
        prev=current;
    }
    assert.equal(m.__gunPoseProbe.commits,launches.length);
    assert.ok(launches.length>=1);
    assert.ok(steps.every(step=>Object.values(step).every(Number.isFinite)),name+' finite');
    return {launches,frames,steps,peak:peak(steps),rewrites,displacements};
}
function compareLaunches(a,b) {
    assert.equal(a.launches.length,b.launches.length);
    for (const [i,shot] of a.launches.entries()) {
        const original=b.launches[i];
        assert.equal(shot.i,original.i);
        for (const key of ['tip','bore','trigger']) assert.ok(distance(shot[key],original[key])<1e-5,
            key+' changed at emission '+shot.i);
        receipts++;
    }
}
const report=[];
for(const item of cases) for(const order of ['mouse','keyboard']) for(const mirror of [false,true]) {
    const [name,,gx]=item;
    const plain=run(item,'plain',order,mirror);
    const r2=run(item,'r2',order,mirror);
    compareLaunches(r2,plain);
    if (gx!==undefined) {
        assert.ok(r2.peak.palm<2.4 && r2.peak.elbow<2.5,name+' no support wrist snap');
        if(order==='mouse') assert.ok(r2.rewrites[0].palm<1e-5,'first shot retains the grip');
    } else if (name==='M249') {
        assert.ok(r2.peak.palm<plain.peak.palm*0.6 && r2.peak.tip<plain.peak.tip*0.6,'steady M249');
        assert.ok(peak(r2.displacements).tip>2,'weight is still visible');
        assert.ok(r2.displacements.at(-1).tip<1e-5,'settled after burst');
    } else if (name==='Mossberg500') {
        assert.ok(r2.peak.palm<4 && r2.peak.elbow<5 && r2.peak.trigger<2.1,'pre-held shotgun');
        assert.ok(r2.displacements.at(-1).palm<1e-5,'pump returns to its pre-held rest');
    } else if (name==='P90') {
        const held=distance(r2.frames[0].trigger,plain.frames[0].trigger);
        assert.ok(held>5 && held<8.5,'P90 close carry at the first display frame');
        assert.ok(r2.peak.palm<1.3 && r2.peak.elbow<1.2 && r2.peak.trigger<1.4 && r2.peak.tip<1.6,
            'P90 supported through burst');
        assert.ok(r2.displacements.at(-1).palm<1e-5 && r2.displacements.at(-1).tip<1e-5,'P90 returns to carry');
        if(order==='mouse')assert.ok(r2.rewrites[0].palm<1e-5,'P90 no first-frame snap');
    } else {
        for(const [i,frame] of r2.frames.entries()) assert.deepEqual(frame,plain.frames[i],'stock '+name);
    }
    let r1;
    if(oldRoot) {
        r1=run(item,'r1',order,mirror);
        compareLaunches(r2,r1);
        if(name==='M249') assert.ok(r2.peak.tip<r1.peak.tip*0.6);
        if((gx!==undefined && order==='mouse')||name==='Mossberg500')
            assert.ok(r2.peak.palm<r1.peak.palm*0.4);
    }
    if(!mirror)report.push({name,order,commits:r2.launches.length,palm:rounded(r2.peak.palm),
        elbow:rounded(r2.peak.elbow),tip:rounded(r2.peak.tip),r1Palm:r1&&rounded(r1.peak.palm),
        r1Tip:r1&&rounded(r1.peak.tip)});
}
console.log(JSON.stringify({passed:true,scope:'AS2 source port, world coordinates; no native or pixel proof',
    receipts,report},null,2));
