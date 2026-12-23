// Production and local builds use the same exact file set. A verification never writes.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { readCatalog, previewCatalogBlock } from './catalog.mjs';
const base = new URL('../../flashswf/', import.meta.url);
const manifest = new URL('runtime-manifest.json', import.meta.url);
const bundle = ['LICENSES.txt', 'codegen.wasm', 'runner.html', 'runner.js'];
assert.deepEqual(fs.readdirSync(new URL('_swf2es/', base)).sort(), bundle, 'unexpected player payload');
const catalog=readCatalog();
const paths = [...bundle.map(name => '_swf2es/' + name), ...catalog.map(row=>'movies/'+row.key+'.swf')];
const assets = paths.map(path => {
    const data = fs.readFileSync(new URL(path, base));
    assert(data.length > 0, path);
    return {path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
});
const bytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
for(const row of catalog) assert.equal(assets.find(a=>a.path==='movies/'+row.key+'.swf').sha256,row.sha256,'movie admission hash: '+row.key);
const lock=JSON.parse(fs.readFileSync(new URL('package-lock.json',import.meta.url),'utf8'));
// Older frozen lockfiles omit license metadata; preserve that absence explicitly
// so a rollback manifest is stable after JSON serialization. LICENSES stays hashed.
const dependencies=Object.entries(lock.packages).filter(([name])=>name.startsWith('node_modules/@swf2es/')).map(([name,pkg])=>({name:name.slice(13),version:pkg.version,integrity:pkg.integrity,license:pkg.license ?? null}));
assert(fs.readFileSync(new URL('../../launcher/web/modules/cutscene-test.js',import.meta.url),'utf8').includes(previewCatalogBlock()),'preview catalog drift');
const sourceInputs=['tools/stage-motion/package.json','tools/stage-motion/package-lock.json',
    'tools/stage-motion/build.mjs','tools/stage-motion/catalog.mjs','tools/stage-motion/runner.js',
    'tools/stage-motion/runner.html','tools/stage-motion/verify.mjs',
    'launcher/web/modules/stage-swf.js','launcher/web/modules/cutscene-test.js'].map(path=>{
    const data=fs.readFileSync(new URL('../../'+path,import.meta.url));
    return {path,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};
});
const result = {schema:2,bytes,dependencies,sourceInputs,assets};
if (process.argv[2] === '--write') fs.writeFileSync(manifest, JSON.stringify(result, null, 2) + '\n');
else assert.deepEqual(result, JSON.parse(fs.readFileSync(manifest, 'utf8')), 'stage motion payload mismatch');
console.log('Stage motion verified ' + assets.length + ' assets, ' + bytes + ' bytes');
