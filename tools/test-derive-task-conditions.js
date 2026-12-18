#!/usr/bin/env node
'use strict';

// 任务 conditions 派生校验的持久化正反例矩阵（回归防线）。
// 背景：死锁/可达性校验历经四轮修复（局部规则×2 → 图环检测 → AND-OR 不动点），每轮都
// 由复审击穿前一轮的盲区；正式目录不会覆盖全部条件类型和非法组合，常规 `--check`
// 不能代替这些分支——没有持久化反例时回归完全不可见。本矩阵把教训固化为合成夹具。
//
// 用法：node tools/test-derive-task-conditions.js
// 机制：每用例 = 内联合成任务数据 → 写入临时 task-dir → 跑
//       `node tools/derive-task-catalog.js --check --task-dir <tmp>` → 断言 exit code + 报错片段。
// 不触碰 data/task 真实数据。economyCount 白名单解析（SOT=AchievementMetrics.as）不在此测，
// 由 derive-achievement-catalog 的真实数据路径覆盖。
//
// 新增校验规则时同轮补用例（教训：规则没有反例 = 没有验证）。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');
const derive = path.join(__dirname, 'derive-task-catalog.js');

// ── 夹具任务速记 ──
function task(id, chain, extra) {
    const t = { id: id, chain: chain, title: '夹具任务' + id, description: '测试用' };
    if (extra) for (const k in extra) t[k] = extra[k];
    return t;
}
function cp(chain, target, extra) {
    const c = { type: 'chainProgress', params: { chain: chain }, target: target, label: 'x' };
    if (extra) for (const k in extra) c[k] = extra[k];
    return c;
}
function tf(taskId, extra) {
    const c = { type: 'taskFinished', params: { taskId: taskId }, target: 1, label: 'x' };
    if (extra) for (const k in extra) c[k] = extra[k];
    return c;
}

