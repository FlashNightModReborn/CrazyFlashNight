// Production and local builds use the same exact file set. A verification never writes.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
const base = new URL('../../flashswf/', import.meta.url);
const manifest = new URL('runtime-manifest.json', import.meta.url);
const bundle = ['LICENSES.txt', 'codegen.wasm', 'runner.html', 'runner.js'];
assert.deepEqual(fs.readdirSync(new URL('_swf2es/', base)).sort(), bundle, 'unexpected player payload');
const paths = [...bundle.map(name => '_swf2es/' + name), 'movies/前线基地过场动画_AS3.swf'];
const assets = paths.map(path => {
    const data = fs.readFileSync(new URL(path, base));
    assert(data.length > 0, path);
    return {path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
});
const bytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
const result = {bytes, assets};
if (process.argv[2] === '--write') fs.writeFileSync(manifest, JSON.stringify(result, null, 2) + '\n');
else assert.deepEqual(result, JSON.parse(fs.readFileSync(manifest, 'utf8')), 'stage motion payload mismatch');
console.log('Stage motion verified ' + assets.length + ' assets, ' + bytes + ' bytes');
