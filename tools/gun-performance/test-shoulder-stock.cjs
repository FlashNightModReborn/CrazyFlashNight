'use strict';
// Source pose and first-frame alpha inputs. No SWF rendering or timeline I/O.
const assert=require('node:assert/strict');
const {equip,dispose,convert,frame,step,distance}=require('./test-kinematic-motion.cjs');
const {c}=require('./test-series-motion.cjs');
const family=require('./tuning.json').families.shoulder.members;
const masks=[];
const counts={family:family.length,fitted:0,braced:0,samples:0,shots:0,origin:0,axis:0,raise:0,contact:0,preview:0};
const bind=c.PlayerGunPoseProfile.get('长枪');
assert.equal(family.length,18);

// Back out the stock changes only. The older idle rolls, emitter guards,
// grips and recoil calibration belong to the launch comparison.
function prior(id,fit) {
    if (!fit?.stock && !fit?.brace) return fit;
    if (id==='枪-长枪-M202FLASH') return undefined;
    const copy={...fit};
    delete copy.stock;
    delete copy.brace;
    if (id==='枪-长枪-M202火箭发射器' || id==='枪-长枪-PF98A') copy.roll=-6.5;
    return Object.keys(copy).length?copy:undefined;
}
function observe(id,mirror,phase) {
    const {f,m,u,arms:[arm]}=equip([id],mirror);
    const {skin,tip}=arm, fit=c.GunAtlasPilot.tuning(id).fit;
    const local=(clip,x=0,y=0)=>{
        const p={x,y};
        clip.localToGlobal(p);skin.globalToLocal(p);
        return [p.x,p.y];
    };
    const samples=[];
    function take(event) {
        const g=m.枪._matrix;
        assert.equal(skin.枪口位置,tip,id+' marker identity');
        samples.push({event,tip:[tip._x,tip._y],point:convert(skin,tip._x,tip._y),
            matrix:[g.a,g.b,g.c,g.d,g.tx,g.ty]});
        if (!mirror && (event==='rest'||event==='aim0')) {
            const origin=local(m),x=local(m,1),y=local(m,0,1);
            const row={id,phase,event,origin,x,y,head:local(m.head),shoulder:local(m.nearUpper)};
            if (id.includes('M202')) {
                // The grip pose moves the upper-arm sprite relative to the
                // body. Export its actual axes for the alpha overlap test.
                row.arm={x:local(m.nearUpper,1,0),y:local(m.nearUpper,0,1),
                    unit:bind.unitBind,bind:bind.bind[bind.names.indexOf('nearUpper')]};
            }
            masks.push(row);
        }
        if (phase==='current' && (fit?.stock||fit?.brace) && (event==='rest'||event==='aim0'||id.includes('M202'))) {
            for(const [hand,point] of [[m.nearHand,fit.trigger],[m.farHand,fit.grip]]) {
                if(!point)continue;
                let error=distance(local(hand,34),[point.x,point.y]);
                const motion=f.rig._mechanisms[0];
                if(event.startsWith('prepare') && motion._direct) {
                    // stageBore temporarily restores the launch axis inside
                    // the synchronous shot. Hands stay on the accepted display
                    // pose, which must also be re-published after the receipt.
                    counts.preview=Math.max(counts.preview,error);
                    const toGun=motion._toGun, shown=motion._shown;
                    const x=toGun.tx+toGun.a*point.x+toGun.c*point.y;
                    const y=toGun.ty+toGun.b*point.x+toGun.d*point.y;
                    const a=hand._matrix;
                    error=distance([a.tx+a.a*34,a.ty+a.b*34],
                        [shown.tx+shown.a*x+shown.c*y,shown.ty+shown.b*x+shown.d*y]);
                }
                assert.ok(error<1,id+' '+event+' contact '+error);
                counts.contact=Math.max(counts.contact,error);
            }
        }
    }
    c.goal=NaN;u.长枪.value.shot=0;
    for(let i=0;i<12;i++)f.tick();
    take('rest');
    const ready=frame(m);
    u.__tacticalAimSession={manualValid:true,mouseFacing:true};
    for(const angle of [0,-18,16]) {
        c.goal=angle;f.tick();
        take('aim'+angle);
        if (angle===0 && phase==='current') {
            const delta=Math.max(...step(ready,frame(m)));
            counts.raise=Math.max(counts.raise,delta);
            assert.ok(delta<=38,id+' raise '+delta);
        }
        u.动作A=true;
        for (let j=0;j<9;j++) {
            f.tick();
            if (j===1 || j===4) {
                m.prepareStandardShotPose('射击');
                assert.ok(m.__gunPoseProbe.ready,id);
                take('prepare'+angle);
                const n=m.__gunPoseProbe.commits;
                m.commitGunPoseShot('长枪',u.长枪,m.__gunPoseToken,1);
                assert.equal(m.__gunPoseProbe.commits,n+1);
                if(phase==='current')counts.shots++;
                m.restoreGunPresentation();
            }
            take('recoil'+angle);
        }
        u.动作A=false;
    }
    c.goal=NaN;
    dispose(f);
    return samples;
}
for(const id of family) {
    const row=c.GunAtlasPilot.tuning(id), current=row.fit;
    if(current?.stock || current?.brace)counts.fitted++;
    if(id.includes('M202')) {
        assert.ok(current?.brace && current.trigger && current.grip && !current.stock && !current.roll,
            id+' expects a two-handed brace without carry roll');
        counts.braced++;
    }
    for (const mirror of [false,true]) {
        row.fit=prior(id,current);
        let before;
        try {before=observe(id,mirror,'prior');} finally {row.fit=current;}
        const after=observe(id,mirror,'current');
        assert.equal(after.length,before.length,id);
        for (const [i,a] of after.entries()) {
            const b=before[i];
            assert.equal(a.event,b.event);
            assert.deepEqual(a.tip,b.tip);
            const delta=distance(a.point,b.point);
            counts.origin=Math.max(counts.origin,delta);
            assert.ok(delta<1e-6,id+' '+a.event+' outlet drift '+delta);
            if(a.event!=='rest') {
                const drift=Math.max(...a.matrix.map((v,j)=>Math.abs(v-b.matrix[j])));
                assert.ok(drift<1e-6,id+' '+a.event+' gun drift '+drift);
                counts.axis=Math.max(counts.axis,drift);
            }
            counts.samples++;
        }
    }
}
assert.equal(counts.fitted,11);
assert.equal(counts.braced,2);
console.log(JSON.stringify(process.argv.includes('--masks') ? masks : counts));
