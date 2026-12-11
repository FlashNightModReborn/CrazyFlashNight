'use strict';
// Execute extracted production functions. This is not AVM1/native mouse-hit evidence.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const child = require('node:child_process');
const {createSource} = require('../player-stat-refresh/source');
const root = path.resolve(__dirname, '../..');
const stagePath = 'scripts/类定义/org/flashNight/arki/scene/StageManager.as';
const carryPath = 'scripts/类定义/org/flashNight/arki/scene/BattleDoorInput.as';
const walkPath = 'scripts/逻辑/单位函数/单位函数_lsy_主角行走状态机.as';
const args = process.argv.slice(2);
function option(name) { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; }
const sourceRef = option('--ref');
let sourceRoot = root, scratch;
if (sourceRef) {
    // A frozen source oracle must not modify the current worktree or index.
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn438-as2-'));
    for (const relative of [stagePath, carryPath, walkPath]) {
        const bytes = child.execFileSync('git', ['show', `${sourceRef}:${relative}`], {cwd: root});
        const dest = path.join(scratch, relative);
        fs.mkdirSync(path.dirname(dest), {recursive: true});
        fs.writeFileSync(dest, bytes);
    }
    sourceRoot = scratch;
}
const source = createSource(sourceRoot), results = [];
function check(name, run) {
    try { run(); results.push({name, status: 'passed'}); }
    catch (error) { results.push({name, status: 'failed', error: error.message}); }
}

function exitFixture(passive, legacy = true, existingPress) {
    const state = {pressed: false, admitted: true, approved: true, area: true, foot: true, keys: [], origins: [], stopped: 0};
    const identity = {};
    const world = {允许通行: true, __stageReturnWorldIdentity: identity,
        hero: {hp: 100, area: {}, localToGlobal(point) { point.x = 20; point.y = 30; }}};
    const door = {_parent: world, 被点击: true, onPress: existingPress,
        hitTest(...args) { return args.length === 1 ? state.area : state.foot; },
        gotoAndStop(frame) { assert.equal(frame, 3); state.stopped++; }};
    world.门1 = door;
    const input = {passiveActive: passive, getActorPress(actor, key) {
        assert.equal(actor, world.hero); state.keys.push(key); return state.admitted && state.pressed ? 7 : 0;
    }};
    const owner = {控制目标: 'hero', 全鼠标控制: legacy, 暂停: false, GameInput: input, gameworld: world,
        server: {currentFrame: 70}, 上键: 38, 下键: 40, 左键: 37, 右键: 39,
        鼠标: {gotoAndPlay() {}}, 鼠标代理: {命中目标() { return true; }}};
    const manager = {gameworld: world, nextStage(origin) { state.origins.push(origin); return state.approved; }};
    const api = source.methods(stagePath, ['bindStageExit'], {_root: owner,
        StageReturnFlow: {worldIdentity: w => w.__stageReturnWorldIdentity},
        Key: {isDown(key) { state.keys.push(key); return state.pressed; }},
        BattleDoorInput: {allowsExit(actor, target, key, pressed, frame) {
            assert.equal(actor, world.hero); assert.equal(target, door); assert.equal(frame, 70); return pressed;
        }}
    });
    api.bindStageExit.call(manager, world);
    return {owner, world, door, manager, state,
        call(direction = '右', frame = 'wuxianguotu_1') { door.切换场景('出生地', frame, '', direction); }};
}

