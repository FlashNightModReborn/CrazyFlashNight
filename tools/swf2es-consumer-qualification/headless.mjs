#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { createCodegen } from '@swf2es/codegen';
import { Avm1, Player, canvasFonts } from '@swf2es/player';
import { cpuDrawer } from '@swf2es/player/cpu';
import { precompiledModules } from '@swf2es/player-hosts/precompiled';
import { playInNode } from '@swf2es/player-hosts/node-play';
import { assertInstalledVersion, hash, loadCorpus, same, sourceIdentity } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), require = createRequire(import.meta.url);
const { values } = parseArgs({ options: { cache: { type: 'string' }, out: { type: 'string' } } });
if (!values.cache || !values.out) throw new Error('Use --cache <synthetic-cache> --out <report.json>');
const out = path.dirname(path.resolve(values.out));
await assertInstalledVersion('@swf2es/player', '0.1.66'); await assertInstalledVersion('@swf2es/codegen', '0.1.66');
await fs.mkdir(out, { recursive: true });
const manifest = JSON.parse(await fs.readFile(path.join(here, 'corpus-manifest.json')));
const fixture = (await loadCorpus(values.cache, manifest)).find(c => c.id === '09-stroke/stroke');
const bytes = fixture.files.get('/main.swf');
const wasm = await WebAssembly.compile(await fs.readFile(require.resolve('@swf2es/codegen/codegen.wasm')));
const report = { schema: 1, kind: 'Node-CPU-AVM1-slice', version: '0.1.66', node: process.version, platform: process.platform,
  toolIdentity: await sourceIdentity(['headless.mjs', 'lib.mjs']),
  inputSha256: fixture.inputSha256, lockSha256: hash(await fs.readFile(path.join(here, 'package-lock.json'))),
  evidence: 'Executed stock npm AVM1, CPU drawer and low-level scripting API using unmodified reviewed synthetic SWF bytes.',
  limitations: ['Mask/font objects are made through pinned AVM1 scripting API after SWF startup; not newly compiled CS6 assets', 'Historical FP oracle covers original stroke trace only', 'Font provider uses local installed fonts; Chinese typography/Windows not qualified', 'Storage probe uses isolated RAM provider to test API semantics; never proves durable storage', 'No real MP3 or audio-device playback'], checks: [], captures: [], aot: null };
const add = (id, condition, observed, extra = {}) => report.checks.push({ id, status: condition ? 'PASS' : 'FAIL', observed, ...extra });

// Exercise the published high-level manual host too. Its frames counter starts
// at zero after ready; it counts requested steps, not ready's first-frame work.
{
  const drawer = cpuDrawer();
  const play = playInNode(new Uint8Array(bytes), { url: 'https://fixture.test/stroke/main.swf', manual: true,
    collectGarbage: false, drawer, trace: () => {}, fetch: async () => ({ status: 404, headers: [], bytes: null }) });
  try {
    await play.ready; const readyFrames = play.frames;
    await play.step(3); const frame = drawer.render(play.player, { transparent: true });
    const frames = play.frames; play.stop(); const exitCode = await play.exited;
    add('published-Node-manual-step-and-drawer', readyFrames === 0 && frames === 3 && frame && !frame.missingDeviceText && exitCode === 0,
      { readyFrames, requestedSteps: 3, frames, exitCode, rgbaBytes: frame?.pixels.byteLength });
  } finally { play.stop(); drawer.destroy(); }
}

async function open(options = {}) {
  const codegen = await createCodegen(wasm), lines = [], requests = [], errors = [];
  const avm = new Avm1(codegen, { url: 'https://fixture.test/stroke/main.swf', base: 'https://fixture.test/stroke/main.swf',
    realTime: null, audio: null, fileHost: null, navigate: null, capture: null,
    print: line => lines.push(line), onUncaught: e => errors.push(String(e)),
    fetch: async req => { requests.push(req.url); return { status: 404, headers: [], bytes: null }; },
    storage: { get: () => null, set: () => { throw Error('No storage granted'); }, remove: () => { throw Error('No storage granted'); } }, ...options });
  const player = new Player(new Uint8Array(bytes), null, avm);
  try { await player.start(); } catch (e) { player.destroy(); throw e; }
  const get = (target, key) => avm.external.getMember(target, key, v => v);
  const call = (target, key, args = []) => avm.external.invoke(get(target, key), target, args, 0);
  return { codegen, avm, player, lines, requests, errors, get, call, root: avm.faceOf(avm.root) };
}

