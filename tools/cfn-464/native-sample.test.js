'use strict';
// These are offline driver boundary tests, not native Flash/PrintWindow evidence.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs');
const os=require('os');
const path=require('path');
const crypto=require('crypto');
const {execFileSync}=require('child_process');
const {sample,write}=require('../stage-intro-live-e2e/bookrun-fixture');
const Saves=require('../cf7-agent/lib/harness-save-files');
const checkpoint=require('../workbench-live-e2e/lib/json-checkpoint-fixture');
const Book=require('../stage-intro-live-e2e/bookrun-guard');
const api=require('./native-sample');
const plan=require('./native-cases.json');
const c=plan.cases[0];
const w=(frame,extra={})=>Object.assign({frame,slot:'cf7_agent_test',scene:{stageName:c.stage},
  wave:{subStage:4,index:0,committed:0},hero:{present:true,x:400,z:561},units:[],dialogue:{active:false}},extra);
function fixture(t) {
  const parent=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(parent,'cfn464-native-'));
  fs.mkdirSync(path.join(root,'saves'));
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync.native(root)),parent);
    assert(path.basename(root).startsWith('cfn464-native-'));
    fs.rmSync(root,{recursive:true});
  });
  return root;
}
function overwriteBook(file,slot,origin) {write(file,JSON.stringify({ext:{bookRun:{slot,originSlot:origin}}}));}