check('binding does not install a legacy native onPress', () => {
    const f = exitFixture(true); assert.equal(f.door.onPress, undefined);
    assert.equal(f.door.__cf7ExitIdentity, undefined);
});
check('binding leaves an existing business handler untouched', () => {
    const business = () => {};
    const f = exitFixture(true, true, business); assert.equal(f.door.onPress, business);
});
for (const passive of [false, true]) {
    check(`mouse-only cannot advance; passive=${passive}`, () => {
        const f = exitFixture(passive); f.call(); assert.equal(f.state.origins.length, 0);
    });
    for (const [direction, key] of [['上', 38], ['下', 40], ['左', 37], ['右', 39]]) {
        check(`keyboard maps ${direction} with stale legacy flag; passive=${passive}`, () => {
            const f = exitFixture(passive); f.state.pressed = true; f.call(direction);
            assert.deepEqual(f.state.keys, [key]); assert.equal(f.state.stopped, 1);
            assert.equal(f.state.origins[0], passive ? f.door.__battleDoorExit : undefined);
        });
    }
    for (const [name, mutate] of [
        ['closed world', f => { f.world.允许通行 = false; }],
        ['dead actor', f => { f.world.hero.hp = 0; }],
        ['other frame', f => { f.call = () => f.door.切换场景('出生地', '基地', '', '右'); }],
        ['area miss', f => { f.state.area = false; }],
        ['foot miss', f => { f.state.foot = false; }],
        ['world identity changed', f => { f.world.__stageReturnWorldIdentity = {}; }],
        ['manager changed', f => { f.manager.gameworld = {}; }],
        ['door replaced', f => { f.world.门1 = {}; }],
        ['exit token changed', f => { f.door.__battleDoorExit = {}; }]
    ]) check(`door rejection ${name}; passive=${passive}`, () => {
        const f = exitFixture(passive); f.state.pressed = true; mutate(f); f.call();
        assert.equal(f.state.origins.length, 0); assert.equal(f.state.stopped, 0);
    });
    check(`rejected transition does not animate door; passive=${passive}`, () => {
        const f = exitFixture(passive); f.state.pressed = true; f.state.approved = false; f.call();
        assert.equal(f.state.origins.length, 1); assert.equal(f.state.stopped, 0);
    });
}
for (const rejected of ['paused', 'admission']) check(`passive ${rejected} rejects movement`, () => {
    const f = exitFixture(true); f.state.pressed = true;
    if (rejected === 'paused') f.owner.暂停 = true; else f.state.admitted = false;
    f.call(); assert.equal(f.state.origins.length, 0);
});

function walkFixture(name, changes = {}, ownerChanges = {}) {
    let changesOfMode = 0, walking = 0;
    const actor = {操控编号: 0, 行走冷却帧: 0, 动作A: false, 动作B: false, 动作C: false, man: {},
        行走() { walking++; }, 按键控制攻击模式() { changesOfMode++; }, ...changes};
    const owner = {全鼠标控制: true, 控制目标全自动: false, gameworld: {}, 技能函数: {},
        帧计时器: {当前帧数: 42}, ...ownerChanges};
    const org = {flashNight: {arki: {unit: {Action: {Input: {UnitActionIntentService: {
        peek: () => null, CHANNEL_COMBAT: 1, KIND_PRIMARY_RELOAD: 2, KIND_SUBWEAPON_RELOAD: 3
    }}}}}}};
    source.fn(walkPath, `_root.主角函数.${name} =`, {_root: owner, org}).call({_parent: actor});
    return {changesOfMode, walking};
}
for (const name of ['持枪行走状态机', '双枪行走状态机', '拳刀行走状态机', '手雷行走状态机']) {
    check(`${name}: stale flag cannot block keyboard mode`, () => {
        const f = walkFixture(name); assert.equal(f.changesOfMode, 1); assert.equal(f.walking, 1);
    });
    check(`${name}: AI/full-auto authority is preserved`, () => {
        assert.equal(walkFixture(name, {}, {控制目标全自动: true}).changesOfMode, 0);
        assert.equal(walkFixture(name, {操控编号: -1}).changesOfMode, 0);
    });
    check(`${name}: combat admission remains closed`, () => {
        assert.deepEqual(walkFixture(name, {}, {gameworld: {__combatAdmitted: false}}), {changesOfMode: 0, walking: 0});
    });
    for (const field of ['__cf6TraversalOwner', '__cf6ElevatorPoseOwner', '__cf6VehicleOwner']) {
        check(`${name}: ${field} keeps movement ownership`, () => {
            assert.deepEqual(walkFixture(name, {[field]: {}}), {changesOfMode: 0, walking: 0});
        });
    }
}

