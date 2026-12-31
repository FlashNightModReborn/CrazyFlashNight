'use strict';

// Read-only evidence shared by the stage-intro and native sampling drivers.
// A slot name never establishes which process created it or which character owns it.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const Saves=require('../cf7-agent/lib/harness-save-files');
const {snapshotPlayerSaves,assertAgentSlot}=require('../cf7-agent/player-save-guard');

const BOOK=/^bookrun_[0-9a-f]{24}$/;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function regular(file) {
  const st=fs.lstatSync(file);
  assert(st.isFile() && st.nlink===1 && st.size<=128*1024*1024 && fs.realpathSync.native(file)===file,
    'Unexpected save artifact: '+file);
  return fs.readFileSync(file);
}

// Include other agent slots, parent and child histories, markers and isolated renderer sources.
function capture(root) {
  const baseline=snapshotPlayerSaves(root), files=baseline.files;
  const profile=path.join(root,'tmp','swf2es-dev','profile');
  const writerLock=path.join(Saves.slotsRoot(root),'.writer.lock');
  let visits=0;
  function walk(dir,solOnly=false) {
    const st=fs.lstatSync(dir,{throwIfNoEntry:false});
    if(!st)return;
    assert(st.isDirectory() && fs.realpathSync.native(dir)===dir,'Unexpected save directory: '+dir);
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      assert(++visits<=100000 && !entry.isSymbolicLink(),'Save artifacts exceed scope or contain a link');
      const file=path.join(dir,entry.name);
      if(entry.isDirectory())walk(file,solOnly);
      else if(!files[file] && file!==writerLock
          && (!solOnly || /\.sol(?:\.intent)?$/i.test(entry.name))) {
        const bytes=regular(file);
        files[file]={size:bytes.length,sha256:hash(bytes)};
      }
    }
  }
  walk(path.join(root,'saves'));
  walk(path.join(profile,'saves'));
  walk(path.join(profile,'SharedObjects'),true);
  baseline.fileCount=Object.keys(files).length;
  return baseline;
}

function advances(old,now) {
  assert(Saves.advancesCommit(old,now),'Save identity changed or regressed');
}
function readOrigin(root,admitted) {
  assertAgentSlot(admitted?.slot);
  const data=Saves.readSlot(root,admitted.slot).data;
  advances(admitted,data._store);
  assert(data.ext?.bookRun==null,'A reader role cannot be a child');
  return data;
}
function readChild(root,slot) {
  assert(BOOK.test(slot),'Foreign slot rejected: '+slot);
  fs.lstatSync(path.join(Saves.slotsRoot(root),slot+'.json')); // Preserve ENOENT for passive waits.
  const child=Saves.readSlot(root,slot);
  assert(Saves.isCommit(child.data._store,slot),'Missing current child proof');
  return child;
}
function enrollment(run) {
  return Object.fromEntries(['slot','originSlot','bookId','routeId','seed','planSeed','startedAt']
    .filter(key=>run[key]!==undefined).map(key=>[key,run[key]]));
}
function observe(origin,child,prior) {
  const active=origin.ext?.bookshelf?.active,run=child.data.ext?.bookRun;
  const parent=origin._store,head=child.data._store;
  assertAgentSlot(parent?.slot);
  assert(BOOK.test(head?.slot) && Saves.isCommit(head,head.slot) && Saves.isCommit(parent,parent.slot)
    && head.saveId!==parent.saveId && run?.slot===head.slot && run.originSlot===parent.slot
    && active?.slot===run.slot && active.originSlot===run.originSlot && active.outcome==='active'
    && active.bookId===run.bookId && ['repair-campus','cf6-sting'].includes(run.bookId)
    && (run.bookId==='cf6-sting' ? ['historical','type61'].includes(run.routeId) && run.routeId===active.routeId
      : run.routeId==null && active.routeId==null)
    && Number.isSafeInteger(run.seed) && run.seed>0 && run.seed<=2147483645
    && Number.isSafeInteger(run.startedAt) && run.startedAt>0
    && active.seed===run.seed && active.startedAt===run.startedAt,'Foreign bookrun origin or enrollment');
  const proof={kind:'existing_bookrun_derivation',slot:head.slot,originSlot:parent.slot,
    proofSha256:hash(child.bytes),enrollment:enrollment(run),
    parent:Saves.commitFields(parent),child:Saves.commitFields(head)};
  if(prior) {
    advances(prior.parent,parent);advances(prior.child,head);
    if(prior.latest && prior.latest.rev>=head.rev)proof.latest=prior.latest;
    assert.deepEqual(proof.enrollment,prior.enrollment,'Book enrollment changed');
  }
  Object.defineProperty(proof,'archiveBytes',{value:child.bytes,enumerable:false});
  return proof;
}
function noteReceipts(proof,records) {
  for(const record of records) {
    const receipt=Saves.parseArchiveReceipt(record,proof.slot);
    if(!receipt || receipt.saveId!==proof.child.saveId || receipt.rev<proof.child.rev)continue;
    if(!proof.latest || receipt.rev>=proof.latest.rev) {
      if(proof.latest)advances(proof.latest,receipt);
      proof.latest=receipt;
    }
  }
}

