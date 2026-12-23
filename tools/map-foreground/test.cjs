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
const { roomsIn, assertRoomProjection, assertRequiredRooms } = require('./room-contract.cjs');
const PROJECT = path.resolve(__dirname, '../..');
function write(root, name, value) { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value, null, 2) + '\n' : value); }
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'foreground-test-'));
  const source = { version: 1, atlas: { width: 64, height: 64, legacySvg: 'legacy.svg', legacyLayout: 'legacy-layout.json' }, assets: [], profiles: [{ id: 'plain', template: 'static', items: [{ asset: 'fixture', x: 10, y: 20, scale: 2, parallaxX: 1, parallaxY: 1, layer: 0 }] }], retained: [] };
  const fixtureRooms = [{ stage: 'fixture', room: 0, url: 'flashswf/backgrounds/fixture.swf', profile: 'plain' }];
  write(root, 'legacy.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect x="3" y="3" width="12" height="12" fill="#506070"/></svg>');
  write(root, 'legacy-layout.json', { version: 1, width: 64, height: 32, pixelsPerUnit: 1, sprites: { fixture: { box: [3, 3, 12, 12], columns: 1 } } });
  function save() {
    const groups = new Map();
    for (const room of fixtureRooms) { const values = groups.get(room.stage) || []; values.push(room); groups.set(room.stage, values); }
    write(root, 'data/stages/list.xml', '<root><stages>unit</stages></root>');
    let registry = '<Stages>';
    const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    for (const [stage, rooms] of groups) {
      const filename = `data/stages/unit/${stage}.xml`;
      registry += `<StageInfo><Name>${escape(stage)}</Name></StageInfo>`;
      let xml = '<GameStage>';
      for (let n = 0; n <= Math.max(...rooms.map(r => r.room)); n++) {
        const r = rooms.find(r => r.room === n); xml += `<SubStage id="${n}"><BasicInformation><Background>${r ? escape(r.url) : 'flashswf/backgrounds/fixture.swf'}</Background>${r ? `<Foreground>${escape(r.profile)}</Foreground>` : ''}</BasicInformation></SubStage>`;
      }
      write(root, filename, xml + '</GameStage>');
    }
    write(root, 'data/stages/unit/__list__.xml', registry + '</Stages>');
    write(root, 'source.json', source);
  }
  save();
  return { root, source, save, rooms: fixtureRooms, file: 'data/stages/unit/fixture.xml', cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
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
  source.assets.push({ id: 'retained', source: 'retained.svg', pixelsPerUnit: 1, semantics: 'retained-flash', contentSha256: swfContentDigest(minimalSwf()).contentSha256 });
  write(f.root, 'retained.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -7 12 8"><rect x="-5" y="-7" width="12" height="8" fill="red"/></svg>');
  write(f.root, 'layer.swf', minimalSwf());
  source.consumerSources = ['route.json'];
  write(f.root, 'route.json', { routeId: 'route', maps: [{ id: 'A03', mechanism: { assetScale: 2, layers: [{ role: 'foreground', url: 'layer.swf', x: 10, y: 20, width: 24, height: 16 }] } }] });
  source.retained.push({ id: 'retain', asset: 'retained', consumers: [{ route: 'route', map: 'A03', url: 'layer.swf', x: 10, y: 20, scale: 2, parent: 'gameworld.效果' }], reason: 'Cannot preserve retained Flash ordering.', semantics: 'fixed-occlusion' });
}

