// node --test tools/swf2es-dev-host/tests/shutdown.test.mjs
// Run the real player teardown and storage adapter with a fake WebView port.
// No canvas, browser, movie, slot or network is opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sharedStorage } from '../player/bridge.mjs';

const source = readFileSync(new URL('../player/player.mjs', import.meta.url), 'utf8');
function body(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
}
test('no VM or storage access before the host grant, duplicate and late grants do nothing', () => {
  const init = body('let startGranted = false;', 'function receive(');
  const footer = source.slice(source.lastIndexOf("post({ type: 'player-ready'"));
  const receive = body('function receive(', 'function guardedStorage(');
  assert.doesNotMatch(footer, /\bstart\(/);
  const grants = [], calls = [];
  const context = {dead:false, closing:false, start:async()=>calls.push('start'),
    post:msg=>grants.push(msg.type),__CF7_PLAYER_VERSION__:'test'};
  runInNewContext(init + receive + footer, context);
  assert.deepEqual(grants,['player-ready']);
  assert.deepEqual(calls,[]);
  const msg = {data:{type:'start-movie'}};
  context.receive(msg);context.receive(msg);
  assert.deepEqual(calls,['start']);
  const cancelled = {...context, closing:true};
  runInNewContext(init + receive, cancelled);
  cancelled.receive(msg);
  assert.deepEqual(calls,['start']);
});

const teardown = body('function shutdown(', 'function fail(');
const adapter = body('function guardedStorage(', 'async function start(');

function fixture(host, destroy) {
  const messages = [];
  const context = {
    sharedStorage, host, messages, animation: 0, timer: 0, storageFailures: 0,
    fx: null, dead: false, closing: false, loaded: true, display: null, view: null,
    lifetime: { abort() {} }, cancelAnimationFrame() {}, clearInterval() {},
    pointer: { cancel() {} }, sockets: { destroy() {} },
    player: { setActive() {}, destroy() { destroy(context.storage); } },
    post: message => messages.push(message), error() {}, receive() {},
    port: { removeEventListener() {} }
  };
  runInNewContext(teardown + adapter + '\nthis.storage = guardedStorage(host);', context);
  return context;
}

test('stopped carries the request id once, only after the last write', () => {
  const env = fixture({ Write(key, bytes) {
    assert.equal(env.messages.length, 0);
    assert.equal(key, 'last');
    assert.equal(bytes, 'Bw==');
    return true;
  } }, storage => storage.set('last', Uint8Array.of(7)));
  env.shutdown('first');
  env.shutdown('second');
  assert.equal(env.messages.length, 1);
  assert.deepEqual({ ...env.messages[0] }, { type: 'stopped', id: 'first', ok: true, storageErrors: 0 });
});

test('an AVM1-caught storage failure during destroy cannot produce clean shutdown', () => {
  const env = fixture({ Write: () => false }, storage => {
    try { storage.set('last', Uint8Array.of(0)); } catch {}
  });
  env.shutdown('failed');
  assert.equal(env.messages[0].ok, false);
  assert.equal(env.messages[0].storageErrors, 1);
});

test('lost response fences that object against automatic destroy flush, preserves other keys', () => {
  const calls = [];
  const env = fixture({ Write(key) {
    calls.push(key);
    if (key === 'uncertain') throw Error('lost response');
    return true;
  } }, storage => {
    try { storage.set('uncertain', Uint8Array.of(2)); } catch {}
    storage.set('other', Uint8Array.of(3));
  });
  assert.throws(() => env.storage.set('uncertain', Uint8Array.of(1)));
  env.shutdown('guard');
  assert.deepEqual(calls, ['uncertain', 'other']);
  assert.equal(env.messages[0].ok, false);
});

test('a malformed read cannot turn into a new save', () => {
  let writes = 0;
  const env = fixture({ Read() { return '?'; }, Write() { writes++; return true; } },
    storage => storage.set('unknown', Uint8Array.of(7)));
  assert.throws(() => env.storage.get('unknown'));
  env.shutdown('unknown');
  assert.equal(writes, 0);
  assert.equal(env.messages[0].ok, false);
});

test('unrequested teardown has no id and destroy exceptions remain failures', () => {
  const env = fixture({}, () => { throw Error('cleanup failure'); });
  env.shutdown();
  assert.equal(env.messages[0].id, null);
  assert.equal(env.messages[0].ok, false);
});

test('teardown retires the visual observer once before destroying the player', () => {
  const events = [];
  const env = fixture({}, () => events.push('destroy'));
  env.fx = { close() { events.push('stop'); } };
  env.shutdown('close');
  env.shutdown('duplicate');
  assert.deepEqual(events, ['stop', 'destroy']);
  assert.equal(env.messages.length, 1);
  assert.equal(env.messages[0].ok, true);
});

test('shutdown drains one terminal probe before disposal even with phase profiling disabled or empty', () => {
  for (const phase of ['off', 'empty', 'rows', 'throw-post']) {
    const events = [];
    const env = fixture({}, () => events.push('destroy'));
    const counters = { total: { decodes: 2 } };
    Object.assign(env, {
      profile: phase === 'off' ? null : { drain() { return phase === 'rows' ? { type: 'phase-profile' } : null; } },
      bitmapTelemetry: { snapshot(consume) {
        assert.equal(consume, true);
        events.push('snapshot');
        return counters;
      } },
      denied: null, settings: {}, document: { hidden: false },
      steps: 5, draws: 3, innerWidth: 100, innerHeight: 50, devicePixelRatio: 1,
      canvas: {}, clock: {}, counts: {}, failures: 0, performance: { now: () => 1, timeOrigin: 1 },
      lifetime: { abort() { events.push('dispose'); } }
    });
    env.player.root = { currentFrame: 1 };
    env.post = m => {
      if (phase === 'throw-post' && m.type === 'probe') throw Error('log transport unavailable');
      env.messages.push(m);
    };
    runInNewContext(body('function reportProfile(', 'function shutdown('), env);
    env.shutdown('final');
    env.shutdown('duplicate');
    assert.deepEqual(events, ['snapshot', 'dispose', 'destroy']);
    const msgs = env.messages;
    assert.equal(msgs.at(-1).type, 'stopped');
    assert.equal(msgs.at(-1).ok, true);
    if (phase === 'throw-post') {
      assert.equal(msgs.length, 1);
    } else {
      assert.equal(msgs.length, phase === 'rows' ? 3 : 2);
      assert.equal(msgs[0].type, 'probe');
      assert.equal(msgs[0].final, true);
      assert.equal(msgs[0].bitmaps, counters);
      if (phase === 'rows') assert.equal(msgs[1].bitmaps, counters);
    }
  }
});
