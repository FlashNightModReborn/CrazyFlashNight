'use strict';
// Source/algebra counterexamples only. This file does not run Flash, WGC or D3D,
// does not hide a clip, and makes no cache/performance/e2e claim.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../..');
const PATHS = {
  depth: 'scripts/类定义/org/flashNight/gesh/depth/WorldDepthSpace.as',
  scene: 'scripts/类定义/org/flashNight/arki/scene/SceneManager.as',
  cf6: 'scripts/类定义/org/flashNight/arki/scene/Cf6MapMechanism.as',
  cf6Template: 'tools/cf6-map-runtime/Cf6MapMechanism.as.txt',
  smoke: 'scripts/类定义/org/flashNight/arki/render/Sam4ProjectileTrail.as',
  warlord: 'flashswf/levels/地图-军阀基地/LIBRARY/地图-军阀基地.xml',
  candidate: 'data/environment/foreground/retained-cache.json',
  catalog: 'data/environment/foreground/catalog.json'
};
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const json = rel => JSON.parse(read(rel));
const one = (source, pattern, label) => {
  const rows = [...source.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'))];
  assert.equal(rows.length, 1, `source contract missing/ambiguous: ${label}`);
  return rows[0];
};
const positiveSandbags = ['门右沙袋2', '门右沙袋3', '门左沙袋2', '门左沙袋3'];
const negativeSandbags = ['门右沙袋1', '门左沙袋1'];

function sourceEvidence() {
  const depth = read(PATHS.depth), scene = read(PATHS.scene), cf6 = read(PATHS.cf6), warlord = read(PATHS.warlord);
  const band = one(depth, /^\s*Foreground:\s*makeBand\((\d+),\s*(\d+)\),?$/m, 'Foreground band');
  const effect = one(depth, /^\s*public static var EFFECT_DEPTH:Number\s*=\s*(\d+);$/m, 'effect depth');
  const corpse = one(depth, /^\s*public static var CORPSE_STAMP_DEPTH:Number\s*=\s*(\d+);$/m, 'corpse depth');
  assert.match(scene, /ensureParentLayer\("效果",\s*WorldDepthSpace\.EFFECT_DEPTH\)/, 'actual SceneManager pins effect layer');
  assert.match(scene, /var policy:String\s*=\s*intent\.policy\s*===\s*undefined\s*\?\s*"WorldY"\s*:\s*intent\.policy/);
  assert.match(cf6, /var parent:MovieClip\s*=\s*spec\.role\s*==\s*"elevator-scroll"\s*\?\s*s\.world\.deadbody\s*:\s*s\.world\.效果/);
  assert.match(cf6, /holder\s*=\s*parent\.createEmptyMovieClip\("__cf6Layer"\s*\+\s*i,[\s\S]{0,180}parent\.getNextHighestDepth\(\)/);
  const declarations = [...warlord.matchAll(/登记门旁沙袋深度\(this\.([^,\s]+),\s*"(WorldY|Foreground)"\);/g)]
    .map(row => ({ instance: row[1], policy: row[2] }));
  assert.equal(declarations.length, 6);
  return {
    evidenceKind: 'source-and-alpha-algebra; no AVM1/WGC/GPU execution',
    sourceHashNormalization: 'UTF-8 text, leading BOM removed, CRLF normalized to LF',
    sourceSha256: Object.fromEntries(['depth', 'scene', 'cf6', 'cf6Template', 'smoke', 'warlord'].map(key =>
      [PATHS[key], crypto.createHash('sha256').update(read(PATHS[key])).digest('hex')])),
    foregroundBand: [Number(band[1]), Number(band[2])], effectDepth: Number(effect[1]),
    corpseStampDepth: Number(corpse[1]), cf6Parent: 'gameworld.效果',
    cf6ChildDepth: 'parent.getNextHighestDepth()', declarations
  };
}

// Straight-alpha RGBA in a common normalized color space. No conversion or
// claim about Flash/D3D color-space precision is needed for this counterexample.
function over(top, bottom) {
  for (const rgba of [top, bottom]) {
    assert.equal(rgba.length, 4);
    assert.ok(rgba.every(n => Number.isFinite(n) && n >= 0 && n <= 1));
  }
  const a = top[3] + bottom[3] * (1 - top[3]);
  return a === 0 ? [0, 0, 0, 0] : [0, 1, 2].map(i =>
    (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat(a);
}
const rgba8 = rgba => rgba.map(n => Math.round(n * 255));
const cases = [
  { id: 'opaque-fixed-art-with-translucent-effect', background: [0, 0, 0, 1],
    foreground: [1, 0, 0, 1], effect: [0, 0, 1, 0.25],
    flashExpected: [191, 0, 64, 255], nativeExpected: [255, 0, 0, 255] },
  { id: 'two-translucent-layers', background: [0, 0, 0, 1],
    foreground: [1, 0, 0, 0.5], effect: [0, 1, 0, 0.75],
    flashExpected: [32, 191, 0, 255], nativeExpected: [128, 96, 0, 255] }
];

function alphaCounterexample(value) {
  const flash = over(value.effect, over(value.foreground, value.background));
  // The retained WGC base contains effect over background. Moving only the
  // fixed art behind this capture to a post-capture pass reverses their order.
  const nativePost = over(value.foreground, over(value.effect, value.background));
  return { id: value.id, foregroundAlpha: value.foreground[3], effectAlpha: value.effect[3],
    flash: rgba8(flash), nativePost: rgba8(nativePost), maxChannelError: Math.max(...flash.map((n, i) => Math.abs(n - nativePost[i]))) };
}

const optionalRooms = [
  { stage: '堕落城的骚动', room: 0, url: 'flashswf/backgrounds/gk15_5_BG.swf', profile: 'riot', file: 'data/stages/副本任务/堕落城的骚动.xml' },
  { stage: '深入禁区', room: 3, url: 'flashswf/backgrounds/deep-zone/gk24_dz_4_BG.swf', profile: 'overpass', file: 'data/stages/地下2层/深入禁区.xml' },
  { stage: '大学城周边', room: 0, url: 'flashswf/backgrounds/gk12_1_BG.swf', profile: 'campus-checkpoint', file: 'data/stages/基地车库/大学城周边.xml' },
  { stage: '摇滚公园', room: 4, url: 'flashswf/backgrounds/gk15_5_BG.swf', profile: 'concert', file: 'data/stages/基地车库/摇滚公园.xml' }
];
function roomsIn(file) {
  const xml = read(file).replace(/<!--[\s\S]*?-->/g, '');
  return [...xml.matchAll(/<SubStage\b[^>]*>([\s\S]*?)<\/SubStage>/g)].map((r, room) => {
    const basic = one(r[1], /<BasicInformation>([\s\S]*?)<\/BasicInformation>/, `${file} room ${room}`)[1];
    const urls = [...basic.matchAll(/<Background>([^<]+)<\/Background>/g)];
    const foreground = [...basic.matchAll(/<Foreground>([^<]+)<\/Foreground>/g)];
    assert.equal(urls.length, 1); assert.ok(foreground.length <= 1);
    return { room, url: urls[0][1].trim(), profile: foreground[0]?.[1].trim() };
  });
}

test('source: warlord fixed Foreground is below the pinned Flash effect parent', t => {
  const evidence = sourceEvidence();
  assert.ok(evidence.foregroundBand[1] < evidence.effectDepth);
  assert.deepEqual(evidence.declarations.filter(r => r.policy === 'Foreground').map(r => r.instance).sort(), [...positiveSandbags].sort());
  assert.deepEqual(evidence.declarations.filter(r => r.policy === 'WorldY').map(r => r.instance).sort(), [...negativeSandbags].sort());
  t.diagnostic(JSON.stringify(evidence));
});

test('source: CF6 art stays in a local effect subtree, not a global top layer', () => {
  const evidence = sourceEvidence();
  assert.equal(evidence.cf6Parent, 'gameworld.效果');
  assert.ok(evidence.effectDepth < evidence.corpseStampDepth);
  const production = read(PATHS.cf6);
  assert.equal(read(PATHS.cf6Template), production, 'edit template must follow the current production lifecycle authority');
  for (const contract of [/private static function noteRoomReady\(/, /private static function noteCombatAdmissionFailed\(/,
    /\.releasePreparedArrivalForWorld\(world,identity\)/, /\.borrowArrivalLease\(s\.arrival,s\)/, /s\.world\.__stageIntroExecutionHeld/])
    assert.match(production, contract, 'preserve the governed lifecycle paths already present at pickup');
  // A real, lazily created visible sibling can be allocated after the art.
  assert.match(read(PATHS.smoke), /smoke\s*=\s*world\.效果\.createEmptyMovieClip\("__sam4ProjectileSmoke",\s*world\.效果\.getNextHighestDepth\(\)\)/);
  assert.match(read(PATHS.smoke), /function\(\):Void\s*\{\s*this\._visible\s*=\s*true;/);
  for (const file of ['data/stages/books/cf6-sting.runtime.json', 'data/stages/books/cf6-type61.runtime.json']) {
    const route = json(file);
    const selected = route.maps.filter(m => ['A03', 'A04', 'A05', 'A10', 'A13'].includes(m.id));
    assert.deepEqual(selected.map(m => m.id).sort(), ['A03', 'A04', 'A05', 'A10', 'A13']);
    for (const map of selected) {
      const layers = map.mechanism.layers.filter(l => l.role === 'foreground');
      assert.equal(layers.length, 1); assert.equal(layers[0].depth, 10);
      assert.equal(layers[0].sortY, undefined, `${route.routeId}/${map.id}: reevaluate parent if sortY changes`);
    }
  }
});

for (const value of cases) test(`alpha: ${value.id} changes pixels after order reversal`, t => {
  const result = alphaCounterexample(value);
  assert.deepEqual(result.flash, value.flashExpected);
  assert.deepEqual(result.nativePost, value.nativeExpected);
  assert.notDeepEqual(result.flash, result.nativePost);
  assert.ok(result.maxChannelError >= 0.25);
  t.diagnostic(JSON.stringify({ ...result, measuredOnGpu: false, originalSceneScreenshot: false }));
});

test('protected: four optional bindings remain exact and separate from retained ownership', () => {
  const catalog = json(PATHS.catalog);
  assert.deepEqual(catalog.rooms, optionalRooms.map(({ file, ...room }) => room));
  for (const row of optionalRooms) assert.deepEqual(roomsIn(row.file)[row.room], { room: row.room, url: row.url, profile: row.profile });
  const source = json('data/environment/foreground/source.json');
  const retained = new Set(source.assets.filter(a => a.semantics === 'retained-flash').map(a => a.id));
  for (const profile of source.profiles) for (const item of profile.items || []) assert.ok(!retained.has(item.asset), profile.id);
});

test('protected: original 92 and an unconfigured stage have no optional foreground bindings', () => {
  const original92 = roomsIn('data/stages/副本任务/92式装甲副本.xml');
  assert.deepEqual(original92.map(r => r.url), ['gk24_2_BG.swf', 'gk24_3_BG.swf', '禁区大钻头入口_BG.swf', '92副本内部.swf'].map(s => 'flashswf/backgrounds/' + s));
  const noForeground = roomsIn('data/stages/基地门口/新手练习场.xml');
  assert.equal(noForeground.length, 4);
  assert.ok([...original92, ...noForeground].every(r => r.profile === undefined));
  assert.ok(json(PATHS.catalog).rooms.every(r => !['92式装甲副本', '新手练习场'].includes(r.stage)));
});

test('candidate: default-off scope admits no optional room, 92 map, unconfigured map or WorldY sandbag', () => {
  const config = json(PATHS.candidate);
  assert.equal(config.schema, 'cfn-retained-cache.v1');
  assert.equal(config.defaultEnabled, false); assert.equal(config.mode, 'same-layer-cache');
  const cf6 = config.consumers.filter(c => c.scope === 'cf6-layer');
  const authored = config.consumers.filter(c => c.scope === 'authored');
  assert.equal(config.consumers.length, cf6.length + authored.length, 'unknown matching scope');
  assert.deepEqual(cf6.map(c => `${c.route}/${c.map}`).sort(), ['historical', 'type61'].flatMap(route => ['A03', 'A04', 'A05'].map(map => `${route}/${map}`)).sort());
  for (const c of cf6) {
    assert.equal(c.layerId, 'foreground'); assert.equal(c.sourceDepth, 10);
    assert.equal(c.url, `flashswf/backgrounds/cf6/CF6_${c.map}_foreground.swf`);
    assert.ok(!optionalRooms.some(r => r.url === c.url));
  }
  assert.deepEqual(authored.map(c => c.instance).sort(), [...positiveSandbags].sort());
  for (const c of authored) {
    assert.equal(c.scene, '地图-军阀基地'); assert.equal(c.policy, 'Foreground');
    assert.ok(!negativeSandbags.includes(c.instance));
  }
  // This proves declarative scope/set separation. Execution of the production
  // AS2 selector is covered by the cache tests and still needs native AVM1.
});

test('selector: production Object oracle rejects the protected real background URLs', t => {
  const { loadProductionClass, cf6Fixture } = require('./cache/oracle.cjs');
  const config = json(PATHS.candidate), positive = config.consumers.find(c => c.scope === 'cf6-layer');
  assert.ok(positive, 'positive CF6 control is required');
  const protectedRows = [
    ...optionalRooms,
    ...roomsIn('data/stages/副本任务/92式装甲副本.xml').map(r => ({ stage: '92式装甲副本', ...r })),
    ...roomsIn('data/stages/基地门口/新手练习场.xml').map(r => ({ stage: '新手练习场', ...r }))
  ];
  assert.equal(protectedRows.length, 12);
  for (const row of protectedRows) {
    const env = loadProductionClass(ROOT), f = cf6Fixture(env, positive);
    // Deliberately keep all other CF6 fields eligible: only the real protected
    // background URL differs. This exercises exact matching, not a game visit.
    f.row.spec.url = row.url;
    env.api.setEnabled(true); env.requests[0].ok(JSON.parse(JSON.stringify(config)));
    env.api.offerCf6(f.session, f.row, f.art);
    assert.equal(f.art.cacheAsBitmap, false, `${row.stage}/${row.room}`);
    assert.equal(env.api.status().active, 0);
    assert.equal(f.art._visible, true);
  }
  const control = loadProductionClass(ROOT), f = cf6Fixture(control, positive);
  control.api.setEnabled(true); control.requests[0].ok(JSON.parse(JSON.stringify(config)));
  assert.equal(f.art.cacheAsBitmap, true, 'reject-all is not an acceptable oracle');
  control.api.setEnabled(false); assert.equal(f.art.cacheAsBitmap, false);
  t.diagnostic('12 real protected identity tuples checked in production-class Object oracle; no AVM1/game entry claim');
});

test('selector: production Object oracle rejects both actual WorldY sandbag declarations', () => {
  const { loadProductionClass, clip } = require('./cache/oracle.cjs');
  const config = json(PATHS.candidate), positive = config.consumers.find(c => c.scope === 'authored');
  assert.ok(positive, 'authored positive batch must exist before its negative coverage is claimed');
  const declarations = sourceEvidence().declarations.filter(d => d.policy === 'WorldY');
  assert.equal(declarations.length, 2);
  for (const d of declarations) {
    const env = loadProductionClass(ROOT);
    const world = { __stageReturnWorldIdentity: {}, 场景名: positive.scene };
    env.root.gameworld = world;
    const art = world[d.instance] = clip(d.instance, world, 4096);
    // Eligible geometry isolates the declaration/name gate; it does not pretend
    // to reproduce the WorldY instances' different authored transforms.
    [art._xscale, art._yscale, art._x, art._y] = [positive.matrix[0] * 100, positive.matrix[3] * 100, positive.matrix[4], positive.matrix[5]];
    art.__dmOwner = { policy: d.policy, intent: { ready: true } };
    art.__worldDepthDeclaration = { policy: d.policy };
    env.api.setEnabled(true); env.requests[0].ok(JSON.parse(JSON.stringify(config)));
    env.api.offerAuthored(world, world.__stageReturnWorldIdentity, art, art.__dmOwner, d.policy);
    assert.equal(art.cacheAsBitmap, false, d.instance);
    assert.equal(env.api.status().active, 0);
    assert.equal(art.__dmOwner.policy, 'WorldY');
    assert.equal(art._visible, true);
  }
});
