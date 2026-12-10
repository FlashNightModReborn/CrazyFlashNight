'use strict';
// Execute method bodies extracted from the changed AS2 source. This only bridges
// types and implicit class/instance member lookup; it is not an AVM1 emulator.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {functionBody, eraseTypes} = require('../cf6-soldier-assets/offline/as2-source');

function loadClass(context, file, name, extraTypes = []) {
  let source = fs.readFileSync(file, 'utf8');
  source = source.replace(/#include\s+"\.\.\/macros\/([^"]+)"/g, (_, leaf) =>
    fs.readFileSync(path.resolve(__dirname, '../../scripts/macros', leaf), 'utf8'));
  const methods = [...source.matchAll(/(?:public|private)\s+(static\s+)?function\s+(\w+)\s*\(/g)]
    .map(row => ({name:row[2], isStatic:!!row[1]}));
  const fields = [...source.matchAll(/(?:public|private)\s+(static\s+)?var\s+([\w\u0080-\uffff]+)\s*:\s*\w+\s*(?:=\s*([^;]+))?;/g)]
    .map(row => ({name:row[2], isStatic:!!row[1], initial:row[3] || 'undefined'}));
  const normalized = source.replace(/(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g,
    (_, member) => '\n' + member + '=function(');
  const scope = name + 'MemberScope';
  const types = ['CooldownWheel','EnhancedCooldownWheel','FireCadenceState',...extraTypes];
  function body(member) { return eraseTypes(functionBody(normalized, member), types); }
  function wrapped(member, initialize) {
    const fn = body(member.name);
    const open = fn.indexOf('{');
    const prefix = 'with(' + scope + '){' + (member.isStatic ? '' : 'with(this){');
    const suffix = member.isStatic ? '}' : '}}';
    return fn.slice(0,open+1) + prefix + (initialize || '') + fn.slice(open+1,-1) + suffix + '}';
  }
  const init = fields.filter(f=>!f.isStatic).map(f=>'this.'+f.name+'='+f.initial+';').join('\n');
  const ctor = methods.find(m=>m.name===name);
  let code = 'var ' + scope + '=Object.create(null);\nvar ' + name + '=' + (ctor ? wrapped(ctor,init) : 'function(){with('+scope+'){'+init+'}}') + ';\n';
  const staticNames = [...fields.filter(f=>f.isStatic).map(f=>f.name),...methods.filter(m=>m.isStatic).map(m=>m.name)];
  for (const member of staticNames)
    code += 'Object.defineProperty('+scope+',"'+member+'",{get:function(){return '+name+'.'+member+';},set:function(value){'+name+'.'+member+'=value;}});\n';
  for (const member of methods.filter(m=>m.name!==name))
    code += name + (member.isStatic ? '.' : '.prototype.') + member.name + '=' + wrapped(member) + ';\n';
  for (const field of fields.filter(f=>f.isStatic))
    code += name + '.' + field.name + '=(function(){with('+scope+'){return '+field.initial+';}})();\n';
  vm.runInContext(code, context, {filename:file});
  return context[name];
}

function createTimerContext() {
  const listeners = [];
  const root = {server:{gameFrame:0,gameFrameAdvanced:false},
    getNextHighestDepth:()=>1, createEmptyMovieClip:()=>({})};
  const bus = {subscribe(event,fn,scope) { listeners.push({event,fn,scope}); return true; }};
  const context = vm.createContext({_root:root, _global:{ASSetPropFlags(){}},
    org:{flashNight:{arki:{input:{IsolatedInputPolicy:{forbidsLegacyDrivers:()=>false,
      rejectLegacyTask:()=>null}}}}}, EventBus:{getInstance:()=>bus}, trace(){},
    Math, Number, String, Boolean, Object, Array, isNaN, isFinite, Infinity, NaN});
  const base = path.resolve(__dirname,'../../scripts/类定义/org/flashNight');
  const CooldownWheel = loadClass(context,path.join(base,'neur/ScheduleTimer/CooldownWheel.as'),'CooldownWheel');
  const EnhancedCooldownWheel = loadClass(context,path.join(base,'neur/ScheduleTimer/EnhancedCooldownWheel.as'),'EnhancedCooldownWheel');
  const FireCadenceState = loadClass(context,path.join(base,'arki/unit/Action/Shoot/FireCadenceState.as'),'FireCadenceState');
  const wheel = EnhancedCooldownWheel.I();
  function dispatch() { for (const l of [...listeners].reverse()) if(l.event==='frameUpdate') l.fn.call(l.scope); }
  function step(advance=true) { root.server.gameFrameAdvanced=advance; if(advance)root.server.gameFrame++; dispatch(); }
  return {context,root,bus,listeners,dispatch,step,wheel,CooldownWheel,EnhancedCooldownWheel,FireCadenceState};
}
module.exports = {loadClass,createTimerContext};
