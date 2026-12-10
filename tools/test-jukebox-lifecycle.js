'use strict';
// Execute the production AS2 method bodies after type erasure. This is a cloud
// logic oracle, not CS6 compilation, AVM1 execution or an XMLSocket/device test.
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { functionBody, eraseTypes } = require('./cf6-soldier-assets/offline/as2-source');
const root = path.resolve(__dirname, '..');
const sourceRef = process.argv.includes('--source-ref')
  ? process.argv[process.argv.indexOf('--source-ref') + 1] : null;
const audioRoot = 'scripts/类定义/org/flashNight/arki/audio/';
const session = '01234567-89ab-4cde-8f01-23456789abcd';
function read(relative) {
  return (sourceRef ? cp.execFileSync('git', ['show', sourceRef + ':' + relative], { cwd: root })
    : fs.readFileSync(path.join(root, relative))).toString('utf8').replace(/^\uFEFF/, '');
}

function loadClass(context, name, testSuite = false) {
  const relative = audioRoot + (testSuite ? 'test/' : '') + name + '.as';
  const source = testSuite ? fs.readFileSync(path.join(root, relative), 'utf8') : read(relative);
  const definitions = source.replace(/\b(?:public|private)\s+(static\s+)?function\s+(\w+)\s*\(/g,
    (_, flag, method) => '\n' + method + '=function(');
  const methods = [...source.matchAll(/\b(?:public|private)\s+(static\s+)?function\s+(\w+)\s*\(/g)];
  const fields = [...source.matchAll(/(?:public|private)\s+(static\s+)?var\s+(\w+)\s*:\s*\w+\s*(?:=\s*([^;]+))?;/g)];
  let script = 'var ' + name + 'Members=Object.create(null);var ' + name + '=function(){';
  script += fields.filter(x => !x[1]).map(x => 'this.' + x[2] + '=' + (x[3] || 'undefined') + ';').join('');
  if (methods.some(x => x[2] === name)) script += name + '.prototype.__init.apply(this,arguments);';
  script += '};\n';
  script += fields.filter(x => x[1]).map(x => name + '.' + x[2] + '=' + (x[3] || 'undefined') + ';').join('\n');
  for (const member of [...fields.filter(x => x[1]), ...methods.filter(x => x[1])]) {
    script += 'Object.defineProperty(' + name + 'Members,' + JSON.stringify(member[2]) + ',{get:function(){return ' + name + '.' + member[2] + ';},set:function(v){' + name + '.' + member[2] + '=v;}});';
  }
  for (const method of methods) {
    const fn = eraseTypes(functionBody(definitions, method[2]), ['SoundEffectManager','BaseXMLLoader']);
    const open = fn.indexOf('{');
    const wrapped = fn.slice(0, open + 1) + 'with(' + name + 'Members){' + (method[1] ? '' : 'with(this){')
      + fn.slice(open + 1, -1) + (method[1] ? '}' : '}}') + '}';
    script += name + (method[1] ? '.' : '.prototype.') + (method[2] === name ? '__init' : method[2]) + '=' + wrapped + ';\n';
  }
  vm.runInContext(script, context, { filename: audioRoot + name + '.as' });
}

function fixture(tracks) {
  const tasks = [], states = [], traceLines = [];
  const math = Object.create(Math);
  math.random = () => 0.99; // deterministically exposes a final unavailable row
  const context = vm.createContext({ Math: math, trace: value => traceLines.push(String(value)), isNaN, isFinite,
    BaseXMLLoader: function () { this.load = function () {}; },
    org: { flashNight: { arki: { render: { FrameBroadcaster: { pushUiState: x => states.push(x) } } } } },
    _root: { 帧计时器: { 移除任务() {}, 添加单次任务() { return 1; } } } });
  loadClass(context, 'AudioBridge');
  loadClass(context, 'SoundEffectManager');
  const manager = new context.SoundEffectManager();
  context._root.soundEffectManager = manager;
  context.AudioBridge._resetForTests();
  context.AudioBridge._setTransportForTests({ isSocketConnected: true,
    sendTaskToNode(task, payload) { tasks.push(payload); return task === 'audio'; } });
  function ready(generation = '1', device = '1', sessionId = session) {
    assert.equal(context.AudioBridge.handleAudioReady({ task: 'audio_ready', wireRevision: 2,
      audioSessionId: sessionId, audioReadyGeneration: generation, deviceGeneration: device,
      loaded: 1, failed: 0, overrides: 0, capabilityDigest: 'a'.repeat(64) }), true);
  }
  ready();
  manager.mergeCatalog({ tracks: tracks.map(([title, availability = 'available', album = 'album']) => ({
    title, url: 'sounds/' + album + '/' + title + '.mp3', album, availability,
    reason: availability === 'available' ? 'compatible_signal_present' : 'not_ready', weight: 100
  })) });
  function ack(request = tasks.at(-1)) {
    const tuple = context.AudioBridge._snapshotForTests();
    assert.equal(context.AudioBridge.handleBgmResult({ wireRevision: 2, requestId: request.requestId,
      audioSessionId: request.audioSessionId, audioReadyGeneration: request.audioReadyGeneration,
      deviceGeneration: tuple.deviceGeneration, operation: request.operation, completionState: 'started',
      category: 'ok', stage: 'native_start', nativeCode: 0, hresult: 0, decoderBackend: 'builtin',
      messageKey: 'audio.bgm.result' }), true);
    return request;
  }
  function play(title, mode = 'albumLoop') {
    manager.setPlayMode(mode);
    manager.jukeboxPlay(title);
    return ack();
  }
  function end(request, extra) {
    const tuple = context.AudioBridge._snapshotForTests();
    manager.jukeboxTrackEnd({ task: 'cmd', action: 'jukeboxTrackEnd', requestId: request.requestId,
      audioSessionId: tuple.audioSessionId, audioReadyGeneration: tuple.audioReadyGeneration,
      deviceGeneration: tuple.deviceGeneration, ...extra });
  }
  return { manager, context, tasks, states, traceLines, ack, play, end, ready };
}

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
test('albumLoop selects currently qualified rows only', () => {
  const f = fixture([['first'], ['good'], ['grey', 'unavailable']]);
  const request = f.play('first');
  f.end(request);
  assert.match(f.tasks.at(-1).path, /\/good\.mp3$/);
});
test('all-grey album restores suppressed default BGM', () => {
  const f = fixture([['first'], ['grey', 'unavailable'], ['default', 'available', 'base']]);
  f.manager.playBGMWithSource('default', 'scene', true, null); f.ack();
  const request = f.play('first');
  f.manager.updateCatalog({ added: [{title: 'first', availability: 'unavailable', reason: 'not_ready'}] });
  f.end(request);
  assert.match(f.tasks.at(-1).path, /\/default\.mp3$/);
  assert.equal(f.manager._jukeboxActive, false);
});
test('qualification-only increment changes the next choice without rebuilding album metadata', () => {
  const f = fixture([['first'], ['restored', 'unavailable'], ['grey', 'unavailable']]);
  const request = f.play('first');
  f.manager.updateCatalog({ added: [{title:'restored', availability:'available', reason:'compatible_signal_present'}] });
  f.end(request);
  assert.match(f.tasks.at(-1).path, /\/restored\.mp3$/);
});
test('playOnce returns to default even when both use the same URL', () => {
  const f = fixture([['same']]);
  const request = f.play('same', 'playOnce');
  f.manager._suppressedScene = {type: 'single', title: 'same', loop: true};
  f.end(request);
  assert.equal(f.tasks.filter(x => x.operation === 'play').length, 2);
  assert.equal(f.tasks.at(-1).loop, true);
});
test('singleLoop ignores a natural-end notification', () => {
  const f = fixture([['first'], ['second']]);
  const request = f.play('first', 'singleLoop'), before = f.tasks.length;
  f.end(request);
  assert.equal(f.tasks.length, before);
});
test('one available track may repeat with a new actual playback request', () => {
  const f = fixture([['first'], ['grey', 'unavailable']]);
  const request = f.play('first');
  f.end(request);
  assert.notEqual(f.tasks.at(-1).requestId, request.requestId);
  assert.match(f.tasks.at(-1).path, /\/first\.mp3$/);
});
test('duplicate EOF cannot advance a pending replacement', () => {
  const f = fixture([['first'], ['second']]);
  const request = f.play('first');
  f.end(request); const count = f.tasks.length;
  f.end(request);
  assert.equal(f.tasks.length, count);
});
test('late EOF cannot advance a newly started request', () => {
  const f = fixture([['first'], ['second']]);
  const request = f.play('first');
  f.play('second'); const count = f.tasks.length;
  f.end(request);
  assert.equal(f.tasks.length, count);
});
test('old and malformed runtime tuples cannot switch tracks', () => {
  const f = fixture([['first'], ['second']]);
  const request = f.play('first'), before = f.tasks.length;
  for (const extra of [{audioSessionId:'foreign'}, {audioReadyGeneration:'0'}, {deviceGeneration:'2'},
    {audioReadyGeneration:1}, {requestId:'foreign'}, {extra:true}]) f.end(request, extra);
  assert.equal(f.tasks.length, before);
});
test('device recovery retains provenance and only current-tuple EOF can complete it', () => {
  const f = fixture([['first'], ['second']]);
  const request = f.play('first');
  assert.equal(f.context.AudioBridge.handleAudioUnavailable({task:'audio_unavailable', wireRevision:2,
    audioSessionId:session, audioReadyGeneration:'2', deviceGeneration:'2',
    category:'device_unavailable', messageKey:'audio.device_unavailable'}), true);
  const count = f.tasks.length;
  f.end(request); assert.equal(f.tasks.length, count);
  f.ready('2','2');
  f.end(request, {audioReadyGeneration:'1', deviceGeneration:'1'}); assert.equal(f.tasks.length, count);
  f.end(request); assert.equal(f.tasks.length, count + 1);
});
test('manual jukebox stop invalidates any later EOF', () => {
  const f = fixture([['first'], ['second']]);
  const request = f.play('first');
  f.manager.jukeboxStop(); const count = f.tasks.length;
  f.end(request); assert.equal(f.tasks.length, count);
});
test('stage BGM that suppresses jukebox cannot advance its album', () => {
  const f = fixture([['first'], ['second'], ['stage', 'available', 'base']]);
  f.play('first');
  f.manager.playBGMWithSource('stage', 'stage', false, null); const request = f.ack();
  const count = f.tasks.length;
  f.end(request); assert.equal(f.tasks.length, count);
});
test('same-URL source handoff keeps playback identity and applies the new loop mode', () => {
  const f = fixture([['first'], ['second']]);
  f.manager.playBGMWithSource('first', 'scene', true, null); const request = f.ack();
  f.manager.setPlayMode('albumLoop'); f.manager.jukeboxPlay('first');
  assert.equal(f.tasks.at(-1).operation, 'set_loop');
  assert.equal(f.tasks.at(-1).loop, false);
  f.end(request);
  assert.match(f.tasks.at(-1).path, /\/second\.mp3$/);
});
test('pending same-URL scene play can be superseded by a jukebox request', () => {
  const f = fixture([['first'], ['second']]);
  f.manager.playBGMWithSource('first', 'scene', true, null);
  const oldRequest = f.tasks.at(-1);
  f.manager.setPlayMode('albumLoop'); f.manager.jukeboxPlay('first');
  const newRequest = f.tasks.at(-1);
  assert.notEqual(newRequest.requestId, oldRequest.requestId);
  f.ack(oldRequest); f.ack(newRequest);
  f.end(newRequest);
  assert.match(f.tasks.at(-1).path, /\/second\.mp3$/);
});
test('mode changes after device recovery reach the restored native source', () => {
  const f = fixture([['first']]);
  f.play('first');
  f.context.AudioBridge.handleAudioUnavailable({task:'audio_unavailable', wireRevision:2,
    audioSessionId:session, audioReadyGeneration:'2', deviceGeneration:'2',
    category:'device_unavailable', messageKey:'audio.device_unavailable'});
  f.ready('2','2');
  f.manager.setPlayMode('singleLoop');
  assert.equal(f.tasks.at(-1).operation, 'set_loop');
  assert.equal(f.tasks.at(-1).loop, true);
  assert.equal(f.tasks.at(-1).audioReadyGeneration, '2');
});
test('shared album index still contains unqualified metadata for scene callers', () => {
  const f = fixture([['scene', 'unavailable', 'base']]);
  assert.equal(f.manager._albumIndex.base.length, 1);
  f.manager.playAlbumBGM('base', 'scene', true, null);
  assert.match(f.tasks.at(-1).path, /\/scene\.mp3$/);
  const xml = read('sounds/bgm_list.xml');
  assert.match(xml, /<sequence id="base1-random" mode="random">/);
});
test('same-URL default restores its loop after a jukebox mode change', () => {
  const f = fixture([['same']]);
  f.manager.playBGMWithSource('same', 'scene', true, null); f.ack();
  f.manager.setPlayMode('singleLoop'); f.manager.jukeboxPlay('same');
  f.manager.setPlayMode('albumLoop');
  assert.equal(f.tasks.at(-1).loop, false);
  f.manager.jukeboxStop();
  assert.equal(f.tasks.at(-1).operation, 'set_loop');
  assert.equal(f.tasks.at(-1).loop, true);
});
test('mode chosen while unavailable is applied once after same-session recovery', () => {
  const f = fixture([['first']]); f.play('first');
  f.context.AudioBridge.handleAudioUnavailable({task:'audio_unavailable', wireRevision:2,
    audioSessionId:session, audioReadyGeneration:'2', deviceGeneration:'2',
    category:'device_unavailable', messageKey:'audio.device_unavailable'});
  const count = f.tasks.length;
  f.manager.setPlayMode('singleLoop'); assert.equal(f.tasks.length, count);
  f.ready('2','2');
  assert.equal(f.tasks.at(-1).operation, 'set_loop');
  assert.equal(f.tasks.at(-1).loop, true);
  assert.equal(f.tasks.at(-1).audioReadyGeneration, '2');
  f.ready('2','2'); assert.equal(f.tasks.length, count + 1);
});
test('new audio session cannot apply a retained old-session mode', () => {
  const f = fixture([['first']]); f.play('first');
  f.context.AudioBridge.onTransportDisconnected();
  f.manager.setPlayMode('singleLoop');
  const count = f.tasks.length;
  f.ready('1','1','12345678-9abc-4def-8012-3456789abcde');
  assert.equal(f.tasks.length, count);
  assert.equal(f.manager._confirmedBgmPlayback, null);
});
test('a delayed play acknowledgement cannot overwrite a newer loop mode', () => {
  const f = fixture([['first']]);
  f.manager.setPlayMode('albumLoop'); f.manager.jukeboxPlay('first');
  const request = f.tasks.at(-1);
  f.manager.setPlayMode('singleLoop'); f.ack(request);
  assert.equal(f.manager._currentLoop, true);
  assert.equal(f.tasks.at(-1).operation, 'set_loop');
  assert.equal(f.tasks.at(-1).loop, true);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log('PASS ' + name); }
  catch (error) { failed++; console.error('FAIL ' + name + '\n' + error.stack); }
}
console.log(JSON.stringify({ source: sourceRef || 'working-tree', evidence: 'AS2 source-body oracle',
  total: tests.length, passed: tests.length - failed, failed }));
const nativeSuite = fixture([['unused']]);
loadClass(nativeSuite.context, 'JukeboxLifecycleTest', true);
nativeSuite.context.JukeboxLifecycleTest.runAllTests();
for (const line of nativeSuite.traceLines.filter(x => x.includes('JukeboxLifecycleTest Tests') || x.startsWith('[FAIL]'))) console.log(line);
const nativePassed = nativeSuite.traceLines.includes('JukeboxLifecycleTest Tests Passed: 29')
  && nativeSuite.traceLines.includes('JukeboxLifecycleTest Tests Failed: 0');
if (failed || !nativePassed) process.exitCode = 1;
