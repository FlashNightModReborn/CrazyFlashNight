'use strict';
// Narrow fixture. The caller passes only a fresh copy of an existing agent seed.
const assert=require('node:assert/strict');
const loadouts=[
  [['M4A1',['突击型光学瞄具','战术握把','KM型消声器']], ['Glock 18',['加长弹匣','KM型消声器']]],
  [['AK47',['战术鱼骨零件','镭射瞄准具','M203榴弹发射器']], ['P90',['透镜','加长弹匣']]],
  [['M249',['水冷机构','突击型光学瞄具']],['Mossberg500',['霰弹枪口收束器','加长弹匣']]],
  [['M4A1',['战术鱼骨零件','战术手电','战术握把'],'狱火'],['Glock 18',['加长弹匣']],['Glock 18',['KM型消声器']]],
  [['M4A1',[]],['P90',['透镜','加长弹匣']],['Mossberg500',['霰弹枪口收束器']]],
];
// Keep the accepted groups 1–5 for comparison. Each further group gives
// three long guns and a matched pair. Use the same specs for UI and tests.
const batch=require('./batch32.json');
const keys=batch.waves.flat();
const long=keys.filter(k=>k.startsWith('枪-长枪-'));
const sidearms=keys.filter(k=>k.startsWith('枪-手枪-'));
assert.equal(new Set(keys).size,32);assert.equal(long.length,24);assert.equal(sidearms.length,8);
const spec=k=>[k.slice(5),batch.profiles[k].sampleMods.slice()];
const racks=sidearms.map((side,i)=>({rifles:long.slice(i*3,i*3+3).map(spec),side:spec(side)}));
for(const r of racks)loadouts.push([r.rifles[0],r.side,r.side]);
function select(group,setting=1){
  assert(Number.isInteger(setting)&&setting>=1&&setting<=6);
  if(group<=5){assert.equal(setting,1);return loadouts[group-1];}
  const rack=racks[group-6];
  const result=[rack.rifles[(setting-1)%3],rack.side];
  if(setting<=3)result.push(rack.side);
  return result;
}
function fixture(d, group, setting=1){
  const which=Number(group)-1;
  assert(Number.isInteger(which)&&loadouts[which]&&d[0][3]===99);
  const now=Date.now();
  const item=([name,mods,tier])=>({name,value:{level:1,shot:0,reloadCount:0,mods:mods.slice(),
    ...(tier?{tier,certUnlocked:true,certKills:400}:{}),
    ...(mods.includes('M203榴弹发射器')?{subweaponShot:0,subweaponReloadCount:0}:{})},lastUpdate:now});
  const e=d.inventory.装备栏;
  const [rifle,side,off]=select(group,setting);
  e.长枪=item(rifle); e.手枪=item(side);
  if(off)e.手枪2=item(off);else delete e.手枪2;
  const pack={}; let n=0;
  if(group<=5){
    for(let i=0;i<5;i++)if(i!==which)for(const entry of loadouts[i].slice(0,2))pack[n++]=item(entry);
  }else{
    for(const gun of racks[group-6].rifles)if(gun!==rifle)pack[n++]=item(gun);
    if(!off)pack[n++]=item(side);
  }
  for(const name of ['突击步枪通用弹药','手枪通用弹药','冲锋枪通用弹药','机枪通用弹药','12号霰弹弹药','能量电池','榴弹弹药','冲锋枪达姆弹弹药','狙击步枪通用弹药','00号鹿弹']){
    pack[n++]={name,value:500,lastUpdate:now};
  }
  d.inventory.背包=pack;
  d.others.设置.是否视觉元素=true;
  d.others.设置.暂停昼夜系统=true;
  d.others.设置.basicZoomScale=1;
  return d;
}
module.exports={fixture,loadouts,select,racks};
