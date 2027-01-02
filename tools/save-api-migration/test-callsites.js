'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {MANAGER, SHIM, RETIRED, scanSource} = require('./scan-callsites');
const {effectiveCodeLines, validateXflCallsite, checkPairs, compareCalls, expectedCalls, check} = require('./check-callsites');
const root = path.resolve(__dirname, '../..');
const manifest = require('./callsites.v1.json');
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }

const xml = code => '<script><![CDATA[\n' + code + '\n]]></script>';
const strict = {physicalId:'C5.live', line:2, legacyEntry:'apiRequestSave',
  targetApi:'requestSaveImmediate', reasonId:['manual_save'], dirtyGuard:false};
const request = {physicalId:'E9', line:2, legacyEntry:'apiRequestSave',
  targetApi:'requestSave', reasonId:['ui.inventory_close'], dirtyGuard:true};
const valid = '_root.存档系统.requestSave("manual_save", true);';
test('立即请求必须保留 true 和手动存档 reason', () => {
  for (const arg of ['', ', false', ', 1']) assert(validateXflCallsite(strict, xml(valid.replace(', true', arg))).length);
  assert.deepEqual(validateXflCallsite(strict, xml(valid)), []);
});
test('拒绝把手动存档改成 transition（本次发现的回归）', () => {
  const wrong = {...strict, legacyEntry:'apiFlushBeforeTransition'};
  assert(validateXflCallsite(wrong, xml(valid.replace('requestSave', 'flushBeforeTransition'))).length);
});
test('拒绝错误 reason（本次发现的 settings.manual_save）', () => {
  assert(validateXflCallsite(strict, xml(valid.replace('manual_save', 'settings.manual_save'))).length);
});
test('拒绝 strict dirty 早退及返回值消费', () => {
  for (const prefix of ['if (_root.存档系统.dirtyMark) ', 'return ', 'var ok = ']) {
    assert(validateXflCallsite(strict, xml(prefix + valid)).length);
  }
});
test('E1/E9/E10 只能保留原有 dirty guard', () => {
  const call = '_root.存档系统.requestSave("ui.inventory_close");';
  assert.deepEqual(validateXflCallsite(request, xml('if(_root.存档系统.dirtyMark) ' + call)), []);
  assert(validateXflCallsite(request, xml(call)).length);
  assert(validateXflCallsite(request, xml('if(_root.存档系统.hasPendingChanges()) ' + call)).length);
});
test('非脚本 XML 与 XML/AS 注释不能充当调用点', () => {
  const fake = '<!--' + xml(valid) + '-->\n<meta>' + valid + '</meta>\n' + xml('// ' + valid);
  assert.equal([...effectiveCodeLines(fake, true).values()].length, 0);
  assert(validateXflCallsite(strict, '<meta>\n' + valid + '\n</meta>').length);
});
test('脚本同一行重复存盘拒绝，不靠 family 单次命中蒙混过关', () => {
  assert(validateXflCallsite(strict, xml(valid + valid)).length);
});
test('控制台改金钱先取得写权限，拒绝或异常后还原消息回调', () => {
  const read = file => fs.readFileSync(path.join(root,'scripts',file),'utf8');
  const js = s => s.replace(/:(?:Void|Number|Boolean|Function|Array|Object|String|org\.flashNight\.neur\.Server\.SaveManager)\b/g,'');
  const branch = js(read('引擎/引擎_aka_作弊码.as').split('}else if(作弊码.indexOf("#gold:")>-1){')[1]
    .split('}else if(作弊码.indexOf("#sp:")>-1){')[0]);
  const whole = js(read('类定义/org/flashNight/arki/unit/PlayerGrowthRules.as')
    .match(/function whole\([^)]*\):Boolean\s*\{[^}]+\}/)[0]);
  const method = js(read('类定义/org/flashNight/neur/Server/ServerManager.as')
    .match(/function handleConsoleCommand\([^)]*\):Void\s*\{[\s\S]*?\n    \}/)[0]);
  function attempt(value,state) {
    const record=[], notice=()=>{}, original={};
    const owner={金钱:50,存档系统:original,最上层发布文字提示:notice,发布消息:notice};
    const save={hasProtectedCommit:()=>false,hasRewardCommitPending:()=>false};
    const txn={markDirtyRequired(who){
      assert.equal(who,original);record.push(['guard',owner.金钱]);
      if (state==='blocked') throw Error('save_pending');
    },recordCurrencyDeltas(n){
      record.push(['delta',n,owner.金钱]);
      if (state==='lost') throw Error('projection failure');
    }};
    const wire=[],ctx=vm.createContext({_root:owner,trace(){},sendSocketMessage:r=>wire.push(r),
      jsonParser:{stringify:x=>x},org:{flashNight:{
        arki:{item:{PlayerAssetTransaction:txn},unit:{PlayerGrowthRules:{whole:vm.runInNewContext('('+whole+')')}}},
        neur:{Server:{SaveManager:{getInstance(){return save;},markDirtyForOwner(){return true;}}}}}}});
    owner.cheatCode=vm.runInContext('(function(作弊码){'+branch+'})',ctx);
    vm.runInContext('('+method+')',ctx)('#gold:'+value);
    assert.equal(wire.length,1);
    assert.equal(owner.最上层发布文字提示,notice);assert.equal(owner.发布消息,notice);
    return [owner.金钱,wire[0].success,record];
  }
  for (const input of ['','-1','0.5','abc','9007199254740992'])
    assert.deepEqual(attempt(input),[50,false,[]]);
  assert.deepEqual(attempt(30,'blocked'),[50,false,[['guard',50]]]);
  assert.deepEqual(attempt(30,'lost'),[30,false,[['guard',50],['delta',-20,30]]]);
  assert.deepEqual(attempt(30),[30,true,[['guard',50],['delta',-20,30]]]);
});

