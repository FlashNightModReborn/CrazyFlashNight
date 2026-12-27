'use strict';

// Run with node tools/gun-performance/test-series-transitions.cjs.
// Use the real reload driver and the matrix written to each display clip.
// The shared fixture mocks Flash drawing, ammunition commits and physical drops.
const assert = require('node:assert/strict');
const {install, fixture, mount, begin, rest, events, profiles, ids, c, R} =
    require('./test-series-motion.cjs');

install();

const six = '枪-长枪-Six12-Matryoshka';
const tubes = [six, '枪-长枪-XM25', '枪-长枪-TTI Gen 12', '枪-长枪-土豆炮'];
const belts = ids.filter(id => profiles[id].mechanism === 'belt' && profiles[id].paths.cover);
const launchers = ids.filter(id => ['rocket', 'pod'].includes(profiles[id].mechanism));
// Whole request limits include the latch handoff and the return to guard.
// Each pair is [wrist, elbow] in the same coordinates as the entry checks.
const launcherLimits = new Map([
    ['枪-长枪-RShG4',     {regular:[79,66], slow:[50,42]}],
    ['枪-长枪-RPG28',     {regular:[80,54], slow:[79,53]}],
    ['枪-长枪-PF98A',     {regular:[80,54], slow:[79,53]}],
    ['枪-长枪-RShG4Я',    {regular:[55,62], slow:[53,34]}],
    ['枪-长枪-AMML3',     {regular:[76,66], slow:[78,50]}],
    ['枪-长枪-战术版FIM92',{regular:[80,64], slow:[80,53]}],
    ['枪-长枪-反坦克炮',   {regular:[61,61], slow:[48,48]}]
]);
// These three launchers are held on frame 1. A holstered-frame offset
// would test an entirely different shoulder-to-hand reach.
const firstFrame = new Set(['枪-长枪-RShG4', '枪-长枪-RPG28', '枪-长枪-PF98A']);
const counts = {entries:0, slowLaunchers:0, launcherTracks:0, belts:0, tubeRequests:0, gateSeeks:0, drumExchanges:0, samples:0};
const peaks = {};
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

// Bounds are in the fixture's unscaled man space. A typical committed wrist
// moves <=32 units at elapsed 7 -> 8. The old abrupt IK switch reached 282.
// The broad sweep to a rear-fed launcher can span 76 units on earlier ticks.
function bounded(label, field, value, limit, previous, current) {
    assert.ok(Number.isFinite(value) && value <= limit,
        label+' '+field+' at '+previous.pos+' -> '+current.pos+
        ' elapsed '+current.elapsed+' measured '+value+' limit '+limit);
    peaks[field] = Math.max(peaks[field] || 0, value);
}

function readPose(f, arm) {
    const rig = f.rig, m = f.man, driver = m.__reloadDriver;
    const motion = rig._mechanisms[0];
    function joint(key) {
        const matrix = m[rig._names[rig._index[key]]].transform.matrix;
        assert.ok(Number.isFinite(matrix.tx + matrix.ty), arm.id+' invalid '+key);
        return [matrix.tx, matrix.ty];
    }
    counts.samples++;
    return {
        pos:driver.position, elapsed:driver.elapsed, perRound:!!m.perRoundReload,
        wrist:joint('farHand'), elbow:joint('farFore'),
        target:[motion._targetX,motion._targetY], reach:motion._reach,
        cover:arm.parts.cover?._rotation,
        latch:arm.parts.bolt?._x,
        rear:arm.parts.cylinder?._y, front:arm.parts.cylinder2?._y
    };
}