async function assertLegacyRaster(root, result) {
  const source = result.source;
  const svg = fs.readFileSync(path.join(root, source.atlas.legacySvg));
  const layout = JSON.parse(fs.readFileSync(path.join(root, source.atlas.legacyLayout), 'utf8'));
  const png = await sharp(svg).resize(layout.width, layout.height, { fit: 'fill' }).png({ compressionLevel: 9 }).toBuffer();
  // Historical golden applies only to those exact source bytes, not future art.
  const historical = hash(Buffer.from(svg.toString('utf8').replace(/\r\n/g, '\n'))) === 'c87fc8b1faa75a1bac17278b85dea5569dd43cf3318b16d981dfad90819d97a4';
  if (historical && layout.width === 2048 && layout.height === 1024) {
    assert.equal(hash(png), '19f61cc62aec7395021f3e3c0973b946c8e93f21f15d4801d718f07616d94467');
    assert.equal(png.length, 311261);
  }
  // Independent raster of the current editable SVG is the oracle for the legacy
  // region. Never use the candidate atlas as its own expected pixel source.
  const expectedPixels = await sharp(png).ensureAlpha().raw().toBuffer();
  const actualPixels = await sharp(result.outputs.get('atlas.png')).extract({ left: 0, top: 0, width: layout.width, height: layout.height }).ensureAlpha().raw().toBuffer();
  assert.ok(actualPixels.equals(expectedPixels), 'generated atlas legacy region differs from its current SVG source');
  return historical;
}
test('current legacy art projects exactly; unchanged historical input retains its golden', async t => {
  const result = await build({ root: PROJECT });
  const historical = await assertLegacyRaster(PROJECT, result);
  t.diagnostic(historical ? 'historical SVG fingerprint matched; exact PNG golden verified' : 'authored SVG changed; historical golden not applicable, current source pixels verified');
});
test('ordinary static profile resolves source crop and scale exactly once; rooms share profiles', withFixture(async f => {
  f.rooms.push({ stage: 'other-room', room: 2, url: 'flashswf/backgrounds/fixture.swf', profile: 'plain' }); f.save();
  const r = await build({ root: f.root, manifest: 'source.json' });
  assert.deepEqual(r.catalog.profiles[0].items[0], { sprite: 'fixture', x: 22, y: 32, width: 24, height: 24, parallaxX: 1, parallaxY: 1, layer: 0 });
  assert.equal(r.catalog.rooms.length, 2); assert.deepEqual(Object.keys(r.catalog), ['version', 'atlasSha256', 'profiles', 'rooms']);
}));
test('same background accepts different exact stage/room profiles without code changes', withFixture(async f => {
  const alternate = structuredClone(f.source.profiles[0]); alternate.id = 'concert-another-room'; alternate.items[0].parallaxX = 1.3; f.source.profiles.push(alternate);
  f.rooms.push({ stage: 'same-picture-different-cue', room: 0, url: 'flashswf/backgrounds/fixture.swf', profile: 'concert-another-room' }); f.save();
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
test('duplicate identifiers and parallel manual room lists are rejected', () => {
  const f = fixture(); try {
    f.source.profiles.push(structuredClone(f.source.profiles[0])); assert.throws(() => validateSource(f.source), expected('DUPLICATE_ID')); f.source.profiles.pop();
    for (const key of ['stageSources', 'rooms']) assert.throws(() => validateSource({ ...f.source, [key]: [] }), expected('UNKNOWN_FIELD'));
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
test('expanding the atlas preserves every translucent RGBA byte in the original artwork', withFixture(async f => {
  const base = 'data/environment/foreground/sources/';
  for (const file of ['legacy-atlas.svg', 'legacy-layout.json']) write(f.root, file, fs.readFileSync(path.join(PROJECT, base, file)));
  f.source.atlas = { width: 2048, height: 1056, legacySvg: 'legacy-atlas.svg', legacyLayout: 'legacy-layout.json' };
  f.source.assets = [{ id: 'fixture', source: 'tile.svg', pixelsPerUnit: 1, semantics: 'optional-decoration' }];
  write(f.root, 'tile.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#357abe" fill-opacity=".43"/></svg>');
  f.save();
  const result = await build({ root: f.root, manifest: 'source.json' });
  const original = await sharp(path.join(f.root, 'legacy-atlas.svg')).ensureAlpha().raw().toBuffer();
  const expanded = await sharp(result.outputs.get('atlas.png')).ensureAlpha().raw().toBuffer();
  assert.ok(original.equals(expanded.subarray(0, original.length)));
  const [left, top, width, height] = JSON.parse(result.outputs.get('atlas.json')).sprites.fixture.box;
  const tile = await sharp(result.outputs.get('atlas.png')).extract({ left, top, width, height }).ensureAlpha().raw().toBuffer();
  assert.ok(tile.equals(await sharp(path.join(f.root, 'tile.svg')).ensureAlpha().raw().toBuffer()));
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
  f.source.profiles = [{ id: 'concert-another-room', template: 'concert' }]; f.rooms[0].profile = 'concert-another-room'; f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('MISSING_TEMPLATE_SPRITE'));
}));
test('generator agrees with Host lower bounds and closed room URL syntax', withFixture(async f => {
  f.source.profiles[0].items[0].scale = 0.00001; f.save(); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_NUMBER'));
  f.source.profiles[0].items[0].scale = 1;
  for (const url of ['flashswf/backgrounds/a?b.swf', 'flashswf/backgrounds/a#b.swf', 'flashswf/backgrounds/a:b.swf']) {
    f.rooms[0].url = url; f.save(); await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_ROOM_URL'));
  }
  write(f.root, 'data/stages/unit/__list__.xml', '<Stages><StageInfo><Name>bad\x7fstage</Name></StageInfo></Stages>');
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_STRING'));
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
  f.rooms.length = 0;
  for (let i = 0; i < 1024; i++) f.rooms.push({ stage: 'fixture', room: i, url: 'flashswf/backgrounds/' + '界'.repeat(340) + '.swf', profile: 'plain' });
  f.save();
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('CATALOG_BUDGET'));
}));

test('XML alone adds, rebinds and removes rooms by ordinal, even with the same background', withFixture(async f => {
  const generate = () => build({ root: f.root, manifest: 'source.json' });
  const original = fs.readFileSync(path.join(f.root, f.file), 'utf8');
  write(f.root, f.file, original.replace('>plain<', '>missing-profile<'));
  await assert.rejects(generate(), expected('MISSING_PROFILE'));
  write(f.root, f.file, original.replace('fixture.swf', 'different.swf'));
  assert.equal((await generate()).catalog.rooms[0].url, 'flashswf/backgrounds/different.swf');
  write(f.root, f.file, original.replace('</GameStage>', original.slice('<GameStage>'.length).replace('id="0"', 'id="9"')));
  assert.deepEqual((await generate()).catalog.rooms, [f.rooms[0], { ...f.rooms[0], room: 1 }]);
  write(f.root, f.file, original.replace('<Foreground>plain</Foreground>', '<!-- <Foreground>plain</Foreground> -->'));
  assert.deepEqual((await generate()).catalog.rooms, []);
}));
test('nested, misplaced and duplicated Foreground values are rejected', withFixture(async f => {
  const original = fs.readFileSync(path.join(f.root, f.file), 'utf8');
  for (const text of ['<Foreground><Profile>plain</Profile></Foreground>', '<Decor><Foreground>plain</Foreground></Decor>', '<Foreground>plain</Foreground><Foreground>plain</Foreground>']) {
    write(f.root, f.file, original.replace('<Foreground>plain</Foreground>', text));
    await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('INVALID_STAGE_XML'));
  }
}));
test('incorrect registry name, orphan binding and ambiguous stage identity are blocked', withFixture(async f => {
  const file = 'data/stages/unit/__list__.xml', doc = fs.readFileSync(path.join(f.root, file), 'utf8');
  write(f.root, file, doc.replace('fixture', 'typo'));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('UNREGISTERED_STAGE'));
  write(f.root, file, doc.replace('</Stages>', doc.slice('<Stages>'.length)));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('AMBIGUOUS_STAGE'));
  write(f.root, file, doc);
  write(f.root, 'data/stages/unlisted/fixture.xml', fs.readFileSync(path.join(f.root, f.file)));
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('UNREGISTERED_STAGE'));
}));
test('Windows CRLF checkout agrees with LF receipts and compares binary output byte for byte', withFixture(async f => {
  const out = path.join(f.root, 'out'), generate = () => build({ root: f.root, manifest: 'source.json' });
  retained(f); f.save();
  const before = await generate();
  writeOutputs(before, out, compareOutputs(before, out));
  for (const file of ['legacy-layout.json', 'source.json', 'route.json', 'out/atlas.json', 'out/catalog.json', 'out/migration.json']) {
    const body = fs.readFileSync(path.join(f.root, file), 'utf8');
    write(f.root, file, body.replace(/\n/g, '\r\n'));
  }
  const after = await generate();
  assert.deepEqual(after.migration, before.migration);
  assert.deepEqual(compareOutputs(after, out), []);
  fs.appendFileSync(path.join(out, 'atlas.png'), '\r\n');
  assert.deepEqual(compareOutputs(after, out), [{ path: 'atlas.png', action: 'update' }]);
}));
test('metadata and compression may vary but retained SWF content must match the pinned master', withFixture(async f => {
  retained(f); f.save();
  write(f.root, 'layer.swf', minimalSwf('changed metadata', 'CWS'));
  await build({ root: f.root, manifest: 'source.json' });
  const changed = minimalSwf(); changed[11] = 24;
  write(f.root, 'layer.swf', changed);
  await assert.rejects(build({ root: f.root, manifest: 'source.json' }), expected('RETAINED_CONTENT_DRIFT'));
  delete f.source.assets[0].contentSha256;
  assert.throws(() => validateSource(f.source), expected('INVALID_CONTENT_DIGEST'));
}));
test('a locally edited obsolete preparation is preserved', withFixture(async f => {
  retained(f); f.save();
  const out = path.join(f.root, 'out'), before = await build({ root: f.root, manifest: 'source.json' });
  writeOutputs(before, out, compareOutputs(before, out));
  write(out, 'prepared/retained.png', Buffer.from('edited'));
  f.source.assets = []; f.source.retained = []; delete f.source.consumerSources; f.save();
  const after = await build({ root: f.root, manifest: 'source.json' });
  assert.throws(() => compareOutputs(after, out), expected('MODIFIED_DERIVED'));
}));

