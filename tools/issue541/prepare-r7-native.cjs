'use strict';
// Preparation only. Emits a reviewed TestLoader template into tmp; no native
// compiler/player, live game, production SWF or tracked template is touched.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {functionBody} = require('../cf6-soldier-assets/offline/as2-source');
const ROOT = path.resolve(__dirname,'../..');
const PLAYER = 'scripts/逻辑/单位函数/单位函数_fs_aka_玩家模板迁移.as';
const TEMPLATE = 'scripts/test-runners/sam4-weapons/TestLoader.as.template';
const FQN = 'org.flashNight.arki.unit.UnitComponent.Dressup.EquipmentUtil.Sam4WeaponsTest';
const FOCUSED_INPUTS = [
  'scripts/类定义/org/flashNight/arki/unit/UnitComponent/Dressup/EquipmentUtil/Sam4WeaponsTest.as',
  'scripts/类定义/org/flashNight/arki/unit/Action/Skill/ManualCooldownService.as',
  'scripts/类定义/org/flashNight/neur/ScheduleTimer/CooldownWheel.as',
  'scripts/macros/WHEEL_SIZE_MACRO.as',
  'scripts/macros/WHEEL_MASK_MACRO.as'
];
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function singleBom(bytes,label) {
  const marker=Buffer.from('\uFEFF');
  assert.ok(bytes.subarray(0,3).equals(marker)&&!bytes.subarray(3,6).equals(marker),label+' has exactly one leading UTF-8 BOM');
}
function render(playerBytes,templateBytes) {
  singleBom(playerBytes,'player source');singleBom(templateBytes,'focused template');
  const player=playerBytes.toString('utf8').replace(/^\uFEFF/,''),template=templateBytes.toString('utf8').replace(/^\uFEFF/,'');
  const marker='_root.主角函数.释放主动战技 = function(';
  assert.equal(player.split(marker).length,2,'exactly one actual player release definition');
  const at=player.indexOf(marker),callable='fixtureRelease=function('+player.slice(at+marker.length);
  const method=functionBody(callable,'fixtureRelease');
  const functionAt=at+marker.indexOf('function(');
  assert.equal(player.slice(functionAt,functionAt+method.length),method,'method bytes are copied without rewriting');
  const terminal='trace("FocusedTestRunId sam4-weapons Complete: __FOCUSED_RUN_ID__");';
  assert.equal(template.split(terminal).length,2,'exactly one existing completion marker');
  assert.equal((template.match(/__FOCUSED_RUN_ID__/g)||[]).length,2,'existing run-token contract');
  assert.equal((template.match(/\.runAllTests\(\);/g)||[]).length,6,'existing six-suite template');
  assert.ok(!template.includes('.runAcceptanceWithPlayerRelease('),'input is the unmodified focused template');
  const sourceSha256=digest(playerBytes),methodSha256=digest(method);
  const extension='// R7 isolated full-chain fixture: exact player method, no production timeline initialization.\n'
    +'if (_root.主角函数 == undefined) _root.主角函数 = {};\n'
    +'_root.主角函数.释放主动战技 = '+method+';\n'
    +'trace("[R7_NATIVE_ACCEPTANCE] exact-player-source '+sourceSha256+' method '+methodSha256+'");\n'
    +'if (!'+FQN+'.runAcceptanceWithPlayerRelease()) trace("[TEST_FAIL] R7 actual player acceptance unavailable or failed");\n';
  const generated='\uFEFFimport org.flashNight.arki.unit.Action.Skill.WeaponSkillInputService;\n'
    +template.replace(terminal,extension+terminal);
  singleBom(Buffer.from(generated),'generated native template');
  return {generated,method,sourceSha256,methodSha256};
}
function prepare(options={}) {
  const output=path.resolve(ROOT,options.output||'tmp/issue541-r7-native');
  const relative=path.relative(path.join(ROOT,'tmp'),output);
  assert.ok(relative!==''&&!relative.startsWith('..')&&!path.isAbsolute(relative),'output must be a dedicated child of repository tmp');
  const player=fs.readFileSync(path.join(ROOT,PLAYER)),template=fs.readFileSync(path.join(ROOT,TEMPLATE));
  const built=render(player,template),name='TestLoader.as.template';
  const manifest={schema:'cfn541-r7-native-preparation.v1',
    playerSource:{path:PLAYER,sha256:built.sourceSha256},method:{name:'释放主动战技',sha256:built.methodSha256,bytes:Buffer.byteLength(built.method)},
    originalTemplate:{path:TEMPLATE,sha256:digest(template)},generatedTemplate:{path:name,sha256:digest(built.generated)},
    bareClassImports:['org.flashNight.arki.unit.Action.Skill.WeaponSkillInputService'],
    focusedInputs:Object.fromEntries(FOCUSED_INPUTS.map(file=>[file,digest(fs.readFileSync(path.join(ROOT,file)))])),
    focusedInputScope:'changed fixture/service plus real wheel and its macros; not the complete native publication closure',
    scope:'one isolated TestLoader class graph; exact player method + synthetic actor/input/XPML/real shared cooldown; isolated real CooldownWheel tick/tickAt; explicit inventory/creation and other timer ports',
    nativeCompile:'NOT_RUN',nativeBehavior:'NOT_RUN',nativePerformance:'NOT_RUN',productionSwfChanged:false};
  const files={[name]:built.generated,'manifest.json':JSON.stringify(manifest,null,2)+'\n'};
  if(options.check) {
    for(const [file,expected] of Object.entries(files)) assert.equal(fs.readFileSync(path.join(output,file),'utf8'),expected,'prepared input is current: '+file);
  } else {
    fs.mkdirSync(output,{recursive:true});
    for(const [file,value] of Object.entries(files)) fs.writeFileSync(path.join(output,file),value);
  }
  return {output,manifest,check:options.check===true};
}
if(require.main===module){
  const args=process.argv.slice(2),i=args.indexOf('--output');
  if(i>=0&&(!args[i+1]||args[i+1].startsWith('--')))throw Error('Missing --output value');
  const result=prepare({output:i<0?undefined:args[i+1],check:args.includes('--check')});
  console.log(JSON.stringify(result,null,2));
}
module.exports={ROOT,PLAYER,TEMPLATE,FQN,render,prepare};
