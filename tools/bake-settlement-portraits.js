#!/usr/bin/env node
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(ROOT, 'launcher', 'web', 'assets', 'settlement-portraits');
const MANIFEST_PATH = path.join(OUTPUT_DIR, 'manifest.json');
const CHECK = process.argv.includes('--check');
const GENERATOR = 'tools/bake-settlement-portraits.js';
const ENTRIES = [
    {
        key: '主角-尾上世莉架',
        source: 'flashswf/portraits/profiles/尾上世莉架.png',
        sourceSha256: '9DE4FCF6FB80656053CF18E258D753C86D4040B6595F2726BDCD37A98036FB15',
        output: 'serika.png'
    },
    {
        key: '主角-文天',
        source: 'flashswf/portraits/profiles/文天.png',
        sourceSha256: 'A10EA0D6D2415709D22D592D1309578B9E7043DBD2E3C00F2E09F54D6CAAAAE9',
        output: 'wentian.png'
    }
];

function sha256(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

function dimensions(buffer) {
    assert(buffer.length >= 33 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'invalid PNG');
    assert.strictEqual(buffer.toString('ascii', 12, 16), 'IHDR', 'missing IHDR');
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

const manifest = {
    schema: 'cf7.settlement-portraits.v1',
    generator: GENERATOR,
    entries: {}
};
const writes = [];
for (const entry of ENTRIES) {
    const sourcePath = path.join(ROOT, ...entry.source.split('/'));
    const bytes = fs.readFileSync(sourcePath);
    const size = dimensions(bytes);
    assert.deepStrictEqual(size, { width: 400, height: 400 }, `${entry.key}: expected 400x400 standing avatar`);
    assert.strictEqual(sha256(bytes), entry.sourceSha256, `${entry.key}: source SHA-256 changed`);
    const url = 'assets/settlement-portraits/' + entry.output;
    manifest.entries[entry.key] = {
        source: entry.source,
        sourceSha256: entry.sourceSha256,
        url,
        width: size.width,
        height: size.height,
        bytes: bytes.length,
        sha256: sha256(bytes),
        pose: 'standing',
        framing: 'avatar'
    };
    writes.push({ path: path.join(OUTPUT_DIR, entry.output), bytes, label: url });
}
const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
writes.push({ path: MANIFEST_PATH, bytes: manifestBytes, label: 'assets/settlement-portraits/manifest.json' });

if (!CHECK) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
for (const write of writes) {
    if (CHECK) {
        assert(fs.existsSync(write.path), `missing ${write.label}`);
        assert(fs.readFileSync(write.path).equals(write.bytes), `stale ${write.label}`);
    } else {
        fs.writeFileSync(write.path, write.bytes);
    }
}
if (fs.existsSync(OUTPUT_DIR)) {
    const expected = new Set(writes.map(write => path.basename(write.path)));
    const actual = fs.readdirSync(OUTPUT_DIR);
    assert.deepStrictEqual(actual.sort(), Array.from(expected).sort(), 'settlement portrait output set mismatch');
}
console.log(JSON.stringify({ ok: true, mode: CHECK ? 'check' : 'write', entries: ENTRIES.map(entry => entry.key), manifestBytes: manifestBytes.length }));
