#!/usr/bin/env node
'use strict';

// 只读门。调用点用语义和出现次数双向比对，行号只用于报告。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {ROOT, MAIN, MANAGER, FAMILIES, METHODS, RETIRED, effectiveCodeLines, tokenize,
  scanSource, scanFiles, scriptFiles, xflXmlFiles} = require('./scan-callsites');
const {readCatalog} = require('../asloader-module-catalog');
const MARK = new Set(['markDirty','标记玩家物资存档脏']);
const STRICT = new Set(['commitRewardCandidate','checkpoint','safeExit','submitShop','end']);
const IMMEDIATE = new Set(['requestSaveImmediate']);
const REQUEST = new Set(['requestSave','markDirty+requestSave']);
const read = file => fs.readFileSync(path.join(ROOT,file),'utf8');
const compact = text => tokenize(text,1).words.join('');
const method = cs => cs.targetApi === 'markDirty+requestSave' || IMMEDIATE.has(cs.targetApi) ? 'requestSave' : cs.targetApi;
const family = cs => METHODS.get(method(cs));

function xflStatement(cs) {
  if (cs.targetApi === '标记玩家物资存档脏') return '_root.标记玩家物资存档脏();';
  const guard = cs.dirtyGuard ? 'if(_root.存档系统.dirtyMark)' :
    cs.ownerGuard ? 'if(_root.存档系统!=undefined)' : '';
  const reason = method(cs) === 'markDirty' ? '' : JSON.stringify(cs.reasonId[0]);
  const mode = IMMEDIATE.has(cs.targetApi) ? ',true' : '';
  return guard + '_root.存档系统.' + method(cs) + '(' + reason + mode + ');';
}
function validateXflCallsite(cs, source) {
  const hits = scanSource(cs.sourcePath || 'fixture.xml',source,true)
    .filter(h => h.family === cs.legacyEntry && (!cs.anchor || h.context.includes(cs.anchor))
      && (cs.scope ? h.scope === cs.scope : h.line === cs.line));
  return family(cs) === cs.legacyEntry && hits.length === 1 && hits[0].statement === xflStatement(cs)
    ? [] : ['CDATA 调用的 API/reason/dirty guard/裸语句或出现次数与冻结合同不一致'];
}

function expectedSwf(file, catalog) {
  if (file.endsWith('.xml')) return file.split('/LIBRARY/')[0].replace(/\/DOMDocument\.xml$/,'') + '.swf';
  if (file.startsWith('scripts/类定义/')) {
    const fqn = file.slice('scripts/类定义/'.length,-3).replaceAll('/','.');
    return catalog.owners.get(fqn);
  }
  return catalog.data.boot.swf;
}

function checkPairs(manifest, exists, fail) {
  const groups = new Map();
  for (const cs of manifest.callsites) {
    if (!cs.duplicateGroup) {
      if (cs.pairRole !== 'sole') fail(cs.physicalId+' 未登记副本组');
      continue;
    }
    if (!groups.has(cs.duplicateGroup)) groups.set(cs.duplicateGroup,[]);
    groups.get(cs.duplicateGroup).push(cs);
  }
  for (const old of manifest.retiredMainCopies) {
    if (!groups.has(old.duplicateGroup) || old.physicalId !== old.duplicateGroup + '.main'
        || !old.sourcePath.startsWith(MAIN+'/LIBRARY/') || !/^[0-9a-f]{40}$/.test(old.removedIn)
        || old.expectedSwf !== MAIN+'.swf') {
      fail(old.physicalId+' 已删除主库副本缺少原配对或来源');
      continue;
    }
    if (exists(old.sourcePath)) fail(old.physicalId+' 主库副本重新出现，须恢复双份校验 '+old.sourcePath);
    groups.get(old.duplicateGroup).push({...old, pairRole:'retired'});
  }
  for (const [id, members] of groups) {
    const live = members.find(x => x.pairRole === 'live');
    const main = members.find(x => x.pairRole === 'mainCopy' || x.pairRole === 'retired');
    if (members.length !== 2 || !main || live?.layer !== 'xfl-live' || live.callsiteId !== id
        || main.expectedSwf === live.expectedSwf) {
      fail(id+' 必须有唯一独立 UI 和不同产物的主库来源');
    } else if (main.pairRole !== 'retired' && (main.layer !== 'xfl-main' || main.callsiteId !== id
        || main.targetApi !== live.targetApi || JSON.stringify(main.reasonId) !== JSON.stringify(live.reasonId)
        || main.dirtyGuard !== live.dirtyGuard || main.returnConsumed !== live.returnConsumed)) {
      fail(id+' 主库与独立 UI 的调用合同不一致');
    }
  }
}

