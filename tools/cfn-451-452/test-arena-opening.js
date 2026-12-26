'use strict';

// 执行 StageManager / PauseManager 生产源码，画面交接由 EventBus 端口送达。
// 真实 Flash 撤幕、弹体与伤害需要用实机另验。
const assert = require('node:assert/strict');
const {createFixture} = require('./source-fixture');

function fixture() {
    const f = createFixture();
    const {manager, c, r, world, rt} = f;
    rt.load('scripts/类定义/org/flashNight/arki/scene/ArenaOpening.as');
    r.淡出动画 = {__transitionProjectionIdentity:{}};
    r.server.currentFrame = 1;
    c.Stage = {width:960, height:540};
    c.TextFormat = function() {};
    f.cues = [];
    r.getNextHighestDepth = () => 12;
    r.createEmptyMovieClip = name => {
        assert.equal(name, '__arenaPreparation');
        const cue = {
            beginFill() {}, moveTo() {}, lineTo() {}, endFill() {},
            createTextField(key) { this[key] = {setNewTextFormat() {}}; },
            createEmptyMovieClip(key) { return this[key] = Object.create(this); },
            removeMovieClip() { assert.ok(!this.removed); this.removed = true; }
        };
        f.cues.push(cue);
        return cue;
    };
    f.now = 0;
    c.getTimer = () => f.now;
    rt.setPackage('org.flashNight.arki.ui.SceneTransitionService', {isPresentationPending: () => true});
    rt.setPackage('org.flashNight.arki.scene.DefenseElevatorController', {closeForStage() {}});
    c.org.flashNight.arki.hud.FocusTargetHudService.endEncounter = () => {};
    f.begin = () => manager.beginArenaOpening();
    f.ready = () => {
        const gate = f.start([f.wave([f.entry()])]);
        gate.world = world.__stageReturnWorldIdentity;
        gate.stage = manager.currentStage;
        manager.onPlayerReady(gate);
        return gate;
    };
    f.release = (w = world, owner = world.__stageReturnWorldIdentity) =>
        c.EventBus.instance.publish('SceneTransitionReleased', w, '', owner);
    f.advance = (count, ms = 34) => {
        for (let i = 0; i < count; i++) {
            f.now += ms;
            r.server.currentFrame++;
            r.server.gameFrameAdvanced = !r.暂停;
            f.step();
        }
    };
    f.starts = () => f.facts.events.filter(e => e[0] === 'Start').length;
    return f;
}

