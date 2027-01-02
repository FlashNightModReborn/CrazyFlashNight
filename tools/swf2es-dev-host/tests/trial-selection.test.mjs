import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const here=dirname(fileURLToPath(import.meta.url));
const source=join(here,'../../..');
const script='launcher/web/bootstrap-main.js';
const read=(file,dir=source)=>readFileSync(join(dir,file),'utf8');
const fp='fp20', wgc='swf2es-0.1.75', visual=wgc+'-visual', rc='swf2es-0.1.78';
const roles=[...read('launcher/web/bootstrap.html').matchAll(/data-player="([^"]+)"/g)].map(m=>m[1]);
// Execute only the unmodified backend UI block in a local in-memory DOM.
function ui(base=source) {
  const js=read(script,base), start=js.indexOf('  var backendBox ='), end=js.indexOf('  var _welcomeSlot =',start);
  assert.ok(start>0 && end>start);
  function dom() {
    return { hidden:false,disabled:false,dataset:{},classList:{toggle(){}},setAttribute(k,v){this[k]=v;} };
  }
  const buttons=Object.fromEntries(roles.map(role=>[role,{...dom(),dataset:{player:role}}]));
  const nodes={};
  const sent=[];
  const context=vm.createContext({
    document:{getElementById(id){return nodes[id] ??= {...dom(),querySelectorAll:()=>Object.values(buttons)};}},
    btnConfirmStart:dom(), btnSwitchSlot:dom(), btnWelcomeNew:dom(), retryBtn:dom(), viewWelcome:dom(),
    _prefsReceived:true, _listFailed:false, _launchInFlight:false, _lastLaunchState:'Idle', _currentModal:'display',
    window:{BootstrapConfirm:async()=>true},
    send(msg){sent.push(msg);return true;},
    setTimeout:()=>1,clearTimeout(){},setFlashStorageApplicable(){}
  });
  vm.runInContext(js.slice(start,end),context);
  const status=(key,fields={})=>context.acceptBackendStatus({
    type:'bootstrap',backend:key,wgcBackend:wgc,available:true,busy:false,fpAvailable:true,
    wgcAvailable:true,visualAvailable:true,
    comparison:key!==fp,...fields
  });
  return {get buttons() { return Object.fromEntries(Object.values(buttons).map(b=>[b.dataset.player,b])); },
    nodes,sent,context,status};
}

test('all discovered modes lock switching in a trial, without blocking Start',async()=>{
  assert.deepEqual(roles,[fp,'wgc','gpu','visual']);
  for (const key of [fp,wgc,visual,rc,rc+'-gpu',rc+'-visual']) {
    const x=ui();
    const fields=key.startsWith(rc) ? {wgcBackend:rc,gpuAvailable:true} : {};
    x.status(key,{...fields,trialLocked:true});
    assert.match(x.nodes['dev-backend-note'].textContent,/试验槽/);
    assert.equal(x.context.btnConfirmStart.disabled,false);
    for (const button of Object.values(x.buttons)) {
      assert.equal(button.hidden,button.dataset.player !== key);
      assert.equal(button.disabled,true);
      button.disabled=false; // the handler must still honor the lock
      await button.onclick();
    }
    assert.equal(x.sent.length,0);
  }
});

test('ordinary choice explains shared local saves and experimental display, one-shot never promises persistence',async()=>{
  for (const remember of [true,false]) {
    const x=ui();
    x.status(fp,{remember});
    const note=x.nodes['dev-backend-note'];
    assert.equal(note.textContent,'两种渲染模式共用本机存档');
    assert.match(note.title,remember ? /记住/ : /仅本次/);
    let prompt;
    x.context.window.BootstrapConfirm=async(text,options)=>{prompt=text+options.detail;return true;};
    await x.buttons[visual].onclick();
    assert.match(prompt,/直显（实验）/);
    assert.match(prompt,/特效尚不完整/);
    assert.match(prompt,/两种渲染模式共用本机存档/);
    assert.match(prompt,remember ? /成功后.*记住/ : /不会修改/);
    assert.doesNotMatch(prompt,/共用隔离存档|存档相互独立|SOL 独立/);
    assert.equal(x.sent.length,1);
    assert.deepEqual(Object.keys(x.sent[0]).sort(),['backend','cmd']);
  }
});

test('unverified shared saves explain how to preserve originals and locate recovery versions',()=>{
  const js=read(script);
  const summary=vm.runInNewContext(js.slice(js.indexOf('  function friendlyErrorSummary('),
    js.indexOf('  function applyState(')) + 'friendlyErrorSummary');
  const recovery=summary('save_recovery_required');
  assert.match(recovery,/无法核实.*存档.*保留原件.*勿手动覆盖或删除/);
  assert.match(recovery,/存档库查看可恢复版本.*选择其他角色/);
  assert.doesNotMatch(recovery,/重试|save_recovery_required|runtime_handoff_conflict|SOL/);
  assert.match(summary('timeout'),/超时/);
});