test('手雷 4 个发射帧在扣弹和生成弹体前拒绝暂停及玩家写锁，非玩家照常发射', () => {
  const file = manifest.callsites.find(c => c.callsiteId === 'Dirty.Grenade').sourcePath;
  const scripts = [...fs.readFileSync(path.join(root,file),'utf8')
    .matchAll(/function 射击\(\)[\s\S]*?function 换弹夹\([^)]*\)[\s\S]*?\n\}/g)];
  assert.equal(scripts.length,4);
  for (const [i,match] of scripts.entries()) {
    const attempt = (state,player=true) => {
      const events=[];
      let count=3;
      const self={_name:player?'hero':'other',手雷射击次数:0,手雷属性:{bullet:'弹体',velocity:10}};
      const world={控制目标:'hero',暂停:state==='paused',玩家信息界面:{玩家必要信息界面:{}},
        标记玩家物资存档脏(){
          assert.equal(self.手雷射击次数,0);
          events.push('guard');
          if (state==='blocked') throw Error('save_pending');
        },
        物品栏:{装备栏:{getValue(){return count;},getNameString(){return '手雷';},addValue(_,n){count+=n;}}},
        玩家物品是否装备(){return false;},
        记录玩家物资变化(direction,kind,name,n){events.push([direction,kind,name,n]);},
        子弹区域shoot传递(){ if (!this.暂停) events.push('fire'); }};
      if (state==='missing') delete world.标记玩家物资存档脏;
      vm.runInNewContext(match[0]+'\n射击();',{_root:world,_parent:self,shootX:0,shootY:0,
        子弹敌我属性:true,角度偏移:0,gotoAndPlay(label){ events.push(label); }});
      return [count,self.手雷射击次数,events];
    };
    const label=['换弹夹','低抛换弹夹','暗器换弹夹','暗器低抛换弹夹'][i];
    assert.deepEqual(attempt('paused'),[3,0,[]]);
    assert.deepEqual(attempt('missing'),[3,0,[]]);
    assert.deepEqual(attempt('blocked'),[3,0,['guard']]);
    assert.deepEqual(attempt('allowed'),[2,1,['guard','fire',['loss','item','手雷',1],label]]);
    assert.deepEqual(attempt('blocked',false),[3,1,['fire',label]]);
  }
});

