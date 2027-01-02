#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const runtime = require("../launcher/web/modules/settings-runtime.js");
const preferences = require("../launcher/web/modules/settings-preferences.js");

const root = path.resolve(__dirname, "..");
let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  process.stdout.write("[PASS] " + name + "\n");
}

// Exercise the table instantiated before the dialogue translator is registered.
const keyScript = fs.readFileSync(path.join(root, "scripts/展现/UI交互/UI交互_fs_按键设定.as"), "utf8");
const defaultRows = JSON.parse(keyScript.match(/_root\.键值设定\s*=\s*(\[[\s\S]*?\])\s*;/)[1]);
const keys = defaultRows.map(([label,id,keyCode]) => ({id, label, keyCode, keyName:"K" + keyCode}));
const settings = {
  setGlobalVolume:80, setBGMVolume:60, "性能等级上限":1,
  "是否阴影":true, "是否视觉元素":true,
  cameraZoomToggle:true, basicZoomScale:1, "开启昼夜系统":true,
  "暂停昼夜系统":false, "使用滤镜渲染":true, "立绘类型":1,
  jukeboxOverride:false, jukeboxTrueRandom:false, jukeboxPlayMode:"albumLoop", levelUpPolicy:"immediate"
};
const allowed = keys.map(row => ({code:row.keyCode, name:row.keyName}));

test("authoritative table contains 36 rows with the potion bank switch at index 12", () => {
  const contract = require("../launcher/contracts/settings-authority.v2.json");
  assert.deepStrictEqual(keys.map(k => k.id), runtime.KEY_IDS);
  assert.deepStrictEqual(keys.map(k => k.keyCode), contract.vector.k);
  assert(keys.every(k => typeof k.label === "string" && k.label.trim() && !/^(undefined|null)$/i.test(k.label)));
  assert.strictEqual(keys[7].label, "攻击模式-空手");
  assert.strictEqual(runtime.KEY_IDS.length, 36);
  assert.strictEqual(runtime.KEY_IDS[12], "药剂组切换键");
  assert.deepStrictEqual(runtime.KEY_IDS.slice(-2), ["奔跑键", "组合键"]);
  assert.strictEqual(runtime.validateKeyDraft(keys, allowed).valid, true);
});

test("duplicate, Esc and F-key bindings fail without swap", () => {
  const duplicate = runtime.copy(keys);
  duplicate[35].keyCode = duplicate[34].keyCode;
  const conflict = runtime.validateKeyDraft(duplicate, allowed);
  assert.strictEqual(conflict.error, "key_conflict");
  assert.deepStrictEqual(conflict.indexes, [34, 35]);
  const esc = runtime.copy(keys);
  esc[0].keyCode = 27;
  assert.strictEqual(runtime.validateKeyDraft(esc, allowed.concat({code:27,name:"Esc"})).error, "reserved_key");
  const f1 = runtime.copy(keys);
  f1[0].keyCode = 112;
  assert.strictEqual(runtime.validateKeyDraft(f1, allowed.concat({code:112,name:"F1"})).error, "reserved_key");
  for (const enterCode of [13, 108]) {
    const enter = runtime.copy(keys);
    enter[0].keyCode = enterCode;
    assert.strictEqual(runtime.isReservedKey(enterCode), true);
    assert.strictEqual(runtime.validateKeyDraft(enter, allowed.concat({code:enterCode,name:"Enter"})).error, "reserved_key");
    assert.strictEqual(runtime.validateKeyCandidate(keys, 0, enterCode, allowed.concat({code:enterCode,name:"Enter"})).error, "reserved_key");
    // 旧存档未改动历史 Enter 绑定时允许 apply 透传（不锁死音量等其他设置），但新分配给其他动作仍拒绝
    assert.strictEqual(runtime.validateKeyDraft(enter, allowed, enter).valid, true);
    const reassigned = runtime.copy(enter);
    reassigned[1].keyCode = enterCode;
    assert.strictEqual(runtime.validateKeyDraft(reassigned, allowed, enter).error, "reserved_key");
  }
});

test("legacy conflicts can be repaired one candidate at a time", () => {
  const legacy = runtime.copy(keys);
  legacy[1].keyCode = legacy[0].keyCode;
  legacy[3].keyCode = legacy[2].keyCode;
  assert.deepStrictEqual(runtime.validateKeyDraft(legacy, allowed).indexes, [0, 1, 2, 3]);
  const extended = allowed.concat({code:90,name:"Z"});
  assert.strictEqual(runtime.validateKeyCandidate(legacy, 1, 90, extended).valid, true);
  legacy[1].keyCode = 90;
  assert.deepStrictEqual(runtime.validateKeyDraft(legacy, extended).indexes, [2, 3]);
});

test("snapshot adopts exact authority and leaves the retired performance field untouched", () => {
  const response = {
    success:true, v:1, keySchemaVersion:2, revision:4,
    keyMigrationNotice:"", migrationPending:false,
    settings:Object.assign({}, settings, {"性能等级上限":3}),
    keys, defaultKeys:keys.map(row => ({id:row.id,keyCode:row.keyCode})),
    allowedKeyCodes:allowed, hostPrefs:{introEnabled:false,sfxEnabled:true,ambientEnabled:false,tutorialsAutoOpen:true,
      uiFontScale:1.35,mapDisplayPreference:"auto",hitNumberMode:"balanced",hitNumberWorldRowLimit:24}, challengeMode:false,
    modeLabel:"困难", cheatHelp:[], forceControls:{}, previewActive:false
  };
  const model = runtime.normalizeSnapshot(response);
  assert(model);
  assert.strictEqual(model.settings["性能等级上限"], 3);
  assert.strictEqual(model.keys[12].keyCode, 54);
  assert.strictEqual(model.keyMigrationNotice, "");
  assert.strictEqual(model.hostPrefs.tutorialsAutoOpen, true);
  assert.strictEqual(model.hostPrefs.hudMotionMode, 'full');
  for (const mode of ['full', 'reduced', 'static']) {
    response.hostPrefs.hudMotionMode = mode;
    assert.strictEqual(runtime.normalizeSnapshot(response).hostPrefs.hudMotionMode, mode);
  }
  response.hostPrefs.hudMotionMode = 'invalid';
  assert.strictEqual(runtime.normalizeSnapshot(response).hostPrefs.hudMotionMode, 'full');
  assert.strictEqual(model.hostPrefs.disableHitTurnAvailable, false);
  assert.strictEqual(model.hostPrefs.disableHitTurn, false);
  response.hostPrefs.disableHitTurn = true;
  const withHitTurnOff = runtime.normalizeSnapshot(response);
  assert.strictEqual(withHitTurnOff.hostPrefs.disableHitTurnAvailable, true);
  assert.strictEqual(withHitTurnOff.hostPrefs.disableHitTurn, true);
  response.hostPrefs.disableHitTurn = false;
  const withHitTurnOn = runtime.normalizeSnapshot(response);
  assert.strictEqual(withHitTurnOn.hostPrefs.disableHitTurnAvailable, true);
  assert.strictEqual(withHitTurnOn.hostPrefs.disableHitTurn, false);
  delete response.hostPrefs.disableHitTurn;
  const draft = runtime.gameDraft(model);
  draft.settings.setGlobalVolume = 79;
  assert.strictEqual(runtime.hasGameChanges(model, draft), true);
  assert.strictEqual(runtime.applyPayload(model, draft).keySchemaVersion, 2);
  assert.strictEqual(runtime.applyPayload(model, draft).keys.length, 36);
  assert.strictEqual(runtime.applyPayload(model, draft).settings["性能等级上限"], 3);
  assert.strictEqual(model.hostPrefs.performance, null);
  assert.strictEqual(runtime.normalizeSnapshot(Object.assign({}, response,
    {keySchemaVersion:1})), null);
  const missingNotice = Object.assign({}, response);
  delete missingNotice.keyMigrationNotice;
  assert.strictEqual(runtime.normalizeSnapshot(missingNotice), null);
  assert.strictEqual(runtime.normalizeSnapshot(Object.assign({}, response,
    {keyMigrationNotice:"x".repeat(161)})), null);
  assert.strictEqual(runtime.normalizeSnapshot(Object.assign({}, response,
    {keyMigrationNotice:"保留绑定\n切换键已迁移"})), null);
});

