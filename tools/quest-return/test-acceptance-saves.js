'use strict';
// Only synthetic files are created. No Host or real game directory is opened.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const cp=require('node:child_process'), os=require('node:os'), crypto=require('node:crypto');
const Saves=require('../cf7-agent/lib/harness-save-files');
const fixture=require('../workbench-live-e2e/lib/json-checkpoint-fixture');
const {prepare}=require('./prepare-acceptance-saves');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'quest-return-'));
const saved={app:process.env.APPDATA,exec:cp.execFileSync,random:crypto.randomBytes};
const write=(file,bytes)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);};
const save=path.join(Saves.slotsRoot(root),'player.json'), old=path.join(root,'saves','cf7_agent_return_egg.json');
const seed={version:'3.0',lastSaved:'2026-07-01 00:00:00',0:['玩家',...Array(13).fill(0)],1:Array(28).fill(''),4:[[],0],5:[],7:Array(5).fill(0),
  inventory:{装备栏:{长枪:{name:'长枪',value:{}}},背包:{}},collection:{},infrastructure:{},
  tasks:{tasks_to_do:[],tasks_finished:{},task_chains_progress:{主线:17}},pets:{宠物信息:Array(5).fill([]),宠物领养限制:2},
  shop:{商城购物车:[],商城已购买物品:[]},ext:{settingsReceipt:{v:1},other:{keep:true}}};
const raw=fixture('player',seed).raw;
try {
  process.env.APPDATA=path.join(root,'appdata');
  cp.execFileSync=(exe,args,opts)=>{
    assert.equal(exe,'powershell.exe');
    assert.equal(opts.env.CF7_QUEST_CANDIDATE_ROOT,root);
    assert.match(Buffer.from(args.at(-1),'base64').toString('utf16le'),/Win32_Process/);
  };
  write(save,raw);write(old,'preserve');
  const first=prepare(root,save), second=prepare(root,path.join(root,'saves','player.json'));
  assert.equal(new Set([...first.slots,...second.slots]).size,6);
  for(const run of [first,second]){
    const manifest=JSON.parse(fs.readFileSync(run.manifest,'utf8'));
    assert.equal(manifest.version,2);
    assert.equal(manifest.source,save);
    for(const [i,slot] of run.slots.entries()){
      const clone=Saves.verifyCloneSeed(root,slot);
      assert.equal(clone.seed,manifest.slots[i].sha256);
      assert.equal(clone.data._store,undefined);
      assert.equal(clone.data.lastSaved,seed.lastSaved);
      assert.equal(clone.data.ext.settingsReceipt,undefined);
      assert.deepEqual(clone.data.ext.other,{keep:true});
      assert.deepEqual(clone.data.tasks.tasks_to_do.map(t=>t.id),i===1?[10015,20033,1000003]:[10015,40002]);
      assert.equal(Object.keys(clone.data.inventory.背包).length,i===2?49:0);
    }
  }
  const slot='cf7_agent_return_university_0000000000000000';
  crypto.randomBytes=n=>Buffer.alloc(n);
  const mark=path.join(root,'saves',slot+'.tombstone');
  write(mark,'prior');assert.throws(()=>prepare(root,save),/additional files/);
  assert.equal(fs.readFileSync(mark,'utf8'),'prior');
  assert.equal(fs.readFileSync(old,'utf8'),'preserve');
  assert(fs.readFileSync(save).equals(raw));
  write(save,Buffer.from(raw.toString().replace('玩家','改名')));
  assert.throws(()=>prepare(root,save),/Invalid JSON save binding/);
  write(save,fixture('player',{...seed,ext:{bookshelf:{active:{}}}}).raw);
  assert.throws(()=>prepare(root,save),/active or invalid/);
  write(save,fixture('player',{...seed,ext:{stageSettlement:{pending:{}}}}).raw);
  assert.throws(()=>prepare(root,save),/待结算/);
  const cli=cp.spawnSync(process.execPath,[path.join(__dirname,'prepare-acceptance-saves.js'),'--reset'],{encoding:'utf8'});
  assert.equal(cli.status,1);assert.match(cli.stderr,/停用 --reset/);
  console.log('PASS two fresh batches, six ledger-backed seeds, previous clone and tombstone, bad digest, linked role, unresolved settlement and disabled reset.');
} finally {
  cp.execFileSync=saved.exec;crypto.randomBytes=saved.random;
  if(saved.app===undefined)delete process.env.APPDATA;else process.env.APPDATA=saved.app;
  assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
  assert(path.basename(root).startsWith('quest-return-'));fs.rmSync(root,{recursive:true});
}
