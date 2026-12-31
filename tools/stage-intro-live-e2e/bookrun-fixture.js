'use strict';
// Synthetic evidence only. No commands, game roots, real saves or APPDATA lookups.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex').toUpperCase();
const Saves=require('../cf7-agent/lib/harness-save-files');
const fixture=require('../workbench-live-e2e/lib/json-checkpoint-fixture');
const Book=require('./bookrun-guard');
const {captureSaveUniverse}=require('../workbench-live-e2e/kshop/generic-opener');
function write(file,bytes) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,bytes);
}
function sample(t,routeId='type61') {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cf7-book-guard-'));
  const saves=Saves.slotsRoot(root),app=process.env.APPDATA;
  process.env.APPDATA=path.join(root,'appdata');
  t.after(()=>{
    if(app===undefined)delete process.env.APPDATA;else process.env.APPDATA=app;
    assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
    assert(path.basename(root).startsWith('cf7-book-guard-'));fs.rmSync(root,{recursive:true});
  });
  const origin='cf7_agent_test', slot='bookrun_'+'a'.repeat(24),bookId=routeId?'cf6-sting':'repair-campus';
  const file=s=>path.join(saves,s+'.json'),marker=path.join(saves,slot+'.tombstone');
  const archive=f=>write(path.join(saves,'.history',f.binding.slot,f.binding.saveId+'.'+f.binding.rev+'.json'),f.raw);
  fs.mkdirSync(process.env.APPDATA);
  fs.mkdirSync(path.dirname(saves));
  const before=Book.capture(root),collateral=captureSaveUniverse(root,process.env.APPDATA,origin);
  const initial={version:'3.0',ext:{}};
  Saves.publishClone(root,origin,initial);
  const {seed,bytes}=Saves.verifyCloneSeed(root,origin);
  const originals=path.join(saves,'.legacy-originals',origin);
  write(path.join(originals,seed+'.bak'),bytes);
  const stamp=Saves.cloneSeedStamp(seed);
  write(path.join(originals,stamp+'.json'),Saves.cloneSeedIndex(seed));
  write(path.join(root,'saves','.runtime-handoff',origin,'writer.lock'),'');
  const role=(data,fields)=>fixture(origin,data,{...fields,legacyStamp:stamp});
  const base=role(initial,{rev:1,baseRev:0,baseDigest:'',kind:'import',commitId:'import.'+'f'.repeat(32),operationId:'legacy.'+'f'.repeat(32)});
  write(file(origin),base.raw);
  const admitted=Saves.admittedClone(root,origin);
  assert(admitted);
  const run={slot,originSlot:origin,bookId,outcome:'active',seed:99,planSeed:5,startedAt:123,...(routeId?{routeId}:{})};
  const parent=role({ext:{bookshelf:{active:run}}},{baseDigest:base.binding.digest});
  archive(base);write(file(origin),parent.raw);
  const child=fixture(slot,{ext:{bookRun:run}},{saveId:'e'.repeat(32),rev:1,baseRev:0,baseDigest:'',kind:'create'});
  write(file(slot),child.raw);
  const observed=Book.observe(Book.readOrigin(root,admitted),Book.readChild(root,slot));
  const proof=new Map([[slot,observed]]), owners=new Map([[slot,origin]]),clones=new Map([[origin,admitted]]);
  const verify=()=>Book.verifyProtectedFiles(before,Book.capture(root),owners,proof,clones);
  const seal=doc=>write(marker,JSON.stringify({...doc,checksum:hash(JSON.stringify(doc))}));
  const advanceChild=()=>fixture(slot,{ext:{bookRun:{...run,outcome:'abandoned'}}},
    {saveId:child.binding.saveId,baseDigest:child.binding.digest});
  function retire(last=child,extra={}) {
    const record={runId:slot,bookId,outcome:'abandoned',...(routeId?{routeId}:{})};
    const state={version:'3.0',ext:{bookshelf:{lastRun:slot,history:[record],...extra}}};
    const settled=role(state,{baseRev:2,rev:3,baseDigest:parent.binding.digest,commitId:'entry.closed'});
    const head=role(state,{kind:'manual',baseRev:3,rev:4,baseDigest:settled.binding.digest,commitId:'manual.exit'});
    archive(parent);archive(settled);write(file(origin),head.raw);
    const identity=settled.binding;
    const doc={retiredBookRun:1,runId:slot,saveId:last.binding.saveId,rev:last.binding.rev,digest:last.binding.digest,
      originSlot:origin,parent:[identity.saveId,identity.rev,identity.digest].join('.'),
      bookId,outcome:record.outcome,...(routeId?{routeId}:{})};
    seal(doc);fs.unlinkSync(file(slot));return doc;
  }
  return {root,saves,origin,slot,marker,file,run,archive,child,parent,proof,observed,owners,clones,admitted,before,collateral,verify,retire,advanceChild,seal};
}
module.exports={sample,write};
