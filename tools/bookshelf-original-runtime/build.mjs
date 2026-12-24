import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {createCodegen, actionsKey} from '@swf2es/codegen';
import {readSwf, readActions} from '@swf2es/format';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..');
const out = path.join(root, 'launcher/web/modules/bookshelf/original/swf2es');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const movie = fs.readFileSync(path.join(root, 'flashswf/originals/crazy-flasher-1.swf'));
const expected = 'aa1cb17a60b9efaffe8e969bb33d77342657728af0203f8bb0b5fcf07b145a00';
if (hash(movie) !== expected) throw new Error('CF1 source identity changed; qualification required');
const wasm = fs.readFileSync(path.join(here, 'node_modules/@swf2es/codegen/dist/codegen.wasm'));
const codegen = await createCodegen(await WebAssembly.compile(wasm));
const swf = readSwf(movie), actions = readActions(swf);
const moduleKey = hash(actionsKey(codegen, hash(swf.bytes), actions));
const module = codegen.compileActionsModule(swf.bytes, actions);
const compiled = await build({entryPoints:[path.join(here,'backend.js')], outfile:'backend.js', bundle:true,
    write:false, format:'esm', platform:'browser', target:'es2022', minify:true, legalComments:'eof'});
const files = new Map([['backend.js', compiled.outputFiles[0].contents], ['codegen.wasm', wasm], ['cf1-cn.mjs', Buffer.from(module)]]);
const packages = fs.readdirSync(path.join(here,'node_modules/@swf2es')).sort();
let licenses = 'CF7 original backend; swf2es 0.1.66; https://github.com/swf2es/swf2es\n';
for (const name of packages) {
    const dir = path.join(here,'node_modules/@swf2es',name), pkg = JSON.parse(fs.readFileSync(path.join(dir,'package.json')));
    if (pkg.version !== '0.1.66') throw new Error('mixed swf2es closure: ' + name);
    licenses += '\n@swf2es/' + name + ' ' + pkg.version + ': ' + pkg.license + '\n';
    for (const file of ['LICENSE','LICENSE.third-party']) if (fs.existsSync(path.join(dir,file))) licenses += fs.readFileSync(path.join(dir,file),'utf8') + '\n';
}
files.set('LICENSES.txt', Buffer.from(licenses));
const manifest = {schema:'cf7.bookshelf.swf2es.v1', version:'0.1.66', qualification:'candidate-not-player-certified',
    movieSha256:expected, moduleKey, actionBlocks:actions.blocks.length,
    inputs:['package.json','package-lock.json','build.mjs','backend.js','audio-owner.js'].map(name => ({path:name,sha256:hash(fs.readFileSync(path.join(here,name)))})),
    storageSourceSha256:hash(fs.readFileSync(path.join(root,'launcher/web/modules/bookshelf/original/storage.js'))),
    files:[...files].map(([name,bytes])=>({path:name,bytes:bytes.length,sha256:hash(bytes)}))};
files.set('manifest.json', Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
const check = process.argv.includes('--check');
if (!check) fs.mkdirSync(out,{recursive:true});
for (const [name,bytes] of files) {
    const file = path.join(out,name);
    if (check) { if (!fs.existsSync(file) || !fs.readFileSync(file).equals(Buffer.from(bytes))) throw new Error('stale output: '+name); }
    else fs.writeFileSync(file,bytes);
}
if (fs.readdirSync(out).some(name=>!files.has(name))) throw new Error('unexpected output outside resource whitelist');
console.log(JSON.stringify({status:'PASS',mode:check?'check':'build',movieSha256:expected,moduleKey,actionBlocks:actions.blocks.length,
    totalBytes:[...files.values()].reduce((n,b)=>n+b.length,0)}));
