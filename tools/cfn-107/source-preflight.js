'use strict';
// Reuse the repository's declaration eraser. This is a BOM / whole-file shape
// check, never an AS2 compiler, AVM1 verifier, or native load timing proof.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),vm=require('node:vm');
const {shape,bridgeSelfTest}=require('../fire-cadence/syntax-check');
const args=process.argv.slice(2);
if(args.length && (args.length!==2 || args[0]!=='--baseline' || !/^[a-f0-9]{40}$/.test(args[1]))) {
 throw Error('Usage: node tools/cfn-107/source-preflight.js [--baseline <full frozen commit SHA>]');
}
const ROOT=path.resolve(__dirname,'../..'),BASE=args[1]||'68bc44be588dd42e735ce3a078ad14bdcc0d2a24';
const git=args=>cp.execFileSync('git',args,{cwd:ROOT,encoding:'utf8'}).split('\0').filter(Boolean);
const files=[...new Set([...git(['diff','--name-only','-z',BASE]),...git(['ls-files','--others','--exclude-standard','-z'])])].filter(p=>p.endsWith('.as'));
const rows=[];
for(const file of files){
 const data=fs.readFileSync(path.join(ROOT,file));let ok=false,error=null;
 try{
  if(!data.subarray(0,3).equals(Buffer.from([239,187,191]))||data.subarray(3,6).equals(Buffer.from([239,187,191])))throw Error('exactly one UTF-8 BOM required');
  let source=new TextDecoder('utf-8',{fatal:true}).decode(data);
  source=source.replace(/#include\s+"\.\.\/macros\/([^"\r\n]+)"/g,(_,name)=>{
   if(name.includes('..')||name.includes('/'))throw Error('unexpected macro path');
   return fs.readFileSync(path.join(ROOT,'scripts/macros',name),'utf8');
  });
  if(/^\s*#include/m.test(source))throw Error('unhandled include; add its existing authoritative adapter');
  // AS2's dynamic class declaration has no equivalent JS modifier.
  source=source.replace(/^([ \t]*)dynamic[ \t]+class\b/gm,'$1class');
  // JS has no implements clause. Erase only the interface name on a class
  // declaration. The native compiler still validates the IMovement contract.
  source=source.replace(/^([ \t]*class[ \t]+[\w.]+)[ \t]+implements[ \t]+IMovement(?=[ \t]*\{)/gm,'$1');
  // AS2 constructors use the class name. JS permits super() only inside constructor().
  const derived=source.match(/^[ \t]*class\s+([\w.]+)\s+extends\s+/m);
  if(derived){
   const className=derived[1].split('.').at(-1);
   // AVM1 also permits super.property inside a nested function. Keep the property access in the JS parse.
   source=source.replace(/^([ \t]*)super(?=\.\w+\s*=)/gm,'$1__as2Super');
   source=source.replace(/^([ \t]*(?:public|private)\s+function\s+)(\w+)(\s*\()/gm,
    (all,lead,name,open)=>name===className?lead+'constructor'+open:all);
  }
  new vm.Script(shape(source).source,{filename:file+' (type-erased shape)'});ok=true;
 }catch(e){error=e.message;}
 rows.push({path:file,ok,error});
}
const failed=rows.filter(x=>!x.ok);
console.log(JSON.stringify({suite:'cfn107-changed-as2-preflight',baseline:BASE,files:rows.length,bridgeSelfChecks:bridgeSelfTest(),passed:failed.length===0,failed:failed.length,rows,evidence:'BOM and whole-file JS shape after existing AS2 declaration erasure; not CS6 compilation'},null,2));
if(failed.length)process.exitCode=1;
