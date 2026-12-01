'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const {createSource} = require('./player-stat-refresh/source');

const source = createSource(path.resolve(__dirname, '..'));
const serverPath = 'scripts/类定义/org/flashNight/neur/Server/ServerManager.as';
const timerPath = 'scripts/通信/通信_fs_帧计时器.as';
const neutral = '0'.repeat(64);
const fields = ['inputUInt', 'inputBitmap', 'inputEdges', 'stageInputBatch'];
const BattleDoorInput = source.methods('scripts/类定义/org/flashNight/arki/scene/BattleDoorInput.as', ['stageWire'],
    {current:null, report() {}});
const parser = vm.runInNewContext(
    '(function(_inputCell, faultInput){' +
    fields.map(name => 'var ' + name + '=' + source.extract(serverPath, 'function ' + name + '(') + ';').join('\n') +
    'return stageInputBatch;})', {BattleDoorInput, length: value => String(value ?? '').length});

function newInput() {
    const cell = {doorCarryVersion: 1, noEdges: [], neutralWords: Array(8).fill(0), snapshot: {words: Array(8).fill(0)}};
    const state = {receivedEpoch: 2, receivedBatch: 8, revokedEpoch: 2, observationGeneration: 1, observedThrough: 90};
    const faults = [];
    const stage = parser(cell, (reason, epoch) => faults.push({reason, epoch}));
    function feed(batch, through, options = {}) {
        const {edges = [], words = neutral, door = null, epoch = 3, generation = 1} = options;
        const original = ['I1', door ? 'CarryBatch' : 'InputBatch', 'some-session', '1', epoch, batch, generation,
            through, words, edges.length, edges.length ? edges.join(';') : '-'].map(String);
        const extension = door ? original.concat(door.map(String)) : null;
        stage(state, original, extension);
        return state.staged;
    }
    return {cell, state, feed, faults};
}

function hold(mask = 130, runUp = 0) {
    return [7, 12, 13, 130, mask, runUp];
}

function projectAttack(frame, raw, wire, edges, heldRunDirection = 0) {
    const actor = {A键: 74, B键: 75, _x: 100, Z轴坐标: 200};
    const press = vk => edges.some(edge => edge.vk === vk && edge.down) ? 7 : 0;
    const cell = {snapshot: {edges, keyboardEpoch: 3, systemFrame: frame}, cancelSerial: 1,
        isCurrentActor: unit => unit === actor, getRecentActorPress: (_unit,vk) => press(vk),
        getActorPress: (_unit,vk) => press(vk)};
    const carryProjection = {controlMask: () => wire.mask, actionScope: () => wire, carriedRunDirection: () => heldRunDirection};
    const root = {GameInput: cell, 奔跑键: 16};
    const globals = {_root:root, trace() {}, Key:{isDown:() => (raw & 128) !== 0},
        KeyManager: {getKeySettingsRevision: () => 3},
        org: {flashNight: {arki: {scene: {BattleDoorInput: carryProjection}}}}};
    const timer = {
        server: {currentFrame: frame, sendServerMessage() {}},
        projectControlMask: source.fn(timerPath, '_root.帧计时器.projectControlMask =', globals),
        projectBattleDoorControl: source.fn(timerPath, '_root.帧计时器.projectBattleDoorControl =', globals),
        recordBattleDoorAttack: source.fn(timerPath, '_root.帧计时器.recordBattleDoorAttack =', globals),
        readBattleDoorAttackRun: source.fn(timerPath, '_root.帧计时器.readBattleDoorAttackRun =', globals),
        battleDoorPrimaryRun: source.fn(timerPath, '_root.帧计时器.battleDoorPrimaryRun =', globals),
    };
    timer.projectBattleDoorControl(actor, raw, true);
    timer.projectBattleDoorControl(actor, raw, true);
    return {actor, cell, timer, result: timer.readBattleDoorAttackRun(actor, false)};
}

