'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const sharp = require('sharp');
const { build, compareOutputs, writeOutputs, swfContentDigest, svgInfo, validateSource, hash } = require('./pipeline.cjs');
const { options } = require('./build.cjs');
const PROJECT = path.resolve(__dirname, '../..');
function write(root, name, value) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value, null, 2) + '\n' : value); }
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'foreground-test-'));
  const source = { version: 1, atlas: { width: 64, height: 64, legacySvg: 'legacy.svg', legacyLayout: 'legacy-layout.json' }, assets: [], profiles: [{ id: 'plain', template: 'static', items: [{ asset: 'fixture', x: 10, y: 20, scale: 2, parallaxX: 1, parallaxY: 1, layer: 0 }] }], rooms: [{ stage: 'fixture', room: 0, url: 'flashswf/backgrounds/fixture.swf', profile: 'plain' }], retained: [] };
  write(root, 'legacy.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect x="3" y="3" width="12" height="12" fill="#506070"/></svg>');
  write(root, 'legacy-layout.json', { version: 1, width: 64, height: 32, pixelsPerUnit: 1, sprites: { fixture: { box: [3, 3, 12, 12], columns: 1 } } });
  function save() {
    const groups = new Map();
    for (const room of source.rooms) { const values = groups.get(room.stage) || []; values.push(room); groups.set(room.stage, values); }
    source.stageSources = []; let index = 0;
    const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    for (const [stage, rooms] of groups) {
      const filename = `stages/stage-${index++}.xml`; source.stageSources.push({ stage, path: filename });
      let xml = '<GameStage>';
      for (let n = 0; n <= Math.max(...rooms.map(r => r.room)); n++) {
        const r = rooms.find(r => r.room === n); xml += `<SubStage id="${n}"><BasicInformation><Background>${r ? escape(r.url) : 'flashswf/backgrounds/fixture.swf'}</Background>${r ? `<Foreground>${escape(r.profile)}</Foreground>` : ''}</BasicInformation></SubStage>`;
      }
      write(root, filename, xml + '</GameStage>');
    }
    if (!source.stageSources.length) delete source.stageSources;
    write(root, 'source.json', source);
  }
  save();
  return { root, source, save, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
function withFixture(fn) { return async () => { const f = fixture(); try { await fn(f); } finally { f.cleanup(); } }; }
function expected(code) { return e => e.code === code; }
function minimalSwf(metadata = 'one', signature = 'FWS') {
  // RECT with zero coordinates, 30 fps, one frame, Metadata, ShowFrame, End.
  const rectAndFrames = Buffer.from([0x08, 0, 0, 30, 1, 0]);
  const m = Buffer.from(metadata); const tag = Buffer.alloc(6); tag.writeUInt16LE((77 << 6) | 63); tag.writeUInt32LE(m.length, 2);
  const body = Buffer.concat([rectAndFrames, tag, m, Buffer.from([0x40, 0, 0, 0])]);
  const header = Buffer.alloc(8); header.write(signature); header[3] = 9; header.writeUInt32LE(body.length + 8, 4);
  return Buffer.concat([header, signature === 'CWS' ? zlib.deflateSync(body) : body]);
}
function retained(f) {
  const source = f.source;
  source.assets.push({ id: 'retained', source: 'retained.svg', pixelsPerUnit: 1, semantics: 'retained-flash' });
  write(f.root, 'retained.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -7 12 8"><rect x="-5" y="-7" width="12" height="8" fill="red"/></svg>');
  write(f.root, 'layer.swf', minimalSwf());
  source.consumerSources = ['route.json'];
  write(f.root, 'route.json', { routeId: 'route', maps: [{ id: 'A03', mechanism: { assetScale: 2, layers: [{ role: 'foreground', url: 'layer.swf', x: 10, y: 20, width: 24, height: 16 }] } }] });
  source.retained.push({ id: 'retain', asset: 'retained', consumers: [{ route: 'route', map: 'A03', url: 'layer.swf', x: 10, y: 20, scale: 2, parent: 'gameworld.效果' }], reason: 'Cannot preserve retained Flash ordering.', semantics: 'fixed-occlusion' });
}

test('known legacy SVG reproduces the accepted atlas byte for byte', async () => {
  const svg = fs.readFileSync(path.join(PROJECT, 'data/environment/foreground/sources/legacy-atlas.svg'));
  const png = await sharp(svg).png({ compressionLevel: 9 }).toBuffer();
  // Golden digest is the accepted 26bf872d48-era source atlas, unchanged at frozen bb9f4978.
  assert.equal(hash(png), '19f61cc62aec7395021f3e3c0973b946c8e93f21f15d4801d718f07616d94467');
  assert.equal(png.length, 311261);
});
test('ordinary static profile resolves source crop and scale exactly once; rooms share profiles', withFixture(async f => {
  f.source.rooms.push({ stage: 'other-room', room: 2, url: 'flashswf/backgrounds/fixture.swf', profile: 'plain' }); f.save();
  const r = await build({ root: f.root, manifest: 'source.json' });
  assert.deepEqual(r.catalog.profiles[0].items[0], { sprite: 'fixture', x: 22, y: 32, width: 24, height: 24, parallaxX: 1, parallaxY: 1, layer: 0 });
  assert.equal(r.catalog.rooms.length, 2); assert.deepEqual(Object.keys(r.catalog), ['version', 'atlasSha256', 'profiles', 'rooms']);
}));
test('same background accepts different exact stage/room profiles without code changes', withFixture(async f => {
  const alternate = structuredClone(f.source.profiles[0]); alternate.id = 'concert-another-room'; alternate.items[0].parallaxX = 1.3; f.source.profiles.push(alternate);
  f.source.rooms.push({ stage: 'same-picture-different-cue', room: 0, url: 'flashswf/backgrounds/fixture.swf', profile: 'concert-another-room' }); f.save();
  const r = await build({ root: f.root, manifest: 'source.json' }); assert.equal(r.catalog.rooms[1].profile, 'concert-another-room');
}));
test('two full generations have identical bytes and input hashes', withFixture(async f => {
  retained(f); f.save(); const a = await build({ root: f.root, manifest: 'source.json' }), b = await build({ root: f.root, manifest: 'source.json' });
  assert.deepEqual([...a.outputs.keys()], [...b.outputs.keys()]); for (const [p, bytes] of a.outputs) assert.ok(bytes.equals(b.outputs.get(p)), p);
}));
test('plan is read-only; write then check closes all outputs; dirty and missing output are detected', withFixture(async f => {
  const out = path.join(f.root, 'out');
  const r = await build({ root: f.root, manifest: 'source.json' });
  const changes = compareOutputs(r, out); assert.equal(fs.existsSync(out), false); assert.ok(changes.length > 0);
  writeOutputs(r, out, changes); assert.deepEqual(compareOutputs(r, out), []);
  fs.appendFileSync(path.join(out, 'catalog.json'), ' '); assert.ok(compareOutputs(r, out).some(x => x.path === 'catalog.json' && x.action === 'update'));
  fs.unlinkSync(path.join(out, 'atlas.png')); assert.ok(compareOutputs(r, out).some(x => x.path === 'atlas.png' && x.action === 'create'));
}));
test('CLI --plan writes no output or source files; default is a failing read-only dirty check', withFixture(async f => {
  const entry = path.join(__dirname, 'build.cjs'), out = path.join(f.root, 'cli-out');
  const before = fs.readFileSync(path.join(f.root, 'source.json'));
  const planned = spawnSync(process.execPath, [entry, '--root', f.root, '--manifest', 'source.json', '--out', out, '--plan'], { encoding: 'utf8' });
  assert.equal(planned.status, 0, planned.stderr); assert.equal(JSON.parse(planned.stdout).mode, 'plan'); assert.equal(fs.existsSync(out), false);
  assert.ok(before.equals(fs.readFileSync(path.join(f.root, 'source.json'))));
  const checked = spawnSync(process.execPath, [entry, '--root', f.root, '--manifest', 'source.json', '--out', out], { encoding: 'utf8' });
  assert.equal(checked.status, 1); assert.equal(JSON.parse(checked.stdout).status, 'dirty');
}));
test('unknown source/config fields fail closed', () => {
  const f = fixture(); try {
    f.source.typo = true; assert.throws(() => validateSource(f.source), expected('UNKNOWN_FIELD')); delete f.source.typo;
    f.source.profiles[0].items[0].rotation = 0; assert.throws(() => validateSource(f.source), expected('UNKNOWN_FIELD'));
  } finally { f.cleanup(); }
});
test('duplicate identifiers and exact room tuples are rejected', () => {
  const f = fixture(); try {
    f.source.profiles.push(structuredClone(f.source.profiles[0])); assert.throws(() => validateSource(f.source), expected('DUPLICATE_ID')); f.source.profiles.pop();
    f.source.rooms.push(structuredClone(f.source.rooms[0])); assert.throws(() => validateSource(f.source), expected('DUPLICATE_ID'));
  } finally { f.cleanup(); }
});
test('missing source image and missing sprite references are rejected', withFixture(async f => {
  f.source.assets.push({ id: 'absent', source: 'absent.svg', pixelsPerUnit: 1, semantics: 'optional-decoration' }); f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('MISSING_SOURCE'));
  f.source.assets = []; f.source.profiles[0].items[0].asset = 'absent'; f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('MISSING_ASSET'));
}));
test('unsupported templates, active fixed occlusion, invalid layer order, and path traversal fail', () => {
  const f = fixture(); try {
    f.source.profiles[0].template = 'script'; assert.throws(() => validateSource(f.source), expected('UNSUPPORTED_TEMPLATE')); f.source.profiles[0].template = 'static';
    f.source.profiles[0].items.push(structuredClone(f.source.profiles[0].items[0])); assert.throws(() => validateSource(f.source), expected('INVALID_LAYER_ORDER')); f.source.profiles[0].items.pop();
    f.source.assets.push({ id: 'x', source: '../x.svg', pixelsPerUnit: 1, semantics: 'optional-decoration' }); assert.throws(() => validateSource(f.source), expected('INVALID_PATH'));
  } finally { f.cleanup(); }
});
test('retained ownership cannot be promoted by a static profile alias', withFixture(async f => {
  retained(f); f.source.profiles[0].items[0].asset = 'retained'; f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('UNSUPPORTED_SEMANTICS'));
}));
test('prepared retained asset does not alter runtime atlas; origin is reported separately from placement', withFixture(async f => {
  const before = await build({ root: f.root, manifest: 'source.json' }); retained(f); f.save();
  const after = await build({ root: f.root, manifest: 'source.json' });
  assert.ok(before.outputs.get('atlas.png').equals(after.outputs.get('atlas.png')));
  assert.deepEqual(after.migration.assets[0].viewBox, [-5, -7, 12, 8]);
  assert.equal(after.migration.retained[0].consumers[0].x, 10); assert.equal(after.migration.retained[0].nativeActive, false);
  assert.ok(after.outputs.has('prepared/retained.png'));
}));
test('real consumer absence, coordinate drift, extent drift, and SWF absence fail', withFixture(async f => {
  retained(f); f.source.retained[0].consumers[0].x = 11; f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('CONSUMER_DRIFT'));
  f.source.retained[0].consumers[0].x = 10; f.save();
  const route = JSON.parse(fs.readFileSync(path.join(f.root, 'route.json'))); route.maps[0].mechanism.layers[0].width = 23; write(f.root, 'route.json', route);
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('CONSUMER_BOUNDS_DRIFT'));
  route.maps[0].mechanism.layers[0].width = 24; write(f.root, 'route.json', route); fs.unlinkSync(path.join(f.root, 'layer.swf'));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('MISSING_SOURCE'));
}));
test('SVG external/active content and malformed bounds are rejected', () => {
  for (const svg of ['<svg viewBox="0 0 1 1"><image href="https://example.test/a.png"/></svg>', '<svg viewBox="0 0 1 1"><script/></svg>', '<svg viewBox="0 0 1 1"><style>@import "x";</style></svg>', '<svg viewBox="0 0 1 1"><rect fill="url(file:///x)"/></svg>']) assert.throws(() => svgInfo(Buffer.from(svg), 'fixture'), expected('UNSUPPORTED_SVG'));
  assert.throws(() => svgInfo(Buffer.from('<svg viewBox="0 0 -1 1"/>'), 'fixture'), expected('INVALID_SVG'));
});
test('SWF dedup ignores only top-level Metadata and supports equivalent CWS/FWS', () => {
  const a = swfContentDigest(minimalSwf('A'), 'A'), b = swfContentDigest(minimalSwf('B', 'CWS'), 'B');
  assert.notEqual(a.sha256, b.sha256); assert.equal(a.contentSha256, b.contentSha256); assert.equal(a.metadataTagsRemoved, 1);
  const c = minimalSwf('A'); c[c.length - 1] = 1; assert.throws(() => swfContentDigest(c, 'C'), expected('INVALID_SWF'));
});
test('optional SVG pixel aliases deduplicate without modifying the accepted legacy region', withFixture(async f => {
  for (const name of ['one', 'two']) {
    write(f.root, `${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -4 6 7"><rect x="-3" y="-4" width="6" height="7" fill="red"/>${name === 'two' ? '\n' : ''}</svg>`);
    f.source.assets.push({ id: name, source: `${name}.svg`, pixelsPerUnit: 1, semantics: 'optional-decoration' });
  }
  f.source.profiles[0].items[0].asset = 'one'; f.save();
  const r = await build({ root: f.root, manifest: 'source.json' });
  assert.equal(r.migration.assets[1].canonical, 'one');
  const manifest = JSON.parse(r.outputs.get('atlas.json')); assert.deepEqual(manifest.sprites.one.box, manifest.sprites.two.box);
  const original = await sharp(fs.readFileSync(path.join(f.root, 'legacy.svg'))).ensureAlpha().raw().toBuffer();
  const output = await sharp(r.outputs.get('atlas.png')).extract({ left: 0, top: 0, width: 64, height: 32 }).raw().toBuffer(); assert.ok(original.equals(output));
  assert.deepEqual(r.catalog.profiles[0].items[0], { sprite: 'one', x: 16, y: 27, width: 12, height: 14, parallaxX: 1, parallaxY: 1, layer: 0 });
}));
test('atlas and per-profile budgets reject oversized output before publication', withFixture(async f => {
  f.source.atlas.width = 2049; f.save(); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_NUMBER'));
  f.source.atlas.width = 64; f.source.profiles[0].items[0].scale = 200; f.save(); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_NUMBER'));
  f.source.profiles[0].items[0].scale = 1; f.source.assets.push({ id: 'big', source: 'big.svg', pixelsPerUnit: 1, semantics: 'optional-decoration' });
  write(f.root, 'big.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="red"/></svg>'); f.save(); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('ATLAS_BUDGET'));
}));
test('partial preparation batch cannot silently replace the aggregate catalog', withFixture(async f => {
  retained(f); f.save(); const r = await build({ root: f.root, manifest: 'source.json' }); const out = path.join(f.root, 'batch-out');
  const changes = compareOutputs(r, out, ['retained']); assert.deepEqual(changes, [{ path: 'prepared/retained.png', action: 'create' }]); writeOutputs(r, out, changes);
  assert.equal(fs.existsSync(path.join(out, 'catalog.json')), false); assert.throws(() => compareOutputs(r, out, ['fixture']), expected('INVALID_BATCH'));
}));
test('unknown generated files are preserved and reported; only owned obsolete preparations may be removed', withFixture(async f => {
  const r = await build({ root: f.root, manifest: 'source.json' }), out = path.join(f.root, 'out'); writeOutputs(r, out, compareOutputs(r, out));
  write(out, 'prepared/unknown.png', Buffer.from('user file')); assert.throws(() => compareOutputs(r, out), expected('UNTRACKED_DERIVED'));
  assert.equal(fs.readFileSync(path.join(out, 'prepared/unknown.png'), 'utf8'), 'user file');
}));
test('CLI rejects unknown or competing options', () => {
  assert.throws(() => options(['--write', '--plan']), expected('INVALID_ARGUMENT')); assert.throws(() => options(['--wat']), expected('INVALID_ARGUMENT')); assert.throws(() => options(['--manifest']), expected('INVALID_ARGUMENT'));
});

