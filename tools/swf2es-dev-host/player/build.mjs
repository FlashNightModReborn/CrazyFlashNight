import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const check = process.argv.includes('--check');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const output = new Map();
const root = 'node_modules/@swf2es';
const packages = ['codegen', 'context3d', 'format', 'native', 'player', 'render', 'runtime'];
const notices = ['CF7 development projector / swf2es 0.1.75',
  'https://github.com/swf2es/swf2es/tree/v0.1.75/packages',
  'For the MPL components see the sources in the named packages at this tag and the avmplus links below.'];
for (const name of packages) {
  const dir = root + '/' + name;
  const meta = JSON.parse(fs.readFileSync(dir + '/package.json'));
  if (meta.name !== '@swf2es/' + name || meta.version !== '0.1.75') throw Error('Wrong package ' + name);
  notices.push(meta.name + ' ' + meta.version + ' ' + meta.license);
  if (name === 'codegen') notices.push(fs.readFileSync(dir + '/LICENSE', 'utf8'));
  if (fs.existsSync(dir + '/LICENSE.third-party')) notices.push(fs.readFileSync(dir + '/LICENSE.third-party', 'utf8'));
}
const wasm = fs.readFileSync(root + '/codegen/dist/codegen.wasm');
if (hash(wasm) !== '05de56fa0453359c5a350656a0c23a75368d0c49a110e3a630e02c3816e7d1a9') throw Error('Wrong codegen.wasm');
const result = await build({
  entryPoints: ['player.mjs'], platform: 'browser', format: 'iife', target: 'es2022',
  bundle: true, minify: true, legalComments: 'eof', write: false, outfile: 'player.js'
});
if (result.outputFiles.length !== 1) throw Error('Expected one self-contained script');
output.set('index.html', fs.readFileSync('index.html'));
output.set('player.js', result.outputFiles[0].contents);
output.set('codegen.wasm', wasm);
output.set('LICENSES.txt', Buffer.from(notices.join('\n\n') + '\n'));
if (!check) fs.mkdirSync('dist', { recursive: true });
for (const [name, bytes] of output) {
  const path = 'dist/' + name;
  if (check) {
    if (!fs.readFileSync(path).equals(bytes)) throw Error('Stale file: ' + name);
  } else fs.writeFileSync(path, bytes);
  console.log(name, bytes.length, hash(bytes));
}
if (fs.readdirSync('dist').some(name => !output.has(name))) throw Error('Unexpected artifact in dist/');
