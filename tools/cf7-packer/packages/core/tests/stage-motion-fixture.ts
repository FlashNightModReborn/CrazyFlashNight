import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Only exercise the package contract. The movie bodies stop at FrameCount.
export function stageFixture(source: string, payload: string) {
  const assets: {path: string, bytes: number, sha256: string}[] = [];
  const catalog = [];
  for (const root of [source, payload]) {
    for (const folder of ['_swf2es', 'movies']) fs.mkdirSync(path.join(root, 'flashswf', folder), { recursive: true });
  }
  function asset(relative: string, bytes: Buffer) {
    for (const root of [source, payload]) fs.writeFileSync(path.join(root, 'flashswf', relative), bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    assets.push({ path: relative, bytes: bytes.length, sha256 });
    return sha256;
  }
  for (const name of ['LICENSES.txt', 'codegen.wasm', 'runner.html', 'runner.js']) {
    asset('_swf2es/' + name, Buffer.from('fixture-' + name));
  }
  for (let frames = 2; frames < 19; frames++) {
    const key = '片段_' + frames;
    const body = Buffer.from([70, 87, 83, 8, 14, 0, 0, 0, 8, 0, 0, 30, frames, 0]);
    catalog.push([key, [frames, asset('movies/' + key + '.swf', body)]]);
  }
  const dir = path.join(source, 'tools/stage-motion');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'runner.js'), 'const catalog = new Map(' + JSON.stringify(catalog) + ');');
  fs.writeFileSync(path.join(dir, 'runtime-manifest.json'),
    JSON.stringify({ bytes: assets.reduce((n, item) => n + item.bytes, 0), assets }));
}