test("growth preference is a saved draft while effective mode remains a read-only observation", () => {
  const snapshot = {revision:4, settings:runtime.copy(settings), keys:runtime.copy(keys),
    growthPolicy:{effective:"immediate", reason:"immediate"}};
  const draft = runtime.gameDraft(snapshot);
  draft.settings.levelUpPolicy = "transition";
  assert.strictEqual(snapshot.settings.levelUpPolicy, "immediate");
  assert.strictEqual(runtime.hasGameChanges(snapshot, draft), true);
  assert.strictEqual(runtime.countGameChanges(snapshot, draft), 1);
  const payload = runtime.applyPayload(snapshot, draft);
  assert.strictEqual(payload.settings.levelUpPolicy, "transition");
  assert.strictEqual(payload.growthPolicy, undefined);
  assert.strictEqual(payload.settings.growthPolicy, undefined);
  assert.strictEqual(payload.reason, undefined);
  for (const effective of ["immediate", "transition"]) {
    assert.deepStrictEqual(runtime.normalizeGrowthPolicy({effective}), {effective});
    assert.strictEqual(Object.hasOwn(runtime.normalizeGrowthPolicy({effective}), "reason"), false);
  }
  for (const [effective, reason] of [["transition","battle"], ["immediate","non_battle"], ["immediate","immediate"]]) {
    assert.deepStrictEqual(runtime.normalizeGrowthPolicy({effective, reason}), {effective, reason});
  }
  for (const badReason of ["challenge", "book_run", "", 1, null, true]) {
    assert.deepStrictEqual(runtime.normalizeGrowthPolicy({effective:"immediate", reason:badReason}), {effective:"immediate"});
  }
  for (const value of [undefined, null, {}, {effective:"deferred"}, {effective:1}, {effective:true}]) {
    assert.strictEqual(runtime.normalizeGrowthPolicy(value), null);
  }
  const v1Snap = runtime.normalizeSnapshot({
    success:true, v:1, keySchemaVersion:2, keyMigrationNotice:"", revision:4,
    settings:Object.assign({}, settings, {levelUpPolicy:"transition"}),
    keys, defaultKeys:keys, allowedKeyCodes:allowed,
    hostPrefs:{introEnabled:true,sfxEnabled:true,ambientEnabled:false},
    growthPolicy:{effective:"immediate", reason:"non_battle"}
  });
  assert.deepStrictEqual(v1Snap.growthPolicy, {effective:"immediate", reason:"non_battle"});
  const legacy = {revision:4, settings:runtime.copy(settings), keys:runtime.copy(keys)};
  delete legacy.settings.levelUpPolicy;
  const oldDraft = runtime.gameDraft(legacy);
  assert.strictEqual(Object.hasOwn(oldDraft.settings, "levelUpPolicy"), false);
  assert.strictEqual(Object.hasOwn(runtime.applyPayload(legacy, oldDraft).settings, "levelUpPolicy"), false);

  const src = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  const statusFn = require("node:vm").runInNewContext(
    src.slice(src.indexOf("function growthPolicyStatusText("), src.indexOf("function renderGrowthPolicySection("))
    + "\ngrowthPolicyStatusText");
  const nonBattleText = "本场景当前生效：即时升级（当前为非战斗场景，进入战斗关卡后按过图升级生效）";
  assert.strictEqual(statusFn({effective:"transition", reason:"battle"}, "transition"), "本场景当前生效：过图升级");
  assert.strictEqual(statusFn({effective:"transition"}, "transition"), "本场景当前生效：过图升级");
  assert.strictEqual(statusFn({effective:"immediate", reason:"non_battle"}, "transition"), nonBattleText);
  assert.strictEqual(statusFn({effective:"immediate"}, "transition"), nonBattleText);
  assert.strictEqual(statusFn({effective:"immediate"}, "immediate"), "本场景当前生效：即时升级");
  assert.strictEqual(statusFn({effective:"immediate", reason:"immediate"}, "immediate"), "本场景当前生效：即时升级");
  assert.strictEqual(statusFn({effective:"immediate", reason:"immediate"}, "transition"), "本场景当前生效：即时升级");
  assert.strictEqual(statusFn(null, "transition"), "生效策略由当前玩法决定");
  const renderBlock = src.slice(src.indexOf("function renderGrowthPolicySection("), src.indexOf("function renderHitNumberSandboxSection("));
  assert(renderBlock.includes("_snapshot.settings && _snapshot.settings.levelUpPolicy"));
  assert(!renderBlock.includes("挑战及书中肉鸽"));
});

test("performance state rejects malformed choices without manufacturing a saved default", () => {
  const current = {preset:"balanced",mode:"auto",maxRenderHeight:0};
  const previous = {preset:"quality",mode:"fixed",maxRenderHeight:540};
  const state = {v:1,current,previous};
  assert.deepStrictEqual(runtime.normalizePerformanceState(state), state);
  runtime.PERFORMANCE_HEIGHTS.forEach(height => {
    assert(runtime.normalizePerformanceConfig(Object.assign({}, current, {maxRenderHeight:height})));
  });
  [null, [], {}, Object.assign({}, current, {preset:"custom"}),
    Object.assign({}, current, {mode:"adaptive"}),
    Object.assign({}, current, {maxRenderHeight:"540"}),
    Object.assign({}, current, {maxRenderHeight:541}),
    Object.assign({}, current, {maxRenderHeight:NaN}),
    Object.assign({}, current, {extra:true})].forEach(value => {
    assert.strictEqual(runtime.normalizePerformanceConfig(value), null);
  });
  [null, {v:1,current}, {v:2,current,previous}, {v:1,current,previous:{}},
    {v:1,current,previous,extra:true}].forEach(value => {
    assert.strictEqual(runtime.normalizePerformanceState(value), null);
  });
  const copied = runtime.normalizePerformanceState(state);
  copied.current.preset = "performance";
  copied.previous.maxRenderHeight = 720;
  assert.strictEqual(current.preset, "balanced");
  assert.strictEqual(previous.maxRenderHeight, 540);
});

test("custom fixed quality starts at a preset and returns to the same three-key contract", () => {
  const prefs = {customPerformanceAvailable:true,casEnabled:false,motionFeedbackEnabled:true};
  for (const [preset,maxRenderHeight,quality,effectLevel,casStrength] of [
    ["performance",720,"LOW",1,0.27],["balanced",1080,"MEDIUM",0,0.25],["quality",1440,"HIGH",0,0.1]
  ]) {
    const current = {preset,mode:"auto",maxRenderHeight:0};
    const custom = runtime.selectPerformancePreset(current,"custom",prefs);
    assert.deepStrictEqual(custom,{preset:"custom",mode:"fixed",maxRenderHeight,
      custom:{quality,effectLevel,requestedSamples:0,casEnabled:false,casStrength,motionFeedbackEnabled:true}});
    assert.strictEqual(runtime.selectPerformancePreset(current,"custom",{}),null);
    assert.deepStrictEqual(runtime.recommendedPerformanceConfig(custom),{preset:"balanced",mode:"auto",maxRenderHeight});
    assert.deepStrictEqual(runtime.selectPerformancePreset(custom,preset,prefs),{preset,mode:"fixed",maxRenderHeight});
    const capped = runtime.selectPerformancePreset({...current,maxRenderHeight:540},"custom",prefs);
    assert.strictEqual(capped.maxRenderHeight,540);
    assert.deepStrictEqual(runtime.normalizePerformanceState({v:1,current,previous:custom}),{v:1,current,previous:custom});
  }
});

test("custom controls independently dirty the host draft and survive cross-mode code exchange", () => {
  const current = {preset:"custom",mode:"fixed",maxRenderHeight:1080,
    custom:{quality:"HIGH",effectLevel:1,requestedSamples:4,casEnabled:true,casStrength:0.27,motionFeedbackEnabled:false}};
  const state = {v:1,current,previous:null};
  assert.strictEqual(runtime.hasPerformanceChanges(state,runtime.copy(current)),false);
  assert.strictEqual(runtime.performanceCode(current),"CF7Q1 1080p HIGH FX1 AA4 CAS1@0.27 MB0");
  for (const [key,change] of Object.entries({quality:"LOW",effectLevel:2,requestedSamples:1,
      casEnabled:false,casStrength:0.98,motionFeedbackEnabled:true})) {
    const next = runtime.normalizePerformanceState(state).current;
    next.custom[key] = change;
    assert.strictEqual(runtime.hasPerformanceChanges(state,next),true);
    assert.deepStrictEqual(runtime.parsePerformanceCode(runtime.performanceCode(next)),next);
  }
  for (const maxRenderHeight of runtime.PERFORMANCE_HEIGHTS) for (const requestedSamples of [0,1,2,4]) {
    for (const casStrength of [0,0.25,1]) {
      const draft = {...current,maxRenderHeight,custom:{...current.custom,requestedSamples,casStrength}};
      assert.deepStrictEqual(runtime.parsePerformanceCode(runtime.performanceCode(draft)),draft);
    }
  }
  const game = {revision:9,settings:runtime.copy(settings),keys:runtime.copy(keys),hostPrefs:{performance:state}};
  const body = runtime.applyPayload(game,runtime.gameDraft(game));
  assert.strictEqual(body.performance,undefined);
  assert.strictEqual(body.custom,undefined);
  assert.deepStrictEqual(body.settings,settings);
});

