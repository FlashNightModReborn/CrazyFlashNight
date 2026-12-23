#!/usr/bin/env node
'use strict';
// Finite #552 replay; not a CI framework or a recurring gate. Requires Node 22,
// .NET 10.0.300 and the repository's tracked data (including buff WebP assets).
// It links unmodified production NPC sources and extracts the actual pure
// manifest checks. Windows bitmap decoding is explicitly left to Launcher.Tests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const options = {}, args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
    assert.ok(['--repo-root', '--baseline-ref', '--dotnet'].includes(args[i]) && args[i + 1],
        'usage: node docs/issue-552/repro-host-counters.cjs [--repo-root path] [--baseline-ref full-SHA] [--dotnet executable]');
    options[args[i]] = args[i + 1];
}
const repo = path.resolve(options['--repo-root'] || path.join(__dirname, '../..'));
const ref = options['--baseline-ref'] || '2065e89fcb9cc604909cf5cbd7c1443b0edd8b40';
assert.match(ref, /^[0-9a-f]{40}$/);
const work = path.join(repo, 'tmp/issue552/host-counters');
fs.mkdirSync(work, { recursive: true });
const old = file => execFileSync('git', ['show', ref + ':' + file], { cwd: repo, encoding: 'utf8' });
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
function member(source, signature, indent) {
    const start = source.indexOf(signature);
    assert.ok(start >= 0, 'source member missing: ' + signature);
    const end = source.indexOf('\n' + ' '.repeat(indent) + '}', start);
    assert.ok(end > start, 'source member closing brace missing: ' + signature);
    return source.slice(start, end + indent + 2);
}
const npcFile = 'launcher/tests/Tasks/NpcShopAccessPolicyTests.cs';
const npc = member(old(npcFile), '        public void PolicyCoversAllCurrentMaterialAndRecipeSourceShopsAndBindsEveryInput()', 8);
fs.writeFileSync(path.join(work, 'BaselineNpc.cs'), `using System; using System.IO; using System.Linq; using System.Xml.Linq;
using CF7Launcher.Data; using Newtonsoft.Json.Linq; using Xunit;
class BaselineNpc { internal static string Root; static JObject Definition() => MapDefinition.Load(Root);
${npc}\n}\n`);
const buffFile = 'launcher/tests/Guardian/Hud/PlayerInfo/PlayerHudBuffIconTests.cs';
const buffOld = old(buffFile);
const begin = buffOld.indexOf('        var manifest = JObject.Parse(');
const end = buffOld.indexOf('        using var cache', begin);
assert.ok(begin >= 0 && end > begin, 'baseline Buff manifest preflight missing');
fs.writeFileSync(path.join(work, 'BaselineBuff.cs'), `using System.IO; using System.Linq; using Newtonsoft.Json.Linq; using Xunit;
class BaselineBuff { internal static string[] Keys(string dir) {
${buffOld.slice(begin, end)} return keys; } }\n`);
const current = read(buffFile);
fs.writeFileSync(path.join(work, 'BuffManifestProbe.cs'), `using System; using System.IO; using System.Linq; using Newtonsoft.Json.Linq; using Xunit;
class BuffManifestProbe {
${member(current, '    internal static string[] ManifestKeys(string dir)', 4)}
${member(current, '    public void ManifestRosterMayGrowAndShrinkButMissingResourcesOrDuplicateKeysFail()', 4)}
}\n`);
fs.copyFileSync(path.join(__dirname, 'repro-host-counters.cs'), path.join(work, 'Program.cs'));
const xml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sources = ['NpcShopAccessPolicy', 'MapDefinition', 'MapDomainDefinition', 'MapEditOperations', 'MapRuleEvaluator', 'MapProjectFiles']
    .map(name => path.join(repo, 'launcher/src/Data', name + '.cs'))
    .concat(path.join(repo, 'launcher/tests/Tasks/NpcShopSourceCoverageTests.cs'));
fs.writeFileSync(path.join(work, 'Replay.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
<PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><Nullable>disable</Nullable></PropertyGroup>
<ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3"/><PackageReference Include="xunit" Version="2.9.2"/></ItemGroup>
<ItemGroup>${sources.map(file => '<Compile Include="' + xml(file) + '"/>').join('\n')}</ItemGroup></Project>\n`);
execFileSync(options['--dotnet'] || 'dotnet', ['run', '--project', path.join(work, 'Replay.csproj'), '-c', 'Release', '--', repo, work, ref],
    { cwd: repo, stdio: 'inherit' });
