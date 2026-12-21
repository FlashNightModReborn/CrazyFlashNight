#!/usr/bin/env node
'use strict';
// CFN-525: bounded Node source-method microbench. Never AVM1 or game frame timing.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {performance}=require('node:perf_hooks');
const {execFileSync}=require('node:child_process');
function arg(name,fallback){const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1];}
const repo=path.resolve(arg('--repo',''));
const outArg=arg('--out');if(!arg('--repo')||!outArg)throw new Error('Usage: node offline_bench.js --repo GAME_REPO --out OUTPUT_DIR [--adapter SOURCE_ADAPTER_JS]');
const out=path.resolve(outArg),adapterPath=path.resolve(arg('--adapter',path.join(repo,'docs/reports/CFN-525/lab/source_adapter.js')));
const adapterBytes=fs.readFileSync(adapterPath);
const {createAdapter,VARIANTS}=require(adapterPath),adapter=createAdapter(repo);
const sourceFiles=[...new Set([...adapter.files,'tools/cf6-soldier-assets/offline/as2-source.js','tools/fire-cadence/timer-source.js'])].map(file=>({path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(repo,file))).digest('hex')}));
const variants=['current','clamp','center','strict','clamp_strict'].map(name=>VARIANTS.find(v=>v.name===name));
if(variants.some(v=>!v))throw new Error('Adapter does not expose required comparison variants');
const frozen='7ecf4872aba7fe6f4a1333c6ab707042e0e33e1e',seed=52512121,repeats=7,iterations=128;
const baselineTarget={id:'selected',x:450,y:300,z:300,box:{left:425,right:475,top:210,bottom:300}};
function base(id){return {id,mode:'auto',weapon:'m134',speed:50,count:5,D:9,spread:0,seed,noJitter:true,
 muzzle:[0,225,300],target:structuredClone(baselineTarget),ymin:0,ymax:800,range:900,maxFrames:24};}
const overlap=base('overlap-32');overlap.mode='manual';overlap.pointer={x:450,y:245,valid:true};
overlap.targets=Array.from({length:32},(_,i)=>({id:'overlap-'+String(i).padStart(2,'0'),x:450+(i%4),y:300,z:300+(i%3),
 box:{left:425+(i%4),right:475+(i%4),top:210,bottom:300}}));overlap.target=overlap.targets[0];