function carryFixture(active) {
    const actorId = {}, worldId = {};
    const actor = {_x: 20, Z轴坐标: 30, hp: 100, 左键: 65, 右键: 68, 上键: 87, 下键: 83,
        __playerSceneSpawn: {kind: 'player'}, __enemyActionRuntime: {}, __playerSceneActorIdentity: actorId};
    const gate = {world: worldId, slot: 'fixture', manager: null, published: true, setup: true, hero: {identity: actorId}};
    const wire = {requestId: 'tr:7', sourceScene: 8, targetScene: 9, epoch: 2, observationGeneration: 1,
        firstMask: 2, mask: 2, doubleTapRole: 0};
    const cell = {passiveActive: true, bound: true, doorCarryVersion: 1, sessionId: 'S', connectionIncarnation: 1,
        admitted: true, isInputAdmitted() { return this.admitted; }, battleDoor: wire,
        snapshot: {keyboardEpoch: 2, observationGeneration: 1, observedThrough: 9, systemFrame: 70}};
    const world = {hero: actor, __playerSceneGate: gate, __stageReturnWorldIdentity: worldId};
    const owner = {全鼠标控制: true, 暂停: false, 控制目标: 'hero', 奔跑键: 16, savePath: 'fixture', gameworld: world, GameInput: cell};
    const ticket = {target: gate, targetScene: 9, targetActor: actorId, session: 'S', connection: 1, keyRevision: 1,
        requestId: 'tr:7', descriptor: {sourceScene: 8, epoch: 1, generation: 1, keys: [65, 68, 87, 83, 16]}};
    const ports = {_root: owner, current: active ? ticket : null, entry: null, pauseGeneration: {}, observingPause: false,
        trace() {}, PauseManager: {install() {}, subscribe() {}}, KeyManager: {getKeySettingsRevision: () => 1},
        PlayerSceneLifecycle: {isReady: value => value === world.__playerSceneGate},
        WorldLightingBridge: {sceneNumber: () => 9}};
    const api = source.methods(carryPath, ['cancel', 'onPause', 'observePause', 'uintField', 'ordinaryActor',
        'report', 'rejectControl', 'started', 'observeEntry', 'carriedRunDirection', 'offer', 'controlMask', 'actionScope'], ports);
    return {owner, cell, world, actor, gate, wire, ticket, api};
}
check('carry offer ignores retired mode while keeping ordinary actor contract', () => {
    const f = carryFixture(false), offered = f.api.offer('武器库', '门1');
    assert(offered); assert.deepEqual(Array.from(offered.descriptor.keys), [65, 68, 87, 83, 16]);
});
check('first target carry frame and action scope ignore retired mode', () => {
    const f = carryFixture(true); assert.equal(f.api.controlMask(f.actor, 70, true), 2);
    assert.equal(f.api.actionScope(f.actor, 70), f.wire);
});
for (const [name, mutate] of [
    ['pause', f => { f.owner.暂停 = true; }],
    ['input revoked', f => { f.cell.admitted = false; }],
    ['combat closed', f => { f.world.__combatAdmitted = false; }],
    ['intro hold', f => { f.world.__stageIntroExecutionHeld = true; }],
    ['actor not ordinary', f => { f.actor.__enemyActionRuntime.enabled = true; }],
    ['actor dead', f => { f.actor.hp = 0; }],
    ['readiness unpublished', f => { f.gate.published = false; }]
]) check(`carry safety ${name}`, () => {
    const offered = carryFixture(false); mutate(offered); assert.equal(offered.api.offer('武器库', '门1'), null);
    const active = carryFixture(true); mutate(active); assert.equal(active.api.controlMask(active.actor, 70, true), 0);
});
for (const [name, mutate] of [
    ['late epoch', f => { f.cell.snapshot.keyboardEpoch++; }],
    ['other connection', f => { f.cell.connectionIncarnation++; }],
    ['new actor identity', f => { f.actor.__playerSceneActorIdentity = {}; }],
    ['new world identity', f => { f.world.__stageReturnWorldIdentity = {}; }],
    ['changed binding', f => { f.actor.右键 = 39; }]
]) check(`carry identity ${name}`, () => {
    const f = carryFixture(true); mutate(f); assert.equal(f.api.controlMask(f.actor, 70, true), 0);
});
check('an accepted scope still rejects a subsequently revoked input', () => {
    const f = carryFixture(true); assert.equal(f.api.controlMask(f.actor, 70, true), 2);
    f.cell.admitted = false; assert.equal(f.api.actionScope(f.actor, 70), null);
});

const report = {schema: 'cf7.438.as2-source-tests.v1', evidenceTier: 'node-source-extraction',
    boundary: 'Extracted AS2 with memory input ports. No native Button, CS6, FP20, socket, inventory or scene E2E claim.',
    sourceRef: sourceRef || 'worktree', cases: results.length,
    passed: results.filter(row => row.status === 'passed').length,
    failed: results.filter(row => row.status === 'failed').length, results, sources: source.evidence};
const output = option('--output');
if (output) fs.writeFileSync(path.resolve(output), JSON.stringify(report, null, 2) + '\n');
if (scratch) fs.rmSync(scratch, {recursive: true, force: true});
console.log(JSON.stringify({sourceRef: report.sourceRef, evidenceTier: report.evidenceTier,
    cases: report.cases, passed: report.passed, failed: report.failed, output}));
for (const row of results.filter(row => row.status === 'failed')) console.error(row.name + ': ' + row.error);
process.exitCode = report.failed ? 1 : 0;
