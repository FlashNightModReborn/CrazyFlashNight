'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// An interop regression for the actual AS2 method bodies with type annotations erased.
// The native NPC fixture verifies that the Flash compiler/runtime and routing agree.
const source = fs.readFileSync(path.join(__dirname, '../scripts/类定义/LiteJSON.as'), 'utf8');
const runtime = vm.createContext({Array, String, Number, Math, isFinite});
for (const name of ['stringifySafe','stringifySafePreview','writeSafe','escapeJsonString','escapeControlCode','escapeSafeRuns']) {
    const start = source.indexOf('function ' + name + '(');
    if (start < 0) continue; // Only the selected fast path needs its additional escape helper.
    const end = source.indexOf('\n    }', start);
    assert(end > start, name);
    vm.runInContext(source.slice(start,end + 6).replace(/:\s*(String|Number|Object|Boolean)(?=\s*[,){;=])/g,''),runtime);
}
let count = 0;
function equivalent(value) {
    const ordinary = runtime.stringifySafe(value), fast = runtime.stringifySafePreview(value);
    assert.equal(fast, ordinary);
    JSON.parse(fast);
    count++;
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
    const old = runtime.stringifySafePreview(value);
    inner[key] = '后续值';
    assert.notEqual(runtime.stringifySafePreview(value),old);
    equivalent(value);
}
assert.equal(runtime.stringifySafePreview('\0\t"\\\u001f'), '"\\u0000\\t\\"\\\\\\u001f"');
assert.equal(runtime.stringifySafePreview('\ud800'), '"\ud800"');
const prefixed = Object.create(null);
for (const key of ['__proto__', '$x', '=x', 'x']) prefixed[key] = [key,key,'x','=x','$x',0,false,null];
equivalent(prefixed);
function changingProperty() {
    let reads=0;
    return Object.defineProperty({other:'value'}, 'changing', {
        enumerable:true, get() { return ++reads===1 ? 'first' : 123; }
    });
}
assert.equal(runtime.stringifySafePreview(changingProperty()),runtime.stringifySafe(changingProperty()));
console.log(count + ' type-erased AS2 safe JSON equivalence checks passed');
