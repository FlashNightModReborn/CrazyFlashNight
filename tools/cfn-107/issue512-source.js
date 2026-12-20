'use strict';
// Re-run a frozen production source revision without a second worktree.
// A snapshot is an optional {repositoryPath:{content,sha}} map from GitHub;
// entries are checked against their Git blob identity before substitution.
const fs=require('node:fs');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
function sourceTransform(ref,snapshot){
 if(!ref&&!snapshot)return undefined;
 if(ref&&!/^[a-f0-9]{7,40}$/.test(ref))throw new Error('Use a frozen Git commit SHA for --baseline');
 const files=snapshot?JSON.parse(fs.readFileSync(snapshot,'utf8')):null,cache=new Map();
 if(files)for(const [file,row] of Object.entries(files)){
  const bytes=Buffer.from(row.content,'utf8');
  const hash=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(hash!==row.sha)throw new Error('Snapshot blob mismatch: '+file);
 }
 return (source,file)=>{
  if(files)return files[file]?files[file].content:source;
  if(!cache.has(file))cache.set(file,execFileSync('git',['show',ref+':'+file],{encoding:'utf8',maxBuffer:8*1024*1024}));
  return cache.get(file);
 };
}
function option(name){const at=process.argv.indexOf(name);return at<0?undefined:process.argv[at+1];}
module.exports={sourceTransform,option};
