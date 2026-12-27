'use strict';

// Full reload ticks and the production ShellSystem up to the rendering port.
// Measure the feed point on the moving artwork before random shell scatter.
// This fixture does not measure Flash pixels, actual pool occupancy or sound.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createRuntime,ROOT} = require('../cfn-396/as2-source-runtime');
const {install,fixture,mount,begin,atlas,c} = require('./test-series-motion.cjs');
install();

const macro = fs.readFileSync(path.join(ROOT,'scripts/macros/FLAG_VERTICAL.as'),'utf8');
const rt = createRuntime({transformSource:source =>
    source.replace('#include "../macros/FLAG_VERTICAL.as"', () => macro)});
const shell = rt.load('scripts/类定义/org/flashNight/arki/bullet/BulletComponent/Shell/ShellSystem.as');
const world = rt.context._root.gameworld = {
    globalToLocal(pt) {pt.x = (pt.x+37)/1.25; pt.y = (pt.y-23)/1.25;}
};
rt.context.org.flashNight.arki.render = {
    CombatFxBridge:{consumeShellWithoutProjection:() => false}
};
c.ShellSystem = shell;
const six = '枪-长枪-Six12-Matryoshka';
const held = Object.keys(atlas).filter(id => atlas[id].classification.shellEjectionTiming === 'on_reload');
assert(held.includes(six));
const stats = {profiles:held.length, runs:0, rounds:0, primary:0, secondary:0, mirrored:0, perRound:0, worst:0};

// Reconstruct the seat from the actual clip, independent of the animation's
// internal hand target, and then project through the published arm matrices.
function seat(arm,role) {
    const part = arm.parts[role];
    const [,ox,oy] = arm.profile.cuts.find(cut => cut[0] === role);
    const feed = role === 'cylinder2' ? arm.profile.feed2 : arm.profile.anchors.magazine.wellCenter;
    const a = part._rotation*Math.PI/180;
    const x = feed.x-ox, y = feed.y-oy;
    const pt = {x:part._x+x*Math.cos(a)-y*Math.sin(a), y:part._y+x*Math.sin(a)+y*Math.cos(a)};
    arm.skin.localToGlobal(pt);
    world.globalToLocal(pt);
    return pt;
}

function run(id,mirror,partial,rearFirst) {
    const mode = atlas[id].identity.slotUse;
    const f = fixture(mode), [arm] = mount(f,mode,[id],mirror);
    const u = f.unit, m = f.man, p = arm.parts, d = m.__reloadDriver;
    const label = id+' mirror='+mirror+' partial='+partial+' rearFirst='+rearFirst;
    const kind = atlas[id].gameplayFlags.bullet;
    const shots = partial ? (id === six ? 2 : 1) : arm.profile.rounds;
    if (arm.profile.doubleDrum) {
        // A previously fired alternating shot has advanced the native alias.
        // Vary this independently of facing so facing cannot select a drum.
        arm.skin.枪口位置 = rearFirst ? arm.skin.枪口位置1 : arm.skin.枪口位置0;
    }
    u[mode+'属性'].reloadPenalty = Number(atlas[id].gameplayFlags.reloadPenalty) || 0;
    u[mode].value.shot = shots;
    p.modOwner = u[mode];
    p.modSlot = mode;
    u._xscale = mirror ? -100 : 100;
    m.子弹属性 = {子弹种类:kind};
    shell.shellMap = {[kind]:{弹壳:'brass',myX:60,myY:0}};
    let spills = 0;
    shell.emitShell = (info,x,y,scale,count,force,port) => {
        const where = label+' frame='+d.frameIndex;
        assert(m.换弹标签 && p.active && port && port.spill,where+' casing outside approved reload');
        assert.equal(++spills,1,where+' repeated release');
        assert.equal(count,shots,where+' missing retained cases');
        assert.equal(scale,u._xscale,where+' wrong facing');
        let role = p.cylinder ? 'cylinder' : 'barrel';
        if (arm.profile.doubleDrum) {
            // At the first opening the other drum has not begun its stroke.
            role = rearFirst ? 'cylinder' : 'cylinder2';
            const other = rearFirst ? 'cylinder2' : 'cylinder';
            for (const key of [role,other]) {
                const [,ox,oy] = arm.profile.cuts.find(row => row[0] === key);
                const delta = Math.hypot(p[key]._x-ox,p[key]._y-oy);
                assert(key === role ? delta > 0.1 : delta < 0.01,where+' unexpected opening '+key);
            }
            stats[rearFirst ? 'primary' : 'secondary']++;
        }
        const target = seat(arm,role);
        const error = Math.hypot(port.x-target.x,port.y-target.y);
        assert(error <= 0.25,where+' missed '+role+' seat by '+error+' world units');
        stats.worst = Math.max(stats.worst,error);
        stats.rounds += count;
    };
    for (let i=0; i<shots; i++)
        shell.launchShell({子弹种类:kind,flags:0},0,0,u._xscale,false,u,m.子弹属性,null);
    assert.equal(p.cases,shots,label+' retained count');
    assert.equal(spills,0,label+' premature ejection');
    m.换弹匣 = () => {};
    begin(f,false);
    assert.equal(m.perRoundReload,partial,label+' path');
    if (arm.profile.doubleDrum) assert.equal(d._magTicket.rearFirst,rearFirst,label+' captured alias');
    for (let i=0; i<180 && m.换弹标签; i++) {
        const before = spills;
        f.tick();
        if (spills !== before) f.rig.syncPose();
    }
    assert(!m.换弹标签,label+' stalled');
    assert.equal(spills,1,label+' no ejection');
    assert.equal(p.cases,0,label+' casing left behind');
    assert.equal(u[mode].value.shot,shots,label+' presentation changed ammo');
    assert.equal(f.rig.rejected,0,label+' rejected pose');
    f.rig.dispose();
    assert.equal(c.GunPartRig.counters().live,0,label+' live texture');
    stats.runs++;
    if (mirror) stats.mirrored++;
    if (partial) stats.perRound++;
}

for (const mirror of [false,true]) for (const partial of [true,false])
    for (const rearFirst of [false,true]) run(six,mirror,partial,rearFirst);
for (const id of held) {
    if (id === six) continue;
    const p = c.GunAtlasPilot.get(id);
    for (const mirror of [false,true]) {
        run(id,mirror,false,false);
        if (p.tube && p.rounds > 1) run(id,mirror,true,false);
    }
}
console.log('PASS casing ports',JSON.stringify(stats));
