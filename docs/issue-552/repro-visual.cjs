#!/usr/bin/env node
'use strict';
// One-issue before/after replay. Links real readers and the ordinary xUnit
// fixtures; no Windows/native renderer, production input write or new test API.
const fs = require('node:fs'), path = require('node:path');
const cp = require('node:child_process'), assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '../..');
const options = {baseline:'2065e89fcb9cc604909cf5cbd7c1443b0edd8b40', dotnet:'dotnet', output:'tmp/issue552-visual-repro'};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i].replace(/^--/, '');
  assert(Object.hasOwn(options, key) && process.argv[i + 1],
    'Usage: node docs/issue-552/repro-visual.cjs [--baseline sha] [--dotnet executable] [--output dir]');
  options[key] = process.argv[i + 1];
}
function git(...args) { return cp.execFileSync('git', args, {cwd:repo, encoding:'utf8', maxBuffer:16*1024*1024}); }
const baseline = git('rev-parse', '--verify', options.baseline + '^{commit}').trim();
const frozen = relative => git('show', baseline + ':' + relative);
const output = path.resolve(repo, options.output);
fs.mkdirSync(output, {recursive:true});
fs.mkdirSync(path.join(repo, 'tmp'), {recursive:true});
const temporary = fs.mkdtempSync(path.join(repo, 'tmp/issue552-visual-replay-'));
const xml = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
// These two frozen methods contain ordinary balanced blocks. Keep their exact
// bodies; do not rewrite an old assertion into a weaker historical substitute.
function oldMethod(source, name) {
  const start = source.indexOf('public void ' + name + '(');
  assert(start >= 0, 'Frozen test method missing: ' + name);
  const brace = source.indexOf('{', start);
  let depth = 1, end = brace + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, 'Frozen test body is incomplete');
  return source.slice(start, end);
}
try {
  const oldNight = frozen('launcher/tests/Guardian/NightVisionTests.cs');
  const oldFx = frozen('launcher/tests/Guardian/CombatFxTests.cs');
  const countLines = oldFx.split(/\r?\n/).filter(line => line.includes('Assert.Equal(3,Catalog.Styles'));
  assert.equal(countLines.length, 1, 'Frozen three-variant assertion must exist exactly once');
  const frozenSource = `using System;using System.IO;using System.Linq;using System.Xml.Linq;
using Xunit;using CF7Launcher.Guardian.WorldCompositor;
class FrozenChecks {
  internal static string Xml;
  ${oldMethod(oldNight, 'AuthoredRolesKeepTargetsAndEnvironmentAsIndependentAssists')}
  ${oldMethod(oldNight, 'WhiteHotPresetsHaveNeutralPaletteAndSemanticUnitStyle')}
  internal static void Muzzle(CombatFxCatalog catalog) { ${countLines[0].replace('Catalog.', 'catalog.')} }
}`;
  fs.writeFileSync(path.join(temporary, 'FrozenChecks.cs'), frozenSource);
  fs.writeFileSync(path.join(output, 'frozen-checks.cs.txt'), frozenSource);
  fs.writeFileSync(path.join(temporary, 'frozen-presets.xml'), frozen('data/environment/color_engine_preset.xml'));
  const production = ['NightVisionProfile.cs','WorldLutBaker.cs','WorldColorMatrix.cs',
    'CombatFxCatalog.cs','BulletVisualCatalog.cs','WorldLightSettings.cs'];
  const packages = fs.readFileSync(path.join(repo, 'launcher/Directory.Packages.props'), 'utf8');
  const version = name => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = packages.match(new RegExp('<PackageVersion Include="' + escaped + '" Version="([^"]+)"'));
    assert(found, 'Missing declared package: ' + name); return found[1];
  };
  const references = ['Newtonsoft.Json','xunit','SkiaSharp'].map(name =>
    `<PackageReference Include="${name}" Version="${version(name)}"/>`);
  if (process.platform === 'linux') references.push(
    `<PackageReference Include="SkiaSharp.NativeAssets.Linux.NoDependencies" Version="${version('SkiaSharp')}"/>`);
  const sources = production.map(file => path.join(repo, 'launcher/src/Guardian/WorldCompositor', file));
  sources.push(path.join(repo, 'launcher/tests/Guardian/VisualAuthoringBoundaryTests.cs'));
  fs.writeFileSync(path.join(temporary, 'Replay.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
<PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><EnableDefaultCompileItems>false</EnableDefaultCompileItems><Nullable>disable</Nullable></PropertyGroup>
<ItemGroup>${references.join('')}</ItemGroup><ItemGroup>${sources.map(source => `<Compile Include="${xml(source)}"/>`).join('')}<Compile Include="FrozenChecks.cs"/><Compile Include="Program.cs"/></ItemGroup></Project>`);
  fs.writeFileSync(path.join(temporary, 'Program.cs'), `using System;using System.Collections.Generic;using System.IO;using System.Linq;using System.Text.Json;using System.Xml.Linq;
using Xunit;using CF7Launcher.Tests.Guardian;using CF7Launcher.Guardian.WorldCompositor;
var results=new List<object>();var controls=new VisualAuthoringBoundaryTests();
void Pass(string name,Action action){action();results.Add(new{test=name,status="PASS"});}
Pass("current profile projection",controls.CurrentNightVisionProfilesProjectTheirAuthoredValues);
Pass("authored profile/style/intensity",controls.AuthorsMayAddProfilesAndChangeStylesAndIntensity);
foreach(bool duplicate in new[]{false,true})Pass("invalid profile duplicate="+duplicate,()=>controls.InvalidNightVisionNumbersAndDuplicateIdentitiesStillFail(duplicate));
foreach(int count in new[]{1,4,8})Pass("muzzle variants="+count,()=>controls.AuthoredMuzzleVariantsAreNotLimitedToTheHistoricalThree(count));
foreach(string mutation in new[]{"frame","casing","variant-budget","missing-atlas","corrupt-atlas"})Pass("effect defect="+mutation,()=>controls.InvalidFrameReferencesStaticStampsAndMissingResourcesStillFail(mutation));
foreach(bool remove in new[]{false,true})Pass("derived sound defect remove="+remove,()=>controls.DerivedSoundClosureIsRequiredRegardlessOfTheAuthoredCueCount(remove));
var old=new FrozenChecks();FrozenChecks.Xml=args[0];
Pass("frozen unmodified profile control",old.AuthoredRolesKeepTargetsAndEnvironmentAsIndependentAssists);
foreach(string mutation in new[]{"add-profile","intensity","style"}) {
  var document=XDocument.Load(args[0]);
  if(mutation=="add-profile") {var clone=new XElement(document.Root.Elements("PresetSet").First(set=>set.Element("VisionEffects")!=null));clone.SetElementValue("name","作者新增552");document.Root.Add(clone);}
  else {var effects=document.Root.Elements("PresetSet").Single(set=>(string)set.Element("name")=="浅红夜视仪").Element("VisionEffects");effects.SetElementValue(mutation=="intensity"?"UnitStrength":"UnitStyle",mutation=="intensity"?".25":"natural");}
  string changed=Path.GetTempFileName();
  try {
    document.Save(changed);FrozenChecks.Xml=changed;
    var before=Record.Exception(()=>{if(mutation=="style")old.WhiteHotPresetsHaveNeutralPaletteAndSemanticUnitStyle("浅红夜视仪");else old.AuthoredRolesKeepTargetsAndEnvironmentAsIndependentAssists();});
    Assert.NotNull(before);Assert.StartsWith("Xunit.Sdk.",before.GetType().FullName);
    if(mutation=="add-profile"){Assert.Contains("Expected: 8",before.Message);Assert.Contains("Actual:   9",before.Message);}
    VisualAuthoringBoundaryTests.AssertProfileProjection(changed);
    results.Add(new{test=mutation,before="REJECT",after="ACCEPT",diagnostic=before.Message});
  } finally {File.Delete(changed);}
}
foreach(int count in new[]{3,4}) {
  string root=VisualAuthoringBoundaryTests.EffectFixture(count);
  try {var catalog=CombatFxCatalog.Load(root);var before=Record.Exception(()=>FrozenChecks.Muzzle(catalog));
    if(count==3)Assert.Null(before);else {Assert.NotNull(before);Assert.Contains("Expected: 3",before.Message);Assert.Contains("Actual:   4",before.Message);}
    VisualAuthoringBoundaryTests.AssertDeclaredEffectVariants(root,catalog);
    results.Add(new{test="muzzle variants="+count,before=count==3?"ACCEPT":"REJECT",after="ACCEPT",diagnostic=before?.Message});
  } finally {Directory.Delete(root,true);}
}
File.WriteAllText(args[1],JsonSerializer.Serialize(new{kind="ACTUAL_CSHARP_READERS_AND_FROZEN_ASSERTIONS",native="NOT_RUN",results},new JsonSerializerOptions{WriteIndented=true}));
Console.WriteLine("PASS: current controls and all frozen before/after counterexamples");`);
  const started = performance.now();
  const run = cp.spawnSync(options.dotnet, ['run','--project',path.join(temporary,'Replay.csproj'),'-c','Release','--',
    path.join(temporary,'frozen-presets.xml'),path.join(output,'results.json')],
    {cwd:repo,encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});
  fs.writeFileSync(path.join(output, 'stdout.log'), run.stdout || '');
  fs.writeFileSync(path.join(output, 'stderr.log'), run.stderr || '');
  fs.writeFileSync(path.join(output, 'receipt.json'), JSON.stringify({baseline,dotnet:options.dotnet,
    seconds:Number(((performance.now()-started)/1000).toFixed(3)),exitCode:run.status,error:run.error?.message},null,2)+'\n');
  assert(!run.error && run.status === 0, 'Visual replay failed; inspect ' + output + '/stderr.log and stdout.log');
  console.log(JSON.stringify({status:'PASS',baseline,output,results:JSON.parse(fs.readFileSync(path.join(output,'results.json'),'utf8'))},null,2));
} finally {
  fs.rmSync(temporary, {recursive:true,force:true});
}