test("invalid custom parameters and pasted codes never produce a partial draft", () => {
  const code = "CF7Q1 2160p HIGH FX2 AA1 CAS0@1 MB1";
  const valid = runtime.parsePerformanceCode(code);
  assert(valid);
  for (const bad of [{quality:"BEST"},{effectLevel:-1},{effectLevel:3},{effectLevel:"0"},
    {requestedSamples:8},{requestedSamples:3},{requestedSamples:"4"},{casEnabled:1},{casStrength:NaN},
    {casStrength:"1"},{casStrength:1.1},{casStrength:-0.1},{motionFeedbackEnabled:null},{other:1}]) {
    assert.strictEqual(runtime.normalizePerformanceConfig({...valid,custom:{...valid.custom,...bad}}),null);
  }
  for (const bad of [{mode:"auto"},{maxRenderHeight:180},{preset:"quality"},{custom:null},{other:1}]) {
    assert.strictEqual(runtime.normalizePerformanceConfig({...valid,...bad}),null);
  }
  for (const bad of [null,"",code.replace("Q1","Q2"),code.replace("2160","541"),code.replace("HIGH","BEST"),
    code.replace("AA1","AA8"),code.replace("@1","@2"),code.replace("FX2","FX3"),code+" extra",code+" ".repeat(96)]) {
    assert.strictEqual(runtime.parsePerformanceCode(bad),null);
  }
});

test("performance recommendations retain the selected preset and manual cap without touching game drafts", () => {
  const state = {v:1,current:{preset:"balanced",mode:"auto",maxRenderHeight:540},previous:null};
  const draft = runtime.copy(state.current);
  assert.strictEqual(runtime.hasPerformanceChanges(state, draft), false);
  draft.preset = "quality";
  draft.mode = "fixed";
  const restored = runtime.recommendedPerformanceConfig(draft);
  assert.deepStrictEqual(restored, {preset:"quality",mode:"auto",maxRenderHeight:540});
  assert.strictEqual(draft.mode, "fixed");
  assert.strictEqual(runtime.hasPerformanceChanges(state, restored), true);
  const game = {revision:8,settings:runtime.copy(settings),keys:runtime.copy(keys)};
  const gameDraft = runtime.gameDraft(game);
  const payload = runtime.applyPayload(game, gameDraft);
  assert.strictEqual(payload.performance, undefined);
  assert.deepStrictEqual(payload.settings, settings);
  assert.strictEqual(runtime.hasGameChanges(game, gameDraft), false);
});

test("graphics snapshots preserve unknown devices, zeros and independent game and performance drafts", () => {
  const performance = {v:1,current:{preset:'balanced',mode:'auto',maxRenderHeight:0},previous:null};
  const snapshot = prefs => runtime.normalizeSnapshot({
    success:true, v:1, keySchemaVersion:2, keyMigrationNotice:"", revision:4,
    settings, keys, defaultKeys:keys, allowedKeyCodes:allowed, hostPrefs:{performance,...prefs}
  });
  const prefs = {gpuPreference:'off',displayMonitor:false};
  for (const legacy of [{}, prefs, {graphics:{}}, {...prefs,graphics:[]}, {...prefs,graphics:{},displayMonitor:1}]) {
    assert.strictEqual(snapshot(legacy).hostPrefs.graphics, null);
  }
  const graphics = {mode:'auto',safe:false,status:'已申请高性能',source:'主片',player:null,adapter:'GPU A',
    freshHz:0,logicHz:29.8,gaps100:0};
  for (const gpuPreference of ['off','auto','on','eco']) {
    const model = snapshot({...prefs,graphics,gpuPreference});
    const draft = runtime.gameDraft(model);
    assert.strictEqual(model.hostPrefs.gpuPreference, gpuPreference);
    assert.deepStrictEqual(model.hostPrefs.graphics, graphics);
    assert.strictEqual(runtime.hasGameChanges(model,draft), false);
    assert.deepStrictEqual(runtime.applyPayload(model,draft).settings, settings);
    assert.deepStrictEqual(model.hostPrefs.performance, performance);
  }
  const malformed = snapshot({...prefs,graphics:{mode:'invalid',player:42,adapter:' ',freshHz:'60',gaps100:-1}});
  for (const key of ['mode','player','adapter','freshHz','logicHz','gaps100']) {
    assert.strictEqual(malformed.hostPrefs.graphics[key], null);
  }
});

test("graphics controls save only their own host preference and never infer the actual player GPU", () => {
  const src = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  const part = (first,next) => src.slice(src.indexOf('function '+first+'('),src.indexOf('function '+next+'('));
  const hostPrefs = {gpuPreference:'off',displayMonitor:false,graphics:{
    mode:'auto',status:'已申请高性能',player:null,adapter:'GPU A',freshHz:null,logicHz:null,gaps100:null}};
  const controls = {}, texts = [], writes = [], toasts = [];
  let currentValue, reconcile = 0;
  const env = {
    _snapshot:{hostPrefs}, _previewTimer:null, _busy:false, _requiresReconcile:false, _content:null,
    SettingsRuntime:runtime, refreshFooter(){}, setStatus(){}, cue(){}, notifyToast(text){toasts.push(text);},
    reconcileUnknownWrite(message,keep){assert(keep);reconcile++;},
    _mux:{request(cmd,payload,opts,callback){
      writes.push([cmd,payload.key,payload.value]);
      callback({success:true,key:payload.key,currentValue});
      return 'id';
    }},
    document:{createElement(){return {
      appendChild(){}, set textContent(text){texts.push(text);},
      setAttribute(key,value){if(key==='data-host-key')controls[value]=this;},
      addEventListener(name,fn){this[name]=fn;}
    };}}
  };
  const render = require("node:vm").runInNewContext([
    part('node','button'),part('field','checkbox'),part('graphicsPreferences','formatClockMinutes'),
    part('hostBoolean','volumeField'),'graphicsPreferences'
  ].join('\n'),env);
  render(hostPrefs);
  assert(texts.includes('主片显卡 · 未知') && texts.includes('合成器显卡 · GPU A'));
  assert(!texts.some(t => t.includes('读取设置时')));
  currentValue = controls.gpuPreference.value = 'eco';
  controls.gpuPreference.change();
  assert.strictEqual(hostPrefs.gpuPreference,'eco');
  assert.strictEqual(hostPrefs.graphics.mode,'auto');
  assert.strictEqual(controls.displayMonitor.checked,false);
  currentValue = controls.displayMonitor.checked = true;
  controls.displayMonitor.change();
  assert.strictEqual(hostPrefs.displayMonitor,true);
  assert.deepStrictEqual(writes,[['host_set','gpuPreference','eco'],['host_set','displayMonitor',true]]);
  currentValue = 'bad';
  controls.gpuPreference.value = 'on';
  controls.gpuPreference.change();
  assert.strictEqual(reconcile,1);
  assert.strictEqual(hostPrefs.gpuPreference,'eco');
  Object.assign(hostPrefs.graphics,{freshHz:0,gaps100:0});
  render(hostPrefs);
  assert(texts.some(t => t.includes('新画面 0.0/s') && t.includes('逻辑 未知') && t.includes('累计 0 次')));
  Object.assign(hostPrefs.graphics,{safe:true,status:null,freshHz:null,gaps100:null});
  render(hostPrefs);
  assert(texts.some(t => t.includes('本次暂停显卡偏好')));
  currentValue = controls.displayMonitor.checked = false;
  controls.displayMonitor.change();
  assert(toasts.pop().includes('下次正常启动'));
});

