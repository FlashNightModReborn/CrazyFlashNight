#!/usr/bin/env node
'use strict';
// Replays the actual test modules against in-memory source edits. No production
// XML, bundle, binary or save is written. Only a JSON report under tmp/issue552
// is saved. Requires Node 22 and npm ci --prefix launcher/scripts --ignore-scripts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i += 2) {
    assert.ok(['--repo-root', '--baseline-ref'].includes(args[i]) && args[i + 1],
        'usage: node docs/issue-552/repro-tooltip.cjs [--repo-root path] [--baseline-ref full-SHA]');
    options[args[i]] = args[i + 1];
}
const repo = path.resolve(options['--repo-root'] || path.join(__dirname, '../..'));
const baselineRef = options['--baseline-ref'] || '2065e89fcb9cc604909cf5cbd7c1443b0edd8b40';
assert.match(baselineRef, /^[0-9a-f]{40}$/);
const producer = require(path.join(repo, 'tools/tooltip-catalog.cjs'));
const inputs = require(path.join(repo, 'launcher/tooltip-engine/tests/source-inputs.cjs'));
const suites = ['tools/test-tooltip-catalog.cjs', 'launcher/tooltip-engine/tests/source-regressions.test.cjs',
    'launcher/tooltip-engine/tests/engine.test.cjs'];
