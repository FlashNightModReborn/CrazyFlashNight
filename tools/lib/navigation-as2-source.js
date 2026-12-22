// Mechanical method-body adapter for finite-number, array-only AS2 navigation tests.
// This is not an AVM1 implementation. MovieClip lifecycle, NaN coercion and frame time remain native gates.
const fs = require('node:fs');
function mask(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, s => s.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, s => ' '.repeat(s.length));
}
function loadClass(source, bindings={}) {
  source = source.replace(/^\uFEFF/, '');
  const clean = mask(source), fields=[], methods=[];
  const type = /:\s*(?:Number|Boolean|Void|Object|MovieClip|Array|String|Function|AStarGrid|SceneNavigation)\b/g;
  const className = clean.match(/class\s+[\w.]+/)[0].split('.').pop().replace(/^class\s+/, '');
  const fieldRE = /(?:public|private)?\s*(static\s+)?var\s+([A-Za-z_]\w*)\s*:\s*[\w.]+\s*(?:=\s*([^;]*))?;/g;
  const fnRE = /((?:public|private)\s+)?(static\s+)?function\s+(\w+)\s*\(([^)]*)\)\s*(?::\s*\w+)?\s*\{/g;
  let match;
  while ((match=fnRE.exec(clean))) {
    const open=fnRE.lastIndex-1; let depth=1, end=open+1;
    for (; depth && end<clean.length; end++) { if (clean[end]==='{') depth++; else if(clean[end]==='}')depth--; }
    const args=match[4].replace(type,'').split(',').map(s=>s.trim()).filter(Boolean);
    let body=source.slice(open+1,end-1).replace(type,'');
    methods.push({name:match[3],static:!!match[2],args,body,start:match.index,end});
    fnRE.lastIndex=end;
  }
  while ((match=fieldRE.exec(clean))) {
    if(methods.some(m=>match.index>=m.start&&match.index<m.end))continue;
    fields.push({name:match[2],static:!!match[1],init:match[3]});
  }
  const ctor=methods.find(m=>m.name===className);
  const names=Object.keys(bindings), vals=Object.values(bindings);
  let Cls=function(...args){
    for(const f of fields) if(!f.static)this[f.name]=f.init===undefined?undefined:Function(...names,'return ('+f.init+');')(...vals);
    return ctorFn.apply(this,args);
  };
  bindings={...bindings,[className]:Cls};
  const boundNames=Object.keys(bindings), boundVals=Object.values(bindings);
  for (const f of fields) if(f.static) Cls[f.name]=f.init===undefined?undefined:Function(...boundNames,'return ('+f.init+');')(...boundVals);
  for(const f of fields)if(f.static)Object.defineProperty(Cls.prototype,f.name,{get(){return Cls[f.name]},set(v){Cls[f.name]=v},configurable:true});
  function compile(m) {return Function(...boundNames,'return function('+m.args.join(',')+'){with(this){'+m.body+'\n}};')(...boundVals);}
  const ctorFn=ctor?compile(ctor):function(){};
  for(const m of methods)if(m!==ctor){
    (m.static?Cls:Cls.prototype)[m.name]=compile(m);
    // Like static fields, unqualified static helpers are visible in AS2 instance methods.
    if(m.static) Object.defineProperty(Cls.prototype,m.name,{value:Cls[m.name].bind(Cls),configurable:true});
  }
  return Cls;
}
module.exports={loadClass};
