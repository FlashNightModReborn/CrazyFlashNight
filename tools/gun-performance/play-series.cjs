'use strict';
// Human play only. Never opens the agent bus or sends input to an existing game.
const fs=require('node:fs'), readline=require('node:readline'), assert=require('node:assert/strict');
const {open}=require('./open-pilot.cjs');
const kit=require('./trial.cjs');
const {all,guns}=kit;
const display=g=>g.label+(g.tier?' · '+g.tier:'');
const title=id=>String(guns[id].n).padStart(3,'0')+' '+display(guns[id]);
// Numbered gun selections keep the original blade from the isolated seed.
// Only these explicit presets also equip a matching blade.
const bladeKits={
  S1:['大剑',[418,420,421,407,411,410]],
  S2:['匕首',[425,419,422,424,408]],
  S3:['大剑',[413,414,415,416,417,423,409,412]],
  S4:['匕首',[418,407],412]
};
const presets={
  V4:['R4 肩扛主验　M202、M202FLASH、RPG7V2、PF98A、双 P99改','M202火箭发射器|M202FLASH|RPG7V2|PF98A|WaltherP99C',true],
  V5:['R4 肩扛校准　NLAW、RPG、RPG28、FIM92、反坦克炮','NLAW|RPG|RPG28|战术版FIM92|反坦克炮'],
  V6:['R4 大型发射器　M3、FSC7、FM92、AMML3、RShG4','M3 Rocket Launcher|FSC7|FM92刺弹炮|AMML3|RShG4'],
  V7:['R4 原生展开　王国、RShG4Я、两款 XPML21','王国毁灭者|RShG4Я|Antigravity-XPML21|Antigravity-XPML21制导'],
  V:['R3 对照　双 P99改、M202、725、M16战术版、M4A1战术版','M202火箭发射器|勃朗宁725双管霰弹枪|M4A1改|M4A1战术版|WaltherP99C',true],
  V1:['折管同族　725、DBH、单管步枪、M79、Webley','勃朗宁725双管霰弹枪|DBHshotgun|单管步枪|M79式榴弹发射器|Webley'],
  V2:['肩托对照　两款 M202、PF98A、王国与双 P99改','M202火箭发射器|M202FLASH|PF98A|王国毁灭者|WaltherP99C',true],
  R:['外置版重点　M134、98k、M202、M79，MAC10sil、EXS、蒸汽、Glock','M134|毛瑟98k|M202火箭发射器|M79式榴弹发射器|MAC10sil|OPDW17EXS|爆炎蒸汽|Glock 18'],
  R1:['持枪与原生发射　王国、SBC、PF98A、M202','王国毁灭者|Antigravity-SBC大炮|PF98A|M202火箭发射器|M1911'],
  R2:['混合双持与末弹　MAC10sil + Glock，EXL 和 M4','OPDW17EXL|M4A1|MAC10sil','Glock 18'],
  R3:['手动机构与弹链　Marlin、温切斯特、98k、M249','Marlin1895|牛仔的温切斯特|毛瑟98k|M249|XM556-H-Stinger|爆炎蒸汽'],
  R4:['前后装填　RPG、FSC7、M202FLASH、战术 FIM92','RPG|FSC7|M202FLASH|战术版FIM92|P90'],
  R5:['转管与弹壳　XM214、XM556、XM25、M79','XM214-CageFrame|XM556|XM25|M79式榴弹发射器|战术版MGL|MP7'],
  X:['八款重点　M134、98k、RPG、M4、Origin12、P90、MP40、M1911','M134|毛瑟98k|RPG|M4A1|Origin12|P90|MP40|M1911'],
  Y:['双持交接　双 MP40、M249、毛瑟 98k','M249|毛瑟98k|MP40',true],
  Z:['上置供弹　双 P90、P50 同族对照见 M3','M4A1|P90',true],
  '0':['枪口复查　M1A1、MP40、勇士和双 P99 改','M1A1SMG|MP40BLACK|PP1901|WaltherP99C',true],
  A:['持续射击　M249、AK74、M16A1 和双 Glock','M249|AK74|M16A1|Glock 18',true],
  B:['无托和上置　AUG、ZB-26、FAMAS、P90','AUG|ZB-26|FAMAS|P90'],
  C:['转轮和折开　Six12、双管、韦森、Webley','Six12-Matryoshka|DBHshotgun|韦森686|Webley|鲁格LCR'],
  D:['泵动和杠杆　雷明登、温切斯特、Mossberg','雷明登870|牛仔的温切斯特|XM1014|Mossberg500'],
  E:['狙击和鼓匣　AWP、M14 墨冰、PPSh41、M1911','AWP|M14墨冰|PPSh41|M1911'],
  F:['腰侧装填　双 M1911、M4A1 狱火','M4A1狱火|M1911',true],
  G:['前置弹匣　双 Origin12、AA12 和 Vepr12','AA12|Vepr12|Origin12',true],
  H:['混合双持　P90 和 Mossberg500','M4A1|P90','Mossberg500'],
  J:['弹链和重机枪　MG42、MK48、PKM','MG42|MK48|PKM机枪|TTI Glock 19'],
  K:['能源和特殊弹药　电池、燃料、榴弹','高斯枪|Fire Gun|M202FLASH|M79式榴弹发射器'],
  L:['涂装切换　墨冰、黑爪、狱火','AK74墨冰|Codex-UMP黑爪|AUG狱火|Glock18狱火|Codex-MK23手枪黑爪']
};
for(const [name,[blade,numbers,off]] of Object.entries(bladeKits)){
 const entries=numbers.map(n=>all[n-1]);
 const labels=[...entries,...(off?[all[off-1]]:[])].map(k=>guns[k].label);
 presets[name]=['圣骸 · '+blade+(off?' · 双持':'')+'　'+labels.join('、'),
     entries.map(id=>id.slice(5)).join('|'),off?all[off-1].slice(5):undefined];
}
for(const [name,spec] of Object.entries(kit.inspection)){
 const [long,side]=spec.ids;
 const intro=Number(name.slice(1))>=11 ? spec.mods[0].at(-1)+' / '+spec.mods[1][0]+'　' : '插件联动　';
 presets[name]=[intro+display(guns[long])+' / '+(spec.off?'双 ':'')+display(guns[side]),
     long.slice(5)+'|'+side.slice(5),spec.off?.slice(5)];
}
function findName(name){
 const ids=all.filter(id=>id.startsWith('枪-')&&id.slice(5)===name);
 assert.equal(ids.length,1,'需核对预设 '+name);return ids[0];
}
function choose(input){
 const text=String(input).trim().toUpperCase()||'0';
 const bare=text.startsWith('!');
 const raw=bare?text.slice(1):text;
 let ids,off,code,dual=false;
 if(Object.hasOwn(presets,raw)){
   const [,names,extra]=presets[raw];
   ids=names.split('|').map(findName);
   code=raw==='0'?'校准组':'演出'+raw;
   if(extra===true)dual=true;else if(extra)off=findName(extra);
 } else {
   const nums=raw.split(/[+,，、\s]+/);
   if(!nums.length||nums.length>3||nums.some(s=>!/^\d{1,3}$/.test(s)||!(Number(s)>0)||+s>all.length))return null;
   const pick=nums.map(n=>all[+n-1]);
   const long=pick.filter(id=>guns[id].slot==='长枪'),side=pick.filter(id=>guns[id].slot==='手枪');
   if(long.length>1||side.length>2)return null;
   ids=[...long,...side.slice(0,1)];
   off=side[1];code=nums.map(n=>String(+n)).join('+');
 }
 const d={ids,off,dual,code:bare?'裸装'+code:code,bare};
 if(Object.hasOwn(kit.inspection,raw))d.inspection=raw;
 if(Object.hasOwn(bladeKits,raw))d.blade=bladeKits[raw][0];
 const basket=kit.plan(d);
 d.display=[...basket.long,...basket.side,basket.off].filter(Boolean).map(display).join(' / ');
 if(d.blade)d.display+=' / '+d.blade+' · 圣骸';
 return d;
}
function showIntro(){
 console.log('\n    CF7  /  枪械演出实机验收     '+all.length+' 套配装　·　本机隔离候选\n');
 for(const [label,[name]] of Object.entries(presets))console.log('    '+label+'    '+name);
 console.log('\n    R、X 组各含八款，可在装备栏切换。R 组的 M79 使用手枪槽。Y、Z、G、F 专测双持。');
 console.log('    V4 是本轮重点。V5–V7 试其他发射器，V 复查上一版。M9 试 M203，M11–M17 试下挂、枪盾和卡宾。F 手动补副武器，K 为副射击。');
 console.log('    S1–S3 覆盖圣骸 19 枪与两把刀，S4 试双持。按 2 切换兵器。单选枪号不换刀。');
 console.log('    输入组号或 001–'+String(all.length).padStart(3,'0')+' 的编号。回车默认进入 0 组。');
 console.log('    自选双枪可输入两个手枪编号，用 + 分隔。重复同一编号可双持同款。');
 console.log('    编号或组号前加 ! 可卸下样例插件进行对照，例如 !0 或 !021。');
 console.log('    输入枪名的一部分查编号，输入 Q 退出。请先正常退出上一个游戏窗口。\n');
}
async function main(){
 const spec=JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
 assert(spec.count===all.length && spec.schema==='cf7.series-play.v1','版本已变化，请检查本地候选。');
 const check=process.argv.includes('--check');
 const launch=d=>open(spec.root,1,spec,check,1,d);
 if(check){
   for(const key of Object.keys(presets))kit.plan(choose(key));
   for(let n=1;n<=all.length;n++)kit.plan(choose(String(n)));
   for(const key of Object.keys(presets))kit.plan(choose('!'+key));
   launch(choose('0'));return;
 }
 showIntro();
 const rl=readline.createInterface({input:process.stdin,output:process.stdout,terminal:!!process.stdin.isTTY});
 rl.setPrompt('    组号 / 编号 / 枪名 > ');rl.prompt();
 for await(const line of rl){
   const term=line.trim();
   if(term.toUpperCase()==='Q'){rl.close();return;}
   const deck=choose(term);
   if(deck){rl.close();launch(deck);return;}
   const matches=all.filter(id=>[guns[id].name,display(guns[id]),id.slice(5)].some(v=>v.toLowerCase().includes(term.toLowerCase())));
   if(!matches.length) console.log('    无匹配。自选最多一把长枪、两把手枪。');
   for(const id of matches)console.log('    '+title(id)+'    '+guns[id].slot);
   rl.prompt();
 }
}
module.exports={choose,presets};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
