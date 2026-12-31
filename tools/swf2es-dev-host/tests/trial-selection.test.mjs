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
const fp='fp20', wgc='swf2es-0.1.75', visual=wgc+'-visual';
const keys=[...read('launcher/web/bootstrap.html',source).matchAll(/data-player="([^"]+)"/g)].map(m=>m[1]);
// Execute only the unmodified backend UI block in a local in-memory DOM.
function ui(base=source) {
  const js=read(script,base), start=js.indexOf('  var backendBox ='), end=js.indexOf('  var _welcomeSlot =',start);
  assert.ok(start>0 && end>start);
  function dom() {
    return { hidden:false,disabled:false,dataset:{},classList:{toggle(){}},setAttribute(k,v){this[k]=v;} };
  }
  const buttons=Object.fromEntries(keys.map(key=>[key,{...dom(),dataset:{player:key}}]));
  const nodes={};
  const sent=[];
  const context=vm.createContext({
    document:{getElementById(id){return nodes[id] ??= {...dom(),querySelectorAll:()=>Object.values(buttons)};}},
    btnConfirmStart:dom(), btnSwitchSlot:dom(), btnWelcomeNew:dom(), retryBtn:dom(), viewWelcome:dom(),
    _launchInFlight:false, _lastLaunchState:'Idle', _currentModal:'display',
    window:{BootstrapConfirm:async()=>true},
    send(msg){sent.push(msg);return true;},
    setTimeout:()=>1,clearTimeout(){},setFlashStorageApplicable(){}
  });
  vm.runInContext(js.slice(start,end),context);
  const status=(key,fields={})=>context.acceptBackendStatus({
    type:'bootstrap',backend:key,available:true,busy:false,fpAvailable:true,
    wgcAvailable:true,visualAvailable:true,
    comparison:key!==fp,...fields
  });
  return {buttons,nodes,sent,context,status};
}

test('all discovered modes lock switching in a trial, without blocking Start',async()=>{
  assert.deepEqual(keys,[fp,wgc,visual]);
  for (const key of keys) {
    const x=ui();
    x.status(key,{trialLocked:true});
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
  assert.match(host,/trialLocked = DevSwfBackend\.TrialActive/);
  const command=host.slice(host.indexOf('private void Command('),host.indexOf('private void Abort('));
  const commit=host.slice(host.indexOf('private void Commit('),host.indexOf('internal static void RestartAfterExit('));
  assert.match(command,/if \(DevSwfBackend\.TrialActive\) \{ Status\(TrialLockReason\); return; \}[\s\S]*?_flow\.Reset/);
  assert.match(commit,/if \(DevSwfBackend\.TrialActive\) \{ Abort\(TrialLockReason\); return; \}[\s\S]*?BuildRestart[\s\S]*?_form\.Close/);
  const restart=commit.slice(commit.indexOf('internal static ProcessStartInfo BuildRestart('));
  assert.match(restart,/key\.StartsWith\("CF7_DEV_"[\s\S]*?next\.Environment\.Remove\(key\)/);
  assert.match(restart,/next\.Environment\["CF7_DEV_VISUAL_HUD"\] = target == Visual \? "1" : "0"/);
  assert.match(restart,/next\.Environment\["CF7_DEV_INTERNAL_DRS"\] = target == Flash \? "0" : "1"/);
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