test("placeholder key labels fall back to stable logical ids", () => {
  const dirtyKeys = runtime.copy(keys);
  dirtyKeys[0].label = "undefined";
  dirtyKeys[1].label = " null ";
  const model = runtime.normalizeSnapshot({
    success:true, v:1, keySchemaVersion:2, keyMigrationNotice:"",
    migrationPending:false, revision:4, settings, keys:dirtyKeys,
    defaultKeys:keys.map(row => ({id:row.id,keyCode:row.keyCode})),
    allowedKeyCodes:allowed, hostPrefs:{introEnabled:false,sfxEnabled:true,ambientEnabled:false,
      uiFontScale:1.35,mapDisplayPreference:"auto",hitNumberMode:"balanced",hitNumberWorldRowLimit:24}, challengeMode:false,
    modeLabel:"困难", cheatHelp:[], forceControls:{}, previewActive:false
  });
  assert(model);
  assert.strictEqual(model.keys[0].label, model.keys[0].id);
  assert.strictEqual(model.keys[1].label, model.keys[1].id);
});

test("entry Flash preview accepts only the bounded transient contract", () => {
  const valid = {v:1,source:"entry_flash_snapshot",width:1280,height:720,
    dataUrl:"data:image/jpeg;base64,QUJDRA=="};
  assert.deepStrictEqual(runtime.normalizeFlashPreview(valid), valid);
  assert.deepStrictEqual(runtime.normalizeFlashPreview(Object.assign({}, valid, {width:1024,height:576})),
    Object.assign({}, valid, {width:1024,height:576}));
  assert.strictEqual(runtime.normalizeFlashPreview(Object.assign({}, valid, {width:4097})), null);
  assert.strictEqual(runtime.normalizeFlashPreview(Object.assign({}, valid, {height:600})), null);
  assert.strictEqual(runtime.normalizeFlashPreview(Object.assign({}, valid, {source:"live_capture"})), null);
  assert.strictEqual(runtime.normalizeFlashPreview(Object.assign({}, valid, {dataUrl:"https://example.invalid/a.jpg"})), null);
});

test("snapshot keeps a structurally valid duplicate legacy table open for repair", () => {
  const legacyKeys = runtime.copy(keys);
  legacyKeys[35].keyCode = legacyKeys[34].keyCode;
  const model = runtime.normalizeSnapshot({
    success:true, v:1, keySchemaVersion:2,
    keyMigrationNotice:"已保留原有数字 6 绑定；药剂组切换已分配为 T。",
    migrationPending:true, revision:5, settings, keys:legacyKeys,
    defaultKeys:keys.map(row => ({id:row.id,keyCode:row.keyCode})),
    allowedKeyCodes:allowed, hostPrefs:{introEnabled:false,sfxEnabled:true,ambientEnabled:false,
      uiFontScale:1.35,mapDisplayPreference:"auto",hitNumberMode:"balanced",hitNumberWorldRowLimit:24}, challengeMode:false,
    modeLabel:"困难", cheatHelp:[], forceControls:{}, previewActive:false
  });
  assert(model);
  assert.strictEqual(model.keys[12].keyCode, 54);
  assert(model.keyMigrationNotice.includes("分配为 T"));
  assert.strictEqual(runtime.validateKeyDraft(model.keys, model.allowedKeyCodes).error, "key_conflict");
});

test("request mux binds exact instance and correlates one response", () => {
  const sent = [];
  const callbacks = [];
  const timers = [];
  const mux = new runtime.RequestMux({
    send(message) { sent.push(message); return true; },
    setTimer(fn) { timers.push(fn); return timers.length; },
    clearTimer() {}
  });
  assert.strictEqual(mux.openSession("settings.instance.harness"), true);
  const id = mux.request("snapshot", {v:1}, {}, response => callbacks.push(response));
  assert(id);
  assert.strictEqual(sent[0].domain, "settings");
  assert.strictEqual(sent[0].panelInstanceId, "settings.instance.harness");
  assert.strictEqual(sent[0].payload.v, 1);
  assert.strictEqual(mux.handleResponse({type:"panel_resp", domain:"settings", cmd:"snapshot",
    callId:id, panelInstanceId:"settings.instance.old", success:true}), false);
  assert.strictEqual(mux.handleResponse({type:"panel_resp", domain:"settings", cmd:"snapshot",
    callId:id, panelInstanceId:"settings.instance.harness", success:true}), true);
  assert.strictEqual(callbacks.length, 1);
  mux.destroy();
});

test("damage ledger names single deflections and never attaches effects to a miss", () => {
  const src = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  const start = src.indexOf("function ledgerSegmentText(");
  const end = src.indexOf("function ledgerPackedColor(", start);
  assert(start > 0 && end > start);
  const format = require("node:vm").runInNewContext(src.slice(start, end) + "\nledgerSegmentText");
  const s = { damage: 695, shieldAbsorb: 12, lifeSteal: 7 };
  assert.equal(format(s, (10 << 18) | 64, 1), "695 · 暴 · 卸力(比例)");
  assert.equal(format(s, (9 << 18) | 64, 1), "695 · 暴 · 卸力(比例)");
  assert.equal(format(s, (8 << 18), 1), "695 · 硬挡(定额)");
  assert.equal(format(s, (7 << 18), 1), "695 · 硬挡(定额)");
  assert.equal(format(s, (2 << 18), 1), "695");
  assert.equal(format(s, (10 << 18) | 64, 2), "695 · 暴");
  assert.equal(format(s, (10 << 18) | 1023, 1), "MISS");
  assert.equal(format({damage:0, shieldAbsorb:25}, 320, 1), "0 · 暴 · 盾:25");
  assert(src.includes("ledgerSegmentText(segment, packed, burst.expectedHitCount)"));
});

test("request mux dispatches the read-only hit-number ledger command", () => {
  const sent = [];
  const callbacks = [];
  const mux = new runtime.RequestMux({
    send(message) { sent.push(message); return true; },
    setTimer() { return 1; },
    clearTimer() {}
  });
  assert.strictEqual(mux.openSession("settings.instance.ledger"), true);
  const id = mux.request("hit_number_ledger", {v:1,offset:0,limit:24},
    {kind:"hit-number-ledger",latestWins:true}, response => callbacks.push(response));
  assert(id);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].cmd, "hit_number_ledger");
  assert.deepStrictEqual(sent[0].payload, {v:1,offset:0,limit:24});
  assert.strictEqual(mux.handleResponse({type:"panel_resp", domain:"settings",
    cmd:"hit_number_ledger", callId:id, panelInstanceId:"settings.instance.ledger",
    success:true, ledger:{bursts:[]}}), true);
  assert.strictEqual(callbacks.length, 1);
  assert.deepStrictEqual(callbacks[0].ledger.bursts, []);
  mux.destroy();
});

test("request mux separates durable write timeouts from reads and the audio restore lease", () => {
  const timers = [];
  const callbacks = [];
  let sendResult = true;
  const mux = new runtime.RequestMux({
    send() { return sendResult; },
    setTimer(fn) { timers.push(fn); return timers.length; },
    clearTimer() {}
  });
  assert.strictEqual(mux.openSession("settings.instance.timeout"), true);
  ["apply", "save", "cheat", "return_base", "try_revive", "host_set"].forEach(cmd => {
    const timerIndex = timers.length;
    assert(mux.request(cmd, {v:1}, {kind:"timeout." + cmd}, response => callbacks.push(response)));
    timers[timerIndex]();
    const response = callbacks[callbacks.length - 1];
    assert.strictEqual(response.error, "client_timeout");
    assert.strictEqual(response.requiresReconcile, true, cmd);
  });
  ["snapshot", "preview", "cancel", "reconcile", "hit_number_ledger"].forEach(cmd => {
    const timerIndex = timers.length;
    assert(mux.request(cmd, {v:1}, {kind:"timeout." + cmd}, response => callbacks.push(response)));
    timers[timerIndex]();
    const response = callbacks[callbacks.length - 1];
    assert.strictEqual(response.error, cmd === "snapshot" ? "read_timeout" : "client_timeout");
    assert.strictEqual(response.requiresReconcile, undefined, cmd);
  });
  sendResult = false;
  assert(mux.request("apply", {v:1}, {kind:"not-sent"}, response => callbacks.push(response)));
  const notSent = callbacks[callbacks.length - 1];
  assert.strictEqual(notSent.error, "not_sent");
  assert.strictEqual(notSent.requiresReconcile, undefined);
  assert.strictEqual(mux.debugState().pendingCount, 0);
  mux.destroy();
});