{
    const f = fixture();
    f.begin();
    assert.equal(f.r.暂停, true);
    const gate = f.ready();
    const fade = f.r.淡出动画, projection = fade.__transitionProjectionIdentity;
    f.release({}, gate.world);
    f.release(f.world, {});
    fade.__transitionProjectionIdentity = {};
    f.release();
    fade.__transitionProjectionIdentity = projection;
    f.advance(36);
    assert.equal(f.starts(), 0);
    assert.equal(f.facts.runFrames, 0);
    assert.equal(f.facts.births.length, 0);
    assert.equal(f.world.__combatAdmitted, undefined);
    delete f.manager.clearStage;
    f.manager.clearStage();
    f.manager.finishStage();
    assert.equal(f.manager.isCleared, false);
    assert.equal(f.manager.isFinished, false);
    assert.equal(f.cues.length, 0);
    f.release();
    const cue = f.cues[0];
    assert.equal(cue.caption.text, '准备开战');
    assert.equal(cue.bar._xscale, 100);
    f.step(3);
    f.advance(9);
    const remaining = cue.bar._xscale;
    assert.ok(remaining < 100 && remaining > 50);
    f.release();
    f.step(3);
    const panel = f.c.PauseManager.lease(true, 'panel');
    f.advance(40, 100);
    assert.equal(cue._visible, false);
    assert.equal(cue.bar._xscale, remaining);
    f.c.PauseManager.releaseLease(panel);
    f.advance(1);
    assert.equal(cue._visible, true);
    assert.equal(cue.bar._xscale, remaining);
    f.advance(14); // 恢复首帧重新取时间基准
    assert.equal(f.starts(), 0);
    assert.equal(f.r.暂停, true);
    f.advance(1);
    assert.equal(f.starts(), 1);
    assert.equal(f.r.暂停, false);
    assert.equal(gate.wavesStarted, true);
    assert.equal(cue.removed, true);
    assert.equal(f.cues.length, 1);
    f.release();
    f.manager.onPlayerReady(gate);
    f.advance(4);
    assert.equal(f.starts(), 1);
    assert.equal(f.facts.events.filter(e => e[0] === 'WaveStarted').length, 1);
}
{
    const f = fixture();
    f.begin();
    f.release();
    f.advance(60);
    assert.equal(f.cues.length, 0);
    assert.equal(f.r.暂停, true);
    const gate = f.ready();
    f.advance(24); // 撤幕先到，玩家就绪前不计时
    assert.equal(f.starts(), 0);
    f.advance(1);
    assert.equal(gate.started, true);
}
{
    const f = fixture();
    f.begin();
    const gate = f.ready();
    f.release();
    f.advance(7);
    const other = f.c.PauseManager.lease(true, 'other');
    f.manager.closeStage();
    assert.equal(f.cues[0].removed, true);
    f.release(f.world, gate.world);
    assert.equal(f.manager.arenaOpening, null);
    assert.equal(f.r.暂停, true);
    f.c.PauseManager.releaseLease(other);
    assert.equal(f.r.暂停, false);
    assert.equal(f.starts(), 0);
}
{
    const f = fixture();
    f.begin();
    const old = f.ready().world;
    f.world.__stageReturnWorldIdentity = {};
    f.release(f.world, old);
    f.advance(1);
    assert.equal(f.r.暂停, false);
    assert.equal(f.starts(), 0);
    f.begin();
    f.ready();
    f.release(f.world, old);
    f.advance(28);
    assert.equal(f.starts(), 0);
    f.release();
    f.advance(24);
    assert.equal(f.starts(), 1);
}
{
    const f = fixture();
    f.begin();
    f.ready();
    f.release();
    f.advance(3, 200);
    assert.equal(f.starts(), 0);
    f.advance(1, 200);
    assert.equal(f.starts(), 1);
}
{
    const f = fixture();
    f.begin();
    f.ready();
    f.release();
    f.advance(1, 2500); // 单帧停顿不能直接开战
    f.advance(1, 399);
    assert.equal(f.starts(), 0);
    f.advance(1, 1);
    assert.equal(f.starts(), 1);
}
{
    const f = fixture();
    f.rt.setPackage('org.flashNight.arki.ui.SceneTransitionService', {isPresentationPending: () => false});
    assert.throws(f.begin, /live scene transition/);
    assert.equal(f.r.暂停, false);
    f.start([f.wave([f.entry()])]);
    assert.equal(f.starts(), 1);
}

// 两条时间轴轮询都绕过 WaveSpawner。先推进一部分周期，暂停后从断点接续。
{
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const {eraseDeclaredTypes} = require('../fire-cadence/syntax-check');
    const root = {
        gameworld: {地图: {僵尸型敌人总个数:0}, getNextHighestDepth: () => 1, createEmptyMovieClip: () => ({})},
        角斗场roster状态: {pollFrame:0},
        角斗场爬升: {active:true, phase:'combat', pollFrame:0},
        角斗场roster补刷() { refill++; },
        角斗场清空回中() { rounds++; }
    };
    let refill = 0, rounds = 0;
    function loadFrameFunction(file, start, end) {
        const dir = path.join(__dirname, '../../scripts/逻辑/关卡系统');
        const source = fs.readFileSync(path.join(dir, '关卡系统_lsy_' + file + '.as'), 'utf8');
        const a = source.indexOf('_root.' + start + ' = function(');
        const b = source.indexOf('_root.' + end + ' = function(', a);
        assert.ok(a >= 0 && b > a);
        vm.runInNewContext(eraseDeclaredTypes(source.slice(a, b)).source, {_root:root});
    }
    loadFrameFunction('场景转换', '角斗场roster启动补刷时钟', '加载角斗场怪物');
    loadFrameFunction('关卡回调函数', '角斗场爬升轮询', '角斗场清空回中');
    root.角斗场roster启动补刷时钟();
    function tick(n) {
        for (let i = 0; i < n; i++) {
            root.角斗场roster状态.clock.onEnterFrame();
            root.角斗场爬升轮询();
        }
    }
    tick(5);
    root.暂停 = true;
    tick(60);
    assert.deepEqual([refill, rounds], [0, 0]);
    root.暂停 = false;
    tick(1);
    assert.deepEqual([refill, rounds], [0, 1]);
    tick(4);
    assert.deepEqual([refill, rounds], [1, 1]);
}

console.log('PASS arena opening: current release, ready, pause ownership, elapsed time, slow frames, return, re-entry, normal Start, refill and escalation');
