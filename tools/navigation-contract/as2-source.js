// Mechanical AS2 method-body execution for finite-number source contract tests.
// NOT a compiler or AVM1 emulator: MC identity, coercion, allocation and timing need native evidence.
const fs = require('node:fs');
function closing(s, start, open='{', close='}') {
  let depth=0, quote='', comment='';
  for(let i=start;i<s.length;i++){
    const c=s[i],n=s[i+1];
    if(comment==='//'){if(c==='\n')comment='';continue;}
    if(comment==='/*'){if(c==='*'&&n==='/'){comment='';i++;}continue;}
    if(quote){if(c==='\\')i++;else if(c===quote)quote='';continue;}
    if(c==='"'||c==="'"){quote=c;continue;}
    if(c==='/'&&(n==='/'||n==='*')){comment=c+n;i++;continue;}
    if(c===open)depth++;
    if(c===close&&--depth===0)return i;
  } throw Error('Unclosed source block');
}
const types = /:\s*(?:Number|Boolean|Void|Object|MovieClip|Array|String|Function|Vector|AStarGrid|SceneNavigation|GroundPathFollower|UnitAIData|MecenaryBehavior|BaseUnitBehavior|BaseUnitAI|FSM_Status|FSM_StateMachine|IMachine|IStatus|Transitions|LinearCongruentialEngine|IncomingFire|EnemyBehavior|HeroCombatBehavior)\b/g;
function eraseTypes(s){return s.replace(types,'');}
function assignment(source,label){
  const at=source.indexOf(label+' = function');if(at<0)throw Error('Missing assignment '+label);
  const p=source.indexOf('(',at),q=closing(source,p,'(',')'),a=source.indexOf('{',q),b=closing(source,a);
  return source.slice(at,b+1)+';';
}
function compileAssignment(source,label,bindings={}){
  const text=assignment(source,label),p=text.indexOf('('),q=closing(text,p,'(',')'),a=text.indexOf('{',q),b=closing(text,a);
  return Function(...Object.keys(bindings),'return function('+eraseTypes(text.slice(p+1,q))+'){'+eraseTypes(text.slice(a+1,b))+'};')(...Object.values(bindings));
}
function localsOf(body,args) {
  const names=new Set(args.split(',').map(x=>x.trim()).filter(Boolean));
  const clean=body.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,m=>m.replace(/[^\n]/g,' '));
  const rx=/\bvar\s+(\w+)/g; let m;
  while((m=rx.exec(clean))) {
    names.add(m[1]);let depth=0;
    for(let i=rx.lastIndex;i<clean.length;i++) {
      const c=clean[i];
      if(depth===0&&(c===';'||c===')'))break;
      if(depth===0&&c===',') {const next=/^\s*(\w+)/.exec(clean.slice(i+1));if(next)names.add(next[1]);}
      if(c==='('||c==='['||c==='{')depth++;
      else if(c===')'||c===']'||c==='}') {if(depth===0)break;depth--;}
    }
  }
  for(const m of clean.matchAll(/\bfunction\s+(\w+)\s*\(/g))names.add(m[1]);
  return names;
}
function loadClass(source, bindings={}, Base=null){
  source=source.replace(/^\uFEFF/,'');
  const name=source.match(/class\s+([\w.]+)/)[1].split('.').pop(), fields=[],methods=[];
  // Mask comments and strings without changing offsets for declaration lookup.
  const clean=source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,m=>m[0]==='/'?m.replace(/[^\n]/g,' '):m);
  const fre=/(?:public|private)\s+(static\s+)?function\s+(\w+)\s*\(([^)]*)\)\s*(?::\s*\w+)?\s*\{/g;let m;
  while((m=fre.exec(clean))){const a=fre.lastIndex-1,b=closing(source,a);methods.push({name:m[2],static:!!m[1],args:eraseTypes(m[3]),body:source.slice(a+1,b),start:m.index,end:b+1});fre.lastIndex=b+1;}
  const vre=/(?:public|private)\s+(static\s+)?var\s+(\w+)\s*:\s*[\w.]+\s*(?:=\s*([^;\n]*))?\s*;?/g;
  while((m=vre.exec(clean))){if(methods.some(f=>m.index>=f.start&&m.index<f.end))continue;fields.push({name:m[2],static:!!m[1],init:m[3]});}
  const ctor=methods.find(f=>f.name===name);
  let ctorFn;
  function Cls(...args){for(const f of fields)if(!f.static)this[f.name]=f.init===undefined?undefined:evaluate(f.init);if(ctorFn)ctorFn.apply(this,args);else if(Base)Base.apply(this,args);}
  if(Base)Cls.prototype=Object.create(Base.prototype);
  Cls.prototype.constructor=Cls;
  const statics=Object.create(null);
  function protectedScope(target,hidden){return new Proxy(target,{has(t,k){return !hidden.has(k)&&k in t;},get(t,k){const v=t[k];return typeof v==='function'?v.bind(t):v;}});}
  const scope={...bindings,[name]:Cls,__base:Base,__statics:statics,__scope:protectedScope}, keys=Object.keys(scope), values=Object.values(scope);
  function evaluate(expr){return Function(...keys,'return ('+expr+');')(...values);}
  for(const f of fields)if(f.static){Cls[f.name]=f.init===undefined?undefined:evaluate(f.init);Object.defineProperty(statics,f.name,{get(){return Cls[f.name]},set(v){Cls[f.name]=v}});}
  for(const f of methods)if(f.static)Object.defineProperty(statics,f.name,{get(){return Cls[f.name]}});
  function compile(f){let body=eraseTypes(f.body).replace(/MecenaryBehavior\(this\.superMachine\)/g,'this.superMachine').replace(/\bsuper\.([\w]+)\s*\(/g,'__base.prototype.$1.call(this,').replace(/\bsuper\s*\(/g,'__base.call(this,').replace(/\.call\(this,\s*\)/g,'.call(this)');
    const local=localsOf(f.body,f.args);
    // AS2 locals shadow members. Proxy scopes preserve that precedence; a raw with(this) does not.
    return Function(...keys,'__locals','return function('+f.args+'){with(__scope(__statics,__locals)){with(__scope(this,__locals)){'+body+'\n}}};')(...values,local);}
  if(ctor)ctorFn=compile(ctor);
  for(const f of methods)if(f!==ctor)(f.static?Cls:Cls.prototype)[f.name]=compile(f);
  return Cls;
}
module.exports={loadClass,closing,eraseTypes,assignment,compileAssignment};