test("central Web preferences reuse shipped storage keys and reject unknown values", () => {
  const state = Object.create(null);
  const storage = {
    getItem(key) { return Object.prototype.hasOwnProperty.call(state, key) ? state[key] : null; },
    setItem(key, value) { state[key] = String(value); },
    removeItem(key) { delete state[key]; }
  };
  const rows = preferences.list(storage);
  assert(!rows.some(row => row.key === "cf7.skills.loadoutConfirmationMode"));
  storage.setItem("cf7.skills.loadoutConfirmationMode", "safe");
  assert.strictEqual(preferences.read("cf7.skills.loadoutConfirmationMode", storage), null);
  assert(!rows.some(row => row.key === "cf7.equipmentTuning.modConfirmationMode"));
  storage.setItem("cf7.equipmentTuning.modConfirmationMode", "safe");
  assert.strictEqual(preferences.read("cf7.equipmentTuning.modConfirmationMode", storage), null);
  assert.strictEqual(storage.getItem("cf7.equipmentTuning.modConfirmationMode"), "safe");
  assert(rows.some(row => row.key === "cf7.dialogueMode"));
  assert(rows.some(row => row.key === "cf7-jukebox-theme"));
  assert(rows.some(row => row.key === "cf7.itemgrid.mode.arena"));
  assert(rows.some(row => row.key === "cf7.gobang.audio.muted"));
  assert.strictEqual(preferences.read("cf7.itemgrid.mode.workbench", storage), "compact");
  assert.strictEqual(preferences.read("cf7.itemgrid.mode.crafting-recipes", storage), "full");
  assert.strictEqual(preferences.read("cf7.gobang.audio.muted", storage), "0");
  assert.strictEqual(preferences.write("cf7.itemgrid.mode.workbench", "compact", storage), true);
  assert.strictEqual(preferences.read("cf7.itemgrid.mode.workbench", storage), "compact");
  assert.strictEqual(preferences.write("cf7.itemgrid.mode.workbench", "tiny", storage), false);
});

test("panel keeps cheat bridge internal and exposes only agreed rescue controls", () => {
  const panel = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  assert(panel.includes("function onOpen(el, initData)"));
  assert(panel.includes("onRebind: onRebind"));
  assert(!panel.includes("/console"));
  assert(panel.includes("try_revive"));
  assert(panel.includes("return_base"));
  assert(!panel.includes("safe_exit"));
  assert(!panel.includes("一键回血"));
  assert(!panel.includes("一键无敌"));
  assert(panel.includes("settings-terminal-shell settings-panel"));
  assert(!panel.includes("workbench-shell settings-panel"));
  assert(panel.includes("settings-camera-preview"));
  assert(panel.includes("settings-camera-modal"));
  assert(panel.includes("_init.initialView === 'camera_preview'"));
  assert(panel.includes("openCameraSimulator(cameraTrigger)"));
  assert(panel.includes("打开镜头预览"));
  assert(panel.includes("作弊码帮助"));
  assert(panel.includes("settings-copy-command"));
  assert(panel.includes("sendTool('return_base', {v: 1}, true)"));
  assert(!panel.includes("confirmThen('return_base'"));
  assert(!panel.includes("Panels.close()"));
  assert(panel.includes("正在等待游戏确认关闭"));
  assert(panel.includes("function reconcileUnknownWrite(message, preserveDrafts)"));
  assert(panel.includes("_requiresReconcile = true"));
  assert(panel.includes("上次保存结果待确认"));
  assert(panel.includes("游戏设置读取失败，修改仍保持锁定"));
  assert(panel.includes("刚读到的设置可能早于上次保存结果，修改仍保持锁定；请重新读取。"));
  assert(panel.includes("_mux.closeSession()"));
  assert(!panel.includes("_generation"));
  assert(panel.includes("设置可能还没保存完成，正在重新读取游戏设置；不会自动重试。"));
  assert(panel.includes("关闭前试听恢复结果还不确定，正在重新读取游戏设置；面板保持打开。"));
  assert(panel.includes("还不确定本机偏好是否保存完成，正在重新读取设置；不会自动重试。"));
  assert(panel.includes("Toast.add(message, severity || 'info', opts)"));
  assert(panel.includes("api.diagnosticsMode()") && panel.includes("api.setDiagnosticsMode(checked)"));
  const tokens = fs.readFileSync(path.join(root, "launcher/web/css/workbench/tokens.css"), "utf8");
  const welcome = fs.readFileSync(path.join(root, "launcher/web/css/welcome.css"), "utf8");
  const settingsCss = fs.readFileSync(path.join(root, "launcher/web/css/settings-panel.css"), "utf8");
  assert(tokens.includes("--launcher-rust:") && tokens.includes("--launcher-bone:"));
  assert(welcome.includes("--rust: var(--launcher-rust)"));
  assert(/--settings-rust\s*:\s*var\(--launcher-rust\)/.test(settingsCss));
  assert(settingsCss.includes(".settings-key-board"));
  assert(settingsCss.includes(".settings-camera-simulator-body"));
  assert(settingsCss.includes(".settings-camera-simulator-viewport img"));
  assert(/object-fit\s*:\s*cover/.test(settingsCss));
});

test("four player-centric tabs share the launcher header, use PanelTooltip, and drop native confirm", () => {
  const panel = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "launcher/web/css/settings-panel.css"), "utf8");
  const build = panel.slice(panel.indexOf("function buildDOM()"), panel.indexOf("function requestSnapshot("));
  assert(panel.includes("['common', '常用']") && panel.includes("['visual', '画面与战斗']")
    && panel.includes("['keys', '键位']") && panel.includes("['prefs', '界面与音频']"));
  assert(!panel.includes("window.confirm("));
  assert(panel.includes("function openCloseConfirm("));
  assert(panel.includes("function hideTooltips()"));
  assert(!build.includes("'tools'"));
  assert(/header\.appendChild\(tabs\)[\s\S]*header\.appendChild\(_status\)/.test(build));
  assert(!build.includes("_root.appendChild(tabs)"));
  assert(/grid-template-rows\s*:\s*58px\s+minmax\(0\s*,\s*1fr\)\s+62px/.test(css));
  assert(panel.includes("PanelTooltip.createScope('settings', {profile: 'simple-tooltip'})"));
  assert(panel.includes("_tooltipScope.bindAsync"));
  assert(panel.includes("target.removeAttribute('title')"));
  assert(css.includes(".settings-simple-tooltip"));
});

test("visual and prefs pages expose five damage modes, live sandbox, and keyless reconciliation log", () => {
  const panel = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  const common = panel.slice(panel.indexOf("function renderCommon()"), panel.indexOf("function renderVisual()"));
  const visual = panel.slice(panel.indexOf("function renderVisual()"), panel.indexOf("function renderKeys()"));
  const prefs = panel.slice(panel.indexOf("function renderPrefs()"), panel.indexOf("function performanceLabel("));
  assert(common.includes("settings-rescue-strip"));
  assert(common.includes("settings-audio-grid"));
  assert(common.includes("settings-quick-perf"));
  assert(common.includes("settings-quick-hit"));
  assert(common.includes("settings-camera-inline-viewport"));
  assert(!common.includes("点歌器设置"));
  assert(!common.includes("mapDisplayPreference"));
  assert(!common.includes("reducedPresentation"));
  assert(!common.includes("tutorialsAutoOpen"));
  assert(prefs.includes("点歌器设置"));
  assert(prefs.includes("cf7-jukebox-theme"));
  assert(prefs.includes("diagnosticsModeSwitch()"));
  assert(prefs.includes("applyBatchDensity"));
  assert(visual.includes("打击伤害数字 · 实时弹幕预览"));
  assert(visual.includes("Andy Law 对话立绘风格"));
  assert(visual.includes("hitNumberMode"));
  assert(visual.includes("hitNumberWorldRowLimit"));
  ['off','balanced','total','classic','detail'].forEach(mode =>
    assert(panel.includes("value: '" + mode + "'"), "missing damage mode " + mode));
  assert(visual.includes("打开伤害记录日志"));
  assert(visual.includes("不占用任何战斗键"));
  assert(!visual.includes("Alt"));
  assert(panel.includes("_mux.request('hit_number_ledger'"));
  assert(panel.includes("oldestBurstMayBePartial") || panel.includes("droppedSegments"));
  assert(panel.includes("settings-damage-ledger-modal"));
  assert(panel.includes("limitInput.value.trim() === ''"));
  assert(panel.includes("value < 0 || value > 1000"));
  assert(!common.includes("是否打击数字特效"));
  const foundation = fs.readFileSync(path.join(root, "launcher/web/css/panels/foundation-rest.css"), "utf8");
  assert(foundation.includes('#panel-container[data-panel="settings"] #panel-content'));
});