test('editing the authoritative SVG makes aggregate derived output dirty', withFixture(async f => {
  const before = await build({ root: f.root, manifest: 'source.json' }), out = path.join(f.root, 'out');
  writeOutputs(before, out, compareOutputs(before, out));
  const svg = fs.readFileSync(path.join(f.root, 'legacy.svg'), 'utf8').replace('#506070', '#b02040'); write(f.root, 'legacy.svg', svg);
  const after = await build({ root: f.root, manifest: 'source.json' });
  for (const name of ['atlas.png', 'atlas.json', 'catalog.json', 'migration.json']) assert.ok(compareOutputs(after, out).some(x => x.path === name && x.action === 'update'), name);
}));
test('unrelated duplicated door resources do not make the selected foreground ambiguous', withFixture(async f => {
  retained(f); f.save();
  const route = JSON.parse(fs.readFileSync(path.join(f.root, 'route.json')));
  route.maps[0].mechanism.layers.push({ role: 'door', url: 'door.swf' }, { role: 'door', url: 'door.swf' }); write(f.root, 'route.json', route);
  const r = await build({ root: f.root, manifest: 'source.json' }); assert.equal(r.migration.retained[0].consumers.length, 1);
}));
test('removing a declared retained asset removes only its manifest-owned obsolete PNG', withFixture(async f => {
  retained(f); f.save(); const before = await build({ root: f.root, manifest: 'source.json' }), out = path.join(f.root, 'out'); writeOutputs(before, out, compareOutputs(before, out));
  f.source.assets = []; f.source.retained = []; delete f.source.consumerSources; f.save();
  const after = await build({ root: f.root, manifest: 'source.json' }), changes = compareOutputs(after, out);
  assert.ok(changes.some(x => x.path === 'prepared/retained.png' && x.action === 'delete')); writeOutputs(after, out, changes);
  assert.equal(fs.existsSync(path.join(out, 'prepared/retained.png')), false); assert.deepEqual(compareOutputs(after, out), []);
}));