function run(id, mirror, kind, burden=100) {
    const mode = profiles[id].slot;
    const f = fixture(mode);
    const [arm] = mount(f, mode, [id], mirror);
    const m = f.man, driver = m.__reloadDriver;
    const label = [id, mirror?'left':'right', kind, burden].join(' ');
    if (kind==='launcher' && firstFrame.has(id)) {
        assert.equal(arm.skin._currentframe,1,label+' held frame');
        assert.equal(arm.profile.idleFrame,1,label+' reload frame');
        assert.ok(arm.profile.nativeFire && !arm.profile.nativeBore && arm.profile.idleMarker==null,
            label+' retain the native shot and calibrate the held bore');
        assert.equal(arm.profile.idleOffsetX,0,label+' held x');
        assert.equal(arm.profile.idleOffsetY,0,label+' held y');
    }
    const commits = [], frames = [];
    const expectedAlias = arm.skin.枪口位置;
    const loops = kind==='partial' || kind==='held';
    const short = kind==='entry' || kind==='slow';
    const slow = burden>100;
    const limits = kind==='launcher' ? launcherLimits.get(id)[slow?'slow':'regular'] : null;
    const rearY = arm.parts.cylinder?._y, frontY = arm.parts.cylinder2?._y;
    for (const log of Object.values(events)) log.length=0;
    m.换弹匣 = m.主手换弹匣 = m.副手换弹匣 = () => commits.push(driver.frameIndex);
    f.unit[mode].value.shot = kind==='partial' ? 1 : arm.profile.rounds;
    f.unit.动作C = kind==='held';
    begin(f,false);
    assert.equal(!!m.perRoundReload,kind==='partial',label+' input selection');
    const section = driver._section;
    const rearFirst = id===six && expectedAlias===arm.skin.枪口位置1;
    const selected = v => rearFirst ? v.rear-rearY : v.front-frontY;
    const opposite = v => rearFirst ? v.front-frontY : v.rear-rearY;

    let observedContact=false;
    // Advance every game tick, including before a held key first selects tube
    // loading. Seeking directly to the gate misses the failing pair of poses.
    for (let i=0; i<(short?10:110) && m.换弹标签; ++i) {
        m.reloadBurden = burden;
        f.tick();
        const v = readPose(f,arm), prev = frames.at(-1);
        frames.push(v);
        if (id===six) assert.equal(arm.skin.枪口位置,expectedAlias,label+' barrel changed');
        if (limits) {
            assert.equal(arm.skin.枪口位置,expectedAlias,label+' endpoint changed');
            if (arm.parts.active && v.reach>0.9) observedContact=true;
        }
        if (!prev) continue;
        const wrist = distance(v.wrist,prev.wrist);
        const elbow = distance(v.elbow,prev.elbow);
        if (limits) {
            const stage=slow?'launcherSlow':'launcherRegular';
            bounded(label,stage+'Wrist',wrist,limits[0],prev,v);
            bounded(label,stage+'Elbow',elbow,limits[1],prev,v);
        }
        if (v.elapsed<=10) bounded(label,'entryArc',wrist,85,prev,v);
        if (v.elapsed===8) {
            assert.equal(prev.elapsed,7,label+' missing incoming pose');
            bounded(label,'entryWrist',wrist,40,prev,v);
            if (slow && id==='枪-长枪-RShG4') bounded(label,'rshSlowElbow',elbow,8,prev,v);
            else if (slow) bounded(label,'slowElbow',elbow,20,prev,v);
            else bounded(label,'entryElbow',elbow,40,prev,v);
        }
    }
    assert.equal(frames[7]?.elapsed,8,label+' incomplete blend');
    assert.equal(f.rig.rejected,0,label+' rejected pose');
    if (short) {
        R.cancelReload(m,true);
        f.tick();
        if (kind==='entry') counts.entries++;
        else counts.slowLaunchers++;
    } else {
        assert.equal(!!m.换弹标签,false,label+' reload stalled');
        assert.deepEqual(commits,loops?[]:[section.commit],label+' commit routing');
        if (limits) {
            assert.ok(observedContact,label+' no active support-hand motion');
            assert.equal(events.drops.length,0,label+' unexpected magazine drop');
            assert.ok(frames.at(-1).pos>section.commit,label+' missing return to guard');
            counts.launcherTracks++;
        } else if (kind==='belt') {
            // Sample both box/cover handoffs. The former step function
            // produced a 45-74 unit wrist jump during the first handoff.
            const peak = Math.max(...frames.map(v=>Math.abs(v.cover)));
            assert.ok(peak>25,label+' lid did not open');
            assert.ok(Math.abs(frames.at(-1).cover)<0.01,label+' lid did not close');
            assert.equal(events.drops.length,1,label+' box exchange');
            for (const [start,end] of [[0.11,0.26],[0.60,0.74]]) {
                let samples=0;
                for (let i=1;i<frames.length;i++) {
                    const prev=frames[i-1],v=frames[i];
                    const t=(v.pos-section.start)/(section.commit-section.start);
                    if (t<start || t>end) continue;
                    bounded(label,'beltWrist',distance(v.wrist,prev.wrist),40,prev,v);
                    bounded(label,'beltTarget',distance(v.target,prev.target),40,prev,v);
                    samples++;
                }
                assert.ok(samples>=4,label+' missing cover handoff');
            }
            // The helper stays on the lid through the entire closing
            // stroke. A moving latch at this point is an early rack.
            let closing=0;
            for (const v of frames) {
                const t=(v.pos-section.start)/(section.commit-section.start);
                if (t<0.713 || t>=0.804) continue;
                const cover=arm.parts.cover;
                const len=arm.profile.coverAngle>0?-16:16;
                const a=v.cover*Math.PI/180;
                const onLid=[cover._x+Math.cos(a)*len,cover._y+Math.sin(a)*len];
                bounded(label,'lidContact',distance(v.target,onLid),1e-6,v,v);
                if (v.latch!=null)
                    bounded(label,'earlyRack',Math.abs(v.latch-arm.parts.bolt._x),1e-6,v,v);
                closing++;
            }
            assert.ok(closing>=2,label+' missing hand-on-lid samples');
            counts.belts++;
        } else if (loops) {
            assert.equal(events.drops.length,0,label+' unexpected magazine drop');
            let seeks=0, closing=0;
            for (let i=1;i<frames.length;i++) {
                const prev=frames[i-1],v=frames[i];
                if (v.pos===section.loop && prev.pos===section.gate-1) {
                    if (kind==='held' && !seeks) assert.equal(prev.perRound,false,label+' late input missed');
                    assert.equal(v.perRound,true,label+' gate did not loop');
                    if (id===six) {
                        for (const sample of [prev,v]) {
                            assert.ok(selected(sample)>10,label+' wrong first drum');
                            assert.ok(Math.abs(opposite(sample))<0.1,label+' both drums moved');
                        }
                        bounded(label,'drumWrist',distance(prev.wrist,v.wrist),32,prev,v);
                        bounded(label,'drumTarget',distance(prev.target,v.target),32,prev,v);
                    }
                    seeks++;
                }
                if (v.pos>=section.limit && v.pos<section.limit+4) {
                    if (!closing) assert.equal(prev.pos,section.gate-1,label+' absent redirect');
                    bounded(label,'closingWrist',distance(v.wrist,prev.wrist),60,prev,v);
                    assert.ok(v.reach<prev.reach && v.reach>=0,label+' retract '+v.pos);
                    if (!closing) assert.ok(v.reach>0.5,label+' missed contact at redirect');
                    closing++;
                }
            }
            assert.equal(seeks,kind==='held'?2:1,label+' loop count');
            assert.equal(events.gates.length,seeks+1,label+' gate count');
            assert.equal(closing,4,label+' missing close poses');
            counts.tubeRequests++;
            counts.gateSeeks+=seeks;
        } else {
            assert.equal(id,six);
            const first=frames.findIndex(v=>selected(v)>10);
            const next=frames.findIndex(v=>opposite(v)>10);
            assert.ok(first>=0 && next>first,label+' drum order');
            for (let i=first+1;i<=next;i++) {
                const a=frames[i-1],b=frames[i];
                bounded(label,'wholeDrumWrist',distance(a.wrist,b.wrist),55,a,b);
            }
            counts.drumExchanges++;
        }
    }
    rest(arm);
    c.GunPartRig.release(arm.skin);
}

assert.ok(ids.length && belts.length && launchers.length,'missing transition fixtures');
for (const [i,id] of ids.entries()) run(id,!!(i%2),'entry');
for (const id of launchers) run(id,false,'slow',250);
for (const left of [false,true]) {
    for (const id of launcherLimits.keys()) {
        run(id,left,'launcher');
        run(id,left,'launcher',250);
    }
    for (const id of belts) run(id,left,'belt');
    for (const id of tubes) {
        run(id,left,'partial');
        run(id,left,'held');
    }
    run(six,left,'whole');
}
for (const k of Object.keys(peaks)) peaks[k]=+peaks[k].toFixed(3);
console.log(JSON.stringify({passed:true,counts,peaks,scope:'AS2 pose matrices in local man coordinates, scripted inventory gates'}));