test("hitNumberPreview capability normalization validates origin, dimensions, and presets", () => {
  const valid = {
    v: 1,
    origin: "https://cf7-hitpreview.local",
    width: 512,
    height: 288,
    presets: [
      {id: "barrage", label: "高密弹幕", description: "测试描述", durationMs: 4000, representativeTimeMs: 1850}
    ]
  };
  assert.deepStrictEqual(runtime.normalizeHitNumberPreview(valid), valid);
  assert.strictEqual(runtime.normalizeHitNumberPreview(Object.assign({}, valid, {origin: "http://evil.local"})), null);
  assert.strictEqual(runtime.normalizeHitNumberPreview(Object.assign({}, valid, {width: 900})), null);
  assert.strictEqual(runtime.normalizeHitNumberPreview(Object.assign({}, valid, {presets: []})), null);
});

test("frequent cheat entry is available on the home cockpit without taking modifier shortcuts", () => {
  const panel = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  const common = panel.slice(panel.indexOf("function renderCommon()"), panel.indexOf("function renderVisual()"));
  const form = panel.slice(panel.indexOf("function cheatCommandForm"), panel.indexOf("function cameraPreviewStage"));
  assert(common.includes("cheatCommandForm()"));
  assert(common.includes("作弊码"));
  assert(form.includes("settings-home-cheat"));
  assert(form.includes("再次点击确认执行命令"));
  assert(form.includes("作弊码帮助"));
  assert(!common.includes("一键回血") && !common.includes("一键无敌") && !common.includes("一键升级"));
});

test("camera simulator applies AS2 HorizontalScroller parity framing in fixed and dynamic modes", () => {
  const panel = fs.readFileSync(path.join(root, "launcher/web/modules/settings-panel.js"), "utf8");
  const update = panel.slice(panel.indexOf("function updateCameraPreview()"), panel.indexOf("function openCameraSimulator("));
  const simulator = panel.slice(panel.indexOf("function openCameraSimulator("), panel.indexOf("function closeCameraSimulator("));
  assert(update.includes("SettingsRuntime.computeCameraPreviewTransform"));
  assert(!update.includes("cameraZoomToggle === true\n            ? Number"));
  assert(update.includes("固定基础倍率"));
  assert(simulator.includes("动态镜头调节"));
  assert(simulator.includes("关闭时仍使用固定基础倍率"));

  // Exact dorm-room parity against HorizontalScroller.as (bg 1024x512, stage 1024x576, viewH 512, hero 511,326 facing right).
  const dormCam = {
    available: true, stageWidth: 1024, stageHeight: 576, viewWidth: 1024, viewHeight: 512,
    bgWidth: 1024, bgHeight: 512, entryX: 0, entryY: 0, entryScale: 1,
    targetX: 511, targetY: 326, facingRight: true, biasX: 0, biasY: 0, minZoom: 0, viewport: null
  };
  const at1 = runtime.computeCameraPreviewTransform({camera: dormCam, basicZoomScale: 1, cameraZoomToggle: false});
  assert.strictEqual(at1.mode, "as2_exact");
  assert.strictEqual(at1.relativeScale, 1);
  assert.strictEqual(at1.targetWorldX, 0);
  assert.strictEqual(at1.targetWorldY, 0);
  assert.strictEqual(at1.translateXPct, 0);
  assert.strictEqual(at1.translateYPct, 0);

  // 3.0x in dorm room: tx = 512 - 100/1.5 = 445.333, rawX = 445.333 - 511*3 = -1087.667 -> -1088; ty = 412, rawY = 412 - 326*3 = -566.
  const at3 = runtime.computeCameraPreviewTransform({camera: dormCam, basicZoomScale: 3, cameraZoomToggle: false});
  assert.strictEqual(at3.targetWorldX, -1088);
  assert.strictEqual(at3.targetWorldY, -566);
  assert.strictEqual(at3.relativeScale, 3);
  assert(Math.abs(at3.translateXPct - (-1088 / 1024 * 100)) < 1e-6);
  assert(Math.abs(at3.translateYPct - (-566 / 576 * 100)) < 1e-6);

  // Zoom-out (< 1.0x) in dorm room pins to top-left (0, 0) instead of centering.
  const atHalf = runtime.computeCameraPreviewTransform({camera: dormCam, basicZoomScale: 0.5, cameraZoomToggle: false});
  assert.strictEqual(atHalf.pinnedX, true);
  assert.strictEqual(atHalf.pinnedY, true);
  assert.strictEqual(atHalf.targetWorldX, 0);
  assert.strictEqual(atHalf.targetWorldY, 0);
  assert.strictEqual(atHalf.translateXPct, 0);
  assert.strictEqual(atHalf.translateYPct, 0);

  // Facing left reverses directionOffset (+66.67 instead of -66.67 at 3.0x).
  const leftCam = Object.assign({}, dormCam, {facingRight: false});
  const at3Left = runtime.computeCameraPreviewTransform({camera: leftCam, basicZoomScale: 3, cameraZoomToggle: false});
  assert.strictEqual(at3Left.targetWorldX, -954);

  // Wide map boundary clamping + non-unit entryScale (entered while dynamic zoom was 1.6x).
  const wideCam = {
    available: true, stageWidth: 1024, stageHeight: 576, viewWidth: 1024, viewHeight: 512,
    bgWidth: 1812, bgHeight: 547, entryX: -1875, entryY: -363, entryScale: 1.6,
    targetX: 1650, targetY: 460, facingRight: true, biasX: 0, biasY: 0, minZoom: 0, viewport: null
  };
  const backTo1 = runtime.computeCameraPreviewTransform({camera: wideCam, basicZoomScale: 1, cameraZoomToggle: false});
  assert.strictEqual(backTo1.relativeScale, 1 / 1.6);
  assert.strictEqual(backTo1.targetWorldX, 1024 - 1812); // clamped to right map boundary -788
  assert.strictEqual(backTo1.targetWorldY, 512 - 547);   // clamped to bottom map boundary -35
  assert.strictEqual(backTo1.clampedX, true);
  assert.strictEqual(backTo1.clampedY, true);

  // Dynamic zoom multiplier and minZoom apply only when cameraZoomToggle is enabled.
  const dynCam = Object.assign({}, dormCam, {minZoom: 1.8});
  const fixedWithMin = runtime.computeCameraPreviewTransform({
    camera: dynCam, basicZoomScale: 1.2, cameraZoomToggle: false, dynamicMultiplier: 2
  });
  assert.strictEqual(fixedWithMin.effectiveScale, 1.2);
  const dynWithMin = runtime.computeCameraPreviewTransform({
    camera: dynCam, basicZoomScale: 1.2, cameraZoomToggle: true, dynamicMultiplier: 1
  });
  assert.strictEqual(dynWithMin.effectiveScale, 1.8);
  const dynDouble = runtime.computeCameraPreviewTransform({
    camera: dynCam, basicZoomScale: 1.2, cameraZoomToggle: true, dynamicMultiplier: 2
  });
  assert(Math.abs(dynDouble.effectiveScale - 2.4) < 1e-9);

  // Authored focus viewport overrides target screen anchor and bounds scaling.
  const authoredCam = Object.assign({}, dormCam, {
    bgWidth: 2400, bgHeight: 800, targetX: 500, targetY: 450,
    viewport: {x: 0.25, y: 0.8, minX: -550, minY: -100, maxX: 0, maxY: 0}
  });
  const at2Authored = runtime.computeCameraPreviewTransform({camera: authoredCam, basicZoomScale: 2, cameraZoomToggle: false});
  assert.strictEqual(at2Authored.targetWorldX, -744); // 256 - 1000 = -744, inside [-1100, 0]
  assert.strictEqual(at2Authored.targetWorldY, -200); // 409.6 - 900 = -490.4, clamped to minY = -200

  // Fallback when camera telemetry is absent or detached.
  const fallback = runtime.computeCameraPreviewTransform({
    camera: {available: false, stageWidth: 1024, stageHeight: 576},
    basicZoomScale: 2, cameraZoomToggle: false, fallbackEntryScale: 1
  });
  assert.strictEqual(fallback.mode, "fallback");
  assert.strictEqual(fallback.relativeScale, 2);
  assert.strictEqual(fallback.translateXPct, -50);
  assert.strictEqual(fallback.translateYPct, -50);
});

