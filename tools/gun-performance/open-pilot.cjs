'use strict';
// Isolated, keyboard-enabled acceptance via the project's normal slot option.
// No harness pipe. No default/fresh player slot selection or input replay.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync,execFileSync}=require('node:child_process');
const {randomBytes,createHash}=require('node:crypto');
const {fixture,loadouts,select}=require('./kit.cjs');
function open(root,group,spec,checkOnly=false,setting=1,custom=null){
  const load=p=>require(path.join(root,'tools',p));
  const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
  const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const G=load('workbench-live-e2e/kshop/generic-opener');
  const R=load('workbench-live-e2e/lib/runtime-guard');
  const {assertAgentSlot}=load('cf7-agent/player-save-guard');
  const {resolveRuntimeExecutable}=load('cf7-agent/harness-orchestrator');
  assert(Number.isInteger(group)&&group>=1&&group<=loadouts.length);
  const bin=resolveRuntimeExecutable(root,'isolated_candidate');
  assert.equal(path.basename(bin.deploymentRoot),spec.candidate,'开发候选已切换，请核对版本');
  assert.equal(path.dirname(bin.deploymentRoot),path.join(root,'tmp/runtime-candidates/v2'));
  for(const [name,hash] of Object.entries(spec.inputs)){
    assert.equal(sha(path.join(root,name)),hash,name+' 已变化，请重新核对试玩版本');
  }
  execFileSync(bin.bootstrapExe,[bin.verifyFlag],{cwd:bin.deploymentRoot,windowsHide:true,timeout:30000,stdio:'ignore'});
  const saves=path.join(root,'saves');
  assert(!fs.lstatSync(saves).isSymbolicLink());
  assertAgentSlot(spec.seed);
  const seed=path.join(saves,spec.seed+'.json');
  assert(fs.lstatSync(seed).isFile()&&sha(seed)===spec.seedHash,'测试模板变化');
  const slot='cf7_agent_cfn520_normal_'+randomBytes(4).toString('hex');
  assertAgentSlot(slot);assert.equal(slot.length,32);
  const role=custom ? require('./trial.cjs').fixture(read(seed),custom) : fixture(read(seed),group,setting);
  role[0][0]=custom ? '试枪'+custom.code : spec.batch===32 ? (group>5 ? '试枪32组'+(group-5) : (group===4?'试枪双格洛克':'试枪混合双持')) : '试枪R2组'+group;
  role.lastSaved=G.formatLocalSaveTimestamp();
  assert(G.isValidSaveData(role)&&!role.ext?.bookRun?.active);
  const display=spec.batch===32 ? (group>5 ? group-5 : (group===4 ? 9 : 0)) : group;
  if(custom)console.log('试枪 '+custom.code+'　'+custom.display);
  else console.log('启动组 '+display+'　'+select(group,setting).map(v=>v[0]+(v[2]||'')).join(' / '));
  if(checkOnly){console.log('候选及配装核对通过。');return;}
  const guard=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; $m=$null; if([Threading.Mutex]::TryOpenExisting('Global\\CF7ME_Guardian',[ref]$m)){$m.Dispose();exit 3};exit 0"],{windowsHide:true});
  assert.equal(guard.status,0,'请保存并正常退出已打开的游戏窗口后再试。');
  const {identity}=R.resolveCandidateIdentityBeforeMutation({
    root,candidateRoot:bin.deploymentRoot,assertNoRuntime:G.assertNoLauncherBeforeMutation,
    prepareClone(id){
      assert.equal(id.coreSha256.toUpperCase(),spec.coreSha256.toUpperCase());
      assert.equal(id.buildIdentity.toUpperCase(),spec.buildIdentity.toUpperCase());
      assert.equal(id.payloadClosure.toUpperCase(),spec.payloadClosure.toUpperCase());
      assert(!fs.readdirSync(saves).some(f=>f.startsWith(slot)));
      fs.writeFileSync(path.join(saves,slot+'.json'),JSON.stringify(role),{flag:'wx'});
      return {slot};
    }
  });
  console.log('隔离测试槽 '+slot+'　'+identity.buildIdentity.slice(0,12));
  console.log('请在欢迎页确认角色为「'+role[0][0]+'」，然后进入。长枪按 4，手枪或双枪按 3。');
  const result=spawnSync('powershell.exe',['-NoProfile','-InputFormat','None','-ExecutionPolicy','Bypass',
      '-File',path.join(root,'automation/start.ps1'),'-CandidateRoot',bin.deploymentRoot],
    {cwd:root,env:{...process.env,CF7_ARENA_ACCEPTANCE_SLOT:slot},stdio:'inherit',windowsHide:true});
  assert.equal(result.status,0,'候选未正常启动，请保留终端报错与测试档。');
}
module.exports={open};
if(require.main===module)try{
  const spec=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
  open(spec.root,Number(process.argv[3]),spec,process.argv.includes('--check'),Number(process.argv.find(x=>x.startsWith('--start='))?.slice(8)||1));
}catch(e){console.error(e.message);process.exitCode=1;}
