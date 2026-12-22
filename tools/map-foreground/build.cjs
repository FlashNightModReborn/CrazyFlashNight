#!/usr/bin/env node
'use strict';
const path = require('node:path');
const { build, compareOutputs, writeOutputs, ForegroundError } = require('./pipeline.cjs');

function options(argv) {
  const value = { root: path.resolve(__dirname, '../..'), manifest: 'data/environment/foreground/source.json', mode: 'check' };
  let mode;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (['--write', '--check', '--plan'].includes(arg)) {
      if (mode) throw new ForegroundError('INVALID_ARGUMENT', 'select one of --plan, --check, --write');
      mode = value.mode = arg.slice(2);
    } else if (['--root', '--manifest', '--out', '--batch'].includes(arg)) {
      const next = argv[++i]; if (!next || next.startsWith('--')) throw new ForegroundError('INVALID_ARGUMENT', arg);
      value[arg.slice(2)] = next;
    } else if (arg === '--help') return { help: true };
    else throw new ForegroundError('INVALID_ARGUMENT', arg);
  }
  value.root = path.resolve(value.root);
  value.out = path.resolve(value.out || path.join(value.root, 'data/environment/foreground'));
  if (value.batch) value.batch = value.batch.split(',');
  return value;
}
async function main(argv) {
  const args = options(argv);
  if (args.help) { console.log('node tools/map-foreground/build.cjs [--plan|--check|--write] [--manifest relative.json] [--out directory] [--batch retained-id,retained-id]\nDefault: read-only check. --batch only writes/checks selected retained PNG preparations; run the full command before delivery.'); return 0; }
  const result = await build(args);
  const changes = compareOutputs(result, args.out, args.batch);
  if (args.mode === 'write') writeOutputs(result, args.out, changes);
  const report = {
    mode: args.mode, batch: args.batch || null, aggregateUpdated: args.mode === 'write' && !args.batch,
    status: args.mode === 'check' && changes.length ? 'dirty' : 'ok', changes,
    assets: result.migration.assets.length, retainedConsumers: result.migration.retained.reduce((n, x) => n + x.consumers.length, 0),
    swfs: result.migration.swfs.length, swfContentGroups: result.migration.swfContentGroups.length,
    runtimeProfiles: result.catalog.profiles.length, runtimeRooms: result.catalog.rooms.length,
    skips: result.migration.excluded, unverified: result.migration.unverified
  };
  console.log(JSON.stringify(report, null, 2));
  return report.status === 'dirty' ? 1 : 0;
}
if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  console.error(JSON.stringify({ status: 'error', code: error.code || 'BUILD_FAILED', message: error.message })); process.exitCode = 1;
});
module.exports = { options, main };
