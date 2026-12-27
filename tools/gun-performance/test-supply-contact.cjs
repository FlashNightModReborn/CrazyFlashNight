'use strict';
// node tools/gun-performance/test-supply-contact.cjs
// Measure a committed hand matrix, not only a proposed IK target. The
// silhouette, inventory and Flash clock are ports. Distances are actor units.
const assert = require('node:assert/strict');
const {equip,dispose} = require('./test-kinematic-motion.cjs');
const {begin,profiles,rest,events,R} = require('./test-series-motion.cjs');
const apply = (m,x,y) => [m.tx+m.a*x+m.c*y,m.ty+m.b*x+m.d*y];
const dist = (p,q) => Math.hypot(p[0]-q[0],p[1]-q[1]);
const groups = {
    bolt:r=>r.mechanism==='internal' && r.manualBolt,
    lever:r=>r.mechanism==='lever' && !r.flint,
    belt:r=>r.mechanism==='rotary' && r.payloadOnly,
    drum:r=>r.supplyKind==='drum',
    front:r=>['heat','sleeve'].includes(r.supplyKind),
    rear:r=>r.mechanism==='pod' && r.rearFeed,
    ball:r=>r.supplyKind==='sbc'
};
const expected={bolt:8,lever:3,belt:5,drum:1,front:3,rear:3,ball:1};
const metrics={requests:0,samples:0,interrupted:0,loops:0,contacts:0,peak:0,entry:0,gate:0};

