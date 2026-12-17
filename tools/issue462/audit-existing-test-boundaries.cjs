'use strict';
// Evidence only: replay the unmodified old suites against exact frozen input
// bytes and candidate bytes. The preload observes readFileSync / CommonJS
// compilation; baseline mode substitutes only tracked repository file bytes.
// It does not patch a fixture, AS2 method, assertion, exception or exit code.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const Module = require('node:module');
const {fileURLToPath} = require('node:url');
const ROOT = path.resolve(__dirname, '../..');
const BASE = '2cfc5a737b7247e07d3fb9bcf817cb05bb4a8d95';
const ADAPTERS = ['tools/cfn-396/as2-source-runtime.js', 'tools/cf6-soldier-assets/offline/as2-source.js'];
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const gitBlob = bytes => crypto.createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
function git(args) { return cp.execFileSync('git', args, {cwd:ROOT,maxBuffer:32*1024*1024}); }

function installPreload() {
  const mode = process.env.CFN462_BOUNDARY_MODE;
  if (mode !== 'baseline' && mode !== 'candidate') throw Error('Invalid evidence mode');
  const receiptPath = process.env.CFN462_BOUNDARY_RECEIPT;
  if (!receiptPath) throw Error('Missing input receipt path');
  const originalRead = fs.readFileSync;
  const originalCompile = Module.prototype._compile;
  const tracked = new Set(git(['ls-files','-z']).toString('utf8').split('\0').filter(Boolean));
  const observed = new Map(), cache = new Map(), auditErrors = [], untracked = new Set();
  let uncaught = null;
  function relative(input) {
    if (typeof input === 'number') return null;
    const file = input instanceof URL ? fileURLToPath(input) : Buffer.isBuffer(input) ? input.toString() : input;
    if (typeof file !== 'string') return null;
    const absolute = path.resolve(file);
    const rel = path.relative(ROOT,absolute).split(path.sep).join('/');
    if (absolute === __filename || rel.startsWith('../') || path.isAbsolute(rel)) return null;
    if (!tracked.has(rel)) { untracked.add(rel); return null; }
    return rel;
  }
  function source(rel, channel, actual) {
    let bytes;
    try {
      if (mode === 'baseline') {
        if (!cache.has(rel)) cache.set(rel, git(['show', BASE + ':' + rel]));
        bytes = cache.get(rel);
      } else bytes = actual || originalRead(path.join(ROOT,rel));
      let row = observed.get(rel);
      if (!row) {
        const baselineBlob = git(['rev-parse', BASE + ':' + rel]).toString().trim();
        row = {path:rel,bytes:bytes.length,sha256:sha256(bytes),gitBlob:gitBlob(bytes),baselineBlob,
          byteIdenticalToBaseline:gitBlob(bytes) === baselineBlob,channels:[],reads:0};
        observed.set(rel,row);
      } else if (row.sha256 !== sha256(bytes)) throw Error('Input changed during evidence run: ' + rel);
      if (!row.channels.includes(channel)) row.channels.push(channel);
      row.reads++;
      return bytes;
    } catch (error) {
      auditErrors.push({path:rel,channel,message:error.message});
      throw error;
    }
  }
  fs.readFileSync = function(input, options) {
    const rel = relative(input);
    if (!rel) return originalRead.apply(fs,arguments);
    const bytes = source(rel,'fs.readFileSync',mode === 'candidate' ? originalRead(input) : null);
    const encoding = typeof options === 'string' ? options : options && options.encoding;
    return encoding ? bytes.toString(encoding) : Buffer.from(bytes);
  };
  Module.prototype._compile = function(content, filename) {
    const rel = relative(filename);
    if (!rel) return originalCompile.call(this,content,filename);
    const bytes = source(rel,'Module._compile');
    // Candidate uses the original loader's exact content argument. Baseline
    // retains the filename (require resolution / __dirname) with frozen bytes.
    return originalCompile.call(this, mode === 'baseline' ? bytes.toString('utf8') : content, filename);
  };
  process.on('uncaughtExceptionMonitor', error => { uncaught = {name:error.name,message:error.message,stack:error.stack}; });
  process.on('exit', exitCode => {
    const receipt = {schema:'cfn462-existing-suite-inputs.v1',mode,baseline:BASE,nativeExecuted:false,
      ports:['fs.readFileSync byte observation/override','Module._compile byte observation/override'],
      node:process.version,v8:process.versions.v8,exitCode,uncaught,auditErrors,
      inputs:[...observed.values()].sort((a,b)=>a.path.localeCompare(b.path)),
      untrackedRepositoryReads:[...untracked].sort()};
    fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n');
  });
}

