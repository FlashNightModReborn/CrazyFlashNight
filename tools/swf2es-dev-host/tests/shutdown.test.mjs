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
