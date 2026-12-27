'use strict';
// No file writes, game process, seed or save access. This fixture covers
// the same role fields as the selector. journey.cjs handles real admission.
const assert=require('node:assert/strict');
const kit=require('./trial.cjs');
const menu=require('./play-series.cjs');
const samples=require('./series-trials.json');
const atlas=require('../../data/gun-atlas/atlas.v1.json').dressups;
const {all,guns}=kit;
assert.equal(all.length,394);
assert.deepEqual(new Set(Object.values(guns).map(t=>t.id)),new Set(Object.keys(atlas)));
assert.equal(new Set(all.map(k=>guns[k].name)).size,337);
assert.equal(all.filter(k=>guns[k].tier).length,57);
const groups=new Set(),used=new Set();
let count=0,dual=0;
function role(spec){
 const blank={0:{3:99},inventory:{装备栏:{},背包:{}},others:{设置:{}}};
 const d=kit.fixture(blank,spec),plan=kit.plan(spec),eq=d.inventory.装备栏;
 const match=(entry,gun)=>{
   assert.equal(entry.name,gun.name);
   assert.equal(entry.value.shot,0);
   assert.equal(entry.value.tier||'',gun.tier);
   assert.deepEqual(entry.value.mods,gun.mods);
   assert.notEqual(entry.value.mods,gun.mods);
 };
 if(plan.long.length)match(eq.长枪,plan.long[0]);
 if(plan.side.length)match(eq.手枪,plan.side[0]);
 if(plan.off){match(eq.手枪2,plan.off);dual++;assert.notEqual(eq.手枪2,eq.手枪);}
 else assert.equal(eq.手枪2,undefined);
 plan.queue.forEach((g,i)=>match(d.inventory.背包[i],g));
 const bag=Object.values(d.inventory.背包);
 assert(bag.length<=50);
 const ammo=new Set(bag.filter(e=>e.value===500).map(e=>e.name));
 for(const key of plan.required)assert(ammo.has(key));
 assert(!ammo.has('金币')&&!ammo.has('K点'));
 count++;
}
for(const sample of samples){
 assert(!groups.has(sample.name));groups.add(sample.name);
 assert(sample.ids.length===new Set(sample.ids).size);
 for(const id of sample.ids)used.add(id);
 role(sample);
}
assert.deepEqual(used,new Set(all));
const pairs=samples.filter(s=>s.name.startsWith('aim-')&&!s.bare);
assert.equal(pairs.length,2);
assert.equal(!!pairs[0].left,!pairs[1].left);
for(const p of pairs){
 assert.deepEqual(p.ids,menu.choose('0').ids);
 assert(p.dual);
}
for(const code of Object.keys(menu.presets)){
 role(menu.choose(code));
 const s=menu.choose('!'+code),p=kit.plan(s);
 for(const t of [...p.long,...p.side,p.off].filter(Boolean))assert.deepEqual(t.mods,[]);
 role(s);
}
assert.equal(Object.keys(kit.inspection).length,10);
for(const [code,set] of Object.entries(kit.inspection)){
 const spec=menu.choose(code),plan=kit.plan(spec);
 const slots=[...plan.long,...plan.side,plan.off].filter(Boolean);
 assert.deepEqual(slots.map(g=>g.mods),set.mods);
 assert(slots.every(g=>!g.tier));
 if(plan.off)assert.notDeepEqual(plan.off.mods,plan.side[0].mods);
 assert.throws(()=>kit.plan({...spec,ids:[spec.ids[0]]}));
}
for(const id of all){
 const g=guns[id];assert.equal(id,all[g.n-1]);assert(atlas[g.id].identity.items.includes(g.name));
 const x=String(g.n).padStart(3,'0');
 const choice=menu.choose(x);assert.deepEqual(choice.ids,[id]);role(choice);
 if(g.slot==='手枪'){
   const pair=menu.choose(x+'+'+x);assert.equal(pair.off,id);role(pair);
 }
}
assert.deepEqual(kit.plan(menu.choose('!021')).long[0].mods,[]);
assert.deepEqual(kit.plan(menu.choose('021')).long[0].mods,['KM型消声器']);
assert.equal(menu.choose('395'),null);
assert.equal(menu.choose('1+1'),null);
assert.equal(menu.choose('1+2+3+4'),null);
console.log('Gun kits PASS',JSON.stringify({groups:groups.size,items:used.size,fixtures:count,dual}));
