#!/usr/bin/env node
'use strict';
// Syntax/precondition preparation only, not a replacement for CS6 native suites.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const {functionBody,eraseTypes}=require('../cf6-soldier-assets/offline/as2-source');
const root=path.resolve(__dirname,'../..');
const leaves=['Action/Shoot/PistolRecoilCoreTest','Action/Shoot/WeaponAmmoRuntimeTest',
 'UnitComponent/Dressup/EquipmentUtil/Sam4SbcCannonTest','UnitComponent/Dressup/EquipmentUtil/PileBunkerM7Test',
 'UnitComponent/Dressup/EquipmentUtil/ShotTimelineTest','UnitComponent/Dressup/EquipmentUtil/Dual870Test'];
const files=[];
for(const leaf of leaves){
 const relative='scripts/类定义/org/flashNight/arki/unit/'+leaf+'.as';
 const bytes=fs.readFileSync(path.join(root,relative));
 if(bytes[0]!==0xef||bytes[1]!==0xbb||bytes[2]!==0xbf)throw new Error('Missing UTF-8 BOM: '+relative);
 const source=bytes.toString('utf8').replace(/:\s*flash\.geom\.Matrix\b/g,':Matrix')
   .replace(/(?:public|private)\s+(?:static\s+)?function\s+(\w+)\s*\(/g,(_,name)=>'\n'+name+'=function(');
 const declared=[...source.matchAll(/\bvar\s+[\w\u0080-\uffff]+\s*:\s*([A-Za-z_][A-Za-z_0-9]*)/g)].map(m=>m[1]);
 const types=[...new Set(declared.concat(['XML','MovieClipLoader','Matrix','PileBunkerM7Controller',
   'NamedPoseLease','EventDispatcher','BaseItem','AIEnvironment']))];
 const names=[...source.matchAll(/^([A-Za-z_][A-Za-z_0-9]*)=function/gm)].map(m=>m[1]);
 for(const name of names)new vm.Script('('+eraseTypes(functionBody(source,name),types)+')',{filename:relative+':'+name});
 files.push({path:relative,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bom:true,parsedMethods:names.length});
}
console.log(JSON.stringify({suite:'consumer-native-fixture-preparation',status:'passed',
 evidence:'AS2 method-body syntax after explicit type erasure and UTF-8 BOM; methods were not executed. This is not CS6 compilation or AVM1 validation.',
 parsedMethods:files.reduce((n,file)=>n+file.parsedMethods,0),files},null,2));