test("maintained cheat help covers every implemented command and challenge disclosure boundary", () => {
  const source = fs.readFileSync(path.join(root, "scripts/引擎/引擎_aka_作弊码.as"), "utf8");
  const markdown = fs.readFileSync(path.join(root, "launcher/web/help/cheat-codes.md"), "utf8");
  const commands = Array.from(source.matchAll(/cheatFunction\.([A-Za-z0-9_]+)\s*=/g), match => match[1])
    .filter((value, index, all) => all.indexOf(value) === index);
  commands.forEach(command => assert(markdown.includes("`" + command + "`"), "missing command " + command));
  const prefixes = Array.from(source.matchAll(/indexOf\("(#[^"]+)"\)>-1/g), match => match[1])
    .filter((value, index, all) => all.indexOf(value) === index)
    .concat("..");
  prefixes.forEach(prefix => assert(markdown.includes(prefix), "missing prefix " + prefix));
  markdown.split(/\r?\n/).filter(line => /^- `/.test(line)).forEach(line => {
    assert.strictEqual((line.match(/`/g) || []).length, 2, "one copyable command per help row: " + line);
  });
  assert(markdown.includes("`#level:15`"));
  assert(!markdown.includes("/console"));
  const challenge = runtime.selectCheatHelpMarkdown(markdown, true);
  assert(challenge.includes("hardmode") && challenge.includes("easymode") && challenge.includes("challengemode"));
  assert(!challenge.includes("#level:15") && !challenge.includes("status") && !challenge.includes("heal"));
  assert.strictEqual(runtime.selectCheatHelpMarkdown(markdown, false), markdown);
});

test("aggregated preferences are re-read by long-lived panels on reopen", () => {
  const tasks = fs.readFileSync(path.join(root, "launcher/web/modules/tasks/task-panel.js"), "utf8");
  const jukebox = fs.readFileSync(path.join(root, "launcher/web/modules/jukebox/jukebox-panel.js"), "utf8");
  const arena = fs.readFileSync(path.join(root, "launcher/web/modules/arena/arena-shell.js"), "utf8");
  const gobang = fs.readFileSync(path.join(root, "launcher/web/modules/minigames/gobang/gobang-panel.js"), "utf8");
  assert(/function onOpen\(el, initData\)[\s\S]*?localStorage\.getItem\('cf7\.dialogueMode'\)/.test(tasks));
  assert(/function onOpen\([^)]*\)[\s\S]*?applyTheme\(loadTheme\(\)\)/.test(jukebox));
  assert(/function onOpen\(el, initData\)[\s\S]*?ItemGrid\.getLayoutMode\('arena'/.test(arena));
  assert(/function onOpen\(el, initData\)[\s\S]*?reloadPreference\(\)/.test(gobang));
});

