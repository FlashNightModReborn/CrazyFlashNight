'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { schema, validate, CONFIG } = require('./check.cjs');
const { loadProductionClass, cf6Fixture, clip } = require('./oracle.cjs');
const root = path.resolve(__dirname, '../../..');
const config = JSON.parse(fs.readFileSync(path.join(root, CONFIG), 'utf8'));
const clone = x => JSON.parse(JSON.stringify(x));
const c = config.consumers.find(x => x.scope === 'cf6-layer');
test('AVM1 catalogue uses the escape-aware reader for declaration evidence', () => {
  const env = loadProductionClass(root);
  env.api.setEnabled(true);
  assert.equal(env.requests[0].codec, 'JSON');
  assert.ok(config.consumers.some(x => x.declarationEvidence?.statement.includes('"Foreground"')));
});
test('book probe requires the bound active CF6 run and expires on replacement or disconnect', () => {
  for (const mutate of [
    env => { env.root._agentHarnessActive = false; },
    env => { env.root._saveExt.bookRun.originSlot = 'cf7_agent_other'; },
    env => { env.root._saveExt.bookRun.slot = 'bookrun_other'; },
    env => { env.root._saveExt.bookRun.outcome = 'victory'; },
    env => { env.root._saveExt.bookRun.bookId = 'unrelated'; },
    env => { env.root._saveExt.bookRun.routeId = 'other'; },
    env => { env.root._saveExt.bookRun = { ...env.root._saveExt.bookRun }; },
    env => { env.root.savePath = 'normal'; }
  ]) {
    const env = loadProductionClass(root), f = cf6Fixture(env, c), origin = env.root.savePath;
    env.root.savePath = 'bookrun_0123456789abcdef01234567';
    env.root._saveExt = { bookRun: { slot: env.root.savePath, originSlot: origin, outcome: 'active',
      bookId: 'cf6-sting', routeId: c.route } };
    env.api.setEnabled(true);
    assert.equal(env.requests.length, 0);
    assert.equal(env.api.setForProbe(true, origin), false);
    env.root._agentHarnessActive = true;
    assert.equal(env.api.setForProbe(true, 'cf7_agent_other'), false);
    assert.equal(env.api.setForProbe(true, origin), true);
    env.requests[0].ok(clone(config));
    assert.equal(env.api.status().active, 1);
    mutate(env); env.api.update();
    assert.equal(env.api.status().active, 0);
    assert.equal(f.art.cacheAsBitmap, false);
    assert.equal(env.root.cheatFlags.retainedForegroundCache, false);
  }
});
function enabled() {
  const env = loadProductionClass(root), fixture = cf6Fixture(env, c);
  env.api.setEnabled(true); env.requests[0].ok(clone(config));
  return { ...env, fixture };
}
test('actual frozen source, CF6 routes and resource closures satisfy admission', () => {
  assert.equal(validate(root, config).consumers, config.consumers.length);
  assert.equal(config.defaultEnabled, false);
});
test('offline and production schema reject unknown fields, duplicates and unsafe semantics', () => {
  const mutations = [
    x => { x.defaultEnabled = true; }, x => { x.mode = 'native-overlay'; },
    x => { x.assets[0].vectorOnly = false; }, x => { x.assets[0].frames = 2; },
    x => { x.assets[0].semantics = 'WorldY'; }, x => { x.consumers.push(clone(x.consumers[0])); },
    x => { x.consumers[0].unexpected = true; }, x => { x.consumers[0].matrix[0] = null; },
    x => { x.consumers[0].matrix[1] = 1; }, x => { x.consumers[0].route = 'neighbor'; },
    x => { x.consumers[0].asset = 'absent'; }, x => { x.consumers[0] = null; }
  ];
  for (const mutate of mutations) {
    const data = clone(config); mutate(data);
    assert.throws(() => schema(data));
    assert.equal(loadProductionClass(root).api.validDefinition(data), false);
  }
});
test('default off performs no loading or cache writes; real-save slots cannot enable it', () => {
  const env = loadProductionClass(root), f = cf6Fixture(env, c);
  env.api.update(); env.api.offerCf6(f.session, f.row, f.art);
  assert.equal(env.requests.length, 0); assert.equal(f.art.cacheAsBitmap, false);
  env.root.savePath = 'crazyflasher7_saves'; env.api.setEnabled(true);
  assert.equal(env.requests.length, 0); assert.equal(env.api.status().enabled, false);
});
test('configuration loading does not fabricate readiness, hide art or decrement pending', () => {
  const env = loadProductionClass(root), f = cf6Fixture(env, c); f.session.pending = 7;
  env.api.setEnabled(true); env.api.offerCf6(f.session, f.row, f.art);
  assert.equal(f.art.cacheAsBitmap, false); assert.equal(f.art._visible, true); assert.equal(f.session.pending, 7);
  assert.equal(env.requests[0].file, CONFIG); env.requests[0].ok(clone(config));
  assert.equal(f.art.cacheAsBitmap, true); assert.equal(f.session.pending, 7);
  assert.equal(f.art._parent, f.holder); assert.equal(f.art.getDepth(), 1); assert.equal(f.art._alpha, 100);
});
test('first-frame not loaded and frame mismatch preserve the vector drawing', () => {
  for (const field of ['_framesloaded', '_currentframe', '_totalframes']) {
    const env = loadProductionClass(root), f = cf6Fixture(env, c); f.art[field] = field === '_framesloaded' ? 0 : 2;
    env.api.setEnabled(true); env.requests[0].ok(clone(config));
    assert.equal(f.art.cacheAsBitmap, false); assert.equal(f.art._visible, true);
  }
});
test('all six CF6 consumers use the same unchanged production selection', () => {
  for (const consumer of config.consumers.filter(x => x.scope === 'cf6-layer')) {
    const env = loadProductionClass(root), f = cf6Fixture(env, consumer);
    env.api.setEnabled(true); env.requests[0].ok(clone(config));
    assert.equal(f.art.cacheAsBitmap, true, consumer.id);
    env.api.setEnabled(false); assert.equal(f.art.cacheAsBitmap, false);
  }
});
test('foreign route, map, URL, role, parent, scale and special semantics are rejected', () => {
  const mutate = [
    f => { f.session.mapId = 'A10'; }, f => { f.session.runIdentity.routeId = 'unknown'; },
    f => { f.row.spec.url += '?wrong'; }, f => { f.row.spec.role = 'elevator-scroll'; },
    f => { f.holder._parent = {}; }, f => { f.art._xscale = 50; },
    f => { f.row.spec.clip = [0, 0, 10, 10]; }, f => { f.row.spec.sortY = 2; },
    f => { f.row.ready = false; }, f => { f.art._url = 'file:///foreign.swf'; },
    f => { f.row.loads[0].ready = false; }, f => { f.row.remaining = 1; }, f => { f.art.onEnterFrame = () => {}; },
    f => { f.art.filters = [{}]; }, f => { f.art._width = 5000; },
    f => { f.art.blendMode = 'multiply'; }, f => { f.art._height = NaN; }
  ];
  for (const change of mutate) {
    const env = loadProductionClass(root), f = cf6Fixture(env, c); change(f);
    env.api.setEnabled(true); env.requests[0].ok(clone(config));
    assert.equal(f.art.cacheAsBitmap, false); assert.equal(f.art._visible, true);
  }
});
test('pause does not advance or transfer the single-frame cache; disable restores on next existing update', () => {
  const env = enabled(), f = env.fixture; env.root.paused = true;
  for (let i = 0; i < 30; i++) env.api.update();
  assert.equal(f.art.cacheAsBitmap, true); assert.equal(f.art._currentframe, 1);
  env.root.cheatFlags.retainedForegroundCache = false;
  assert.equal(f.art.cacheAsBitmap, true);
  env.api.update(); assert.equal(f.art.cacheAsBitmap, false); assert.equal(env.api.status().active, 0);
});
test('configuration failure retains original and requires explicit retry; old callbacks cannot enable new request', () => {
  const env = loadProductionClass(root), f = cf6Fixture(env, c);
  env.api.setEnabled(true); const old = env.requests[0]; old.fail('missing');
  for (let i = 0; i < 10; i++) env.api.update();
  assert.equal(env.requests.length, 1); assert.equal(f.art.cacheAsBitmap, false);
  env.api.setEnabled(false); env.api.setEnabled(true); old.ok(clone(config));
  assert.equal(f.art.cacheAsBitmap, false); env.requests[1].ok(clone(config));
  assert.equal(f.art.cacheAsBitmap, true);
});
test('late catalogue callback after disabling leaves the existing display untouched', () => {
  const env = loadProductionClass(root), f = cf6Fixture(env, c);
  env.api.setEnabled(true); const old = env.requests[0]; env.api.setEnabled(false); old.ok(clone(config));
  assert.equal(f.art.cacheAsBitmap, false); assert.equal(env.api.status().ready, false);
});
test('duplicate ready is idempotent and previous true cache remains foreign-owned', () => {
  const env = enabled(), f = env.fixture;
  env.api.offerCf6(f.session, f.row, f.art); env.api.offerCf6(f.session, f.row, f.art);
  assert.equal(env.api.status().active, 1);
  env.api.setEnabled(false); f.art.cacheAsBitmap = true; env.api.setEnabled(true);
  assert.equal(env.api.status().active, 0); env.api.setEnabled(false); assert.equal(f.art.cacheAsBitmap, true);
});
test('teardown restores only its session and world token; it never touches a replacement marker', () => {
  const env = enabled(), f = env.fixture;
  env.api.endCf6({}); assert.equal(f.art.cacheAsBitmap, true);
  env.api.endCf6(f.session); assert.equal(f.art.cacheAsBitmap, false);
  f.session = { ...f.session, __retainedForegroundCacheRetired: undefined }; f.world.__cf6Mechanism = f.session;
  env.api.offerCf6(f.session, f.row, f.art); f.art.__staticForegroundCacheLease = { foreign: true };
  env.api.endWorld(f.world.__stageReturnWorldIdentity); assert.equal(f.art.cacheAsBitmap, true);
});
test('simulated AVM1 same-path alias with a new world identity cannot be restored by an old lease', () => {
  const env = enabled(), f = env.fixture, oldOwner = f.world.__stageReturnWorldIdentity;
  f.world.__stageReturnWorldIdentity = {}; f.art.__staticForegroundCacheLease = undefined; f.art.cacheAsBitmap = true;
  env.api.endWorld(oldOwner); env.api.update();
  assert.equal(f.art.cacheAsBitmap, true); assert.equal(env.api.status().active, 0);
});
test('reparent, matrix or policy drift releases the candidate while preserving display ownership', () => {
  for (const change of [f => { f.art._parent = {}; }, f => { f.art._x = 4; }, f => { f.session.failed = true; },
    f => { f.row.ready = false; }, f => { f.row.spec.url += '?drift'; }, f => { f.row.spec.depth++; },
    f => { f.session.mapId = 'A10'; }, f => { f.session.runIdentity.routeId = 'neighbor'; },
    f => { f.row.spec.clip = [1, 2, 3, 4]; }, f => { f.row.spec.futureDynamic = true; },
    f => { f.session.assetScale += 0.001; }, f => { f.row.spec.x += 0.01; },
    f => { f.holder._rotation = 1; }, f => { f.art._url += '?foreign'; },
    f => { f.row.loads[0].ready = false; }, f => { f.art._width = 5000; }, f => { f.art._height = NaN; }]) {
    const env = enabled(), f = env.fixture; change(f); env.api.update();
    assert.equal(f.art.cacheAsBitmap, false); assert.equal(f.art._visible, true); assert.equal(env.api.status().active, 0);
  }
});
test('foreign cache value false is not overwritten during release', () => {
  const env = enabled(), f = env.fixture; f.art.cacheAsBitmap = false; env.api.setEnabled(false);
  assert.equal(f.art.cacheAsBitmap, false); assert.equal(f.art.__staticForegroundCacheLease, undefined);
});
test('source cannot hide/unload/reparent old art or create another frame clock', () => {
  const source = loadProductionClass(root).source;
  for (const forbidden of [/\._visible\s*=/, /\._alpha\s*=/, /\.swapDepths\(/, /\.removeMovieClip\(/, /\.unloadMovie\(/, /createEmptyMovieClip\(/, /setInterval\(/, /setTimeout\(/]) assert.doesNotMatch(source, forbidden);
});
test('offline input drift, missing source and incomplete numeric consumer values fail closed', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cfn545-cache-'));
  try {
    const single = clone(config); single.assets = [single.assets.find(x => x.id === c.asset)]; single.consumers = [clone(c)];
    const source = single.assets[0].source, route = `data/stages/books/${c.route === 'historical' ? 'cf6-sting' : 'cf6-type61'}.runtime.json`;
    for (const f of [source, c.url, route]) { const target = path.join(tmp, f); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(path.join(root, f), target); }
    const file = path.join(tmp, route), baseline = fs.readFileSync(file, 'utf8');
    for (const bad of [undefined, 'bad', null]) {
      const data = JSON.parse(baseline); const map = data.maps.find(x => x.id === c.map); map.mechanism.layers.find(x => x.id === c.layerId).x = bad;
      fs.writeFileSync(file, JSON.stringify(data)); assert.throws(() => validate(tmp, single), /MATRIX_DRIFT/);
    }
    fs.writeFileSync(file, baseline); fs.appendFileSync(path.join(tmp, source), '\n<!-- drift -->');
    assert.throws(() => validate(tmp, single), /SOURCE_DRIFT/); fs.unlinkSync(path.join(tmp, source));
    assert.throws(() => validate(tmp, single), /SOURCE_MISSING/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
test('actual authored consumers require the finalized owner and actual Foreground declaration', {
  skip: !config.consumers.some(x => x.scope === 'authored') && 'authored consumers are absent from this resource batch'
}, () => {
  const authored = config.consumers.filter(x => x.scope === 'authored');
  assert.equal(authored.length, 4, 'second batch must cover all four actual fixed military consumers');
  for (const consumer of authored) {
    const env = loadProductionClass(root), world = { __stageReturnWorldIdentity: {}, 场景名: consumer.scene };
    env.root.gameworld = world;
    const art = world[consumer.instance] = clip(consumer.instance, world, 890001);
    [art._xscale, art._yscale, art._x, art._y] = [consumer.matrix[0] * 100, consumer.matrix[3] * 100, consumer.matrix[4], consumer.matrix[5]];
    art.__dmOwner = { policy: 'Foreground', intent: { ready: true } }; art.__worldDepthDeclaration = { policy: 'Foreground' };
    env.api.setEnabled(true); env.requests[0].ok(clone(config)); assert.equal(art.cacheAsBitmap, true);
    art.__worldDepthDeclaration.policy = 'WorldY'; env.api.update(); assert.equal(art.cacheAsBitmap, false);
    env.api.offerAuthored(world, world.__stageReturnWorldIdentity, art, art.__dmOwner, 'Foreground'); assert.equal(art.cacheAsBitmap, false);
  }
});
test('actual neighboring WorldY sandbags cannot enter through authored selection', () => {
  for (const name of ['门左沙袋1', '门右沙袋1']) {
    const env = loadProductionClass(root), world = { __stageReturnWorldIdentity: {}, 场景名: '地图-军阀基地' };
    env.root.gameworld = world;
    const art = world[name] = clip(name, world, 50000);
    art.__dmOwner = { policy: 'WorldY', intent: { ready: true } };
    art.__worldDepthDeclaration = { policy: 'WorldY' };
    env.api.setEnabled(true); env.requests[0].ok(clone(config));
    env.api.offerAuthored(world, world.__stageReturnWorldIdentity, art, art.__dmOwner, 'WorldY');
    assert.equal(art.cacheAsBitmap, false); assert.equal(env.api.status().active, 0);
    // Even a mislabeled call cannot turn a missing exact consumer into a candidate.
    art.__dmOwner.policy = art.__worldDepthDeclaration.policy = 'Foreground';
    env.api.offerAuthored(world, world.__stageReturnWorldIdentity, art, art.__dmOwner, 'Foreground');
    assert.equal(art.cacheAsBitmap, false);
  }
});

test('retired CF6 session cannot reacquire through a late old offer or toggle rescan', () => {
  const env = enabled(), f = env.fixture;
  env.api.endCf6(f.session);
  env.api.offerCf6(f.session, f.row, f.art);
  env.api.setEnabled(false); env.api.setEnabled(true);
  assert.equal(f.art.cacheAsBitmap, false); assert.equal(env.api.status().active, 0);
});
test('pending catalogue callback cannot reacquire a retired world or CF6 session', () => {
  for (const retire of ['world', 'cf6']) {
    const env = loadProductionClass(root), f = cf6Fixture(env, c);
    env.api.setEnabled(true);
    if (retire === 'world') env.api.endWorld(f.world.__stageReturnWorldIdentity);
    else env.api.endCf6(f.session);
    env.requests[0].ok(clone(config));
    env.api.offerCf6(f.session, f.row, f.art);
    assert.equal(f.art.cacheAsBitmap, false); assert.equal(env.api.status().active, 0);
    assert.equal(f.art._visible, true);
  }
});
