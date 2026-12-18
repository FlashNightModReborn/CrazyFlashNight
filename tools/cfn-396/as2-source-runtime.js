'use strict';
// Focused production-source executor for #396. It erases AS2 type annotations,
// supplies implicit member lookup, inheritance and identity casts, and executes
// the ORIGINAL method bodies. It is not a compiler or an AVM1 emulator. Native
// MovieClip references, clip-event order and terminated frame contexts remain
// mandatory Windows/CS6/FP20 acceptance items.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const { functionBody, eraseTypes } = require('../cf6-soldier-assets/offline/as2-source');
const ROOT = path.resolve(__dirname, '../..');

function maskComments(source) {
  return source.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (whole, quoted) => quoted || whole.replace(/[^\r\n]/g, ' '));
}

function createRuntime(options={}) {
  const allocation = Object.create(null), sources = [], logs = [];
  const context = vm.createContext({trace: line => logs.push(String(line)), _global: {ASSetPropFlags(){}},
    _root: {帧计时器: {当前帧数:0}, server:{gameFrame:0,gameFrameAdvanced:false}},
    __allocation: allocation, __as2Types: Object.create(null), Math, isNaN, isFinite, Infinity, NaN});
  // Only the Flash property-installation primitive and event observation port
  // are adapters. All Buff manager, lifetime and arithmetic code is source.
  vm.runInContext(`
    function __memberScope(target, locals){return new Proxy(target,{has:function(object,key){
      return !Object.prototype.hasOwnProperty.call(locals,key) && key in object;}});}
    Object.defineProperty(Object.prototype, 'addProperty', {enumerable:false,
      value:function(name,getter,setter){Object.defineProperty(this,name,
        {get:getter,set:setter,enumerable:true,configurable:true});return true;}});
    function EventDispatcher(){this.events={};}
    EventDispatcher.prototype.subscribe=function(name,fn,scope){
      (this.events[name]||(this.events[name]=[])).push({fn:fn,scope:scope});return true;};
    EventDispatcher.prototype.publish=function(name){var a=Array.prototype.slice.call(arguments,1);
      var rows=(this.events[name]||[]).slice();for(var i=0;i<rows.length;i++)rows[i].fn.apply(rows[i].scope,a);};
    EventDispatcher.prototype.destroy=function(){this.events={};};
    EventDispatcher.prototype.unsubscribe=function(name,fn){this.events[name]=(this.events[name]||[]).filter(function(r){return r.fn!==fn;});};
  `, context);
  function setPackage(full, value) {
    let owner=context; const parts=full.split('.');
    for(const key of parts.slice(0,-1)) owner=owner[key]||(owner[key]={});
    owner[parts.at(-1)]=value;
  }
  function load(relative) {
    const file=path.resolve(ROOT,relative);
    const bytes=options.sourceRef?cp.execFileSync('git',['show',options.sourceRef+':'+relative],{cwd:ROOT}):fs.readFileSync(file);
    const decoded=bytes.toString('utf8').replace(/^\uFEFF/,'');
    const source=options.transformSource?options.transformSource(decoded,relative):decoded;
    const clean=maskComments(source);
    const signature=/\bclass\s+([\w.]+)(?:\s+extends\s+([\w.]+))?/.exec(clean);
    if(!signature) throw Error('Missing AS2 class declaration: '+relative);
    const full=signature[1], name=full.split('.').at(-1), base=signature[2]&&signature[2].split('.').at(-1);
    const methods=[], fields=[], re=/(?:(?:public|private)\s+)?(static\s+)?function\s+([\w\u0080-\uffff]+)\s*\(/g;
    let row;
    while((row=re.exec(clean))) {
      const normalized=source.slice(row.index).replace(/^(?:(?:public|private)\s+)?(?:static\s+)?function\s+[\w\u0080-\uffff]+\s*\(/,'member=function(');
      const body=functionBody(normalized,'member');
      methods.push({name:row[2],static:!!row[1],body});
      re.lastIndex=row.index+normalized.indexOf(body)+body.length-(normalized.length-source.slice(row.index).length);
    }
    // Fields are only declarations outside methods. Mask method ranges first so
    // a local variable or an instructional comment cannot become instance data.
    let fieldText=clean;
    for(const method of methods) {
      const match=new RegExp('(?:(?:public|private)\\s+)?(?:static\\s+)?function\\s+'+method.name+'\\s*\\(').exec(fieldText);
      if(match){const begin=fieldText.indexOf('{',match.index);let d=1,end=begin+1;
        for(;d&&end<fieldText.length;end++){if(fieldText[end]==='{')d++;else if(fieldText[end]==='}')d--;}
        fieldText=fieldText.slice(0,match.index)+fieldText.slice(match.index,end).replace(/[^\r\n]/g,' ')+fieldText.slice(end);}
    }
    for(const f of fieldText.matchAll(/(?:(?:public|private)\s+)?(static\s+)?var\s+([\w\u0080-\uffff]+)\s*:\s*[\w.]+\s*(?:=\s*([^;]+))?;/g))
      fields.push({name:f[2],static:!!f[1],initial:f[3]||'undefined'});
    const foundTypes=[];
    for(const match of clean.matchAll(/\bvar\s+[\w\u0080-\uffff]+\s*:\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)|\)\s*:\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\{/g))foundTypes.push(match[1]||match[2]);
    for(const match of clean.matchAll(/\bfunction\s*(?:[\w\u0080-\uffff]+\s*)?\(([^)]*)\)/g))
      for(const annotation of match[1].matchAll(/:\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g))foundTypes.push(annotation[1]);
    for(const match of clean.matchAll(/\bcatch\s*\(\s*[\w\u0080-\uffff]+\s*:\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g))foundTypes.push(match[1]);
    const extraTypes=[...new Set(foundTypes)];
    const staticNames=[...fields.filter(f=>f.static).map(f=>f.name),...methods.filter(m=>m.static).map(m=>m.name)];
    const instanceNames=[...fields.filter(f=>!f.static).map(f=>f.name),...methods.filter(m=>!m.static).map(m=>m.name),
      ...(base?context[base].__instanceNames:[]),...Object.getOwnPropertyNames(Object.prototype)];
    function body(method) {
      let result=eraseTypes(method.body,extraTypes);
      if(base) result=result.replace(/\bsuper\s*\(/g,'__as2Types.'+base+'.__initialize.call(this,')
        .replace(/\bsuper\.([A-Za-z_]\w*)\s*\(/g,'__as2Types.'+base+'.prototype.$1.call(this,')
        .replace(/\.call\(this,\s*\)/g,'.call(this)');
      const open=result.indexOf('{');
      // AS2 locals/parameters outrank implicit class members. A raw JS `with`
      // would incorrectly resolve build(snapshot,...) to the static snapshot()
      // method. Exclude declarations from both implicit member environments.
      const localNames=Object.create(null), head=result.slice(0,open);
      for(const parameter of head.slice(head.indexOf('(')+1,head.lastIndexOf(')')).split(','))
        if(parameter.trim())localNames[parameter.trim()]=true;
      const localText=maskComments(result).replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,'""');
      for(const declaration of localText.matchAll(/\bvar\s+([^;]*)/g)){
        const text=declaration[1];let depth=0,start=0;
        for(let i=0;i<=text.length;i++){
          const ch=text[i];if('([{'.includes(ch))depth++;else if(')]}'.includes(ch))depth--;
          if(i===text.length||(ch===','&&depth===0)){
            const identifier=/^\s*([\w\u0080-\uffff]+)/.exec(text.slice(start,i));
            if(identifier)localNames[identifier[1]]=true;start=i+1;
          }
        }
      }
      const locals=JSON.stringify(localNames);
      const staticScope=staticNames.some(key=>localNames[key])?'__memberScope('+name+'MemberScope,'+locals+')':name+'MemberScope';
      const instanceScope=instanceNames.some(key=>localNames[key])?'__memberScope(this,'+locals+')':'this';
      return result.slice(0,open+1)+'with('+staticScope+'){'+(method.static?'':'with('+instanceScope+'){')+
        result.slice(open+1,-1)+(method.static?'}':'}}')+'}';
    }
    let code='var '+name+'MemberScope=Object.create(null);\nvar '+name+'=function(){'+
      'if(!new.target)return arguments[0];__allocation.'+name+'=(__allocation.'+name+'||0)+1;'+
      name+'.__initialize.apply(this,arguments);};\n';
    if(base)code+=name+'.prototype=Object.create('+base+'.prototype);\n';
    code+=name+'.prototype.constructor='+name+';\n';
    for(const field of staticNames)code+='Object.defineProperty('+name+'MemberScope,"'+field+'",{configurable:true,get:function(){return '+name+'.'+field+';},set:function(v){'+name+'.'+field+'=v;}});\n';
    for(const method of methods.filter(m=>m.name!==name))code+=name+(method.static?'.':'.prototype.')+method.name+'='+body(method)+';\n';
    const ctor=methods.find(m=>m.name===name), init=fields.filter(f=>!f.static).map(f=>'this.'+f.name+'='+f.initial+';').join('\n');
    const ctorBody=ctor?body(ctor):'function(){'+(base?base+'.__initialize.call(this);':'')+'}';
    code+=name+'.__initialize='+ctorBody.replace('{','{with('+name+'MemberScope){'+init+'}')+';\n';
    for(const field of fields.filter(f=>f.static))code+=name+'.'+field.name+'=(function(){with('+name+'MemberScope){return '+field.initial+';}})();\n';
    vm.runInContext(code,context,{filename:relative});
    context[name].__instanceNames=instanceNames;
    context.__as2Types[name]=context[name];
    setPackage(full,context[name]);
    sources.push({path:relative,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),methods:methods.length});
    return context[name];
  }
  function plain(data) {context.__data=JSON.stringify(data);return vm.runInContext('JSON.parse(__data)',context);}
  const buff='scripts/类定义/org/flashNight/arki/component/Buff/';
  for(const name of ['BuffCalculationType','BaseBuff','StateInfo','BuffContext','BuffCalculator','PodBuff','Component/TimeLimitComponent'])load(buff+name+'.as');
  load('scripts/类定义/org/flashNight/gesh/property/PropertyAccessor.as');
  for(const name of ['PropertyContainer','MetaBuff','BuffManager'])load(buff+name+'.as');
  function unit(callbacks) {
    const target=plain({刀属性:{power:100},空手攻击力:137,内力:239,hp:100,hp满血值:100,_name:'comboFixture'});
    target.buffManager=new context.BuffManager(target,callbacks);
    return target;
  }
  return {context,load,plain,unit,allocation,sources,logs,setPackage,root:ROOT};
}
module.exports={ROOT,createRuntime};