test('shared XML parser preserves ASCII default and explicitly accepts Unicode stage parameter names', () => {
  const { parseXml } = require('../fontctl/lib/xml.js');
  assert.throws(() => parseXml('<root><攻击力>2</攻击力></root>', 'fixture'), e => e.code === 'XML_NAME');
  const node = parseXml('<root><攻击力 参数="true">2</攻击力></root>', 'fixture', { allowUnicodeNames: true });
  assert.equal(node.children[0].name, '攻击力'); assert.equal(node.children[0].attributes.参数, 'true');
  for (const bad of ['<root><2攻击力/></root>', '<root><！/></root>', '<root><攻击力:名字/></root>']) assert.throws(() => parseXml(bad, 'fixture', { allowUnicodeNames: true }));
  assert.equal(parseXml('<root><ordinary_name-2/></root>', 'fixture').children[0].name, 'ordinary_name-2');
});

test('reject embedded raster, namespaced image, CSS and feImage even in new retained art', () => {
  for (const tag of ['<image href="data:image/png;base64,iVBORw0KGgo="/>',
    '<ns0:image xlink:href="data:image/jpeg;base64,YWJj"/>', '<image href="#x"/>',
    '<filter><feImage href="#x"/></filter>', '<style>.x {fill: url(data:image/png;base64,AA==)}</style>']) {
    const svg = Buffer.from(`<svg viewBox="0 0 4 4">${tag}</svg>`);
    for (const retained of [false, true]) assert.throws(() => svgInfo(svg, 'fixture', retained), expected('UNSUPPORTED_SVG'));
  }
});
test('historical textured reference is offline only and cannot be silently replaced', () => {
  const source = JSON.parse(fs.readFileSync(path.join(PROJECT, 'data/environment/foreground/source.json'), 'utf8'));
  const asset = source.assets.find(a => a.id === 'cf6-elevator-front');
  const raw = Buffer.from(fs.readFileSync(path.join(PROJECT, asset.source), 'utf8').replace(/\r\n/g, '\n'));
  assert.throws(() => svgInfo(raw, asset.source), expected('UNSUPPORTED_SVG'));
  assert.ok(svgInfo(raw, asset.source, true).viewBox);
  assert.throws(() => svgInfo(Buffer.concat([raw, Buffer.from(' ')]), asset.source, true), expected('UNSUPPORTED_SVG'));
});
function suspended(f) {
  write(f.root, 'data/combat_visuals/screen_shake.v1.json', { maxTotalOffsetStagePx: 14 });
  f.source.assets.push({id:'cable',source:'anchor.svg',semantics:'optional-decoration',pixelsPerUnit:1,columns:4,topAnchors:[2,10]});
  Object.assign(f.source.profiles[0].items[0], { asset:'cable', scale:1, y:-36, parallaxY:1.09 });
  f.save();
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -10 12 24"><path fill="none" stroke="black" stroke-width="2" d="M2 -10V14M10 -10V14"/></svg>';
  write(f.root, 'anchor.svg', svg);
  return svg;
}
test('exposed top and transparent extensions are blocked at either hanging point', withFixture(async f => {
  const svg=suspended(f), generate=()=>build({root:f.root,manifest:'source.json'});
  const r=await generate();
  assert.equal(r.migration.mounts[0].margin,16);
  assert.ok(r.migration.mounts[0].worstTop<=-16);
  for (const x of [2,10]) {
    write(f.root,'anchor.svg',svg.replace(`M${x} -10`,`M${x} -4`));
    await assert.rejects(generate(),expected('OPEN_MOUNT'));
  }
  write(f.root,'anchor.svg',svg);
  f.source.profiles[0].items[0].y=75; f.save();
  await assert.rejects(generate(),expected('EXPOSED_MOUNT'));
}));
test('use the shake setting and enforce both ends of the zoom interval', withFixture(async f => {
  suspended(f);
  const item=f.source.profiles[0].items[0], generate=()=>build({root:f.root,manifest:'source.json'});
  item.y=-25;item.parallaxY=1;f.save();
  await assert.rejects(generate(),expected('EXPOSED_MOUNT'));
  item.y=-36;item.parallaxY=1.09;f.save();
  write(f.root,'data/combat_visuals/screen_shake.v1.json',{maxTotalOffsetStagePx:48});
  await assert.rejects(generate(),expected('EXPOSED_MOUNT'));
  f.source.assets[0].columns=13;f.save();
  await assert.rejects(generate(),expected('INVALID_NUMBER'));
}));
test('the accepted overhead profile keeps its mounts and has no cable seam across the map', async () => {
  const r=await build({root:PROJECT});
  const items=r.catalog.profiles.find(p=>p.id==='campus-checkpoint').items;
  const span=items.filter(i=>i.sprite==='campus-span');
  assert.ok(span.length>=2);
  const mounts=r.migration.mounts.filter(m=>m.profile==='campus-checkpoint');
  for(const item of items) {
    const mount=mounts.find(m=>m.layer===item.layer);
    assert.ok(mount && mount.anchors.length>=2 && mount.worstTop<=-mount.margin);
  }
  for(const z of [.8,1,1.25,1.5,2,3,5]) {
    const x=(i,dx)=>512+(i.x*z+dx-512)*i.parallaxX;
    const left=span[0],right=span.at(-1);
    assert.ok(x(left,0)-left.width*z/2<=-16);
    assert.ok(x(right,1024-1800*z)+right.width*z/2>=1040);
    for(let i=1;i<span.length;i++) {
      const a=span[i-1],b=span[i];
      assert.equal(a.parallaxX,b.parallaxX);
      assert.equal(a.parallaxY,b.parallaxY);
      assert.equal(a.y,b.y);
      assert.ok(x(b,0)-x(a,0)<=z*(a.width+b.width)/2);
    }
  }
});


