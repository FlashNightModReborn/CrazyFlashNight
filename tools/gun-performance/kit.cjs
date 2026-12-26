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
function fixture(d, group){
  const which=Number(group)-1;
  assert(Number.isInteger(which)&&loadouts[which]&&d[0][3]===99);
  const now=Date.now();
  const item=([name,mods,tier])=>({name,value:{level:1,shot:0,reloadCount:0,mods:mods.slice(),
    ...(tier?{tier,certUnlocked:true,certKills:400}:{}),
    ...(mods.includes('M203榴弹发射器')?{subweaponShot:0,subweaponReloadCount:0}:{})},lastUpdate:now});
  const e=d.inventory.装备栏;
  const [rifle,side,off]=loadouts[which];
  e.长枪=item(rifle); e.手枪=item(side);
  if(off)e.手枪2=item(off);else delete e.手枪2;
  const pack={}; let n=0;
  for(let i=0;i<loadouts.length;i++)if(i!==which)for(const spec of loadouts[i].slice(0,2))pack[n++]=item(spec);
  for(const name of ['突击步枪通用弹药','手枪通用弹药','冲锋枪通用弹药','机枪通用弹药','12号霰弹弹药','能量电池','榴弹弹药']){
    pack[n++]={name,value:500,lastUpdate:now};
  }
  d.inventory.背包=pack;
  d.others.设置.是否视觉元素=true;
  d.others.设置.暂停昼夜系统=true;
  d.others.设置.basicZoomScale=1;
  return d;
}
module.exports={fixture,loadouts};
