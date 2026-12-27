'use strict';
// node tools/gun-performance/test-shoulder-axis.cjs
// Production AS2 pose paths in the deterministic clip fixture. This measures the
// visible first-shot axis against the keyboard offsets before projectile spread.
const assert = require('node:assert/strict');
const { equip, dispose, convert, distance } = require('./test-kinematic-motion.cjs');
const { c } = require('./test-series-motion.cjs');
const family = require('./tuning.json').families.shoulder.members;
const native = new Set(['Antigravity-XPML21', 'Antigravity-XPML21制导', 'RShG4Я', '王国毁灭者']
    .map(name => '枪-长枪-' + name));
const directions = [['射击', 0], ['上射击', -30], ['下射击', 30]];
const result = { calibrated: 0, native: 0, tactical: 0, contactFrames: 0, maxDegrees: 0,
    maxMuzzleShift: 0, maxTriggerMiss: 0, maxSupportMiss: 0 };
assert.equal(new Set(family).size, 18);

function bound(metric, value, limit, label) {
    assert.ok(value <= limit, label + ' ' + metric + ' = ' + value);
    result[metric] = Math.max(result[metric], value);
}

function palm(hand, skin) {
    const p = { x: 34, y: 0 };
    hand.localToGlobal(p);
    skin.globalToLocal(p);
    return [p.x, p.y];
}

function sample(id, mirror, label, axis, tactical, baseline) {
    const { f, m, u, arms: [arm] } = equip([id], mirror);
    const { skin, tip } = arm;
    const motion = f.rig._mechanisms[0];
    const original = native.has(id);
    assert.equal(!!motion._parts.profile.nativeBore, original, id);
    // Reference pass omits only the new compensation. Keep the very same
    // attachment, stock, transition, weapon clock and recoil implementation.
    if (baseline) motion.alignShoulder = () => false;
    // The clip fixture keeps its scalar fields and matrix separately. A real
    // Flash marker translates its matrix when calibrate() writes _x and _y.
    tip._matrix.tx = tip._x;
    tip._matrix.ty = tip._y;
    const prefix = [id, mirror ? 'left' : 'right', label, tactical || 'keys'].join(' ');
    function snapshot() {
        assert.equal(skin.枪口位置, tip, prefix + ' rebound marker');
        assert.ok(m.__gunPoseProbe.ready, prefix + ' pose rejected');
        const [x, y] = convert(skin);
        const [x1, y1] = convert(skin, 100, 0);
        const sign = mirror ? -1 : 1;
        assert.ok((x1 - x) * sign > 0, prefix + ' reversed axis');
        return {
            angle: Math.atan2(y1 - y, (x1 - x) * sign) * 180 / Math.PI,
            pin: convert(tip), local: [tip._x, tip._y],
            near: palm(m.nearHand, skin), far: palm(m.farHand, skin)
        };
    }
    try {
        c.goal = NaN;
        u.长枪.value.shot = 0;
        for (let i = 0; i < 12; ++i) f.tick();
        if (tactical) {
            // The fixture supplies sampleAngle's input directly. Solve a real
            // long-gun plan with a non-keyboard angle for both input owners.
            const basis = m.__gunAimBasis;
            const point = { x: 960, y: tactical === 'manual' ? -520 : 185 };
            const plan = {};
            assert.ok(c.GunPoseMath.planLongAim(plan, basis, point.x, point.y));
            assert.ok(!plan.limited && Math.abs(plan.angle - axis) > 5);
            basis.plan = plan;
            c.goal = plan.angle;
            u.__tacticalAimSession = { point, manualValid: tactical === 'manual',
                mouseFacing: tactical === 'manual', scope: tactical === 'scope' ? {} : null };
        }
        u.动作A = true;
        u.上行 = axis < 0;
        u.下行 = axis > 0;
        f.tick();
        const n = m.__gunPoseProbe.commits;
        // Exercise a veto, a repeat prepare in the same tick, and a receipt.
        m.prepareStandardShotPose(label);
        const first = snapshot();
        m.restoreGunPresentation();
        const veto = snapshot();
        assert.equal(m.__gunPoseProbe.commits, n);
        m.prepareStandardShotPose(label);
        const prepared = snapshot();
        m.commitGunPoseShot('长枪', u.长枪, m.__gunPoseToken, 1);
        m.restoreGunPresentation();
        assert.equal(m.__gunPoseProbe.commits, n + 1);
        const visible = [snapshot()];
        for (let i = 0; i < 10; ++i) {
            f.tick();
            visible.push(snapshot());
        }
        const grip = motion._parts.grip || motion._stance.grip;
        const trigger = motion._stance.trigger;
        return { prefix, first, veto, prepared, visible, grip, trigger };
    } finally {
        c.goal = NaN;
        dispose(f);
    }
}

