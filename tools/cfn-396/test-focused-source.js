#!/usr/bin/env node
'use strict';
// Source execution of the focused AS2 logic suite. This is deliberately named
// source, not native: the PowerShell focused runner is the native entry point.
const fs=require('node:fs'),path=require('node:path');
const {createRuntime}=require('./as2-source-runtime');
const rt=createRuntime(),base='scripts/类定义/org/flashNight/arki/',c=rt.context;
// BladeCombo checks optional callbacks on the skill table even in the minimal source fixture.
c._root.技能函数 = c._root.技能函数 || {};
rt.load(base+'unit/Action/Huofeng/HuofengRules.as');
for(const name of ['BladeCombo','FistCombo','ComboEligibility','ComboExecution'])rt.load(base+'unit/Action/Skill/'+name+'.as');
for(const name of ['RoutingRuntime','ContainerSpec','ContainerAttachAction','RoutingIntent','RoutingLifecycle'])rt.load(base+'unit/UnitComponent/Routing/'+name+'.as');
rt.setPackage('org.flashNight.arki.unit.Action.Huofeng.HuofengNative',{linkage:(u,k,a,l)=>l,snapshot:()=>null});
rt.setPackage('org.flashNight.arki.scene.Cf6SoldierSignals',{playerContainer:()=>{}});
rt.load(base+'unit/Action/Skill/ComboContractTest.as');
// Parse the actual native timeline class bodies too. Do not run its MovieClip
// timeline APIs in this JS environment or claim this as CS6 compilation.
rt.load(base+'unit/UnitComponent/Routing/ComboTimelineContractTest.as');
c.ComboContractTest.runAllTests();
if(c.ComboContractTest.failedCount!==0)throw Error(rt.logs.join('\n'));
const report={schema:'cfn396.focused-source.v1',passed:true,assertions:c.ComboContractTest.passedCount,
  failed:c.ComboContractTest.failedCount,nativeExecuted:false,timelineClassParsed:true,
  sources:rt.sources,trace:rt.logs,
  nativeCommands:['powershell -ExecutionPolicy Bypass -File scripts/run-cfn396-combo-tests.ps1',
    'powershell -ExecutionPolicy Bypass -File scripts/run-skill-container-transition-tests.ps1']};
const out=process.argv.indexOf('--output');if(out>=0){fs.mkdirSync(path.dirname(process.argv[out+1]),{recursive:true});fs.writeFileSync(process.argv[out+1],JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({passed:true,assertions:report.assertions,failed:0,nativeExecuted:false,timelineClassParsed:true},null,2));
