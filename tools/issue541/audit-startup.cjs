#!/usr/bin/env node
'use strict';
// Decode real AVM1 root instructions, rather than treating a string hit as boot.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {rootActions,rootCalls}=require('../issue462/audit-history.cjs');
const {parseSwf}=require('../swf-metadata');
const ROOT=path.resolve(__dirname,'../..');
const refs={formal:'93a94c570c62e90c83c56c76a77727ea154ef7c7',
  evolved:'7dec25f1acabc77ae7a2dad04075d83f9700a5bf',
  preRestore:'91138f409eb14ba09890f13b76e4c67297dc4345^',
  restore:'91138f409eb14ba09890f13b76e4c67297dc4345',
  firstFrame:'97abd7f3f5e96d49eb0485c3469dc61ae9096ddb',
  baseline:'18750bf6eb399d6aa5d4b982e82d984c2e31c8ec'};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const output=process.argv[2]||'tmp/issue541-startup.json';
const rows=[];
for(const [version,ref] of Object.entries(refs)){
  const raw=execFileSync('git',['show',ref+':scripts/asLoaderLogic.swf'],{cwd:ROOT,maxBuffer:32*1024*1024});
  const meta=parseSwf(raw);
  rows.push({version,ref,sha256:sha(raw),classes:meta.classes.filter(x=>/^Cfx/.test(x.fqn)),
    rootActions:rootActions(raw).map(a=>({frame:a.frame,offset:a.offset,sha256:sha(a.bytes),...rootCalls(a.bytes)}))});
}
const candidate=fs.readFileSync(path.join(ROOT,'scripts/类定义/CfxAncientBoot.as'));
const result={schema:'cfn541-startup.v1',scope:'static AVM1 instructions + candidate source; not native execution',
  native:'NOT_RUN',rows,candidate:{source:'scripts/类定义/CfxAncientBoot.as',sha256:sha(candidate),
  code:candidate.toString('utf8').replace(/^\uFEFF/,'')}};
fs.mkdirSync(path.dirname(path.resolve(ROOT,output)),{recursive:true});
fs.writeFileSync(path.resolve(ROOT,output),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({scope:result.scope,versions:rows.map(r=>({version:r.version,
  cfxClasses:r.classes.length,calls:r.rootActions.flatMap(a=>a.cfxCalls.map(c=>({frame:a.frame,receiver:c.receiver,method:c.method})))})),output},null,2));
