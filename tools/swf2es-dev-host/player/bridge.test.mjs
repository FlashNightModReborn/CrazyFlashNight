import test from 'node:test';
import assert from 'node:assert/strict';
import { blockedCategory, MOVIE_URL, ROOT, resourcePath, assetHost, socketBridge, sharedStorage, encode, decode } from './bridge.mjs';
import { pointerBridge, mapPoint } from './pointer.mjs';

import { fittedScale, samplesFor } from './presentation.mjs';

test('raster size follows physical fitted bounds while the input stage stays fixed', () => {
  const fit = (w, h, limit) => {
    const scale = fittedScale(w, h, limit);
    return [Math.round(1024 * scale), Math.round(576 * scale)];
  };
  assert.deepEqual(fit(2160, 1334), [2160, 1215]);
  assert.deepEqual(fit(1600, 900), [1600, 900]);
  assert.deepEqual(fit(1920, 720), [1280, 720]);
  assert.deepEqual(fit(3840, 2160, 2), [2048, 1152]);
  assert.deepEqual(fit(800, 450), [800, 450]);
  assert.equal(fittedScale(0, 576), null);
  assert.equal(fittedScale(1024, 0), null);
});

test('AVM1 quality drives requested anti-aliasing', () => {
  assert.deepEqual(['LOW', 'MEDIUM', 'HIGH', 'BEST'].map(samplesFor), [1, 2, 4, 4]);
});

const stats = () => ({ loaded: 0, bytes: 0, missing: 0, blocked: 0, connected: 0, sent: 0, received: 0 });
test('virtual local paths keep URI boundaries and isolate bootstrap variables', () => {
  assert.deepEqual(new URL(MOVIE_URL).searchParams.get('cf7R1PassiveInput'), '1');
  assert.equal(resourcePath(MOVIE_URL), '/res/CRAZYFLASHER7MercenaryEmpire.swf');
  assert.equal(resourcePath(ROOT + 'data/甲 乙/1%20b.xml?cache=2'), '/res/data/%E7%94%B2%20%E4%B9%99/1%20b.xml');
  for (const bad of ['http://localhost/logBatch', 'https://invalid.invalid/a.swf', ROOT + '../escape.xml',
    ROOT + 'x/%2e%2E/y.xml', ROOT + '%2F/a.xml', ROOT + 'data%5cx.xml', ROOT + 'a.bat', ROOT + 'a%00.xml',
    ROOT + '%ZZ.xml', ROOT + 'x:/bad.xml', ROOT + '/data/x.xml']) {
    assert.equal(resourcePath(bad), null, bad);
  }
});

test('legacy catalogs normalize literal separators within the admitted virtual tree', () => {
  for (const key of ['flashswf\\levels\\地图-同盟通路.swf', 'flashswf\\arts\\new\\阿特拉斯素材.swf']) {
    assert.equal(resourcePath(ROOT + key), '/res/' + key.split('\\').map(encodeURIComponent).join('/'));
  }
  assert.equal(resourcePath('file:///C:/sounds/cfx/chaos_fire.swf'), '/res/sounds/cfx/chaos_fire.swf');
  for (const bad of [ROOT + 'flashswf\\..\\saves\\slot.json', ROOT + 'flashswf\\%2E%2e\\x.swf',
    ROOT + 'flashswf\\%5cfoo.swf', ROOT + 'flashswf\\\\x.swf', 'file:///C:/sounds/../saves/a.json',
    'file:///C:/saves/a.json', 'file:///C:/sounds-other/a.swf']) assert.equal(resourcePath(bad), null);
});

test('only successful descriptor responses admit a local endpoint', async () => {
  const calls = [], ports = [], failures = [], counts = stats();
  const text = new TextEncoder();
  const fetch = assetHost(async path => {
    calls.push(path);
    return path.endsWith('ports.json') ? text.encode(calls.length === 1 ? '{"httpPort":123,"socketPort":567}' : '{}') : null;
  }, { allow: port => ports.push(port) }, counts, s => failures.push(s));
  const portsRequest = { method: 'GET', url: ROOT + 'launcher_ports.json' };
  const data = await fetch(portsRequest);
  assert.deepEqual(ports, [567]);
  assert.equal(data.status, 0);
  assert.equal(data.local, true);
  assert.ok(data.bytes.length > 0);
  assert.equal((await fetch(portsRequest)).bytes, null);
  assert.equal((await fetch({ ...portsRequest, method: 'POST' })).bytes, null);
  assert.equal((await fetch({ method: 'GET', url: 'http://localhost:123/getSocketPort' })).bytes, null);
  assert.equal((await fetch({ method: 'GET', url: ROOT + 'missing.xml' })).bytes, null);
  assert.deepEqual(ports, [567]);
  assert.equal(failures.length, 1);
  assert.equal(calls.length, 3);
  assert.equal(counts.blocked, 2);
  assert.equal(counts.missing, 2);
});