const invalid=base('fallback-invalid');invalid.target.box={left:450,right:450,top:250,bottom:250};invalid.target.centerHeight='invalid';invalid.target.height=175;
const workloads=[
 {name:'idle',queriesPerSimulatedFrame:0,shotsPerSimulatedFrame:0,input:base('idle')},
 {name:'track-no-fire',queriesPerSimulatedFrame:1,shotsPerSimulatedFrame:0,input:base('track-no-fire')},
 {name:'single',queriesPerSimulatedFrame:1,shotsPerSimulatedFrame:1,input:base('single')},
 {name:'overlap-32',queriesPerSimulatedFrame:1,shotsPerSimulatedFrame:1,input:overlap},
 {name:'continuous-fire',queriesPerSimulatedFrame:2,shotsPerSimulatedFrame:2,input:base('continuous-fire')},
 {name:'multi-consumer-8',queriesPerSimulatedFrame:8,shotsPerSimulatedFrame:8,input:base('multi-consumer-8')},
 {name:'fallback-invalid',queriesPerSimulatedFrame:1,shotsPerSimulatedFrame:1,input:invalid}
];
let sink=0;
function ops(){return {candidateVisits:0,displayQueries:0,temporaryObjects:0,crossEndpointCalls:0,pathSamples:0,cacheHit:0,cacheInvalid:0};}
function selectBatch(w,v,n){
 let sum=0,valid=0;const o=ops(),started=performance.now();
 for(let frame=0;frame<n;frame++)for(let call=0;call<w.queriesPerSimulatedFrame;call++){
  const p=adapter.selectPoint(w.input,v,o);if(p.valid){valid++;sum+=p.worldX+p.worldY+p.worldZ;}else sum+=1;
 }
 const ms=performance.now()-started;sink+=sum;
 return {ms,valid,calls:n*w.queriesPerSimulatedFrame,ops:o};
}
function quantile(values,q){if(!values.length)return null;const v=values.slice().sort((a,b)=>a-b),x=(v.length-1)*q,i=Math.floor(x);return v[i]+(v[Math.ceil(x)]-v[i])*(x-i);}
function stats(v){return {n:v.length,median:quantile(v,.5),p95:quantile(v,.95),p99:quantile(v,.99),min:v.length?Math.min(...v):null,max:v.length?Math.max(...v):null};}
function operationModel(w,v){
 const o=ops();let valid=null;
 if(w.queriesPerSimulatedFrame)valid=adapter.selectPoint(w.input,v,o).valid;
 const multiply=f=>Object.fromEntries(Object.entries(o).map(([k,n])=>[k,n*f]));
 return {workload:w.name,variant:v.name,queryValid:valid,
  frequencySource:'CONTROLLED_SCHEDULE_NOT_OBSERVED_GAME_CADENCE',
  frame:{aimQueries:w.queriesPerSimulatedFrame,plannedShots:w.shotsPerSimulatedFrame,...multiply(w.queriesPerSimulatedFrame)},
  query:w.queriesPerSimulatedFrame?{aimQueries:1,...o}:null,
  shot:w.shotsPerSimulatedFrame?{aimQueries:w.queriesPerSimulatedFrame/w.shotsPerSimulatedFrame,...multiply(w.queriesPerSimulatedFrame/w.shotsPerSimulatedFrame)}:null,
  cacheSemantics:'No new aim history cache. Existing target provider is a controlled port; its producer/update cost is unmeasured.',
  fallbackInvalidArea:w.name==='fallback-invalid'&&!!v.point,
  peakPending:0,peakPendingScope:'synchronous selectPoint model only; not production queues',
  allocationsScope:'temporaryObjects counts modeled native getRect property bags only; Node adapter/harness allocations are excluded from operation counters but INCLUDED in timings'};
}
const raw=[],noise=[],models=[];
for(const w of workloads){
 for(const v of variants)selectBatch(w,v,32);
 for(let i=0;i<repeats;i++){
  // Same-version pair measures noise without a semantic workload change.
  const a=selectBatch(w,variants[0],iterations),b=selectBatch(w,variants[0],iterations);
  noise.push({workload:w.name,repeat:i,order:'current/current',firstMs:a.ms,secondMs:b.ms,deltaMs:b.ms-a.ms,calls:a.calls});
 }
 for(const v of variants){
  models.push(operationModel(w,v));if(v.name==='current')continue;
  for(let i=0;i<repeats;i++){
   const order=i%2===0?'AB':'BA';let a,b;
   if(order==='AB'){a=selectBatch(w,variants[0],iterations);b=selectBatch(w,v,iterations);}
   else {b=selectBatch(w,v,iterations);a=selectBatch(w,variants[0],iterations);}
   if(a.calls!==b.calls)throw new Error('Selection comparison work diverged');
   raw.push({workload:w.name,variant:v.name,repeat:i,order,baselineMs:a.ms,candidateMs:b.ms,deltaMs:b.ms-a.ms,
    sameQueryCalls:a.calls,baselineValid:a.valid,candidateValid:b.valid,baselineOps:a.ops,candidateOps:b.ops});
  }
 }
}
const groups=[];
for(const w of workloads)for(const v of variants.filter(v=>v.name!=='current')){
 const r=raw.filter(r=>r.workload===w.name&&r.variant===v.name),n=noise.filter(r=>r.workload===w.name),calls=r[0].sameQueryCalls;
 groups.push({workload:w.name,variant:v.name,sameWorkDefinition:'same input and same selectPoint invocation count; no flight/contact/damage in timed region',
  batchCalls:calls,orders:r.map(x=>x.order),nodeBatchMs:{baseline:stats(r.map(x=>x.baselineMs)),candidate:stats(r.map(x=>x.candidateMs)),pairedDelta:stats(r.map(x=>x.deltaMs))},
  nodePerQueryMicroseconds:calls?{baseline:stats(r.map(x=>1000*x.baselineMs/calls)),candidate:stats(r.map(x=>1000*x.candidateMs/calls))}:null,
  sameVersionNoiseDeltaMs:stats(n.map(x=>x.deltaMs))});
}
// Exactly 20 controlled shot scenarios per variant, separate from equal-query timing.
// Hit work may differ; report contacts/path samples instead of calling this equal damage work.
const shots=[],shotInputs=[];
for(let i=0;i<20;i++){
 const s=base('bounded-shot-'+i);s.weapon=['m134','pierce','normal'][i%3];s.target.x+=i*3;
 s.target.box.left+=i*3;s.target.box.right+=i*3;s.seed=seed+i;
 if(i%5===1){s.mode='manual';s.pointer={x:s.target.x,y:245,valid:true};}
 if(i%5===2)s.walls=[{left:220,right:250,zmin:0,zmax:800}];
 if(i%5===3){s.target.z=400;s.target.y=400;s.target.box.top=310;s.target.box.bottom=400;}
 if(i%5===4){s.target.box.left=s.target.x+30;s.target.box.right=s.target.x+80;}
 shotInputs.push(s);
}
for(let i=0;i<shotInputs.length;i++)for(const v of (i%2?variants.slice().reverse():variants)){
 const start=performance.now(),r=adapter.shoot(shotInputs[i],v),ms=performance.now()-start;
 shots.push({case:shotInputs[i].id,variant:v.name,weapon:shotInputs[i].weapon,nodeElapsedMs:ms,
  contacts:r.contacts.length,firstContactFrame:r.firstContact?.frame??null,pathSamples:r.ops.pathSamples,
  candidateVisits:r.ops.candidateVisits,displayQueries:r.ops.displayQueries,exitFrame:r.exitFrame??null,
  reason:r.reason,rngDraws:r.rngDraws??0,settlement:'NOT_RUN',queueDamageBudget:'NOT_RUN'});
}
const inputDoc={seed,provenance:'CONTROLLED_INPUTS; quantities are benchmark schedules, not observed live cadence',workloads,shotInputs};
const inputText=JSON.stringify(inputDoc,null,2)+'\n';
if(!adapterBytes.equals(fs.readFileSync(adapterPath)))throw new Error('Adapter changed during benchmark; results not committed');
for(const f of sourceFiles)if(crypto.createHash('sha256').update(fs.readFileSync(path.join(repo,f.path))).digest('hex')!==f.sha256)throw new Error('Source changed during benchmark: '+f.path);
function git(args){return execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();}
const report={status:'OFFLINE_NODE_BENCH_COMPLETED',baseline:frozen,actualCheckout:{commit:git(['rev-parse','HEAD']),tree:git(['rev-parse','HEAD^{tree}'])},
 sourceFiles,adapterSha256:crypto.createHash('sha256').update(adapterBytes).digest('hex'),inputSha256:crypto.createHash('sha256').update(inputText).digest('hex'),
 environment:{node:process.version,v8:process.versions.v8,platform:process.platform,arch:process.arch,cpu:os.cpus()[0]?.model},
 configuration:{seed,repeats,iterations,warmupIterations:32,variants:variants.map(v=>v.name)},
 evidenceBoundary:{operationCounts:'modeled intended AS2 work; display query and getRect allocation are controlled ports',
  nodeTiming:'ACTUALLY_RUN; includes JS/vm/adapter overhead, JIT and GC noise; never converted to AVM1 costs',
  nativeMicrobench:'NOT_RUN',gameFrameP50P95P99:'NOT_RUN',nativeGC:'NOT_RUN',actualDamageWork:'NOT_RUN',productionCacheUpdater:'NOT_MEASURED'},
 selectionComparisons:groups,operationModels:models,rawSelectionPairs:raw,sameVersionNoise:noise,
 boundedShot:{countPerVariant:20,sameDamageWork:false,interpretation:'SOURCE_METHODS_WITH_CONTROLLED_PORTS; no settlement. Contact count difference is reported, not suppressed.',
  summaries:variants.map(v=>{const r=shots.filter(x=>x.variant===v.name);return {variant:v.name,runs:r.length,nodeElapsedMs:stats(r.map(x=>x.nodeElapsedMs)),contacts:r.reduce((s,x)=>s+x.contacts,0),pathSamples:r.reduce((s,x)=>s+x.pathSamples,0),rngDraws:r.reduce((s,x)=>s+x.rngDraws,0)};}),rows:shots},
 caution:'Seven batches support a noise check, not stable tail prediction. All median/P95/P99 here are Node batches/queries, not game frames.',sink};
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'bench-inputs.json'),inputText);fs.writeFileSync(path.join(out,'bench.json'),JSON.stringify(report,null,2)+'\n');
const md=['# CFN-525 离线性能分层','',
 '**实际运行：Node 方法体微测。AVM1 微测、游戏整帧与原生 GC：NOT_RUN。**','',
 '固定输入、32轮预热、128轮成对批次、7次重复和 AB/BA 换序；同版 current/current 单列噪声。selectPoint 定时区只比较相同查询工作量，未混入命中数量。','',
 '| 负载 | 候选 | 每批查询 | 基线中位 ms | 候选中位 ms | 配对差中位 ms | 同版噪声差 P95 ms |','|---|---|---:|---:|---:|---:|---:|'];