test('通缉令买酒在首写前核验资产资格，被拒绝时余额、对白和情报不变', () => {
  const site = manifest.callsites.find(c => c.physicalId === 'Dirty.Bounty.drink');
  const xml = fs.readFileSync(path.join(root,site.sourcePath),'utf8');
  const fn = xml.match(/function 买一杯酒\(对象\)[\s\S]*?\n\}/)[0];
  const run = (price, state, balance = 500) => {
    const events = [];
    const button = {价格:price,对话:['消息'],对话index:0,对话完毕:false,
      对话完毕回调函数(){ events.push('intel'); }};
    const owner = {金钱:balance, 发布消息(){events.push('notice');},
      标记玩家物资存档脏() {
        assert.equal(this.金钱,balance);
        events.push('guard');
        if (state==='blocked') throw Error('save_pending');
      },
      记录玩家货币变化(delta,k,context) {
        assert.equal(context.reason,'buy_drink');
        assert.equal(this.金钱,balance-price);
        events.push([delta,k]);
      }, SetDialogue(){events.push('talk');}};
    if (state==='missing') delete owner.标记玩家物资存档脏;
    if (state==='noReceipt') delete owner.记录玩家货币变化;
    const buy=vm.runInNewContext('('+fn+')',{_root:owner});
    buy(button);
    if (button.对话完毕) buy(button);
    return [owner.金钱,button.对话index,events];
  };
  for (const price of [50,200]) {
    for (const reason of ['missing','blocked','noReceipt'])
      assert.deepEqual(run(price,reason),[500,0,reason==='blocked'?['guard','notice']:['notice']]);
    assert.deepEqual(run(price,'allowed',price-1),[price-1,0,['notice']]);
    assert.deepEqual(run(price,'allowed'),[500-price,1,['guard',[-price,0],'talk','intel']]);
  }
});

