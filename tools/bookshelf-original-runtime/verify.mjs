import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const here=path.dirname(fileURLToPath(import.meta.url)), root=path.resolve(here,'../..');
const out=path.join(root,'launcher/web/modules/bookshelf/original/swf2es');
const hash=b=>createHash('sha256').update(b).digest('hex');
const manifestBytes=fs.readFileSync(path.join(out,'manifest.json')),manifest=JSON.parse(manifestBytes);
assert.equal(manifest.schema,'cf7.bookshelf.swf2es.v1');assert.equal(manifest.version,'0.1.66');
assert.equal(manifest.qualification,'candidate-not-player-certified');
assert.equal(manifest.movieSha256,'aa1cb17a60b9efaffe8e969bb33d77342657728af0203f8bb0b5fcf07b145a00');
assert.equal(hash(fs.readFileSync(path.join(root,'flashswf/originals/crazy-flasher-1.swf'))),manifest.movieSha256);
assert.equal(manifest.moduleKey,'c11e670145a2281452eb2aac8ea8ebfbd3493c29223b5ab37e32493703b2f00b');assert.equal(manifest.actionBlocks,195);
const expected=['backend.js','cf1-cn.mjs','codegen.wasm','LICENSES.txt'];
assert.deepEqual(manifest.files.map(x=>x.path).sort(),expected.sort());
assert.deepEqual(fs.readdirSync(out).sort(),[...expected,'manifest.json'].sort());
let bytes=manifestBytes.length;
for(const entry of manifest.files){const data=fs.readFileSync(path.join(out,entry.path));assert.equal(data.length,entry.bytes);assert.equal(hash(data),entry.sha256);bytes+=data.length;}
assert(bytes<6*1024*1024,'reviewed output size budget');
assert.deepEqual(manifest.inputs.map(x=>x.path).sort(),['package.json','package-lock.json','build.mjs','backend.js','audio-owner.js'].sort());
for(const input of manifest.inputs)assert.equal(hash(fs.readFileSync(path.join(here,input.path))),input.sha256,'stale build input: '+input.path);
assert.equal(hash(fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original/storage.js'))),manifest.storageSourceSha256);
const pkg=JSON.parse(fs.readFileSync(path.join(here,'package.json'))),lock=JSON.parse(fs.readFileSync(path.join(here,'package-lock.json')));
for(const name of ['@swf2es/player','@swf2es/codegen','@swf2es/format'])assert.equal(pkg.dependencies[name],'0.1.66');
const licenses=fs.readFileSync(path.join(out,'LICENSES.txt'),'utf8');
for(const [name,entry]of Object.entries(lock.packages))if(name.startsWith('node_modules/@swf2es/')){
 assert.equal(entry.version,'0.1.66');assert.match(entry.integrity,/^sha512-/);assert(licenses.includes(name.slice(13)+' 0.1.66: '),'missing license: '+name);
}
const content=fs.readFileSync(path.join(root,'launcher/src/Tasks/BookshelfOriginalContent.cs'),'utf8');
const allowed=[...content.match(/Swf2esFiles\s*=\s*\{([\s\S]*?)\}/)[1].matchAll(/"([^"]+)"/g)].map(m=>m[1]);
assert.deepEqual(allowed.sort(),[...expected,'manifest.json'].sort());
const policy=fs.readFileSync(path.join(root,'launcher/src/Guardian/BookshelfOriginalWebResources.cs'),'utf8');
assert(!policy.includes("'unsafe-eval'"),'original origin CSP must not grant dynamic JS compilation');
console.log(JSON.stringify({status:'PASS',files:manifest.files.length+1,bytes,movieSha256:manifest.movieSha256,scope:'source/output/lock/license/whitelist closure; not gameplay certification'}));
