import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { strict as assert } from 'node:assert';

// The release check also runs in clean checkouts without node_modules.
// A local build additionally checks what esbuild will actually resolve.
export function stageNotice({installed = false} = {}) {
    const json = file => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
    const {dependencies} = json('package.json');
    const {packages} = json('package-lock.json');
    const version = dependencies['@swf2es/player'];
    assert.match(version, /^\d+\.\d+\.\d+$/, 'pin the stage player to an exact version');
    for (const name of ['@swf2es/player', '@swf2es/codegen', '@swf2es/format']) {
        assert.equal(dependencies[name], version, name);
        assert.equal(packages[''].dependencies[name], version, 'lock declaration: ' + name);
        assert.equal(packages['node_modules/' + name]?.version, version, 'lock entry: ' + name);
    }
    for (const [dir, entry] of Object.entries(packages)) {
        if (!dir.startsWith('node_modules/@swf2es/')) continue;
        assert.equal(entry.version, version, 'mixed stage runtime: ' + dir);
        if (installed) assert.equal(json(dir + '/package.json').version, version, 'run npm ci: ' + dir);
    }
    return 'CF7 stage motion. swf2es ' + version + ' https://github.com/swf2es/swf2es';
}

// runner.js owns the audited admission table. Build-time readers consume its
// literal only; neither eval nor a second manually maintained list is needed.
export function readCatalog(source = fs.readFileSync(new URL('runner.js',import.meta.url),'utf8')) {
    const literal = source.match(/const catalog = new Map\((\[[\s\S]*?\])\);/)?.[1];
    assert(literal,'stage admission literal');
    const rows = JSON.parse(literal.replace(/'/g,'"'));
    const seen = new Set();
    return rows.map(([key,[frames,sha256]]) => {
        assert(typeof key==='string' && /^[\p{L}0-9_]+$/u.test(key) && !seen.has(key.toLowerCase()),'catalog key');
        assert(Number.isSafeInteger(frames) && frames>1 && /^[a-f0-9]{64}$/.test(sha256),'catalog identity');
        seen.add(key.toLowerCase());
        return {key,frames,sha256};
    });
}

const bundle = ['LICENSES.txt', 'codegen.wasm', 'runner.html', 'runner.js'];

// Only fixed path components and the validated movie keys above are accepted.
// Do not follow a package link outside the directory we intend to audit.
function regular(root, relative) {
    const parts = relative.split('/');
    let file = root;
    for (const [i, part] of parts.entries()) {
        file = path.join(file, part);
        const stat = fs.lstatSync(file);
        assert(!stat.isSymbolicLink() && (i === parts.length - 1 ? stat.isFile() : stat.isDirectory()),
            'unexpected stage motion path: ' + relative);
    }
    return fs.readFileSync(file);
}

// Both the producer and the post-copy audit derive their required paths from
// the source runner, never from the package being checked.
export function stageManifest(payloadRoot, sourceRoot) {
    const rows = readCatalog(regular(sourceRoot, 'tools/stage-motion/runner.js').toString('utf8'));
    assert.equal(rows.length, 17, 'expected 16 AVM1 movies and one AVM2 film');
    const assets = [];
    function add(relative, row) {
        const data = regular(payloadRoot, 'flashswf/' + relative);
        assert(data.length > 0, relative);
        const sha256 = createHash('sha256').update(data).digest('hex');
        if (row) {
            assert.equal(sha256, row.sha256, 'movie admission hash: ' + row.key);
            verifyTimeline(data, row);
        }
        assets.push({path: relative, bytes: data.length, sha256});
    }
    for (const name of bundle) add('_swf2es/' + name);
    assert.deepEqual(fs.readdirSync(path.join(payloadRoot, 'flashswf/_swf2es')).sort(), bundle,
        'unexpected player payload');
    for (const row of rows) add('movies/' + row.key + '.swf', row);
    return {bytes: assets.reduce((n, item) => n + item.bytes, 0), assets};
}

export function verifyStageMotion(payloadRoot, sourceRoot) {
    const actual = stageManifest(payloadRoot, sourceRoot);
    const expected = JSON.parse(regular(sourceRoot, 'tools/stage-motion/runtime-manifest.json').toString('utf8'));
    assert.deepEqual(actual, expected, 'stage motion payload mismatch');
    return actual;
}

// Read the actual timeline without loading a player or changing the manifest.
export function verifyTimeline(data, row) {
    assert(data.length>=8,'truncated SWF header: '+row.key);
    const signature=data.toString('latin1',0,3);
    assert(signature==='CWS' || signature==='FWS','unsupported SWF header: '+row.key);
    const length=data.readUInt32LE(4)-8;
    assert(length>=5,'invalid SWF length: '+row.key);
    const body=signature==='CWS' ? inflateSync(data.subarray(8),{maxOutputLength:length}) : data.subarray(8);
    assert.equal(body.length,length,'uncompressed SWF length: '+row.key);
    // RECT starts with a five-bit width, followed by four signed coordinates.
    // FrameRate (8.8 fixed point) and FrameCount start at the next byte.
    const offset=Math.ceil((5+4*(body[0]>>>3))/8);
    assert(offset+4<=body.length,'truncated SWF timeline: '+row.key);
    assert.equal(body.readUInt16LE(offset),30*256,'movie admission fps: '+row.key);
    assert.equal(body.readUInt16LE(offset+2),row.frames,'movie admission frames: '+row.key);
}
