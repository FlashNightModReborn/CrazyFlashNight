// Rebuilding the local manifest is opt-in. The release checks are read-only.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stageManifest, verifyStageMotion } from './catalog.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const write = process.argv[2] === '--write';
const result = write ? stageManifest(root, root) : verifyStageMotion(root, root);
if (write) fs.writeFileSync(new URL('runtime-manifest.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log('Stage motion verified ' + result.assets.length + ' assets, ' + result.bytes + ' bytes');