test('synchronous storage distinguishes absent, zero bytes and a long binary value', () => {
  const files = new Map();
  const storage = sharedStorage({
    Read: key => files.get(key) ?? '',
    Write: (key, value) => { files.set(key, value || '-'); return true; },
    Remove: key => files.delete(key)
  }, assert.fail);
  assert.equal(storage.get('key'), null);
  storage.set('key', new Uint8Array());
  assert.deepEqual(storage.get('key'), new Uint8Array());
  const data = Uint8Array.from({ length: 140003 }, (_, i) => i % 256);
  storage.set('key', data);
  assert.deepEqual(storage.get('key'), data);
  storage.remove('key');
  assert.equal(storage.get('key'), null);
});

test('storage failures are reported once per request and never retried by the bridge', () => {
  const failures = [];
  let writes = 0;
  const s = sharedStorage({ Read: () => '?', Write: () => { writes++; return false; },
    Remove: () => { throw Error('private'); } }, op => failures.push(op));
  assert.throws(() => s.get('x'), /Isolated storage/);
  assert.throws(() => s.set('x', new Uint8Array()), /Isolated storage/);
  assert.throws(() => s.remove('x'), /Isolated storage/);
  assert.deepEqual(failures, ['Read', 'Write', 'Remove']);
  assert.equal(writes, 1);
});

test('socket bridge preserves binary NUL boundaries and rejects stale ids', () => {
  const outgoing = [], incoming = [], counts = stats();
  const s = socketBridge(x => outgoing.push(x), counts);
  const events = { open: () => incoming.push('o'), data: d => incoming.push(d), close: () => incoming.push('c'), error: () => incoming.push('e') };
  assert.throws(() => s.connect('localhost', 1924, events));
  s.allow(1924);
  assert.throws(() => s.connect('not-local', 1924, events));
  assert.throws(() => s.connect('localhost', 22, events));
  const t = s.connect('localhost', 1924, events);
  assert.equal(outgoing[0].type, 'socket-open');
  const data = new TextEncoder().encode('甲\0乙\0');
  assert.throws(() => t.send(data));
  s.receive({ type: 'socket-open', id: 1 });
  s.receive({ type: 'socket-open', id: 1 });
  t.send(data);
  assert.deepEqual(decode(outgoing[1].data), data);
  s.receive({ type: 'socket-data', id: 1, data: encode(data) });
  s.receive({ type: 'socket-close', id: 1 });
  s.receive({ type: 'socket-data', id: 1, data: encode(data) });
  t.close();
  assert.deepEqual(incoming, ['o', data, 'c']);
  const second = s.connect('127.0.0.1', 1924, events);
  s.receive({ type: 'socket-error', id: 2, error: 'private' });
  assert.equal(incoming.at(-1), 'e');
  assert.throws(() => second.send(data));
  const third = s.connect('127.0.0.1', 1924, events);
  s.destroy();
  third.close();
  assert.deepEqual(outgoing.at(-1), { type: 'socket-close', id: 3 });
  assert.throws(() => s.connect('localhost', 1924, events));
});

test('letterboxed client maps to the same stage points, including captured drags', () => {
  assert.deepEqual(mapPoint({ x: 640, y: 400, width: 1280, height: 800 }), { x: 512, y: 288 });
  assert.deepEqual(mapPoint({ x: 50, y: 40, width: 1280, height: 800 }), { x: 40, y: 0 });
  assert.deepEqual(mapPoint({ x: 0, y: -1, width: 1200, height: 576 }), { x: -88, y: -1 });
  assert.equal(mapPoint({ x: 0, y: 0, width: 0, height: 20 }), null);
});