test('default plan has the five requested categories and no executable preparation escape',()=>{
  assert.equal(api.validatePlan(plan),plan);assert.equal(plan.cases.length,5);
  assert.throws(()=>api.validatePlan({...plan,cases:[{...c,prepareSteps:[{kind:'eval',script:'x'}]}]}),/observed web-click/);
});
test('only isolated seed namespace is accepted; player/path aliases fail',()=>{
  api.assertAgentSlot('cf7_agent_c464_seed');
  for(const slot of ['player1','cf7_agent_','../cf7_agent_x','bookrun_1','cf7_agent_a/b']) assert.throws(()=>api.assertAgentSlot(slot));
});
test('the sample digest and prepared role come from the exact same source',t=>{
  const root=fixture(t),slot='cf7_agent_source';
  const input={version:'3.0',0:['Name',0,30,...Array(11).fill(null)],inventory:{},tasks:{},pets:{},shop:{},ext:{}};
  Saves.publishClone(root,slot,input);
  const {seed,bytes}=Saves.verifyCloneSeed(root,slot);
  const first=api.readSampleSeed(root,slot);
  assert.deepEqual(first.evidence,{slot,sha256:seed.toLowerCase(),source:'saves/'+slot+'.json'});
  const base=Saves.slotsRoot(root),originals=path.join(base,'.legacy-originals',slot);
  const stamp=Saves.cloneSeedStamp(seed);
  write(path.join(originals,seed+'.bak'),bytes);
  write(path.join(originals,stamp+'.json'),Saves.cloneSeedIndex(seed));
  input[0][2]=90;
  const current=checkpoint(slot,{...input,ext:{settingsReceipt:{v:1}}},{legacyStamp:stamp});
  const head=path.join(base,slot+'.json');
  write(head,current.raw);
  const sampleSeed=api.readSampleSeed(root,slot);
  assert.deepEqual(sampleSeed.evidence,{slot,sha256:crypto.createHash('sha256').update(current.raw).digest('hex'),
    source:'saves/slots-v1/'+slot+'.json'});
  assert.deepEqual(sampleSeed.data,input);
  const target='cf7_agent_sample';
  Saves.publishClone(root,target,sampleSeed.data);
  assert.deepEqual(Saves.verifyCloneSeed(root,target).data,input);
  assert.throws(()=>Saves.publishClone(root,target,sampleSeed.data),/already exists/);
  assert.deepEqual(fs.readFileSync(head),current.raw);
  assert.deepEqual(fs.readFileSync(path.join(root,'saves',slot+'.json')),bytes);
  fs.unlinkSync(head);
  assert.throws(()=>api.readSampleSeed(root,slot),/Missing bound primary/);
});
test('an old child path cannot authorize a sample even when it has valid bytes',t=>{
  const f=sample(t),allowed=new Set();
  fs.renameSync(f.file(f.slot),path.join(f.root,'saves',f.slot+'.json'));
  assert.throws(()=>api.verifySlot(f.root,f.slot,f.origin,allowed,f.admitted),/Cannot prove/);
  assert.equal(allowed.size,0);
});
test('bookrun requires exact current isolated origin, not a broad prefix exemption',t=>{
  const f=sample(t),{root,slot,origin,admitted}=f,allowed=new Set();
  const foreign='bookrun_'+'f'.repeat(24);
  fs.writeFileSync(f.file(foreign),checkpoint(foreign,
    {ext:{bookRun:{...f.run,slot:foreign,originSlot:'cf7_agent_other'}}},{saveId:'c'.repeat(32)}).raw);
  assert.equal(api.verifySlot(root,slot,origin,allowed,admitted).kind,'existing_bookrun_derivation');
  assert.deepEqual([...allowed],[slot]);
  assert.throws(()=>api.verifySlot(root,foreign,origin,allowed,admitted),/Foreign bookrun/);
  assert.throws(()=>api.verifySlot(root,'player1',origin,allowed,admitted),/Foreign slot/);
  assert.throws(()=>api.verifySlot(root,'bookrun_'+'b'.repeat(24),origin,allowed,admitted),/Cannot prove/);
  assert.throws(()=>api.verifySlot(root,slot,origin,allowed,{...admitted,saveId:'0'.repeat(32)}),/identity/);
});
test('existing protected files cannot be changed even if they are bookrun files',t=>{
  const root=fixture(t),p=path.join(root,'saves','bookrun_old.json');
  overwriteBook(p,'bookrun_old','cf7_agent_test');
  const b={projectRoot:root,files:{[p]:{sha256:'a',size:3}}};
  const r=api.verifyProtectedFiles(b,{files:{[p]:{sha256:'b',size:3}}},new Map([['bookrun_old','cf7_agent_test']]));
  assert.equal(r.ok,false);assert.equal(r.violations[0].type,'modified');
});
test('new derived book file allowed only with in-run ownership plus durable exact origin proof',t=>{
  const f=sample(t);
  assert.equal(api.verifyProtectedFiles(f.before,Book.capture(f.root),new Map(),f.proof,f.clones).ok,false);
  assert.equal(f.verify().ok,true);
  overwriteBook(f.file(f.slot),f.slot,'cf7_agent_foreign');
  assert.equal(f.verify().ok,false);
});
test('new ordinary player save is a guard violation',()=>{
  const r=api.verifyProtectedFiles({projectRoot:'.',files:{}},{files:{'saves/player1.json':{sha256:'x',size:1}}},new Map());
  assert.equal(r.ok,false);assert.equal(r.allowedCreated.length,0);
});
test('first birth between adjacent empty/populated samples retains a one-frame bracket',()=>{
  const r=api.birthTransition(w(10),w(11,{wave:{subStage:4,index:0,committed:1},units:[{id:'actor',faction:'enemy',hp:100}]}),c);
  assert.equal(r.firstBirthBounded,true);assert.equal(r.lowerFrame,11);assert.equal(r.upperFrame,11);
});
test('already-populated first sample is unproved, not manufactured first-frame evidence',()=>{
  const r=api.birthTransition(null,w(90,{units:[{id:'actor',faction:'enemy',hp:100}]}),c);
  assert.equal(r.firstBirthBounded,false);assert.equal(r.lowerFrame,null);
});
test('enemy motion or snapshot ordering alone is not another birth',()=>{
  const actor={id:'actor',faction:'enemy',hp:100};
  assert.equal(api.birthTransition(w(10,{units:[actor]}),w(11,{units:[{...actor,x:77}]}),c),null);
});
test('a wave change is observed without claiming an inherited previous-wave enemy is newborn',()=>{
  const actor={id:'old',faction:'enemy',hp:100};
  assert.equal(api.birthTransition(w(10,{wave:{subStage:4,index:-1,committed:0},units:[actor]}),w(11,{units:[actor]}),c),null);
});
test('same game frame is amber and explicitly never exact Flash render proof',()=>{
  const r=api.captureTiming(w(20),w(20),{targetFrame:20,lowerFrame:20,upperFrame:20});
  assert.equal(r.grade,'amber');assert.equal(r.renderFrameExact,false);assert.equal(r.skewFrames,0);
});
test('capture drift and game-frame resets become red with explicit reason',()=>{
  let r=api.captureTiming(w(23),w(25),{targetFrame:20,lowerFrame:20,upperFrame:22});
  assert.equal(r.grade,'red');assert.equal(r.skewFrames,3);assert.equal(r.captureSpanFrames,2);
  assert.ok(r.issues.includes('transition_not_bounded_to_one_game_frame'));
  r=api.captureTiming(w(23),w(2),{targetFrame:23,lowerFrame:23,upperFrame:23});
  assert.ok(r.issues.includes('game_frame_reset_or_missing'));
});
test('capture crossing world identity is rejected for timing evidence',()=>{
  const r=api.captureTiming(w(20),w(20,{wave:{subStage:5,index:0}}),{targetFrame:20,lowerFrame:20,upperFrame:20});
  assert.ok(r.issues.includes('scene_changed_during_capture'));
});
test('UI matching requires exact observed properties and refuses disabled controls',()=>{
  assert.equal(api.matchElement({text:'确认',disabled:true},{text:'确认'}),false);
  assert.equal(api.matchElement({text:'确认删除'},{text:'确认'}),false);
  assert.equal(api.matchElement({data:{adventure:'remake:repair-campus'}},{data:{adventure:'remake:repair-campus'}}),true);
});
test('HTML uses escaped run identity and never labels a capture native PASS',()=>{
  const html=api.renderReport([{label:'<script>alert(1)</script>',results:[],fingerprint:{commit:'abc'}}]);
  assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('三姐妹可见弹出是已知未闭合项'));assert.ok(html.includes('无 Flash 渲染栅栏'));
});
test('CLI requires flag values and retains exact source commit',()=>{
  assert.equal(api.parseArgs(['sample','--expected-commit',api.BASE])['expected-commit'],api.BASE);
  assert.throws(()=>api.parseArgs(['sample','--out']),/values/);
});
test('every used world action exists in the real Host intercept or AS2 dispatcher',()=>{
  const root=path.resolve(__dirname,'../..');
  function source(relative) {
    const full=path.join(root,relative);
    return fs.existsSync(full) ? fs.readFileSync(full,'utf8') : execFileSync('git',['show','HEAD:'+relative],{cwd:root,encoding:'utf8'});
  }
  const host=source('launcher/src/AgentHarness/AgentHarnessController.cs');
  const as2=source('scripts/类定义/org/flashNight/neur/Server/AgentHarnessService.as');
  const driver=fs.readFileSync(path.join(__dirname,'native-sample.js'),'utf8');
  const used=[...driver.matchAll(/worldAct\(\{act:'([^']+)'/g)].map(m=>m[1]);
  assert.ok(used.includes('advance_dialogue'));
  for(const act of new Set(used)) {
    assert.ok(host.includes(`action == "${act}"`) || as2.includes(`act == "${act}"`),`Undocumented world action: ${act}`);
  }
  // Dialogue is deliberately routed by Host, not an imaginary AS2 switch arm.
  assert.ok(host.includes('if (action == "advance_dialogue"'));
  assert.ok(host.includes('_captureDialogueKey?.Invoke(13)'));
});
test('bookrun exits through observed bookshelf return, and only then admits origin flush',async()=>{
  const calls=[];let returned=false;
  const book=plan.cases.find(x=>x.id==='campus-first');
  const orch={
    worldAct:async a=>{calls.push(a.act);return {ok:true};},
    panelOpen:async a=>{calls.push('panel:'+a.panel);return {success:true};},
    webSnapshot:async()=>({elements:[{ref:'map-return',id:'map-return-base'},
      {ref:'tab',data:{tab:'adventures'}},{ref:'adventure',data:{adventure:book.entry.adventure}},
      {ref:'return',data:{'action-cmd':'return'}}]}),
    webAct:async a=>{calls.push('click:'+a.ref);if(a.ref==='return')returned=true;return {success:true};}
  };
  const snapshot=async()=>({slot:returned?'cf7_agent_test':'bookrun_0123456789abcdef01234567',worldPresent:true,hero:{present:true}});
  const receipt=await api.returnToOrigin(orch,snapshot,'cf7_agent_test',book);
  assert.equal(receipt.to,'cf7_agent_test');
  assert.deepEqual(calls,['release_all','panel:map','click:map-return','click:return']);
  assert.ok(!calls.includes('flush_save'));
});
test('normal origin needs no return side effect and foreign context is rejected',async()=>{
  const noCalls={};
  assert.equal((await api.returnToOrigin(noCalls,async()=>({slot:'cf7_agent_test'}),'cf7_agent_test',c)).needed,false);
  await assert.rejects(api.returnToOrigin(noCalls,async()=>({slot:'player1'}),'cf7_agent_test',c),/non-owned/);
});
test('automatic bookshelf return is accepted only after exact origin world is observed',async()=>{
  let returned=false;const calls=[];const book=plan.cases.find(x=>x.id==='cf6-fixed');
  const orch={worldAct:async()=>({ok:true}),panelOpen:async a=>{calls.push(a.panel);return {success:true};},
    webSnapshot:async()=>({elements:[{ref:'map',id:'map-return-base'}]}),
    webAct:async a=>{assert.equal(a.ref,'map');returned=true;return {success:true};}};
  const r=await api.returnToOrigin(orch,async()=>({slot:returned?'cf7_agent_test':'bookrun_0123456789abcdef01234567',worldPresent:true,hero:{present:true}}),'cf7_agent_test',book);
  assert.equal(r.clickedReturn,false);assert.equal(r.to,'cf7_agent_test');assert.deepEqual(calls,['map']);
});
test('required dialogue evidence cannot pass when Host-local last advance is unobserved',()=>{
  assert.deepEqual(api.completeness([{kind:'first-spawn'},{kind:'plus-15'},{kind:'dialogue-end'}],c),['dialogue-before-last-advance']);
  assert.deepEqual(api.completeness([{kind:'first-spawn'},{kind:'plus-15'}],plan.cases[1]),[]);
});
test('Fixed158 case uses the actual type61 A06 roster, not historical A01',()=>{
  const fixed=plan.cases.find(x=>x.id==='cf6-fixed');
  const root=path.resolve(__dirname,'../..');
  const authored=JSON.parse(fs.readFileSync(path.join(root,'data/stages/books/cf6-type61.runtime.json'),'utf8'));
  assert.equal(fixed.entry.adventure,'remake:cf6-type61');assert.equal(authored.maps[fixed.subStage].id,'A06');
  const first=authored.maps[fixed.subStage].stage.Wave.SubWave[fixed.wave].EnemyGroup.Enemy[0].Parameters.cf6FixedSlots[0];
  assert.equal(first.parameters.cf6UnitIdentity,fixed.expectedFixedIdentity);
});
test('ordinary navigation consumes actual door.y and replaces sticky attack masks',async()=>{
  const calls=[];const orch={worldAct:async a=>{calls.push(a);return {ok:true};}};
  const base=w(1,{scene:{stageName:'before target',inCombat:true},hero:{present:true,hp:100,x:400,z:400},bounds:{xmax:2000},
    wave:{finished:true},doors:[{id:'exit',x:1900,y:530,target:'next',dist:1630}]});
  await api.navigate(orch,base,c,1);assert.equal(calls.at(-1).z,530);assert.equal(calls[0].act,'release_all');
  calls.length=0;
  await api.navigate(orch,{...base,wave:{finished:false},units:[{id:'enemy',faction:'enemy',hp:100,x:450,z:400}]},c,1);
  await api.navigate(orch,{...base,wave:{finished:false},units:[{id:'enemy',faction:'enemy',hp:100,x:350,z:400}]},c,2);
  assert.deepEqual(calls.filter(x=>x.act==='hold_mask').map(x=>x.mask),[18,17]);
  assert.ok(!calls.some(x=>x.act==='hold_keys'));
});
test('CF6 checkpoint additions require exact path, payload hash and owned enrollment',t=>{
  const f=sample(t),{root,slot,run:enrollment}=f;
  const p=path.join(f.saves,'book-checkpoints',slot,'A06.ckpt');fs.mkdirSync(path.dirname(p),{recursive:true});
  const payload=Buffer.from(JSON.stringify({snapshot:{ext:{bookRun:enrollment}},entry:{v:1,mapId:'A06'}}));
  const header=crypto.createHash('sha256').update(payload).digest('hex').toUpperCase()+'\n';
  fs.writeFileSync(p,Buffer.concat([Buffer.from(header),payload]));
  assert.equal(f.verify().ok,true);
  const legacy=path.join(root,'saves','book-checkpoints',slot,'A06.ckpt');
  write(legacy,fs.readFileSync(p));assert.equal(f.verify().ok,false);fs.unlinkSync(legacy);
  fs.writeFileSync(p,Buffer.concat([Buffer.from('0'.repeat(64)+'\n'),payload]));
  const r=f.verify();assert.equal(r.ok,false);assert.equal(r.violations[0].type,'checkpoint_digest');
});
test('retired owned book tombstone needs archived origin and a matching origin settlement receipt',t=>{
  const f=sample(t);
  f.retire();
  assert.equal(api.verifyProtectedFiles(f.before,Book.capture(f.root),f.owners,new Map(),f.clones).ok,false);
  assert.equal(f.verify().ok,true);
  fs.writeFileSync(f.marker,JSON.stringify({deletedAt:'2026-12-17T00:00:00Z'}));
  assert.equal(f.verify().ok,false);
});
test('book provenance hashes the exact immutable read, even if live save changes later',t=>{
  const {root,slot,origin,admitted,file}=sample(t);
  const proof=api.verifySlot(root,slot,origin,new Set(),admitted);
  overwriteBook(file(slot),slot,'cf7_agent_other');
  assert.equal(crypto.createHash('sha256').update(proof.archiveBytes).digest('hex'),proof.proofSha256);
  assert.equal(JSON.parse(proof.archiveBytes).ext.bookRun.originSlot,'cf7_agent_test');
  assert.ok(!JSON.stringify(proof).includes('archiveBytes'));
});

test('book dialogue binds the request and verifies Host receipt', async()=>{
  const slot='bookrun_0123456789abcdef01234567';
  const world={slot,dialogue:{active:true}};
  const invoke=provedBookSlot=>api.navigate({worldAct:async args=>{
    assert.deepEqual(args,{act:'advance_dialogue',expectedSlot:slot});
    return {ok:true,provedBookSlot};
  }},world,c,1);
  await invoke(slot);
  await assert.rejects(invoke(undefined),/proof mismatch/);
  await assert.rejects(invoke('other'),/proof mismatch/);
});

test('test assistance stops before all five target waves and checks campus position',async()=>{
  const calls=[];
  const orch={worldAct:async a=>{calls.push(a);return {ok:true,provedBookSlot:a.expectedSlot,wave:{subStage:a.expectedSubStage,index:a.expectedWave}};}};
  for(const c of plan.cases){
    const world={frame:30,slot:'bookrun_0123456789abcdef01234567',scene:{stageName:c.stage,inCombat:true},
      hero:{present:true,x:1780,z:766,hp:162,maxHp:200},bounds:{xmax:1800,ymin:390,ymax:800},dialogue:{active:false},
      wave:{subStage:c.subStage,index:c.wave,finished:false},units:[{faction:'enemy',hp:100,x:1553,z:700}]};
    calls.length=0;await api.navigate(orch,world,c,1,{assist:true});assert.equal(calls.length,0);
    if(c.id==='campus-right'||c.id==='cf6-fixed'){
      if(c.id==='campus-right')world.wave.index=0;else world.wave.subStage=5;
      await api.navigate(orch,world,c,1,{assist:true});assert.deepEqual(calls.map(a=>a.act),['assist_heal','assist_clear']);
      if(c.id==='campus-right'){
        calls.length=0;world.hero.x=530;await api.navigate(orch,world,c,1,{assist:true});
        assert.deepEqual(calls.map(a=>a.act),['assist_heal','move_to']);
      }
    }
  }
});

test('book assist requires opt-in and refuses a mismatched receipt', async()=>{
  const calls=[];
  const sample=plan.cases.find(s=>s.id==='campus-right');
  const state={slot:'bookrun_0123456789abcdef01234567',scene:{stageName:sample.stage,inCombat:true},
    hero:{present:true,hp:100,maxHp:100,x:1800,z:444},bounds:{xmax:1800,ymin:390,ymax:800},
    wave:{index:0,subStage:0},units:[{faction:'enemy',hp:1,x:1750,z:444}]};
  const orch={worldAct:async a=>{calls.push(a.act);return {ok:true,provedBookSlot:'other'};}};
  await api.navigate(orch,state,sample,1);
  assert.ok(!calls.some(a=>a.startsWith('assist_')));
  await assert.rejects(api.navigate(orch,state,sample,1,{assist:true}),/receipt mismatch/);
});

test('CF6 prelude resolves zero-HP occupancy and takes its authored exit, then stops at A06',async()=>{
  const calls=[];
  const sample=plan.cases.find(s=>s.id==='cf6-fixed');
  const state={slot:'bookrun_0123456789abcdef01234567',scene:{stageName:sample.stage,inCombat:true},frame:190,
    hero:{present:true,x:950,z:500,hp:100,maxHp:100},wave:{index:1,subStage:4},
    units:[{faction:'enemy',state:'站立',hp:0,x:500,z:420}]};
  const orch={worldAct:async a=>{calls.push(a);return {ok:true};}};
  const maps=[];maps[4]={mechanism:{traversal:{depart:{gate:{x:186,z:378}}}}};
  const step=()=>api.navigate(orch,state,sample,1,{assist:true},maps);
  await step();assert.equal(calls.at(-1).act,'move_to');assert.equal(calls.at(-1).z,420);
  state.wave.finished=true;
  await step();assert.equal(calls.at(-1).x,186);
  state.wave={subStage:6,index:0}; calls.length=0;
  await step();assert.equal(calls.length,0);
});
