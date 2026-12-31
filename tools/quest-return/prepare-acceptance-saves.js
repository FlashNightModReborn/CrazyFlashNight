'use strict';
// 每批分配全新专用槽，永不复位已有存档。
const fs = require('fs'), path = require('path'), crypto = require('crypto'), cp = require('child_process'), assert = require('assert/strict');
const guards = require('../prepare-loot-target-full-save');
const Saves = require('../cf7-agent/lib/harness-save-files');
const {prepareSeed} = require('../cf7-agent/save-manager');
const slots = ['cf7_agent_return_university', 'cf7_agent_return_egg', 'cf7_agent_return_recovery'];
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
const clone = value => JSON.parse(JSON.stringify(value));
function assertStopped(root) {
  const source = '$r=$env:CF7_QUEST_CANDIDATE_ROOT; $p=@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($r+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) }); if($p.Count -gt 0){throw "请先退出验收目录中的游戏，再创建验收存档。"}';
  cp.execFileSync('powershell.exe', ['-NoProfile','-EncodedCommand',Buffer.from(source,'utf16le').toString('base64')],
    {windowsHide:true,env:{...process.env,CF7_QUEST_CANDIDATE_ROOT:root},stdio:'pipe'});
}
function active(id, stage) {return {id,requirements:{stages:stage ? [{name:stage,difficulty:'简单'}] : []}};}
function make(seed, index, batch) {
  const d = clone(seed);
  d['0'][0] = ['验收一·大学返回','验收二·彩蛋交付','验收三·奖励恢复'][index] + batch.slice(0,4);
  // 沿用只读种子的装备与等级，便于快速通关；不修改游戏数据、伤害或剧情锁。
  d.ext.stageSettlement = {v:1,nextSeq:1};
  d.ext.rewardInbox = {v:1,sequence:0,authorityRevision:1,batches:[],receipts:[],migrations:[],supplyKeys:[],activeClaimRoot:null,claimRootTerminal:null};
  d.tasks.tasks_finished['10014']=1;
  delete d.tasks.tasks_finished['10015'];
  if (index === 1) {
    d.tasks.tasks_to_do=[active(10015),active(20033,'AVP'),active(1000003,'AVP')];
    d.tasks.tasks_finished['1000001']=1; d.tasks.tasks_finished['1000002']=1;
    delete d.tasks.tasks_finished['1000003']; delete d.tasks.tasks_finished['20033'];
    d.tasks.task_chains_progress['彩蛋']=2;
  } else {
    d.tasks.tasks_to_do=[active(10015),active(40002,'大学城周边')];
    d.tasks.tasks_finished['40001']=1; delete d.tasks.tasks_finished['40002'];
    d.tasks.task_chains_progress['大学']=1;
  }
  if (index === 2) {
    // 留一个空位：先领取一个真实战利品，再因容量不足暂停/重启/续领。
    const donor=clone(d.inventory['装备栏']['长枪']); assert(donor && donor.name);
    d.inventory['背包']={};
    for(let i=0;i<49;i++) d.inventory['背包'][String(i)]={...clone(donor),lastUpdate:Date.now()+i};
  }
  assert(guards.isValidSaveData(d));
  assert.equal(d.tasks.task_chains_progress['主线'], seed.tasks.task_chains_progress['主线']);
  assert.equal(d.tasks.tasks_to_do[0].requirements.stages.length,0);
  assert(d.tasks.tasks_to_do.slice(1).every(t=>t.requirements.stages.length===1));
  assert(!d.ext.stageSettlement.pending);
  return d;
}
function prepare(projectRoot, input) {
  const root=path.resolve(projectRoot), requested=path.resolve(input);
  assertStopped(root);
  const slot=path.basename(requested,'.json');
  assert(requested.endsWith('.json') && !/^bookrun_/i.test(slot), '必须提供普通角色 JSON');
  const {file:source,bytes:raw}=Saves.readSeedSource(requested);
  const seed=Saves.parseSnapshot(raw,slot);
  assert(guards.isValidSaveData(seed),'无效角色');
  prepareSeed(seed);
  seed.ext ??= {};
  assert(typeof seed.ext==='object' && !Array.isArray(seed.ext), '扩展字段无效');
  assert(!seed.ext.stageSettlement?.pending && !seed.ext.rewardInbox?.activeClaimRoot,'请先完成种子角色的待结算操作');

  const batch=crypto.randomBytes(8).toString('hex');
  const entries=slots.map((base,index)=>{
    const key=base+'_'+batch;
    assert.equal(guards.legacyConflicts(root,key).length,0,'专用槽存在旧存档');
    const data=make(seed,index,batch), bytes=Buffer.from(JSON.stringify(data));
    return {key,data,bytes,sha256:hash(bytes),name:data['0'][0],tasks:data.tasks.tasks_to_do.map(t=>t.id),
      backpackOccupied:Object.keys(data.inventory['背包']).length};
  });
  // 辅助记录与当前槽同样只允许独占创建。已发布的任何槽都不能为重试让路。
  const baseDir=path.join(root,'tmp','quest-return-acceptance');
  for(const dir of [root,path.join(root,'tmp'),baseDir]){
    if(!fs.existsSync(dir))fs.mkdirSync(dir);
    assert(fs.lstatSync(dir).isDirectory() && fs.realpathSync.native(dir)===dir,'拒绝链接目录');
  }
  const bundle=path.join(baseDir,batch),manifest=path.join(bundle,'manifest.json');
  fs.mkdirSync(bundle);
  fs.mkdirSync(path.join(bundle,'seeds'));
  for(const entry of entries)fs.writeFileSync(path.join(bundle,'seeds',entry.key+'.json'),entry.bytes,{flag:'wx'});
  const check=Saves.readSeedSource(requested);
  assert(check.file===source && check.bytes.equals(raw),'源存档已改变');
  for(const entry of entries) {
    Saves.publishClone(root,entry.key,entry.data);
    assert.equal(Saves.verifyCloneSeed(root,entry.key).seed,entry.sha256,'克隆回读不符');
  }
  const records=entries.map(({data,bytes,...record})=>record);
  fs.writeFileSync(manifest,JSON.stringify({version:2,batch,source,sourceSha256:hash(raw),
    createdAt:new Date().toISOString(),slots:records,
    limitation:'尚未运行。首次启动须由 Host 导入，奖励由真实关卡产生。'},null,2),{flag:'wx'});
  return {success:true,root,slots:records.map(entry=>entry.key),manifest,physicalJourneys:'pending'};
}

if(require.main===module) {
  try {
    const args=process.argv.slice(2);
    assert(args.length===2&&args[0]==='--seed','仅支持 --seed <只读角色 JSON>。已停用 --reset，旧槽原样保留。');
    console.log(JSON.stringify(prepare(path.resolve(__dirname,'../..'),args[1])));
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
module.exports={prepare};
