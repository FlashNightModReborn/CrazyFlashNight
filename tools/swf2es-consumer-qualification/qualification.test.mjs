import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decodeImage } from '@swf2es/native/image';
import { readCatalog, verifyTimeline } from '../stage-motion/catalog.mjs';
import { capture, difference } from './frames.mjs';
import { engine, hash, withMovie } from './offline.mjs';

const source = key => fileURLToPath(new URL('../../flashswf/movies/movie_gk_' + key + '.swf', import.meta.url));
const movie = source('1_1');
const input = new Uint8Array(readFileSync(movie));

test('stage-motion admission and pinned reader', () => {
    assert.equal(engine.player, '0.1.71');
    const row = readCatalog().find(r => r.key === 'movie_gk_1_1');
    assert.equal(hash(input), row.sha256);
    verifyTimeline(Buffer.from(input), row);
    assert.throws(() => verifyTimeline(Buffer.from(input), { ...row, frames: row.frames + 1 }));
});

test('JIT and AOT match the tutorial reference, differing art stays visible', async t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cf7-frames-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const run = (swf, out, ...rest) => capture(['--swf', swf, '--out', path.join(dir, out), '--frames', '1,10', ...rest]);
    const base = path.join(dir, 'base');
    const report = await run(movie, 'base');
    const png = file => readFileSync(path.join(dir, file));
    const rgba = file => decodeImage(png(file), 'png').rgba;
    assert.deepEqual(report.frames.map(f => f.root), [1, 10]);
    assert.ok(report.heldActions > 0);
    // Catch a common regression even if the two execution paths still agree.
    assert.equal(hash(rgba('base/frame-00010.png')), '3bc559f3f9f5b9c60bd596169c78eeb63cbd0c2b63a27eff03b17166c83854b1');
    const same = await run(movie, 'aot', '--against', base, '--aot');
    assert.equal(same.aotHits, 1);
    assert.equal(same.heldActions, 0);
    assert.equal(same.different, false);
    assert.deepEqual(same.frames.map(f => f.diff.maxDelta), [0, 0]);
    const other = await run(source('11_4'), 'other', '--against', base);
    assert.equal(other.different, true);
    assert.ok(other.frames[0].diff.changed > 0);
    assert.ok(rgba('other/diff-frame-00001.png').some(x => x !== 0));
    await assert.rejects(capture(['--swf', movie, '--out', dir, '--frames', '1,1']), /帧号/);
    await assert.rejects(capture(['--swf', movie, '--out', import.meta.dirname, '--frames', '1']), /仓库外/);
    await assert.rejects(run(movie, 'base'), { code: 'EEXIST' });
    await assert.rejects(run(source('9_4'), 'size', '--against', base), /尺寸/);
    await assert.rejects(capture(['--swf', movie, '--out', path.join(dir, 'end'), '--frames', '214']), /已退出/);
    writeFileSync(path.join(base, 'frame-00001.png'), png('base/frame-00010.png'));
    await assert.rejects(run(movie, 'bad', '--against', base), /摘要/);
});

test('AVM1 miss falls back to JIT in Node without filling the cache', async () => {
    const keys = [];
    let writes = 0;
    const moduleCache = {
        holdsAvm1: true,
        async get(key) { keys.push(key); },
        async put() { writes++; },
        async delete() {}
    };
    await withMovie(input, { moduleCache }, ({ codegen, errors }) => {
        assert.equal(keys.length, 1);
        assert.match(keys[0], /^[a-f0-9]{64}$/);
        assert.ok(codegen.heldActions().held > 0);
        assert.deepEqual(errors, []);
    });
    assert.equal(writes, 0);
});

