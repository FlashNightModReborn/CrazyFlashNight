import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import { build } from 'esbuild';
import { previewCatalogBlock } from './catalog.mjs';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));
const version=pkg.dependencies['@swf2es/player'];
assert(/^\d+\.\d+\.\d+$/.test(version),'pin an exact release');
for(const [name,pin] of Object.entries(pkg.dependencies)) if(name.startsWith('@swf2es/')) assert.equal(pin,version,'mixed declared release: '+name);
for (const name of fs.readdirSync('node_modules/@swf2es')) {
    assert.equal(JSON.parse(fs.readFileSync('node_modules/@swf2es/'+name+'/package.json','utf8')).version,version,'mixed swf2es closure: '+name);
}
// No public equivalent in 0.1.66. Fail at build if the pinned private bridge
// changes; retire this import when upstream exports equivalent master gain.
assert.match(fs.readFileSync('node_modules/@swf2es/player/dist/media/sounds.js','utf8'),/export function setMixerMix\(/);
const out = '../../flashswf/_swf2es';
fs.mkdirSync(out, {recursive: true});
await build({ entryPoints: ['runner.js'], outfile: out + '/runner.js', bundle: true,
    format: 'iife', platform: 'browser', target: 'es2022', minify: true, legalComments: 'eof' });
fs.copyFileSync('runner.html', out + '/runner.html');
fs.copyFileSync('node_modules/@swf2es/codegen/dist/codegen.wasm', out + '/codegen.wasm');
const dir = 'node_modules/@swf2es';
let licenses = 'CF7 stage motion. swf2es '+version+' https://github.com/swf2es/swf2es\n' +
    'Apache-2.0\n' + fs.readFileSync(dir + '/player/LICENSE','utf8');
for (const name of fs.readdirSync(dir).sort()) {
    const third = dir + '/' + name + '/LICENSE.third-party';
    if (fs.existsSync(third)) licenses += '\n@swf2es/' + name + '\n' + fs.readFileSync(third,'utf8');
}
fs.writeFileSync(out + '/LICENSES.txt', licenses);
const preview='../../launcher/web/modules/cutscene-test.js';
const source=fs.readFileSync(preview,'utf8');
const block=/  \/\/ stage-motion-catalog:start[^\n]*\n[\s\S]*?  \/\/ stage-motion-catalog:end/;
assert(block.test(source),'preview catalog marker');
fs.writeFileSync(preview,source.replace(block,previewCatalogBlock()));
