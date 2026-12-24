import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'cfn526-private-gate-'));
let checks=0;
const run=args=>spawnSync(process.execPath,[path.join(here,'private-aot.mjs'),...args],{cwd:here,encoding:'utf8'});
try{
 for(const args of [
  ['--variant=1-en','--out='+temp],
  ['--variant=2-cn','--out='+temp],
  ['--variant=1-cn','--out='+root],
  ['--variant=1-cn','--out=relative-output']
 ]){const result=run(args);assert.notEqual(result.status,0,'invalid identity/platform/opt-in/output must reject');checks++;}
 const link=path.join(temp,'repo-link');fs.symlinkSync(root,link,'junction');
 assert.notEqual(run(['--variant=1-cn','--out='+path.join(link,'private-output')]).status,0,'linked output cannot redirect private code into the repository');checks++;
 fs.unlinkSync(link);
 const result=run(['--variant=1-cn','--out='+temp]);assert.equal(result.status,0,result.stderr);checks++;
 const directory=fs.readdirSync(temp).find(name=>name.startsWith('private-aot-'));
 const report=JSON.parse(fs.readFileSync(path.join(temp,directory,'private-report.json')));
 assert.equal(report.privateCommercialDerivatives,false);assert.equal(report.uploadAllowed,false);
 assert.equal(report.identity.installed['@swf2es/codegen'].version,'0.1.66');assert.match(report.identity.packageLockSha256,/^[0-9a-f]{64}$/);
 assert.match(report.identity.codegenWasmSha256,/^[0-9a-f]{64}$/);assert.equal(report.cases[0].moduleKey,'c11e670145a2281452eb2aac8ea8ebfbd3493c29223b5ab37e32493703b2f00b');checks++;
 console.log(JSON.stringify({status:'PASS',checks,scope:'public CF1 compile and private-output/opt-in identity gates only; no commercial file accessed'}));
}finally{fs.rmSync(temp,{recursive:true,force:true});}
