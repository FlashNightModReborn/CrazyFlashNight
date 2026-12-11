'use strict';
// Execute reviewed authored scripts with memory ports. Native hit semantics
// require the separate CS6/FP20 fixture; verify-candidate binds these exact
// bodies to the real candidate XFL/FLA before accepting this evidence.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {matchingBrace, eraseTypes} = require('../player-stat-refresh/source');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const baseline = args.includes('--baseline');
const manifest = JSON.parse(fs.readFileSync(option('--rules') || path.join(__dirname, 'as2_frame_scripts.json'), 'utf8'));
const results = [];
function check(name, fn) {
    try { fn(); results.push({name, status: 'passed'}); }
    catch (error) { results.push({name, status: 'failed', error: error.message}); }
}
function plain(value) { return JSON.parse(JSON.stringify(value)); }
function translate(source) {
    const chunks = source.match(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^/"']+|\//g) || [];
    return eraseTypes(chunks.map(chunk => /^(?:\/\*|\/\/|"|')/.test(chunk) ? chunk
        : chunk.replace(/\band\b/g, '&&').replace(/\bor\b/g, '||')).join(''));
}
function events(script, globals) {
    const result = {};
    const matcher = /onClipEvent\s*\(\s*([^)]+)\s*\)\s*\{/g;
    let match;
    while ((match = matcher.exec(script))) {
        const end = matchingBrace(script, matcher.lastIndex - 1);
        result[match[1].trim()] = vm.runInNewContext(
            '(function(){' + translate(script.slice(matcher.lastIndex, end)) + '})', globals);
        matcher.lastIndex = end + 1;
    }
    return result;
}
function selected(rule) { return baseline ? rule.before_script : rule.after_script; }

function walk(script, config = {}) {
    const state = {walks: 0, modes: 0, attacks: 0, jumps: 0, plays: 0, sends: 0, transitions: []};
    const held = new Set(config.keys || []);
    const actor = {_name: 'hero', _x: 100, _y: 100, _currentframe: 1,
        上行: 0, 下行: 0, 左行: 0, 右行: 0, 操控编号: config.ai ? -1 : 0,
        攻击模式: '空手', 状态: config.running ? '空手跑' : '空手站立',
        左键: 37, 右键: 39, 上键: 38, 下键: 40, A键: 65, B键: 66, C键: 67,
        动作A: !!config.actionA, 动作B: !!config.actionB, 动作C: !!config.actionC,
        last: 0, 方向: '右',
        行走() { state.walks++; }, 按键控制攻击模式() { state.modes++; },
        状态改变(label) { this.状态 = label; state.transitions.push(label); },
        攻击() { state.attacks++; }, 跳() { state.jumps++; },
        联机2015发送角色数据() { state.sends++; }};
    const owner = {暂停: !!config.paused, 控制目标全自动: !!config.auto, 全鼠标控制: !!config.legacy,
        控制目标: 'hero', gameworld: {hero: actor}, gameworld鼠标横向位置: 500, gameworld鼠标纵向位置: -500,
        me: config.network ? 'local' : null, client: {sendData() { state.sends++; }}};
    function Clock() { this.getTime = () => 2000; }
    const ports = {_root: owner, _parent: actor, Key: {isDown: code => held.has(code)}, Date: Clock,
        DataPackage: {发送坐标: () => 'coordinates', 玩家移动: () => 'movement'}, play() { state.plays++; }};
    const handlers = events(script, ports);
    assert.equal(typeof handlers.enterFrame, 'function');
    handlers.enterFrame.call({_currentframe: 1});
    return plain({state, actor: {上行: actor.上行, 下行: actor.下行, 左行: actor.左行, 右行: actor.右行,
        状态: actor.状态, 格斗架势: actor.格斗架势, 下蹲: actor.下蹲,
        强制换弹夹: actor.强制换弹夹, 长枪副攻击: actor.长枪副攻击}});
}
const moveCases = [];
for (let mask = 0; mask < 16; mask++) moveCases.push({
    keys: [37, 39, 38, 40].filter((_, bit) => mask & (1 << bit)), network: true
});
moveCases.push({keys: [65]}, {keys: [66]}, {keys: [67]}, {keys: [65], running: true},
    {actionA: true}, {actionB: true}, {actionC: true});

for (const rule of manifest.rules.filter(row => ['walking', 'cowboy'].includes(row.kind))) {
    const id = rule.before_sha256.slice(0, 12);
    check(id + ': existing keyboard/actions/network behavior preserved', () => {
        for (const config of moveCases) {
            assert.deepEqual(walk(selected(rule), config), walk(rule.before_script, config));
        }
    });
    check(id + ': obsolete mode cannot move toward cursor or veto keys', () => {
        for (const config of moveCases) {
            assert.deepEqual(walk(selected(rule), {...config, legacy: true}),
                walk(selected(rule), {...config, legacy: false}));
        }
    });
    check(id + ': pause and AI authority preserved', () => {
        for (const config of [{paused: true}, {auto: true}, {ai: true}]) {
            const current = walk(selected(rule), {...config, keys: [37, 65], legacy: true});
            assert.deepEqual(current, walk(rule.before_script, {...config, keys: [37, 65], legacy: false}));
            assert.equal(current.state.modes, 0);
        }
    });
}

function combo(script, config = {}) {
    const state = {transitions: [], skills: []};
    const unit = {攻击模式: '空手', 操控编号: 0, 方向: config.direction || '右',
        状态改变(label) { state.transitions.push(label); }};
    const actor = {_parent: unit, aa: config.history || '--------dd'};
    const owner = {全鼠标控制: !!config.legacy, cf7R1PassiveInput: config.bootstrap ? '1' : '0',
        GameInput: {passiveActive: !!config.passive}, 当前玩家总数: config.multiplayer ? 2 : 1,
        发动技能(index, skill) { state.skills.push([index, skill]); }};
    const handlers = events(script, {_parent: actor, _root: owner});
    if (config.click) {
        assert.equal(typeof handlers.mouseDown, 'function');
        handlers.mouseDown.call({});
    }
    if (!config.clickOnly) handlers.enterFrame.call({});
    return plain({state, history: actor.aa, command: actor.zhaoshu});
}
for (const rule of manifest.rules.filter(row => row.kind === 'combo')) {
    check('combo: legacy keyboard commands and click interruption preserved', () => {
        for (const sequence of ['dd', 'aa', 'mm', '-f', 'zw', 'zs', 'za', 'zd', 'zz', 'zc', 'zv']) {
            for (const direction of ['左', '右']) {
                const config = {history: '--------' + sequence, direction, multiplayer: true};
                assert.deepEqual(combo(selected(rule), config), combo(rule.before_script, config));
                assert.deepEqual(combo(selected(rule), {...config, click: true}), combo(rule.before_script, {...config, click: true}));
            }
        }
    });
    check('combo: keyboard double-tap remains valid with stale mode', () => {
        for (const sequence of ['dd', 'aa']) {
            const config = {history: '--------' + sequence, legacy: true};
            assert.deepEqual(combo(selected(rule), config).state.transitions, ['空手跑']);
        }
    });
    check('combo: mouse double-click never starts running', () => {
        assert.deepEqual(combo(selected(rule), {history: '--------mm', legacy: true}).state.transitions, []);
    });
    check('combo: click still interrupts ordinary-keyboard history', () => {
        const current = combo(selected(rule), {history: '--------dd', click: true});
        assert.equal(current.history, '-------ddm');
        assert.deepEqual(current.state.transitions, []);
    });
    check('combo: passive authority rejects click-history mutation even with stale mode', () => {
        for (const config of [{passive: true}, {bootstrap: true}]) {
            const current = combo(selected(rule), {...config, legacy: true, history: '--------dd', click: true});
            assert.equal(current.history, '--------dd');
            assert.deepEqual(current.state.transitions, []);
        }
    });
}

function door(script, config = {}) {
    const state = {records: 0, animations: [], stops: [], jumps: [], effects: 0, cursor: 0, keys: []};
    const actor = {hp: config.dead ? 0 : 80, mp: 30, 攻击模式: '空手', 长枪射击次数: 7,
        手枪射击次数: 2, 手枪2射击次数: 3, _y: 100, area: {},
        localToGlobal(point) { point.x = 100; point.y = 100; }};
    const world = {允许通行: !config.closed, hero: actor, effect: {play() { state.effects++; }}};
    const owner = {全鼠标控制: !!config.legacy, 控制目标: 'hero', gameworld: world,
        上键: 38, 下键: 40, 左键: 37, 右键: 39, playerCurrent: 0, 按键设定表: [[87, 83, 65, 68]],
        同伴数: 0, 鼠标: {gotoAndPlay() { state.cursor++; }},
        鼠标代理: {命中目标: () => true},
        转场景记录数据() { state.records++; },
        淡出动画: {gotoAndPlay(frame) { state.animations.push(frame); }, 淡出跳转帧(frame) { state.jumps.push(frame); }}};
    const timeline = {_root: owner, 被点击: true, 是否从门加载主角: false,
        hitTest(target) {
            if (arguments.length === 3) return !config.footMiss;
            if (target === actor.area) return !config.areaMiss;
            return true;
        },
        gotoAndStop(frame) { state.stops.push(frame); },
        Key: {isDown(code) { state.keys.push(code); return !!config.pressed; }},
        trace() {}};
    vm.runInContext(translate(script), vm.createContext(timeline));
    const oldMappedDoor = script.includes('同时按键值2');
    const directions = {上: 38, 下: 40, 左: 37, 右: 39};
    const direction = config.direction || '右';
    timeline.切换场景('出生地', 'fixtureScene', config.effect ? 'effect' : '',
        oldMappedDoor ? directions[direction] : direction);
    return plain({state, hasMouseDown: typeof timeline.onMouseDown === 'function',
        hasMouseUp: typeof timeline.onMouseUp === 'function',
        transfer: {entry: owner.场景进入位置名, hp: owner.场景转换_主角hp,
            mp: owner.场景转换_主角mp, mode: owner.场景转换_主角攻击模式,
            long: owner.场景转换_主角长枪射击次数, pistol: owner.场景转换_主角手枪射击次数,
            second: owner.场景转换_主角手枪2射击次数, y: owner.无限场景转换_主角坐标,
            effectFrame: owner.淡出动画.跳转帧}});
}
function doorBehavior(result) { return {state: result.state, transfer: result.transfer}; }
for (const rule of manifest.rules.filter(row => row.kind === 'door')) {
    const id = rule.before_sha256.slice(0, 12);
    check(id + ': existing key geometry resources and transitions preserved', () => {
        for (const direction of ['上', '下', '左', '右']) {
            for (const effect of [false, true]) {
                const config = {direction, effect, pressed: true};
                assert.deepEqual(doorBehavior(door(selected(rule), config)), doorBehavior(door(rule.before_script, config)));
            }
        }
        for (const config of [{}, {closed: true}, {dead: true}, {areaMiss: true}, {footMiss: true}]) {
            const input = {...config, pressed: config.closed || config.dead || config.areaMiss || config.footMiss};
            assert.deepEqual(doorBehavior(door(selected(rule), input)), doorBehavior(door(rule.before_script, input)));
        }
    });
    check(id + ': mouse-only cannot advance or change cursor', () => {
        const current = door(selected(rule), {legacy: true});
        assert.equal(current.state.records, 0);
        assert.equal(current.state.cursor, 0);
        assert.deepEqual(current.state.stops, []);
    });
    check(id + ': obsolete mode no longer vetoes keyboard', () => {
        for (const direction of ['上', '下', '左', '右']) {
            assert.deepEqual(doorBehavior(door(selected(rule), {direction, pressed: true, legacy: true})),
                doorBehavior(door(selected(rule), {direction, pressed: true, legacy: false})));
        }
    });
    check(id + ': obsolete click-only handlers removed from authored source', () => {
        const current = door(selected(rule));
        assert.equal(current.hasMouseDown, false);
        assert.equal(current.hasMouseUp, false);
    });
}
const report = {schema: 'cf7.438.frame-behavior-tests.v1', evidenceTier: 'node-reviewed-script-extraction',
    boundary: 'Exact reviewed frame bodies with memory ports. Pair with candidate-source-identity; not native event order, hit testing, AVM1, CS6 or gameplay E2E.',
    source: baseline ? manifest.baseline : 'reviewed-candidate', uniqueScripts: manifest.unique_scripts,
    scriptOccurrences: manifest.script_occurrences, cases: results.length,
    passed: results.filter(row => row.status === 'passed').length,
    failed: results.filter(row => row.status === 'failed').length,
    results, scripts: manifest.rules.map(row => ({before: row.before_sha256, after: row.after_sha256, kind: row.kind}))};
const output = option('--output');
if (output) fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({source: report.source, cases: report.cases, passed: report.passed, failed: report.failed, output}));
for (const row of results.filter(row => row.status === 'failed')) console.error(row.name + ': ' + row.error);
process.exitCode = report.failed ? 1 : 0;
