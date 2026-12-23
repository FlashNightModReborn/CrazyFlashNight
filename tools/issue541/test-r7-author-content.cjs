'use strict';
// R7: current author inputs, fixed independent fixtures, and targeted source mutants.
// Native display/audio remains an explicit port; this does not sign AVM1 behavior.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vm=require('node:vm'),cp=require('node:child_process'),{createRequire}=require('node:module');
const crypto=require('node:crypto');
const {ROOT}=require('../issue462/as2-runtime.cjs');
const a24=require('../tests/issue462-xpml-a24.cjs');
const {runtime,readSbcItem,FIXED_STAGE_PARAMS}=require('../tests/issue462-sbc.cjs');
const {gameplay}=require('./test-sbc.cjs');
const OLD='2a1f5239c930559e7883c95ef30dea3ab518cbc0';
let assertions=0;const observations=[];
function eq(a,b,label){assert.deepEqual(a,b,label);assertions++;}
function ok(value,label){assert.ok(value,label);assertions++;}
function near(a,b,label){ok(Math.abs(a-b)<1e-6,label+': '+a+' / '+b);}
function test(name,fn){const detail=fn();observations.push({name,status:'PASS',...(detail||{})});console.log('PASS '+name);}
function replaceOne(file,before,after){
 let edits=0;
 const transform=(source,relative)=>{
  if(!relative.endsWith(file))return source;
  assert.equal(source.split(before).length-1,1,'unique mutant site '+file);
  edits++;return source.replace(before,after);
 };
 transform.edits=()=>edits;return transform;
}
function rejected(name,transform,oracle){
 let failure;
 try{oracle(transform);}catch(error){if(!(error instanceof assert.AssertionError))throw error;failure=error.message;}
 ok(transform.edits()>0&&failure,name+' actually mutates production and is rejected');
 return {name,failure};
}
function currentAudioDurations(){
 const spec=JSON.parse(fs.readFileSync(path.join(ROOT,'tools/issue541/audio-sources.json'),'utf8'));
 const rows=Array.isArray(spec)?spec:spec.sounds;
 assert.ok(Array.isArray(rows),'current sound input list');
 const durations={};
 for(const row of rows){
  const b=fs.readFileSync(path.join(ROOT,row.path));assert.equal(b.toString('ascii',0,4),'RIFF');
  let rate,align,size;
  for(let i=12;i+8<=b.length;){const name=b.toString('ascii',i,i+4),n=b.readUInt32LE(i+4);
   if(name==='fmt '){rate=b.readUInt32LE(i+12);align=b.readUInt16LE(i+20);}
   if(name==='data')size=n;i+=8+n+(n&1);
  }
  assert.ok(rate>0&&align>0&&size>0);durations[row.linkage]=size/align/rate*1000;
 }
 return durations;
}
function hpRelations(transform){
 const current=readSbcItem(),h=runtime(null,transform,{stageParams:current.params,fixedPolicy:false}),p=h.c.Sam4PierceDetonate;
 // These are author policy inputs, sampled before invoking any decision function.
 const policy={hpBase:p.SBC_PIERCE_HP_BASE,elite:Array.from(p.SBC_ELITE_LIMIT_MULT),
  normal:Array.from(p.SBC_NORMAL_LIMIT_MULT),giant:Array.from(p.SBC_GIANT_LIMIT_MULT),bonus:p.SBC_PIERCE_POWER_MULTIPLIER};
 const rows=[];
 const powers=[...new Set([current.data.power,9000,18000,27000])];
 for(const power of powers)for(const stage of [1,2,3]){
  const authored=readSbcItem(current.xml.replace(/(<power>)[^<]+/,(_,prefix)=>prefix+power));
  eq(authored.data.power,power,'nondefault power is parsed from editable item XML');
  const b=h.projectile(stage,{子弹威力:authored.data.power}),base=Math.round(authored.data.power*authored.params['stage'+stage+'PowerMult']);
  eq(b.__sam4BasePower,base,'item power times authored charge multiplier enters damage snapshot');
  for(const kind of ['elite','normal','giant']){
   const mult=policy[kind][stage],threshold=policy.hpBase*mult;
   const target=hp=>h.target({__mercArenaOpponent:false,兵种:'敌人-普通',hp_min:hp,
    魔法抗性:kind==='elite'?{精英:1}:kind==='giant'?{巨体:40}:{}});
   const edge=target(threshold),over=target(threshold+1),expected=kind!=='giant'||mult>0;
   eq(p.canSbcPierceTarget(edge,stage),expected,'exact policy HP boundary independent of item '+power+'/'+stage+'/'+kind);
   eq(p.canSbcPierceTarget(over,stage),false,'over HP policy boundary rejected');
   const projection=b.命中前伤害参数函数.call(b,edge);
   near(projection.子弹威力,base*(expected?policy.bonus:1),'pre-hit damage uses item power; threshold remains separate');
  }
  rows.push({power,stage,damageBase:base});
 }
 // Independent nondefault policy fixture catches accidental coupling of two same-valued constants.
 p.SBC_PIERCE_HP_BASE=9000;p.SBC_DAMAGE_FALLBACK=7777;p.SBC_ELITE_LIMIT_MULT=[0,.8,1.4,2.1];
 const edge={hp_min:12600,兵种:'敌人-普通',魔法抗性:{精英:1}};
 eq(p.canSbcPierceTarget(edge,2),true,'independent HP fixture exact12600');
 edge.hp_min=12601;eq(p.canSbcPierceTarget(edge,2),false,'independent HP fixture over12600');
 const broken=h.projectile(2,{子弹威力:NaN});eq(broken.__sam4BasePower,15554,'invalid damage fallback uses7777; HP policy9000 is unrelated');
 return {policyInputs:policy,currentXmlPower:current.data.power,variants:rows};
}
function controllerVariant(config,transform){
 const h=runtime(null,transform,{stageParams:config.params,fixedPolicy:false}),t=gameplay(h);
 const u=t.fixture(true,6,0,config.params),frames=[];
 const sink=h.r.子弹区域shoot传递;
 h.r.子弹区域shoot传递=function(prop,receipt){frames.push(h.r.server.gameFrame);return sink(prop,receipt);};
 const data=config.data;
 Object.assign(u.man.子弹属性,{子弹威力:data.power,声音:data.sound,发射效果:data.muzzle});
 u.长枪属性.interval=data.interval;u.man.射击速度=data.interval;
 u._x=100;u._y=40;
 const skin=u.长枪_引用,muzzle=skin.枪口位置;
 skin._rotation=config.angle;skin._xscale=skin._yscale=config.scale;
 muzzle._x=config.muzzle[0];muzzle._y=config.muzzle[1];
 const original={...u.man.子弹属性};
 const stage2=Math.max(2,Math.ceil(config.params.stage2Frames)),stage3=Math.max(stage2+1,Math.ceil(config.params.stage3Frames));
 t.press(u,false);t.ticks(u,stage2-2);
 eq(t.shots.length,0,'no commit before authored second threshold');
 eq(u.__sam4SbcCannon.chargeStage,1,'before stage2 stays stage1');
 t.ticks(u,1);eq(u.__sam4SbcCannon.chargeStage,2,'stage2 threshold inclusive');
 t.ticks(u,stage3-stage2-1);eq(t.shots.length,0,'held charge before stage3 does not emit');
 t.ticks(u,1);eq([t.shots.length,u.长枪.value.shot],[1,1],'full charge accepted once');
 const shot=t.shots[0],angle=config.angle*Math.PI/180,scale=config.scale/100;
 near(shot.shootX,100+scale*(config.muzzle[0]*Math.cos(angle)-config.muzzle[1]*Math.sin(angle)),'current muzzle basis X');
 near(shot.shootY,40+scale*(config.muzzle[0]*Math.sin(angle)+config.muzzle[1]*Math.cos(angle)),'current muzzle basis Y');
 eq([shot.samChargeStage,shot.子弹威力,shot.子弹速度,shot.sam4PierceLimit,shot.sam4TimeoutMs],
  [3,Math.round(data.power*config.params.stage3PowerMult),config.params.stage3Velocity,
   Math.floor(config.params.stage3PierceLimit),config.params.stage3TimeoutMs],'authored stage payload follows inputs');
 eq([shot.声音,shot.发射效果],[data.sound,data.muzzle],'authored firing sound and effect preserved');
 eq(u.man.子弹属性.子弹威力,original.子弹威力,'template power is not multiplied in place');
 eq([muzzle._x,muzzle._y],[...config.muzzle],'real authored muzzle not rewritten');
 const firstFrame=frames[0],minimum=Math.max(stage3,Math.ceil(data.interval*30/1000));
 for(let n=0;n<minimum-1;n++)t.ticks(u,1);
 eq(frames.length,1,'configured charge/cadence prevents an early next shot');
 t.ticks(u,2);eq(frames.length,2,'held key produces next charged shot at cadence boundary');
 ok(frames[1]-firstFrame>=minimum&&frames[1]-firstFrame<=minimum+1,'effective-frame cadence bounded by one scheduler observation');
 t.ticks(u,1);t.release(u);t.ticks(u,stage3+2);
 eq([t.shots.length,u.长枪.value.shot],[2,2],'release cancels same-press recharge without a stage1 shot');
 t.closeFixture();ok(h.nativeSounds.every(s=>!s.playing),'all configured charge voices stop on owner cleanup');
 return {name:config.name,stage2,stage3,interval:data.interval,frames};
}
function audioVariant(duration,transform){
 const h=runtime(null,transform,{soundDurations:{Sam4CannonChargeFull:duration*1.7,Sam4CannonRollLoop:duration}});
 const v=new h.c.Sam4SbcSoundVoice(h.shooter,'Sam4CannonRollLoop',true,1);
 ok(v.start(),'nondefault current-duration loop starts');eq(v.getDuration(),duration,'duration getter uses attached source');
 const sound=h.nativeSounds.at(-1);
 for(const offset of [duration*2.375,duration*2]){
  sound.position=offset;v.setPaused(true);near(v.getPosition(),offset,'pause captures actual position');
  v.setPaused(false);near(sound.starts.at(-1).seconds,(offset%duration)/1000,'resume normalizes loop phase then converts milliseconds to seconds');
 }
 v.stop();eq(sound.playing,false,'short/long loop can really stop');v.dispose();
 const missing=runtime(null,null,{soundDurations:{}}),absent=new missing.c.Sam4SbcSoundVoice(missing.shooter,'Sam4CannonRollLoop',true,1);
 ok(!absent.start()&&absent.getFailure().includes('missing_sound_linkage'),'missing linkage is visible and cannot revive old carrier');
 return duration;
}
function historicalFailure(relative,oracle,readOverride){
 // Reproduces one historical author-value assertion with today's fixture dependencies.
 // This is not a full historical runtime replay; the version-bound history suites
 // retain their separate, frozen source/input provenance.
 const source=cp.execFileSync('git',['show',OLD+':'+relative],{cwd:ROOT,encoding:'utf8'});
 const filename=path.join(ROOT,relative),required=createRequire(filename),m={exports:{}};
 const reader={...fs,readFileSync(file,...args){const out=fs.readFileSync(file,...args);return readOverride(String(file),out);}};
 const fn=vm.runInThisContext('(function(require,module,exports,__filename,__dirname){'+source+'\n})',{filename:relative+'@'+OLD});
 fn(name=>name==='node:fs'?reader:required(name),m,m.exports,filename,path.dirname(filename));
 let error;try{oracle(m.exports);}catch(e){if(!(e instanceof assert.AssertionError))throw e;error=e.message;}
 ok(error,'frozen author lock is reproduced, not inferred from source text');return error;
}
function run(){
 test('A24 XML author matrix and real execution thresholds',()=>{
  const before=a24.getAssertions(),first=a24.observations.length;a24.runA24();
  const matrix=a24.observations.slice(first).find(o=>o.authorVariants);
  assert.ok(matrix,'author matrix is recorded as actual observations');
  return {nestedAssertions:a24.getAssertions()-before,...matrix};
 });
 test('SBC item damage and target HP policy have independent sources',()=>hpRelations());
 const current=readSbcItem();
 const configs=[
  {name:'current XML',params:current.params,data:current.data,muzzle:[29,-13],angle:17,scale:75},
  {name:'short charge / slow cadence',params:{...current.params,stage2Frames:2,stage3Frames:4,stage3PowerMult:2.7,stage3Velocity:37,stage3PierceLimit:11,stage3TimeoutMs:1700},data:{...current.data,power:9100,interval:400,sound:'Cannon_Projectile_Impact_1.wav',muzzle:'火箭枪火'},muzzle:[-21,19],angle:-31,scale:110},
  {name:'fractional charge / nondefault cadence',params:{...current.params,stage2Frames:4.2,stage3Frames:9.2,stage3PowerMult:1.75,stage3Velocity:22,stage3PierceLimit:7,stage3TimeoutMs:2100},data:{...current.data,power:17200,interval:113},muzzle:[58,7],angle:41,scale:90}
 ];
 test('SBC nondefault charge/cadence/muzzle/sound, held recharge and release semantics',()=>({variants:configs.map(x=>controllerVariant(x))}));
 test('SBC nondefault charge still aborts on pause and ownership replacement',()=>{
  const rows=[];for(const mode of ['pause','equipment','world']){
   const h=runtime(),t=gameplay(h),u=t.fixture(true,3,0,{...FIXED_STAGE_PARAMS,stage2Frames:3,stage3Frames:8});
   t.press(u,false);t.ticks(u,2);
   if(mode==='pause')h.r.暂停=true;
   if(mode==='equipment')u.长枪={value:{shot:0}};
   if(mode==='world')h.r.gameworld.__stageReturnWorldIdentity={};
   for(let n=0;n<20&&u.__sam4SbcCannon;n++)t.ticks(u,1);
   eq(t.shots.length,0,mode+' cancels without fire');
   ok(h.nativeSounds.every(s=>!s.playing),mode+' stops charge audio without a release shot');t.closeFixture();rows.push(mode);
  }return {aborts:rows};
 });
 test('Current and nondefault local sound durations preserve pause/stop units',()=>({current:currentAudioDurations(),durations:[...new Set([...Object.values(currentAudioDurations()),20,53,1250,3500])].map(x=>audioVariant(x))}));
 test('Native audio fixture accepts a zero final loop phase after observed progress',()=>{
  const h=runtime(null,null,{soundDurations:{Sam4CannonChargeFull:70,Sam4CannonRollLoop:50}}),t=gameplay(h);
  ok(t.beginNativeAudioProbe(h.shooter),'short valid audio probe begins');
  for(let n=1;n<=18;n++){
   for(const sound of h.nativeSounds)if(sound.playing)sound.position=n===18?0:(sound.position+1000/30)%sound.duration;
   t.nativeAudioProbe.driver.onEnterFrame();
  }
  ok(h.rt.logs.some(s=>/SBC541_NATIVE_AUDIO: 7\/7 passed, 0 failed/.test(s)),'window observed progress; final zero is valid');
  return {native:'NOT_RUN',sourcePort:'PASS'};
 });
 test('Independent source mutations fail author relation oracles',()=>{
  const mutants=[];
  mutants.push(rejected('KM addition instead of max',replaceOne('PropertyOperators.as',': Math.max(propVal, mergeVal);',': propVal + mergeVal;'),x=>a24.runA24(x)));
  mutants.push(rejected('explicit zero ignored',replaceOne('ShootInitCore.as','if (extraParams[sKey] !== undefined) {','if (extraParams[sKey]) {'),x=>a24.runA24(x)));
  mutants.push(rejected('HP threshold accidentally tied to damage fallback',replaceOne('Sam4PierceDetonate.as','SBC_PIERCE_HP_BASE * SBC_ELITE_LIMIT_MULT[s]','SBC_DAMAGE_FALLBACK * SBC_ELITE_LIMIT_MULT[s]'),hpRelations));
  mutants.push(rejected('charge mutates shared template',replaceOne('Sam4SbcCannonController.as','var shot:Object = _root.对象浅拷贝(props);','var shot:Object = props;'),x=>controllerVariant(configs[1],x)));
  mutants.push(rejected('audio milliseconds passed as seconds',replaceOne('Sam4SbcSoundVoice.as','sound.start(offset / 1000,','sound.start(offset,'),x=>audioVariant(53,x)));
  return {mutants};
 });
 if(process.argv.includes('--candidate-only'))observations.push({name:'old author locks',status:'SKIPPED_HISTORY',ref:OLD});
 else test('Original candidate rejects legal author values before reaching behavior checks',()=>{
  const a24Failure=historicalFailure('tools/tests/issue462-xpml-a24.cjs',m=>m.runA24(),(file,out)=>{
   if(!file.endsWith('武器_长枪_狙击步枪.xml'))return out;
   return out.replace(/(<name>A-24 毁灭者<\/name>[\s\S]*?<slay>)[^<]+/,'$15');
  });
  ok(a24Failure.includes('authoritative data unchanged'),'original A24 failure is the exact fixed-value assertion');
  const sbcFailure=historicalFailure('tools/tests/issue462-sbc.cjs',m=>m.run(),(file,out)=>{
   if(!file.endsWith('武器_长枪_发射器.xml'))return out;
   return out.replace(/(<name>SBC 大炮<\/name>[\s\S]*?<power>)[^<]+/,(_,prefix)=>prefix+'9000');
  });
  ok(sbcFailure.includes('SBC item base power is 13500 for threshold authority'),'original SBC failure is the exact miscoupled author-value assertion');
  return {ref:OLD,a24XmlSlay:5,a24Failure,sbcXmlPower:9000,sbcFailure,
   scope:'historical assertion reproduction only; current fixture dependencies, not full historical replay'};
 });
 const files=['tools/issue541/test-r7-author-content.cjs','tools/tests/issue462-xpml-a24.cjs','tools/tests/issue462-sbc.cjs',
  'data/items/武器_长枪_发射器.xml','data/items/武器_长枪_狙击步枪.xml','tools/issue541/audio-sources.json'];
 const result={suite:'issue541-r7-author-content',status:'PASS',assertions,observations,native:'NOT_RUN',
  boundary:'production AS2 source execution with declared Flash display/audio ports; no native claim',
  inputs:files.map(p=>({path:p,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,p))).digest('hex')}))};
 console.log(JSON.stringify(result,null,2));return result;
}
if(require.main===module)run();
module.exports={run,hpRelations,controllerVariant,audioVariant,currentAudioDurations};