// Copy only the foreground source closure and stage XML, never a repository or
// live output directory. Mutations cannot touch production content or binaries.
function projectFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'foreground-authoring-'));
  const sourceFile = 'data/environment/foreground/source.json';
  const source = JSON.parse(fs.readFileSync(path.join(PROJECT, sourceFile), 'utf8'));
  const files = new Set([sourceFile, source.atlas.legacySvg, source.atlas.legacyLayout,
    'data/combat_visuals/screen_shake.v1.json', ...source.assets.map(a => a.source),
    ...(source.consumerSources || []), ...source.retained.flatMap(r => r.consumers.map(c => c.url))]);
  for (const file of fs.readdirSync(path.join(PROJECT, 'data/stages'), { recursive: true }))
    if (/\.xml$/i.test(file)) files.add('data/stages/' + file.split(path.sep).join('/'));
  try { for (const file of files) write(root, file, fs.readFileSync(path.join(PROJECT, file))); }
  catch (error) { fs.rmSync(root, { recursive: true, force: true }); throw error; }
  return { root, source, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
function withProjectFixture(fn) { return async () => { const f = projectFixture(); try { await fn(f); } finally { f.cleanup(); } }; }
function configureAdditionalRoom(f, tag = '<Foreground>overpass</Foreground>') {
  const file = 'data/stages/地下2层/深入禁区.xml';
  const rooms = roomsIn(f.root, file);
  // Prefer the original issue's room 4, but never require it to stay unconfigured.
  // Future content may configure it, remove later rooms, or configure every room.
  const available = rooms.find(r => r.room === 4 && r.profile === undefined) || rooms.find(r => r.profile === undefined);
  const target = available || { room: rooms.length, url: rooms.find(r => r.profile === 'overpass').url };
  const original = fs.readFileSync(path.join(f.root, file), 'utf8');
  let index = 0;
  const changed = available
    ? original.replace(/<SubStage\b[^>]*>[\s\S]*?<\/SubStage>/g, text =>
      index++ === target.room ? text.replace('</BasicInformation>', tag + '</BasicInformation>') : text)
    : original.replace('</GameStage>', `<SubStage><BasicInformation><Background>${target.url}</Background>${tag}</BasicInformation></SubStage></GameStage>`);
  assert.notEqual(changed, original, 'additional-room authoring fixture did not change its XML');
  write(f.root, file, changed);
  return { stage: '深入禁区', room: target.room, url: target.url, profile: 'overpass' };
}
test('authoring: an additional room reuses overpass through XML, generation and the current room gate', withProjectFixture(async f => {
  const sourceRow = configureAdditionalRoom(f);
  const added = r => r.stage === sourceRow.stage && r.room === sourceRow.room;
  const result = await build({ root: f.root });
  assertRoomProjection(f.root, result.catalog); assertRequiredRooms(result.catalog);
  assert.deepEqual(result.catalog.rooms.find(added), sourceRow);
  const out = path.join(f.root, 'derived');
  writeOutputs(result, out, compareOutputs(result, out));
  assert.deepEqual(compareOutputs(await build({ root: f.root }), out), []);
  for (const mutate of [
    c => c.rooms.splice(c.rooms.findIndex(added), 1),
    c => c.rooms.push({ ...sourceRow }),
    c => { c.rooms.find(added).profile = 'riot'; },
    c => { c.rooms.find(added).url = 'flashswf/backgrounds/wrong.swf'; }
  ]) {
    const broken = structuredClone(result.catalog); mutate(broken);
    assert.throws(() => assertRoomProjection(f.root, broken), /duplicate|differs|missing/);
  }
  const missingRequired = structuredClone(result.catalog);
  missingRequired.rooms = missingRequired.rooms.filter(r => !(r.stage === '深入禁区' && r.room === 3));
  assert.throws(() => assertRequiredRooms(missingRequired), /historical required binding/);
}));
test('authoring: additional-room missing and duplicate profile tags remain rejected', withProjectFixture(async f => {
  const file = 'data/stages/地下2层/深入禁区.xml';
  const original = fs.readFileSync(path.join(f.root, file));
  configureAdditionalRoom(f, '<Foreground>missing-profile</Foreground>');
  await assert.rejects(build({ root: f.root }), expected('MISSING_PROFILE'));
  write(f.root, file, original);
  configureAdditionalRoom(f, '<Foreground>overpass</Foreground><Foreground>overpass</Foreground>');
  await assert.rejects(build({ root: f.root }), expected('INVALID_STAGE_XML'));
}));
test('authoring: editable legacy colors may evolve while stale or corrupted atlas pixels fail', withProjectFixture(async f => {
  const before = await build({ root: f.root }), out = path.join(f.root, 'derived');
  writeOutputs(before, out, compareOutputs(before, out));
  const file = f.source.atlas.legacySvg, original = fs.readFileSync(path.join(f.root, file), 'utf8');
  const edited = original.replace(/#[0-9a-fA-F]{6}/, color => color.toLowerCase() === '#215f93' ? '#931521' : '#215f93');
  assert.notEqual(edited, original, 'color authoring fixture must change real SVG input'); write(f.root, file, edited);
  const after = await build({ root: f.root });
  assert.equal(await assertLegacyRaster(f.root, after), false, 'changed art must not be treated as the historical sample');
  assert.ok(compareOutputs(after, out).some(c => c.path === 'atlas.png' && c.action === 'update'));
  writeOutputs(after, out, compareOutputs(after, out)); assert.deepEqual(compareOutputs(await build({ root: f.root }), out), []);
  const { data, info } = await sharp(after.outputs.get('atlas.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const opaque = data.findIndex((n, i) => i % 4 === 3 && n > 0);
  assert.ok(opaque >= 3, 'raster negative control needs a visible source pixel'); data[opaque - 3] ^= 255;
  const broken = { ...after, outputs: new Map(after.outputs) };
  broken.outputs.set('atlas.png', await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer());
  await assert.rejects(assertLegacyRaster(f.root, broken), /differs from its current SVG source/);
}));
