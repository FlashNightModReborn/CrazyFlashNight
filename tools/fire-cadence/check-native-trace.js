#!/usr/bin/env node
'use strict';
// Numeric oracle for an explicitly declared BEGIN/END native probe window.
// The local runner must independently bind the input to fresh compiler/module hashes.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const CHANNELS=new Set(['keepshooting','keepshooting2','keepshootingSubweapon']);
function keyOf(run,probe,channel){return JSON.stringify([run,probe,channel]);}
function integer(value,label,min=0){const n=Number(value);assert(Number.isSafeInteger(n)&&n>=min,label);return n;}
function metadata(run,kind,probe,channel,lane){
 assert(run.length>0,'explicit run ID');assert(['continuous','tap','lifecycle'].includes(kind),'declared test contract');
 assert(CHANNELS.has(channel),'declared actual firing channel');integer(probe,'probe identity',1);integer(lane,'lane identity',1);
}
function checkTrace(text){
 const rows=[],windows=new Map();
 for(const line of text.split(/\r?\n/)){
  const at=line.indexOf('CFN_CADENCE');if(at<0)continue;
  const parts=line.slice(at).split('\t'),tag=parts[0];
  if(!['CFN_CADENCE','CFN_CADENCE_BEGIN','CFN_CADENCE_END'].includes(tag))continue;
  if(tag==='CFN_CADENCE_BEGIN'){
   assert.equal(parts.length,9,'begin row width');
   const [,run,kind,probe,channel,lane,frame,raw,count]=parts;metadata(run,kind,probe,channel,lane);
   const key=keyOf(run,probe,channel);assert(!windows.has(key),'duplicate declared probe window');
   windows.set(key,{key,run,kind,probe,channel,lane,startFrame:integer(frame,'begin game frame'),
    startRaw:integer(raw,'begin raw frame'),initialCount:integer(count,'begin successful count'),rows:[],end:null});
   continue;
  }
  if(tag==='CFN_CADENCE_END'){
   assert.equal(parts.length,12,'end row width');
   const [,run,kind,probe,channel,lane,frame,raw,count,lastFrame,due,identity]=parts;metadata(run,kind,probe,channel,lane);
   const w=windows.get(keyOf(run,probe,channel));assert(w,'END without declared BEGIN');
   assert(!w.end,'duplicate END');assert.equal(kind,w.kind,'END contract changed');
   w.end={lane,frame:integer(frame,'end game frame'),raw:integer(raw,'end raw frame'),count:integer(count,'end successful count'),
    lastFrame:integer(lastFrame,'end last accepted frame',-1),due:integer(due,'end deadline'),identity:integer(identity,'end identity')};
   assert(w.end.identity<=1,'boolean end identity');continue;
  }
  assert.equal(parts.length,16,'commit row width');
  const [,run,kind,probe,lane,channel,frame,raw,count,mode,interval,planned,remainder,due,manualDue,shot]=parts;
  metadata(run,kind,probe,channel,lane);
  const w=windows.get(keyOf(run,probe,channel));assert(w,'commit without declared BEGIN');
  assert(!w.end,'commit after END');assert.equal(kind,w.kind,'commit contract changed');
  const row={run,kind,probe,lane,channel,mode};
  for(const [k,v] of Object.entries({frame,raw,count,planned,remainder,due,manualDue}))row[k]=integer(v,k,k==='count'?1:0);
  for(const [k,v] of Object.entries({interval,shot})){row[k]=Number(v);assert(Number.isFinite(row[k]),k+' finite');}
  assert(row.planned>=1&&row.planned<=60000,'planned delay');assert(row.remainder<1e6,'bounded remainder');
  assert(row.interval>0&&row.interval<=2000000,'valid evaluated period');
  assert.equal(row.due,row.frame+row.planned,'single deadline/plan authority');assert(row.manualDue>row.frame,'independent minimum budget exists');
  assert(row.frame>=w.startFrame&&row.raw>=w.startRaw,'commit before BEGIN');
  w.rows.push(row);rows.push(row);
 }
 assert(rows.length>0,'no real commit evidence found');
 const summary=[];
 for(const w of windows.values()){
  const seq=w.rows,end=w.end;assert(end,'missing END: incomplete declared experiment');
  assert(end.frame>=w.startFrame&&end.raw>=w.startRaw,'END precedes BEGIN');
  assert(seq.length>0,'declared channel has no successful commit evidence');
  const strict=w.kind!=='lifecycle';
  if(strict){assert.equal(end.identity,1,'declared continuous/tap identity changed or retired');
   assert.equal(end.lane,w.lane,'declared lane epoch changed');assert.equal(seq[0].count,w.initialCount+1,'missing first successful commit');}
  let ideal=0n,anchor=seq[0].frame;
  for(let i=0;i<seq.length;i++){
   const row=seq[i];
   if(strict)assert.equal(row.lane,w.lane,'one lane/equipment epoch per continuous/tap window');
   assert(row.frame<=end.frame&&row.raw<=end.raw,'commit after declared end frame');
   if(i===0)continue;
   const prev=seq[i-1];
   if(row.lane!==prev.lane){assert(!strict,'unexpected lane identity change');ideal=0n;anchor=row.frame;continue;}
   assert.equal(row.count,prev.count+1,'missing successful commit within lane');
   assert(row.frame>prev.frame,'one full commit per channel/effective frame');assert(row.raw>=prev.raw,'raw frame order');
   if(row.kind==='tap')assert(row.frame>=prev.manualDue,'independent tap minimum');
   if(row.kind==='continuous'){
    const units=BigInt(Math.ceil(prev.interval*30000));
    if(units<1000000n){anchor=prev.frame+1;ideal=0n;assert.equal(row.frame,anchor,'subframe saturation without debt');}
    else {ideal+=units;assert.equal(row.frame,anchor+Number((ideal+999999n)/1000000n),'cumulative Never-Early deadline');}
    assert.equal(row.frame,prev.due,'previous actual planned interval delivered');
   }
  }
  const last=seq.at(-1);assert.equal(last.lane,end.lane,'END must describe final observed lane');
  assert.equal(last.count,end.count,'missing tail successful commit');assert.equal(last.frame,end.lastFrame,'missing final accepted frame');
  assert.equal(last.due,end.due,'END deadline differs from final commit');
  if(w.kind==='continuous')assert(last.due>end.frame,'declared uninterrupted chain stopped or missed its next due commit');
  const span=last.frame-seq[0].frame;
  summary.push({key:w.key,kind:w.kind,commits:seq.length,first:seq[0].frame,last:last.frame,
   declaredStart:w.startFrame,declaredEnd:end.frame,initialSuccessfulCount:w.initialCount,finalSuccessfulCount:end.count,
   observedRatePerEffectiveSecond:span?30*(seq.length-1)/span:null,
   nextPeriodMs:seq.slice(0,16).map(x=>x.interval),plannedSequence:seq.slice(0,24).map(x=>x.planned)});
 }
 return {schema:'cfn-fire-cadence-native-numeric-check.v2',status:'passed',commits:rows.length,channels:summary,
  limits:['BEGIN/END and authoritative successful counters prove coverage of explicitly declared standard channels inside this capture window.',
   'Runtime/compiler/SWF identity and physical projectile count require independent evidence.',
   'continuous requires a fresh uninterrupted chain and detach after the final completed game tick; stop/reload/equipment changes require a new probe or lifecycle.',
   'Only updateBullet-backed standard commits are observed; legacy/direct skill producers need separate probes.',
   'Trace-enabled samples are not AVM1 performance or GC evidence.']};
}
if(require.main===module){
 const a=process.argv.slice(2),input=a[a.indexOf('--input')+1],output=a[a.indexOf('--output')+1];
 if(!a.includes('--input')||!input)throw new Error('Usage: --input <fresh-flashlog> [--output <receipt.json>]');
 const raw=fs.readFileSync(input),result=checkTrace(raw.toString('utf8'));
 result.inputSha256=crypto.createHash('sha256').update(raw).digest('hex');
 if(a.includes('--output'))fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
}
module.exports={checkTrace};