const first = 'abcd1234deadbeef', second = '0000000000000001';
function message(serial, fields = {}) {
  return { session: first, id: (fields.session ?? first) + '-' + serial, op: 'input', seq: serial, epoch: 1,
    x: 512, y: 288, width: 1024, height: 576, flags: 1, message: 513, data: 0, ...fields };
}
const cancel = (serial, epoch = 1, session = first) => message(serial, { op: 'cancel', seq: 0, session, epoch });
test('pointer session starts with cancel, rejects stale ids, releases on loss and handles repaint', () => {
  const events = [];
  let pointer, paints = 0;
  const s = pointerBridge(() => pointer, () => Boolean(pointer && ++paints));
  assert.equal(s.receive(message(1)), false);
  assert.equal(s.receive(cancel(1)), true);
  assert.equal(s.receive(message(2, { op: 'paint', epoch: 0, seq: 0 })), false);
  pointer = { handle: (t, p) => events.push([t, p.button, p.canceled]) };
  assert.equal(s.receive(message(3)), true);
  assert.equal(s.receive(message(4, { seq: 3 })), false);
  assert.equal(s.receive(message(5, { message: 675 })), true);
  assert.equal(s.receive(cancel(6, 2)), true);
  assert.equal(s.receive(message(7)), false);
  assert.equal(s.receive(message(8, { epoch: 2 })), true);
  assert.equal(s.receive(message(8, { epoch: 2 })), false);
  assert.equal(s.receive(cancel(1, 1, second)), true);
  assert.equal(s.receive(cancel(9)), false);
  assert.equal(s.receive(message(2, { op: 'paint', epoch: 0, seq: 0, session: second })), true);
  assert.equal(paints, 1);
  assert.deepEqual(events.filter(e => e[0] === 'up'), [['up', 0, true], ['up', 0, true]]);
});

test('lost release and wheel use Win32 button masks and signed detents', () => {
  const ups = [], wheel = [];
  const s = pointerBridge(() => ({
    handle: (t, p) => { if (t === 'up') ups.push([p.button, p.canceled]); },
    wheel: (p, d) => wheel.push(d)
  }), () => true);
  assert.ok(s.receive(cancel(1)));
  assert.ok(s.receive(message(2, { message: 515 })));
  assert.ok(s.receive(message(3, { message: 516, flags: 3 })));
  assert.ok(s.receive(message(4, { message: 512, flags: 2 })));
  assert.ok(s.receive(message(5, { message: 517, flags: 0 })));
  assert.ok(s.receive(message(6, { message: 522, flags: 0, data: 0xff880000 })));
  assert.deepEqual(ups, [[0, true], [2, false]]);
  assert.deepEqual(wheel, [-1]);
});

test('retirement repeats its own floor without rewinding input or generating clicks', () => {
  const events = [];
  const s = pointerBridge(() => ({
    handle: (t, p) => events.push([t, p.canceled])
  }), () => true);
  assert.ok(s.receive(cancel(1)));
  assert.ok(s.receive(message(2, { epoch: 4 })));
  assert.ok(s.receive(message(3, { epoch: 4 })));
  assert.ok(s.receive(cancel(4, 2)));
  assert.ok(s.receive(cancel(5, 2)));
  assert.equal(s.receive(message(6, { epoch: 3 })), false);
  assert.ok(s.receive(message(7, { epoch: 4, message: 514, flags: 0 })));
  for (let i = 0; i < 4; i++) assert.ok(s.receive(message(8 + i, { epoch: 4, message: 523 + i })));
  assert.deepEqual(events.map(e => e[0]), ['down', 'move', 'up', 'leave', 'move', ...Array(4).fill('move')]);
  assert.equal(events[2][1], true);
});

test('diagnostic grouping never returns the request or the query string', () => {
  const f = (url,method='GET') => blockedCategory({url,method});
  assert.equal(f('http://localhost:123/test?slot=example'),'loopback');
  assert.equal(f('https://localhost.example/path'),'web');
  assert.equal(f('file:///C:/resources/a.b'),'localDenied');
  assert.equal(f('file:///E:/data/sample'),'otherFile');
  assert.equal(f('no-path','POST'),'method'); assert.equal(f(null),'invalid');
});

test('a failed visual observer cannot alter the forwarded bytes or restart a closed session', () => {
  const sent = [], seen = [];
  const s = socketBridge(m => sent.push(m), { sent: 0, connected: 0 }, (bytes, id) => {
    seen.push([id,bytes?.length]); if (bytes) bytes[0] = 0;
    throw Error('no rendering');
  });
  s.allow(1987);
  const conn = s.connect('localhost',1987,{ open() {}, close() {} });
  s.receive({ type: 'socket-open', id: 1 });
  const data = Uint8Array.of(70,0,17);
  conn.send(data);
  s.receive({ type: 'socket-close', id: 1 });
  conn.close();
  assert.equal(sent[1].data, encode(Uint8Array.of(70,0,17)));
  assert.deepEqual(seen, [[1,3],[1,undefined]]);
  assert.throws(() => conn.send(data));
});
