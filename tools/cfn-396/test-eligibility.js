'use strict';
// Fixed gameplay decisions are checked against independently read command XML;
// this does not treat a disabled feature or an unlearned skill as "no command".
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {ROOT,createRuntime}=require('./as2-source-runtime');
const r=createRuntime();
for(const name of ['BladeCombo','FistCombo','ComboEligibility'])r.load('scripts/类定义/org/flashNight/arki/unit/Action/Skill/'+name+'.as');
const E=r.context.ComboEligibility,files=['barehand.xml','player_cold_skill.xml','cold_arms_weapon.xml','light_weapon.xml','heavy_weapon.xml'];
const excluded=new Set(['诛杀步','后撤步','见切','疾影后撤','交叠','重架','微风拂柳']);
let checks=0;const rows=[],commandSources=[];
const equal=(a,b,m)=>{assert.equal(a,b,m);checks++;};
for(const file of files){
  const bytes=fs.readFileSync(path.join(ROOT,'data/inputCommand',file));
  commandSources.push({path:'data/inputCommand/'+file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
  const xml=bytes.toString('utf8').replace(/<!--[\s\S]*?-->/g,'');
  const matches=[...xml.matchAll(/<Command\b([^>]*)>([\s\S]*?)<\/Command>/g)];
  assert.ok(matches.length,'expected actual command entries in '+file);
  for(const match of matches){
    const attr=Object.fromEntries([...match[1].matchAll(/(\w+)="([^"]*)"/g)].map(a=>[a[1],a[2]]));
    const expected=excluded.has(attr.name)?'':file==='barehand.xml'?'fist':'blade';
    equal(E.hasNativeCommand(attr.name),true,'intrinsic command '+attr.name);
    equal(E.commandStyle(attr.name),expected,'command classification '+attr.name);
    equal(E.commandStyle(attr.action),expected,'action alias classification '+attr.action);
    equal(E.shortcutStyle(attr.name),'','native command excluded from shortcut '+attr.name);
    rows.push({file,name:attr.name,action:attr.action,style:expected||'excluded'});
  }
}
for(const name of ['地震','升龙拳']){equal(E.hasNativeCommand(name),false,'confirmed no command '+name);equal(E.shortcutStyle(name),'fist','explicit ordinary-output shortcut '+name);}
for(const name of ['龙吼','小跳','闪现','兴奋剂','铁布衫','未知技能','toString','constructor','__proto__','']){
  equal(E.commandStyle(name),'','not an approved command '+name);equal(E.shortcutStyle(name),'','not an approved shortcut '+name);
  equal(E.detonationStyle(name),'','not an authorized detonation '+name);
}
for(const name of ['龙斩','六连','空间斩']){equal(E.detonationStyle(name),'blade',name+' exact blade explosion');equal(E.commandStyle(name),'','finisher not ordinary command');equal(E.shortcutStyle(name),'','finisher not ordinary shortcut');}
for(const name of ['龟派气功','径庭拳/黑闪','径庭拳','黑闪','一瞬千击','觉醒震地']){equal(E.detonationStyle(name),'fist',name+' exact fist explosion');equal(E.commandStyle(name),'','finisher not ordinary command');equal(E.shortcutStyle(name),'','finisher not ordinary shortcut');}
equal(E.canonicalName('能量喷泉1段'),'能量喷泉','energy fountain alias');equal(E.canonicalName('气功波'),'气动波','air wave alias');
// Eligibility remains a fixed skill fact. Unit settings are intentionally not
// passed to these APIs; all policy/learning/resource gates remain at release.
const unit=r.unit();r.context.FistCombo.record(unit,'A');r.context.FistCombo.record(unit,'B');unit.buffManager.update(23);
const combo=r.context.FistCombo.getCurrent(unit),snapshot={count:combo.count,u:combo.streak,first:combo.first,remaining:combo.getPrimaryTimer().getRemaining()};
for(const skill of ['小跳','闪现','铁布衫','未知技能']){
  if(E.commandStyle(skill)==='fist'||E.shortcutStyle(skill)==='fist')r.context.FistCombo.record(unit,skill);
  equal(r.context.FistCombo.getCurrent(unit),combo,'excluded action preserves instance');equal(combo.count,snapshot.count,'excluded count');
  equal(combo.streak,snapshot.u,'excluded suffix');equal(combo.first,snapshot.first,'excluded history');equal(combo.getPrimaryTimer().getRemaining(),snapshot.remaining,'excluded deadline');
}
unit.buffManager.destroy();
const report={kind:'production-source-eligibility-versus-command-XML',checks,commands:rows.length,
  distinctCommandNames:new Set(rows.map(row=>row.name)).size,commandSources,
  styles:rows.reduce((all,row)=>(all[row.style]=(all[row.style]||0)+1,all),{}),rows,
  nativeAVM1:false,limitations:['Release MP/CD/input gates are tested separately; this is the stable classification contract.'],sources:r.sources};
const idx=process.argv.indexOf('--output');if(idx>=0){const output=path.resolve(process.argv[idx+1]);fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(report,null,2));
