'use strict';
// Independent research entry. Reads an explicit frozen source root; never
// compiles, changes game data, invokes a running game or writes that source.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {createPort}=require('./source-port.cjs');
const {scenes}=require('./scenes.cjs');
const {NAMES,EPS,choose}=require('./candidates.cjs');
const {simulate,reference,audit,pointInWall,groundWindow}=require('./replay.cjs');
const oracle=require('./oracle.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function parse(argv){const a={};for(let i=0;i<argv.length;i+=2){if(!argv[i]?.startsWith('--')||!argv[i+1])throw Error('Expected --name value');a[argv[i].slice(2)]=argv[i+1];}return a;}
function negatives(port,all){
 const rows=[],assert=(id,ok,detail)=>{rows.push({id,status:ok?'PASS':'FAIL',detail});if(!ok)throw Error('Negative/control detector failed: '+id);};
 const s=all.find(s=>s.id==='E3/normal-left')||scenes(port,'E3/normal-left')[0];
 const base=choose(s,'baseline',port),good=simulate(s,base,port);
 assert('NC0-negative-x-is-normal-left',!good.reverse,{vx:base.props.速度X,bore:s.pose.bore});
 const bad={...base,props:{...base.props,速度X:-base.props.速度X,速度Y:-base.props.速度Y}};
 const bs=audit(s,bad,[],reference(s,bad));
 assert('NC1-deliberate-reversed-direction',bs.some(x=>x.kind==='reverse-velocity'),bs);
 const thin=all.find(s=>s.id==='E3/thin-between-samples')||scenes(port,'E3/thin-between-samples')[0];
 const tr=choose(thin,'baseline',port),continuous=reference(thin,tr),w=thin.walls[0];
 const endpointOnly=pointInWall(tr.origin.x,tr.origin.z,w)||pointInWall(tr.aim.x,tr.aim.z,w);
 assert('NC2-endpoint-only-wall-check-killed',!!continuous.wall&&!endpointOnly,{endpointOnly,continuousWall:continuous.wall});
 const range=all.find(s=>s.id==='E3/range/925')||scenes(port,'E3/range/925')[0];
 const rr=choose(range,'baseline',port),ri=audit(range,rr,[{x:925,y:-60,frame:20,target:'locked'}],reference(range,rr));
 assert('NC3-injected-original-range-extension',ri.some(x=>x.kind==='physical-range-extension'),ri);
 const rb=all.find(s=>s.id==='E3/rebase/z-shifted-unit')||scenes(port,'E3/rebase/z-shifted-unit')[0];
 const rbr=choose(rb,'bounded_rebase',port),rbi=audit(rb,rbr,[],reference(rb,rbr));
 assert('NC4-origin-skip-respects-z-shift',rbi.some(x=>x.kind==='rebase-skips-unit'&&x.target==='offset'),rbi);
 const low=all.find(s=>s.id==='E3/low-muzzle-entry-and-reexit')||scenes(port,'E3/low-muzzle-entry-and-reexit')[0];
 const gw=groundWindow(low.pose.props,18);
 assert('NC5-low-muzzle-no-blanket-ground-waiver',gw.entry&&gw.start>0&&gw.start<1&&gw.end<18&&!gw.empty,gw);
 const eg=oracle.forwardRegion({x:0,y:0},{x:1,y:0},{left:-2,right:-1,top:-1,bottom:1},EPS);
 assert('NC6-whole-box-behind',eg.noForwardArea===true,eg);
 return rows;
}
function brief(r){return {contact:r.contact,reverse:r.reverse,angle:r.angle??null,refused:r.refused,
 termination:r.termination||'refused',
 events:r.events.length,targets:[...new Set(r.events.map(e=>e.target))],first:r.events[0]||null,
 centerlineTargets:r.ref.legal?.map(e=>e.target)||[],continuousWall:r.ref.wall,
 issues:r.issues,counters:r.counters};}
function newStats(){return {n:0,baseContact:0,candidateContact:0,retained:0,lost:0,gained:0,bothMiss:0,
 changed:0,refused:0,noForwardArea:0,pointNonForward:0,reverse:0,reverseWithContact:0,
 normalIdentity:0,normalIdentityMismatch:0,addedIssues:{},baseIssues:{},remainingIssues:{},
 mapTotal:0,mapMax:0,mapExtra:0,randomTotal:0,randomMax:0,birthTotal:0,birthMax:0,framesTotal:0,framesMax:0,unitVisits:0,unitVisitsMax:0,angleMax:0,frameCap:0};}
function addStats(t,b,r,pair,selection,noForwardArea,margin){
 t.n++;t.baseContact+=+b.contact;t.candidateContact+=+r.contact;
 t.retained+=+(b.contact&&r.contact);t.lost+=+(b.contact&&!r.contact);t.gained+=+(!b.contact&&r.contact);t.bothMiss+=+(!b.contact&&!r.contact);
 t.changed+=+selection.changed;t.refused+=+r.refused;t.noForwardArea+=+noForwardArea;t.pointNonForward+=+(margin<=EPS);
 t.reverse+=+r.reverse;t.reverseWithContact+=+(r.reverse&&r.contact);
 if(selection.reason==='normal-identity'){t.normalIdentity++;t.normalIdentityMismatch+=+(JSON.stringify(b)!==JSON.stringify(r));}
 for(const x of pair.addedIssues)t.addedIssues[x.kind]=(t.addedIssues[x.kind]||0)+1;
 for(const x of b.issues)t.baseIssues[x.kind]=(t.baseIssues[x.kind]||0)+1;
 for(const x of r.issues)t.remainingIssues[x.kind]=(t.remainingIssues[x.kind]||0)+1;
 t.mapTotal+=r.counters.mapCalls;t.mapMax=Math.max(t.mapMax,r.counters.mapCalls);t.mapExtra+=r.counters.mapCalls-b.counters.mapCalls;
 t.randomTotal+=r.counters.randomCalls;t.birthTotal+=r.counters.births;t.framesTotal+=r.counters.frames;t.unitVisits+=r.counters.unitVisits;
 t.randomMax=Math.max(t.randomMax,r.counters.randomCalls);t.birthMax=Math.max(t.birthMax,r.counters.births);
 t.framesMax=Math.max(t.framesMax,r.counters.frames);t.unitVisitsMax=Math.max(t.unitVisitsMax,r.counters.unitVisits);
 t.frameCap+=+(r.termination==='frame-cap');
 t.angleMax=Math.max(t.angleMax,r.angle||0);
}
function issueKey(i){return [i.kind,i.target,i.wall??''].join(':');}
function distance(x){x=Math.abs(x);return x===0?'0':x<=120?'(0,120]':x<=300?'(120,300]':x<=600?'(300,600]':x<=900?'(600,900]':'>900';}
function run(args){
 if(!args['game-root']||!args.out)throw Error('Usage: node run.cjs --game-root /frozen/game --out /results [--case exact-id] [--partition all|challenge|holdout] [--seed uint32]');
 const gameRoot=path.resolve(args['game-root']),out=path.resolve(args.out);fs.mkdirSync(out,{recursive:true});
 const names=['candidates.cjs','scenes.cjs','source-port.cjs','replay.cjs','oracle.cjs','run.cjs'];
 const lock={lockedBeforeEvaluation:true,lockedUTC:new Date().toISOString(),epsilon:EPS,frameLimit:48,
  candidates:NAMES,validationSeed:'0x532e5b17',selection:'All fixed candidates retained; no threshold fit to holdout.',
  hashes:Object.fromEntries(names.map(n=>[n,sha(fs.readFileSync(path.join(__dirname,n)))]))};
 fs.writeFileSync(path.join(out,'candidate-lock.json'),JSON.stringify(lock,null,2)+'\n');
 const began=process.hrtime.bigint(),port=createPort(gameRoot);
 let inputs;
 if(args.input){const raw=JSON.parse(fs.readFileSync(path.resolve(args.input),'utf8'));inputs=Array.isArray(raw)?raw:[raw.input||raw];}
 else inputs=scenes(port,args.case);
 if(args.case)inputs=inputs.filter(s=>s.id===args.case);
 if(args.partition&&args.partition!=='all')inputs=inputs.filter(s=>args.partition==='holdout'?s.holdout:!s.holdout);
 if(args.seed!==undefined){const seed=Number(args.seed);if(!Number.isInteger(seed)||seed<0||seed>4294967295)throw Error('Bad uint32 seed');inputs.forEach(s=>s.seed=seed);}
 if(!inputs.length)throw Error('No matching inputs');
 const groups=new Map(),rowsFile=path.join(out,'pairs.jsonl'),fd=fs.openSync(rowsFile,'w'),worst=new Map(),extremeScores=new Map();
 let totalResults=0;const casesByFamily={},noSolution={wholeBox:0,axisMiss:0,invalidPose:0};
 const remember=(key,s)=>{if(!worst.has(key))worst.set(key,s);};
 for(let index=0;index<inputs.length;index++){
  const s=inputs[index],selected=NAMES.map(n=>choose(s,n,port));
  const region=oracle.forwardRegion(s.pose.origin,s.pose.bore,s.pose.box,EPS);
  const ray=oracle.rayBox(s.pose.origin,s.pose.bore,s.pose.box,900);
  noSolution.wholeBox+=+region.noForwardArea;noSolution.axisMiss+=+(ray===null);noSolution.invalidPose+=+(!s.pose.ready);
  casesByFamily[s.holdout?'HOLDOUT':s.family]=(casesByFamily[s.holdout?'HOLDOUT':s.family]||0)+1;
  const results=selected.map(r=>simulate(s,r,port,{trace:!!args.case}));totalResults+=results.length;
  const b=brief(results[0]),pairs={};
  for(let i=0;i<NAMES.length;i++){
   const n=NAMES[i],r=brief(results[i]),baseKeys=new Set(b.issues.map(issueKey));
   const pair={...r,changed:selected[i].changed,reason:selected[i].reason,
    gainedTargets:r.targets.filter(x=>!b.targets.includes(x)),lostTargets:b.targets.filter(x=>!r.targets.includes(x)),
    addedIssues:r.issues.filter(x=>!baseKeys.has(issueKey(x)))};pairs[n]=pair;
   const tags=['all',`partition/${s.holdout?'holdout':'challenge'}`,`family/${s.family}`,`profile/${s.profile.id}`,
    `actor/${s.spec.actor}/${s.spec.mirror?'L':'R'}`,`distance/${distance(s.spec.x)}`,
    `stratum/${s.profile.id}/${s.spec.actor}/${s.spec.mirror?'L':'R'}/${distance(s.spec.x)}`];
   for(const tag of tags){const key=n+'|'+tag;if(!groups.has(key))groups.set(key,newStats());addStats(groups.get(key),b,r,pair,selected[i],region.noForwardArea,selected[i].margin);}
   if(b.contact&&!r.contact)remember(n+'/lost',s);if(!b.contact&&r.contact)remember(n+'/gained',s);
   if(r.reverse)remember(n+'/reverse',s);
   for(const issue of pair.addedIssues)remember(n+'/'+issue.kind,s);
   for(const [label,value] of [['max-map-calls',r.counters.mapCalls],['max-map-increase',r.counters.mapCalls-b.counters.mapCalls],['max-angle',r.angle||0]]){
    const key=n+'/'+label;if(value>(extremeScores.get(key)??-Infinity)){extremeScores.set(key,value);worst.set(key,s);}
   }
  }
  const row={id:s.id,family:s.family,holdout:s.holdout,seed:s.seed,profile:s.profile,spec:s.spec,
   origin:s.pose.origin,bore:s.pose.bore,aim:s.pose.aim,finalAim:s.pose.finalAim||s.pose.aim,
   ready:s.pose.ready,margin:selected[0].margin,
   noForwardArea:region.noForwardArea,fixedBoreRayIntersects:ray!==null,boxReads:s.pose.boxReads,results:pairs};
  fs.writeSync(fd,JSON.stringify(row)+'\n');
  if(args.case)fs.writeFileSync(path.join(out,'single-case.json'),JSON.stringify({input:s,selections:selected,results},null,2)+'\n');
  if((index+1)%250===0)process.stdout.write('completed '+(index+1)+'/'+inputs.length+' cases\n');
 }
 fs.closeSync(fd);
 const controls=negatives(port,inputs);
 for(const id of ['E2/persistent/L/half5/seed1','E2/cowboy/L/half5/seed1','E3/thin-between-samples','E3/large-depth',
  'E3/normal-left','E3/rebase/skipped-interval','E3/low-muzzle-entry-and-reexit','E1/point-behind-area-forward','E1/inside-origin','E2/subframe']){
  const s=inputs.find(s=>s.id===id);if(s)remember('canonical/'+id,s);
 }
 const caseDir=path.join(out,'cases');fs.mkdirSync(caseDir,{recursive:true});
 const worstCases=[...new Map([...worst.values()].map(s=>[s.id,s])).values()].map(s=>{
  const file=s.id.replace(/[^A-Za-z0-9_.-]/g,'_')+'.json';
  fs.writeFileSync(path.join(caseDir,file),JSON.stringify(s,null,2)+'\n');
  return {
  id:s.id,reasons:[...worst].filter(([,v])=>v.id===s.id).map(([k])=>k),
  replay:`node research/run.cjs --game-root <frozen-source-root> --out <case-output> --input <results>/cases/${file}`,
  sourceRegeneration:`node research/run.cjs --game-root <frozen-source-root> --out <case-output> --case ${JSON.stringify(s.id)}`,
  input:s,results:Object.fromEntries(NAMES.map(n=>{const selected=choose(s,n,port);return [n,{selected,result:simulate(s,selected,port,{trace:true})}];}))};});
 const summary={schema:'cfn532-no-settlement-contact-history-v1',baselineCommit:'7dec25f1acabc77ae7a2dad04075d83f9700a5bf',
  baselineTree:'86002e46e162730961598399502d3df233e17bb6',cases:inputs.length,results:totalResults,casesByFamily,noSolution,
  epsilon:EPS,frameLimit:48,random:'frozen LinearCongruentialEngine.randomOffset; independent seed per paired shot; not whole-game RNG replay',
  interpretation:'Adversarial stratified cases, not gameplay frequency. Contact histories include no BQP damage/carry settlement; because gunReachable is stateful they are not hit-set upper bounds.',
  NOT_RUN:['native MovieClip transforms','CS6 compile','AVM1 timing','actual HP/dodge/armor/event settlement','on-screen player experience','cowboy production shared-trigger routing'],
  groups:Object.fromEntries([...groups].sort(([a],[b])=>a.localeCompare(b))),
  controls,rowsSha256:sha(fs.readFileSync(rowsFile)),worstCases:worstCases.map(x=>({id:x.id,reasons:x.reasons,replay:x.replay}))};
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n');
 fs.writeFileSync(path.join(out,'worst.json'),JSON.stringify(worstCases,null,2)+'\n');
 fs.writeFileSync(path.join(out,'run.json'),JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,
  cpu:os.cpus()[0]?.model,logicalCpus:os.cpus().length,elapsedMs:Number(process.hrtime.bigint()-began)/1e6,
  note:'Node orchestration time only; not a gameplay or AVM1 performance result.',lock,methodSourceFiles:port.sourceFiles},null,2)+'\n');
 process.stdout.write(JSON.stringify({cases:summary.cases,results:summary.results,families:casesByFamily,controls:controls.length,rowsSha256:summary.rowsSha256})+'\n');
 return summary;
}
if(require.main===module)run(parse(process.argv.slice(2)));
module.exports={run,negatives};
