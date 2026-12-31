'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// An interop regression for the actual AS2 method bodies with type annotations erased.
// The native NPC fixture verifies that the Flash compiler/runtime and routing agree.
const source = fs.readFileSync(path.join(__dirname, '../scripts/类定义/LiteJSON.as'), 'utf8');
const numbers = fs.readFileSync(path.join(__dirname, '../scripts/类定义/org/flashNight/gesh/number/NumberUtil.as'), 'utf8');
const runtime = vm.createContext({Array, String, Number, Math, isFinite, MAX_SAFE_NON_NEGATIVE_INTEGER:Number.MAX_SAFE_INTEGER});
runtime.NumberUtil = runtime;
function load(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, name);
    const end = source.indexOf('\n    }', start);
    assert(end > start, name);
    vm.runInContext(source.slice(start,end + 6).replace(/:\s*(String|Number|Object|Boolean)(?=\s*[,){;=])/g,''),runtime);
}
for (const name of ['jsonNumber','isSafeInteger']) load(numbers, name);
for (const name of ['stringifySafe','stringifySafeCached','writeSafe','escapeJsonString','escapeControlCode','escapeSafeRuns']) load(source, name);
let count = 0;
function equivalent(value) {
    const ordinary = runtime.stringifySafe(value), fast = runtime.stringifySafeCached(value);
    assert.equal(fast, ordinary);
    JSON.parse(fast);
    count++;
}
for (const n of [1e15 - 1, 1e15, 1e15 + 1, 2 ** 52 + 1, 9007199199999999, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]) {
    const sample = [{value:n}, -n];
    equivalent(sample);
    assert.equal(runtime.stringifySafeCached(sample), JSON.stringify(sample));
}
for (let code = 0; code < 160; code++) {
    const key = '$关键字段' + String.fromCharCode(code) + '"\\';
    const chars = '中' + String.fromCharCode(code) + '文\t\r\n😀\ud800';
    const inner = Object.create(null);
    inner[key] = chars;
    inner.__proto__ = '__proto__';
    const value = {list:[inner, inner, null, true, false, NaN, Infinity]};
    value[key] = [chars, , undefined];
    value.ignored = function () {};
    equivalent(value);
    const old = runtime.stringifySafeCached(value);
    inner[key] = '后续值';
    assert.notEqual(runtime.stringifySafeCached(value),old);
    equivalent(value);
}
assert.equal(runtime.stringifySafeCached('\0\t"\\\u001f'), '"\\u0000\\t\\"\\\\\\u001f"');
assert.equal(runtime.stringifySafeCached('\ud800'), '"\ud800"');
const prefixed = Object.create(null);
for (const key of ['__proto__', '$x', '=x', 'x']) prefixed[key] = [key,key,'x','=x','$x',0,false,null];
equivalent(prefixed);
const child = Object.assign(Object.create({inherited:44}),{own:7});
assert.equal(runtime.stringifySafeCached(child),'{"own":7}');
function changingProperty() {
    let reads=0;
    return Object.defineProperty({other:'value'}, 'changing', {
        enumerable:true, get() { return ++reads===1 ? 'first' : 123; }
    });
}
assert.equal(runtime.stringifySafeCached(changingProperty()),runtime.stringifySafe(changingProperty()));
console.log(count + ' type-erased AS2 safe JSON equivalence checks passed');