const compiler = producer.loadCompiler();
const sources = inputs.readSources(compiler);
function editNamed(sources, tag, name, edit) {
    const output = { ...sources };
    let found = 0;
    for (const [file, text] of Object.entries(sources)) {
        if (!file.endsWith('.xml') || file.endsWith('/list.xml')) continue;
        output[file] = text.replace(new RegExp('<' + tag + '(?:\\s[^>]*)?>[\\s\\S]*?</' + tag + '>', 'g'), block => {
            if (!block.includes('<name>' + name + '</name>')) return block;
            found++;
            return edit(block, found);
        });
    }
    assert.ok(found, 'fixture source missing: ' + tag + ' / ' + name);
    return output;
}
function replace(text, from, to) {
    assert.ok(text.includes(from), 'fixture no longer matches: ' + from);
    return text.replace(from, to);
}
function addItem(sources, body) {
    const output = { ...sources };
    const file = 'data/items/ci-authoring-example.xml';
    output['data/items/list.xml'] = sources['data/items/list.xml'].replace(/(<\/[^>]+>\s*)$/, '<items>ci-authoring-example.xml</items>$1');
    output[file] = '<items>' + body + '</items>';
    return output;
}
function runSuite(file, source, authored, mutateCompiled, mutateEngine) {
    const errors = [], absolute = path.join(repo, file), localRequire = createRequire(absolute);
    let passed = 0;
    const test = (name, callback) => {
        try {
            const result = callback();
            assert.ok(!result?.then, 'replay only supports the existing synchronous suite');
            passed++;
        } catch (error) { errors.push({ test: name, message: error.message }); }
    };
    test.test = test;
    const wrapped = { ...compiler, compile(...args) {
        const result = compiler.compile(...args);
        if (mutateCompiled) mutateCompiled(result);
        return result;
    } };
    const readFileSync = (file, ...args) => {
        const relative = path.relative(repo, path.resolve(String(file))).split(path.sep).join('/');
        return Object.hasOwn(authored, relative) ? authored[relative] : fs.readFileSync(file, ...args);
    };
    const requireReplay = name => {
        if (name === 'node:test') return test;
        if (name === 'node:fs') return { ...fs, readFileSync };
        if (name.endsWith('tooltip-catalog.cjs')) return { ...producer, loadCompiler: () => wrapped };
        if (name.endsWith('source-inputs.cjs')) return { ...inputs, readSources: () => authored };
        if (name === '../fixtures.cjs') return { ...localRequire(name), catalogText: () => JSON.stringify({
            version: 1, contentVersion: 'test:in-memory-authored', ...wrapped.compile(authored).payload
        }) };
        if (name === './helpers.cjs' && mutateEngine) {
            const helpers = localRequire(name);
            return { ...helpers, load() { const engine = helpers.load(); mutateEngine(engine); return engine; } };
        }
        return localRequire(name);
    };
    try {
        const module = { exports: {} };
        vm.runInThisContext('(function(require,module,exports,__filename,__dirname){\n' + source + '\n})',
            { filename: absolute })(requireReplay, module, module.exports, absolute, path.dirname(absolute));
    } catch (error) { errors.push({ test: 'module initialization', message: error.message }); }
    return { passed, errors };
}
function run(suiteSources, authored, mutateCompiled, mutateEngine) {
    const results = suites.map(file => ({ file, ...runSuite(file, suiteSources[file], authored, mutateCompiled, mutateEngine) }));
    return { passed: results.reduce((n, r) => n + r.passed, 0), failures: results.flatMap(r => r.errors.map(e => ({ file: r.file, ...e }))) };
}
function main() {
    const candidate = Object.fromEntries(suites.map(file => [file, fs.readFileSync(path.join(repo, file), 'utf8')]));
    const baseline = Object.fromEntries(suites.map(file => [file, execFileSync('git', ['show', baselineRef + ':' + file],
        { cwd: repo, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })]));
    const report = { baselineRef, baseline: run(baseline, sources), candidate: run(candidate, sources), cases: [] };
    assert.equal(report.candidate.failures.length, 0, JSON.stringify(report.candidate.failures));
    if (baseline) assert.equal(report.baseline.failures.length, 0, JSON.stringify(report.baseline.failures));
    const legal = [
        ['delayFrames 54 -> 55', () => editNamed(sources, 'mod', '灰蛊蚀刻霰弹', text => replace(text, '<delayFrames>54</delayFrames>', '<delayFrames>55</delayFrames>'))],
        ['bullet display name and inherited chains', () => editNamed(sources, 'bullet', '次级穿刺子弹', text => replace(text, '<displayname>常规穿甲弹</displayname>', '<displayname>作者新版穿甲弹</displayname>'))],
        ['additional authored emission', () => addItem(sources, '<item><name>CI新增发光帽</name><type>防具</type><use>头部装备</use><data><level>1</level></data><lifecycle><attr_环境光><init><initRoutines>装备自发光初始化</initRoutines><initParam><group>body</group><energy>1</energy></initParam></init></attr_环境光></lifecycle></item>')],
        ['remove historical duplicate', () => editNamed(sources, 'item', 'TheGirl头-NPC', (text, count) => count > 1 ? '' : text)],
        ['remove historical conflicting shadow', () => editNamed(sources, 'item', '小F头部', (text, count) => count > 1 ? '' : text)],
        ['authored tag list', () => editNamed(sources, 'mod', '战术导轨', text => text.replace(/<provideTags>([^<]*)<\/provideTags>/, '<provideTags>$1,作者新增挂点</provideTags>'))],
        ['authored description', () => editNamed(sources, 'mod', '独头弹', text => text.replace(/<description>[\s\S]*?<\/description>/, '<description>作者重写的独头弹说明。</description>'))],
        ['authored crit tuning', () => editNamed(sources, 'mod', '小型液晶屏', text => replace(text, '<criticalhit>20</criticalhit>', '<criticalhit>21</criticalhit>'))]
    ];
    for (const [name, change] of legal) {
        const authored = change(), result = { kind: 'legal', name, baseline: baseline ? run(baseline, authored) : null, candidate: run(candidate, authored) };
        assert.equal(result.candidate.failures.length, 0, name + ': ' + JSON.stringify(result.candidate.failures));
        if (baseline) assert.ok(result.baseline.failures.length, name + ': baseline must reproduce its false alarm');
        report.cases.push(result);
        process.stderr.write('PASS legal edit: ' + name + '\n');
    }
    const negative = [
        ['new conflicting item', addItem(sources, '<item><name>CI同名冲突</name><data><power>1</power></data></item><item><name>CI同名冲突</name><data><power>2</power></data></item>'), null, null, /new conflicting item: CI同名冲突/],
        ['new shadow cannot reuse a legacy name allowance', addItem(editNamed(sources, 'item', '小F头部', (text, count) => count > 1 ? '' : text), '<item><name>小F头部</name><data><level>99</level></data></item>'), null, null, /new conflicting item: 小F头部/],
        ['suppressed duplicate diagnostic', addItem(sources, '<item><name>CI同名冲突</name><data><power>1</power></data></item><item><name>CI同名冲突</name><data><power>2</power></data></item>'), result => { result.duplicateItems = []; }, null, /current duplicate source identities/],
        ['missing projected field', sources, result => { for (const mod of Object.values(result.payload.mods)) if (mod.stats?.override?.hitBehavior) delete mod.stats.override.hitBehavior.delayFrames; }, null, /delayFrames|grayGooEtch/],
        ['lost inherited bullet display', sources, result => { for (const key of Object.keys(result.payload.bulletDisplayNames)) if (key.startsWith('chain-B-') || key.startsWith('纵向机枪联弹-')) delete result.payload.bulletDisplayNames[key]; }, null, /bullet display|Authored label/],
        ['explicit bullet override ignored', sources, result => { if (result.payload.bulletDisplayNames['chain-A-pierce']) result.payload.bulletDisplayNames['chain-A-pierce'] = 'Authored label'; }, null, /Explicit override/],
        ['missing lighting projection', sources, null, engine => { engine.EquipmentLightingInfoBuilder.build = () => []; }, /emission missing|照明|torch/],
        ['shared catalog pollution', sources, null, engine => { const build = engine.buildTooltip; engine.buildTooltip = (input, catalog) => { if (catalog?.items?.gun) catalog.items.gun.price++; return build(input, catalog); }; }, /read only property 'price'/]
    ];
    for (const [name, authored, mutateCompiled, mutateEngine, expected] of negative) {
        const result = { kind: 'invalid', name, candidate: run(candidate, authored, mutateCompiled, mutateEngine) };
        assert.ok(result.candidate.failures.some(f => expected.test(f.message)), name + ': intended defect was not detected: ' + JSON.stringify(result.candidate));
        report.cases.push(result);
        process.stderr.write('PASS rejected defect: ' + name + '\n');
    }
    const output = path.join(repo, 'tmp/issue552/tooltip-boundaries.json');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log('PASS: ' + report.cases.length + ' authoring/defect cases; report: ' + output);
}
if (require.main === module) main();