function lastJson(stdout) {
  for (const line of stdout.toString('utf8').trim().split(/\r?\n/).reverse()) {
    try { return JSON.parse(line); } catch (_) {}
  }
  return null;
}
function failureSignature(stdout, stderr, receipt) {
  const rows = [];
  for (const line of stdout.toString('utf8').split(/\r?\n/)) {
    try { const row=JSON.parse(line); if(row.status==='FAIL') rows.push({case:row.case,reason:row.reason}); } catch (_) {}
  }
  for (const match of stderr.toString('utf8').matchAll(/^FAIL (.+)\r?\n([^\r\n]+)/gm))
    rows.push({case:match[1],reason:match[2]});
  if (!rows.length && receipt.uncaught) rows.push({uncaught:receipt.uncaught.name,reason:receipt.uncaught.message});
  return rows;
}
function knownBoundary(name,run) {
  const summary=run.testSummary,failures=run.failureSignature;
  if(name==='test-execution') return summary===null&&failures.length===1
    &&failures[0].uncaught==='TypeError'&&failures[0].reason.includes('__stageReturnWorldIdentity');
  if(name==='test-firearm-lifecycle') return summary&&summary.cases===26&&summary.passed===25&&summary.failed===1
    &&failures.length===1&&failures[0].reason.includes('ComboExecution');
  return summary&&summary.cases===33&&summary.passed===2&&summary.failed===31&&failures.length===31
    &&failures.every(row=>/^TypeError: Cannot read properties of undefined \(reading '(长枪|手枪|手枪2|长枪副武器)'\)$/.test(row.reason));
}