test('specialized template dependencies are checked before runtime publication', withFixture(async f => {
  f.source.profiles = [{ id: 'concert-another-room', template: 'concert' }]; f.source.rooms[0].profile = 'concert-another-room'; f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('MISSING_TEMPLATE_SPRITE'));
}));
test('generator agrees with Host lower bounds and closed room URL syntax', withFixture(async f => {
  f.source.profiles[0].items[0].scale = 0.00001; f.save(); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_NUMBER'));
  f.source.profiles[0].items[0].scale = 1;
  for (const url of ['flashswf/backgrounds/a?b.swf', 'flashswf/backgrounds/a#b.swf', 'flashswf/backgrounds/a:b.swf']) {
    f.source.rooms[0].url = url; assert.throws(() => validateSource(f.source), expected('INVALID_ROOM_URL'));
  }
  f.source.rooms[0].url = 'flashswf/backgrounds/fixture.swf'; f.source.rooms[0].stage = 'bad\x7fstage'; assert.throws(() => validateSource(f.source), expected('INVALID_STRING'));
}));

test('actual foreground consumers cannot be omitted from the migration inventory', withFixture(async f => {
  retained(f); f.save();
  const route = JSON.parse(fs.readFileSync(path.join(f.root, 'route.json'))); const next = structuredClone(route.maps[0]); next.id = 'A04'; route.maps.push(next); write(f.root, 'route.json', route);
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('UNDECLARED_CONSUMER'));
}));
test('unknown depth/transform/scale overrides and absent source extents cannot masquerade as fixed foreground', withFixture(async f => {
  retained(f); f.save(); const route = JSON.parse(fs.readFileSync(path.join(f.root, 'route.json'))), layer = route.maps[0].mechanism.layers[0];
  for (const field of ['sortY', 'visualScale', 'pivot', 'artMatrix', 'colorMult']) {
    layer[field] = 2; write(f.root, 'route.json', route); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('UNSUPPORTED_CONSUMER_SEMANTICS')); delete layer[field];
  }
  delete layer.width; write(f.root, 'route.json', route); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_NUMBER'));
}));