test('failed launch recovery leaves ordinary controls enabled and preserves the notice',()=>{
  const x=ui();
  const notice='上次未完成启动，已回到 FP20';
  x.status(fp,{remember:true,notice});
  assert.equal(x.nodes['dev-backend-note'].textContent,notice);
  assert.equal(x.buttons[wgc].disabled,false);
  assert.equal(x.context.btnConfirmStart.disabled,false);
  x.status(visual,{remember:true});
  assert.match(x.nodes['dev-backend-note'].textContent,/插帧关/);
  assert.equal(x.nodes['dev-visual-warning'].hidden,false);
});

test('an asynchronous confirmation cannot outlive admission',async()=>{
  const x=ui();
  x.status(wgc);
  let confirm;
  x.context.window.BootstrapConfirm=()=>new Promise(fn=>confirm=fn);
  const pending=x.buttons[fp].onclick();
  x.status(wgc,{trialLocked:true});
  x.buttons[fp].disabled=false;
  confirm(true);
  await pending;
  assert.equal(x.sent.length,0);
});

test('normal launcher, comparison controls and ordinary visual opt-in remain usable',async()=>{
  for (const [from,to,comparison] of [[fp,visual,false],[visual,wgc,true],[wgc,fp,true],[wgc,visual,false]]) {
    const x=ui();
    x.status(from,{trialLocked:false,comparison});
    assert.equal(x.nodes['dev-visual-warning'].hidden,from!==visual);
    assert.equal(x.buttons[to].disabled,false);
    assert.equal(x.nodes['dev-interpolation'].hidden,from===fp);
    await x.buttons[to].onclick();
    assert.equal(x.sent[0].backend,to);
    assert.equal(x.sent[0].cmd,'dev_backend_switch');
  }
});

