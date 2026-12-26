'use strict';
// Read-only definitions. Call fixture only on a new, guarded test-slot clone.
const assert=require('node:assert/strict');
const library=require('./series.json').profiles;
const original=require('./pilot-sources.json');
const batch=require('./batch32.json').profiles;
const atlas=require('../../data/gun-atlas/atlas.v1.json').dressups;
const accepted={
  '枪-长枪-M4A1':['突击型光学瞄具','战术握把','KM型消声器'],
  '枪-长枪-M4A1狱火':['战术鱼骨零件','战术手电','战术握把'],
  '枪-长枪-AK47':['战术鱼骨零件','镭射瞄准具','M203榴弹发射器'],
  '枪-手枪-Glock 18':['加长弹匣','KM型消声器'],
  '枪-手枪-P90':['透镜','加长弹匣'],
  '枪-长枪-M249':['水冷机构','突击型光学瞄具'],
  '枪-手枪-Mossberg500':['霰弹枪口收束器','加长弹匣']
};
const all=[...Object.keys(original),...Object.keys(batch),...Object.keys(library)];
const guns=Object.fromEntries(all.map((id,i)=>{
  const g=atlas[id], r=library[id]||batch[id]||{}, a=g.identity, d=g.gameplayFlags;
  const mods=accepted[id]||r.sampleMods||[];
  return [id,{id,n:i+1,name:a.primaryItem,label:a.primaryDisplayName,slot:a.slotUse,mods,
    tier:r.tier||(id==='枪-长枪-M4A1狱火'?'狱火':''),
    library:r.library||g.provenance.swf,roundGate:d.reloadType==="tube",ammo:d.clipname,capacity:d.capacity,interval:+d.interval,mode:r.mechanism||g.classification.reloadFamilyId,
    auto:d.singleshoot!=='true',noDrop:!!r.noDrop||id.endsWith('Mossberg500'),native:!!r.nativeBore,flash:d.muzzle}];
}));
// Eight secondary item records share a base appearance but not necessarily
// the same ammunition, firing cadence or display name.
const variants=require('./trial-aliases.json');
for(const [id,row] of Object.entries(variants)){
  assert(atlas[row.id].identity.items.includes(row.name)&&row.slot===guns[row.id].slot);
  all.push(id);guns[id]={...guns[row.id],...row,n:all.length};
}
function plan(spec){
  const pick=id=>{
    assert(Object.hasOwn(guns,id),'unknown '+id);
    return spec.bare ? {...guns[id],mods:[]} : guns[id];
  };
  const rows=spec.ids.map(pick);
  assert(rows.length>0&&rows.length<=16);
  const long=rows.filter(r=>r.slot==='长枪'),side=rows.filter(r=>r.slot==='手枪');
  const queue=[...long.slice(1),...side.slice(1)];
  const off=spec.off ? pick(spec.off) : spec.dual?side[0]:null;
  if(spec.off)assert(off&&off.slot==='手枪'&&side.length);
  if(off)assert(side.length===1);
  const required=new Set([...rows,off].filter(Boolean).map(g=>g.ammo).filter(s=>s&&!['无','K点','金币'].includes(s)));
  if(rows.some(g=>g.mods.includes('M203榴弹发射器')))required.add('榴弹弹药');
  assert(queue.length+required.size<=48);
  return {long,side,off,queue,required};
}
function fixture(d,spec){
  assert.equal(d[0][3],99);
  const rack=plan(spec),t=Date.now();
  const item=g=>({name:g.name,value:{level:1,shot:0,reloadCount:0,mods:g.mods.slice(),...(g.tier?{tier:g.tier,certUnlocked:true,certKills:400}:{}),
    ...(g.mods.includes('M203榴弹发射器')?{subweaponShot:0,subweaponReloadCount:0}:{})},lastUpdate:t});
  const eq=d.inventory.装备栏;
  for(const [slot,g] of [['长枪',rack.long[0]],['手枪',rack.side[0]],['手枪2',rack.off]]){
    if(g)eq[slot]=item(g);else delete eq[slot];
  }
  // One reserve weapon of the other class permits mode-switch regression.
  if(!eq.长枪)eq.长枪=item(guns['枪-长枪-M4A1']);
  if(!eq.手枪)eq.手枪=item(guns['枪-手枪-Glock 18']);
  const bag={};let i=0;
  for(const g of rack.queue)bag[i++]=item(g);
  for(const label of new Set([...rack.required,'突击步枪通用弹药','手枪通用弹药']))bag[i++]={name:label,value:500,lastUpdate:t};
  assert(i<=50);
  d.inventory.背包=bag;
  Object.assign(d.others.设置,{是否视觉元素:true,暂停昼夜系统:true,basicZoomScale:1});
  return d;
}
module.exports={all,guns,plan,fixture};
