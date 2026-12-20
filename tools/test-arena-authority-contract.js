#!/usr/bin/env node
'use strict';

// Cross-platform entry to the real production C# generator/session/bridge.
// This runner deliberately has no JavaScript validator or success receipt mode.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const option = name => {
    const index = args.indexOf(name);
    if (index < 0) return null;
    if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(name + ' requires a value');
    return args[index + 1];
};
const dotnet = option('--dotnet') || process.env.CF7_DOTNET_EXE || 'dotnet';
const sdk = JSON.parse(fs.readFileSync(path.join(root, 'global.json'), 'utf8')).sdk.version;
const version = spawnSync(dotnet, ['--version'], { cwd: root, encoding: 'utf8', timeout: 30000 });
if (version.error || version.status !== 0 || version.stdout.trim() !== sdk) {
    console.error('Arena contract requires the repository-pinned .NET SDK ' + sdk
        + '. Set CF7_DOTNET_EXE or pass --dotnet to its host. No mock fallback is available.');
    if (version.error) console.error(version.error.message);
    else console.error((version.stderr || version.stdout || '').trim());
    process.exit(1);
}
const project = path.join(root, 'launcher/tests/ArenaAuthority.Portable/ArenaAuthority.Portable.csproj');
const testArgs = ['test', project, '-c', 'Release', '-p:RestoreLockedMode=true', '--logger', 'console;verbosity=normal'];
const focused = option('--focused');
if (focused) {
    if (focused !== 'eligibility') throw new Error('Unknown focused arena contract: ' + focused);
    testArgs.push('--filter', 'FullyQualifiedName~ArenaAutomaticPlanTests');
}
const results = option('--results');
if (results) testArgs.push('--results-directory', path.resolve(results), '--logger', 'trx;LogFileName=arena-authority.trx');
const started = Date.now();
const result = spawnSync(dotnet, testArgs, { cwd: root, stdio: 'inherit', timeout: 300000,
    env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' } });
if (result.error) console.error(result.error.message);
console.log('Arena real Host contract elapsed_ms=' + (Date.now() - started));
process.exit(result.status === 0 && !result.error ? 0 : 1);
