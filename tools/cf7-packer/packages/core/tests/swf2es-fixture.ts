import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** Small synthetic bytes only; no player, proprietary movie or compilation claim. */
export function addSwf2esFixture(root: string, sourceManifest = false) {
  const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
  function write(relative: string, bytes: string) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes);
    return { path: relative, bytes: Buffer.byteLength(bytes), sha256: hash(bytes) };
  }
  const assets = ['LICENSES.txt', 'codegen.wasm', 'runner.html', 'runner.js'].map(p => '_swf2es/' + p)
    .concat(Array.from({ length: 17 }, (_, i) => `movies/fixture-${i}.swf`))
    .map(p => ({ ...write('flashswf/' + p, 'fixture:' + p), path: p }));
  if (sourceManifest) write('tools/stage-motion/runtime-manifest.json', JSON.stringify({ schema: 2, assets }));
  const movie = 'flashswf/originals/crazy-flasher-1.swf';
  if (!fs.existsSync(path.join(root, movie))) write(movie, 'fixture-original-swf');
  const bookRoot = 'launcher/web/modules/bookshelf/original/swf2es/';
  const files = ['LICENSES.txt', 'backend.js', 'cf1-cn.mjs', 'codegen.wasm']
    .map(p => ({ ...write(bookRoot + p, 'fixture:' + p), path: p }));
  write(bookRoot + 'manifest.json', JSON.stringify({ schema: 'cf7.bookshelf.swf2es.v1', files,
    movieSha256: hash(fs.readFileSync(path.join(root, movie))) }));
}