test('所有当前 XFL 物理点都满足冻结合同', () => {
  const records = manifest.callsites.filter(c => c.layer !== 'scripts');
  assert.equal(records.length, manifest.counts.xflStrictPhysical + manifest.counts.xflImmediatePhysical + manifest.counts.xflDebouncePhysical
    + manifest.counts.xflApiMarkDirtyPhysical + manifest.counts.xflMarkDirtyRequiredPhysical);
  for (const record of records) {
    assert.deepEqual(validateXflCallsite(record, fs.readFileSync(path.join(root, record.sourcePath), 'utf8')), [], record.physicalId);
  }
});
test('manifest reason 均由 SaveManager 注册，transition 只允许已登记的原有与书架入口', () => {
  const source = fs.readFileSync(path.join(root, 'scripts/类定义/org/flashNight/neur/Server/SaveManager.as'), 'utf8');
  const registry = source.match(/SAVE_REASON_IDS:Array\s*=\s*\[([\s\S]*?)\]/)[1];
  const reasons = new Set([...registry.matchAll(/"([^"]+)"/g)].map(m => m[1]));
  for (const record of manifest.callsites) {
    for (const reason of record.reasonId) {
      if (!['markDirty','标记玩家物资存档脏'].includes(record.targetApi)) assert(reasons.has(reason), record.physicalId + ': ' + reason);
    }
  }
  const allow = source.match(/TRANSITION_REASON_IDS:Array\s*=\s*\[([\s\S]*?)\]/)[1];
  assert.deepEqual([...allow.matchAll(/"([^"]+)"/g)].map(m => m[1]).sort(),
    ['bookshelf.switch','character_creation.start_tutorial','safe_exit','stage.return_base']);
  const cases = {A1:'safe_exit', B2:'character_creation.start_tutorial', CharacterExit:'safe_exit',
    'U6.1':'bookshelf.switch', 'U6.2':'bookshelf.switch', 'U6.3':'bookshelf.prepare', 'U6.4':'bookshelf.reward', 'U6.5':'bookshelf.prepare'};
  for (const [id,reason] of Object.entries(cases)) {
    const row = manifest.callsites.find(c => c.callsiteId === id);
    assert.deepEqual(row.reasonId, [reason]);
    assert.equal(row.targetApi,id==='A1'?'safeExit':id==='U6.4'?'end':'checkpoint');
    assert.equal(row.returnConsumed,id!=='A1',id);
  }
  assert(manifest.callsites.find(c => c.callsiteId === 'A6').reasonId.includes('stage.return_base'));
  const calls = scanSource('manager.as',source).filter(c => c.scope === 'safeExit' && c.family === 'apiCheckpoint');
  assert.deepEqual(calls.map(c => c.expression),[
    'checkpoint("safe_exit",{kind:"transition",operationId:op,attempt:1,pauseForExit:params.pauseForExit===true,context:this,done:savedForExit})',
    'checkpoint("safe_exit",{kind:"transition",operationId:op,attempt:2,context:this,done:savedForExit})'
  ]);
  assert(calls.every(c => c.consumed));
});
test('旧同步存盘、删除、商城单字段读写在脚本、XFL 和委托宿主中都须为零', () => {
  const calls = ['_root.强制存盘()', '_root["自动存盘"]()', '_root.本地存盘()', '_root.删除存盘()',
    'sm.flushNow()', 'sm.saveAll()', 'sm.deleteSlot()', '_root.保存购物车()', '_root.获取购物车信息()',
    '_root["存盘商城已购买物品"]()', '_root.读盘商城已购买物品()', 'sm.saveShopCart()', 'sm.loadShopCart()',
    'SaveManager.getInstance().saveShopPurchased()', 'sm["loadShopPurchased"]()',
    'sm.flushDurableNow("manual_save")', 'sm.flushBeforeTransition("safe_exit")', 'PAT.flushStrongSaveNow(tx)',
    '_root.新建角色()', 'sm.newCharacter()', '_root.存档系统.mydata数据组包()',
    '_root.存档系统.初始化物品栏()', '_root.存档系统.初始化收集品栏()',
    '_root.存档系统.存储设置()', '_root.存档系统.读取设置(s)'];
  const code = calls.join('; ') + ';';
  for (const file of [MANAGER, SHIM, 'caller.as', 'scene.xml']) {
    const hits = scanSource(file,file.endsWith('.xml') ? xml(code) : code);
    assert.equal(hits.length, calls.length, file);
    assert.deepEqual(new Set(hits.map(h => h.family)), RETIRED, file);
  }
  assert.deepEqual(expectedCalls(manifest).filter(c => RETIRED.has(c.family)), []);
});
test('即使把旧入口及计数一并写回清单也不能重新放行', () => {
  const bad = structuredClone(manifest);
  bad.supportingCalls.directSaveAll = [{api:'sm.saveAll()',returnConsumed:false,prefix:'',
    locations:{[SHIM]:['<script>']}}];
  bad.counts.scriptsDirectSaveAllPhysical = 1;
  const report = check(bad,scanSource(SHIM,'sm.saveAll();'),[]);
  assert(report.errors.some(error => error === '清单不得放行已退役入口 sm.saveAll()'));
});
test('旧同步接口与标脏写入无生产豁免', () => {
  const removed = ['apiFlushDurableNow','apiFlushBeforeTransition','flushStrongSaveNow','dirtyTrue','dirtyOther','deleteDirty'];
  const stray = expectedCalls(manifest).filter(c => removed.includes(c.family));
  assert.deepEqual(stray,[]);
  const sample = scanSource('old.as','sm.flushBeforeTransition("safe_exit"); sm.flushDurableNow("manual_save"); PAT.flushStrongSaveNow(tx); owner.dirtyMark=true; owner.dirtyMark=old; delete owner.dirtyMark;');
  assert.deepEqual(sample.map(x=>x.family).sort(),removed.sort());
});
test('C6 刷新入队、关闭立即请求，旧单字段回写和读档不得复活', () => {
  const record = manifest.callsites.find(c => c.physicalId === 'C6');
  const source = fs.readFileSync(path.join(root, record.sourcePath), 'utf8');
  const calls = scanSource(record.sourcePath,source,true);
  assert.deepEqual(calls.map(c => c.expression), ['_root.存档系统.requestSave("shop.cart_edit")',
    '_root.存档系统.requestSave("shop_legacy.close",true)']);
  assert.doesNotMatch([...effectiveCodeLines(source,true).values()].join('\n'),
    /_root\.(?:保存购物车|获取购物车信息|读盘商城已购买物品)\s*\(/);
});
test('legacy 嫌疑入口保留 opt-in reason probe，不宣称 dead', () => {
  for (const id of ['E3', 'E11', 'E12']) {
    const record = manifest.callsites.find(c => c.physicalId === id);
    assert.equal(record.liveState, 'suspect_legacy');
    const source = fs.readFileSync(path.join(root, record.sourcePath), 'utf8');
    assert(source.includes('if (_root.__saveApiReasonProbeEnabled === true) trace("[SaveApiReason] ' + id + '|requestSave|' + record.reasonId[0] + '");'));
  }
});


const mismatches = (expected,actual) => {
  const errors = [];
  compareCalls(expected,actual,error => errors.push(error));
  return errors;
};

const binding = hit => hit.family === 'getLocal' || hit.family === 'savePathWrite';
const owners = expectedCalls(manifest).filter(binding);
const sourceFor = file => fs.readFileSync(path.join(root,file),'utf8');
test('只保留两个已绑定切槽点、两个光照工具、两个隔离环境探针和独立战斗夹具', () => {
  assert.equal(owners.filter(c => c.family === 'savePathWrite').length,3);
  assert.equal(owners.filter(c => c.family === 'getLocal').length,4);
  const paths = new Set(owners.map(c => c.file));
  assert.equal(paths.size,7);
  assert.deepEqual([...paths].map(f=>path.basename(f)).sort(),[
    'Cf6TurretNativeTargetProbe.as','DogFormStorageProbeTest.as','DynamicLightProfilesTest.as','FlashStorageProbeTest.as',
    'ProjectileLightBenchmark.as','SaveManager.as','通信_fs_bootstrap.as'
  ]);
  for (const file of paths) {
    const expected = owners.filter(c=>c.file === file);
    const actual = scanSource(file,sourceFor(file)).filter(binding);
    assert.deepEqual(mismatches(expected,actual),[],file);
    assert(mismatches(expected,[...actual,...actual]).length,file);
    assert(mismatches(expected,actual.map(c=>({...c,scope:'other'}))).length,file);
  }
});
test('探针不能省略槽校验，绑定和交接失败不能继续改根槽', () => {
  for (const owner of owners) {
    const file = owner.file;
    const src = sourceFor(file);
    const change = src.replaceAll('cf7_env_probe_', 'cf7_other_slot_')
      .replaceAll('cf6.field.combat.fixture', 'crazyflasher7_saves')
      .replaceAll('cf7-light-bench-', 'cf7-local-')
      .replaceAll('cf7-light-author-', 'cf7-local-')
      .replaceAll('!bindStore(admitted,slot)', 'false')
      .replaceAll('!org.flashNight.neur.Server.SaveManager.getInstance().bindStore(resp.saveStore,resp.savePath)', 'false');
    assert.notEqual(change,src,file);
    assert(mismatches([owner],scanSource(file,change).filter(binding)).length,file);
  }
});
test('两个宿主、普通 AS 和 XFL 均拦截私读、别名与直接写槽', () => {
  const examples = [
    'SharedObject.getLocal(currentSavePath);',
    'SharedObject["getLocal"](this.savePath);',
    'var read=SharedObject.getLocal;read(_root.savePath);',
    'var so=SharedObject;so.getLocal(slot);',
    '_root.savePath = this.currentSavePath;',
    '_root["savePath"]=requested;',
    '(_root).savePath += suffix;',
    'delete _root.savePath;',
    '_global._root.savePath++;'
  ];
  for (const file of [SHIM,MANAGER,'scripts/test/NewProbeTest.as','feature.as','new.xml']) {
    const source = examples.join('\n');
    const added = scanSource(file,file.endsWith('.xml') ? xml(source) : source);
    assert.equal(added.filter(c=>c.family==='getLocal').length,4,file);
    assert.equal(added.filter(c=>c.family==='savePathWrite').length,5,file);
    assert.equal(mismatches([],added).length,examples.length,file);
  }
});
test('本地属性、比较、注释和非脚本内容不认作访问玩家槽', () => {
  const src = 'this.savePath = current; if (_root.savePath === resp.savePath) return _root["savePath"];'
    + 'var note = "SharedObject.getLocal(slot)"; // _root.savePath = slot;\n/* delete _root.savePath; */';
  assert.deepEqual(scanSource('a.as',src),[]);
  assert.deepEqual(scanSource('b.xml','<meta>SharedObject.getLocal(slot)</meta>'+xml(src)),[]);
});
test('三份旧存档显示块不得重新取得玩家档读写权', () => {
  for (const file of ['CRAZYFLASHER7MercenaryEmpire/LIBRARY/UI重构/存档显示块.xml',
    'CRAZYFLASHER7MercenaryEmpire/LIBRARY/存档显示块.xml','flashswf/UI/存档显示/LIBRARY/存档显示块.xml']) {
    assert.deepEqual(scanSource(file,sourceFor(file)).filter(binding),[],file);
    const reintroduced=xml('var mysave=SharedObject.getLocal(this.savePath); _root.savePath=this.currentSavePath;');
    assert.equal(mismatches([],scanSource(file,reintroduced)).length,2,file);
  }
});
test('同一行的恢复赋值和删除分别计数，比较、字符串、注释与定义不计', () => {
  const source = [
    'function markDirtyRequired(owner:Object):Void {}',
    'var url = "https://example.test/dirtyMark=true"; // obj.dirtyMark = true;',
    'if (obj.dirtyMark === true) obj.dirtyMark = old; else delete obj.dirtyMark;',
    'if (obj.dirtyMark == false) obj["dirtyMark"] = true; delete obj["dirtyMark"];',
    'obj.dirtyMark = false; obj.dirtyMark = false;'
  ].join('\n');
  assert.deepEqual(scanSource('test.as',source).map(h => h.family),
    ['dirtyOther','deleteDirty','dirtyTrue','deleteDirty','dirtyOther','dirtyOther']);
});
test('换行和注释不改语义，改函数、owner、reason、结果消费或重复调用均拒绝', () => {
  const save = 'return owner.flushDurableNow("manual_save") === true;';
  const code = 'function persist(){' + save + '}';
  const scan = source => scanSource('asset.as',source);
  const expected = scan(code);
  assert.equal(expected.length,1);
  assert.deepEqual(mismatches(expected,scan('\n\n' + code.replace('owner.', 'owner /* comment */ .\n'))),[]);
  for (const bad of [code.replace('persist','other'),code.replace('owner','wrong'),
    code.replace('manual_save','settings.save'),code.replace(save,'owner.flushDurableNow("manual_save");'),
    code.replace(save,save+save),code.replace(save,'')]) {
    assert(mismatches(expected,scan(bad)).length,bad);
  }
});
test('间接调用、字面量方括号、换行和重复请求均可见', () => {
  const source = 'PAT.markDirtyRequired(\nowner); PAT.requestStrongSave(); PAT.requestStrongSave();'
    + 'if (!PAT["flushStrongSaveNow"]()) return; sm.markDirty(); SaveManager.markDirtyForOwner(owner);';
  assert.deepEqual(scanSource('asset.as',source).map(h => [h.family,h.consumed]),[
    ['markDirtyRequired',false],['requestStrongSave',false],['requestStrongSave',false],
    ['flushStrongSaveNow',true],['apiMarkDirty',false],['markDirtyForOwner',false]
  ]);
});
test('商城三条业务调用保留独立 reason，并传递原事务和两阶段回调', () => {
  const calls = expectedCalls(manifest).filter(h => h.family === 'submitShop');
  assert.deepEqual(calls.map(c => c.id).sort(), ['K.checkout','K.claim','K.claimBatch']);
  const file = calls[0].file;
  const actual = fs.readFileSync(path.join(root,file),'utf8');
  const contract = expectedCalls(manifest).filter(h => h.file === file);
  const diff = source => mismatches(contract,scanSource(file,source));
  assert.deepEqual(diff(actual), []);
  for (const [before, after] of [['transaction:ctx.transaction','transaction:null'],
    ['settle:this.settleShop','settle:null'], ['done:this.finishShop','done:null'],
    ['if (view.submitShop','if (!view.submitShop'], ['shop.claim_batch','shop.claim'],
    ['markDirtyRequired(ctx.owner)','markDirtyRequired(_root.存档系统)']]) {
    assert(diff(actual.replace(before,after)).length, before);
  }
});
test('旧商城资产事务布尔入口必须为零', () => {
  const legacy = scanSource('old.as', 'if (!PAT.flushStrongSaveNow(tx)) return;');
  assert.equal(legacy[0].family,'flushStrongSaveNow');
  assert.equal(expectedCalls(manifest).filter(h => h.family === legacy[0].family).length,0);
});
test('XFL 时间轴、按钮与 owner 判定按 CDATA 区分，其他帧和同层兄弟不能顶替', () => {
  const cs = manifest.callsites.find(x => x.physicalId === 'Dirty.Modifier.kpoint');
  const source = fs.readFileSync(path.join(root,cs.sourcePath),'utf8');
  for (const bad of [source.replace(cs.anchor.split('+=')[0]+' += 100000','_root.金钱 += 100000'),
    source.replaceAll('name="四界面"','name="别层"'),
    source.replaceAll('if (_root.存档系统 != undefined) ', '')]) {
    assert(validateXflCallsite(cs,bad).length);
  }
});
test('主库和独立副本保留配对，删除来源缺失或文件恢复都必须重新核对', () => {
  const paired = (change,exists = () => false) => {
    const data = JSON.parse(JSON.stringify(manifest)), errors = [];
    change(data);
    checkPairs(data,exists,msg => errors.push(msg));
    return errors;
  };
  assert.deepEqual(manifest.retiredMainCopies.map(c => c.physicalId).sort(),['C1.main','C2.main','C5.main']);
  assert.deepEqual(paired(() => {}),[]);
  assert(paired(data => data.retiredMainCopies.pop()).length);
  assert(paired(() => {},() => true).length);
  assert(paired(data => data.callsites.find(c => c.physicalId === 'C3.main').reasonId = ['manual_save']).length);
  assert(paired(data => data.callsites = data.callsites.filter(c => c.physicalId !== 'C1.live')).length);
});
test('A6 已列出每条暂存区候选提交的原因，A4 只能回读旧背包回执', () => {
  const stash = expectedCalls(manifest).filter(c => c.family === 'stashEnd');
  const reasons = stash.map(c => c.expression.match(/,"([^"]+)"(?:,true)?\)$/)[1]);
  assert.deepEqual([...new Set(reasons)].sort(), [...manifest.callsites.find(c => c.physicalId === 'A6').reasonId].sort());
  const panel = stash.filter(c=>c.expression.endsWith(',true)'));
  assert.deepEqual(panel.map(c=>c.scope).sort(),['choose','executeStashOpen','migrate','open','take']);
  const a4 = stash.find(c => c.id === 'A4');
  assert.equal(a4.expression, 'RewardStashService.end(fingerprint,result,"item_use.open_commit",true)');
  const source = fs.readFileSync(path.join(root,a4.file),'utf8');
  for (const fn of ['replayOpen','replayOpenMany']) {
    const body = source.split('function ' + fn + '(')[1].split('function ')[0];
    assert.doesNotMatch(body, /consume|rollRecipe|flushSave|markDirty|checkpoint/);
    assert.match(body, /[Rr]eceipt/);
  }
});
test('书架基线、退款与关卡返回分别绑定原操作和完成通知', () => {
  const expected = expectedCalls(manifest);
  const refund = expected.find(c => c.id === 'U6.4');
  const baseline = expected.find(c => c.id === 'U6.5');
  assert.equal(refund.scope, 'restoreEnrollment');
  assert.equal(refund.expression, 'RewardStashService.end("book.refund|"+r.run.slot,{success:true,refunded:cost},"bookshelf.reward")');
  assert.equal(baseline.scope, 'loadBoundary');
  assert.match(baseline.expression, /operationId:"baseline\."\+r\.token,attempt:1,context:r,done:refreshBaseline/);
  const stage = expected.find(c => c.scope === 'stashPreparedRewards' && c.family === 'stashEnd');
  assert.equal(stage.consumed, false);
  const code = [...effectiveCodeLines(fs.readFileSync(path.join(root,stage.file),'utf8'),false).values()].join(' ').replace(/\s+/g,'');
  assert(code.includes('RewardStashService.begin(operationId,context,null,attempt,stashDone)'));
  assert(code.includes(stage.expression + ';waitForStash(attempt);'));
  assert(code.includes('attempt.waiting=org.flashNight.arki.item.RewardStashService.hasPendingCompletion(attempt);'));
  assert(code.includes('proof.operationId!==attempt.operationId||proof.attempt!==1'));
});
test('A2 和 A5 的动态参数仍来自已经登记的奖励 cut 和拾取入口', () => {
  for (const id of ['A2','A5']) {
    const cs = manifest.callsites.find(c => c.physicalId === id);
    const code = [...effectiveCodeLines(fs.readFileSync(path.join(root,cs.sourcePath),'utf8'),false).values()].join('\n');
    const seen = id === 'A2'
      ? [...code.matchAll(/submitCut\("([^"]+)",/g)].map(m => 'reward.'+m[1])
      : [...code.matchAll(/submitLoot\("([^"]+)",/g)].map(m => m[1]);
    assert.deepEqual([...new Set(seen)].sort(),[...cs.reasonId].sort(),id);
  }
});

// 执行生产 SceneChanged 回调，只删除 AS2 的 timer 类型注解并替换外围宿主。
// 立即请求不能阻塞场景清理，亦不能消费旧布尔值。
const timerSource = fs.readFileSync(path.join(root, 'scripts/通信/通信_fs_帧计时器.as'), 'utf8');
const hook = timerSource.match(/_root\.帧计时器\.eventBus\.subscribe\("SceneChanged", function\(\) \{[\s\S]*?\}, null\);/)[0]
  .replace('var timer:Object =', 'var timer =');
for (const passiveActive of [false, true]) for (const dirty of [false, true]) for (const outcome of [true, false, 'pending']) {
  test('生产 SceneChanged 顺序 passive=' + passiveActive + ' dirty=' + dirty + ' outcome=' + outcome, () => {
    const events = [];
    let pending = true;
    const noop = () => {};
    const context = {
      _root:{GameInput:{passiveActive},存档系统:{dirtyMark:dirty}, 关卡结束界面:{}, server:{isSocketConnected:false},
        帧计时器:{suspendPassiveCombo:() => events.push('suspend'), scheduler:{onSceneChanged:noop}, eventBus:{
          subscribe:(event, callback) => callback(), publish:noop}}},
      TargetCacheManager:{findHero:noop}, System:{IME:{setEnabled:noop}}, HitNumberBatchProcessor:{clear:noop},
      FrameBroadcaster:{reset:noop}, RayVfxManager:{reset:noop},
      org:{flashNight:{naki:{Sort:{TimSort:{resetState:noop}}}}},
      SaveManager:{getInstance:() => ({requestSave:(reason, immediate) => {
        assert.equal(reason, 'scene.changed_safety_net');
        assert.equal(immediate,true);
        events.push('request');
        return outcome;
      }})},
      EnhancedCooldownWheel:{I:() => ({deactivateAll:() => {
        events.push('deactivateAll');
        assert.equal(pending,true);
      }})}
    };
    vm.runInNewContext(hook, context, {timeout:1000});
    assert.deepEqual(events, [...(passiveActive ? ['suspend'] : []), 'request', 'deactivateAll']);
  });
}
console.log('SAVE-API CONTRACTS PASS: ' + passed);