const tests = [
    ['ordinary double-tap carry projects run without becoming the Shift modifier', () => {
        const wire = {mask: 2, firstMask: 2};
        const {actor} = projectAttack(10, 0, wire, [], 1);
        assert.equal(actor.右行, true);
        assert.equal(actor.强制奔跑, true);
        assert.equal(actor.按住奔跑键, false);
    }],
    ['grant is neutral in I1, and stages only the movement roles', () => {
        const {feed, faults} = newInput();
        const grant = feed(1, 100, {door: hold()});
        assert.equal(grant.words.join(','), Array(8).fill(0).join(','));
        assert.equal(grant.edges.length, 0);
        assert.equal(grant.doorCarry.requestId, 'tr:7');
        assert.equal(grant.doorCarry.mask, 130);
        assert.equal(grant.observedThrough, 100);
        assert.deepEqual(faults, []);
    }],
    ['the next scene can start with a replanned diagonal and Run level', () => {
        const {feed, faults} = newInput();
        const grant = feed(1, 100, {door: [7, 12, 13, 137, 137, 0, 0]});
        assert.equal(grant.doorCarry.mask, 137);
        assert.equal(grant.doorCarry.doubleTapRole, 0);
        assert.equal(grant.edges.length, 0);
        assert.deepEqual(faults, []);
    }],
    ['a double-tap continuation must name a held initial direction and stay fixed', () => {
        const wrongDirection = newInput();
        assert.equal(wrongDirection.feed(1, 100, {door: [...hold(), 1]}).doorCarry, null);
        const {feed} = newInput();
        assert.equal(feed(1, 100, {door: [...hold(), 2]}).doorCarry.doubleTapRole, 2);
        assert.equal(feed(2, 102, {door: [...hold(2, 101), 0]}).doorCarry, null);
    }],
    ['missing, extra or invalid optional fields cannot mint a late grant', () => {
        for (const door of [null, [7], [...hold(), 9], [7,12,13,146,146,0]]) {
            const {feed, faults} = newInput();
            assert.equal(feed(1, 100, {door}).doorCarry, null);
            assert.equal(feed(2, 101, {door: hold()}).doorCarry, null);
            assert.deepEqual(faults, []);
        }
    }],
    ['raw replay still rejects a contradictory bitmap on the carry record', () => {
        const {feed, faults} = newInput();
        assert.equal(feed(1, 100, {door: hold(), words: '00010000' + '0'.repeat(56)}), undefined);
        assert.deepEqual(faults, [{reason: 'input_projection', epoch: 3}]);
    }],
    ['a dropped bit cannot regrow or be replaced with a new request', () => {
        const {feed} = newInput();
        feed(1, 100, {door: hold()});
        assert.equal(feed(2, 102, {door: hold(2, 101)}).doorCarry.mask, 2);
        assert.equal(feed(3, 103, {door: hold()}).doorCarry, null);
        assert.equal(feed(4, 104, {door: [8,12,13,2,2,0]}).doorCarry, null);
    }],
    ['interleaved genuine direction Down and Up leave final direction neutral', () => {
        const {feed, faults} = newInput();
        feed(1, 100, {door: hold()});
        const frame = feed(2, 104, {door: hold(128), edges: ['103,68,D', '104,68,U']});
        assert.equal(frame.edges.map(e => e.down).join(','), 'true,false');
        assert.equal(frame.words[2], 0);
        assert.equal(frame.doorCarry.mask, 128);
        assert.deepEqual(faults, []);
    }],
    ['keep the final Run Up identity through a subsequent plain batch', () => {
        const {feed} = newInput();
        feed(1, 100, {door: [7, 12, 13, 128, 128, 0]});
        assert.equal(feed(2, 101, {door: [7, 12, 13, 128, 0, 101]}).doorCarry.runUp, 101);
        assert.equal(feed(3, 103, {edges: ['102,75,D','103,75,U']}).doorCarry.runUp, 101);
    }],
    ['a genuine attack before carry Run Up gets an ordered modifier only', () => {
        const sample = projectAttack(40, 32, {firstMask: 130, mask: 2, epoch: 3, runUp: 103},
            [{vk: 75, seq: 102, down: true}]);
        assert.equal(sample.actor.右行, true);
        assert.equal(sample.actor.强制奔跑, false);
        assert.equal(sample.actor.按住奔跑键, false);
        assert.equal(sample.result, true);
        sample.cell.cancelSerial++;
        assert.equal(sample.timer.readBattleDoorAttackRun(sample.actor, false), null);
    }],
    ['a genuine attack after carry Run Up is ordinary unless a new ordered Run Down occurred', () => {
        const wire = {firstMask: 130, mask: 2, epoch: 3, runUp: 101};
        const attack = {vk: 75, seq: 103, down: true};
        assert.equal(projectAttack(40, 32, wire, [attack]).result, false);
        assert.equal(projectAttack(40, 160, wire, [{vk: 16, seq: 102, down: true}, attack]).result, true);
        assert.equal(projectAttack(40, 160, wire, [attack, {vk: 16, seq: 104, down: true}]).result, false);
    }],
    ['movement projection alone leaves attack history empty', () => {
        const {actor, timer, result} = projectAttack(40, 0, {firstMask: 130, mask: 130, epoch: 3, runUp: 0}, []);
        assert.equal(actor.右行, true);
        assert.equal(actor.强制奔跑, true);
        assert.equal(actor.动作B, false);
        assert.equal(timer.battleDoorPrimaryRun(actor), false);
        assert.equal(result, null);
    }],
    ['the A and B attacks in the same frame retain their individual Run modifier', () => {
        const wire = {firstMask: 130, mask: 2, epoch: 3, runUp: 102};
        const earlier = {vk: 74, seq: 101, down: true};
        const later = {vk: 75, seq: 103, down: true};
        const sample = projectAttack(40, 48, wire, [earlier, later]);
        assert.equal(sample.timer.battleDoorPrimaryRun(sample.actor), true);
        assert.equal(sample.result, false);
        sample.cell.snapshot.systemFrame++;
        assert.equal(sample.timer.battleDoorPrimaryRun(sample.actor), false);
    }],
];

for (const [name, run] of tests) {
    try { run(); }
    catch (error) { console.error(name); throw error; }
}
console.log(JSON.stringify({evidenceTier: 'node-source-extraction', cases: tests.length, passed: tests.length}));