test('UTF-8 catalog byte budget matches the actual Host loader limit', withFixture(async f => {
  f.source.rooms = Array.from({ length: 4096 }, (_, i) => ({ stage: '界'.repeat(120) + Math.floor(i / 1024), room: i % 1024, url: 'flashswf/backgrounds/fixture.swf', profile: 'plain' })); f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('CATALOG_BUDGET'));
}));

test('stage XML profile/background and actual configured room set must match the catalog', withFixture(async f => {
  const file = f.source.stageSources[0].path, original = fs.readFileSync(path.join(f.root, file), 'utf8');
  write(f.root, file, original.replace('<Foreground>plain</Foreground>', '<Foreground>missing-profile</Foreground>'));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('ROOM_SOURCE_DRIFT'));
  write(f.root, file, original.replace('fixture.swf', 'different.swf'));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('ROOM_SOURCE_DRIFT'));
  write(f.root, file, original.replace('</GameStage>', '<SubStage><BasicInformation><Background>flashswf/backgrounds/fixture.swf</Background><Foreground>plain</Foreground></BasicInformation></SubStage></GameStage>'));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('UNDECLARED_ROOM'));
}));
test('stage XML comments cannot enable a map and nested Profile syntax is rejected', withFixture(async f => {
  const file = f.source.stageSources[0].path, original = fs.readFileSync(path.join(f.root, file), 'utf8');
  write(f.root, file, original.replace('<Foreground>plain</Foreground>', '<!-- <Foreground>plain</Foreground> -->'));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('ROOM_SOURCE_DRIFT'));
  write(f.root, file, original.replace('<Foreground>plain</Foreground>', '<Foreground><Profile>plain</Profile></Foreground>'));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_STAGE_XML'));
}));

test('shared XML parser preserves ASCII default and explicitly accepts Unicode stage parameter names', () => {
  const { parseXml } = require('../fontctl/lib/xml.js');
  assert.throws(() => parseXml('<root><攻击力>2</攻击力></root>', 'fixture'), e => e.code === 'XML_NAME');
  const node = parseXml('<root><攻击力 参数="true">2</攻击力></root>', 'fixture', { allowUnicodeNames: true });
  assert.equal(node.children[0].name, '攻击力'); assert.equal(node.children[0].attributes.参数, 'true');
  for (const bad of ['<root><2攻击力/></root>', '<root><！/></root>', '<root><攻击力:名字/></root>']) assert.throws(() => parseXml(bad, 'fixture', { allowUnicodeNames: true }));
  assert.equal(parseXml('<root><ordinary_name-2/></root>', 'fixture').children[0].name, 'ordinary_name-2');
});