// Every retained prior revision must be linked by the next revision's digest.
function history(root,current,allow) {
  const {slot,saveId}=current._store;
  const dir=path.join(Saves.slotsRoot(root),'.history',slot),chain=[current];
  const count=fs.existsSync(dir)?fs.readdirSync(dir).length:0;
  assert(count<current._store.rev,'Unexpected history size');
  for(let i=0;i<count;i++) {
    const next=chain.at(-1)._store, file=path.join(dir,saveId+'.'+next.baseRev+'.json');
    const data=Saves.parseSnapshot(allow(file),slot), previous=data._store;
    assert(Saves.isPreviousCommit(next,previous),'Unlinked history');
    chain.push(data);
  }
  return chain;
}

// history() has verified every retained predecessor. An observation can
// anchor that chain only at its own revision or the immediately preceding one.
function requireAnchor(chain,observed) {
    const match=chain.find(item=>item._store.rev===observed.rev);
    assert(match ? Saves.sameCommit(observed,match._store) : Saves.isPreviousCommit(chain.at(-1)._store,observed),
        'Retained history does not reach the observed save');
}

function checkpointProof(file,slot,mapId,identity) {
  const bytes=regular(file);
  if(bytes.length<67 || bytes.length>8*1024*1024+65 || bytes[64]!==10)throw Error('checkpoint_length_or_header');
  const actual=hash(bytes.subarray(65)).toUpperCase();
  if(bytes.subarray(0,64).toString('ascii')!==actual)throw Error('checkpoint_digest');
  const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(65)));
  const run=doc.snapshot?.ext?.bookRun;
  if(!identity || !run || identity.bookId!=='cf6-sting' || doc.entry?.v!==1 || doc.entry.mapId!==mapId)throw Error('checkpoint_entry');
  for(const key of ['slot','originSlot','bookId','routeId','seed','startedAt']) {
    if(run[key]!==identity[key] || (key==='slot' && run[key]!==slot))throw Error('checkpoint_enrollment_'+key);
  }
  if(identity.planSeed!==undefined && run.planSeed!==identity.planSeed)throw Error('checkpoint_plan_seed');
  return {payloadSha256:actual,mapId};
}

function verifyBook(root,proof,parents,allow) {
  const slot=proof.slot,base=Saves.slotsRoot(root),marker=path.join(base,slot+'.tombstone');
  const checkpoints=path.join(base,'book-checkpoints',slot);
  assert(BOOK.test(slot) && proof.enrollment.slot===slot && proof.originSlot===parents[0]._store.slot,'Unowned book');
  advances(proof.parent,parents[0]._store);
  requireAnchor(parents,proof.parent);
  if(!fs.existsSync(marker)) {
    const latest=readChild(root,slot);
    observe(parents[0],latest,proof);
    if(proof.latest)advances(proof.latest,latest.data._store);
    assert(allow(latest.file).equals(latest.bytes),'Book changed during verification');
    const children=history(root,latest.data,allow);
    requireAnchor(children,proof.child);
    if(proof.latest)requireAnchor(children,proof.latest);
    for(const prior of children)assert.deepEqual(enrollment(prior.ext.bookRun),proof.enrollment);
    if(fs.existsSync(checkpoints))for(const name of fs.readdirSync(checkpoints)) {
      const match=/^(TUTORIAL|A(?:0[1-9]|1[0-9]|20))\.ckpt$/.exec(name);
      assert(match,'Unexpected checkpoint file');
      const file=path.join(checkpoints,name);
      allow(file,checkpointProof(file,slot,match[1],proof.enrollment));
    }
    return;
  }
  assert(parents[0].ext?.bookshelf?.active?.slot!==slot,'Retired book still active');
  const retired=Saves.readRetirementProof(allow(marker,{retiredByOrigin:true}));
  const parent=parents.find(data=>Saves.retirementMatches(retired,data));
  assert(parent && parent._store.rev>proof.parent.rev,'Missing settlement revision');
  const child=proof.latest||proof.child;
  advances(proof.child,child);
  assert(retired.runId===slot && retired.originSlot===proof.originSlot && retired.saveId===child.saveId
    && retired.rev===child.rev && retired.digest===child.digest && retired.bookId===proof.enrollment.bookId
    && retired.routeId===proof.enrollment.routeId,
    'Retirement does not match child and parent receipts');
  assert(!fs.existsSync(path.join(base,slot+'.json')) && !fs.existsSync(path.join(base,'.history',slot))
    && !fs.existsSync(checkpoints),'Retirement incomplete');
}