function checkManifest(manifest, catalog, fail) {
  const ids = new Set();
  const manager = [...effectiveCodeLines(read(MANAGER),false).values()].join('\n');
  const registry = manager.match(/SAVE_REASON_IDS:Array\s*=\s*\[([\s\S]*?)\]/)?.[1] || '';
  const reasons = new Set([...registry.matchAll(/"([^"]+)"/g)].map(m => m[1]));
  const logical = new Map();
  for (const cs of manifest.callsites) {
    const id = cs.physicalId;
    if (!id || ids.has(id)) fail('manifest physicalId 缺失或重复 '+id);
    ids.add(id);
    const layer = cs.sourcePath.startsWith('scripts/') ? 'scripts'
      : cs.sourcePath.startsWith('flashswf/') ? 'xfl-live' : 'xfl-main';
    if (!cs.callsiteId || !cs.scope || !Number.isInteger(cs.line) || cs.line < 1 || cs.layer !== layer
        || !['live','unproven','suspect_legacy','dead'].includes(cs.liveState)
        || !['sole','live','mainCopy'].includes(cs.pairRole) || !('duplicateGroup' in cs)
        || typeof cs.returnConsumed !== 'boolean' || typeof cs.dirtyGuard !== 'boolean'
        || !cs.legacyApi || !cs.expectedSwf || expectedSwf(cs.sourcePath,catalog) !== cs.expectedSwf
        || !Array.isArray(cs.reasonId) || !cs.reasonId.length || family(cs) !== cs.legacyEntry
        || !(STRICT.has(cs.targetApi) || IMMEDIATE.has(cs.targetApi) || REQUEST.has(cs.targetApi) || MARK.has(cs.targetApi))) {
      fail(id+' 记录字段、API、文件归属或产物不一致');
    }
    if (!MARK.has(cs.targetApi)) {
      for (const r of cs.reasonId) if (!reasons.has(r)) fail(id+' 未注册 reason '+r);
      const expression = compact(cs.legacyApi), reason = JSON.stringify(cs.reasonId[0]);
      const args = expression.slice(expression.indexOf(method(cs)+'(')+method(cs).length+1,-1);
      const expected = IMMEDIATE.has(cs.targetApi) ? reason+',true' : reason;
      const valid = cs.targetApi === 'checkpoint' ? args.startsWith(reason+',')
        : cs.targetApi === 'submitShop' ? args === 'ctx,'+reason
        : cs.targetApi === 'safeExit' ? id === 'A1' && cs.reasonId[0] === 'safe_exit' && args === 'params'
        : cs.targetApi === 'end' ? args.endsWith(','+reason+(id === 'A4' ? ',true' : '')) : args === expected;
      if (cs.reasonId.length === 1 && !valid) {
        fail(id+' 实参与 reasonId 或事务身份不一致');
      }
    }
    if (!logical.has(cs.callsiteId)) logical.set(cs.callsiteId,[]);
    logical.get(cs.callsiteId).push(cs);
  }
  checkPairs(manifest, file => fs.existsSync(path.join(ROOT,file)), fail);
  return logical;
}

function expectedCalls(manifest) {
  const list = manifest.callsites.map(cs => ({
    file:cs.sourcePath, scope:cs.scope, family:cs.legacyEntry, expression:compact(cs.legacyApi),
    consumed:cs.returnConsumed, id:cs.physicalId, prefix:cs.prefix, anchor:cs.anchor,
    statement:cs.layer === 'scripts' ? undefined : xflStatement(cs)
  }));
  for (const c of manifest.canonicalMarkDirty) {
    list.push({file:c.sourcePath,scope:c.scope,family:'apiMarkDirty',expression:c.api,consumed:false});
  }
  for (const c of manifest.outOfScope.xflSaveShopCart) {
    list.push({file:c.sourcePath,scope:c.scope,family:'saveShopCart',expression:'_root.保存购物车()',consumed:false});
  }
  for (const [family,groups] of Object.entries(manifest.supportingCalls)) {
    for (const group of groups) for (const [file,scopes] of Object.entries(group.locations)) {
      for (const scope of scopes) list.push({
        file, scope, family, expression:group.api, consumed:group.returnConsumed,
        prefix:group.prefix, anchor:group.anchor
      });
    }
  }
  return list;
}

// 每条预期最多消费一次命中，包括同一行及同一函数多次执行的同名 API。
function compareCalls(expected, actual, fail) {
  const remaining = [...actual], resolved = new Map();
  const describe = h => [h.file+(h.line?':'+h.line:''),h.scope,h.expression,h.consumed?'消费返回值':''].join(' ').trim();
  for (const want of expected) {
    const index = remaining.findIndex(h => h.file === want.file && h.scope === want.scope
      && h.family === want.family && h.expression === want.expression && h.consumed === want.consumed
      && (want.prefix === undefined || want.prefix === h.prefix)
      && (!want.anchor || h.context?.includes(want.anchor))
      && (want.statement === undefined || want.statement === h.statement));
    if (index === -1) fail('未命中 '+(want.id || want.family)+' '+describe(want));
    else {
      const hit = remaining.splice(index,1)[0];
      if (want.id) resolved.set(want.id,hit);
    }
  }
  for (const hit of remaining) fail('未登记或合同改变 '+describe(hit));
  return resolved;
}

function check(manifest, scripts, xfl, verifySwfHashes = false) {
  const errors = [], counts = {}, fail = error => errors.push(error);
  const catalog = readCatalog(ROOT);
  const logical = checkManifest(manifest,catalog,fail);
  const expected = expectedCalls(manifest);
  for (const call of expected) {
    if (RETIRED.has(call.family)) fail('清单不得放行已退役入口 ' + call.expression);
  }
  const resolved = compareCalls(expected,[...scripts,...xfl],fail);
  function count(name, actual, suffix='Physical') {
    const expected = manifest.counts[name+suffix] ?? 0;
    if (actual !== expected) fail(name+' 实际 '+actual+' != 期望 '+expected);
    counts[name] = actual;
  }
  for (const [layer,observed] of Object.entries({scripts,xfl})) {
    for (const family of FAMILIES) {
      count(layer + family[0].toUpperCase() + family.slice(1),observed.filter(h => h.family === family).length);
    }
    const records = manifest.callsites.filter(cs => (cs.layer === 'scripts') === (layer === 'scripts'));
    count(layer+'Strict',records.filter(cs => STRICT.has(cs.targetApi)).length);
    count(layer+'Immediate',records.filter(cs => IMMEDIATE.has(cs.targetApi)).length);
    count(layer+'Debounce',records.filter(cs => REQUEST.has(cs.targetApi)).length);
  }
  for (const [name,apis] of [['strict',STRICT],['immediate',IMMEDIATE],['debounce',REQUEST]]) {
    count(name+'Logical',[...logical.values()].filter(group => group.some(cs => apis.has(cs.targetApi))).length,'Total');
  }
  if (verifySwfHashes) {
    for (const [file, info] of Object.entries(manifest.baseline.swf)) {
      const abs = path.join(ROOT,file);
      if (!fs.existsSync(abs)) { fail('baseline SWF 缺失 '+file); continue; }
      const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
      if (sha !== info.sha256) fail('SWF hash 漂移 '+file+' 当前 '+sha+' != 基线 '+info.sha256);
    }
  }
  const callsites = [...logical.entries()].map(([callsiteId,points]) => {
    const cs = points.find(p => !MARK.has(p.targetApi)) || points[0];
    return {callsiteId,targetApi:cs.targetApi,reasonId:cs.reasonId,returnConsumed:cs.returnConsumed,
      liveState:points.map(p => p.pairRole === 'sole' ? p.liveState : p.pairRole+':'+p.liveState),
      physicalPoints:points.map(p => p.sourcePath+':'+(resolved.get(p.physicalId)?.line || '?')),
      expectedSwf:points.map(p => p.expectedSwf),migrateSlice:cs.migrateSlice,dirtyGuard:cs.dirtyGuard};
  });
  return {ok:!errors.length,counts,callsites,errors,warnings:[]};
}

function main() {
  const args = process.argv.slice(2);
  const manifest = require('./callsites.v1.json');
  let report;
  try {
    const {production,tests} = scriptFiles(), xfl = xflXmlFiles();
    const scripts = Object.values(scanFiles(production,false)).flat();
    scripts.push(...scanFiles(tests,false,true).getLocal);
    const xml = Object.values(scanFiles(xfl.all,true)).flat();
    report = check(manifest,scripts,xml,args.includes('--verify-swf-hashes'));
    report.scanned = {scriptsProductionFiles:production.length,scriptsProbeTestFiles:tests.length,xflXmlFiles:xfl.total};
  } catch (error) {
    report = {ok:false,errors:[error.message],warnings:[]};
  }
  if (args.includes('--json')) console.log(JSON.stringify(report,null,2));
  else {
    console.log('SaveManager 存档 API 调用与标脏检查',report.scanned || '');
    if (report.counts) console.log(report.counts);
    for (const c of report.callsites || []) {
      console.log(c.callsiteId,c.targetApi,c.reasonId.join(', '),c.returnConsumed?'消费返回值':'',c.liveState.join(' | '));
      c.physicalPoints.forEach((point,i) => console.log('  '+point+' -> '+c.expectedSwf[i]));
    }
    for (const error of report.errors) console.error('  ✗ '+error);
    console.log(report.ok ? 'SAVE-API-CALLSITES PASS' : 'SAVE-API-CALLSITES FAIL '+report.errors.length);
  }
  process.exitCode = report.ok ? 0 : 1;
}

if (require.main === module) main();
module.exports = {effectiveCodeLines, validateXflCallsite, expectedCalls, compareCalls, checkPairs, check};
