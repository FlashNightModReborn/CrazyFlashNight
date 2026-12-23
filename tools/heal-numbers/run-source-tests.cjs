'use strict';
// Execute the existing AS2 suites and production bodies through the shared
// source runtime. MovieClip allocation/property adapters are not an AVM1 proof.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createRuntime } = require('../cfn-396/as2-source-runtime');
const runtime = createRuntime();
vm.runInContext(`
  var __clock = 0;
  function getTimer() { return ++__clock; }
  function length(value) { return String(value).length; }
  function MovieClip(name, parent, depth) {
    this._name = name; this._parent = parent; this.__depth = depth || 0;
  }
  MovieClip.prototype.getNextHighestDepth = function() { return ++this.__depth; };
  MovieClip.prototype.createEmptyMovieClip = function(name, depth) {
    return this[name] = new MovieClip(name, this, depth);
  };
  MovieClip.prototype.removeMovieClip = function() { delete this._parent[this._name]; };
  _root.createEmptyMovieClip = MovieClip.prototype.createEmptyMovieClip;
  _root.getNextHighestDepth = MovieClip.prototype.getNextHighestDepth;
  _root.__depth = 0;
  _root.服务器 = {};
`, runtime.context);
const unit = 'scripts/类定义/org/flashNight/arki/unit/';
const component = 'scripts/类定义/org/flashNight/arki/component/';
for (const file of [
  unit + 'Action/Regeneration/ResourceNumber.as',
  'scripts/类定义/org/flashNight/arki/render/FrameBroadcaster.as',
  unit + 'UnitBattleRecord.as',
  component + 'Effect/HitNumberBatchProcessor.as',
  unit + 'Action/Regeneration/HealApplier.as',
  component + 'Damage/BaseDamageHandle.as',
  component + 'Damage/DamageResult.as',
  component + 'Damage/LifeStealDamageHandle.as',
  unit + 'UnitAI/Custom/PhoenixPhaseController.as',
  unit + 'Action/Regeneration/HealApplierTest.as',
  unit + 'Action/Regeneration/HealNumberContractTest.as',
]) runtime.load(file);

for (const name of ['HealApplierTest', 'HealNumberContractTest']) {
  const begin = runtime.logs.length;
  runtime.context[name].runAllTests();
  const logs = runtime.logs.slice(begin);
  const failures = logs.filter(line => line.includes('[FAIL]'));
  const passed = logs.filter(line => line.includes('[PASS]')).length;
  assert.ok(passed > 0, name + ' did not exercise its existing assertions');
  assert.deepEqual(failures, [], name + ' reported failures');
  console.log(JSON.stringify({ suite: name, passed, failed: failures.length }));
}
console.log(JSON.stringify({ evidence: 'production AS2 source bodies and existing assertions',
  scope: 'Node adapters; native MovieClip lifetime, frame timing and AVM1 semantics remain unverified',
  sources: runtime.sources }));
