import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';import {performance} from 'node:perf_hooks';
import {createCodegen,actionsKey} from '@swf2es/codegen';import {readSwf,readActions} from '@swf2es/format';

// Local compile/cost probe only. It does not grant Steam entitlement or enable a production backend.
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..');
const arg=n=>(process.argv.find(a=>a.startsWith('--'+n+'='))||'').slice(n.length+3);
const host=fs.readFileSync(path.join(root,'launcher/src/Tasks/BookshelfOriginalContent.cs'),'utf8');
const hashes=Object.fromEntries([...host.matchAll(/\["([1-6]-(?:cn|en))"\]\s*=\s*"([0-9a-f]{64})"/g)].map(m=>[m[1],m[2]]));
if(Object.keys(hashes).length!==11)throw Error('Host eleven-variant identity changed; review required');
const selection=arg('variant')||'1-cn',variants=selection==='all'?Object.keys(hashes):[selection];
if(variants.some(v=>!Object.hasOwn(hashes,v)))throw Error('Only the eleven Host variants are allowed');
const commercial=variants.some(v=>v!=='1-cn');
if(commercial&&(process.platform!=='win32'||!process.argv.includes('--ack-local-license')))throw Error('Commercial variants require Windows and explicit --ack-local-license on the licensed local machine');
const collection=arg('collection-root')?path.resolve(arg('collection-root')):null;
if(commercial&&!collection)throw Error('--collection-root must be the existing local collection installation');
if(!arg('out')||!path.isAbsolute(arg('out')))throw Error('--out must be an absolute private directory outside this repository and installation');
const out=path.resolve(arg('out'));
const within=(parent,child)=>{const relative=path.relative(parent,child);return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));};
function noLinks(file){
 let part=path.parse(file).root;
 for(const name of file.slice(part.length).split(path.sep).filter(Boolean)){part=path.join(part,name);if(fs.existsSync(part)&&fs.lstatSync(part).isSymbolicLink())throw Error('Symbolic/reparse directory is refused');}
}
noLinks(out);noLinks(root);if(collection)noLinks(collection);
if(within(root,out)||(collection&&within(collection,out)))throw Error('Private output must be outside repository and installation');
if(commercial&&!fs.statSync(collection).isDirectory())throw Error('Existing collection installation is required');
const hash=b=>createHash('sha256').update(b).digest('hex');
const lockBytes=fs.readFileSync(path.join(here,'package-lock.json')),lock=JSON.parse(lockBytes);
const installed={};
for(const name of ['codegen','format','player']){
 const file=path.join(here,'node_modules/@swf2es',name,'package.json'),bytes=fs.readFileSync(file),pkg=JSON.parse(bytes);
 const pinned=lock.packages['node_modules/@swf2es/'+name];
 if(pkg.version!=='0.1.66'||pinned?.version!==pkg.version||!pinned.integrity?.startsWith('sha512-'))throw Error('Installed/compiler lock identity must be exact 0.1.66');
 installed['@swf2es/'+name]={version:pkg.version,packageJsonSha256:hash(bytes),integrity:pinned.integrity};
}
function readMovie(variant){
 const publicMovie=variant==='1-cn',file=publicMovie?path.join(root,'flashswf/originals/crazy-flasher-1.swf'):path.join(collection,'exes','crazyflasher'+variant+'_secure.exe');
 noLinks(file);const fd=fs.openSync(file,'r');
 try{
  const before=fs.fstatSync(fd);if(!before.isFile()||before.size<8||before.size>64*1024*1024)throw Error('Content size/type rejected');
  let offset=0,size=before.size;
  if(!publicMovie){
   const header=Buffer.alloc(2),footer=Buffer.alloc(8);fs.readSync(fd,header,0,2,0);fs.readSync(fd,footer,0,8,before.size-8);
   if(header.toString()!=='MZ'||footer.readUInt32LE(0)!==0xfa123456)throw Error('Projector envelope rejected');
   size=footer.readUInt32LE(4);offset=before.size-8-size;if(size>=before.size-8)throw Error('Projector payload rejected');
  }
  if(size<8||size>24*1024*1024||offset<0)throw Error('Movie range rejected');
  const bytes=Buffer.alloc(size);if(fs.readSync(fd,bytes,0,size,offset)!==size)throw Error('Short content read');
  const after=fs.fstatSync(fd);
  if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw Error('Content changed while reading');
  if(bytes.subarray(0,3).toString()!=='FWS'||bytes[3] !== (publicMovie?5:8)||bytes.readUInt32LE(4)!==size||hash(bytes)!==hashes[variant])throw Error('Host-allowlisted movie hash/version required');
  return bytes;
 }finally{fs.closeSync(fd);}
}
const run=path.join(out,'private-aot-'+randomUUID());fs.mkdirSync(run,{recursive:true,mode:0o700});
const wasm=fs.readFileSync(path.join(here,'node_modules/@swf2es/codegen/dist/codegen.wasm'));
const start=performance.now(),codegen=await createCodegen(await WebAssembly.compile(wasm));
const report={schema:'cfn526.private-aot.v1',version:installed['@swf2es/codegen'].version,
 identity:{installed,packageLockSha256:hash(lockBytes),codegenWasmSha256:hash(wasm),codegenEntrySha256:hash(fs.readFileSync(path.join(here,'node_modules/@swf2es/codegen/dist/index.js'))),hostAllowlistSourceSha256:hash(host),node:process.version,platform:process.platform,arch:process.arch},
 scope:'local fixed-hash compile/cost assessment; no Steam admission, playback or production qualification',privateCommercialDerivatives:commercial,uploadAllowed:false,codegenReadyMs:performance.now()-start,cases:[]};
for(const variant of variants){
 const row={variant,movieSha256:hashes[variant],productionSwf2es:variant==='1-cn'?'candidate-not-player-certified':'NO-GO',status:'NOT_RUN'};
 try{
  const bytes=readMovie(variant),began=performance.now(),before=process.memoryUsage();
  const swf=readSwf(bytes),actions=readActions(swf),moduleKey=hash(actionsKey(codegen,hash(swf.bytes),actions));
  const text=codegen.compileActionsModule(swf.bytes,actions),compiled=Buffer.from(text);
  if(compiled.length>64*1024*1024)throw Error('Private module exceeds assessment cap');
  const file='cf'+variant+'-'+moduleKey+'.mjs';fs.writeFileSync(path.join(run,file),compiled,{flag:'wx',mode:0o600});
  Object.assign(row,{status:'COMPILE_PASS_NOT_PLAYABLE_CERTIFICATION',inputBytes:bytes.length,actionBlocks:actions.blocks.length,compileMs:performance.now()-began,moduleBytes:compiled.length,moduleSha256:hash(compiled),moduleKey,privateFile:file,memoryBefore:before,memoryAfter:process.memoryUsage()});
 }catch(error){row.status='FAIL_CLOSED';row.errorType=error?.constructor?.name||'Error';row.reason='local file identity, parse, compile or private output failed; no code/string dump';}
 report.cases.push(row);fs.writeFileSync(path.join(run,'private-report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify({variant,status:row.status,compileMs:row.compileMs,moduleBytes:row.moduleBytes}));
}
console.log(JSON.stringify({scope:report.scope,privateOutput:run,uploadAllowed:false}));
if(report.cases.some(row=>row.status==='FAIL_CLOSED'))process.exitCode=1;