for(const g of groups)md.push(`| ${g.workload} | ${g.variant} | ${g.batchCalls} | ${g.nodeBatchMs.baseline.median.toFixed(4)} | ${g.nodeBatchMs.candidate.median.toFixed(4)} | ${g.nodeBatchMs.pairedDelta.median.toFixed(4)} | ${g.sameVersionNoiseDeltaMs.p95.toFixed(4)} |`);
md.push('','完整分母、P95/P99、每帧/每查询/每发操作模型和原始配对见 bench.json。频次是控制调度，不是实机调用统计。','',
 'getRect 在离线为受控边界输入；displayQueries 与 temporaryObjects 记拟议原生调用及属性袋数量，Node适配器本身对象分配没有加入操作计数，但存在于计时中。原生缓存生产者成本未测；未声称已有框缓存永远新鲜。同步模型峰值积压为0，不代表生产队列。','',
 '每候选另外运行20个完整受控shot，碰撞工作量不相等，逐项报告contacts/pathSamples；这些时间不能解释为同伤害工作量性能或真实扣血结果。七次批次的P99仅描述本次样本，不能签收尾延迟。');
fs.writeFileSync(path.join(out,'BENCHMARK.md'),md.join('\n')+'\n');
console.log(JSON.stringify({status:report.status,selectionPairs:raw.length,noisePairs:noise.length,shotRuns:shots.length,out,nodeOnly:true}));
