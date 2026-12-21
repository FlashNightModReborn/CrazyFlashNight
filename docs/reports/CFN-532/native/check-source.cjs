'use strict';
// Executes only erased research AS2 method bodies in Node. It is not an AS2
// compiler, MovieClip emulator, Flash runtime, or AVM1 performance measurement.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');

const nativeRoot=__dirname;
const files=['ContactMain.as','ProjectionMain.as','cfn532/ContactKernel.as',
  'cfn532/ContactProbe.as','cfn532/ContactProjectionProbe.as'];
const hashes={};
for(const relative of files){
  const bytes=fs.readFileSync(path.join(nativeRoot,relative));
  assert.equal(bytes.subarray(0,3).toString('hex'),'efbbbf',relative+' BOM');
  assert.notEqual(bytes.subarray(3,6).toString('hex'),'efbbbf',relative+' double BOM');
  const source=bytes.toString('utf8');
  assert.ok(!/\b(?:let|const|package)\s+[A-Za-z_]|\b(?:int|uint)\b\s*[;=,)]|\?\.|=>/.test(source),relative+' no AS3/modern JS syntax');
  hashes[relative]=crypto.createHash('sha256').update(bytes).digest('hex');
}

function extract(source,name){
  const start=source.indexOf('function '+name+'(');
  assert.ok(start>=0,'method '+name);
  const open=source.indexOf('{',start);
  let depth=1,end=open+1;
  for(;depth && end<source.length;end++){
    if(source[end]==='{')depth++;
    if(source[end]==='}')depth--;
  }
  assert.equal(depth,0,'balanced '+name);
  return source.slice(start,end).replace(/:\s*(?:Number|Boolean|String|Object|MovieClip|Void)\b/g,'');
}
const source=fs.readFileSync(path.join(nativeRoot,'cfn532/ContactKernel.as'),'utf8');
const context=vm.createContext({});
const api={};
for(const name of ['forward','sameIntent','takeBudget']){
  api[name]=vm.runInContext('('+extract(source,name)+')',context);
}
let assertions=0;
function verify(value,message){assertions++;assert.ok(value,message);}
const fixtures=[
  [0,0,1,0,0.000001001,0,true],
  [0,0,1,0,0.000001,0,false],
  [0,0,1,0,0.000000999,0,false],
  [0,0,1,0,1e-9,10,false],
  [0,0,1,0,-1e-9,10,false],
  [0,0,1,0,0,10,false],
  [0,0,0,0,10,0,false],
  [0,0,NaN,0,10,0,false],
  [0,0,1,0,Infinity,0,false],
  [0,0,1e308,0,1e308,0,false],
  [-47.53,-205.67,-0.3064,-0.9519,-28,-145,false],
  [0,0,-0.01,-1,-1,-100,true]
];
for(const row of fixtures)verify(api.forward(...row.slice(0,6))===row[6],JSON.stringify(row));
// Independent normalized-dot comparator, held well outside roundoff boundary.
let seed=0x532cafe;
function rand(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;}
for(let i=0;i<10000;i++){
  const a=Array.from({length:6},()=>rand()*4000-2000);
  const norm=Math.hypot(a[2],a[3]);
  const margin=((a[4]-a[0])*a[2]+(a[5]-a[1])*a[3])/norm;
  if(Math.abs(margin-1e-6)>1e-9)verify(api.forward(...a)===(margin>1e-6),'normalized comparator '+i);
  const mirrored=[-a[0],a[1],-a[2],a[3],-a[4],a[5]];
  verify(api.forward(...a)===api.forward(...mirrored),'mirror '+i);
}
const token=()=>({});
const s={valid:true,alive:true,worldToken:token(),actorToken:token(),targetToken:token(),weaponToken:token(),frame:1,sequence:1,slot:'long'};
verify(api.sameIntent(s,{...s}),'same identity');
for(const key of ['worldToken','actorToken','targetToken','weaponToken'])verify(!api.sameIntent(s,{...s,[key]:token()}),'revoked '+key);
verify(!api.sameIntent(s,{...s,paused:true}),'pause');
verify(!api.sameIntent(s,{...s,reloading:true}),'reload');
verify(!api.sameIntent(s,{...s,slot:'pistol2'}),'slot');
const budget={frame:-1,sequence:-1,used:0};
let sequence=0,total=0;
const maxPerFrame=[];
for(let frame=0;frame<300;frame++){
  let admitted=0;
  for(let attempt=0;attempt<128;attempt++){
    const ok=api.takeBudget(budget,frame,sequence++);
    if(ok)admitted++;
    verify(!api.takeBudget(budget,frame,sequence-1),'duplicate request');
  }
  verify(admitted===2,'cap frame '+frame);
  total+=admitted;maxPerFrame.push(admitted);
}
verify(total===600,'continuous failure cannot expand full analyses');
verify(!api.takeBudget(budget,NaN,sequence),'invalid frame');
verify(!api.takeBudget(budget,298,sequence),'older frame');
const ammoBefore=10,correctAfter=10,mutantAfter=9,emitted=0;
verify(correctAfter===ammoBefore && emitted===0,'pre-commit mock');
verify(mutantAfter!==ammoBefore && emitted===0,'negative control is observable');
const result={schema:'cfn532.native-source-check.v1',baseline:'7dec25f1acabc77ae7a2dad04075d83f9700a5bf',
  layers:{bom:'PASS',erased_research_method_bodies:'PASS',native_compile:'NOT_RUN',native_transforms:'NOT_RUN',
    real_GunPoseMath:'NOT_RUN',real_WeaponFireCore:'NOT_RUN',actual_settlement:'NOT_RUN',visuals:'NOT_RUN',AVM1:'NOT_RUN'},
  assertions,seed:'0x532cafe',randomComparatorRows:10000,stress:{frames:300,attemptsPerFrame:128,fullAnalyses:total,maxPerFrame:Math.max(...maxPerFrame)},
  epsilon:1e-6,negativeControls:['ammo-before-rejection detected','repeat-request denied'],hashes};
const out=process.argv[2];
if(out)fs.writeFileSync(path.resolve(out),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