function main() {
  const outputArg = process.argv.indexOf('--output');
  const output = path.resolve(ROOT, outputArg < 0 ? 'docs/issue-462/evidence/existing-test-boundaries' : process.argv[outputArg+1]);
  fs.mkdirSync(output,{recursive:true});
  const suites = [
    {name:'test-execution',file:'tools/cfn-396/test-execution.js',boundary:'StaticDeinitializer receives a fixture unit without its expected eventWorld parent'},
    {name:'test-firearm-lifecycle',file:'tools/test-firearm-lifecycle.js',boundary:'StateTransition fixture lacks its ComboExecution dependency'},
    {name:'shoot-tests',file:'tools/fire-cadence/shoot-tests.js',boundary:'old shooting fixtures lack the current equipment binding structure'}
  ];
  const records = [];
  for (const suite of suites) {
    const runs = {};
    for (const mode of ['baseline','candidate']) {
      const prefix=suite.name+'.'+mode;
      const inputFile=prefix+'.inputs.json';
      const command=[process.execPath,'--require',__filename,path.join(ROOT,suite.file)];
      const startedAt=new Date().toISOString(),started=performance.now();
      const result=cp.spawnSync(command[0],command.slice(1),{cwd:ROOT,encoding:null,maxBuffer:16*1024*1024,timeout:120000,
        env:{...process.env,CFN462_BOUNDARY_MODE:mode,CFN462_BOUNDARY_RECEIPT:path.join(output,inputFile)}});
      const stdout=result.stdout||Buffer.alloc(0),stderr=result.stderr||Buffer.alloc(0);
      fs.writeFileSync(path.join(output,prefix+'.stdout.log'),stdout);
      fs.writeFileSync(path.join(output,prefix+'.stderr.log'),stderr);
      if (result.error) throw result.error;
      const receiptBytes=fs.readFileSync(path.join(output,inputFile));
      const receipt=JSON.parse(receiptBytes);
      runs[mode]={command,environment:{CFN462_BOUNDARY_MODE:mode,CFN462_BOUNDARY_RECEIPT:inputFile},
        startedAt,finishedAt:new Date().toISOString(),elapsedMs:Number((performance.now()-started).toFixed(3)),
        exitCode:result.status,signal:result.signal,testSummary:lastJson(stdout),
        failureSignature:failureSignature(stdout,stderr,receipt),
        stdout:{file:prefix+'.stdout.log',sha256:sha256(stdout)},stderr:{file:prefix+'.stderr.log',sha256:sha256(stderr)},
        inputReceipt:{file:inputFile,sha256:sha256(receiptBytes)},inputCount:receipt.inputs.length,
        inputPaths:receipt.inputs.map(row=>row.path),
        auditErrors:receipt.auditErrors,untrackedRepositoryReads:receipt.untrackedRepositoryReads,
        changedInputsFromBaseline:receipt.inputs.filter(row=>!row.byteIdenticalToBaseline).map(row=>row.path)};
      console.log('RECORDED '+mode+' '+suite.name+' exit='+result.status+' inputs='+receipt.inputs.length);
    }
    const sameFailureSignature=JSON.stringify(runs.baseline.failureSignature)===JSON.stringify(runs.candidate.failureSignature);
    const sameInputPaths=JSON.stringify(runs.baseline.inputPaths)===JSON.stringify(runs.candidate.inputPaths);
    const expectedBoundaryObserved=!!(knownBoundary(suite.name,runs.baseline)&&knownBoundary(suite.name,runs.candidate));
    const expectedInputDifferencesOnly=runs.candidate.changedInputsFromBaseline.every(file=>ADAPTERS.includes(file));
    const inputAuditValid=runs.baseline.auditErrors.length===0&&runs.candidate.auditErrors.length===0
      &&runs.baseline.changedInputsFromBaseline.length===0
      &&runs.baseline.untrackedRepositoryReads.length===0&&runs.candidate.untrackedRepositoryReads.length===0;
    records.push({...suite,runs,sameFailureSignature,sameInputPaths,expectedBoundaryObserved,expectedInputDifferencesOnly,inputAuditValid,
      conclusion:runs.baseline.exitCode!==0&&runs.candidate.exitCode!==0&&sameFailureSignature&&sameInputPaths&&expectedBoundaryObserved&&inputAuditValid&&expectedInputDifferencesOnly
        ?'failure reproduced with exact baseline inputs and candidate; remains failed, not credited as a passing suite'
        :'comparison requires investigation; do not classify as a pre-existing fixture failure'});
  }
  const adapters=ADAPTERS.map(file=>{const before=git(['show',BASE+':'+file]),after=fs.readFileSync(path.join(ROOT,file));
    return {path:file,baselineSha256:sha256(before),candidateSha256:sha256(after)};});
  const summary={schema:'cfn462-existing-test-boundaries.v1',baseline:BASE,baselineTree:git(['rev-parse',BASE+'^{tree}']).toString().trim(),
    capturedAt:new Date().toISOString(),
    checkoutHead:git(['rev-parse','HEAD']).toString().trim(),nativeExecuted:false,
    method:'Child-process preload substitutes exact git show baseline bytes for actually-read tracked repository inputs, including unmodified suites and original adapters; candidate observes original bytes. No full archive, business method patch, fixture patch or expected-failure flag.',
    limitation:'File paths and module resolution remain in the candidate checkout; these suites use synchronous reads and the recorded baseline and candidate input sets must agree. Their raw working-tree labels are unchanged fixture output, not the evidence mode.',
    suitesPassed:0,existingFailedSuites:records.length,adapters,
    helper:{path:path.relative(ROOT,__filename),sha256:sha256(fs.readFileSync(__filename))},results:records};
  summary.auditComplete=records.every(r=>r.inputAuditValid&&r.expectedInputDifferencesOnly&&r.sameFailureSignature&&r.sameInputPaths&&r.expectedBoundaryObserved
    &&r.runs.baseline.exitCode!==0&&r.runs.candidate.exitCode!==0);
  fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify(summary,null,2)+'\n');
  console.log(JSON.stringify({auditComplete:summary.auditComplete,suitesPassed:0,existingFailedSuites:records.length,summary:path.relative(ROOT,path.join(output,'summary.json'))}));
  if(!summary.auditComplete)process.exitCode=1;
}

if (process.env.CFN462_BOUNDARY_MODE) installPreload();
else if (require.main === module) main();
