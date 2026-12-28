import fs from 'node:fs';
import { build } from 'esbuild';
import { stageNotice } from './catalog.mjs';
const notice = stageNotice({installed: true});
const out = '../../flashswf/_swf2es';
fs.mkdirSync(out, {recursive: true});
await build({ entryPoints: ['runner.js'], outfile: out + '/runner.js', bundle: true,
    format: 'iife', platform: 'browser', target: 'es2022', minify: true, legalComments: 'eof' });
fs.copyFileSync('runner.html', out + '/runner.html');
fs.copyFileSync('node_modules/@swf2es/codegen/dist/codegen.wasm', out + '/codegen.wasm');
const dir = 'node_modules/@swf2es';
let licenses = notice + '\n' +
    'Apache-2.0\n' + fs.readFileSync(dir + '/player/LICENSE','utf8');
for (const name of fs.readdirSync(dir).sort()) {
    const third = dir + '/' + name + '/LICENSE.third-party';
    if (fs.existsSync(third)) licenses += '\n@swf2es/' + name + '\n' + fs.readFileSync(third,'utf8');
}
fs.writeFileSync(out + '/LICENSES.txt', licenses);