function check(id, mirror, label, axis, tactical) {
    const old = sample(id, mirror, label, axis, tactical, true);
    const now = sample(id, mirror, label, axis, tactical, false);
    const why = now.prefix;
    const keep = native.has(id) || tactical;
    const comparePin = (a, b) => {
        bound('maxMuzzleShift', distance(a.pin, b.pin), 1e-6, why);
        assert.deepEqual(a.local, b.local, why + ' local marker drift');
    };
    for (const phase of ['first', 'veto', 'prepared']) {
        comparePin(now[phase], old[phase]);
    }
    comparePin(now.veto, now.first);
    comparePin(now.visible[0], now.prepared);
    // Stage the compensated physical angle on both the launch transform
    // and the post-receipt pose. The two paths must agree even on a veto.
    for (const phase of ['first', 'veto', 'prepared']) {
        if (keep) assert.ok(Math.abs(now[phase].angle - old[phase].angle) < 1e-6, why + ' ' + phase);
        else bound('maxDegrees', Math.abs(now[phase].angle - axis), 0.05, why + ' ' + phase);
    }
    for (const [i, pose] of now.visible.entries()) {
        const ref = old.visible[i];
        comparePin(pose, ref);
        if (keep) {
            assert.ok(Math.abs(pose.angle - ref.angle) < 1e-6, why + ' changed aim plan');
            continue;
        }
        if (!i) bound('maxDegrees', Math.abs(pose.angle - axis), 0.05, why);
        // Preserve recoil motion after the corrected first frame.
        const rise = pose.angle - now.visible[0].angle;
        const oldRise = ref.angle - old.visible[0].angle;
        assert.ok(Math.abs(rise - oldRise) < 0.01, why + ' recoil pulse ' + i);
        const near = now.trigger ? [now.trigger.x, now.trigger.y] : ref.near;
        bound('maxTriggerMiss', distance(near, pose.near), 0.05, why + ' frame ' + i);
        bound('maxSupportMiss', distance([now.grip.x, now.grip.y], pose.far), 0.05, why + ' frame ' + i);
        result.contactFrames++;
    }
    if (tactical) result.tactical++;
    else if (native.has(id)) result.native++;
    else result.calibrated++;
}

for (const id of family) {
    for (const mirrored of [false, true]) {
        for (const [label, axis] of directions) check(id, mirrored, label, axis, null);
        if (!native.has(id)) {
            check(id, mirrored, '下射击', 30, 'manual');
            check(id, mirrored, '上射击', -30, 'scope');
        }
    }
}
assert.equal(result.calibrated, 84);
assert.equal(result.native, 24);
assert.equal(result.tactical, 56);
// A tap must not leave its flash hanging while the launcher snaps to idle.
// Recovery is visual only, and an immediate second shot takes priority.
function releaseCheck(name, left, pitch, interrupt) {
    const { f, m, u, arms: [arm] } = equip(['枪-长枪-' + name], left);
    const angle = () => {
        const p = convert(arm.skin), v = convert(arm.skin, 100, 0);
        return Math.atan2(v[1] - p[1], Math.abs(v[0] - p[0])) * 180 / Math.PI;
    };
    try {
        c.goal = NaN;
        u.长枪.value.shot = 0;
        for (let i = 0; i < 12; i++) f.tick();
        u.动作A = true;
        f.tick();
        m.prepareStandardShotPose(pitch < 0 ? '上射击' : '下射击');
        m.commitGunPoseShot('长枪', u.长枪, m.__gunPoseToken, 1);
        m.restoreGunPresentation();
        u.动作A = false;
        let prev = angle();
        for (let i = 1; i <= 18; i++) {
            f.tick();
            if (name === 'M4A1') {
                assert.ok(Math.abs(angle()) < 4, 'rifle unexpectedly held a launcher pose');
                return;
            }
            if (i <= 5) assert.ok(Math.abs(angle() - pitch) < 2, name + ' flash continuity');
            assert.ok(Math.abs(angle() - prev) < 9, name + ' sudden release at ' + i);
            prev = angle();
            if (interrupt && i === 2) {
                u.动作A = true;
                m.prepareStandardShotPose('射击');
                assert.ok(Math.abs(angle()) < 2, name + ' blocked re-aim');
                m.restoreGunPresentation();
                return;
            }
        }
        assert.ok(Math.abs(angle()) < 0.1, name + ' residual angle');
    } finally { dispose(f); }
}
for (const name of ['M202火箭发射器', 'M202FLASH', 'RPG7V2', 'M4A1'])
    for (const pitch of [-30, 30]) for (const left of [false, true])
        for (const interrupt of [false, true]) releaseCheck(name, left, pitch, interrupt);
console.log('PASS shoulder axis ' + JSON.stringify(result));
