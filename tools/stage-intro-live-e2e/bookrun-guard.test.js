'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const Book=require('./bookrun-guard');
const Saves=require('../cf7-agent/lib/harness-save-files');
const {sample,write}=require('./bookrun-fixture');
const {verifyPilotSaveUniverse}=require('./run-candidate');
const {captureSaveUniverse}=require('../workbench-live-e2e/kshop/generic-opener');

for(const route of [null,'historical','type61'])test('owned child, active history and linked parent retirement: '+route,t=>{
  const f=sample(t,route);
  assert.equal(f.verify().ok,true);
  f.retire();const r=f.verify();assert.equal(r.ok,true,JSON.stringify(r.violations));
  assert(r.allowedCreated.some(x=>x.retiredByOrigin && x.path===f.marker && x.slot===f.slot));
});
test('the production inventory agrees on the exact current and retired child paths',t=>{
  const f=sample(t);
  const check=()=>verifyPilotSaveUniverse(f.collateral,
    captureSaveUniverse(f.root,f.collateral.appDataRoot,f.origin),f.slot,f.verify()).affiliatedNewArtifacts;
  assert.deepEqual(check().map(row=>row.locator),['root:saves/slots-v1/'+f.slot+'.json']);
  f.retire();
  assert.deepEqual(check().map(row=>row.locator),['root:saves/slots-v1/'+f.slot+'.tombstone']);
  write(path.join(f.root,'saves',f.slot+'.tombstone'),fs.readFileSync(f.marker));
  assert.throws(check,/Missing verified child ownership/);
});
test('the immutable clone input is never a substitute for the admitted head',t=>{
  const f=sample(t);
  const pathIn=path.join(f.root,'saves',f.origin+'.json'), source=fs.readFileSync(pathIn);
  const imported=Book.readOrigin(f.root,f.admitted);
  assert.equal(imported._store.legacyStamp,Saves.cloneSeedStamp(f.admitted.seed));
  assert.equal(JSON.parse(source)._store,undefined);
  const confirmed=f.verify();
  assert(confirmed.ok,JSON.stringify(confirmed.violations));
  assert(confirmed.allowedCreated.some(row=>row.path===pathIn && row.sha256.toUpperCase()===f.admitted.seed));
  write(pathIn,Buffer.concat([source,Buffer.from(' ')]));
  assert.equal(f.verify().ok,false);
  fs.unlinkSync(pathIn);assert.equal(f.verify().ok,false);
  write(pathIn,source);assert.equal(f.verify().ok,true);
  fs.unlinkSync(f.file(f.origin));
  assert.throws(()=>Book.readOrigin(f.root,f.admitted));
  assert.equal(f.verify().ok,false);
});
test('a clone needs the exact five-field legacy manifest and the preserved input',t=>{
  const f=sample(t), seed=f.admitted.seed;
  const dir=path.join(f.saves,'.legacy-originals',f.origin), file=path.join(dir,Saves.cloneSeedStamp(seed)+'.json');
  const bytes=fs.readFileSync(file);
  assert.equal(bytes.toString(),JSON.stringify({fpJson:seed,esJson:'-',fpSol:'-',esSol:'-',handoff:'-'}));
  write(file,JSON.stringify({fpJson:seed,esJson:'-',fpSol:'-',esSol:'-'}));
  assert.equal(f.verify().ok,false);
  write(file,bytes);assert.equal(f.verify().ok,true);
  fs.unlinkSync(path.join(dir,seed+'.bak'));
  assert.equal(f.verify().ok,false);
});
test('legacy child paths and unexpected metadata cannot qualify as new artifacts',t=>{
  const f=sample(t);
  const old=path.join(f.root,'saves');
  write(path.join(f.saves,'.writer.lock'),'');
  assert.equal(f.verify().ok,true);
  const obsolete=path.join(f.saves,'.launcher-version-marker.json');
  write(obsolete,'{}');assert.equal(f.verify().ok,false);fs.unlinkSync(obsolete);
  for(const rel of ['.writer.lock','.launcher-version-marker.json','.history/'+f.slot+'/history.json',
      'book-checkpoints/'+f.slot+'/A07.ckpt',f.slot+'.tombstone',f.slot+'.json']) {
    const file=path.join(old,rel);
    write(file,f.child.raw);assert.equal(f.verify().ok,false,rel);fs.unlinkSync(file);
  }
  assert.equal(f.verify().ok,true);
  fs.renameSync(f.file(f.slot),path.join(old,f.slot+'.json'));
  assert.throws(()=>Book.readChild(f.root,f.slot),{code:'ENOENT'});
  assert.equal(f.verify().ok,false);
});
test('a child advanced after observation needs an exact Host receipt',t=>{
  const f=sample(t),last=f.advanceChild();
  f.retire(last);
  assert.equal(f.verify().ok,false);
  Book.noteReceipts(f.observed,[{line:last.line.replace(last.binding.saveId,'1'.repeat(32))}]);
  assert.equal(f.verify().ok,false);
  Book.noteReceipts(f.observed,[{line:last.line}]);assert.equal(f.verify().ok,true);
});
test('the marker checksum, ordered fields and every identity are checked independently',t=>{
  const f=sample(t),doc=f.retire();
  for(const change of [
    {runId:'bookrun_'+'7'.repeat(24)}, {originSlot:'cf7_agent_other'}, {saveId:'9'.repeat(32)}, {rev:2},
    {digest:'7'.repeat(64)}, {bookId:'repair-campus'}, {outcome:'failure'}, {routeId:'historical'},
    {parent:doc.parent.replace('.3.','.4.')},{parent:doc.parent.slice(0,-64)+'7'.repeat(64)},
  ]) {
    f.seal({...doc,...change});assert.equal(f.verify().ok,false,JSON.stringify(change));
  }
  write(f.marker,JSON.stringify({...doc,checksum:'0'.repeat(64)}));assert.equal(f.verify().ok,false);
  write(f.marker,JSON.stringify({deletedAt:'2026-12-01'}));assert.equal(f.verify().ok,false);
});
test('missing or ambiguous terminal history never proves retirement',t=>{
  const f=sample(t);
  const row={bookId:'cf6-sting',runId:f.slot,outcome:'abandoned',routeId:'type61'};
  f.retire(f.child,{history:[row,row]});assert.equal(f.verify().ok,false);
});
test('active history must link to the same child and unknown sidecars remain protected',t=>{
  const f=sample(t),last=f.advanceChild();
  f.archive(f.child);write(f.file(f.slot),last.raw);
  const accepted=f.verify();assert.equal(accepted.ok,true,JSON.stringify(accepted.violations));
  const history=path.join(f.saves,'.history',f.slot,f.child.binding.saveId+'.1.json');
  write(history,f.parent.raw);assert.equal(f.verify().ok,false);
  write(history,f.child.raw);write(f.file(f.slot)+'.previous-1',last.raw);
  assert.equal(f.verify().ok,false);
});
test('a settlement must descend from both the admitted clone and the observed entry',t=>{
    const f=sample(t);
    f.retire();
    const prefix=path.join(f.saves,'.history',f.origin,f.admitted.saveId+'.');
    f.clones.set(f.origin,{...f.admitted,digest:'0'.repeat(64)});
    assert.equal(f.verify().ok,false);
    f.clones.set(f.origin,f.admitted);
    fs.unlinkSync(prefix+'1.json');
    assert.equal(f.verify().ok,true); // the first link is still bound to the admitted digest
    fs.unlinkSync(prefix+'2.json');
    assert.equal(f.verify().ok,false);
    f.clones.set(f.origin,{...f.admitted,...f.observed.parent});
    assert.equal(f.verify().ok,true);
    f.observed.parent={...f.observed.parent,digest:'F'.repeat(64)};
    assert.equal(f.verify().ok,false);
});
test('incomplete retirement or changed ancestry blocks a successful report',t=>{
  const f=sample(t);
  f.retire();write(f.file(f.slot),f.child.raw);
  assert.equal(f.verify().ok,false);fs.unlinkSync(f.file(f.slot));
  f.archive(f.child);assert.equal(f.verify().ok,false);
});
test('another agent, new SOL, renderer peer and an old child path are never exempt',t=>{
  const f=sample(t);
  for(const file of [f.file('cf7_agent_other'),path.join(f.saves,f.slot+'.sol'),
    path.join(f.root,'tmp','swf2es-dev','profile','saves','backup.json'),
    path.join(f.root,'tmp','swf2es-dev','profile','SharedObjects','test',f.slot+'.sol')]){
    write(file,'unexpected');assert.equal(f.verify().ok,false,file);fs.unlinkSync(file);
  }
  const current=Book.capture(f.root);
  f.before.files[f.file(f.slot)]=current.files[f.file(f.slot)];
  assert.equal(f.verify().ok,false);
});
test('a parent history replacement or wrong import seed blocks the exemption',t=>{
  const f=sample(t);
  const seed=f.admitted.seed;f.admitted.seed='0'.repeat(64);assert.equal(f.verify().ok,false);
  f.admitted.seed=seed;f.retire();
  write(path.join(f.saves,'.history',f.origin,f.parent.binding.saveId+'.3.json'),f.parent.raw);
  assert.equal(f.verify().ok,false);
});