// Compare every pre-existing file first. Admit only exact files whose bytes were just verified.
function verifyProtectedFiles(baseline,after,ownedOrigins,observations=new Map(),clones=new Map()) {
  const root=baseline.projectRoot,violations=[],allowed=new Map(),parents=new Map();
  for(const [file,prior] of Object.entries(baseline.files)) {
    const now=after.files[file];
    if(!now || now.sha256!==prior.sha256 || now.size!==prior.size)violations.push({path:file,type:now?'modified':'deleted'});
  }
  function allowFor(slot,origin,proofSha256) {
    return (file,extra={})=>{
      assert(!baseline.files[file],'Cannot exempt any pre-existing file');
      const bytes=regular(file),expected=after.files[file];
      assert(expected && expected.size===bytes.length && hash(bytes)===expected.sha256,'Changed artifact: '+file);
      allowed.set(file,{path:file,sha256:expected.sha256,slot,exactOrigin:origin,proofSha256,...extra});
      return bytes;
    };
  }
  try {
    for(const [slot,admitted] of clones) {
      assert(admitted?.slot===slot,'Missing clone admission');
      const current=Saves.verifyCloneOrigin(root,slot,admitted.seed);
      advances(admitted,current.data._store);
      const allow=allowFor(slot,slot,admitted.seed);
      assert(allow(current.file).equals(current.bytes),'Clone changed during verification');
      const active=current.data.ext?.bookshelf?.active;
      if(active!=null)assert(BOOK.test(active.slot) && ownedOrigins.get(active.slot)===slot,'Unknown active book');
      const chain=history(root,current.data,allow);
      requireAnchor(chain,admitted);
      parents.set(slot,chain);
      // The write-once input and its preserved copy must both match the admission.
      const seed=allow(path.join(root,'saves',slot+'.json'));
      assert.equal(hash(seed).toUpperCase(),admitted.seed);
      const originals=path.join(Saves.slotsRoot(root),'.legacy-originals',slot);
      assert(allow(path.join(originals,admitted.seed+'.bak')).equals(seed),'Changed source copy');
      const stamp=Saves.cloneSeedStamp(admitted.seed);
      assert.equal(current.data._store.legacyStamp,stamp);
      assert(allow(path.join(originals,stamp+'.json')).equals(Buffer.from(Saves.cloneSeedIndex(admitted.seed))),
        'Changed seed manifest');
      const lock=path.join(root,'saves','.runtime-handoff',slot,'writer.lock');
      if(fs.existsSync(lock))assert.equal(allow(lock).length,0);
    }
    for(const [slot,origin] of ownedOrigins) {
      const proof=observations.get(slot);
      assert(proof?.slot===slot && proof.originSlot===origin && parents.has(origin),'Missing book admission');
      assert(!Object.keys(baseline.files).some(p=>path.basename(p).toLowerCase().startsWith(slot+'.')
        || p.toLowerCase().split(path.sep).includes(slot)),'Book existed before this journey');
      verifyBook(root,proof,parents.get(origin),allowFor(slot,origin,proof.proofSha256));
    }
  } catch(error) {violations.push({type:error.message});}
  for(const file of Object.keys(after.files)) {
    if(!baseline.files[file]&&!allowed.has(file))violations.push({path:file,type:'created_without_exact_owned_origin'});
  }
  return {ok:violations.length===0,protectedExisting:Object.keys(baseline.files).length,allowedCreated:[...allowed.values()],violations};
}

module.exports={BOOK,capture,readOrigin,readChild,observe,noteReceipts,verifyProtectedFiles,checkpointProof};
