#!/usr/bin/env node
'use strict';

const assert = require('assert');
const {RequestMux, isAmbiguous, safeToken} = require('../launcher/web/modules/equipment-tuning-runtime.js');

function source(lease) {
  return {sourceKind:'inventory',containerId:'背包',slot:1,expectedLease:lease||'lease.1'};
}
function equipment(level, mods, lastUpdate) {
  return {name:'测试手枪A',displayName:'测试手枪甲',icon:'测试手枪图标甲',type:'武器',use:'手枪',
    level:level||7,tier:'一阶',mods:mods||[],lastUpdate:lastUpdate==null?1000:lastUpdate,
    modSlotCapacity:3,maxLevel:13,hardMaxLevel:13};
}
function snapshot(lease, level, mods, lastUpdate) {
  const current=equipment(level,mods,lastUpdate),candidates=(mods||[]).map((name,index)=>({
    candidateKey:'mod.installed.'+index,itemName:name,displayName:'已安装配件 '+index,
    icon:'已安装配件图标 '+index,owned:0,installed:true,available:false,
    reason:'already_installed',replaceableFrom:[],grade:'common',scope:'firearm',role:'utility'
  }));
  return {gender:'男',source:source(lease),equipment:current,
    enhance:{currentLevel:current.level,maxLevel:13,availableMaxLevel:13,hardMaxLevel:13},
    tierCandidates:[],modCandidates:candidates,materials:[{
      itemName:'强化石',displayName:'高能强化晶体',icon:'强化晶体图标',count:100
    }],
    materialRevision:7,inventoryRevision:11};
}
function projection(lease, level, mods, lastUpdate) {
  return {source:{source:source(lease),equipment:equipment(level,mods,lastUpdate)}};
}
function modCandidate() {
  return {candidateKey:'mod.candidate.1',itemName:'测试插件A',displayName:'测试插件甲',icon:'测试插件图标甲',
    owned:5,installed:false,available:true,reason:'',replaceableFrom:[],
    grade:'common',scope:'firearm',role:'utility'};
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function tuple(cmd, callId) {
  return {type:'panel_resp',domain:'equipment_tuning',cmd,callId,
    panelInstanceId:'panel.1',viewSessionId:'view.1',success:true};
}
function previewResponse(callId, token) {
  return Object.assign(tuple('preview',callId),{operation:'install_mod',tuningToken:token,
    before:projection('lease.1',7,[],1000),after:projection('lease.1',7,['测试插件A'],1000),
    materials:[{itemName:'测试插件A',displayName:'测试插件甲',icon:'测试插件图标甲',
      before:5,delta:-1,after:4}],removedMods:[],
    noOp:false,canCommit:true});
}
function tooltipResponse(callId, text, candidateKey) {
  return Object.assign(tuple('tooltip',callId),{candidateKey:candidateKey||'opaque.1',introHTML:'<b>候选</b>',
    descHTML:'候选说明',itemType:'收集品',itemUse:'材料',text:text||'候选显示名'});
}
function backpackSnapshot(lease, current) {
  return {slots:[{physicalSlot:1,occupied:true,slotLease:lease,item:{itemKind:'equipment',
    name:current.name,displayName:current.displayName,icon:current.icon},confirmProjection:{
    name:current.name,displayName:current.displayName}}]};
}
function commitResponse(callId) {
  const post=equipment(8,[],2000);
  const state=snapshot('lease.2',8,[],2000);state.materials[0].count=97;
  return Object.assign(tuple('commit',callId),{operation:'enhance',tuningToken:'token.commit',
    transactionId:'txn.1',before:projection('lease.1',7,[],1000),
    after:{source:{source:source('lease.2'),equipment:post}},
    materials:[{itemName:'强化石',displayName:'高能强化晶体',icon:'强化晶体图标',
      before:100,delta:-3,after:97}],removedMods:[],
    noOp:false,canCommit:false,snapshot:state,
    inventorySnapshots:[backpackSnapshot('lease.2',post)]});
}
function loadoutConvertResponse(callId) {
  const loadoutBefore={sourceKind:'loadout',sessionGeneration:17,
    slotKey:'手枪',expectedLoadoutRevision:8};
  const loadoutAfter=Object.assign({},loadoutBefore,{expectedLoadoutRevision:9});
  const targetBefore=source('lease.target.1');
  const targetAfter=source('lease.target.2');
  const sourceBeforeEquipment=equipment(7,[],1000);
  const sourceAfterEquipment=equipment(5,[],2000);
  const targetBeforeEquipment=Object.assign(equipment(5,[],1000),{
    name:'测试手枪B',displayName:'测试手枪乙',icon:'测试手枪图标乙'});
  const targetAfterEquipment=Object.assign(equipment(7,[],2000),{
    name:'测试手枪B',displayName:'测试手枪乙',icon:'测试手枪图标乙'});
  const state=snapshot('lease.ignored',5,[],2000);
  state.source=loadoutAfter;
  state.equipment=sourceAfterEquipment;
  state.enhance.currentLevel=5;
  return Object.assign(tuple('commit',callId),{
    operation:'convert',tuningToken:'token.loadout.convert',
    transactionId:'txn.loadout.convert',
    before:{source:{source:loadoutBefore,equipment:sourceBeforeEquipment},
      target:{source:targetBefore,equipment:targetBeforeEquipment}},
    after:{source:{source:loadoutAfter,equipment:sourceAfterEquipment},
      target:{source:targetAfter,equipment:targetAfterEquipment}},
    materials:[],removedMods:[],noOp:false,canCommit:false,snapshot:state,
    inventorySnapshots:[backpackSnapshot('lease.target.2',targetAfterEquipment)]});
}

const sent = [];
const timers = [];
const diagnostics = [];
const mux = new RequestMux({
  sessionNonce:'runtime-test', timeoutMs:100,
  diagnostic(event){ diagnostics.push(event); },
  send(message){ sent.push(message); return true; },
  setTimer(callback){ const timer={callback,cleared:false}; timers.push(timer); return timer; },
  clearTimer(timer){ timer.cleared=true; }
});

assert.strictEqual(mux.openSession('panel.1','view.1'),true);
let response = null;
const callId = mux.request('snapshot',{source:{containerId:'背包',slot:1,expectedLease:'lease.1'}},value=>{ response=value; });
assert.ok(/^tune\.runtime-test\.1\.1$/.test(callId));
assert.deepStrictEqual(Object.keys(sent[0]).sort(),['callId','cmd','domain','panel','panelInstanceId','payload','type'].sort());
assert.strictEqual(sent[0].payload.viewSessionId,'view.1');
assert.strictEqual(sent[0].payload.v,1);
assert.strictEqual(mux.handleResponse({type:'panel_resp',domain:'equipment_tuning',cmd:'snapshot',callId,
  panelInstanceId:'panel.old',viewSessionId:'view.1',success:true}),false);
assert.strictEqual(response,null);
assert.deepStrictEqual(diagnostics[0], {
  event:'response_tuple_mismatch', cmd:'snapshot', webCallId:callId,
  panelInstanceId:'panel.1', viewSessionId:'view.1',
  mismatchFields:['panelInstanceId']
});
assert.strictEqual(mux.debugState().pendingCount,1);
assert.deepStrictEqual(mux.debugState().pendingKinds,['snapshot']);
assert.strictEqual(mux.handleResponse({type:'panel_resp',domain:'equipment_tuning',cmd:'snapshot',callId,
  panelInstanceId:'panel.1',viewSessionId:'view.1',success:true,snapshot:{}}),false);
assert.strictEqual(response,null);
assert.deepStrictEqual(diagnostics[diagnostics.length-1].mismatchFields,['businessShape']);
assert.strictEqual(mux.debugState().pendingCount,1);
assert.strictEqual(mux.handleResponse(Object.assign(tuple('snapshot',callId),{
  snapshot:snapshot('lease.1',7,[],1000)})),true);
assert.strictEqual(response.success,true);
assert.strictEqual(mux.debugState().pendingCount,0);

let shortageResponse = null;
const shortageCall = mux.request('preview',{operation:'enhance',targetLevel:3},value=>{shortageResponse=value;});
const shortageReply = Object.assign(tuple('preview',shortageCall),{success:false,error:'insufficient_material',
  materialShortage:{itemName:'强化石',required:3,owned:2,missing:1}});
for (const patch of [{missing:2},{owned:-1},{required:3.5},{extra:true}]) {
  const malformed=JSON.parse(JSON.stringify(shortageReply));Object.assign(malformed.materialShortage,patch);
  assert.strictEqual(mux.handleResponse(malformed),false);
  assert.strictEqual(shortageResponse,null);
}
assert.strictEqual(mux.handleResponse(shortageReply),true);
assert.deepStrictEqual(shortageResponse.materialShortage,{itemName:'强化石',required:3,owned:2,missing:1});

// 数量合同：统一上限 2^53-1（AS2 Number 与 JS 安全整数的共同精确边界）。
const MAX_QUANTITY = 9007199254740991;
{
  let bigShortage = null;
  const bigShortageCall = mux.request('preview',{operation:'enhance',targetLevel:3},value=>{ bigShortage=value; });
  const bigShortageReply = Object.assign(tuple('preview',bigShortageCall),{success:false,
    error:'insufficient_material',
    materialShortage:{itemName:'强化石',required:MAX_QUANTITY,owned:MAX_QUANTITY-11,missing:11}});
  assert.strictEqual(mux.handleResponse(bigShortageReply),true,'2^53-1 shortage accepted');
  assert.deepStrictEqual(bigShortage.materialShortage,
    {itemName:'强化石',required:MAX_QUANTITY,owned:MAX_QUANTITY-11,missing:11});

  let overShortage = null;
  const overShortageCall = mux.request('preview',{operation:'enhance',targetLevel:3},value=>{ overShortage=value; });
  const overShortageReply = Object.assign(tuple('preview',overShortageCall),{success:false,
    error:'insufficient_material',
    materialShortage:{itemName:'强化石',required:MAX_QUANTITY+1,owned:1,missing:MAX_QUANTITY}});
  assert.strictEqual(mux.handleResponse(overShortageReply),false,'2^53 shortage rejected');
  assert.strictEqual(overShortage,null);
  // 回收 pending：同一 callId 收到合法回包后解析
  assert.strictEqual(mux.handleResponse(Object.assign(tuple('preview',overShortageCall),{success:false,
    error:'insufficient_material',
    materialShortage:{itemName:'强化石',required:3,owned:2,missing:1}})),true,'shortage recovery accepted');

  let bigCount = null;
  const bigCountCall = mux.request('snapshot',{source:source('lease.1')},value=>{ bigCount=value; });
  const bigCountSnap = Object.assign(tuple('snapshot',bigCountCall),{snapshot:snapshot('lease.1',7,[],1000)});
  bigCountSnap.snapshot.materials[0].count = MAX_QUANTITY;
  assert.strictEqual(mux.handleResponse(bigCountSnap),true,'2^53-1 snapshot count accepted');
  assert.strictEqual(bigCount.snapshot.materials[0].count,MAX_QUANTITY);

  let overCount = null;
  const overCountCall = mux.request('snapshot',{source:source('lease.1')},value=>{ overCount=value; });
  const overCountSnap = Object.assign(tuple('snapshot',overCountCall),{snapshot:snapshot('lease.1',7,[],1000)});
  overCountSnap.snapshot.materials[0].count = MAX_QUANTITY + 1;
  assert.strictEqual(mux.handleResponse(overCountSnap),false,'2^53 snapshot count rejected');
  assert.strictEqual(overCount,null);
  assert.strictEqual(mux.handleResponse(Object.assign(tuple('snapshot',overCountCall),{
    snapshot:snapshot('lease.1',7,[],1000)})),true,'snapshot recovery accepted');

  let bigOwned = null;
  const bigOwnedCall = mux.request('snapshot',{source:source('lease.1')},value=>{ bigOwned=value; });
  const bigOwnedSnap = Object.assign(tuple('snapshot',bigOwnedCall),{snapshot:snapshot('lease.1',7,[],1000)});
  bigOwnedSnap.snapshot.modCandidates.push(modCandidate());
  bigOwnedSnap.snapshot.modCandidates[bigOwnedSnap.snapshot.modCandidates.length-1].owned = MAX_QUANTITY;
  assert.strictEqual(mux.handleResponse(bigOwnedSnap),true,'2^53-1 candidate owned accepted');
  assert.strictEqual(bigOwned.snapshot.modCandidates[bigOwned.snapshot.modCandidates.length-1].owned,MAX_QUANTITY);

  let overOwned = null;
  const overOwnedCall = mux.request('snapshot',{source:source('lease.1')},value=>{ overOwned=value; });
  const overOwnedSnap = Object.assign(tuple('snapshot',overOwnedCall),{snapshot:snapshot('lease.1',7,[],1000)});
  overOwnedSnap.snapshot.modCandidates.push(modCandidate());
  overOwnedSnap.snapshot.modCandidates[overOwnedSnap.snapshot.modCandidates.length-1].owned = MAX_QUANTITY + 1;
  assert.strictEqual(mux.handleResponse(overOwnedSnap),false,'2^53 candidate owned rejected');
  assert.strictEqual(overOwned,null);
  assert.strictEqual(mux.handleResponse(Object.assign(tuple('snapshot',overOwnedCall),{
    snapshot:snapshot('lease.1',7,[],1000)})),true,'owned recovery accepted');

  let bigPlan = null;
  const bigPlanCall = mux.request('preview',{operation:'install_mod'},value=>{ bigPlan=value; });
  const bigPlanPreview = previewResponse(bigPlanCall,'token.big.plan');
  bigPlanPreview.materials = [{itemName:'测试插件A',displayName:'测试插件甲',icon:'测试插件图标甲',
    before:MAX_QUANTITY-1,delta:-1,after:MAX_QUANTITY-2}];
  assert.strictEqual(mux.handleResponse(bigPlanPreview),true,'2^53-1 material plan accepted');
  assert.strictEqual(bigPlan.materials[0].before,MAX_QUANTITY-1);
  assert.strictEqual(bigPlan.materials[0].after,MAX_QUANTITY-2);

  let overPlan = null;
  const overPlanCall = mux.request('preview',{operation:'install_mod'},value=>{ overPlan=value; });
  const overPlanPreview = previewResponse(overPlanCall,'token.over.plan');
  overPlanPreview.materials = [{itemName:'测试插件A',displayName:'测试插件甲',icon:'测试插件图标甲',
    before:MAX_QUANTITY,delta:1,after:MAX_QUANTITY+1}];
  assert.strictEqual(mux.handleResponse(overPlanPreview),false,'material plan after beyond 2^53-1 rejected');
  assert.strictEqual(overPlan,null);
  assert.strictEqual(mux.handleResponse(previewResponse(
    overPlanCall,'token.over.plan')),true,'plan recovery accepted');

  let overDelta = null;
  const overDeltaCall = mux.request('preview',{operation:'install_mod'},value=>{ overDelta=value; });
  const overDeltaPreview = previewResponse(overDeltaCall,'token.over.delta');
  overDeltaPreview.materials = [{itemName:'测试插件A',displayName:'测试插件甲',icon:'测试插件图标甲',
    before:0,delta:MAX_QUANTITY+1,after:MAX_QUANTITY+1}];
  assert.strictEqual(mux.handleResponse(overDeltaPreview),false,'material plan delta beyond 2^53-1 rejected');
  assert.strictEqual(overDelta,null);
  assert.strictEqual(mux.handleResponse(previewResponse(
    overDeltaCall,'token.over.delta')),true,'delta recovery accepted');

  // 隔离/非法数量的 fail-closed 错误码作为合法失败回包透传。
  let quarantined = null;
  const quarantinedCall = mux.request('snapshot',{source:source('lease.1')},value=>{ quarantined=value; });
  assert.strictEqual(mux.handleResponse(Object.assign(tuple('snapshot',quarantinedCall),{
    success:false,error:'material_quantity_quarantined'})),true,'quarantined-quantity failure accepted');
  assert.strictEqual(quarantined.error,'material_quantity_quarantined');
  assert.strictEqual(mux.debugState().pendingCount,0);
}
const otherOperation = mux.request('preview',{operation:'install_mod'},()=>{});
assert.strictEqual(mux.handleResponse(Object.assign({},shortageReply,{callId:otherOperation})),false);
assert.strictEqual(mux.handleResponse(Object.assign(tuple('preview',otherOperation),{success:false,error:'insufficient_material'})),true);

let terminalError = null;
const terminalErrorCall = mux.request('preview',{operation:'install_mod'},value=>{ terminalError=value; });
assert.strictEqual(mux.handleResponse({type:'panel_resp',domain:'equipment_tuning',cmd:'preview',
  callId:terminalErrorCall,panelInstanceId:'panel.1',viewSessionId:'view.stale',
  success:false,error:'view_session_expired'}),false);
assert.strictEqual(terminalError,null);
assert.strictEqual(mux.debugState().pendingCount,1);
assert.deepStrictEqual(diagnostics[diagnostics.length-1].mismatchFields,['viewSessionId']);
assert.strictEqual(mux.handleResponse({type:'panel_resp',domain:'equipment_tuning',cmd:'preview',
  callId:terminalErrorCall,panelInstanceId:'panel.1',viewSessionId:'view.1',
  success:false,error:'view_session_expired'}),true);
assert.strictEqual(terminalError.error,'view_session_expired');
assert.strictEqual(mux.debugState().pendingCount,0);

[
  ['missing displayName', value=>{ delete value.snapshot.equipment.displayName; }],
  ['number displayName', value=>{ value.snapshot.equipment.displayName=73; }],
  ['wrong icon type', value=>{ value.snapshot.equipment.icon=7; }],
  ['object icon', value=>{ value.snapshot.equipment.icon={bad:true}; }],
  ['legacy display alias', value=>{ value.snapshot.equipment.displayname='legacy'; }],
  ['whitespace candidate display', value=>{ value.snapshot.modCandidates=[modCandidate()]; value.snapshot.modCandidates[0].displayName=' \t '; }],
  ['number candidate display', value=>{ value.snapshot.modCandidates=[modCandidate()]; value.snapshot.modCandidates[0].displayName=74; }],
  ['literal undefined candidate icon', value=>{ value.snapshot.modCandidates=[modCandidate()]; value.snapshot.modCandidates[0].icon=' UnDeFiNeD '; }],
  ['object candidate icon', value=>{ value.snapshot.modCandidates=[modCandidate()]; value.snapshot.modCandidates[0].icon={bad:true}; }],
  ['missing material displayName', value=>{ delete value.snapshot.materials[0].displayName; }],
  ['object material displayName', value=>{ value.snapshot.materials[0].displayName={bad:true}; }],
  ['wrong material icon type', value=>{ value.snapshot.materials[0].icon=7; }],
  ['object material icon', value=>{ value.snapshot.materials[0].icon={bad:true}; }],
  ['legacy material alias', value=>{ value.snapshot.materials[0].displayname='legacy'; }],
  ['whitespace material display', value=>{ value.snapshot.materials[0].displayName=' \t '; }],
  ['literal undefined material icon', value=>{ value.snapshot.materials[0].icon=' UnDeFiNeD '; }]
].forEach(([label,mutate],index)=>{
  let adopted=null;
  const malformedCall=mux.request('snapshot',{source:source('lease.1')},value=>{ adopted=value; });
  const malformed=Object.assign(tuple('snapshot',malformedCall),{snapshot:snapshot('lease.1',7,[],1000)});
  mutate(malformed);
  assert.strictEqual(mux.handleResponse(malformed),false,label);
  assert.strictEqual(adopted,null,label+' callback');
  assert.deepStrictEqual(diagnostics[diagnostics.length-1].mismatchFields,['businessShape']);
  assert.strictEqual(mux.handleResponse(Object.assign(tuple('snapshot',malformedCall),{
    snapshot:snapshot('lease.1',7,[],1000)})),true,label+' recovery');
  assert.strictEqual(adopted.success,true,label+' recovery callback');
});

let malformedPreviewAdopted=null;
const malformedPreviewCall=mux.request('preview',{operation:'install_mod'},value=>{ malformedPreviewAdopted=value; });
const malformedPreview=previewResponse(malformedPreviewCall,'token.malformed.preview');
delete malformedPreview.after.source.equipment.displayName;
malformedPreview.after.source.equipment.displayname='legacy';
assert.strictEqual(mux.handleResponse(malformedPreview),false);
assert.strictEqual(malformedPreviewAdopted,null);
assert.strictEqual(mux.handleResponse(previewResponse(
  malformedPreviewCall,'token.malformed.preview')),true);

let malformedMaterialPreviewAdopted=null;
const malformedMaterialPreviewCall=mux.request('preview',{operation:'install_mod'},
  value=>{ malformedMaterialPreviewAdopted=value; });
const malformedMaterialPreview=previewResponse(
  malformedMaterialPreviewCall,'token.malformed.material.preview');
malformedMaterialPreview.materials[0].icon=' UnDeFiNeD ';
assert.strictEqual(mux.handleResponse(malformedMaterialPreview),false);
assert.strictEqual(malformedMaterialPreviewAdopted,null);
assert.strictEqual(mux.handleResponse(previewResponse(
  malformedMaterialPreviewCall,'token.malformed.material.preview')),true);

let statsPreviewAdopted=null;
const statsPreviewCall=mux.request('preview',{operation:'install_mod'},value=>{ statsPreviewAdopted=value; });
const statsPreview=previewResponse(statsPreviewCall,'token.stats.preview');
const statsRows=[
  {key:'damage',label:'伤害加成',value:10},
  {key:'vampirism',label:'吸血',value:3}];
statsPreview.before.source.equipment.stats=statsRows.slice(0,1);
statsPreview.after.source.equipment.stats=statsRows;
assert.strictEqual(mux.handleResponse(statsPreview),true);
assert.deepStrictEqual(statsPreviewAdopted.after.source.equipment.stats,statsRows);

let malformedStatsPreviewAdopted=null;
const malformedStatsPreviewCall=mux.request('preview',{operation:'install_mod'},
  value=>{ malformedStatsPreviewAdopted=value; });
const malformedStatsPreview=previewResponse(
  malformedStatsPreviewCall,'token.malformed.stats.preview');
malformedStatsPreview.after.source.equipment.stats=[{key:'damage',label:'伤害加成',value:'10'}];
assert.strictEqual(mux.handleResponse(malformedStatsPreview),false);
assert.strictEqual(malformedStatsPreviewAdopted,null);
assert.strictEqual(mux.handleResponse(previewResponse(
  malformedStatsPreviewCall,'token.malformed.stats.preview')),true);

let statsTooltipAdopted=null;
const statsTooltipCall=mux.request('tooltip',{candidateKey:'opaque.stats'},value=>{ statsTooltipAdopted=value; });
const statsTooltip=tooltipResponse(statsTooltipCall,'带试算候选','opaque.stats');
statsTooltip.statsBefore=[{key:'damage',label:'伤害加成',value:10}];
statsTooltip.statsAfter=[{key:'damage',label:'伤害加成',value:12}];
assert.strictEqual(mux.handleResponse(statsTooltip),true);
assert.deepStrictEqual(statsTooltipAdopted.statsAfter,[{key:'damage',label:'伤害加成',value:12}]);

let unpairedTooltipAdopted=null;
const unpairedTooltipCall=mux.request('tooltip',{candidateKey:'opaque.unpaired'},value=>{ unpairedTooltipAdopted=value; });
const unpairedTooltip=tooltipResponse(unpairedTooltipCall,'单边试算','opaque.unpaired');
unpairedTooltip.statsBefore=[{key:'damage',label:'伤害加成',value:10}];
assert.strictEqual(mux.handleResponse(unpairedTooltip),false);
assert.strictEqual(unpairedTooltipAdopted,null);
assert.strictEqual(mux.handleResponse(tooltipResponse(
  unpairedTooltipCall,'无试算','opaque.unpaired')),true);

let malformedCommitAdopted=null;
const malformedCommitCall=mux.request('commit',{expectedTuningToken:'token.commit'},value=>{ malformedCommitAdopted=value; });
const malformedCommit=commitResponse(malformedCommitCall);
malformedCommit.snapshot.equipment.icon=' undefined ';
malformedCommit.inventorySnapshots[0].slots[0].item.icon=' undefined ';
assert.strictEqual(mux.handleResponse(malformedCommit),false);
assert.strictEqual(malformedCommitAdopted,null);
assert.strictEqual(mux.handleResponse(commitResponse(malformedCommitCall)),true);
assert.strictEqual(malformedCommitAdopted.success,true);

let loadoutConvertAdopted=null;
const loadoutConvertCall=mux.request('commit',{
  expectedTuningToken:'token.loadout.convert'
},value=>{ loadoutConvertAdopted=value; });
const missingLoadoutTargetProof=loadoutConvertResponse(loadoutConvertCall);
missingLoadoutTargetProof.inventorySnapshots=[];
assert.strictEqual(mux.handleResponse(missingLoadoutTargetProof),false);
assert.strictEqual(loadoutConvertAdopted,null);
assert.strictEqual(mux.handleResponse(loadoutConvertResponse(loadoutConvertCall)),true);
assert.strictEqual(loadoutConvertAdopted.after.source.source.expectedLoadoutRevision,9);
assert.strictEqual(loadoutConvertAdopted.inventorySnapshots.length,1);

let forgedMaterialCommitAdopted=null;
const forgedMaterialCommitCall=mux.request('commit',{expectedTuningToken:'token.commit'},
  value=>{ forgedMaterialCommitAdopted=value; });
const forgedMaterialCommit=commitResponse(forgedMaterialCommitCall);
forgedMaterialCommit.materials[0].displayName='伪造材料展示名';
assert.strictEqual(mux.handleResponse(forgedMaterialCommit),false);
assert.strictEqual(forgedMaterialCommitAdopted,null);
assert.strictEqual(mux.handleResponse(commitResponse(forgedMaterialCommitCall)),true);

let malformedTooltipAdopted=null;
const malformedTooltipCall=mux.request('tooltip',{candidateKey:'opaque.sentinel'},value=>{ malformedTooltipAdopted=value; });
assert.strictEqual(mux.handleResponse(tooltipResponse(
  malformedTooltipCall,' undefined ','opaque.sentinel')),false);
assert.strictEqual(malformedTooltipAdopted,null);
assert.strictEqual(mux.handleResponse(tooltipResponse(
  malformedTooltipCall,'合法候选','opaque.sentinel')),true);

let tooltipResult = null;
let previewResult = null;
const tooltipCall = mux.request('tooltip',{candidateKey:'opaque.1'},value=>{ tooltipResult=value; });
const previewCall = mux.request('preview',{operation:'install_mod'},value=>{ previewResult=value; });
assert.deepStrictEqual(mux.debugState().pendingKinds,['tooltip','preview']);
assert.strictEqual(mux.handleResponse(tooltipResponse(tooltipCall,'rich','opaque.1')),true);
assert.strictEqual(previewResult,null);
assert.strictEqual(mux.handleResponse(previewResponse(previewCall,'token.normal')),true);
assert.strictEqual(previewResult.tuningToken,'token.normal');
assert.strictEqual(tooltipResult.text,'rich');
assert.strictEqual(mux.debugState().pendingCount,0);

tooltipResult = null;
previewResult = null;
const reverseTooltipCall = mux.request('tooltip',{candidateKey:'opaque.2'},value=>{ tooltipResult=value; });
const reversePreviewCall = mux.request('preview',{operation:'install_mod'},value=>{ previewResult=value; });
assert.strictEqual(mux.handleResponse(previewResponse(reversePreviewCall,'token.reverse')),true);
assert.strictEqual(previewResult.tuningToken,'token.reverse');
assert.strictEqual(tooltipResult,null);
assert.strictEqual(mux.handleResponse(tooltipResponse(reverseTooltipCall,'late-rich','opaque.2')),true);
assert.strictEqual(previewResult.tuningToken,'token.reverse');
assert.strictEqual(tooltipResult.text,'late-rich');
assert.strictEqual(mux.debugState().pendingCount,0);

let firstTooltip = null;
let secondTooltip = null;
const firstTooltipCall = mux.request('tooltip',{candidateKey:'opaque.3'},value=>{ firstTooltip=value; });
const secondTooltipCall = mux.request('tooltip',{candidateKey:'opaque.4'},value=>{ secondTooltip=value; });
assert.strictEqual(mux.handleResponse(tooltipResponse(secondTooltipCall,'second','opaque.4')),true);
assert.strictEqual(firstTooltip,null);
assert.strictEqual(secondTooltip.text,'second');
assert.strictEqual(mux.debugState().pendingCount,1);
assert.deepStrictEqual(mux.debugState().pendingKinds,['tooltip']);
assert.strictEqual(mux.handleResponse(tooltipResponse(firstTooltipCall,'first','opaque.3')),true);
assert.strictEqual(firstTooltip.text,'first');
assert.strictEqual(mux.debugState().pendingCount,0);

let late = false;
const oldCall = mux.request('preview',{operation:'enhance'},()=>{ late=true; });
assert.strictEqual(mux.openSession('panel.2','view.2'),true);
assert.strictEqual(mux.handleResponse({type:'panel_resp',domain:'equipment_tuning',cmd:'preview',callId:oldCall,
  panelInstanceId:'panel.1',viewSessionId:'view.1',success:true}),false);
assert.strictEqual(late,false);

let timeout = null;
const commit = mux.request('commit',{expectedTuningToken:'token.1'},value=>{ timeout=value; });
const timer = timers[timers.length-1];
timer.callback();
assert.strictEqual(timeout.callId,commit);
assert.strictEqual(timeout.requiresReconcile,true);
assert.strictEqual(isAmbiguous(timeout),true);
assert.strictEqual(isAmbiguous({success:false,error:'material_missing'}),false);
assert.strictEqual(isAmbiguous({success:false,error:'disconnected',requiresReconcile:false}),false);
assert.strictEqual(isAmbiguous({success:false,error:'disconnected',requiresReconcile:true}),true);
const reconcileRequired = {success:false,error:'reconcile_required',requiresReconcile:true,
  reconcileAfterCallId:'tune.host.previous.unknown.1'};
assert.strictEqual(isAmbiguous(reconcileRequired),true);
assert.strictEqual(safeToken(reconcileRequired.reconcileAfterCallId),'tune.host.previous.unknown.1');

let notSent = null;
const disconnectedMux = new RequestMux({sessionNonce:'not-sent',send(){ return false; }});
assert.strictEqual(disconnectedMux.openSession('panel.3','view.3'),true);
assert.ok(disconnectedMux.request('commit',{expectedTuningToken:'token.2'},value=>{ notSent=value; }));
assert.strictEqual(notSent.error,'not_sent');
assert.strictEqual(isAmbiguous(notSent),false);

let detached = null;
const detachCall = disconnectedMux.request('detach',{},value=>{ detached=value; });
assert.ok(detachCall);
assert.strictEqual(detached.cmd,'detach');
assert.strictEqual(detached.requiresReconcile,false);

assert.strictEqual(mux.request('unknown',{},()=>{}),null);
mux.closeSession();
assert.strictEqual(mux.debugState().pendingCount,0);
// Candidate presentation carries no AS2 numeric rule codes; strict flags and bounded reasons remain.
{
  const cases = [
    [{available:true,reason:''},true],
    [{available:false,reason:'future_local_rule'},true],
    [{available:false,reason:'当前装备不满足此配件条件'},true],
    [{available:'false'},false], [{owned:-1},false], [{installed:1},false],
    [{reason:'x'.repeat(257)},false], [{replaceableFrom:['same','same']},false],
    ...[-1024,1,-7,'old',null].map(code => [{availabilityCode:code},false])
  ];
  const legacyProtocol = require('./workbench-live-e2e/equipment/protocol');
  for (const worn of [false,true]) for (const [patch,accepted] of cases) {
    const testMux = new RequestMux({sessionNonce:'presentation-test',send(){return true;},
      setTimer(){return {};},clearTimer(){}});
    testMux.openSession('panel.1','view.1');
    const state = snapshot('lease.1',7,[],1000);
    if(worn) state.source={sourceKind:'loadout',sessionGeneration:17,slotKey:'手枪',expectedLoadoutRevision:8};
    state.modCandidates=[Object.assign(modCandidate(),patch)];
    if (!worn) {
      const redacted = clone(state);
      redacted.source.expectedLease = 'sha256_' + 'a'.repeat(24);
      const verifyLegacy = () => legacyProtocol.snapshot(redacted,'wire_contract');
      if (accepted) assert.doesNotThrow(verifyLegacy); else assert.throws(verifyLegacy);
    }
    let adopted=null;
    const id=testMux.request('snapshot',{source:state.source},value=>{adopted=value;});
    assert.strictEqual(testMux.handleResponse(Object.assign(tuple('snapshot',id),{snapshot:state})),accepted);
    if(accepted){
      assert.strictEqual(adopted.snapshot.modCandidates[0].available,patch.available);
      assert.strictEqual(adopted.snapshot.modCandidates[0].reason,patch.reason);
      assert.strictEqual(Object.hasOwn(adopted.snapshot.modCandidates[0],'availabilityCode'),false);
      assert.strictEqual(testMux.debugState().pendingCount,0);
    }
    testMux.closeSession();
  }
  console.log('Candidate presentation contract: 26 inventory/loadout cases plus 13 legacy-consumer cases passed');
}
{
  const testMux = new RequestMux({sessionNonce:'rifle-test',send(){return true;},
    setTimer(){return {};},clearTimer(){}});
  testMux.openSession('panel.1','view.1');
  const subject = snapshot('lease.1',7,['强化金属管'],1000);
  subject.equipment.use = '长枪';
  subject.equipment.rifleDamage = {status:'active',refund:25,type:'物理',attribute:'',
    modName:'强化金属管',blockedBarrel:false};
  let accepted;
  const id = testMux.request('snapshot',{source:subject.source},value=>{accepted=value;});
  const reply = Object.assign(tuple('snapshot',id),{snapshot:subject});
  for (const patch of [{refund:40},{status:'legacy'},{modName:'透镜'},{blockedBarrel:true}]) {
    const malformed=clone(reply);
    Object.assign(malformed.snapshot.equipment.rifleDamage,patch);
    assert.strictEqual(testMux.handleResponse(malformed),false);
    assert.strictEqual(accepted,undefined);
  }
  assert.strictEqual(testMux.handleResponse(reply),true);
  assert.deepStrictEqual(accepted.snapshot.equipment.rifleDamage,subject.equipment.rifleDamage);
  testMux.closeSession();
}
console.log('Equipment tuning runtime tests passed');
