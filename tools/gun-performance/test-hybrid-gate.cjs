'use strict';

// Run every display tick through the real hand, gate and pose controllers.
// The existing source fixture stubs individual round payments and the map.
// A fractional position can round up to 50 before the driver visits gate 50.
const assert = require('node:assert/strict');
const {install, fixture, mount, begin, R, c, atlas, events} = require('./test-series-motion.cjs');
install();

const ids = Object.keys(atlas).filter(id => {
    const p = c.GunAtlasPilot.get(id);
    return p.tube && !p.noDrop && p.anchors.magazine.detachable;
});
for (const id of ['枪-长枪-TTI Gen 12', '枪-长枪-XM25']) assert(ids.includes(id), id);

const release = c.GunMagazineDrop.release;
const gate = R.handleReloadGate;
const counts = {profiles:ids.length, runs:0, rounded:0, fractional:0, perRound:0, paid:0, refused:0, interrupted:0};
let seenGate, receipt;
R.handleReloadGate = man => {
    const d = man.__reloadDriver;
    assert.equal(d.frameIndex, d._section.gate);
    seenGate = true;
    gate(man);
};
c.GunMagazineDrop.release = (u, p, slot, ticket) => {
    const d = u.man.__reloadDriver;
    const where = p.id+' frame='+d.frameIndex+' position='+d.position+' burden='+u.man.reloadBurden;
    assert(seenGate && d.frameIndex >= d._section.gate, where+' dropped before the real gate');
    assert(!u.man.perRoundReload, where+' dropped during individual loading');
    assert.equal(receipt, null, where+' duplicate magazine');
    assert.equal(ticket.value, u[slot].value);
    assert.equal(release(u,p,slot,ticket), true);
    receipt = ticket.decal = {state:0};
    return true;
};

function run(id, kind, burden) {
    const mode = atlas[id].identity.slotUse;
    const f = fixture(mode);
    const [arm] = mount(f,mode,[id],burden !== 75);
    const u = f.unit, m = f.man, d = m.__reloadDriver;
    const label = id+' '+kind+' @'+burden;
    const full = arm.profile.rounds;
    const item = u[mode].value;
    item.shot = kind === 'partial' ? 1 : full;
    const start = item.shot;
    const commits = [];
    receipt = null;
    seenGate = false;
    for (const log of Object.values(events)) log.length = 0;
    // 75 is the normal, unmodified level-one gunslinger calculation.
    // Other samples stress the interval immediately below the selection gate.
    u.被动技能.枪械师 = {启用:burden === 75, 等级:1};
    u[mode+'属性'].reloadPenalty = burden === 75 ? 0 : burden-100;
    u.动作C = kind === 'hold' || kind === 'interrupt';
    m.换弹匣 = () => {
        commits.push(d.frameIndex);
        assert(receipt && receipt.state === 0, label+' stamp committed early');
        if (kind === 'tap') item.shot = 0;
    };
    begin(f,false);
    assert.equal(m.reloadFullBurden, burden, label+' full burden');
    const section = d._section;
    assert.equal(m.perRoundReload, kind === 'partial', label+' initial path');
    for (let n=0; n<180 && m.换弹标签; n++) {
        f.tick();
        if (!m.换弹标签) break;
        if (!seenGate && d.frameIndex < section.gate && d.position >= section.gate-0.16) {
            if (d.position >= section.gate) counts.rounded++;
            else counts.fractional++;
            if (kind === 'late') u.动作C = true;
        }
        // Re-render without advancing the ammo clock on both sides of the gate.
        if (d.position >= section.gate-1 && d.position < section.gate+2) {
            const before = [d.frameIndex,d.position,events.gates.length,events.drops.length];
            f.rig.syncPose();
            assert.deepEqual([d.frameIndex,d.position,events.gates.length,events.drops.length],before,label+' repeated sample');
        }
        if (kind === 'interrupt' && m.reloadHeldMode) u.动作C = false;
    }
    assert(seenGate && !m.换弹标签, label+' stalled');
    if (kind === 'tap' || kind === 'refused') {
        assert.deepEqual(commits,[section.commit],label+' magazine callback');
        assert.equal(events.drops.length,1,label+' drop count');
        assert.equal(receipt.state,kind === 'tap' ? 1 : -1,label+' stamp result');
        assert.equal(events.gates.length,0,label+' unexpected round gate');
        counts[kind === 'tap' ? 'paid' : 'refused']++;
    } else {
        const expected = kind === 'interrupt' ? 1 : kind === 'partial' ? 2 : 3;
        assert.deepEqual(events.gates,Array(expected).fill(mode),label+' round redirects');
        assert.equal(receipt,null,label+' unintended drop receipt');
        assert.deepEqual(events.drops,[],label+' loose magazine');
        assert.deepEqual(commits,[],label+' whole magazine callback');
        counts[kind === 'interrupt' ? 'interrupted' : 'perRound']++;
    }
    assert.equal(item.shot,kind === 'tap' ? 0 : start,label+' unexpected ammo mutation');
    assert.equal(f.rig.rejected,0,label+' rejected pose');
    f.rig.dispose();
    assert.equal(c.GunPartRig.counters().live,0,label+' retired lease');
    counts.runs++;
}

for (const id of ids) for (const burden of [75,100,101,114]) {
    for (const kind of ['hold','tap','refused','partial','interrupt']) run(id,kind,burden);
    if (burden !== 100) run(id,'late',burden);
}
assert(counts.rounded && counts.fractional,'missed the rounding boundary');
console.log('PASS hybrid reload',JSON.stringify(counts));