test('unobserved active books cannot be hidden by dropping the child and its proofs',t=>{
  const f=sample(t,null);
  f.owners.clear();f.proof.clear();fs.unlinkSync(f.file(f.slot));
  assert.equal(f.verify().ok,false);
});
test('parent and child observations must agree with retained history',t=>{
  const f=sample(t,'type61');
  f.archive(f.child);write(f.file(f.slot),f.advanceChild().raw);
  const head=f.observed.child;
  f.observed.child={...head,digest:'0'.repeat(64)};assert.equal(f.verify().ok,false);
  f.observed.child=head;assert.equal(f.verify().ok,true);
  const g=sample(t,null);
  g.retire();g.observed.parent={...g.observed.parent,digest:'F'.repeat(64)};
  assert.equal(g.verify().ok,false);
});
test('empty enrollment fields or foreign routes cannot bind a campus run',t=>{
  const f=sample(t,null);
  const parent=Book.readOrigin(f.root,f.admitted),child=Book.readChild(f.root,f.slot);
  for(const patch of [{seed:0},{seed:undefined},{routeId:'historical'},{startedAt:null}]) {
    Object.assign(parent.ext.bookshelf.active,f.run,patch);
    Object.assign(child.data.ext.bookRun,f.run,patch);
    assert.throws(()=>Book.observe(parent,child),/enrollment/);
  }
});