test('host source contract checks the validated latch before prewarm reset and before async commit',()=>{
  const config=read('launcher/src/Config/DevSwfBackend.cs');
  const host=read('launcher/src/Guardian/DevBackendSwitch.cs');
  const prefs=config.slice(config.indexOf('internal static string TrialPreferences('),config.indexOf('internal static void Prepare('));
  assert.match(prefs,/if \(!Candidate \|\| !CanChoose\) return null;[\s\S]*?Regex\.IsMatch[\s\S]*?File\.Exists[\s\S]*?ReparsePoint[\s\S]*?TrialActive = true;/);
  assert.equal(config.match(/TrialActive = true;/g)?.length,1);
  assert.match(host,/trialLocked = DevSwfBackend\.TrialLocked/);
  const command=host.slice(host.indexOf('private void Command('),host.indexOf('private void Abort('));
  const commit=host.slice(host.indexOf('private void Commit('),host.indexOf('internal static void RestartAfterExit('));
  assert.match(command,/if \(DevSwfBackend\.TrialLocked\) \{ Status\(TrialLockReason\); return; \}[\s\S]*?_flow\.Reset/);
  assert.match(commit,/if \(DevSwfBackend\.TrialLocked\) \{ Abort\(TrialLockReason\); return; \}[\s\S]*?BuildRestart[\s\S]*?_form\.Close/);
  const restart=commit.slice(commit.indexOf('internal static ProcessStartInfo BuildRestart('));
  assert.match(restart,/key\.StartsWith\("CF7_DEV_"[\s\S]*?next\.Environment\.Remove\(key\)/);
  assert.match(restart,/!DevSwfBackend\.IsSwitchableSlot\(slot\)[\s\S]*?next\.Environment\[DevSwfBackend\.TrialSlotKey\] = slot/);
  assert.match(restart,/"-CandidateRoot", Directory\.GetParent\(runtime\)\.FullName/);
  assert.doesNotMatch(restart,/dev\.ps1|-ReuseOnly|-ForceBuild/);
  assert.match(config,/TrialLocked => TrialActive && !SwitchableTrial/);
  assert.match(config,/GpuRoot => GpuWorld/);
  for (const [key,value] of Object.entries({
    GPU_ROOT:'1', GPU_ROOT_CONTROLLER:'active', GPU_PACING:'arrival', GPU_ROOT_PACE:'fresh'
  })) assert.ok(config.includes('SetEnvironmentVariable("CF7_DEV_'+key+'", GpuRoot ? "'+value+'" : null)'));
});

test('missing visual support cannot disable WGC or offer fallback by accident',async()=>{
  const x=ui();
  x.status(fp,{visualAvailable:false});
  assert.equal(x.buttons[wgc].disabled,false);
  assert.equal(x.buttons[visual].disabled,true);
  await x.buttons[visual].onclick();
  assert.equal(x.sent.length,0);
  x.status(visual,{trialLocked:true,error:'wait'});
  assert.equal(x.nodes['dev-visual-warning'].hidden,false);
});

test('legacy hosts keep WGC and DComp, including 175 without wgcBackend',async()=>{
  for (const pin of [undefined,wgc,rc]) {
    const key=pin??wgc, fields={wgcBackend:pin};
    for (const mode of [key,key+'-visual']) {
      const x=ui();
      x.status(fp,fields);
      assert.equal(x.buttons[key].textContent,key===wgc?'175 窗口捕获':'178 窗口捕获');
      assert.equal(x.buttons[key+'-gpu'].hidden,true);
      assert.equal(x.buttons[mode].hidden,false);
      assert.equal(x.buttons[mode].disabled,false);
      await x.buttons[mode].onclick();
      assert.equal(x.sent[0].backend,mode);
    }
  }
  const legacy=ui();
  legacy.status(rc+'-visual',{wgcBackend:undefined});
  assert.equal(legacy.buttons[rc].disabled,false);
  assert.equal(legacy.buttons[rc+'-visual']['aria-pressed'],'true');
});

test('the welcome page rejects unknown, cross-version and incompatible capabilities',async()=>{
  for(const [backend,fields] of [
    [rc,{wgcBackend:null}], [rc,{wgcBackend:'swf2es-0.1.79'}], [rc,{wgcBackend:wgc}],
    [wgc+'-gpu',{wgcBackend:wgc}], [fp,{wgcBackend:undefined,gpuAvailable:true}],
    [fp,{wgcBackend:rc,gpuAvailable:'false'}]
  ]) {
    const x=ui();
    x.status(backend,fields);
    assert.equal(x.context.backend,null);
    assert.equal(x.buttons.wgc.dataset.player,'wgc');
  }
  const x=ui();
  x.status(fp,{wgcBackend:rc,gpuAvailable:true});
  x.status(wgc,{wgcBackend:wgc,gpuAvailable:true});
  x.status(rc+'-visual',{wgcBackend:rc});
  assert.equal(x.context.backend,fp);
  x.buttons[rc].dataset.player=wgc;
  await x.buttons[wgc].onclick();
  assert.equal(x.sent.length,0);
});

test('RC1 switches all three routes without handing slot names or restart arguments to the page',async()=>{
  const modes=[fp,rc,rc+'-gpu'];
  for (const from of modes) for (const target of modes) {
    if (from===target) continue;
    const x=ui();
    x.status(from,{wgcBackend:rc,gpuAvailable:true,switchableTrial:true,remember:true});
    assert.equal(x.buttons[rc].textContent,'178 窗口捕获 · 推荐');
    assert.equal(x.buttons[rc+'-gpu'].textContent,'178 GPU 直送 · 实验');
    assert.equal(x.buttons[rc+'-visual'].hidden,true);
    assert.equal(x.buttons[rc+'-visual'].disabled,true);
    assert.equal(x.nodes['dev-interpolation'].hidden,from===fp);
    assert.match(x.nodes['dev-backend-note'].textContent,/共用隔离试玩存档和设置/);
    assert.match(x.nodes['dev-storage-hint'].textContent,/三种模式共用隔离试玩存档和设置/);
    assert.equal(x.buttons[from]['aria-pressed'],'true');
    assert.equal(x.buttons[target].disabled,false);
    let detail;
    x.context.window.BootstrapConfirm=async(_,opts)=>{detail=opts.detail;return true;};
    await x.buttons[target].onclick();
    assert.match(detail,/共用隔离试玩存档和设置.*成功后.*记住/);
    if (target===rc+'-gpu') assert.match(detail,/实验.*切回窗口捕获/);
    assert.deepEqual(JSON.parse(JSON.stringify(x.sent)),[{cmd:'dev_backend_switch',backend:target}]);
  }
});

test('modern Git cannot display DComp as an option or trust stale admission after confirmation',async()=>{
  const x=ui(), fields={wgcBackend:rc,gpuAvailable:true};
  x.status(fp,fields);
  assert.match(x.nodes['dev-backend-note'].textContent,/共用本机存档和设置/);
  const old=x.buttons[rc+'-visual'];
  old.disabled=old.hidden=false;
  await old.onclick();
  const gpu=x.buttons[rc+'-gpu'];
  let confirm;
  x.context.window.BootstrapConfirm=()=>new Promise(fn=>confirm=fn);
  const pending=gpu.onclick();
  x.status(fp,{...fields,gpuAvailable:false});
  confirm(true);
  await pending;
  assert.equal(x.sent.length,0);
  assert.equal(gpu.disabled,true);
  assert.equal(x.buttons[rc].disabled,false);
  assert.equal(old.hidden,true);
});
