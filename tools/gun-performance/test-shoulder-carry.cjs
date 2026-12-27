'use strict';
// Compare unmodified and fitted poses in the same source VM. Mocked poses and
// timestamps only. The native controller, art frames, and projectiles need FP20.
const assert = require('node:assert/strict');
const {equip,dispose,convert,frame,step,distance} = require('./test-kinematic-motion.cjs');
const {c} = require('./test-series-motion.cjs');
const names = ['M202火箭发射器','M202FLASH','PF98A','Antigravity-SBC大炮','王国毁灭者'];
const matrix = obj => ['a','b','c','d','tx','ty'].map(k=>obj._matrix[k]);
const counts = {shots:0, angles:0, worstOrigin:0, worstAngle:0, worstRaise:0, maxContact:0};
const masks = [];
const rad = Math.PI/180;

function capture(id, mirror, fit) {
    const {f,m,u,arms:[arm]} = equip([id],mirror);
    const {skin,tip} = arm;
    const motion = f.rig._mechanisms[0];
    const carry = () => motion._stance.carryAngle ?? 0;
    const target = (fit?.roll ?? 0) * rad;
    const sample = () => ({
        gun:matrix(m.枪), angle:Math.atan2(m.枪._matrix.b,m.枪._matrix.a),
        point:convert(skin,tip._x,tip._y), marker:[tip._x,tip._y]
    });
    function inSkin(clip,x,y) {
        const point={x,y};
        clip.localToGlobal(point);skin.globalToLocal(point);
        return [point.x,point.y];
    }
    function validateContacts() {
        for (const [hand,expected] of [[m.nearHand,fit.trigger],[m.farHand,fit.grip]]) {
            const delta=distance(inSkin(hand,34,0),[expected.x,expected.y]);
            assert.ok(delta<1,id+' hand contact '+delta);
            counts.maxContact=Math.max(counts.maxContact,delta);
        }
    }
    c.goal=NaN;
    u.长枪.value.shot=0;
    for (let i=0;i<12;i++) f.tick();
    const rest=sample();
    if (!mirror) {
        // Sample in the upper body's coordinate system, relative to its head pivot.
        const h=m.head._matrix;
        masks.push({id,fitted:!!fit,roll:fit?.roll||0,origin:inSkin(m,h.tx,h.ty),
            x:inSkin(m,h.tx+1,h.ty),y:inSkin(m,h.tx,h.ty+1)});
    }
    if (fit) validateContacts();
    const joints=frame(m);
    const result=[];
    for (const goal of [0,-18,16]) {
        u.__tacticalAimSession={manualValid:true,mouseFacing:true};
        c.goal=goal;
        f.tick();
        if (fit && goal===0) {
            const rise=Math.max(...step(joints,frame(m)));
            assert.ok(rise<=38,id+' first aim joint step '+rise);
            counts.worstRaise=Math.max(counts.worstRaise,rise);
        }
        result.push(sample());
        u.动作A=true;
        for (let t=0;t<12;t++) {
            f.tick();
            if (t%3===0) {
                const n=m.__gunPoseProbe.commits;
                m.prepareStandardShotPose('射击');
                assert.ok(m.__gunPoseProbe.ready,id+' failed preparation');
                result.push(sample());
                m.commitGunPoseShot('长枪',u.长枪,m.__gunPoseToken,1);
                assert.equal(m.__gunPoseProbe.commits,n+1);
                if (fit) counts.shots++;
            }
            result.push(sample());
        }
        u.动作A=false;
        m.prepareStandardShotPose('射击');
        m.restoreGunPresentation();
        result.push(sample());
    }
    c.goal=NaN;
    delete u.__tacticalAimSession;
    // Wait out the 16-frame recoil envelope and the 10-frame carry blend,
    // before the independent 44-frame standing-rest transition takes over.
    for (let i=0;i<26;i++) f.tick();
    if (fit) {
        assert.ok(Math.abs(carry()-target)<1e-7,id+' carry did not settle');
        validateContacts();
        // Exercise the PF98A's second-frame replacement and the SBC child timeline.
        // The mocked host has no overlay timeline of its own.
        if (id.endsWith('PF98A')) {
            const prior=[tip._x,tip._y];
            skin._currentframe=2;
            tip._x=386.1;tip._y=-65.55;
            f.tick();
            assert.equal(motion._stance.carryAngle,0,'PF98A retracted');
            assert.deepEqual([tip._x,tip._y],[386.1,-65.55]);
            skin._currentframe=1;
            [tip._x,tip._y]=prior;
        } else if (id.endsWith('SBC大炮')) {
            for (const phase of [2,3,4]) {
                skin.动画._currentframe=phase;
                f.tick();
                assert.equal(motion._stance.carryAngle,0,'SBC charging '+phase);
                assert.equal(skin.动画._currentframe,phase);
            }
            skin.动画._currentframe=1;
        }
        skin.枪口位置0=tip;
        f.tick();
        assert.equal(carry(),0,id+' aliased marker');
        delete skin.枪口位置0;
        for (let i=0;i<11;i++) f.tick();
        assert.ok(Math.abs(carry()-target)<1e-7,id+' return to carry');
        if (fit.brace) {
            const settled=sample();
            assert.ok(Math.abs(settled.angle)<0.001,id+' tilted brace');
            assert.ok(distance(rest.point,settled.point)<1e-6,id+' brace failed to settle');
            validateContacts();
        }
    }
    dispose(f);
    return {rest,result};
}

for (const name of names) {
    const id='枪-长枪-'+name;
    const setting=c.GunAtlasPilot.tuning(id);
    const fit=setting.fit;
    if (name.startsWith('M202')) assert.ok(fit?.brace && !fit.roll && !fit.stock,id+' missing brace');
    else assert.ok(fit && fit.roll<0 && fit.roll>=-12,id+' missing fit');
    for (const mirror of [false,true]) {
        delete setting.fit;
        let original;
        try { original=capture(id,mirror,null); } finally { setting.fit=fit; }
        const changed=capture(id,mirror,fit);
        assert.ok(Math.abs(changed.rest.angle-original.rest.angle-(fit.roll||0)*rad)<1e-7,id+' roll');
        assert.ok(distance(original.rest.point,changed.rest.point)<1e-6,id+' neutral outlet');
        assert.equal(original.result.length,changed.result.length);
        for (let i=0;i<changed.result.length;i++) {
            const a=original.result[i],b=changed.result[i];
            const delta=distance(a.point,b.point);
            const angle=Math.abs(a.angle-b.angle);
            assert.ok(delta<1e-6 && angle<1e-7,id+' launch or visible axis drift at '+i);
            assert.deepEqual(a.marker,b.marker);
            assert.ok(a.gun.every((v,j)=>Math.abs(v-b.gun[j])<1e-6),id+' active transform at '+i);
            counts.worstOrigin=Math.max(counts.worstOrigin,delta);
            counts.worstAngle=Math.max(counts.worstAngle,angle);
            counts.angles++;
        }
    }
}
console.log(JSON.stringify(process.argv.includes('--masks') ? masks : counts));