function run(id,group,burden,mirror,perRound) {
    const {f,m,u,arms:[arm],driver,mode}=equip([id],mirror);
    const {profile:p,parts}=arm;
    const motion=f.rig._mechanisms[0],a=motion._series;
    const anchor=p.anchors, feed=anchor.magazine.wellCenter, grasp=anchor.chargingHandle;
    const label=[id,group,burden,mirror,perRound].join(' ');
    const commits=[];
    m.换弹匣=()=>commits.push(driver.frameIndex);
    if (perRound) u[mode].value.shot=1;
    begin(f,false);
    assert.equal(!!m.perRoundReload,perRound,label);
    const section=driver._section;
    let samples=0,contacts=0,firstPull=0,closing=0,loaded=0;
    while(m.换弹标签 && samples++<150) {
        m.reloadBurden=burden;
        f.tick();
        if(!m.换弹标签 || !parts.active) continue;
        metrics.samples++;
        const t=(driver.position-section.start)/(section.commit-section.start);
        const toActor=(x,y)=>apply(m.枪._matrix,...apply(motion._toGun,x,y));
        const palm=apply(m.farHand._matrix,34,0);
        const target=[motion._targetX,motion._targetY];
        const gap=dist(palm,toActor(...target));
        const shown=parts.shell._visible;
        if(shown) loaded++;
        const at=label+' @'+driver.position;
        assert.ok(Number.isFinite(gap) && a.carryWeight>=0 && a.carryWeight<=1,at);
        let contact=false;
        if(group==='bolt' || group==='lever') {
            const lever=group==='lever';
            const part=lever?parts.lever:parts.bolt;
            const pivot=lever?anchor.magazine.topSeat:grasp;
            const x=grasp.x-pivot.x, y=grasp.y-pivot.y;
            const angle=part._rotation*Math.PI/180,cs=Math.cos(angle),sn=Math.sin(angle);
            const point=[part._x+cs*x-sn*y,part._y+sn*x+cs*y];
            if(lever) {
                if(perRound) assert.ok(angle===0,at+' retained chamber');
                contact=Math.abs(angle)>0.0001;
            } else if(perRound) {
                const cycle=(driver.position-section.loop)/(section.gate-section.loop);
                const start=!driver._magTicket.loops && cycle>=0 && cycle<=.52;
                const close=driver.position>=section.limit && motion._reach>.99;
                if(start || close) {
                    assert.ok(dist(point,target)<.001,at+' bolt target');
                    // A seven-frame first insert overlaps the actor entry
                    // blend. The seek back from the gate is also speed limited.
                    if(start) {
                        metrics.entry=Math.max(metrics.entry,gap);
                        firstPull++;
                    }
                    if(close && driver.position===section.limit) metrics.gate=Math.max(metrics.gate,gap);
                    if(close && driver.position>section.limit){contact=true;closing++;}
                }
            } else {
                if(t>.25 && t<=.325) {contact=true;firstPull++;}
                if(t>=.75 && t<=.89) {contact=true;closing++;}
            }
            if(contact) {
                assert.ok(!shown,at+' one hand cannot carry a round and cycle the action');
                assert.ok(dist(point,target)<.001,at+' grip follows moving art');
            }
        } else if(group==='front' || group==='ball' || group==='belt') {
            contact=shown && (group==='ball' || t<=.68);
            if(contact) {
                const origin=[parts.shell._x,parts.shell._y];
                const radius=group==='ball'?25.5:(group==='belt'?25:21)*p.supplyScale;
                assert.ok(dist(target,origin)<=radius,at+' palm outside prop');
                // The ball begins easing its grip at .79, just before it
                // clears the aperture at .80. Palm contact remains required.
                if(group!=='belt') assert.ok(a.carryWeight>=.99,at+' carry through seating');
            }
        } else if(group==='rear') {
            assert.ok(!parts.bolt && !shown,at+' preserve original side plates');
            if(t>=.38 && t<=.705) {
                contact=true;
                const dx=parts.mag ? parts.mag._x-anchor.magazine.topSeat.x : 0;
                assert.ok(dist(target,[feed.x+dx,feed.y])<.001,at+' hand at feed');
            }
        } else {
            assert.ok(!shown,at+' do not duplicate the cylinder');
            if(t>=.38 && t<=.68 && parts.cylinder._visible) {
                contact=true;
                assert.ok(dist(target,[parts.cylinder._x,parts.cylinder._y])<.001,at+' drum grip');
            }
        }
        if(contact) {
            assert.ok(gap<.1,at+' palm error '+gap);
            metrics.peak=Math.max(metrics.peak,gap);
            metrics.contacts++;
            contacts++;
        }
    }
    if(group==='bolt') assert.ok(firstPull && closing,label+' missing action');
    if(!perRound || group!=='lever') assert.ok(contacts>0,label+' no grip samples');
    if(group!=='drum' && group!=='rear') assert.ok(loaded,label+' no prop');
    assert.ok(!m.换弹标签 && samples<150,label+' stalled');
    assert.deepEqual(commits,perRound?[]:[section.commit],label+' ammo clock');
    assert.equal(events.drops.length,0,label+' unowned mag');
    rest(arm);
    dispose(f);
    metrics.requests++;
    if(perRound) metrics.loops++;
}

function interrupt(id) {
    const {f,m,arms:[arm]}=equip([id],false);
    m.换弹匣=()=>assert.fail(id+' interrupted commit');
    begin(f,false);
    for(let i=0;i<15;i++){m.reloadBurden=100;f.tick();}
    const releases=events.held.length;
    R.cancelReload(m,true);f.tick();
    assert.equal(events.held.length,releases,id+' late ejection');
    assert.equal(events.drops.length,0);
    rest(arm);
    dispose(f);
    metrics.interrupted++;
}

for(const [group,select] of Object.entries(groups)) {
    const ids=Object.keys(profiles).filter(k=>select(profiles[k]));
    assert.equal(ids.length,expected[group],group);
    for(const id of ids) {
        for(const burden of [65.6,100,150]) for(const mirror of [false,true]) {
            run(id,group,burden,mirror,false);
            if(group==='bolt'||group==='lever') run(id,group,burden,mirror,true);
        }
        interrupt(id);
    }
}
console.log(JSON.stringify({passed:true,expected,metrics,scope:'AS2 source and local actor matrices. Entry blend and gate seek reported separately.'}));