// Real drawing, with the missing-font provider as a required negative control.
let createCanvas;
try { ({ createCanvas } = await import('@napi-rs/canvas')); }
catch (e) { report.checks.push({ id: 'device-font-provider-installed', status: 'BLOCKED', reason: String(e).split('\n')[0] }); }
if (createCanvas) {
  report.deviceFontProvider = { canvasVersion: '0.1.100', requestedFamily: 'DejaVu Sans' };
  try {
    const match = (await promisify(execFile)('fc-match', ['-f', '%{file}', 'DejaVu Sans'], { timeout: 5000 })).stdout.trim();
    report.deviceFontProvider.font = { filename: path.basename(match), sha256: hash(await fs.readFile(match)) };
  } catch { report.deviceFontProvider.fontIdentity = 'NOT RUN: platform has no fontconfig identity lookup'; }
}
for (const fonts of [false, true]) {
  if (fonts && !createCanvas) continue;
  const drawer = cpuDrawer(), vm = await open({ deviceFonts: fonts ? canvasFonts(createCanvas) : undefined });
  vm.avm.drawer = drawer;
  try {
    const { avm, root, call, player } = vm;
    const box = call(root, 'createEmptyMovieClip', ['box', 10]);
    const mask = call(root, 'createEmptyMovieClip', ['mask', 11]);
    for (const [clip, width] of [[box, 40], [mask, 20]]) {
      call(clip, 'beginFill', [0xff0000, 100]); call(clip, 'moveTo', [60, 60]);
      for (const xy of [[60 + width, 60], [60 + width, 100], [60, 100], [60, 60]]) call(clip, 'lineTo', xy);
      call(clip, 'endFill');
    }
    const maskAccepted = call(box, 'setMask', [mask]);
    const text = avm.faceOf(avm.createTextField(avm.root, 'deviceText', 12, [5, 110, 260, 45]));
    const format = avm.external.construct('TextFormat', ['DejaVu Sans', 18, 0x00ff00]);
    call(text, 'setNewTextFormat', [format]); avm.external.setMember(text, 'text', 'AVM1 ABC');
    player.tick();
    const started = performance.now(), frame = drawer.render(player, { transparent: true });
    if (!frame) { add(`cpu-render-fonts-${fonts}`, false, { refused: drawer.refused, unsupported: drawer.unsupported }); continue; }
    const renderMs = performance.now() - started;
    const inside = frame.pixels[65 * frame.width + 65], outside = frame.pixels[65 * frame.width + 85];
    const textPixels = frame.pixels.slice(110 * frame.width).filter(p => (p >>> 24) > 0).length;
    const png = frame.png(), filename = fonts ? 'cpu-mask-device-fonts.png' : 'cpu-missing-font-negative.png';
    await fs.writeFile(path.join(out, filename), png);
    report.captures.push({ file: filename, sha256: hash(png), width: frame.width, height: frame.height, renderMs,
      missingDeviceText: frame.missingDeviceText, unsupported: drawer.unsupported, refused: drawer.refused, textPixels });
    add(`mask-real-pixels-fonts-${fonts}`, maskAccepted === true && inside === 0xffff0000 && outside === 0, { maskAccepted, inside, outside });
    if (fonts) add('device-text-real-provider', !frame.missingDeviceText && drawer.unsupported === 0 && textPixels > 0, { textPixels, missingDeviceText: frame.missingDeviceText });
    else add('missing-font-negative-detected', frame.missingDeviceText && drawer.unsupported > 0 && textPixels === 0, { textPixels, missingDeviceText: frame.missingDeviceText }, { renderQualification: 'FAIL', reason: 'Intentionally absent provider must not qualify as a complete image' });
  } finally { vm.player.destroy(); drawer.destroy(); }
}

// Hook observation must call the original exactly once; prove the negative too.
{
  const vm = await open(), { avm, player, root, call, lines } = vm;
  try {
    let hookCalls = 0;
    const at = lines.length;
    call(root, 'note', ['same']);
    const noHook = lines.slice(at), directStart = performance.now();
    for (let i = 0; i < 1000; i++) call(root, 'note', ['probe']);
    const noHookMs = performance.now() - directStart;
    const off = avm.external.hook(root, 'note', (_self, args, original) => { hookCalls++; return original(args); });
    const second = lines.length;
    call(root, 'note', ['same']);
    const withHook = lines.slice(second), hookStart = performance.now();
    for (let i = 0; i < 1000; i++) call(root, 'note', ['probe']);
    const hookMs = performance.now() - hookStart;
    off(); call(root, 'note', ['after-off']);
    add('hook-preserves-call-and-unsubscribes', same(noHook, withHook) && hookCalls === 1001 && lines.at(-1) === 'after-off', { hookCalls, noHookMs, hookMs, iterations: 1000 });
    const dropped = avm.external.hook(root, 'note', () => undefined), before = lines.length;
    call(root, 'note', ['must-be-detected']); dropped();
    add('hook-negative-detects-suppressed-original', lines.length === before, { suppressedTraceDetected: lines.length === before });
    player.destroy(); const ended = lines.length; call(root, 'note', ['late']);
    add('destroy-prevents-late-script-execution', lines.length === ended, { traceCountChanged: lines.length !== ended });
  } finally { if (!player.destroyed) player.destroy(); }
}

