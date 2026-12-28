'use strict';
// Source-only port. Install the shipped table into the same VM as the gun
// consumers. No decoded fixtures, generated AS2 pages or Flash I/O here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createRuntime, ROOT} = require('../cfn-396/as2-source-runtime');
const shoot = 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
const file = path.join(ROOT, 'data/weapon-animations/gun-performance.txt');

function loadClass(rt, name) {
    const source = shoot + name + '.as';
    const bytes = fs.readFileSync(path.join(ROOT, source));
    assert.equal(bytes.subarray(0,3).toString('hex'), 'efbbbf', name + ' missing BOM');
    assert.notEqual(bytes.subarray(3,6).toString('hex'), 'efbbbf', name + ' double BOM');
    return rt.load(source);
}

function loadStore(rt) {
    // #396 initializes typed fields only. JSON.parse(input) resets every
    // untyped field it uses except maxDepth, which comes from the declaration.
    // Keep the VM's static JSON.parse/stringify for rt.plain and test tooling.
    const native = vm.runInContext('JSON', rt.context);
    const source = 'scripts/类定义/JSON.as';
    const parser = rt.load(source);
    const declaration = fs.readFileSync(path.join(ROOT, source), 'utf8');
    parser.prototype.maxDepth = Number(/public\s+var\s+maxDepth\s*=\s*(\d+)\s*;/.exec(declaration)[1]);
    parser.parse = native.parse;
    parser.stringify = native.stringify;
    return loadClass(rt, 'GunVisualData');
}

function loadVisuals(rt = createRuntime(), source = file) {
    const store = loadStore(rt);
    for (const name of ['GunSeries','GunAtlasPilot','GunModSockets','GunCasePolicy']) loadClass(rt, name);
    assert.equal(store.install(fs.readFileSync(source, 'utf8')), true, source);
    assert.equal(store.ready(), true);
    return rt.context;
}

module.exports = {loadStore, loadVisuals, file};