// expect: null = 应通过（exit 0）；字符串 = 应失败且 stderr 含该片段
const CASES = [
    // ── 基础校验（objective-types.js validateCondition） ──
    { name: '无 conditions 基线（应通过）', expect: null,
      tasks: [task(1, 'A#1'), task(2, 'A#2', { get_requirements: [1] })] },
    { name: '未知条件类型', expect: 'unknown condition type',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'noSuchType', params: {}, target: 1, label: 'x' }] })] },
    { name: 'label 缺失', expect: 'label required',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'killTotal', params: {}, target: 5 }] })] },
    { name: 'target=0', expect: 'target must be integer >= 1',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'killTotal', params: {}, target: 0, label: 'x' }] })] },
    { name: 'sinceAccept 用于非单调类型(itemCount)', expect: 'sinceAccept only valid for monotonic',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'itemCount', params: { item: '绷带' }, target: 3, label: 'x', sinceAccept: true }] })] },
    { name: 'sinceAccept killTotal 合法（应通过）', expect: null,
      tasks: [task(1, 'A#1', { conditions: [{ type: 'killTotal', params: {}, target: 50, label: '击杀', sinceAccept: true }] })] },
    // ── 布尔型 target / count（二轮）──
    { name: 'taskFinished target=2（rawOf 返 0/1）', expect: 'taskFinished target must be 1',
      tasks: [task(1, 'A#1', { conditions: [tf(2, { target: 2 })] }), task(2, 'A#2')] },
    { name: 'itemOwned target=2（rawOf 返 0/1）', expect: 'itemOwned target must be 1',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'itemOwned', params: { item: '绷带' }, target: 2, label: 'x' }] })] },
    { name: 'itemOwned count=0（containTaskItems 恒真）', expect: 'params.count must be a number >= 1',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'itemOwned', params: { item: '绷带', count: 0 }, target: 1, label: 'x' }] })] },
    // ── 经脉状态条件 ──
    { name: 'meridianNode 合法穴位（应通过）', expect: null,
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianNode', params: { nodeId: 'ren-1' }, target: 1, label: '贯通会阴' }] })] },
    { name: 'meridianNode 缺少 nodeId', expect: 'meridianNode params.nodeId required',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianNode', params: {}, target: 1, label: 'x' }] })] },
    { name: 'meridianNode target=2', expect: 'meridianNode target must be 1',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianNode', params: { nodeId: 'ren-1' }, target: 2, label: 'x' }] })] },
    { name: 'meridianNode 未知穴位', expect: 'meridianNode references unknown nodeId',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianNode', params: { nodeId: 'missing-node' }, target: 1, label: 'x' }] })] },
    { name: 'meridianLitCount 整条任脉（应通过）', expect: null,
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianLitCount', params: { meridianId: 'ren' }, target: 23, label: '贯通任脉' }] })] },
    { name: 'meridianLitCount 全身计数（应通过）', expect: null,
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianLitCount', params: {}, target: 1, label: '贯通穴位' }] })] },
    { name: 'meridianLitCount 未知脉络', expect: 'meridianLitCount references unknown meridianId',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianLitCount', params: { meridianId: 'missing' }, target: 1, label: 'x' }] })] },
    { name: 'meridianLitCount 空脉络 ID', expect: 'params.meridianId must be a non-empty string',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianLitCount', params: { meridianId: '' }, target: 1, label: 'x' }] })] },
    { name: 'meridianLitCount target 超节点总数', expect: 'exceeds available configured nodes 23',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianLitCount', params: { meridianId: 'ren' }, target: 24, label: 'x' }] })] },
    { name: 'meridianLitCount 禁 sinceAccept', expect: 'sinceAccept only valid for monotonic',
      tasks: [task(1, 'A#1', { conditions: [{ type: 'meridianLitCount', params: {}, target: 1, label: 'x', sinceAccept: true }] })] },
    // ── 引用闭包 ──
    { name: 'taskFinished 自引用', expect: 'cannot reference itself',
      tasks: [task(1, 'A#1', { conditions: [tf(1)] })] },
    { name: 'taskFinished 引用缺失任务', expect: 'references missing task id',
      tasks: [task(1, 'A#1', { conditions: [tf(999)] })] },
    { name: 'chainProgress 引用无序号链', expect: 'unknown sequenced chain',
      tasks: [task(1, 'A#1', { conditions: [cp('委托', 1)] }), task(2, '委托')] },
    { name: 'chainProgress target 超链最大 seq', expect: 'exceeds chain',
      tasks: [task(1, 'A#1', { conditions: [cp('B', 99)] }), task(2, 'B#1')] },
    // ── 死锁不动点（三/四轮：缺口、互锁、get_req 介导、级联） ──
    { name: '【缺口】A#1,A#5 链上 A#5 要进度 4（唯一候选=自身）', expect: 'conditions deadlock',
      tasks: [task(1, 'A#1'), task(5, 'A#5', { conditions: [cp('A', 4)] })] },
    { name: '【自链 target=自身 seq 且依赖前序】', expect: 'conditions deadlock',
      tasks: [task(1, 'A#1'), task(2, 'A#2', { get_requirements: [1], conditions: [cp('A', 2)] })] },
    { name: '【跨链互锁】A#1↔B#1 互要对方链进度', expect: 'conditions deadlock',
      tasks: [task(1, 'A#1', { conditions: [cp('B', 1)] }), task(2, 'B#1', { conditions: [cp('A', 1)] })] },
    { name: '【taskFinished 互锁】', expect: 'conditions deadlock',
      tasks: [task(1, 'A#1', { conditions: [tf(2)] }), task(2, 'B#1', { conditions: [tf(1)] })] },
    { name: '【get_req 介导环】A#1 要 B 进度，B#1 接取前置=A#1', expect: 'conditions deadlock',
      tasks: [task(1, 'A#1', { conditions: [cp('B', 1)] }), task(2, 'B#1', { get_requirements: [1] })] },
    { name: '【级联受害】C 前置依赖死锁任务（报级联）', expect: '级联死锁',
      tasks: [task(1, 'A#1', { conditions: [cp('B', 1)] }), task(2, 'B#1', { get_requirements: [1] }), task(3, 'C#1', { get_requirements: [1] })] },
    // ── 运行时语义对齐（四轮误报场景：链序号≠完成顺序，taskAvailable 只查 get_requirements） ──
    { name: '【乱序合法】A#1 要本链进度 2，A#2 独立可先完成（应通过）', expect: null,
      tasks: [task(1, 'A#1', { conditions: [cp('A', 2)] }), task(2, 'A#2')] },
    { name: '【自链回看】A#2 前置 A#1 并要进度 1（应通过）', expect: null,
      tasks: [task(1, 'A#1'), task(2, 'A#2', { get_requirements: [1], conditions: [cp('A', 1)] })] },
    { name: '【单向跨链】B#2 要 A 进度 1，A#1 独立（应通过）', expect: null,
      tasks: [task(1, 'A#1'), task(2, 'B#1'), task(3, 'B#2', { get_requirements: [2], conditions: [cp('A', 1)] })] },
    { name: '【taskFinished 正向引用独立任务】（应通过）', expect: null,
      tasks: [task(1, 'A#1', { conditions: [tf(2)] }), task(2, 'B#1')] },
    { name: '两份旧Agent可选源缺失不阻断正式目录', expect: null, legacy: true, tasks: [task(1, 'A#1')] },
    { name: '运行Agent任务不参与正式目录或其重复ID检查', expect: null, legacy: true,
      agentTasks: JSON.stringify({ tasks: [task(1, 'B#1')] }), tasks: [task(1, 'A#1')] },
    { name: '本机Agent任务损坏不污染正式目录构建', expect: null, legacy: true, agentTasks: '{', tasks: [task(1, 'A#1')] },
    { name: '本机Agent文本损坏不污染正式目录构建', expect: null, legacy: true, agentText: '{', tasks: [task(1, 'A#1')] },
    { name: '正式目录不读取Agent运行路径上的目录', expect: null, legacy: true, agentDirectory: true, tasks: [task(1, 'A#1')] },
    { name: '正式条件不能依赖仅在本机存在的Agent任务', expect: 'references missing task id', legacy: true,
      agentTasks: JSON.stringify({ tasks: [task(200001, '委托')] }), tasks: [task(1, 'A#1', { conditions: [tf(200001)] })] },
    { name: '正式文本引用不能由本机Agent文本补齐', expect: 'missing text key', legacy: true,
      agentText: JSON.stringify({ '$LOCAL_ONLY':'private' }), tasks: [task(1, 'A#1', {title:'$LOCAL_ONLY'})] },
    { name: '普通必需源缺失继续失败', expect: 'cannot read', missingRequired: true, tasks: [] },
    { name: '缺失的可选源重复登记仍失败', expect: 'duplicate manifest source', legacy: true, duplicateAgent: true, tasks: [task(1, 'A#1')] },
    // ── 多档副本 challenges 校验 ──
    { name: '【委托多档】合法 challenges + normal_label（应通过）', expect: null,
      tasks: [task(20900, '委托', {
        finish_requirements: ['主关#简单'],
        normal_label: '限能实训', normal_subtitle: '简单 · 低能级配装',
        challenges: [
          { id: 'ew_full', label: '电子战·全装', subtitle: '简单 · 假想对抗', stage: '主关_推演', difficulty: '简单', recommended_level: '40-50', description: '推演' },
          { id: 'ew_king', label: '电子战·拼命之王', difficulty: '地狱' }
        ]
      })] },
    { name: '【委托多档】同时声明 challenge 与 challenges', expect: 'cannot specify both "challenge" and "challenges"',
      tasks: [task(20901, '委托', {
        challenge: { difficulty: '地狱' },
        challenges: [{ id: 'ew_full', difficulty: '简单' }]
      })] },
    { name: '【委托多档】空 challenges 数组', expect: 'challenges must be a non-empty array',
      tasks: [task(20902, '委托', { challenges: [] })] },
    { name: '【委托多档】id 为 normal', expect: 'cannot be "normal"',
      tasks: [task(20903, '委托', { challenges: [{ id: 'normal', difficulty: '简单' }] })] },
    { name: '【委托多档】id 重复', expect: 'duplicate challenge id "ew_full"',
      tasks: [task(20904, '委托', { challenges: [{ id: 'ew_full', difficulty: '简单' }, { id: 'ew_full', difficulty: '地狱' }] })] },
    { name: '【委托多档】id 含非法字符', expect: 'cannot be "normal"',
      tasks: [task(20905, '委托', { challenges: [{ id: 'bad id!', difficulty: '简单' }] })] },
    { name: '【委托多档】非法 difficulty', expect: 'difficulty must be one of',
      tasks: [task(20906, '委托', { challenges: [{ id: 'ew_full', difficulty: '噩梦' }] })] },
    { name: '【委托多档】label 缺失 $KEY 文本', expect: 'missing text key "$NO_SUCH_TIER"',
      tasks: [task(20907, '委托', { challenges: [{ id: 'ew_full', label: '$NO_SUCH_TIER', difficulty: '简单' }] })] },
    { name: '【委托多档】normal_label 缺失 $KEY 文本', expect: 'missing text key "$NO_SUCH_NORM"',
      tasks: [task(20908, '委托', { normal_label: '$NO_SUCH_NORM' })] },
    { name: '【委托多档】id 为保留名 challenge（首档）', expect: 'cannot be "normal" or "challenge"',
      tasks: [task(20909, '委托', { finish_requirements: ['主关#简单'], challenges: [{ id: 'challenge', difficulty: '地狱' }] })] },
    { name: '【委托多档】id 为保留名 challenge（第二档）', expect: 'cannot be "normal" or "challenge"',
      tasks: [task(20910, '委托', {
        finish_requirements: ['主关#简单'],
        challenges: [{ id: 'ew_full', stage: '主关_推演', difficulty: '简单' }, { id: 'challenge', difficulty: '地狱' }]
      })] },
    { name: '【委托多档】挑战档与普通档重合（隐式主关）', expect: 'duplicate challenge target "主关#简单" (already used by normal)',
      tasks: [task(20911, '委托', {
        finish_requirements: ['主关#简单'],
        challenges: [{ id: 'ew_full', difficulty: '简单' }]
      })] },
    { name: '【委托多档】挑战档与普通档重合（显式主关）', expect: 'duplicate challenge target "主关#简单" (already used by normal)',
      tasks: [task(20912, '委托', {
        finish_requirements: ['主关#简单'],
        challenges: [{ id: 'ew_full', stage: '主关', difficulty: '简单' }]
      })] },
    { name: '【委托多档】两挑战档目标重合', expect: 'duplicate challenge target "主关_推演#简单" (already used by challenges[0] ("ew_a"))',
      tasks: [task(20913, '委托', {
        finish_requirements: ['主关#简单'],
        challenges: [
          { id: 'ew_a', stage: '主关_推演', difficulty: '简单' },
          { id: 'ew_b', stage: '主关_推演', difficulty: '简单' }
        ]
      })] }
];

// ── 夹具写盘 + 跑 derive ──
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cf7-cond-matrix-'));
const textDir = path.join(tmpRoot, 'text');
fs.mkdirSync(textDir, { recursive: true });
fs.writeFileSync(path.join(tmpRoot, 'list.xml'), '<root><task>tasks.json</task></root>', 'utf8');
fs.writeFileSync(path.join(textDir, 'list.xml'), '<root><text>texts.json</text></root>', 'utf8');
fs.writeFileSync(path.join(textDir, 'texts.json'), '{}', 'utf8');

function runCase(c) {
    for (const file of [path.join(tmpRoot, 'agent_tasks.json'), path.join(textDir, 'agent_text.json')]) {
        if (!fs.existsSync(file)) continue;
        if (fs.lstatSync(file).isDirectory()) fs.rmdirSync(file); else fs.unlinkSync(file);
    }
    fs.writeFileSync(path.join(tmpRoot, 'list.xml'), '<root><task>tasks.json</task>'
        + (c.legacy ? '<task>agent_tasks.json</task>' : '')
        + (c.duplicateAgent ? '<task>agent_tasks.json</task>' : '') + '</root>', 'utf8');
    fs.writeFileSync(path.join(textDir, 'list.xml'), '<root><text>texts.json</text>'
        + (c.legacy ? '<text>agent_text.json</text>' : '') + '</root>', 'utf8');
    if (c.agentTasks !== undefined) fs.writeFileSync(path.join(tmpRoot, 'agent_tasks.json'), c.agentTasks);
    if (c.agentText !== undefined) fs.writeFileSync(path.join(textDir, 'agent_text.json'), c.agentText);
    if (c.agentDirectory) fs.mkdirSync(path.join(tmpRoot, 'agent_tasks.json'));
    if (c.missingRequired) fs.unlinkSync(path.join(tmpRoot, 'tasks.json'));
    else fs.writeFileSync(path.join(tmpRoot, 'tasks.json'), JSON.stringify({ tasks: c.tasks }, null, 2), 'utf8');
    let res;
    try {
        execFileSync('node', [derive, '--check', '--task-dir', tmpRoot], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: projectRoot });
        res = { code: 0, out: '' };
    } catch (e) {
        res = { code: e.status, out: String(e.stdout || '') + String(e.stderr || '') };
    }
    if (c.expect === null) {
        return res.code === 0 ? null : ('expected pass, got exit=' + res.code + ': ' + res.out.slice(0, 200));
    }
    if (res.code === 0) return 'expected fail containing "' + c.expect + '", but passed';
    if (res.out.indexOf(c.expect) < 0) return 'fail message mismatch, want "' + c.expect + '", got: ' + res.out.slice(0, 200);
    return null;
}

let failed = 0;
for (let i = 0; i < CASES.length; i += 1) {
    const err = runCase(CASES[i]);
    console.log((err === null ? '  PASS ' : '  FAIL ') + CASES[i].name + (err === null ? '' : '\n        ' + err));
    if (err !== null) failed += 1;
}
let isolationCases = 0;
function isolationCase(name, run) {
    isolationCases++;
    try { run(); console.log('  PASS ' + name); }
    catch (error) { failed++; console.log('  FAIL ' + name + '\n        ' + error.message.slice(0, 400)); }
}

isolationCase('发布任务目录字节不受Agent任务、文本覆盖或损坏状态影响', function() {
    for (const file of [path.join(tmpRoot, 'agent_tasks.json'), path.join(textDir, 'agent_text.json')]) {
        if (!fs.existsSync(file)) continue;
        if (fs.lstatSync(file).isDirectory()) fs.rmdirSync(file); else fs.unlinkSync(file);
    }
    fs.writeFileSync(path.join(tmpRoot, 'list.xml'), '<root><task>tasks.json</task><task>agent_tasks.json</task></root>');
    fs.writeFileSync(path.join(textDir, 'list.xml'), '<root><text>texts.json</text><text>agent_text.json</text></root>');
    fs.writeFileSync(path.join(tmpRoot, 'tasks.json'), JSON.stringify({tasks:[task(1,'A#1',{title:'$BASE'})]}));
    fs.writeFileSync(path.join(textDir, 'texts.json'), JSON.stringify({'$BASE':'正式标题'}));
    const output = path.join(tmpRoot, 'published.json');
    const args = [derive, '--task-dir', tmpRoot, '--output', output];
    execFileSync(process.execPath, args, {cwd:projectRoot,stdio:'pipe'});
    const original = fs.readFileSync(output);
    const agentTask = JSON.stringify({tasks:[task(200001,'委托',{title:'PRIVATE_RUNTIME_TASK'})]});
    const agentText = JSON.stringify({'$BASE':'PRIVATE_RUNTIME_OVERRIDE'});
    fs.writeFileSync(path.join(tmpRoot,'agent_tasks.json'), agentTask);
    fs.writeFileSync(path.join(textDir,'agent_text.json'), agentText);
    execFileSync(process.execPath, args, {cwd:projectRoot,stdio:'pipe'});
    if (!original.equals(fs.readFileSync(output))) throw Error('runtime tasks or text changed the published bytes');
    if (fs.readFileSync(path.join(tmpRoot,'agent_tasks.json'),'utf8') !== agentTask
            || fs.readFileSync(path.join(textDir,'agent_text.json'),'utf8') !== agentText) throw Error('runtime input was modified');
    fs.writeFileSync(path.join(tmpRoot,'agent_tasks.json'), '{');
    fs.writeFileSync(path.join(textDir,'agent_text.json'), '{');
    execFileSync(process.execPath, args, {cwd:projectRoot,stdio:'pipe'});
    if (!original.equals(fs.readFileSync(output))) throw Error('malformed runtime data changed the published bytes');
});

isolationCase('成就任务引用闭包不读取或发布本机Agent源', function() {
    const fixture = path.join(tmpRoot, 'achievement-project');
    const files = execFileSync('git', ['ls-files','-z','--cached','--','data/task','data/achievement','data/items'],
        {cwd:projectRoot,maxBuffer:8*1024*1024}).toString('utf8').split('\0').filter(file => /\.(json|xml)$/.test(file)
            && !['agent_tasks.json','agent_text.json'].includes(path.basename(file)));
    files.push('tools/derive-achievement-catalog.js','tools/lib/item-icons.js','tools/lib/objective-types.js',
        'tools/lib/optional-agent-source.js','scripts/类定义/org/flashNight/arki/achievement/AchievementMetrics.as');
    files.forEach(function(file) {
        const destination = path.join(fixture,file);
        fs.mkdirSync(path.dirname(destination),{recursive:true});
        fs.copyFileSync(path.join(projectRoot,file),destination);
    });
    const output = path.join(fixture,'published.json');
    const args = [path.join(fixture,'tools/derive-achievement-catalog.js'),'--output',output];
    execFileSync(process.execPath,args,{cwd:fixture,stdio:'pipe'});
    const original = fs.readFileSync(output);
    fs.writeFileSync(path.join(fixture,'data/task/agent_tasks.json'),'{');
    fs.writeFileSync(path.join(fixture,'data/task/text/agent_text.json'),'{');
    execFileSync(process.execPath,args,{cwd:fixture,stdio:'pipe'});
    if (!original.equals(fs.readFileSync(output))) throw Error('runtime data changed the achievement publication');
});

const cleanupRoot = path.resolve(tmpRoot), tempBoundary = path.resolve(os.tmpdir()) + path.sep;
if (!cleanupRoot.startsWith(tempBoundary) || !path.basename(cleanupRoot).startsWith('cf7-cond-matrix-'))
    throw Error('Refusing to remove a fixture outside the owned temporary directory');
fs.rmSync(cleanupRoot, { recursive: true, force: true });
const total = CASES.length + isolationCases;
console.log('[test-derive-task-conditions] ' + (total - failed) + '/' + total + ' passed'
    + (failed > 0 ? ' (failed=' + failed + ')' : ''));
process.exit(failed > 0 ? 1 : 0);