test('alpha-only change, inclusive threshold and stage-pixel bounds', async () => {
    await withMovie(input, {}, ({ player, drawer }) => {
        const frame = drawer.render(player, { transparent: true });
        frame.pixels.fill(0);
        const before = frame.png();
        frame.pixels[7 * frame.width + 13] = 0x01000000;
        const after = frame.png();
        assert.deepEqual(difference(frame, before, after, 0),
            { changed: 1, maxDelta: 1, bounds: { x: 13, y: 7, width: 1, height: 1 } });
        assert.deepEqual(difference(frame, before, after, 1), { changed: 0, maxDelta: 1, bounds: null });
    });
});

function access(vm) {
    const get = (target, key) => vm.external.getMember(target, key, value => value);
    const call = (target, key, ...args) => vm.external.invoke(get(target, key), target, args, 0);
    return { get, call };
}

test('AVM1 mask respects authored root scaling, missing device text is reported', async () => {
    const art = new Uint8Array(readFileSync(source('9_4')));
    await withMovie(art, {}, ({ player, vm, drawer, errors }) => {
        const { get, call } = access(vm);
        const root = vm.faceOf(vm.root);
        // This movie applies 128% and y = -20 at startup. Probe stage coordinates.
        assert.deepEqual(['_xscale', '_yscale', '_y'].map(k => get(root, k)), [128, 128, -20]);
        function box(name, depth, width) {
            const clip = call(root, 'createEmptyMovieClip', name, depth);
            call(clip, 'beginFill', 0xff0000, 100);
            call(clip, 'moveTo', 60, 60);
            for (const xy of [[60+width, 60], [60+width, 100], [60, 100], [60, 60]]) call(clip, 'lineTo', ...xy);
            call(clip, 'endFill');
            return clip;
        }
        const render = () => drawer.render(player, { transparent: true });
        const initial = render();
        assert.equal(initial.pixels[65 * initial.width + 115], 0);
        const paint = box('ink', 100, 40);
        const plain = render();
        assert.equal(plain.pixels[65 * plain.width + 115], 0xffff0000);
        assert.equal(call(paint, 'setMask', box('mask', 101, 20)), true);
        const masked = render();
        assert.equal(masked.pixels[65 * masked.width + 85], 0xffff0000);
        assert.equal(masked.pixels[65 * masked.width + 115], 0);
        const field = vm.faceOf(vm.createTextField(vm.root, 'sample', 102, [5, 110, 260, 45]));
        vm.external.setMember(field, 'text', 'device');
        assert.equal(render().missingDeviceText, true);
        assert.deepEqual(errors, []);
    });
});

test('XML and loadSound reach the offline rejection boundary', async () => {
    await withMovie(input, {}, async ({ player, vm, denied }) => {
        const { call } = access(vm);
        call(vm.external.construct('XML', []), 'load', 'absent.xml');
        call(vm.external.construct('Sound', []), 'loadSound', 'absent.mp3', true);
        await vm.settled();
        player.tick();
        assert.deepEqual(denied.map(url => new URL(url).pathname).sort(), ['/absent.mp3', '/absent.xml']);
    });
});

test('SharedObject round trip, failed read and write quota in RAM', async () => {
    const map = new Map();
    const storage = {
        get: key => map.get(key)?.slice() ?? null,
        set: (key, bytes) => map.set(key, bytes.slice()),
        remove: key => map.delete(key)
    };
    const probe = (provider, value) => withMovie(input, { storage: provider }, ({ vm }) => {
        const { get, call } = access(vm);
        const obj = call(get(vm.realm.global, 'SharedObject'), 'getLocal', 'probe');
        const data = get(obj, 'data');
        if (value === undefined) return get(data, 'n');
        vm.external.setMember(data, 'n', value);
        return call(obj, 'flush');
    });
    assert.equal(await probe(storage, 42), true);
    assert.equal(await probe(storage), 42);
    for (const method of ['get', 'set']) {
        let failures = 0;
        assert.equal(await probe({ ...storage, [method]() { failures++; throw Error('injected'); } }, 13), false);
        assert.ok(failures > 0);
        assert.equal(await probe(storage), 42);
    }
});
