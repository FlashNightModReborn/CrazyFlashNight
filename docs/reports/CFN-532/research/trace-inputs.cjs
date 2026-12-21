'use strict';
// Optional preload for building the portable frozen dependency closure.
// It observes local reads only; no source mutation, Git or network operation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(process.env.CFN532_GAME_ROOT||process.cwd());
const out=process.env.CFN532_INPUT_TRACE;
if(!out)throw Error('Set CFN532_INPUT_TRACE to an output JSON path');
const read=fs.readFileSync,seen=new Set();
fs.readFileSync=function(file,...args){
 if(typeof file==='string'){
  const full=path.resolve(file),rel=path.relative(root,full);
  if(!rel.startsWith('..')&&!path.isAbsolute(rel)&&!rel.startsWith('docs/reports/CFN-532/')&&!rel.startsWith('.git/'))seen.add(rel);
 }
 return read.call(this,file,...args);
};
process.on('exit',()=>{
 const rows=[...seen].sort().filter(p=>fs.existsSync(path.join(root,p))).map(p=>{
  const bytes=read.call(fs,path.join(root,p));return {path:p,size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 });
 fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});
 fs.writeFileSync(out,JSON.stringify({kind:'observed-read-closure',files:rows},null,2)+'\n');
});
