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
const expectedVersion = '0.1.78';
const notices = ['CF7 development projector / swf2es ' + expectedVersion,
  'https://github.com/swf2es/swf2es/tree/v' + expectedVersion + '/packages',
  'For the MPL components see the sources in the named packages at this tag and the avmplus links below.'];
let playerVersion;
for (const name of packages) {
  const dir = root + '/' + name;
  const meta = JSON.parse(fs.readFileSync(dir + '/package.json'));
  if (meta.name !== '@swf2es/' + name || meta.version !== expectedVersion) throw Error('Wrong package ' + name);
  if (name === 'player') playerVersion = meta.version;
  notices.push(meta.name + ' ' + meta.version + ' ' + meta.license);
  if (name === 'codegen') notices.push(fs.readFileSync(dir + '/LICENSE', 'utf8'));
  if (fs.existsSync(dir + '/LICENSE.third-party')) notices.push(fs.readFileSync(dir + '/LICENSE.third-party', 'utf8'));
}
const wasm = fs.readFileSync(root + '/codegen/dist/codegen.wasm');
if (hash(wasm) !== '891846000ed566cbf573235c6b8baebdde453b6307a3cfddb10168332c445295') throw Error('Wrong codegen.wasm');
// The WebView reports the verified package, not a value from host settings.
const result = await build({
  define: { __CF7_PLAYER_VERSION__: JSON.stringify(playerVersion) },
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
