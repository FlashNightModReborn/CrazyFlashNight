#!/usr/bin/env node
'use strict';
// Read-only cloud checks. This entry point never builds SWFs or generates repo
// outputs. Run the existing generators separately before the final frozen run.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const ROOT = fs.realpathSync(path.resolve(__dirname, '../..'));
const BASELINE = '4ff9a888bc7e861e2417440c0b3d43a4e13ebe4d';
const MAX_PARALLEL = 3;
const PYTHON = process.env.PYTHON || 'python3';
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const slash = value => value.split(path.sep).join('/');
const relative = (root, value) => slash(path.relative(root, value));
const json = value => JSON.stringify(value, null, 2) + '\n';
const env = {...process.env, PYTHONDONTWRITEBYTECODE:'1'};
const nativeEvidence = {
  cs6Compilation:'not-executed', candidateSwfBuild:'not-executed',
  avm1Execution:'not-executed', nativeFrameOrdering:'not-executed',
  avm1PerformanceAndGC:'not-executed', runtimePromotion:'not-executed'
};
function writeJson(file, value) { fs.writeFileSync(file, json(value)); }
function git(args, options = {}) {
  return cp.execFileSync('git', args, {cwd:ROOT, env, maxBuffer:128 * 1024 * 1024, ...options});
}
function gitText(args) { return git(args, {encoding:'utf8'}).trim(); }
function nulList(bytes) { return bytes.toString('utf8').split('\0').filter(Boolean); }
function inside(parent, target) {
  const rel = path.relative(parent, target);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
function canonicalProspective(file) {
  let ancestor = path.resolve(file);
  const suffix = [];
  while (!fs.existsSync(ancestor)) {
    const next = path.dirname(ancestor);
    if (next === ancestor) throw new Error('No existing output ancestor: ' + file);
    suffix.unshift(path.basename(ancestor)); ancestor = next;
  }
  return path.join(fs.realpathSync(ancestor), ...suffix);
}
function outputDirectory(value, create) {
  const output = canonicalProspective(value);
  if (inside(ROOT, output)) throw new Error('--output must be outside the repository (including symlink resolution)');
  if (create) {
    if (fs.existsSync(output) && (!fs.statSync(output).isDirectory() || fs.readdirSync(output).length)) {
      throw new Error('--output must be a new or empty directory; keep earlier evidence intact');
    }
    fs.mkdirSync(output, {recursive:true});
    for (const name of ['logs','reports']) fs.mkdirSync(path.join(output, name));
  }
  return output;
}
function hashFile(file) {
  const fd = fs.openSync(file, 'r'), hash = crypto.createHash('sha256'), block = Buffer.allocUnsafe(256 * 1024);
  try { let count; while ((count = fs.readSync(fd, block, 0, block.length, null)) > 0) hash.update(block.subarray(0, count)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function inputInventory() {
  const tracked = nulList(git(['ls-files','-z']));
  const untracked = nulList(git(['ls-files','--others','--exclude-standard','-z']));
  const changed = new Set(nulList(git(['diff','--name-only','-z',BASELINE])).concat(untracked));
  const selected = new Set([...tracked, ...untracked].filter(file => {
    if (changed.has(file)) return true;
    if (/\.md$/i.test(file)) return true; // doc-only checks repo-wide Markdown.
    if (!/^(scripts|tools|data|config)\//.test(file)) return false;
    return /\.(?:as|js|cjs|mjs|json|py|ts|tsx|xml|xfl|ps1|psm1|csv|toml|ya?ml)$/i.test(file);
  }));
  // Full --check also reads ignored compile-only classpaths. Their exact paths
  // come from the real generated manifest, never a second generator catalog.
  const generated = 'tmp/asloader-modules/manifest.json';
  selected.add(generated);
  if (fs.existsSync(path.join(ROOT, generated))) {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, generated), 'utf8'));
    for (const file of Object.keys(manifest.outputs || {})) {
      if (!inside(ROOT, path.resolve(ROOT, file))) throw new Error('Generated output escapes repo: ' + file);
      selected.add(file);
    }
  }
  const files = [...selected].sort().map(file => {
    const absolute = path.join(ROOT, file);
    if (!fs.existsSync(absolute)) return {path:file, present:false};
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) {
      const target = fs.readlinkSync(absolute);
      return {path:file, present:true, kind:'symlink', target, sha256:sha256('symlink\0' + target)};
    }
    if (!stat.isFile()) return {path:file, present:true, kind:'non-file'};
    return {path:file, present:true, kind:'file', bytes:stat.size, sha256:hashFile(absolute)};
  });
  const status = git(['status','--porcelain=v1','-z']);
  const diff = git(['diff','--binary',BASELINE]);
  const identity = {
    baseline:gitText(['rev-parse',BASELINE + '^{commit}']),
    head:gitText(['rev-parse','HEAD']), branch:gitText(['rev-parse','--abbrev-ref','HEAD']),
    shallow:gitText(['rev-parse','--is-shallow-repository']) === 'true',
    gitStatusSha256:sha256(status), trackedDiffSha256:sha256(diff)
  };
  return {
    schema:'cfn-fire-cadence-source-manifest.v1', capturedAt:new Date().toISOString(),
    identity, fingerprint:sha256(JSON.stringify({identity,files})),
    selection:'All changed/untracked files; all tracked Markdown; source/data/config text under scripts, tools, data and config; generated module output paths from tmp/asloader-modules/manifest.json.',
    limits:'Conservative input inventory, not OS-level read tracing. Absent unrelated sparse-checkout files are recorded; each original check still enforces its actual input closure.',
    selectedFiles:files.length, presentFiles:files.filter(row => row.present).length,
    absentFiles:files.filter(row => !row.present).length, files
  };
}
function frozenSources() {
  const dir = 'scripts/类定义/org/flashNight/arki/unit/Action/Shoot/';
  const files = ['ShootCore','ShootInitCore','WeaponFireCore','ReloadManager','LongGunSubWeaponCore'].map(name => dir + name + '.as');
  files.push('scripts/类定义/org/flashNight/arki/unit/UnitComponent/Routing/StateTransition.as');
  return files.map(file => {
    const bytes = git(['show',BASELINE + ':' + file]);
    return {ref:BASELINE, path:file, bytes:bytes.length, sha256:sha256(bytes)};
  });
}
function difference(before, after) {
  const a = new Map(before.files.map(row => [row.path, row]));
  const b = new Map(after.files.map(row => [row.path, row]));
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  return {
    changed:before.fingerprint !== after.fingerprint,
    identityChanged:JSON.stringify(before.identity) !== JSON.stringify(after.identity),
    paths:paths.filter(file => JSON.stringify(a.get(file)) !== JSON.stringify(b.get(file)))
  };
}
function plan(output) {
  const node = (id, script, evidenceKind, extra = [], reportFile = null, structured = true) =>
    ({id, command:process.execPath, args:[script, ...extra], evidenceKind, reportFile, structured});
  const report = name => path.join(output, 'reports', name + '.json');
  return {
    sequential:[
      node('generator-collapsed','tools/assemble-collapsed-frame.js','generator-consistency',['--check'],null,false),
      {id:'generator-modules',command:PYTHON,args:['tools/build-asloader-modules.py','--check'],
        evidenceKind:'generator-consistency',structured:true}
    ],
    parallel:[
      node('timer','tools/fire-cadence/timer-tests.js','source-simulation',['--json',report('timer')],report('timer')),
      node('shoot','tools/fire-cadence/shoot-tests.js','source-simulation'),
      node('consumer','tools/fire-cadence/consumer-tests.js','source-simulation'),
      node('enemy','tools/fire-cadence/consumer-enemy-tests.js','source-simulation-with-explicit-stub'),
      node('warmup','tools/fire-cadence/warmup-tests.js','source-simulation',['--json',report('warmup')],report('warmup')),
      node('native-probe','tools/fire-cadence/native-probe-test.js','source-probe-and-negative-oracle'),
      node('cost-counts','tools/fire-cadence/cost-counts.js','source-operation-counts',['--json',report('cost-counts')],report('cost-counts')),
      node('balance-test','tools/fire-cadence/balance-test.js','source-data-and-formula-tests',['--repo',ROOT,'--out',report('balance-test')],report('balance-test')),
      node('consumer-fixture','tools/fire-cadence/consumer-fixture-check.js','syntax-and-fixture-preparation-only'),
      node('firearm-candidate','tools/test-firearm-lifecycle.js','source-simulation'),
      node('firearm-frozen','tools/test-firearm-lifecycle.js','frozen-source-with-current-adapters',['--source-ref',BASELINE]),
      node('syntax','tools/fire-cadence/syntax-check.js','bom-and-type-erased-shape-only'),
      {id:'git-diff-check',command:'git',args:['diff','--check',BASELINE],evidenceKind:'git-whitespace-check',structured:false},
      node('docs','tools/validate-doc-governance.js','doc-only-existing-gate',['--doc-only'],null,false)
    ]
  };
}
function structuredOutput(stdout, reportFile) {
  if (reportFile && fs.existsSync(reportFile)) return JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const text = stdout.toString('utf8').trim();
  try { return JSON.parse(text); } catch {}
  for (const line of text.split(/\r?\n/).reverse()) {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {}
  }
  return null;
}
function metrics(value) {
  if (!value || typeof value !== 'object') return {};
  const out = {};
  for (const key of ['assertions','checks','failed','unexpected','parsedMethods','bridgeSelfChecks','scenarios']) {
    if (Number.isFinite(value[key])) out[key] = value[key];
  }
  if (typeof value.passed === 'number') out.passedCases = value.passed;
  if (typeof value.cases === 'number') out.cases = value.cases;
  else if (Array.isArray(value.cases)) out.cases = value.cases.length;
  else if (Array.isArray(value.tests)) out.cases = value.tests.length;
  if (typeof value.files === 'number') out.files = value.files;
  else if (Array.isArray(value.files)) out.files = value.files.length;
  if (Array.isArray(value.rows) && value.schema === 'cfn-fire-cadence-cost-counts.v1') out.scenarios = value.rows.length;
  return out;
}
function reportedFailure(value) {
  if (!value) return false;
  return value.passed === false || value.failed > 0 || value.unexpected > 0 ||
    ['failed','error'].includes(value.status) || ['failed','error'].includes(value.result);
}
function runOne(job, output, quiet = false) {
  const startedAt = new Date().toISOString(), start = process.hrtime.bigint();
  if (!quiet) console.log(JSON.stringify({event:'start',job:job.id,evidenceKind:job.evidenceKind}));
  return new Promise(resolve => {
    let child;
    child = cp.execFile(job.command, job.args, {cwd:ROOT, env, encoding:'buffer', maxBuffer:Infinity},
      (error, stdout, stderr) => {
        stdout = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '');
        stderr = Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr || '');
        const stdoutPath = path.join(output, 'logs', job.id + '.stdout.log');
        const stderrPath = path.join(output, 'logs', job.id + '.stderr.log');
        fs.writeFileSync(stdoutPath, stdout); fs.writeFileSync(stderrPath, stderr);
        let structured = null, parseError = null;
        try { structured = structuredOutput(stdout, job.reportFile); } catch (err) { parseError = err.message; }
        if (structured && !job.reportFile) writeJson(path.join(output, 'reports', job.id + '.json'), structured);
        const code = !error ? 0 : typeof error.code === 'number' ? error.code : child.exitCode;
        const success = !error && !reportedFailure(structured) && (!job.structured || structured !== null) && !parseError;
        const row = {
          id:job.id, cwd:ROOT, command:job.command, args:job.args, evidenceKind:job.evidenceKind,
          startedAt, endedAt:new Date().toISOString(), durationMs:Number(process.hrtime.bigint() - start) / 1e6,
          exitCode:code, signal:error?.signal || child.signalCode || null, status:success ? 'passed' : 'failed',
          processError:error ? {code:error.code, message:error.message, killed:!!error.killed} : null,
          structuredParseError:parseError, metrics:metrics(structured),
          stdout:{path:relative(output,stdoutPath),bytes:stdout.length,sha256:sha256(stdout)},
          stderr:{path:relative(output,stderrPath),bytes:stderr.length,sha256:sha256(stderr)}
        };
        if (job.structured && !structured) row.reportError = 'Expected structured result is absent; inspect full logs.';
        if (structured) row.reportedEvidence = structured.evidence || null;
        const reportPath = job.reportFile || path.join(output, 'reports', job.id + '.json');
        if (fs.existsSync(reportPath)) row.report = {path:relative(output,reportPath),sha256:hashFile(reportPath)};
        writeJson(path.join(output,'reports',job.id + '.receipt.json'),row);
        if (!quiet) console.log(JSON.stringify({event:'finish',job:job.id,status:row.status,exitCode:row.exitCode,metrics:row.metrics}));
        resolve(row);
      });
  });
}
async function limited(jobs, count, run) {
  const results = new Array(jobs.length); let next = 0;
  await Promise.all(Array.from({length:Math.min(count,jobs.length)}, async () => {
    for (;;) { const index = next++; if (index >= jobs.length) return; results[index] = await run(jobs[index]); }
  }));
  return results;
}
function version(command, args) {
  try { return cp.execFileSync(command,args,{cwd:ROOT,env,encoding:'utf8'}).trim(); }
  catch (error) { return {error:error.message}; }
}
function artifactManifest(output) {
  const rows = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name !== 'artifacts.json') rows.push({path:relative(output,file),bytes:fs.statSync(file).size,sha256:hashFile(file)});
    }
  }
  visit(output);
  return {schema:'cfn-fire-cadence-cloud-artifacts.v1',files:rows,scope:'All produced files except this manifest itself.'};
}
async function selfTest() {
  let checks = 0;
  assert.deepEqual(structuredOutput(Buffer.from('PASS x\n{"cases":2,"passed":2}\n')), {cases:2,passed:2}); checks++;
  assert.deepEqual(metrics({tests:[{},{}],passed:2,failed:0}), {failed:0,passedCases:2,cases:2}); checks++;
  assert.ok(reportedFailure({failed:1})); checks++;
  assert.throws(() => outputDirectory(ROOT,false), /outside/); checks++;
  let active = 0, peak = 0;
  const rows = await limited(Array.from({length:9},(_,n)=>n), MAX_PARALLEL, async n => {
    active++; peak=Math.max(peak,active);
    await new Promise(resolve => setTimeout(resolve,2));
    active--; return n;
  });
  assert.equal(peak,MAX_PARALLEL); assert.deepEqual(rows,[0,1,2,3,4,5,6,7,8]); checks+=2;
  const output = outputDirectory(path.join(os.tmpdir(),'cfn-cloud-runner-selftest-' + process.pid + '-' + Date.now()),true);
  try {
    const run = (id,code) => runOne({id,command:process.execPath,args:['-e',code],evidenceKind:'runner-synthetic-self-test',structured:true},output,true);
    const ok = await run('ok','console.error("warning remains evidence");console.log(JSON.stringify({checks:7,passed:true}))');
    const bad = await run('bad','console.log(JSON.stringify({failed:1}));console.error("failure retained");process.exit(3)');
    assert.equal(ok.status,'passed'); assert.equal(ok.metrics.checks,7); checks+=2;
    assert.equal(bad.status,'failed'); assert.equal(bad.exitCode,3); checks+=2;
    assert.equal(fs.readFileSync(path.join(output,bad.stderr.path),'utf8'),'failure retained\n'); checks++;
    assert.equal(hashFile(path.join(output,bad.stdout.path)),bad.stdout.sha256); checks++;
  } finally { fs.rmSync(output,{recursive:true,force:true}); }
  console.log(JSON.stringify({suite:'cloud-verifier-self-test',passed:true,checks,nativeEvidence}));
}
async function main() {
  const args = process.argv.slice(2);
  const usage = 'Usage: node tools/fire-cadence/cloud-verify.js --output <new-empty-directory-outside-repo> [--plan]\n' +
    '       node tools/fire-cadence/cloud-verify.js --self-test\n' +
    'Generator --check commands run sequentially; remaining checks use at most 3 execFile children.\n' +
    'No generators, native compiler, SWF execution or deployment are invoked.';
  if (args.includes('--help')) { console.log(usage); return; }
  if (args.length === 1 && args[0] === '--self-test') { await selfTest(); return; }
  let outputArg = null, planOnly = false;
  for (let i=0; i<args.length; i++) {
    if (args[i] === '--output' && args[i+1] && !args[i+1].startsWith('--') && outputArg === null) outputArg=args[++i];
    else if (args[i] === '--plan' && !planOnly) planOnly=true;
    else throw new Error('Unknown, duplicate or incomplete option: ' + args[i] + '\n' + usage);
  }
  if (!outputArg && !planOnly) throw new Error(usage);
  const output = outputArg ? outputDirectory(outputArg,!planOnly) : '<external-output>';
  const jobs = plan(output);
  if (planOnly) { console.log(json({cwd:ROOT,baseline:BASELINE,maxParallel:MAX_PARALLEL,...jobs,nativeEvidence})); return; }
  const startedAt = new Date().toISOString();
  let before = null, results = [], finalSummary;
  try {
    before = inputInventory();
    writeJson(path.join(output,'source-before.json'),before);
    writeJson(path.join(output,'frozen-source-inputs.json'),{baseline:BASELINE,files:frozenSources(),
      limits:'Frozen lifecycle/cost bodies run with current Node adapters. This is not a frozen native SWF run.'});
    fs.writeFileSync(path.join(output,'candidate-tracked.patch'),git(['diff','--binary',BASELINE]));
    writeJson(path.join(output,'plan.json'),{cwd:ROOT,baseline:BASELINE,maxParallel:MAX_PARALLEL,...jobs});
    for (const job of jobs.sequential) results.push(await runOne(job,output));
    results.push(...await limited(jobs.parallel,MAX_PARALLEL,job=>runOne(job,output)));
    const after = inputInventory(), drift = difference(before,after);
    writeJson(path.join(output,'source-after.json'),after);
    finalSummary = {
      schema:'cfn-fire-cadence-cloud-verification.v1',startedAt,endedAt:new Date().toISOString(),
      status:results.every(row=>row.status==='passed') && !drift.changed ? 'passed' : 'failed',
      baseline:BASELINE,repository:ROOT,output,maxParallel:MAX_PARALLEL,
      environment:{node:process.version,nodeExecutable:process.execPath,python:version(PYTHON,['--version']),git:version('git',['--version'])},
      source:{beforeFingerprint:before.fingerprint,afterFingerprint:after.fingerprint,drift},
      totals:{commands:results.length,passed:results.filter(row=>row.status==='passed').length,failed:results.filter(row=>row.status!=='passed').length,
        reportedAssertions:results.reduce((n,row)=>n+(row.metrics.assertions||0),0),
        reportedChecks:results.reduce((n,row)=>n+(row.metrics.checks||0),0)},
      results,nativeEvidence,
      interpretation:'Passed means these recorded cloud checks passed on a stable selected source inventory. Source simulations, syntax preparation and formula audits do not establish CS6 compilation, AVM1 behavior or performance.',
      limits:['Original checks and failure exit codes are retained; stderr warnings alone are not failures.',
        'All stdout/stderr bytes are retained without maxBuffer truncation.',
        'A nonzero generator/doc gate is not bypassed; remaining checks still run to provide evidence.',
        'Counts are read from each result, never asserted against a copied historical total.',
        'No --expect-baseline relaxation is passed to frozen lifecycle tests.',
        'Only git-tracked differences are in candidate-tracked.patch; new source is identified in the SHA256 manifest.']
    };
  } catch (error) {
    finalSummary = {schema:'cfn-fire-cadence-cloud-verification.v1',status:'failed',
      startedAt,endedAt:new Date().toISOString(),baseline:BASELINE,repository:ROOT,output,
      fatalError:error.stack || String(error),completedResults:results,nativeEvidence};
  }
  writeJson(path.join(output,'summary.json'),finalSummary);
  writeJson(path.join(output,'artifacts.json'),artifactManifest(output));
  console.log(json({status:finalSummary.status,summary:path.join(output,'summary.json'),totals:finalSummary.totals,
    sourceDrift:finalSummary.source?.drift,nativeEvidence}));
  if (finalSummary.status !== 'passed') process.exitCode = 1;
}
if (require.main === module) main().catch(error => { console.error(error.stack); process.exitCode=2; });
module.exports = {plan,metrics,structuredOutput,reportedFailure,limited,difference,inside};