// AVM1 loadSound is an actual empty native in this release. An XML load proves
// that the same explicit fetch host would have observed a request.
{
  const vm = await open();
  try {
    const sound = vm.avm.external.construct('Sound', []);
    const loadSoundReturn = vm.call(sound, 'loadSound', ['missing.mp3', true]);
    await vm.avm.settled(); for (let i = 0; i < 10; i++) vm.player.tick();
    const soundRequests = [...vm.requests];
    const xml = vm.avm.external.construct('XML', []);
    vm.call(xml, 'load', ['network-control.xml']); await vm.avm.settled(); vm.player.tick();
    add('fetch-observer-positive-control', vm.requests.some(r => r.endsWith('/network-control.xml')), { observedRequestCount: vm.requests.length });
    add('AVM1-Sound-loadSound-fetches-audio', soundRequests.length > 0, { returnType: typeof loadSoundReturn, soundRequests: soundRequests.length }, { knownFailure: true, firstDifference: 'No fetch request or decoder work after loadSound; XML control does request', source: 'packages/player/src/avm1/globals/Sound.ts loadSound empty native at v0.1.66' });
  } finally { vm.player.destroy(); }
}

// A real SharedObject API, over an explicitly non-durable isolated test provider.
async function storageProbe(mode) {
  const map = new Map(), calls = { get: 0, set: 0, remove: 0 }; let readFailed = false;
  const storage = {
    get(key) { calls.get++; if (mode.startsWith('read-denied')) { readFailed = true; throw Error('injected first read denial'); } return map.get(key) || null; },
    set(key, value) { calls.set++; if (mode === 'quota' || mode === 'read-denied-latched' && readFailed) throw Error('injected refusal'); map.set(key, value.slice()); },
    remove(key) { calls.remove++; if (mode === 'read-denied-latched' && readFailed) throw Error('latched refusal'); map.delete(key); },
  };
  let vm = await open({ storage }), flush, emptyFlush, clearBytes, readBack;
  try {
    const so = vm.call(vm.get(vm.avm.realm.global, 'SharedObject'), 'getLocal', ['probe']);
    const data = vm.get(so, 'data');
    emptyFlush = vm.call(so, 'flush');
    vm.avm.external.setMember(data, 'n', 42); flush = vm.call(so, 'flush');
  } finally { vm.player.destroy(); }
  if (mode === 'normal') {
    vm = await open({ storage });
    try {
      const so = vm.call(vm.get(vm.avm.realm.global, 'SharedObject'), 'getLocal', ['probe']);
      readBack = vm.get(vm.get(so, 'data'), 'n'); vm.call(so, 'clear'); clearBytes = map.size;
    } finally { vm.player.destroy(); }
  }
  return { mode, flush, emptyFlush, calls, bytes: [...map.values()].reduce((n, b) => n + b.length, 0), readBack, clearBytes };
}
for (const mode of ['normal', 'quota', 'read-denied', 'read-denied-latched']) {
  const observation = await storageProbe(mode);
  if (mode === 'normal') add('SharedObject-roundtrip-clear-isolated-RAM', observation.flush === true && observation.readBack === 42 && observation.clearBytes === 0, observation);
  if (mode === 'quota') add('SharedObject-quota-does-not-ack-write', observation.flush === false && observation.bytes === 0, observation);
  if (mode === 'read-denied') add('SharedObject-read-failure-must-not-become-empty-success', observation.flush === false, observation,
    { knownFailure: true, firstDifference: 'getLocal catches provider read failure; later successful set acknowledges a fresh empty object. Production provider must latch read failure.' });
  if (mode === 'read-denied-latched') add('SharedObject-provider-failure-latch-refuses-overwrite', observation.flush === false && observation.bytes === 0, observation);
}

// Minimal Node AOT execution: same hash, no ActionScript JIT calls; a missing
// cache is the control. Browser strict-CSP closure remains the stage runner's gate.
{
  const aotDir = path.join(out, 'headless-aot');
  const cli = path.join(path.dirname(require.resolve('@swf2es/cli')), 'main.js');
  const built = await promisify(execFile)(process.execPath, [cli, path.join(path.resolve(values.cache), fixture.archive, 'cases', fixture.name, 'main.swf'), '-o', aotDir], { timeout: 30000 });
  const builtManifest = JSON.parse(await fs.readFile(path.join(aotDir, 'manifest.json')));
  const cache = precompiledModules(pathToFileURL(path.join(aotDir, 'manifest.json')), { importModules: true, read: url => fs.readFile(url, 'utf8') });
  const aot = await open({ moduleCache: cache }), jit = await open();
  try {
    const compiled = { aot: aot.codegen.heldActions(), jit: jit.codegen.heldActions() };
    add('node-AOT-versus-JIT-executes-same-trace', same(aot.lines, jit.lines) && compiled.aot.held === 0 && compiled.jit.held > 0, { compiled, trace: aot.lines });
    report.aot = { manifest: builtManifest, buildLog: built.stdout.trim(), qualification: 'Node synthetic only; strict browser CSP and full dynamic closure are separate gates' };
  } finally { aot.player.destroy(); jit.player.destroy(); }
}

report.summary = { PASS: report.checks.filter(c => c.status === 'PASS').length, FAIL: report.checks.filter(c => c.status === 'FAIL').length, BLOCKED: report.checks.filter(c => c.status === 'BLOCKED').length };
await fs.writeFile(values.out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ report: path.resolve(values.out), ...report.summary }));
process.exitCode = report.summary.FAIL ? 1 : report.summary.BLOCKED ? 2 : 0;
