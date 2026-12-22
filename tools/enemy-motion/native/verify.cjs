#!/usr/bin/env node
'use strict';
const {fs,path,sha256,readJson,writeJson,options,bom,assertInputIdentity}=require('./common.cjs');
const zlib=require('node:zlib');
const PREFIX='ENEMY_MOTION_NATIVE ';
function validateTrace(text,manifest){
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/),rows=[];
  for(const line of lines)if(line.startsWith(PREFIX)){
    if(line.length>1024*1024)throw Error('Oversized native trace row');
    const row=JSON.parse(line.slice(PREFIX.length));
    if(row.schema!=='enemy-motion-native/v1')throw Error('Unknown native schema');rows.push(row);
  }
  if(!rows.some(row=>row.runId===manifest.runId))return {status:'NOT_RUN',reason:'No native rows for this fresh run-id'};
  for(const row of rows)if(row.runId!==manifest.runId||row.inputDigest!==manifest.inputDigest
    ||row.mode!==manifest.mode||row.variant!==manifest.variant)throw Error('Foreign/stale native row or mismatched inputs');
  if(rows[0].kind!=='begin'||rows.at(-1).kind!=='end')throw Error('Native stream missing ordered begin/end');
  const one=kind=>{const found=rows.filter(row=>row.kind===kind);if(found.length!==1)throw Error('Expected exactly one '+kind);return found[0];};
  const begin=one('begin'),summary=one('summary'),end=one('end');
  if(!/^[A-Z]+ 20,\d+,\d+,\d+$/.test(begin.playerVersion||''))throw Error('Trace does not identify Flash Player 20');
  if(begin.seed!==manifest.seed)throw Error('Native seed differs from prepared input');
  if(manifest.loaderXfl && (begin.viewportWidth!==manifest.loaderXfl.width || begin.viewportHeight!==manifest.loaderXfl.height))throw Error('Native viewport differs from prepared isolated XFL');
  const starts=[...text.matchAll(/^FocusedTestRunId enemy-motion-contract Start: ([a-f0-9]{32})\r?$/gm)];
  const ends=[...text.matchAll(/^FocusedTestRunId enemy-motion-contract Complete: ([a-f0-9]{32})\r?$/gm)];
  if(starts.length!==1||ends.length!==1||starts[0][1]!==ends[0][1]||starts[0].index>=ends[0].index)throw Error('Focused run block is not unique and ordered');
  if(text.indexOf(PREFIX)<starts[0].index||text.lastIndexOf(PREFIX)>ends[0].index)throw Error('Native rows outside focused run block');
  if(/\[TEST_FAIL\]|(?:^|\n)\s*\[FAIL\]|Tests Failed:\s*[1-9]/.test(text))throw Error('Failure sentinel in native evidence');
  const assertions=rows.filter(row=>row.kind==='assert'),ids=new Set();
  for(const row of assertions){if(ids.has(row.id))throw Error('Duplicate assertion '+row.id);ids.add(row.id);if(row.ok!==true)throw Error('Failed assertion '+row.id);}
  if(summary.failed!==0||summary.passed!==assertions.length||summary.cleanup!==true||end.status!=='PASS')throw Error('Native summary/cleanup mismatch');
  const required=manifest.mode==='performance'?['cleanup.fixture']:manifest.requiredContractIds;
  for(const id of required)if(!ids.has(id))throw Error('Missing native contract '+id);
  const performance=[];
  if(manifest.mode==='performance'){
    for(const caseId of manifest.performanceCases){const matches=rows.filter(row=>row.kind==='performance'&&row.caseId===caseId);
      if(matches.length!==1)throw Error('Missing/duplicate performance case '+caseId);const row=matches[0];
      if(!Array.isArray(row.samples)||row.samples.length!==120||row.samples.some(n=>!Number.isFinite(n)||n<0)
        ||!Number.isInteger(row.requests)||row.requests<1||row.accepted!==row.requests||!Number.isInteger(row.hitTests)||row.hitTests<1)throw Error('Invalid measured work '+caseId);
      const sorted=[...row.samples].sort((a,b)=>a-b),percentile=p=>sorted[Math.ceil(p*sorted.length)-1];
      performance.push({caseId,requests:row.requests,accepted:row.accepted,hitTests:row.hitTests,
        actors:row.actors,requestsPerBatch:row.requestsPerBatch,p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),
        measurement:'synchronous candidate microbenchmark, millisecond timer; not whole-frame or GC'});
    }
  }
  return {status:manifest.mode==='performance'?'MEASURED':'PASS',focusedRunId:starts[0][1],assertions:assertions.length,
    playerVersion:begin.playerVersion,viewport:[begin.viewportWidth,begin.viewportHeight],performance,
    productionJourney:'NOT_RUN',performanceQualification:'NOT_RUN',notSigned:manifest.notSigned};
}
function inspectSwf(bytes,manifest){
  if(bytes.length<8)throw Error('Truncated SWF evidence');
  const signature=bytes.subarray(0,3).toString('ascii');let body;
  if(signature==='FWS')body=bytes.subarray(8);else if(signature==='CWS')body=zlib.inflateSync(bytes.subarray(8),{maxOutputLength:128*1024*1024});else throw Error('Unsupported SWF signature');
  if(body.length+8!==bytes.readUInt32LE(4))throw Error('SWF declared length mismatch');
  if(manifest.loaderXfl){
    const rectBits=body[0]>>3,rectBytes=Math.ceil((5+4*rectBits)/8);
    if(body.length<rectBytes+4||body.readUInt16LE(rectBytes)/256!==manifest.loaderXfl.frameRate)throw Error('SWF frame rate differs from native fixture');
  }
  for(const value of [manifest.runId,manifest.inputDigest])if(!body.includes(Buffer.from(value)))throw Error('SWF does not contain this run/input identity');
}
function validateInputs(repo,manifest){
  if(manifest.schema!=='enemy-motion-native-input/v1')throw Error('Unknown prepared input schema');
  assertInputIdentity(repo,manifest);
  const template=fs.readFileSync(path.join(repo,manifest.template.path));bom(template,manifest.template.path);
  if(sha256(template)!==manifest.template.sha256)throw Error('Prepared loader changed');
  if((template.toString('utf8').match(/__FOCUSED_RUN_ID__/g)||[]).length!==2)throw Error('Focused placeholder cardinality');
  for(const row of manifest.loaderXfl?.files||[])if(sha256(fs.readFileSync(path.join(repo,row.path)))!==row.sha256)throw Error('Generated native XFL changed: '+row.path);
  for(const row of manifest.overlay?.assets||[]){const file=path.join(path.dirname(path.join(repo,manifest.template.path)),'overlay',row.path);
    if(sha256(fs.readFileSync(file))!==row.overlaySha256)throw Error('Generated diagnostic overlay changed: '+row.path);}
  const directory=path.dirname(path.join(repo,manifest.template.path));
  for(const row of manifest.observerBootstrap?.files||[])if(sha256(fs.readFileSync(path.join(directory,row.name)))!==row.sha256)throw Error('Generated observer bootstrap changed: '+row.name);
  for(const row of manifest.xfl?.files||[])if(sha256(fs.readFileSync(path.join(manifest.xfl.directory,row.path)))!==row.sha256)throw Error('Materialized XFL input changed: '+row.path);
  return {status:'OFFLINE_VALIDATED',nativeStatus:'NOT_RUN',runId:manifest.runId,inputDigest:manifest.inputDigest};
}
function verify(args){
  const repo=path.resolve(args.repo||path.join(__dirname,'../../..')),manifest=readJson(args.manifest);
  validateInputs(repo,manifest);
  const base={schema:'enemy-motion-native-result/v1',runId:manifest.runId,inputDigest:manifest.inputDigest,mode:manifest.mode,variant:manifest.variant};
  if(!args.trace||!args.receipt)return {...base,status:'NOT_RUN',reason:'Both native trace and execution receipt are required',notSigned:manifest.notSigned};
  if(manifest.mode==='integration')return {...base,status:'NOT_RUN',reason:'Integration observations require the actual asset/Host journey matrix; contract parser cannot sign it',notSigned:manifest.notSigned};
  const receipt=readJson(args.receipt),directory=path.dirname(path.resolve(args.receipt));
  if(receipt.schema!=='enemy-motion-native-execution/v1'||receipt.runId!==manifest.runId||receipt.inputDigest!==manifest.inputDigest
    ||receipt.focusedRunnerCompleted!==true||receipt.scratchRestored!==true||receipt.freshEvidence!==true)throw Error('Native execution receipt not complete or not this run');
  const artifacts={};
  for(const key of ['trace','compiler','output','swf']){const item=receipt.artifacts?.[key];
    if(!item||typeof item.path!=='string')throw Error('Missing native artifact '+key);
    const file=path.resolve(directory,item.path),bytes=fs.readFileSync(file);if(sha256(bytes)!==item.sha256)throw Error('Native artifact digest mismatch '+key);artifacts[key]=bytes;}
  if(sha256(fs.readFileSync(args.trace))!==sha256(artifacts.trace))throw Error('Trace argument differs from receipt');
  if(!/^\s*0\s+[^,\r\n]+,\s*0\s+[^,\r\n]+\s*$/.test(artifacts.compiler.toString('utf8').replace(/^\uFEFF/,'')))throw Error('Compiler is not fresh 0/0');
  if(artifacts.output.toString('utf8').includes('ASO 32K branch detected'))throw Error('32K compile retry is not a healthy pass');
  inspectSwf(artifacts.swf,manifest);
  const traceResult=validateTrace(artifacts.trace.toString('utf8'),manifest);
  if(traceResult.status==='NOT_RUN')return {...base,...traceResult};
  if(traceResult.focusedRunId!==receipt.focusedRunId)throw Error('Focused receipt ID differs from trace');
  return {...base,...traceResult,nativeStatus:traceResult.status,compiled:true,candidateExecuted:true,standardEntryVerified:false,artifacts:receipt.artifacts};
}
if(require.main===module){let args;try{args=options(process.argv.slice(2),['--repo','--manifest','--trace','--receipt','--out','--inputs-only']);
  if(!args.manifest)throw Error('--manifest is required');
  const result=args['inputs-only']==='true'?validateInputs(path.resolve(args.repo||path.join(__dirname,'../../..')),readJson(args.manifest)):verify(args);
  if(args.out)writeJson(args.out,result);console.log(JSON.stringify(result));if(result.status==='NOT_RUN')process.exitCode=2;
}catch(error){const failure={schema:'enemy-motion-native-result/v1',status:'FAIL',nativeStatus:'NOT_ACCEPTED',error:String(error.message)};
  if(args?.out)writeJson(args.out,failure);console.error(JSON.stringify(failure));process.exitCode=1;}}
module.exports={validateTrace,inspectSwf,validateInputs,verify};