function authorityResponse(overrides) {
  return Object.assign({v:2,operation:'apply',contextId:'ctx.fixture',saveOwnerId:'owner.fixture',authorityEpoch:'vm.fixture.1',
    success:false,requiresReconcile:false,writeAdmission:'allowed',warnings:[],snapshot:null,
    state:{revision:8,stateToken:'op.1',persistenceState:'unconfirmed',durable:false,confirmation:'none',needsSaveRetry:true,migrationPending:false},
    outcome:{operationToken:'op.1',sourceAuthorityEpoch:'vm.fixture.1',originMutationRequestDigest:'a'.repeat(64),targetStateToken:'op.1',saveAttemptId:'save.1',
      applyState:'applied',applied:true,attemptState:'returned_unconfirmed',durable:false,confirmation:'none',error:'save_failed',resolution:'applied'}},overrides);
}
test('applied unconfirmed survives reopen and only save retry is admitted',()=> {
  const state=runtime.reduceAuthority(null,authorityResponse());
  const view=runtime.persistenceView(state);assert.equal(view.canApply,false);assert.equal(view.canSave,true);
  assert(view.text.includes('只重试保存'));
  const draft={volume:72};runtime.reduceAuthority(state,authorityResponse({operation:'save'}));assert.equal(draft.volume,72);
});
test('ordinary snapshot cannot clear unknown while exact reconcile can',()=> {
  const blocked=authorityResponse({requiresReconcile:true,writeAdmission:'blocked_by_operation'});blocked.state.needsSaveRetry=false;
  const unknown=runtime.reduceAuthority(null,blocked);
  const snapshot=runtime.reduceAuthority(unknown,authorityResponse({operation:'snapshot'}));
  assert.equal(snapshot.requiresReconcile,true);assert.equal(runtime.persistenceView(snapshot).canSave,false);
  const query=runtime.reduceAuthority(snapshot,authorityResponse({operation:'reconcile'}));
  assert.equal(query.requiresReconcile,false);assert.equal(runtime.persistenceView(query).canSave,true);
});
function confirmedAuthorityResponse() {
  const confirmed=authorityResponse({success:true});confirmed.state.durable=true;confirmed.state.persistenceState='confirmed';
  confirmed.state.confirmation='archive_confirmed';confirmed.state.needsSaveRetry=false;confirmed.outcome.durable=true;
  confirmed.outcome.confirmation='archive_confirmed';confirmed.outcome.attemptState='confirmed';
  confirmed.outcome.error=null;
  return confirmed;
}
test('a previous receipt cannot confirm a subsequent timeout or malformed write response',()=> {
  for(const error of ['client_timeout','malformed_response']) {
    const previous=runtime.reduceAuthority(null,confirmedAuthorityResponse());
    const unknown=runtime.reduceAuthority(previous,{cmd:'apply',error,requiresReconcile:true,clientSynthetic:true});
    const failedRead=runtime.reduceAuthority(unknown,{cmd:'snapshot',error:'read_timeout',clientSynthetic:true});
    for(const state of [unknown,failedRead]) {
      assert.equal(state.state.durable,true);
      const view=runtime.persistenceView(state);
      assert.equal(view.canApply,false);assert.equal(view.canSave,false);
      assert.equal(view.canReconcile,true);
      assert(view.text.includes('尚未核对') && !view.text.includes('已保存'));
    }
  }
});
test('confirmation survives old false, metadata warning and historical target changes',()=> {
  const confirmed=confirmedAuthorityResponse();
  let state=runtime.reduceAuthority(null,confirmed);state=runtime.reduceAuthority(state,authorityResponse());
  assert.equal(state.state.durable,true);assert.equal(state.outcome.durable,true);
  confirmed.writeAdmission='blocked_by_metadata';state=runtime.reduceAuthority(state,confirmed);
  assert.equal(runtime.persistenceView(state).canSave,false);assert(runtime.persistenceView(state).text.includes('已保存'));
  const later=runtime.copy(confirmed);later.state={revision:9,stateToken:'observe.2',persistenceState:'unconfirmed',durable:false,
    confirmation:'none',needsSaveRetry:false,migrationPending:false};state=runtime.reduceAuthority(state,later);
  assert.equal(state.state.durable,false);assert.equal(state.outcome.durable,true);
});
test('v2 control flags reject coercion and unknown observation is paired null',()=> {
  const malformed=authorityResponse();malformed.state.durable='false';assert.equal(runtime.parseAuthority(malformed),null);
  const missing=authorityResponse({state:null,warnings:['current_authority_unavailable']});assert(runtime.parseAuthority(missing));
  missing.snapshot={};assert.equal(runtime.parseAuthority(missing),null);
});
test('v2 contradictory durability cannot admit a retry or a new intent',()=> {
  const response=authorityResponse({requiresReconcile:true});assert.equal(runtime.parseAuthority(response),null);
  response.requiresReconcile=false;response.outcome.durable=true;assert.equal(runtime.parseAuthority(response),null);
  response.outcome.durable=false;response.outcome.confirmation='archive_confirmed';assert.equal(runtime.parseAuthority(response),null);
});
function emptyOutcome(error = null) {
  return {operationToken:null,sourceAuthorityEpoch:null,originMutationRequestDigest:null,targetStateToken:null,saveAttemptId:null,
    applyState:'none',applied:null,attemptState:'none',durable:false,confirmation:'none',error,resolution:'none'};
}
test('failed snapshot with a complete cached body cannot manufacture a successful read',()=> {
  const response=authorityResponse({operation:'snapshot',success:false,outcome:emptyOutcome('read_failed')});
  response.state.needsSaveRetry=false;
  response.snapshot={keySchemaVersion:2,revision:8,keyMigrationNotice:'',settings:runtime.copy(settings),keys,defaultKeys:keys,
    allowedKeyCodes:allowed,challengeMode:false,modeLabel:'standard',cheatHelp:[],forceControls:{},previewActive:false,
    growthPolicy:{effective:'transition',reason:'battle'}};
  response.hostPrefs={introEnabled:true,sfxEnabled:true,ambientEnabled:false,tutorialsAutoOpen:true};
  assert(runtime.parseAuthority(response));
  assert.equal(runtime.normalizeSnapshot(response),null);
  response.success=true;
  const v2Normalized = runtime.normalizeSnapshot(response);
  assert(v2Normalized);
  assert.deepStrictEqual(v2Normalized.growthPolicy,{effective:'transition',reason:'battle'});
  delete response.snapshot.settings.levelUpPolicy;
  assert.equal(runtime.normalizeSnapshot(response),null,'a legacy cold payload is not current live authority');
});
test('rootless read failure cannot offer a nonexistent operation query',()=> {
  const response=authorityResponse({operation:'snapshot',state:null,snapshot:null,outcome:emptyOutcome('read_timeout'),
    requiresReconcile:false,writeAdmission:'blocked_by_context',reconcileAvailable:false,warnings:['current_authority_unavailable']});
  const view=runtime.persistenceView(runtime.reduceAuthority(null,response));
  assert.equal(view.canApply,false);assert.equal(view.canSave,false);assert.equal(view.canReconcile,false);
  assert(!view.text.includes('核对状态'));
  response.reconcileAvailable='true';assert.equal(runtime.parseAuthority(response),null);
});
test('a reopened pending operation can query by the Host journal capability without inventing a receipt',()=> {
  const response=authorityResponse({operation:'snapshot',requiresReconcile:true,writeAdmission:'blocked_by_operation',
    reconcileAvailable:true,outcome:emptyOutcome()});
  response.state.needsSaveRetry=false;
  const fresh=runtime.reduceAuthority(null,response);
  assert.equal(fresh.outcome.applyState,'none');assert.equal(fresh.outcome.operationToken,null);
  assert.equal(runtime.persistenceView(fresh).canReconcile,true);
  assert.equal(runtime.persistenceView(fresh).canApply,false);
  const unknown=runtime.reduceAuthority(null,authorityResponse({requiresReconcile:true,writeAdmission:'blocked_by_operation',
    state:Object.assign({},response.state)}));
  const observed=runtime.reduceAuthority(unknown,response);
  assert.equal(observed.outcome.operationToken,'op.1');assert.equal(observed.requiresReconcile,true);
});
test('read and audio recovery copy never claim a settings save was dispatched',()=> {
  const copy=require('../launcher/web/modules/player-feedback-copy.js');
  for(const code of ['read_failed','read_timeout','malformed_response','protocol_mismatch','audio_restore_unconfirmed','audio_restore_failed']) {
    const text=copy.text(code,{domain:'settings'});
    assert(!text.includes('保存设置'),code);assert.equal(copy.lint(text).length,0,code);
  }
  assert(copy.text('delivery_unknown',{domain:'settings'}).includes('保存设置'));
});
test('day-night tri-state maps both stored switches and clears pause for always-day',()=> {
  const settings={'开启昼夜系统':false,'暂停昼夜系统':true};
  assert.equal(runtime.dayNightMode(settings),'always_day');
  runtime.applyDayNightMode(settings,'flowing');assert.deepEqual(settings,{'开启昼夜系统':true,'暂停昼夜系统':false});
  runtime.applyDayNightMode(settings,'frozen');assert.equal(runtime.dayNightMode(settings),'frozen');
  runtime.applyDayNightMode(settings,'always_day');
  assert.deepEqual(settings,{'开启昼夜系统':false,'暂停昼夜系统':false},'D12: always-day never keeps a hidden freeze');
  runtime.applyDayNightMode(settings,'flowing');assert.equal(runtime.dayNightMode(settings),'flowing');
});
test('day-night clock projection is optional and read-only',()=> {
  assert.equal(runtime.normalizeDayNightClock(undefined),null);
  assert.deepEqual(runtime.normalizeDayNightClock({currentMinutes:1290,frozenMinutes:-1}),
    {currentMinutes:1290,frozenMinutes:null,sceneHold:false});
  assert.deepEqual(runtime.normalizeDayNightClock({currentMinutes:'9',frozenMinutes:0,sceneHold:true}),
    {currentMinutes:null,frozenMinutes:0,sceneHold:true});
});
test('performance detail keeps real zeroes and distinguishes requested, applied and unknown', () => {
  const snap = graphics => runtime.normalizeSnapshot({
    success:true,v:1,keySchemaVersion:2,keyMigrationNotice:"",revision:4,settings,keys,defaultKeys:keys,
    allowedKeyCodes:allowed,hostPrefs:{gpuPreference:'off',displayMonitor:true,graphics}
  }).hostPrefs.graphics;
  const detail = snap({freshHz:0,logicHz:29.9,gaps100:6,newGaps100:0,repeatPct:0,ageSec:0.8,
    width:1280,height:720,outputWidth:1920,outputHeight:1080,requestedSamples:4,actualSamples:2,
    quality:'BEST',effectLevel:0,casApplied:false,feedbackEnabled:true,workingSetMiB:110.7,reportAvailable:true});
  assert.strictEqual(detail.reportAvailable,true);
  assert.strictEqual(detail.repeatPct,0);
  const invalid = snap({repeatPct:101,workingSetMiB:'3',newGaps100:-1,quality:'bad',casApplied:1});
  for (const key of ['repeatPct','workingSetMiB','newGaps100','quality','casApplied']) assert.strictEqual(invalid[key],null);
  const src = fs.readFileSync(path.join(root,'launcher/web/modules/settings-panel.js'),'utf8');
  const render = require('node:vm').runInNewContext(src.slice(src.indexOf('function performanceDetails('),
    src.indexOf('function performanceExport(')) + '\nperformanceDetails', {
    node(tag,style,text) { return {tag,text,children:[],appendChild(child){this.children.push(child);}}; }
  });
  const text = JSON.stringify(render(detail,{}));
  for (const field of ['进入设置前的快照','重复率 0.0%','本段新增 0 次 / 累计 6 次','1280 × 720 → 1920 × 1080',
    '4× → 2×','最高 / 0','关 / 开','111 MiB']) assert(text.includes(field),field);
});
test('performance export survives tab rebuild, coalesces clicks and never asks for save reconciliation', () => {
  const sent = [], timers = [];
  const mux = new runtime.RequestMux({send(msg){sent.push(msg);return true;},
    setTimer(fn){timers.push(fn);return timers.length;},clearTimer(){}});
  assert(mux.openSession('performance.panel'));
  const src = fs.readFileSync(path.join(root,'launcher/web/modules/settings-panel.js'),'utf8');
  const render = require('node:vm').runInNewContext(src.slice(src.indexOf('var _performanceReports ='),
    src.indexOf('var DAY_NIGHT_MODES ='))+'\nperformanceExport',{
    _mux:mux,node(){return {children:[],appendChild(child){this.children.push(child);},setAttribute(){},
      addEventListener(event,fn){this[event]=fn;}};}
  });
  const graphics = {};
  const [button] = render(graphics).children;
  button.click();button.click();
  assert.strictEqual(sent.length,1);
  assert.strictEqual(sent[0].cmd,'export_performance');
  assert.deepStrictEqual(sent[0].payload,{v:1});
  const [again,status] = render(graphics).children;
  assert.strictEqual(again.disabled,true);
  assert(mux.handleResponse({...sent[0],type:'panel_resp',success:true,path:'logs/performance-reports/a.zip',
    projectorMissing:true,truncated:true}));
  assert.strictEqual(again.disabled,false);
  assert(status.textContent.includes('a.zip') && status.textContent.includes('截断') && status.textContent.includes('未找到'));
  let reply;
  mux.request('export_performance',{v:1},{},r=>{reply=r;});
  timers.at(-1)();
  assert.strictEqual(reply.error,'client_timeout');
  assert(!reply.requiresReconcile);
  mux.destroy();
});
process.stdout.write("Settings panel harness: " + passed + "/" + passed + " passed\n");
